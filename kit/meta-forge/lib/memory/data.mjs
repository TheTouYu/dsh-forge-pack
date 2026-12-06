// 记忆层公共数据访问：任务/复盘/反馈/日志/决策/健康/交接的只读读取与日期工具。
// 约定：所有路径来自 ctx.paths；不碰 process.cwd()；missing 文件一律优雅降级。
import { basename, join } from 'node:path';
import {
  countLines, isObject, listDirFiles, readText, splitLines, tokenEstimate, truncate
} from '../core/util.mjs';
import { HANDOFF_SECTIONS } from '../core/schema.mjs';

const TZ = 'Asia/Shanghai';
const OFFSET = '+08:00';

function shanghaiParts(date) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false
  });
  const parts = {};
  for (const part of fmt.formatToParts(date)) parts[part.type] = part.value;
  return parts;
}

// 契约要求本地日期（Asia/Shanghai）；进程时区可能是 UTC，这里显式固定，保证可复现。
export function isoNow(date = new Date()) {
  const p = shanghaiParts(date);
  return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':' + p.second + OFFSET;
}

export function dateStamp(date = new Date()) {
  const p = shanghaiParts(date);
  return p.year + '-' + p.month + '-' + p.day;
}

export function compactStamp(date = new Date()) {
  const p = shanghaiParts(date);
  return p.year + p.month + p.day;
}

export function shortStamp(iso) {
  if (!iso) return '未知';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const p = shanghaiParts(date);
  return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute;
}

export function issue(message, fix) {
  return fix ? message + '（修复：' + fix + '）' : message;
}

export const STATUS_LABELS = {
  open: '待领取', claimed: '进行中', done: '已完成', blocked: '阻塞',
  active: '进行中', paused: '暂停',
  triaged: '已分诊', planned: '已排期', fixed: '已修复', wontfix: '不修', duplicate: '重复'
};

export const FEEDBACK_OPEN_STATUSES = ['open', 'triaged', 'planned'];

export function statusLabel(status) {
  return STATUS_LABELS[status] || String(status || '未知');
}

export const SEVERITY_LABELS = { low: '低', med: '中', high: '高' };

export function severityLabel(severity) {
  return SEVERITY_LABELS[severity] || String(severity || '未知');
}

export function parseJsonFile(ctx, file) {
  const text = ctx.readText(file, null);
  if (text == null) return { exists: false, value: null, error: null };
  try {
    return { exists: true, value: JSON.parse(text), error: null };
  } catch (err) {
    return { exists: true, value: null, error: 'JSON 解析失败：' + err.message };
  }
}

export function loadJsonDir(ctx, dir) {
  const files = listDirFiles(dir, (file) => file.endsWith('.json'));
  return files.map((file) => ({ file, name: basename(file), ...parseJsonFile(ctx, file) }));
}

export function loadTasks(ctx) {
  return loadJsonDir(ctx, ctx.paths.tasks)
    .filter((entry) => isObject(entry.value) && typeof entry.value.id === 'string')
    .map((entry) => entry.value)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

export function loadRetros(ctx) {
  return loadJsonDir(ctx, ctx.paths.retro)
    .filter((entry) => isObject(entry.value) && typeof entry.value.id === 'string')
    .map((entry) => entry.value)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

export function loadFeedback(ctx) {
  return loadJsonDir(ctx, ctx.paths.feedback)
    .filter((entry) => isObject(entry.value) && typeof entry.value.id === 'string')
    .map((entry) => entry.value)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

export function loadFeedbackById(ctx, id) {
  return loadFeedback(ctx).find((item) => item.id === id) || null;
}

export function readHealth(ctx) {
  return ctx.readJson(join(ctx.paths.metrics, 'health.json'), null);
}

export function readHandoffMd(ctx) {
  return ctx.readText(ctx.paths.handoffMd, null);
}

export function readHandoffJson(ctx) {
  return ctx.readJson(ctx.paths.handoffJson, null);
}

export function parseHandoffMarkdown(text) {
  if (text == null) return null;
  const lines = splitLines(text);
  const titleIndex = lines.findIndex((line) => /^#\s+HANDOFF\b/.test(line));
  const sections = HANDOFF_SECTIONS.map((heading) => ({ heading, index: -1, lines: [] }));
  let current = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const idx = HANDOFF_SECTIONS.indexOf(line.trim());
    if (idx >= 0) {
      sections[idx].index = i;
      current = idx;
      continue;
    }
    if (current >= 0 && /^##\s/.test(line)) {
      current = -1;
      continue;
    }
    if (current >= 0) sections[current].lines.push(line);
  }
  for (const section of sections) {
    while (section.lines.length && section.lines[section.lines.length - 1].trim() === '') section.lines.pop();
    while (section.lines.length && section.lines[0].trim() === '') section.lines.shift();
  }
  return {
    title: titleIndex >= 0 ? lines[titleIndex] : null,
    titleIndex,
    lines,
    sections,
    missing: sections.filter((section) => section.index < 0).map((section) => section.heading)
  };
}

export function sectionBody(parsed, index) {
  if (!parsed) return [];
  const section = parsed.sections[index];
  return section ? section.lines : [];
}

export function readConstraints(ctx) {
  const text = ctx.readText(ctx.paths.agentsFile, null);
  if (text == null) {
    return { file: false, found: false, lines: [], message: 'AGENTS.md 不存在' };
  }
  const lines = splitLines(text);
  const markerSets = [
    ['<!-- forge:constraints:start -->', '<!-- forge:constraints:end -->'],
    ['<!-- metaf:constraints:start -->', '<!-- metaf:constraints:end -->']
  ];
  for (const [startMarker, endMarker] of markerSets) {
    const start = lines.findIndex((line) => line.trim() === startMarker);
    if (start < 0) continue;
    const end = lines.findIndex((line, index) => index > start && line.trim() === endMarker);
    if (end < 0) {
      return { file: true, found: false, lines: [], message: '约束块缺少结束标记 ' + endMarker };
    }
    const body = lines
      .slice(start + 1, end)
      .filter((line) => line.trim() !== '')
      .map((line) => line.trimEnd());
    return { file: true, found: true, lines: body };
  }
  return {
    file: true,
    found: false,
    lines: [],
    message: '缺少约束标记块（<!-- forge:constraints:start --> … <!-- forge:constraints:end -->）'
  };
}

export function readJournalEntries(ctx) {
  const files = listDirFiles(ctx.paths.journal, (file) => file.endsWith('.md'));
  const entries = files.map((file) => {
    const name = basename(file);
    const match = /^(\d{4}-\d{2}-\d{2})-(.+)\.md$/.exec(name);
    const text = readText(file, '');
    const lines = splitLines(text);
    const heading = lines.find((line) => line.startsWith('# '));
    let title = heading ? heading.replace(/^#\s+/, '').trim() : name.replace(/\.md$/, '');
    if (match && title.startsWith(match[1])) title = title.slice(match[1].length).replace(/^[\s·:：-]+/, '').trim();
    const content = lines
      .slice(heading ? lines.indexOf(heading) + 1 : 0)
      .map((line) => line.trimEnd())
      .filter((line) => line.trim() !== '');
    return {
      file,
      name,
      date: match ? match[1] : '',
      title,
      content,
      lineCount: countLines(text)
    };
  });
  return entries.sort((a, b) => (a.date + a.name).localeCompare(b.date + b.name));
}

export function journalTail(ctx, count = 2) {
  const entries = readJournalEntries(ctx);
  const limit = Number.isFinite(count) && count > 0 ? count : 0;
  return entries.slice(-limit);
}

export function readDecisions(ctx) {
  const files = listDirFiles(ctx.paths.decisions, (file) => /^ADR-\d{4}.*\.md$/.test(basename(file)));
  return files.map((file) => {
    const name = basename(file);
    const match = /^(ADR-\d{4})/.exec(name);
    const text = readText(file, '');
    const heading = splitLines(text).find((line) => line.startsWith('# '));
    return {
      file,
      name,
      id: match ? match[1] : name.replace(/\.md$/, ''),
      title: heading ? heading.replace(/^#\s+/, '').trim() : name.replace(/\.md$/, '')
    };
  });
}

export function taskStats(tasks) {
  const counts = { open: 0, claimed: 0, done: 0, blocked: 0, total: tasks.length };
  for (const task of tasks) {
    if (counts[task.status] !== undefined) counts[task.status] += 1;
  }
  return counts;
}

// 目标排序：active 优先，done 最后；同状态按 priority 升序（0 最高，缺省排同级末），再按 id（数字感知）。
// 用途：handoff §2 与 status 都按这个顺序截断——否则历史数组顺序会把当前主线（priority=0、后追加）挤掉。
export function sortGoals(goals) {
  const order = { active: 0, claimed: 1, blocked: 2, paused: 3, done: 4 };
  const rankOf = (goal) => (goal && order[goal.status] !== undefined ? order[goal.status] : 3);
  const priorityOf = (goal) => (goal && typeof goal.priority === 'number' && Number.isFinite(goal.priority) ? goal.priority : Number.MAX_SAFE_INTEGER);
  return [...(Array.isArray(goals) ? goals : [])].sort((a, b) => {
    const byStatus = rankOf(a) - rankOf(b);
    if (byStatus !== 0) return byStatus;
    const byPriority = priorityOf(a) - priorityOf(b);
    if (byPriority !== 0) return byPriority;
    return String(a && a.id).localeCompare(String(b && b.id), undefined, { numeric: true });
  });
}

export function sortTasks(tasks) {
  const order = { open: 0, claimed: 1, blocked: 2, done: 3 };
  return [...tasks].sort((a, b) => {
    const byStatus = (order[a.status] ?? 9) - (order[b.status] ?? 9);
    if (byStatus !== 0) return byStatus;
    return String(a.id).localeCompare(String(b.id));
  });
}

export function feedbackStats(feedback) {
  const stats = { total: feedback.length, open: 0, triaged: 0, planned: 0, fixed: 0, high: 0, med: 0 };
  for (const item of feedback) {
    const isOpen = FEEDBACK_OPEN_STATUSES.includes(item.status);
    if (isOpen) stats.open += 1;
    if (item.status === 'triaged') stats.triaged += 1;
    else if (item.status === 'planned') stats.planned += 1;
    else if (item.status === 'fixed') stats.fixed += 1;
    if (isOpen) {
      if (item.severity === 'high') stats.high += 1;
      else if (item.severity === 'med') stats.med += 1;
    }
  }
  return stats;
}

export function openFeedback(feedback) {
  return feedback
    .filter((item) => FEEDBACK_OPEN_STATUSES.includes(item.status))
    .sort((a, b) => {
      const weight = { high: 0, med: 1, low: 2 };
      const bySeverity = (weight[a.severity] ?? 9) - (weight[b.severity] ?? 9);
      return bySeverity !== 0 ? bySeverity : String(a.id).localeCompare(String(b.id));
    });
}

export function debtStats(debt) {
  const items = (debt && Array.isArray(debt.items)) ? debt.items : [];
  const counts = { P0: 0, P1: 0, P2: 0, P3: 0, normal: 0, items };
  const normal = [];
  for (const item of items) {
    if (counts[item.severity] !== undefined) counts[item.severity] += 1;
    if (item.severity === 'P0' || item.severity === 'P1') normal.push(item);
  }
  counts.normal = normal.length;
  counts.open = normal;
  return counts;
}

export function dateStampFromRetroId(id) {
  const match = /^R-(\d{4})(\d{2})(\d{2})-\d{2}$/.exec(String(id || ''));
  return match ? match[1] + '-' + match[2] + '-' + match[3] : null;
}

export function nextSequentialId(prefix, existingIds, stamp = compactStamp()) {
  const pattern = new RegExp('^' + prefix + '-' + stamp + '-([0-9]{2})$');
  let max = 0;
  for (const id of existingIds) {
    const match = pattern.exec(String(id));
    if (match) max = Math.max(max, Number.parseInt(match[1], 10));
  }
  return prefix + '-' + stamp + '-' + String(max + 1).padStart(2, '0');
}

export function findLastRetro(retros) {
  if (!retros.length) return null;
  return [...retros].sort((a, b) => {
    const byTime = String(a.generatedAt || '').localeCompare(String(b.generatedAt || ''));
    return byTime !== 0 ? byTime : String(a.id).localeCompare(String(b.id));
  })[retros.length - 1];
}

export function clip(text, max) {
  return truncate(text, max);
}

export { countLines, tokenEstimate };

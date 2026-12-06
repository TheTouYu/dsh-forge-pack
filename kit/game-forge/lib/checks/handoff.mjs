// Forge Lab OS 契约检查 — HANDOFF.md / HANDOFF.json（LAB_OS.md §4 / §6）。
import { readJson, readText, countLines, headsMatch, checkResult, skip, withFix } from './util.mjs';

export const HANDOFF_FIX = 'npm run forge:handoff';

// 必须按顺序出现的一级/二级标题（精确字符串，LAB_OS.md §4）。
export const HANDOFF_HEADINGS = [
  '## 0. 新会话开场白',
  '## 1. 状态一句话',
  '## 2. 目标与下一步',
  '## 3. 最近迭代',
  '## 4. 风险与技术债',
  '## 5. 关键决策',
  '## 6. 验证与健康',
  '## 7. 仓库地图',
  '## 8. 协作约束摘要',
  '## 9. 交接元数据',
];

const HANDOFF_TITLE = /^# HANDOFF · .+ · .+$/;
const PLACEHOLDER = /(?:^|[^A-Za-z0-9_])(TBD|TODO|FIXME)(?:[^A-Za-z0-9_]|$)|占位符/;

function handoffText(env) {
  return readText(env.root, 'HANDOFF.md');
}

function headingIndexes(lines) {
  const indexes = new Map();
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!indexes.has(trimmed)) indexes.set(trimmed, index);
  });
  return indexes;
}

export function handoffFormatCheck(env) {
  const id = 'handoff-format';
  const text = handoffText(env);
  if (text === null) {
    return checkResult(id, { errors: [withFix('缺少 HANDOFF.md（新会话接手包）', HANDOFF_FIX)] });
  }
  const lines = text.split(/\r?\n/);
  const errors = [];
  const title = lines.find((line) => line.trim() !== '') || '';
  if (!HANDOFF_TITLE.test(title.trim())) {
    errors.push(withFix('HANDOFF.md 首行必须形如 "# HANDOFF · <name> · <phase>"，当前 "' + title.trim() + '"', HANDOFF_FIX));
  }
  const indexes = headingIndexes(lines);
  const missing = HANDOFF_HEADINGS.filter((heading) => !indexes.has(heading));
  if (missing.length > 0) {
    errors.push(withFix('缺少必需标题：' + missing.join('、'), HANDOFF_FIX));
  }
  const present = HANDOFF_HEADINGS.filter((heading) => indexes.has(heading)).map((heading) => indexes.get(heading));
  const ordered = present.every((value, index) => index === 0 || value > present[index - 1]);
  if (present.length > 1 && !ordered) {
    errors.push(withFix('HANDOFF.md 的 §0-§9 标题顺序不对（LAB_OS.md §4 规定固定顺序）', HANDOFF_FIX));
  }
  return checkResult(id, { errors, detail: '标题/顺序检查（' + HANDOFF_HEADINGS.length + ' 个章节）' });
}

export function handoffLinesCheck(env) {
  const id = 'handoff-lines';
  const text = handoffText(env);
  if (text === null) return skip(id, 'HANDOFF.md 缺失（由 handoff-format 报告）');
  const config = env.config || {};
  const maxLines = config.handoff && typeof config.handoff.maxLines === 'number' ? config.handoff.maxLines : 160;
  const lines = countLines(text);
  if (lines > maxLines) {
    return checkResult(id, {
      errors: [withFix('HANDOFF.md 共 ' + lines + ' 行，超过预算 ' + maxLines + ' 行', HANDOFF_FIX + '（精简 §3/§4/§7）')],
      detail: lines + '/' + maxLines + ' 行',
    });
  }
  return checkResult(id, { detail: lines + '/' + maxLines + ' 行' });
}

export function handoffPlaceholdersCheck(env) {
  const id = 'handoff-placeholders';
  const text = handoffText(env);
  if (text === null) return skip(id, 'HANDOFF.md 缺失（由 handoff-format 报告）');
  const lines = text.split(/\r?\n/);
  const errors = [];
  lines.forEach((line, index) => {
    const match = line.match(PLACEHOLDER);
    if (match) {
      const token = match[1] || '占位符';
      errors.push(withFix('HANDOFF.md 第 ' + (index + 1) + ' 行含占位符 "' + token + '"（生成物不允许 TBD/TODO/占位符）', HANDOFF_FIX));
    }
  });
  return checkResult(id, { errors, detail: '占位符扫描' });
}

export function handoffHeadCheck(env) {
  const id = 'handoff-head';
  const text = handoffText(env);
  const json = readJson(env.root, 'HANDOFF.json');
  let recorded = null;
  if (json.ok && json.value && json.value.git && typeof json.value.git.head === 'string') {
    recorded = json.value.git.head;
  } else if (text !== null) {
    const match = text.match(/head\s+([0-9a-f]{7,40})/i);
    if (match) recorded = match[1];
  }
  const current = env.gitHead;
  if (!current) return skip(id, '无法确定当前 git HEAD（不在 git 仓库中）');
  if (!recorded) return skip(id, 'HANDOFF 未记录 git head');
  if (headsMatch(recorded, current)) {
    return checkResult(id, { detail: 'head ' + current + '（一致）' });
  }
  const message = 'HANDOFF 记录的 head ' + recorded + ' 与当前 HEAD ' + current + ' 不一致（交接包已过期）';
  if (env.options && env.options.strict) {
    return checkResult(id, { errors: [withFix(message, HANDOFF_FIX)], detail: 'head ' + recorded + ' != ' + current + '（strict）' });
  }
  return checkResult(id, { warnings: [message + '（修复：' + HANDOFF_FIX + '；--strict 时视为失败）'], detail: 'head ' + recorded + ' != ' + current + '（warning）' });
}

export function handoffJsonCheck(env) {
  const id = 'handoff-json';
  const json = readJson(env.root, 'HANDOFF.json');
  if (!json.ok) {
    if (json.missing) {
      return checkResult(id, {
        warnings: [withFix('缺少 HANDOFF.json（机器可读接手包）', HANDOFF_FIX)],
        detail: 'HANDOFF.json 缺失（warning）',
      });
    }
    return checkResult(id, { errors: [withFix(json.error, HANDOFF_FIX + ' 重新生成')] });
  }
  const value = json.value;
  const errors = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return checkResult(id, { errors: [withFix('HANDOFF.json 必须是 JSON 对象', HANDOFF_FIX)] });
  }
  if (value.schemaVersion !== 1) errors.push(withFix('HANDOFF.json schemaVersion 必须为 1', HANDOFF_FIX));
  if (typeof value.project !== 'string' || value.project.trim() === '') errors.push(withFix('HANDOFF.json 缺少 project', HANDOFF_FIX));
  if (!['game', 'toolkit', 'qianxing'].includes(value.kind)) errors.push(withFix('HANDOFF.json kind 必须是 game|toolkit|qianxing', HANDOFF_FIX));
  if (typeof value.generatedAt !== 'string' || value.generatedAt.trim() === '') errors.push(withFix('HANDOFF.json 缺少 generatedAt', HANDOFF_FIX));
  if (!value.git || typeof value.git.head !== 'string') errors.push(withFix('HANDOFF.json 缺少 git.head', HANDOFF_FIX));
  if (!Array.isArray(value.goals)) errors.push(withFix('HANDOFF.json 缺少 goals 数组', HANDOFF_FIX));
  if (!Array.isArray(value.nextActions)) errors.push(withFix('HANDOFF.json 缺少 nextActions 数组', HANDOFF_FIX));
  if (value.stats != null && typeof value.stats !== 'object') errors.push(withFix('HANDOFF.json stats 必须是对象', HANDOFF_FIX));
  return checkResult(id, { errors, detail: 'git.head=' + (value.git && value.git.head ? value.git.head : '(缺)') });
}

export function handoffPromptCheck(env) {
  const id = 'handoff-prompt';
  const text = handoffText(env);
  if (text === null) return skip(id, 'HANDOFF.md 缺失（由 handoff-format 报告）');
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s*0\./.test(line.trim()));
  if (start < 0) return checkResult(id, { errors: ['缺少 §0 新会话开场白'] });
  let end = lines.findIndex((line, index) => index > start && /^##\s*1\./.test(line.trim()));
  if (end < 0) end = lines.length;
  const block = lines.slice(start + 1, end).map((line) => line.trim()).filter(Boolean);
  const chars = block.join('').length;
  const warnings = [];
  if (chars > 240) {
    warnings.push('§0 开场白 ' + chars + ' 字符，偏具体：操作规范应是「读 HANDOFF.md 和 AGENTS.md，从 §2 继续」，细节放 §2/任务卡');
  }
  if (block.length > 12) {
    return checkResult(id, { errors: ['§0 开场白 ' + block.length + ' 行，超过 12 行上限'], detail: block.length + ' 行 / ' + chars + ' 字符' });
  }
  return checkResult(id, { warnings, detail: block.length + ' 行 / ' + chars + ' 字符' });
}

export function handoffChecks(env) {
  return [
    handoffFormatCheck(env),
    handoffPromptCheck(env),
    handoffLinesCheck(env),
    handoffPlaceholdersCheck(env),
    handoffHeadCheck(env),
    handoffJsonCheck(env),
  ];
}

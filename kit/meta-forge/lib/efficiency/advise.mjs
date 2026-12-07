// metaf eff advise：单命令预检（contracts/CLI.md §3.10、ADR-0010 §决策 2）。
// 只读：不执行命令。返回分类、历史匹配分位、建议执行模式（foreground/background）与可选保守改写；
// 历史匹配口径：归一化命令相等，或一方包含另一方且双方长度 >= 12，取最近 20 条。
import { usageError } from '../core/errors.mjs';
import { isObject } from '../core/util.mjs';

import { resolveBudgets } from './analyze.mjs';
import { classifyCommand, normalizeCommand } from './rules.mjs';
import { loadCalls } from './telemetry.mjs';

// 这些分类天然是长任务：即使没有历史样本也建议后台执行（ADR-0010 决策 2、spec/12 §3 修复配方）。
export const LONG_TASK_CLASSES = ['server-foreground', 'wait-poll', 'test-suite', 'build-compile', 'network-fetch'];
export const HISTORY_LIMIT = 20;
export const HIGH_CONFIDENCE_CALLS = 10;
export const DEFAULT_WINDOW_DAYS = 7;
const MIN_CONTAINS_LENGTH = 12;
const DEFAULT_SLOW_MS = 5000;

function formatMs(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms)) return '未知';
  if (ms >= 1000) return Math.round(ms / 100) / 10 + 's';
  return Math.round(ms) + 'ms';
}

function percentile(sorted, ratio) {
  if (!sorted.length) return null;
  const rank = Math.ceil(ratio * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index];
}

function classEntryOf(command) {
  const entry = classifyCommand(command);
  if (typeof entry === 'string') return { code: entry, title: '' };
  if (isObject(entry)) return { code: entry.code || 'other', title: entry.title || '' };
  return { code: 'other', title: '' };
}

function normalizeOf(command) {
  const value = normalizeCommand(command);
  return typeof value === 'string' ? value : String(command == null ? '' : command);
}

// 归一化匹配：相等，或一方包含另一方且双方长度 >= 12。
function matchesCommand(normalized, target) {
  if (!normalized || !target) return false;
  if (normalized === target) return true;
  if (normalized.length < MIN_CONTAINS_LENGTH || target.length < MIN_CONTAINS_LENGTH) return false;
  return normalized.includes(target) || target.includes(normalized);
}

// 历史匹配（最近 20 条），返回 {matched, calls, p50Ms, p95Ms, maxMs, sampleCommand, lastSeenAt}。
export function matchHistory(records, target) {
  const matched = [];
  for (const record of Array.isArray(records) ? records : []) {
    if (!isObject(record)) continue;
    const raw = typeof record.command === 'string' ? record.command : '';
    if (!raw) continue;
    const normalized = typeof record.normalizedCommand === 'string' && record.normalizedCommand
      ? record.normalizedCommand
      : normalizeOf(raw);
    if (!matchesCommand(normalized, target)) continue;
    matched.push(record);
  }
  matched.sort((a, b) => (Number(b.startedAt) || 0) - (Number(a.startedAt) || 0));
  const sample = matched.slice(0, HISTORY_LIMIT);
  const durations = sample
    .map((record) => (Number.isFinite(Number(record.blockedMs)) ? Number(record.blockedMs) : (Number.isFinite(Number(record.runtimeMs)) ? Number(record.runtimeMs) : 0)))
    .sort((a, b) => a - b);
  const latest = sample[0] || null;
  return {
    matched: sample.length > 0,
    calls: sample.length,
    p50Ms: percentile(durations, 0.5),
    p95Ms: percentile(durations, 0.95),
    maxMs: durations.length ? durations[durations.length - 1] : null,
    sampleCommand: latest && typeof latest.command === 'string' ? latest.command : null,
    lastSeenAt: latest ? new Date(Number(latest.startedAt) || 0).toISOString() : null
  };
}

// config.efficiency.budgets 里该命令的预算（与历史匹配同口径）；没有返回 null。
export function findConfigBudget(ctx, target) {
  const budgets = ctx && ctx.config && isObject(ctx.config.efficiency) ? ctx.config.efficiency.budgets : null;
  if (!Array.isArray(budgets)) return null;
  for (const entry of budgets) {
    if (!isObject(entry) || typeof entry.cmd !== 'string') continue;
    const configured = normalizeOf(entry.cmd);
    if (!matchesCommand(configured, target)) continue;
    const budgetMs = Number(entry.budgetMs);
    if (Number.isFinite(budgetMs) && budgetMs > 0) return budgetMs;
  }
  return null;
}

function splitTokens(text) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = re.exec(text)) !== null) tokens.push(match[0]);
  return tokens;
}

function stripQuotes(token) {
  if (token.length >= 2 && ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'")))) {
    return token.slice(1, -1);
  }
  return token;
}

// 保守改写（只给有把握的两种：grep -r -> rg；cat -> read 工具/分段读取）。
// 返回字符串或 null；任何带管道/重定向/串接的复杂命令只给通用替代，不做自动改写（避免给出错误命令）。
export function suggestAlternative(command) {
  const raw = String(command == null ? '' : command).trim();
  if (!raw) return null;
  const complex = /[|;&<>]/.test(raw);
  const budgetNote = '（改前/改后用 metaf eff bench -- <命令> 实测再替换，别凭感觉替换）';

  const grep = raw.match(/^grep\s+(.+)$/);
  if (grep) {
    const body = grep[1];
    const recursive = /(^|\s)(-[A-Za-z]*[rR][A-Za-z]*|--recursive)(?=\s|$)/.test(body);
    if (recursive) {
      const prefix = "rg --hidden -g '!node_modules' -g '!.git' ";
      if (complex) {
        return '把 grep -r 换成 ' + prefix.trim() + '（保留原模式与路径，rg 默认递归）；命令含管道/重定向，等价性需人工核对' + budgetNote;
      }
      const tokens = splitTokens(body);
      const kept = [];
      for (const token of tokens) {
        if (token === '--recursive') continue;
        if (/^-[A-Za-z]+$/.test(token)) {
          const letters = token.slice(1).replace(/[rR]/g, '');
          if (!letters) continue;
          kept.push('-' + letters);
          continue;
        }
        kept.push(token);
      }
      return prefix + kept.join(' ') + '（rg 默认递归、跳过 .git；保留原模式与路径）' + budgetNote;
    }
  }

  const cat = raw.match(/^cat\s+(.+)$/);
  if (cat) {
    if (complex) {
      return 'cat 会把整段输出塞进上下文；改用 read 工具分段读取（shell 里用 head -n 200 / sed -n "1,200p"）' + budgetNote;
    }
    const files = splitTokens(cat[1]).filter((token) => !token.startsWith('-')).map(stripQuotes);
    if (files.length === 1) {
      return '改用 read 工具读取 ' + files[0] + '（必须 shell 时用 head -n 200 ' + files[0] + ' 或 sed -n "1,200p" ' + files[0] + '），大文件分段读取' + budgetNote;
    }
    return '改用 read 工具（或 head -n 200 / sed -n "1,200p"）分段读取文件，避免整段输出进入上下文' + budgetNote;
  }
  return null;
}

// 单命令预检。返回 {ok, command, normalized, history, class, recommendation:{mode,reason,budgetMs}, alternative, confidence}。
export function adviseCommand(ctx, command, options = {}) {
  const raw = String(command == null ? '' : command).trim();
  if (!raw) throw usageError('eff advise 需要 --cmd "<command>"（修复：metaf eff advise --cmd "npm test"）');
  const now = options.now ? new Date(options.now) : new Date();
  const config = ctx && isObject(ctx.config) ? ctx.config : {};
  const eff = isObject(config.efficiency) ? config.efficiency : {};
  const windowDays = Number.isFinite(Number(options.windowDays)) && Number(options.windowDays) > 0
    ? Number(options.windowDays)
    : (Number.isFinite(Number(eff.windowDays)) && Number(eff.windowDays) > 0 ? Number(eff.windowDays) : DEFAULT_WINDOW_DAYS);

  const loaded = loadCalls(ctx, { windowDays, now }) || {};
  const records = Array.isArray(loaded.records) ? loaded.records : (Array.isArray(loaded) ? loaded : []);
  const target = normalizeOf(raw);
  const history = matchHistory(records, target);

  let budgets = {};
  try {
    budgets = resolveBudgets(ctx) || {};
  } catch (err) {
    budgets = {};
  }
  const slowMs = Number.isFinite(Number(budgets.slowMs)) ? Number(budgets.slowMs) : DEFAULT_SLOW_MS;
  const classEntry = classEntryOf(raw);
  const classLong = LONG_TASK_CLASSES.includes(classEntry.code);
  const p95Slow = typeof history.p95Ms === 'number' && history.p95Ms >= slowMs;
  const mode = classLong || p95Slow ? 'background' : 'foreground';
  const configBudgetMs = findConfigBudget(ctx, target);
  const budgetMs = configBudgetMs === null ? slowMs : configBudgetMs;

  const classText = '分类 ' + classEntry.code + (classEntry.title ? '（' + classEntry.title + '）' : '');
  let reason;
  if (mode === 'background' && classLong && p95Slow) {
    reason = classText + ' 属长任务类型，且历史匹配 ' + history.calls + ' 次、p95 ' + formatMs(history.p95Ms) + ' ≥ 慢阈值 ' + formatMs(slowMs) + '；建议后台执行（job_output 轮询等待，不前台阻塞）。';
  } else if (mode === 'background' && classLong) {
    reason = classText + ' 属长任务类型' + (history.matched ? '（历史 p95 ' + formatMs(history.p95Ms) + '）' : '（历史无匹配）') + '；建议后台执行，并给命令设预算 ' + formatMs(budgetMs) + '。';
  } else if (mode === 'background') {
    reason = '历史匹配 ' + history.calls + ' 次，p95 ' + formatMs(history.p95Ms) + ' ≥ 慢阈值 ' + formatMs(slowMs) + '；建议后台执行（job_output 轮询等待）。';
  } else if (history.matched) {
    reason = '历史匹配 ' + history.calls + ' 次，p95 ' + formatMs(history.p95Ms) + ' < 慢阈值 ' + formatMs(slowMs) + '，且' + classText + ' 非常驻长任务；建议前台执行。';
  } else {
    reason = '历史无匹配，' + classText + ' 非常驻长任务；建议先前台执行，一旦实测超慢阈值 ' + formatMs(slowMs) + ' 再转后台。';
  }
  if (configBudgetMs === null) reason += '（未配置命令预算，预算取慢阈值；可在 config.efficiency.budgets 登记默认预算）';

  const confidence = history.calls >= HIGH_CONFIDENCE_CALLS ? 'high' : history.calls >= 1 ? 'medium' : 'low';
  return {
    ok: true,
    command: raw,
    normalized: target,
    history,
    class: classEntry.code,
    recommendation: { mode, reason, budgetMs },
    alternative: suggestAlternative(raw),
    confidence
  };
}

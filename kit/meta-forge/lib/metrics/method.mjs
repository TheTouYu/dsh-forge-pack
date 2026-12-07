import { dirname, join, resolve } from 'node:path';

import { parseArgs } from '../core/args.mjs';
import { usageError } from '../core/errors.mjs';
import { findRepoRoot } from '../core/repo.mjs';
import { validateFeedback, validateRetro, validateTask } from '../core/schema.mjs';
import {
  countLines,
  ensureDir,
  isNonEmptyString,
  isObject,
  listDirFiles,
  localIso,
  normalizeSpace,
  pathExists,
  readJson,
  readText,
  relPosix,
  tokenEstimate,
  truncate,
  writeJson,
  writeText
} from '../core/util.mjs';
import { readPlan, readReportState } from '../efficiency/analyze.mjs';
import { loadExperienceRecords } from '../lab/experience.mjs';

export const help = `元指标计算与快照（9 个指标，格式见 contracts/FORMATS.md §16、ADR-0003）

用法：
  metaf metrics [--json] [--out <file>] [--no-history] [--readonly]
    --json         stdout 输出稳定 JSON（schemaVersion/generatedAt/project/metrics/actions）
    --out <file>   指标 JSON 输出路径（默认 metrics/method.json；相对路径基于项目根目录）
                   人读报告固定写 metrics/METHOD-REPORT.md
    --no-history   不写 metrics/history.jsonl，也不做「与上次对比」（需要零写入历史时用）
    --readonly     零写入只读评估：不写 method.json / METHOD-REPORT.md / history.jsonl；
                   --json 输出含 "readonly": true，human 报告照常打印（用于只读观察被接入项目）

指标：iterationVelocity / reentryCost / feedbackClosure / frictionRecurrence /
      acceptanceCoverage / methodDrift / teamThroughput / validationCoverage /
      toolEfficiency（第 9 指标，v0.4 opt-in：读 project/efficiency/report.v1.json，未启用 = unknown + opt-in 动作）
回接：reentryCost 统计 HANDOFF+AGENTS.md+project/state.json 全量 token（v0.3.1；旧字段保留）。
规则：每个指标输出 value + status(ok|warn|bad|unknown) + 一句动作；数据不足 = unknown；
      只读项目与已接入项目，不写项目状态；每个指标必须映射一个可执行动作。
趋势：默认每次运行把快照追加 metrics/history.jsonl（保留最近 200 条），报告含「与上次对比」。`;

const VELOCITY_AVG_MIN = 8;
const VELOCITY_AVG_MAX = 20;
const VELOCITY_DAYS_OK = 2;
const REENTRY_OK_TOKENS = 8000;
const REENTRY_WARN_TOKENS = 14000;
const AGE_OK_HOURS = 24;
const MEDIAN_CLOSE_OK = 48;
const OPEN_WARN = 10;
const HIGH_BAD = 3;
const ACCEPTANCE_MIN = 3;
const PASS_RATIO_OK = 0.8;
const VALIDATION_SOURCES = ['player', 'user'];
const VALIDATION_OK = 0.9;
const VALIDATION_BAD = 0.6;
const VALIDATION_HIGH_BAD = 2;
const HISTORY_MAX_LINES = 200;
const EFFICIENCY_DEFAULT_WINDOW_DAYS = 7;
const EFFICIENCY_STALE_MIN_DAYS = 7;
const EFFICIENCY_REPORT_STATUSES = ['ok', 'warn', 'bad', 'unknown'];

const THRESHOLDS = {
  iterationVelocity: 'avgCommits ' + VELOCITY_AVG_MIN + '-' + VELOCITY_AVG_MAX + ' 且 daysSinceLastRetro ≤' + VELOCITY_DAYS_OK + ' → ok；<5 或 >25、>3 天 → warn（spec/08 §2；数据不足 = unknown）',
  reentryCost: 'HANDOFF+AGENTS.md+project/state.json 的 tokenEstimate 总和 ≤' + REENTRY_OK_TOKENS + '、HANDOFF ≤max 行、启动文件齐全 → ok；>' + REENTRY_OK_TOKENS + '、HANDOFF 超行或缺失启动文件 → warn；>' + REENTRY_WARN_TOKENS + ' 或 HANDOFF 超 max×1.2 → bad；无 HANDOFF → unknown（headDrift/ageHours 保留为值，漂移/新鲜度由 check 的 handoff-freshness 判定；v0.3.1/ADR-0009）',
  feedbackClosure: 'highOpen=0 且中位关闭 ≤' + MEDIAN_CLOSE_OK + 'h → ok；highOpen ≥ ' + HIGH_BAD + ' → bad；highOpen>0/未闭环 >' + OPEN_WARN + '/中位 >' + MEDIAN_CLOSE_OK + 'h → warn；无反馈记录 → unknown',
  frictionRecurrence: '最大复现 <2 → ok；=2 → warn；≥3 → bad；无摩擦 → unknown',
  acceptanceCoverage: 'acceptance ≥' + ACCEPTANCE_MIN + ' 条、health 通过率 ≥' + Math.round(PASS_RATIO_OK * 100) + '%、不 stale → ok；health.ok=false → bad；缺失/落后/覆盖不足 → warn；acceptance 与 health 都为空 → unknown',
  methodDrift: 'outdated=0 → ok；1-2 → warn；>2 → bad；无登记项目 → unknown',
  teamThroughput: 'unowned=0 且平均关闭 ≤24h → ok；unowned>0 或平均 >24h → warn；无任务卡 → unknown',
  validationCoverage: 'coverage ≥' + Math.round(VALIDATION_OK * 100) + '% 且 highUnverified=0 → ok；coverage <' + Math.round(VALIDATION_OK * 100) + '% 或 highUnverified>0 → warn；coverage <' + Math.round(VALIDATION_BAD * 100) + '% 或 highUnverified ≥' + VALIDATION_HIGH_BAD + ' → bad；无 player/user 已关闭反馈 → unknown',
  toolEfficiency: '未启用 config.efficiency.enabled（opt-in）→ unknown，不视为失败；已启用但 report.v1.json 缺失/不可解析 → unknown；report.generatedAt 超过 max(2×windowDays, 7) 天 → 至少 warn；否则继承 report.status（report 侧阈值：慢调用率 ok ≤8% / warn ≤15% / bad >15%，p95 ok ≤8s / warn ≤20s，shellCalls < minCalls → unknown；ADR-0010 本机标定）'
};

const STATUS_SYMBOL = { ok: '✓', warn: '⚠', bad: '✗', unknown: '?' };

function warnOnce(list, message) {
  if (!list.includes(message)) list.push(message);
}

function loadRetros(ctx, warnings) {
  const items = [];
  for (const file of listDirFiles(ctx.paths.retro, (name) => name.endsWith('.json'))) {
    const retro = readJson(file, null);
    if (!isObject(retro)) {
      warnOnce(warnings, relPosix(ctx.root, file) + ' 不是合法 JSON，已跳过');
      continue;
    }
    const result = validateRetro(retro, relPosix(ctx.root, file));
    if (!result.ok) {
      for (const issue of result.errors) warnOnce(warnings, issue.path + '：' + issue.message);
      continue;
    }
    items.push(retro);
  }
  return items.sort((a, b) => String(a.generatedAt).localeCompare(String(b.generatedAt)) || String(a.id).localeCompare(String(b.id)));
}

function loadFeedbacks(ctx, warnings) {
  const items = [];
  for (const file of listDirFiles(ctx.paths.feedback, (name) => name.endsWith('.json'))) {
    const feedback = readJson(file, null);
    if (!isObject(feedback)) {
      warnOnce(warnings, relPosix(ctx.root, file) + ' 不是合法 JSON，已跳过');
      continue;
    }
    const result = validateFeedback(feedback, relPosix(ctx.root, file));
    if (!result.ok) {
      for (const issue of result.errors) warnOnce(warnings, issue.path + '：' + issue.message);
      continue;
    }
    items.push(feedback);
  }
  return items;
}

function loadTasks(ctx, warnings) {
  const items = [];
  for (const file of listDirFiles(ctx.paths.tasks, (name) => name.endsWith('.json'))) {
    const task = readJson(file, null);
    if (!isObject(task)) continue;
    const result = validateTask(task, relPosix(ctx.root, file));
    if (!result.ok) {
      for (const issue of result.errors) warnOnce(warnings, issue.path + '：' + issue.message);
      continue;
    }
    items.push(task);
  }
  return items;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function finiteNumberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function daysBetween(fromIso, toIso) {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return (to - from) / 86400000;
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? round1((sorted[mid - 1] + sorted[mid]) / 2) : round1(sorted[mid]);
}

function metricIterationVelocity(ctx, now) {
  const retros = loadRetros(ctx, []);
  const value = { retros: retros.length, avgCommits: null, avgSpanDays: null, daysSinceLastRetro: null };
  if (retros.length === 0) {
    return {
      value,
      status: 'unknown',
      action: '还没有 retro：跑完一轮迭代后用 metaf retro 记录，迭代速度才可测量。'
    };
  }
  const commits = retros.map((retro) => (typeof retro.commits === 'number' ? retro.commits : null)).filter((item) => item != null);
  if (commits.length > 0) value.avgCommits = round1(commits.reduce((sum, item) => sum + item, 0) / commits.length);
  const spans = [];
  for (let i = 1; i < retros.length; i += 1) {
    const span = daysBetween(retros[i - 1].generatedAt, retros[i].generatedAt);
    if (span != null) spans.push(span);
  }
  if (spans.length > 0) value.avgSpanDays = round1(spans.reduce((sum, item) => sum + item, 0) / spans.length);
  value.daysSinceLastRetro = round1(daysBetween(retros[retros.length - 1].generatedAt, now.toISOString()) || 0);
  const healthy = value.avgCommits != null
    && value.avgCommits >= VELOCITY_AVG_MIN
    && value.avgCommits <= VELOCITY_AVG_MAX
    && value.daysSinceLastRetro <= VELOCITY_DAYS_OK;
  if (healthy) {
    return { value, status: 'ok', action: '迭代节奏健康：avgCommits ' + value.avgCommits + '、距上次 retro ' + value.daysSinceLastRetro + ' 天，保持「小步提交 + retro 收尾」。' };
  }
  const detail = 'avgCommits ' + (value.avgCommits == null ? '缺数字' : value.avgCommits) + '、距上次 retro ' + value.daysSinceLastRetro + ' 天';
  return {
    value,
    status: 'warn',
    action: '迭代速度偏离健康区（' + detail + '）：拆小/合并任务、缩短迭代，并补带 commits 数字的 retro。'
  };
}

function metricReentryCost(ctx) {
  const mdFile = ctx.paths.handoffMd;
  const jsonFile = ctx.paths.handoffJson;
  const value = {
    handoffLines: null,
    tokenEstimate: null,
    headDrift: null,
    ageHours: null,
    reentryTokens: null,
    breakdown: { handoff: null, agents: null, state: null }
  };
  if (!pathExists(mdFile)) {
    return {
      value,
      status: 'unknown',
      action: '没有 HANDOFF：先运行 metaf handoff 生成交接包，新会话回接成本（HANDOFF+AGENTS.md+project/state.json）才可测量。'
    };
  }
  const text = ctx.readText(mdFile, '');
  const json = readJson(jsonFile, null);
  value.handoffLines = countLines(text);
  value.tokenEstimate = (json && json.stats && typeof json.stats.tokenEstimate === 'number') ? json.stats.tokenEstimate : tokenEstimate(text);
  const jsonHead = json && json.git ? json.git.head : null;
  const currentHead = ctx.git ? ctx.git.head : null;
  if (jsonHead && currentHead) {
    const a = String(jsonHead);
    const b = String(currentHead);
    value.headDrift = !(b.startsWith(a) || a.startsWith(b));
  } else {
    value.headDrift = null;
  }
  if (json && json.generatedAt) {
    const age = daysBetween(json.generatedAt, new Date().toISOString());
    value.ageHours = age == null ? null : round1(age * 24);
  }
  // reentryCost 2.0（v0.3.1 / ADR-0009）：新会话必读 = HANDOFF + AGENTS.md + project/state.json。
  // 旧字段（handoffLines/tokenEstimate/headDrift/ageHours）语义不变；headDrift/ageHours 保留为值，
  // 漂移/新鲜度由 metaf check 的 handoff-freshness 判定（同一事实不在指标里重复告警）。
  const agentsText = ctx.readText(ctx.paths.agentsFile, null);
  const stateText = ctx.readText(ctx.paths.stateFile, null);
  const missing = [];
  if (agentsText == null) missing.push('AGENTS.md');
  if (stateText == null) missing.push('project/state.json');
  value.breakdown.handoff = value.tokenEstimate;
  value.breakdown.agents = agentsText == null ? null : tokenEstimate(agentsText);
  value.breakdown.state = stateText == null ? null : tokenEstimate(stateText);
  value.reentryTokens = (value.breakdown.handoff || 0) + (value.breakdown.agents || 0) + (value.breakdown.state || 0);
  const maxLines = (ctx.config && ctx.config.handoff && ctx.config.handoff.maxLines) || 160;
  const handoffIssue = value.handoffLines > maxLines * 1.2
    ? { status: 'bad', text: 'HANDOFF ' + value.handoffLines + ' 行超行预算 ' + maxLines + ' 的 1.2 倍' }
    : value.handoffLines > maxLines
      ? { status: 'warn', text: 'HANDOFF ' + value.handoffLines + ' 行超行预算 ' + maxLines }
      : null;
  const totalIssue = value.reentryTokens > REENTRY_WARN_TOKENS
    ? { status: 'bad', text: '全量回接 ' + value.reentryTokens + ' tok 超 bad 线 ' + REENTRY_WARN_TOKENS }
    : value.reentryTokens > REENTRY_OK_TOKENS
      ? { status: 'warn', text: '全量回接 ' + value.reentryTokens + ' tok 超 ok 线 ' + REENTRY_OK_TOKENS }
      : null;
  const missingIssue = missing.length ? { status: 'warn', text: '缺 ' + missing.join(' / ') + '（回接成本被低估）' } : null;
  const issues = [totalIssue, handoffIssue, missingIssue].filter(Boolean);
  const status = issues.some((issue) => issue.status === 'bad') ? 'bad' : (issues.length ? 'warn' : 'ok');
  const components = [
    { name: 'AGENTS.md', tokens: value.breakdown.agents, bytes: agentsText == null ? null : Buffer.byteLength(agentsText, 'utf8'), fix: '把流程/历史细节迁到 docs/，AGENTS.md 只保留启动约束与导航' },
    { name: 'project/state.json', tokens: value.breakdown.state, bytes: stateText == null ? null : Buffer.byteLength(stateText, 'utf8'), fix: '把 state 的大字段（metrics、历史明细）迁到 project/metrics/health.json 与 project/ 子文件，state 只留引用' },
    { name: 'HANDOFF.md', tokens: value.breakdown.handoff, bytes: Buffer.byteLength(text, 'utf8'), fix: '重跑 metaf handoff，细节移进契约/文档，HANDOFF 只保留 L0' }
  ].filter((item) => item.tokens != null).sort((a, b) => b.tokens - a.tokens);
  const biggest = components[0] || { name: 'HANDOFF+AGENTS+state', tokens: value.reentryTokens, bytes: null, fix: '按 L0/L1/L2 分层：下次会话必读只留 L0，其余进契约/文档' };
  const size = biggest.bytes == null ? '' : ' / ' + Math.round(biggest.bytes / 1024) + 'KB';
  const missingSuffix = missing.length && (totalIssue || handoffIssue) ? '；另缺 ' + missing.join(' / ') : '';
  let action;
  if (totalIssue && totalIssue.status === 'bad') {
    action = '全量回接成本 ' + value.reentryTokens + ' tok 超 ' + REENTRY_WARN_TOKENS + '：优先压缩占比最大的 ' + biggest.name + '（' + biggest.tokens + ' tok' + size + '）——' + biggest.fix + '；改完重跑 metaf metrics 复验。' + missingSuffix;
  } else if (handoffIssue && handoffIssue.status === 'bad') {
    action = 'HANDOFF ' + value.handoffLines + ' 行超行预算 ' + maxLines + ' 的 1.2 倍：' + '把细节移进契约/文档/project/，重跑 metaf handoff 控制 ≤' + maxLines + ' 行；改完重跑 metaf metrics 复验。' + missingSuffix;
  } else if (totalIssue) {
    action = '全量回接 ' + value.reentryTokens + ' tok 已超目标 ' + REENTRY_OK_TOKENS + '（bad 线 ' + REENTRY_WARN_TOKENS + '）：优先压缩占比最大的 ' + biggest.name + '（' + biggest.tokens + ' tok' + size + '）——' + biggest.fix + '；下次新增必读内容前先问「新会话真的必须读吗」，改完重跑 metaf metrics 复验。' + missingSuffix;
  } else if (handoffIssue) {
    action = 'HANDOFF ' + value.handoffLines + ' 行超预算 ' + maxLines + '：把细节移进契约/文档后重跑 metaf handoff，控制 ≤' + maxLines + ' 行。' + missingSuffix;
  } else if (missingIssue) {
    action = '缺 ' + missing.join(' / ') + '：新会话启动必读不完整，全量回接成本被低估；用 metaf adopt（已有项目）或 metaf init 补齐启动文件，或确认本项目不需要并记录理由。';
  } else {
    action = '回接成本健康：HANDOFF+AGENTS+state = ' + value.reentryTokens + ' tok（HANDOFF ' + value.breakdown.handoff + ' / AGENTS ' + value.breakdown.agents + ' / state ' + value.breakdown.state + '）；保持 ≤' + REENTRY_OK_TOKENS + ' tok，新增必读内容前先问「下次会话真的必须读吗」。';
  }
  return { value, status, action };
}

function metricFeedbackClosure(ctx, now) {
  const value = { open: null, fixed: null, highOpen: null, medianCloseHours: null };
  if (!pathExists(ctx.paths.feedback)) {
    return {
      value,
      status: 'unknown',
      action: '还没有 feedback 目录：用 metaf feedback add 记录第一条用户反馈，闭环率才有输入。'
    };
  }
  const items = loadFeedbacks(ctx, []);
  if (items.length === 0) {
    return {
      value,
      status: 'unknown',
      action: 'project/feedback/ 为空：记录玩家/用户/测试反馈（metaf feedback add），否则无法验收「用户是否感知到」。'
    };
  }
  const openStatuses = ['open', 'triaged', 'planned'];
  const closeHours = [];
  value.open = 0;
  value.fixed = 0;
  value.highOpen = 0;
  for (const feedback of items) {
    if (openStatuses.includes(feedback.status)) {
      value.open += 1;
      if (feedback.severity === 'high') value.highOpen += 1;
    } else if (feedback.status === 'fixed') {
      value.fixed += 1;
    }
    if (!openStatuses.includes(feedback.status)) {
      const resolution = feedback.resolution || {};
      const closedAt = resolution.at || (Array.isArray(feedback.history) && feedback.history.length > 0 ? feedback.history[feedback.history.length - 1].at : null);
      const hours = closedAt ? daysBetween(feedback.createdAt, closedAt) : null;
      if (hours != null) closeHours.push(hours * 24);
    }
  }
  value.medianCloseHours = median(closeHours);
  const medianOk = value.medianCloseHours == null || value.medianCloseHours <= MEDIAN_CLOSE_OK;
  if (value.highOpen === 0 && medianOk && value.open <= OPEN_WARN) {
    return { value, status: 'ok', action: '反馈闭环节奏健康：high 全部闭环、中位关闭 ≤' + MEDIAN_CLOSE_OK + 'h，继续保持关闭必写 resolution + 感知证据。' };
  }
  if (value.highOpen >= HIGH_BAD) {
    return { value, status: 'bad', action: 'high 未闭环 ' + value.highOpen + ' 条：立即排进任务卡、指定 owner，并给出可验证的修复结论。' };
  }
  return {
    value,
    status: 'warn',
    action: '存在未闭环反馈（high ' + value.highOpen + ' · 总 ' + value.open + ' · 中位关闭 ' + (value.medianCloseHours == null ? '未知' : value.medianCloseHours + 'h') + '）：执行 metaf feedback list --severity high 并 triage/close。'
  };
}

// validationCoverage（第 8 指标，falseGreen 侧）：玩家/用户已关闭反馈是否带可读闭环证据。
// 定义按 RFC-20261205-01 P5：withEvidence = resolution.verifiedBy 非空。
// 注意：feedback.evidence[] 是「问题证据」（截图/导出路径），不等于「验证证据」，故不计入。
function hasClosedLoopEvidence(feedback) {
  const resolution = isObject(feedback.resolution) ? feedback.resolution : {};
  return isNonEmptyString(resolution.verifiedBy);
}

function metricValidationCoverage(ctx) {
  const value = { playerClosed: 0, withEvidence: 0, coverage: null, highUnverified: 0, falseGreenRate: null };
  if (!pathExists(ctx.paths.feedback)) {
    return {
      value,
      status: 'unknown',
      action: '还没有 feedback 目录：用 metaf feedback add 记录玩家/用户反馈，并在关闭时回填 resolution.verifiedBy，闭环证据覆盖才可测量。'
    };
  }
  const playerClosed = [];
  const unverified = [];
  for (const feedback of loadFeedbacks(ctx, [])) {
    if (!VALIDATION_SOURCES.includes(feedback.source)) continue;
    if (['open', 'triaged', 'planned'].includes(feedback.status)) continue;
    playerClosed.push(feedback);
    if (!hasClosedLoopEvidence(feedback)) unverified.push(feedback);
  }
  value.playerClosed = playerClosed.length;
  value.withEvidence = playerClosed.length - unverified.length;
  value.highUnverified = unverified.filter((feedback) => feedback.severity === 'high').length;
  if (playerClosed.length === 0) {
    return {
      value,
      status: 'unknown',
      action: '无 player/user 已关闭反馈：先记录玩家反馈并在 fixed 时回填 resolution.verifiedBy（测试/截图/玩家复验路径），否则无法判断是否「工程全绿、玩家未验」。'
    };
  }
  value.coverage = round3(value.withEvidence / value.playerClosed);
  value.falseGreenRate = round3(1 - value.coverage);
  const ids = unverified.map((feedback) => feedback.id).slice(0, 5);
  const pending = ids.length ? '待补：' + ids.join('、') + (unverified.length > ids.length ? ' 等 ' + unverified.length + ' 条' : '') + '。' : '';
  const summary = 'coverage ' + Math.round(value.coverage * 100) + '%（' + value.withEvidence + '/' + value.playerClosed + '）· high 无证据 ' + value.highUnverified + ' 条';
  if (value.coverage < VALIDATION_BAD || value.highUnverified >= VALIDATION_HIGH_BAD) {
    return {
      value,
      status: 'bad',
      action: '玩家闭环证据严重不足（' + summary + '）：逐条回填 project/feedback/<id>.json 的 resolution.verifiedBy（测试/截图/真实数据/玩家复验路径），或把 status 退回 triaged 重开；并通知对应项目在交付前补验证，未验证不得宣称 fixed。' + pending
    };
  }
  if (value.coverage >= VALIDATION_OK && value.highUnverified === 0) {
    return { value, status: 'ok', action: '闭环证据覆盖健康（' + summary + '）：保持 fixed 必带可读 verifiedBy（玩家复验/截图/测试/真实数据），不拿工程全绿冒充玩家已验。' };
  }
  return {
    value,
    status: 'warn',
    action: '闭环证据不足（' + summary + '）：回填 resolution.verifiedBy（测试/截图/真实数据/玩家复验路径），或在下一轮迭代复验后关闭。' + pending
  };
}

function collectFrictionRecords(ctx, warnings) {
  const seen = new Set();
  const entries = [];
  const addRetro = (project, retro) => {
    const key = String(project) + '|' + String(retro.id);
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ project, retro });
  };
  for (const retro of loadRetros(ctx, warnings)) addRetro((ctx.config && ctx.config.name) || 'this', retro);
  if (pathExists(join(ctx.root, 'experience', 'records'))) {
    const loaded = loadExperienceRecords(ctx);
    for (const warning of loaded.warnings) warnOnce(warnings, warning);
    for (const entry of loaded.retros) addRetro(entry.project, entry.retro);
  }
  return entries;
}

function metricFrictionRecurrence(ctx) {
  const warnings = [];
  const records = collectFrictionRecords(ctx, warnings);
  const groups = new Map();
  let total = 0;
  for (const { project, retro } of records) {
    for (const friction of retro.frictions || []) {
      total += 1;
      const fingerprint = String(friction.tag) + ':' + normalizeSpace(friction.detail || '').toLowerCase();
      const entry = groups.get(fingerprint) || { fingerprint, count: 0, projects: new Set(), maxSeverity: 'low' };
      entry.count += 1;
      entry.projects.add(project);
      const weight = { high: 3, med: 2, low: 1 };
      if ((weight[friction.severity] || 0) > (weight[entry.maxSeverity] || 0)) entry.maxSeverity = friction.severity;
      groups.set(fingerprint, entry);
    }
  }
  const sorted = [...groups.values()]
    .map((entry) => ({ fingerprint: entry.fingerprint, count: entry.count, projects: [...entry.projects].sort(), maxSeverity: entry.maxSeverity }))
    .sort((a, b) => b.count - a.count || a.fingerprint.localeCompare(b.fingerprint));
  const top = sorted.slice(0, 5).map((entry) => ({ fingerprint: entry.fingerprint, count: entry.count, projects: entry.projects }));
  const value = { top };
  if (total === 0) {
    return {
      value,
      status: 'unknown',
      action: '没有摩擦记录：retro 里写 frictions，跨项目复现模式才可聚合（metaf lab sync）。'
    };
  }
  const maxCount = sorted[0] ? sorted[0].count : 0;
  if (maxCount >= 3) {
    const bad = sorted.filter((entry) => entry.count >= 3);
    return {
      value,
      status: 'bad',
      action: '摩擦复现 ≥3 的指纹 ' + bad.length + ' 个（最高 ×' + maxCount + '）：立即立 RFC / 改 API 或检查，禁止再手写一遍。'
    };
  }
  if (maxCount === 2) {
    return { value, status: 'warn', action: '同一摩擦复现 2 次：已达升级门槛，开 RFC / 改模板或 check，并在下次 sync 验证复现率下降。' };
  }
  return { value, status: 'ok', action: '摩擦暂未复现：下一轮 retro 继续记录并按 tag 聚合，观察跨项目信号。' };
}

function metricAcceptanceCoverage(ctx) {
  const config = ctx.config || {};
  const acceptanceEntries = Array.isArray(config.acceptance) ? config.acceptance.length : 0;
  const health = readJson(join(ctx.paths.metrics, 'health.json'), null);
  const value = { acceptanceEntries, healthChecks: 0, passing: 0, stale: null };
  if (!isObject(health)) {
    if (acceptanceEntries === 0) {
      return {
        value,
        status: 'unknown',
        action: '没有 acceptance 与 health 数据：在 project/config.json 写 acceptance，并生成 project/metrics/health.json。'
      };
    }
    return {
      value,
      status: 'warn',
      action: '缺少 project/metrics/health.json：跑 test/check 后写健康快照，验收覆盖才可验证（修复：npm test 后写 health）。'
    };
  }
  const checks = isObject(health.checks) ? Object.values(health.checks) : [];
  value.healthChecks = checks.length;
  value.passing = checks.filter((check) => isObject(check) && check.ok === true).length;
  if (health.gitHead && ctx.git && ctx.git.head) {
    value.stale = !(String(ctx.git.head).startsWith(String(health.gitHead)) || String(health.gitHead).startsWith(String(ctx.git.head)));
  } else if (health.generatedAt && ctx.git && ctx.git.lastCommitTime) {
    value.stale = Date.parse(health.generatedAt) < Date.parse(ctx.git.lastCommitTime);
  } else {
    value.stale = null;
  }
  if (health.ok === false) {
    return { value, status: 'bad', action: '健康检查存在失败项：先修红项并重跑验收，再继续方法优化（不能带着红项谈覆盖）。' };
  }
  const passRatio = value.healthChecks > 0 ? value.passing / value.healthChecks : 0;
  if (value.stale === true) {
    return { value, status: 'warn', action: 'health 落后 HEAD：重跑验收取数并刷新 health.json，stale 的覆盖率不算数。' };
  }
  if (acceptanceEntries < ACCEPTANCE_MIN) {
    return { value, status: 'warn', action: 'acceptance 条目 ' + acceptanceEntries + ' 条（< ' + ACCEPTANCE_MIN + '）：补 test/verify/screenshot/data 类验收，覆盖才可测。' };
  }
  if (value.healthChecks === 0) {
    return { value, status: 'warn', action: '缺少 health 检查项：至少写一个可复现检查（测试/截图/数据）到 project/metrics/health.json。' };
  }
  if (passRatio < PASS_RATIO_OK) {
    return { value, status: 'warn', action: 'health 通过率 ' + Math.round(passRatio * 100) + '% (< ' + Math.round(PASS_RATIO_OK * 100) + '%)：先修失败检查并重跑验收，再谈覆盖。' };
  }
  return { value, status: 'ok', action: '验收覆盖可用：保持 acceptance 命令与 health 同步更新，每次交付都留证据。' };
}

function resolveToolkitLabel(root, config, pkg) {
  if (!config || !config.toolkit || !pkg) return null;
  const toolkit = config.toolkit;
  if (pkg.name === toolkit) return toolkit + ' ' + (pkg.version || '');
  const dep = (pkg.dependencies && pkg.dependencies[toolkit]) || (pkg.devDependencies && pkg.devDependencies[toolkit]) || null;
  if (!dep) return toolkit;
  if (typeof dep === 'string' && (dep.startsWith('file:') || dep.startsWith('link:'))) {
    const nested = readJson(resolve(root, dep.slice(5), 'package.json'), null);
    return toolkit + ' ' + ((nested && nested.version) || dep);
  }
  return toolkit + ' ' + dep;
}

function metricMethodDrift(ctx) {
  const thisKit = (ctx.kit && ctx.kit.version) || '未知';
  const configured = (ctx.metafConfig && ctx.metafConfig.projects) || [];
  const value = { thisKit, projects: [], outdated: 0 };
  for (const project of configured) {
    const target = resolve(ctx.root, project.path || '.');
    let root = null;
    try {
      root = pathExists(target) ? findRepoRoot(target) : null;
    } catch (err) {
      root = null;
    }
    if (!root) {
      value.projects.push({ name: project.name, toolkit: null });
      continue;
    }
    const pkg = readJson(join(root, 'package.json'), null);
    const config = readJson(join(root, 'project', 'config.json'), null);
    value.projects.push({ name: project.name, toolkit: resolveToolkitLabel(root, config, pkg) });
    const metaConfig = readJson(join(root, '.metaf', 'config.json'), null);
    if (isObject(metaConfig) && metaConfig.kitVersion && metaConfig.kitVersion !== thisKit) value.outdated += 1;
  }
  value.projects.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  if (value.projects.length === 0) {
    return {
      value,
      status: 'unknown',
      action: '没有登记接入项目：在 metaf.config.json 写 projects，kit 版本漂移才可观测。'
    };
  }
  const unresolved = value.projects.filter((project) => project.toolkit == null).length;
  if (unresolved === value.projects.length) {
    return {
      value,
      status: 'unknown',
      action: '登记项目全部无法只读解析：检查 metaf.config.json 的项目 path 是否相对本项目根目录可解析。'
    };
  }
  if (unresolved > 0) {
    return { value, status: 'warn', action: '有 ' + unresolved + ' 个登记项目路径不可用：修正 metaf.config.json 的 path（相对项目根目录），否则漂移判断不完整。' };
  }
  if (value.outdated > 2) {
    return { value, status: 'bad', action: '有 ' + value.outdated + ' 个项目 kit 版本落后：批量运行 metaf upgrade --check 排期迁移，版本漂移会让经验格式失真。' };
  }
  if (value.outdated > 0) {
    return { value, status: 'warn', action: '有 ' + value.outdated + ' 个项目 kit 版本落后：运行 metaf upgrade --check，升级后再吸收经验格式。' };
  }
  return { value, status: 'ok', action: 'kit 版本一致：合并前保持 contracts/FORMATS 冻结，升级走 semver + manifest。' };
}

function metricTeamThroughput(ctx) {
  const tasks = loadTasks(ctx, []);
  const value = { done: 0, open: 0, claimed: 0, unowned: 0, avgCloseHours: null };
  if (tasks.length === 0) {
    return { value, status: 'unknown', action: '没有任务卡：用 metaf task new 建卡并标 owner，团队吞吐才可测量。' };
  }
  const closeHours = [];
  for (const task of tasks) {
    if (task.status === 'done') {
      value.done += 1;
      const hours = daysBetween(task.createdAt, task.updatedAt);
      if (hours != null) closeHours.push(hours * 24);
    } else if (task.status === 'claimed') {
      value.claimed += 1;
    } else {
      value.open += 1;
      if (!task.owner) value.unowned += 1;
    }
  }
  value.avgCloseHours = median(closeHours);
  if (value.unowned > 0) {
    return { value, status: 'warn', action: '存在 ' + value.unowned + ' 个无主任务：立即指定 owner 或关闭，避免并行空转（写域必须先定人）。' };
  }
  if (value.avgCloseHours != null && value.avgCloseHours > 24) {
    return { value, status: 'warn', action: '任务平均关闭 ' + value.avgCloseHours + 'h（> 24h）：拆小任务卡、claim 后 24h 内出首版，done 必带 result。' };
  }
  return { value, status: 'ok', action: '吞吐正常：保持任务卡小步、done 必带 result，claim 后 24h 内出首版。' };
}

// toolEfficiency（第 9 指标，v0.4 / ADR-0010 / FORMATS §16 §19）：数据源 project/efficiency/report.v1.json。
// 指标侧只做「继承 report.status + 缺失/过期判定」，阈值判定归报告生成侧（metaf eff report / analyze.statusOf），
// 不在这里重复实现第二套阈值，避免两处口径打架。未启用 = opt-in：unknown + opt-in 动作，不视为失败。
function metricToolEfficiency(ctx, now) {
  const config = isObject(ctx.config && ctx.config.efficiency) ? ctx.config.efficiency : null;
  const windowDays = config && typeof config.windowDays === 'number' && Number.isFinite(config.windowDays) && config.windowDays > 0
    ? config.windowDays
    : EFFICIENCY_DEFAULT_WINDOW_DAYS;
  const value = {
    enabled: false,
    calls: null,
    shellCalls: null,
    slowCalls: null,
    slowRatio: null,
    p50Ms: null,
    p95Ms: null,
    slowTimeShare: null,
    foregroundLongCalls: null,
    backgroundedLongCalls: null,
    openFindings: null,
    windowDays,
    reportGeneratedAt: null
  };
  const ingest = 'metaf eff ingest && metaf eff report';
  if (!config || config.enabled !== true) {
    return {
      value,
      status: 'unknown',
      action: '工具调用效率未启用（opt-in）：在 project/config.json 增加 "efficiency": {"enabled": true} 后运行 ' + ingest + '，第 9 指标才有数据（旧项目零影响，不视为失败）。'
    };
  }
  value.enabled = true;
  const state = readReportState(ctx);
  const report = isObject(state && state.report) ? state.report : null;
  if (!report) {
    const why = state && state.error
      ? '效率报告无法解析（' + state.error + '）'
      : '尚未生成 project/efficiency/report.v1.json';
    return {
      value,
      status: 'unknown',
      action: '工具调用效率已启用但' + why + '：运行 ' + ingest + ' 生成报告（Node ≥24 才有 DSH zstd 适配器，否则 metaf eff ingest --source jsonl --in <file> 接入通用 JSONL）。'
    };
  }
  const summary = isObject(report.summary) ? report.summary : {};
  value.calls = finiteNumberOrNull(summary.calls);
  value.shellCalls = finiteNumberOrNull(summary.shellCalls);
  value.slowCalls = finiteNumberOrNull(summary.slowCalls);
  value.slowRatio = finiteNumberOrNull(summary.slowRatio);
  value.p50Ms = finiteNumberOrNull(summary.p50Ms);
  value.p95Ms = finiteNumberOrNull(summary.p95Ms);
  value.slowTimeShare = finiteNumberOrNull(summary.slowTimeShare);
  value.foregroundLongCalls = finiteNumberOrNull(summary.foregroundLongCalls);
  value.backgroundedLongCalls = finiteNumberOrNull(summary.backgroundedLongCalls);
  value.reportGeneratedAt = typeof report.generatedAt === 'string' ? report.generatedAt : null;
  const plan = readPlan(ctx);
  const planItems = isObject(plan) && Array.isArray(plan.items) ? plan.items : [];
  const openItems = planItems.filter((item) => isObject(item) && item.status === 'open');
  value.openFindings = openItems.length;
  const reportStatus = EFFICIENCY_REPORT_STATUSES.includes(report.status) ? report.status : 'unknown';
  const ageDays = value.reportGeneratedAt ? daysBetween(value.reportGeneratedAt, now.toISOString()) : null;
  const staleAfterDays = Math.max(2 * windowDays, EFFICIENCY_STALE_MIN_DAYS);
  const stale = ageDays != null && ageDays > staleAfterDays;
  // 过期 => 至少 warn（报告本身 bad 保持 bad）；其余继承 report.status（报告 unknown => unknown）。
  const status = stale ? (reportStatus === 'bad' ? 'bad' : 'warn') : reportStatus;
  const findings = Array.isArray(report.findings) ? report.findings.filter(isObject) : [];
  const top = findings[0] || openItems[0] || null;
  const topName = top ? truncate(String(top.title || top.code || 'top finding'), 60) : '';
  const topEstimate = top && finiteNumberOrNull(top.estimateSavingsMs) != null
    ? '（可回收 ' + Math.round(top.estimateSavingsMs / 1000) + 's，estimate 是方向性估算、不是实测承诺）'
    : '';
  const snapshotText = 'calls ' + fmt(value.calls) + ' · 慢调用率 ' + (value.slowRatio == null ? '—' : Math.round(value.slowRatio * 1000) / 10 + '%') + ' · p50 ' + fmt(value.p50Ms) + 'ms · p95 ' + fmt(value.p95Ms) + 'ms';
  const staleText = stale
    ? '报告已过期（' + round1(ageDays) + ' 天 > ' + staleAfterDays + ' 天）：先复跑 ' + ingest + '；'
    : '';
  const rerun = '复跑：' + ingest + '；把 finding 落成反馈与结构修复：metaf eff plan --promote。';
  if (status === 'bad' || status === 'warn') {
    const lead = status === 'bad' ? '工具调用效率超预算（bad）' : '工具调用效率需关注（warn）';
    return {
      value,
      status,
      action: lead + '：' + snapshotText + '。' + staleText + (top ? '优先修 top finding「' + topName + '」' + topEstimate + '，' : '') + '按结构动作修（后台优先/范围收窄/证据复用/批处理/默认命令预算/登记例外），' + rerun
    };
  }
  if (status === 'ok') {
    return {
      value,
      status,
      action: '工具调用效率健康：' + snapshotText + '，保持 >5s 命令后台化与范围收窄；' + rerun
    };
  }
  return {
    value,
    status: 'unknown',
    action: '工具调用效率报告样本不足（unknown，shellCalls < minCalls 不猜）：' + snapshotText + '。继续采集后复跑 ' + ingest + '；结构问题用 metaf eff plan --promote 落成反馈。'
  };
}

export function computeMetrics(ctx) {
  const now = new Date();
  const metrics = {
    iterationVelocity: metricIterationVelocity(ctx, now),
    reentryCost: metricReentryCost(ctx),
    feedbackClosure: metricFeedbackClosure(ctx, now),
    frictionRecurrence: metricFrictionRecurrence(ctx),
    acceptanceCoverage: metricAcceptanceCoverage(ctx),
    methodDrift: metricMethodDrift(ctx),
    teamThroughput: metricTeamThroughput(ctx),
    validationCoverage: metricValidationCoverage(ctx),
    toolEfficiency: metricToolEfficiency(ctx, now)
  };
  const actions = Object.entries(metrics).map(([name, metric], index) => (index + 1) + '. ' + name + '：' + metric.action);
  return { schemaVersion: 1, generatedAt: localIso(now), project: (ctx.config && ctx.config.name) || '', metrics, actions };
}

function fmt(value) {
  return value == null ? '—' : String(value);
}

function compactValue(name, value) {
  switch (name) {
    case 'iterationVelocity': return 'retros ' + fmt(value.retros) + ' · avgCommits ' + fmt(value.avgCommits) + ' · avgSpanDays ' + fmt(value.avgSpanDays) + ' · daysSinceLastRetro ' + fmt(value.daysSinceLastRetro);
    case 'reentryCost': {
      const breakdown = isObject(value.breakdown) ? value.breakdown : {};
      return '回接 tokens ' + fmt(value.reentryTokens) + '（handoff ' + fmt(breakdown.handoff) + ' / agents ' + fmt(breakdown.agents) + ' / state ' + fmt(breakdown.state) + '） · handoff ' + fmt(value.handoffLines) + ' 行 · headDrift ' + fmt(value.headDrift) + ' · age ' + fmt(value.ageHours) + 'h';
    }
    case 'feedbackClosure': return 'open ' + fmt(value.open) + ' · fixed ' + fmt(value.fixed) + ' · highOpen ' + fmt(value.highOpen) + ' · medianClose ' + fmt(value.medianCloseHours) + 'h';
    case 'frictionRecurrence': {
      const top = Array.isArray(value.top) ? value.top : [];
      return 'top ' + top.length + (top[0] ? ' · 首位 ×' + top[0].count + ' ' + truncate(top[0].fingerprint, 40) : '');
    }
    case 'acceptanceCoverage': return 'acceptance ' + fmt(value.acceptanceEntries) + ' · health ' + fmt(value.passing) + '/' + fmt(value.healthChecks) + ' · stale ' + fmt(value.stale);
    case 'methodDrift': return 'thisKit ' + fmt(value.thisKit) + ' · projects ' + (Array.isArray(value.projects) ? value.projects.length : 0) + ' · outdated ' + fmt(value.outdated);
    case 'teamThroughput': return 'done ' + fmt(value.done) + ' · open ' + fmt(value.open) + ' · claimed ' + fmt(value.claimed) + ' · unowned ' + fmt(value.unowned) + ' · avgClose ' + fmt(value.avgCloseHours) + 'h';
    case 'validationCoverage': return 'playerClosed ' + fmt(value.playerClosed) + ' · withEvidence ' + fmt(value.withEvidence) + ' · coverage ' + (value.coverage == null ? '—' : Math.round(value.coverage * 100) + '%') + ' · highUnverified ' + fmt(value.highUnverified) + ' · falseGreenRate ' + (value.falseGreenRate == null ? '—' : Math.round(value.falseGreenRate * 100) + '%');
    case 'toolEfficiency': {
      if (!value || value.enabled !== true) return '未启用（opt-in）';
      return 'calls ' + fmt(value.calls) + ' · 慢调用率 ' + (value.slowRatio == null ? '—' : Math.round(value.slowRatio * 1000) / 10 + '%') + ' · p50 ' + fmt(value.p50Ms) + 'ms · p95 ' + fmt(value.p95Ms) + 'ms · 开放 finding ' + fmt(value.openFindings) + ' · 窗口 ' + fmt(value.windowDays) + ' 天';
    }
    default: return JSON.stringify(value);
  }
}

// 趋势：每次运行追加 metrics/history.jsonl（一行一个快照，保留最近 200 条）；报告用「与上次对比」。
function historyPath(ctx) {
  return join(ctx.paths.metricsTop, 'history.jsonl');
}

function parseHistoryLine(line, index) {
  let payload;
  try {
    payload = JSON.parse(line);
  } catch (err) {
    return null;
  }
  if (!isObject(payload) || !isObject(payload.statuses) || !isObject(payload.metrics)) return null;
  return {
    index,
    project: typeof payload.project === 'string' ? payload.project : '',
    generatedAt: typeof payload.generatedAt === 'string' ? payload.generatedAt : '未知时间',
    statuses: payload.statuses,
    metrics: payload.metrics
  };
}

function loadHistory(ctx) {
  const file = historyPath(ctx);
  const lines = readText(file, '').split('\n').map((line) => line.trim()).filter(Boolean);
  const items = [];
  for (const line of lines) {
    const parsed = parseHistoryLine(line, items.length + 1);
    if (parsed) items.push(parsed);
  }
  return { file, lines, items };
}

function historySnapshot(result) {
  return {
    schemaVersion: 1,
    generatedAt: result.generatedAt,
    project: result.project,
    statuses: Object.fromEntries(Object.entries(result.metrics).map(([name, metric]) => [name, metric.status])),
    metrics: Object.fromEntries(Object.entries(result.metrics).map(([name, metric]) => [name, metric.value]))
  };
}

function appendHistory(ctx, result, history) {
  const lines = [...history.lines, JSON.stringify(historySnapshot(result))].slice(-HISTORY_MAX_LINES);
  writeText(history.file, lines.join('\n') + '\n');
  return lines.length;
}

function buildTrend(result, history) {
  if (!history) return { mode: 'disabled' };
  const previous = history.items.length ? history.items[history.items.length - 1] : null;
  if (!previous) return { mode: 'first', metricCount: Object.keys(result.metrics).length };
  const statusChanges = [];
  const valueChanges = [];
  const unchanged = [];
  for (const [name, metric] of Object.entries(result.metrics)) {
    const prevStatus = typeof previous.statuses[name] === 'string' ? previous.statuses[name] : 'unknown';
    if (prevStatus !== metric.status) statusChanges.push({ name, from: prevStatus, to: metric.status });
    const prevValue = isObject(previous.metrics[name]) ? previous.metrics[name] : {};
    const prevCompact = compactValue(name, prevValue);
    const currentCompact = compactValue(name, metric.value);
    if (prevCompact !== currentCompact) valueChanges.push({ name, from: prevCompact, to: currentCompact });
    else unchanged.push(name);
  }
  return {
    mode: 'compare',
    previous,
    count: history.items.length,
    metricCount: Object.keys(result.metrics).length,
    statusChanges,
    valueChanges,
    unchanged
  };
}

function pushTrendSection(lines, trend) {
  lines.push('## 与上次对比', '');
  if (trend.mode === 'disabled') {
    lines.push('- 已禁用历史（--no-history）：本次不写 metrics/history.jsonl，也不做趋势对比。');
    lines.push('');
    return;
  }
  if (trend.mode === 'first') {
    lines.push('- 首次快照：metrics/history.jsonl 暂无历史，本次作为基线追加；下次运行可对比。');
    lines.push('');
    return;
  }
  lines.push('- 上次快照：' + trend.previous.generatedAt + '（history 第 ' + trend.count + ' 条）');
  if (trend.statusChanges.length) {
    lines.push('- status 变化：' + trend.statusChanges.map((item) => item.name + ' ' + item.from + ' → ' + item.to).join('；'));
  } else {
    lines.push('- status 变化：无（' + trend.metricCount + ' 项 status 与上次一致）');
  }
  if (trend.valueChanges.length) {
    lines.push('- 关键值变化：');
    for (const item of trend.valueChanges) lines.push('  - ' + item.name + '：上次 ' + item.from + ' → 本次 ' + item.to);
  } else {
    lines.push('- 关键值变化：无');
  }
  if (trend.unchanged.length) lines.push('- 完全未变化：' + trend.unchanged.join('、'));
  lines.push('');
}

function buildMarkdown(result, sample, trend) {
  const lines = [];
  const counts = { ok: 0, warn: 0, bad: 0, unknown: 0 };
  for (const metric of Object.values(result.metrics)) counts[metric.status] += 1;
  lines.push('# MetaForge · 元指标报告（METHOD-REPORT）', '');
  lines.push('> 生成物：由 node bin/metaf.mjs metrics 生成；数据只读 project/、git 与已接入项目，不写项目状态。请勿手改。', '');
  lines.push('## 概览', '');
  lines.push('- 生成时间：' + result.generatedAt);
  lines.push('- 项目：' + result.project);
  lines.push('- status 统计：ok ' + counts.ok + ' · warn ' + counts.warn + ' · bad ' + counts.bad + ' · unknown ' + counts.unknown);
  if (sample) {
    lines.push('- 样本量：retro ' + sample.retros + ' 条 · feedback ' + sample.feedback + ' 条 · task ' + sample.tasks + ' 个（单项目/单轮 retro 的结论只作方向参考）。');
  }
  lines.push('- 诚实性：unknown 表示数据不足，不做猜测（spec/08 §4）；ok 与 bad 一起报，不选择性报告。');
  lines.push('- 说明：每个指标必须映射一个动作（ADR-0003），warn/bad 的动作需进 state.nextActions 或任务卡。');
  lines.push('');
  pushTrendSection(lines, trend || { mode: 'disabled' });
  lines.push('## 指标表', '');
  lines.push('| 指标 | status | 关键值 | 建议动作 |');
  lines.push('| --- | --- | --- | --- |');
  for (const [name, metric] of Object.entries(result.metrics)) {
    lines.push('| ' + name + ' | ' + metric.status + ' | ' + compactValue(name, metric.value) + ' | ' + metric.action + ' |');
  }
  lines.push('');
  lines.push('## 指标明细', '');
  for (const [name, metric] of Object.entries(result.metrics)) {
    lines.push('### ' + name + ' · ' + metric.status);
    lines.push('- 阈值：' + (THRESHOLDS[name] || '—'));
    lines.push('- 值：' + JSON.stringify(metric.value));
    lines.push('- 动作：' + metric.action);
    lines.push('');
  }
  lines.push('## 建议动作', '');
  for (const action of result.actions) lines.push(action);
  lines.push('');
  return lines.join('\n');
}

function resolveOutPath(ctx, out) {
  if (!out) return null;
  return out.startsWith('/') ? out : resolve(ctx.root, out);
}

export async function run(ctx, argv, globals) {
  const { options } = parseArgs(argv, { booleans: ['no-history', 'readonly'] });
  if (!ctx.paths) throw usageError('当前目录不是 MetaForge 项目（缺少 project/config.json）');
  // --readonly（v0.3，契约 contracts/CLI.md §3.8 / contracts/FORMATS.md §16）：
  // 零写入只读评估；与 --out/--no-history 同时出现时 --readonly 优先，忽略写参数（也不读写 history）。
  const readonly = Boolean(options.readonly);
  const noHistory = readonly || Boolean(options['no-history']);
  const history = noHistory ? null : loadHistory(ctx);
  const result = computeMetrics(ctx);
  if (readonly) result.readonly = true;
  const trend = buildTrend(result, history);
  const jsonPath = resolveOutPath(ctx, options.out) || join(ctx.paths.metricsTop, 'method.json');
  const markdownPath = join(ctx.paths.metricsTop, 'METHOD-REPORT.md');
  if (!readonly) {
    ensureDir(dirname(jsonPath));
    ensureDir(dirname(markdownPath));
    writeJson(jsonPath, result);
    writeText(markdownPath, buildMarkdown(result, { retros: loadRetros(ctx, []).length, feedback: loadFeedbacks(ctx, []).length, tasks: loadTasks(ctx, []).length }, trend));
  }
  const historyCount = noHistory ? null : appendHistory(ctx, result, history);
  if (globals && globals.json) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return 0;
  }
  if (globals && globals.quiet) return 0;
  const lines = [
    'MetaForge 元指标 · ' + result.project + ' · ' + result.generatedAt,
    ''
  ];
  for (const [name, metric] of Object.entries(result.metrics)) {
    lines.push(STATUS_SYMBOL[metric.status] + ' ' + name.padEnd(20) + ' ' + metric.status.padEnd(7) + ' ' + compactValue(name, metric.value));
  }
  lines.push('');
  lines.push('建议动作：');
  for (const action of result.actions) lines.push('  ' + action);
  lines.push('');
  if (readonly) {
    lines.push('只读：--readonly 零写入（未写 metrics/method.json、metrics/METHOD-REPORT.md、metrics/history.jsonl；human 报告即本输出）');
  } else {
    lines.push('快照：' + relPosix(ctx.root, jsonPath) + ' · 报告：' + relPosix(ctx.root, markdownPath));
    if (noHistory) {
      lines.push('历史：--no-history 未写 metrics/history.jsonl（不做趋势对比）');
    } else {
      lines.push('历史：' + relPosix(ctx.root, history.file) + '（追加后 ' + historyCount + ' 条）');
      if (trend.mode === 'first') lines.push('趋势：首次快照（下次运行生成「与上次对比」）');
      else lines.push('趋势：status 变化 ' + trend.statusChanges.length + ' 项 · 关键值变化 ' + trend.valueChanges.length + ' 项');
    }
  }
  process.stdout.write(lines.join('\n') + '\n');
  return 0;
}

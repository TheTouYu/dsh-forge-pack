// metaf eff：工具调用效率命令族（contracts/CLI.md §3.10、contracts/FORMATS.md §19、ADR-0010）。
// 子命令：ingest / report / top / plan / advise / bench / check。只读写本仓库 project/efficiency/，不联网。
// evaluateEfficiency 由 check.mjs 提供并在此转发，供 metaf check 的 tool-efficiency 检查复用。
import { isAbsolute, join } from 'node:path';

import { parseArgs } from '../core/args.mjs';
import { runtimeError, usageError } from '../core/errors.mjs';
import { isObject, relPosix } from '../core/util.mjs';

import { adviseCommand, findConfigBudget } from './advise.mjs';
import { analyzeWithContext, readPlan, readReport, readReportState, resolveBudgets, writeReport } from './analyze.mjs';
import { benchCommand, DEFAULT_RUNS, DEFAULT_WARMUP, prefersReducedSampling, saveBench } from './bench.mjs';
import { evaluateEfficiency } from './check.mjs';
import { buildPlan, promoteFindings, writePlan } from './plan.mjs';
import { CLASSES, classifyCommand, isShellRecord, normalizeCommand } from './rules.mjs';
import { ingest, loadCalls } from './telemetry.mjs';
import { buildTrend, readBaselineState, renderTrendLines, saveBaseline } from './trend.mjs';

export { evaluateEfficiency };

export const help = [
  'metaf eff · 工具调用效率（v0.4，opt-in；契约 CLI §3.10 / FORMATS §19）',
  '',
  '用法：',
  '  metaf eff ingest [--source auto|dsh|jsonl] [--sessions <dir>] [--in <file>] [--all-projects] [--keep-days <n>]',
  '  metaf eff report [--window <days>] [--no-write] [--json] [--save-baseline]',
  '  metaf eff top [--n <count>] [--window <days>] [--json]',
  '  metaf eff plan [--promote] [--no-write] [--json]',
  '  metaf eff advise --cmd "<command>" [--json]',
  '  metaf eff bench [--runs <n>] [--warmup <n>] [--budget-ms <ms>] [--save] [--json] -- <command...>',
  '  metaf eff trend [--baseline <file>] [--window <days>] [--json]',
  '  metaf eff guide [--json]',
  '  metaf eff check [--strict] [--json]',
  '',
  '作用域：只读写本仓库 project/efficiency/；不联网；未配置 config.efficiency 也能用（opt-in）。',
  '口径：blockedMs = 模型可见阻塞时间，runtimeMs = 进程时长；只有前台阻塞 >slowMs 才算慢调用（ADR-0010）。',
  '数据源：DSH session（Node>=24 且存在 ~/.dsh/sessions）或 --source jsonl --in <file>。',
  '判定基数：basis = shell − 例外 − 测量命令（metaf eff 自身调用透明计入 summary，但不参与 status/findings）。',
  '退出码：0 成功/ok；1 门禁失败（eff check bad，--strict 时 warn）；2 用法错误；3 运行时错误。'
].join('\n');

const STATUS_SYMBOL = { ok: '✓', warn: '⚠', bad: '✗', unknown: '?' };
const FIX_INGEST = 'metaf eff ingest';
const FIX_REPORT = 'metaf eff report';
const FIX_BASELINE = 'metaf eff report --save-baseline';

// guide 排序：高危类放最前（设计 §3），其余按 CLASSES 原顺序。
const GUIDE_PRIORITY = ['file-dump', 'test-suite', 'wait-poll', 'network-fetch', 'powershell'];
const GUIDE_SEVERITY = {
  'file-dump': 'high',
  'test-suite': 'high',
  'wait-poll': 'high',
  'network-fetch': 'high',
  'powershell': 'high',
  'unbounded-scan': 'med',
  'git-history': 'med',
  'build-compile': 'med',
  'python-script': 'med',
  'long-node-script': 'med',
  'server-foreground': 'med',
  other: 'low'
};

function isJson(globals) {
  return Boolean(globals && globals.json);
}

function isQuiet(globals) {
  return Boolean(globals && globals.quiet);
}

function printLines(lines) {
  process.stdout.write(lines.join('\n') + '\n');
}

function writeJsonOut(value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

function fmtMs(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms)) return '未知';
  if (ms >= 1000) return Math.round(ms / 100) / 10 + 's';
  return Math.round(ms) + 'ms';
}

function fmtPercent(value) {
  const ratio = Number(value);
  if (!Number.isFinite(ratio)) return '未知';
  return Math.round(ratio * 1000) / 10 + '%';
}

function fmtTime(value) {
  if (!value) return '未知';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '未知';
  const pad = (n) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

function findOption(options, keys) {
  for (const key of keys) {
    if (options[key] !== undefined && options[key] !== null && options[key] !== '') return options[key];
  }
  return null;
}

function intOption(options, keys, label, min) {
  const raw = findOption(options, keys);
  if (raw === null) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < min) {
    throw usageError(label + ' 需要 >= ' + min + ' 的整数（收到：' + raw + '）');
  }
  return num;
}

function numberOption(options, keys, label, min) {
  const raw = findOption(options, keys);
  if (raw === null) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min) {
    throw usageError(label + ' 需要 >= ' + min + ' 的数字（收到：' + raw + '）');
  }
  return num;
}

function recordsOf(loaded) {
  if (Array.isArray(loaded)) return loaded;
  if (isObject(loaded) && Array.isArray(loaded.records)) return loaded.records;
  return [];
}

function classCodeOf(record) {
  const command = typeof record.command === 'string' ? record.command : '';
  if (!command) return 'other';
  const entry = classifyCommand(command);
  if (typeof entry === 'string') return entry;
  return isObject(entry) && entry.code ? entry.code : 'other';
}

// 人类可读的单行命令摘要（JSON 保留原文；多行命令折叠成一行并截断）。
function oneLineCommand(command, max = 140) {
  const text = String(command == null ? '' : command).replace(/\s*\r?\n\s*/g, ' ⏎ ').trim();
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)) + '…';
}

function classTitleOf(command) {
  const entry = classifyCommand(command);
  return isObject(entry) && entry.title ? entry.title : '';
}

// ---------- ingest ----------
async function effIngest(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, { booleans: ['all-projects'] });
  if (positional.length) throw usageError('eff ingest 不接受位置参数：' + positional.join(' ') + '（修复：metaf eff ingest --source jsonl --in <file>）');
  const source = findOption(options, ['source']) === null ? 'auto' : String(findOption(options, ['source']));
  if (!['auto', 'dsh', 'jsonl'].includes(source)) throw usageError('--source 只支持 auto|dsh|jsonl（收到：' + source + '）');
  const inputFile = findOption(options, ['in', 'inFile']);
  if (source === 'jsonl' && !inputFile) throw usageError('--source jsonl 需要 --in <file>（修复：metaf eff ingest --source jsonl --in calls.jsonl）');
  const sessionsDir = findOption(options, ['sessions', 'sessionsDir']);
  const keepDays = intOption(options, ['keep-days'], '--keep-days', 1);
  const ingestOptions = { source, allProjects: Boolean(options['all-projects']) };
  if (sessionsDir) ingestOptions.sessionsDir = sessionsDir;
  if (inputFile) ingestOptions.inputFile = inputFile;
  if (keepDays !== null) ingestOptions.keepDays = keepDays;

  const result = await ingest(ctx, ingestOptions);
  if (isJson(globals)) {
    writeJsonOut({ ok: true, ...(isObject(result) ? result : {}) });
    return 0;
  }
  if (isQuiet(globals)) return 0;
  const lines = [
    '采集：source=' + (result.source || source) + ' · 会话 ' + (result.sessionsScanned ?? 0) + '（变更 ' + (result.sessionsChanged ?? 0) + '）' +
      ' · 记录 ' + (result.recordsTotal ?? 0) + '（新增 ' + (result.recordsAdded ?? 0) + ' / 移除 ' + (result.recordsRemoved ?? 0) + '）' +
      ' · ' + (result.elapsedMs ?? 0) + 'ms',
    '缓存：' + relPosix(ctx.root, ctx.paths.efficiencyCallsFile) + ' · ' + relPosix(ctx.root, ctx.paths.efficiencyStateFile) + '（gitignore，只写本仓库）'
  ];
  if (Array.isArray(result.warnings) && result.warnings.length) {
    lines.push('警告：');
    for (const warning of result.warnings.slice(0, 5)) lines.push('  - ' + (typeof warning === 'string' ? warning : JSON.stringify(warning)));
  }
  printLines(lines);
  return 0;
}

// ---------- report ----------
async function effReport(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, { booleans: ['no-write', 'save-baseline'] });
  if (positional.length) throw usageError('eff report 不接受位置参数：' + positional.join(' '));
  const windowDays = intOption(options, ['window'], '--window', 1);
  const loadOptions = windowDays === null ? {} : { windowDays };
  const loaded = loadCalls(ctx, loadOptions);
  const analyzeOptions = windowDays === null ? {} : { windowDays };
  const report = analyzeWithContext(ctx, recordsOf(loaded), analyzeOptions);
  let written = null;
  if (!options['no-write']) written = writeReport(ctx, report);
  // 显式 --save-baseline 才固化基线（默认不动，避免把临时窗口写成验收基准）。
  let baselineWritten = null;
  if (options['save-baseline']) baselineWritten = saveBaseline(ctx, report);
  if (isJson(globals)) {
    writeJsonOut(options['save-baseline'] ? { ...report, savedBaseline: baselineWritten ? relPosix(ctx.root, baselineWritten.path) : null } : report);
    return 0;
  }
  if (isQuiet(globals)) return 0;
  const summary = isObject(report.summary) ? report.summary : {};
  const lines = [
    '效率报告 · ' + (report.project || '') + ' · ' + (report.generatedAt || '') + ' · 窗口 ' + (isObject(report.window) ? report.window.days : '?') + ' 天',
    STATUS_SYMBOL[report.status] + ' 判定：' + report.status,
    '调用 ' + (summary.calls ?? 0) + ' · shell ' + (summary.shellCalls ?? 0) + ' · 慢调用 ' + (summary.slowCalls ?? 0) + '（' + fmtPercent(summary.slowRatio) + '）· 慢调用占用阻塞时间 ' + fmtPercent(summary.slowTimeShare),
    '阻塞 p50 ' + fmtMs(summary.p50Ms) + ' · p95 ' + fmtMs(summary.p95Ms) + ' · max ' + fmtMs(summary.maxMs) + ' · 前台长调用 ' + (summary.foregroundLongCalls ?? 0) + ' / 已后台化 ' + (summary.backgroundedLongCalls ?? 0),
    '阻塞合计 ' + fmtMs(summary.blockedMs) + ' · 会话 ' + (summary.sessions ?? 0) + ' · 错误 ' + (summary.errorCalls ?? 0)
  ];
  const basis = isObject(report.basis) ? report.basis : summary;
  lines.push('判定基数（不含例外/测量）：shell ' + (basis.shellCalls ?? summary.shellCalls) + ' · 慢 ' + (basis.slowCalls ?? summary.slowCalls) + '（' + fmtPercent(basis.slowRatio ?? summary.slowRatio) + '）· p95 ' + fmtMs(basis.p95Ms ?? summary.p95Ms));
  const measurement = isObject(report.measurement) ? report.measurement : null;
  if (measurement && Number(measurement.calls) > 0) {
    lines.push('测量命令：' + measurement.calls + ' 次 · ' + fmtMs(measurement.blockedMs) + ' · 占 shell 阻塞 ' + fmtPercent(measurement.share) + '（不计入判定基数）');
  }
  const classes = Array.isArray(report.classes) ? report.classes.slice(0, 5) : [];
  if (classes.length) {
    lines.push('慢调用分类（按阻塞时间）：');
    for (const item of classes) lines.push('  - ' + item.code + ' · ' + fmtMs(item.blockedMs) + ' · ' + item.calls + ' 次 · 估算可回收 ' + fmtMs(item.estimateSavingsMs));
  }
  const findings = Array.isArray(report.findings) ? report.findings : [];
  if (findings.length) {
    lines.push('结构修复项（' + findings.length + ' 条，按估算收益排序）：');
    for (const item of findings.slice(0, 3)) lines.push('  - [' + item.severity + '] ' + item.title + ' · 估算 ' + fmtMs(item.estimateSavingsMs));
  }
  const exceptions = Array.isArray(report.exceptions) ? report.exceptions : [];
  if (exceptions.length) lines.push('例外登记命中 ' + exceptions.length + ' 条（透明计入 summary，不进入 findings）');
  if (Array.isArray(report.warnings) && report.warnings.length) {
    lines.push('警告：');
    for (const warning of report.warnings.slice(0, 5)) lines.push('  - ' + (typeof warning === 'string' ? warning : JSON.stringify(warning)));
  }
  lines.push(written && written.jsonPath ? '写入：' + relPosix(ctx.root, written.jsonPath) + ' · ' + relPosix(ctx.root, written.mdPath) : '只读：--no-write 未写文件');
  if (baselineWritten) lines.push('基线：' + relPosix(ctx.root, baselineWritten.path) + '（--save-baseline 显式固化，供 metaf eff trend 同口径复测）');
  lines.push('下一步：metaf eff trend 复测 · metaf eff guide 卫生卡 · metaf eff plan --promote 把 finding 落成反馈');
  printLines(lines);
  return 0;
}

// ---------- top ----------
async function effTop(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, {});
  if (positional.length) throw usageError('eff top 不接受位置参数：' + positional.join(' '));
  const nOption = intOption(options, ['n'], '--n', 1);
  const count = nOption === null ? 10 : nOption;
  const windowDays = intOption(options, ['window'], '--window', 1);
  const loaded = loadCalls(ctx, windowDays === null ? {} : { windowDays });
  const allRecords = recordsOf(loaded).filter((record) => isObject(record));
  // 与 report.topSlow 同口径：只列 shell 调用；非 shell 的 wait_agent/job_output 是显式等待，
  // 单独计数透传（ADR-0010 §告警：不进入 shell 慢调用统计，避免把协作等待误判成命令低效）。
  const nonShellCalls = allRecords.filter((record) => !isShellRecord(record)).length;
  const records = allRecords
    .filter(isShellRecord)
    .filter((record) => Number.isFinite(Number(record.blockedMs)) && Number(record.blockedMs) > 0)
    .sort((a, b) => Number(b.blockedMs) - Number(a.blockedMs))
    .slice(0, count);
  const items = records.map((record) => ({
    id: record.id || null,
    at: record.startedAt ? new Date(Number(record.startedAt)).toISOString() : null,
    tool: record.tool || null,
    mode: record.mode || 'unknown',
    blockedMs: Number(record.blockedMs) || 0,
    runtimeMs: Number(record.runtimeMs) || 0,
    class: classCodeOf(record),
    command: typeof record.command === 'string' ? record.command : null,
    session: record.session || null
  }));
  if (isJson(globals)) {
    writeJsonOut({ ok: true, window: { days: windowDays === null ? null : windowDays }, count: items.length, nonShellCalls, items });
    return 0;
  }
  if (isQuiet(globals)) return 0;
  const lines = ['最慢 shell 调用（' + (windowDays === null ? '默认窗口' : '窗口 ' + windowDays + ' 天') + ' · 前 ' + count + ' 条）'];
  if (nonShellCalls > 0) lines.push('（非 shell 显式等待 ' + nonShellCalls + ' 条不计入慢调用统计——ADR-0010 §告警口径）');
  if (!items.length) {
    lines.push('（窗口内暂无工具调用记录；先运行 ' + FIX_INGEST + '）');
  } else {
    items.forEach((item, index) => {
      lines.push('  ' + String(index + 1).padStart(2, ' ') + '. ' + fmtMs(item.blockedMs).padStart(7, ' ') + ' · ' + String(item.mode).padEnd(10, ' ') + ' · ' + String(item.class).padEnd(18, ' ') + ' · ' + oneLineCommand(item.command || item.tool || '') + '  [' + fmtTime(item.at) + ']');
    });
  }
  printLines(lines);
  return 0;
}

// ---------- plan ----------
async function effPlan(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, { booleans: ['promote', 'no-write'] });
  if (positional.length) throw usageError('eff plan 不接受位置参数：' + positional.join(' '));
  const report = readReport(ctx);
  if (!report) throw runtimeError('缺少效率报告 ' + relPosix(ctx.root, ctx.paths.efficiencyReportFile) + '（修复：先运行 ' + FIX_INGEST + ' && ' + FIX_REPORT + '）');
  const existingPlan = readPlan(ctx);
  const plan = buildPlan(report, existingPlan ? { existingPlan } : {});
  let written = null;
  if (!options['no-write']) written = writePlan(ctx, plan);
  let promoted = null;
  if (options.promote) {
    promoted = promoteFindings(ctx, plan, {});
    if (!options['no-write']) written = writePlan(ctx, plan);
  }
  const items = Array.isArray(plan.items) ? plan.items : [];
  if (isJson(globals)) {
    writeJsonOut({ ...plan, promoted: promoted || null });
    return 0;
  }
  if (isQuiet(globals)) return 0;
  const lines = ['修复计划 · ' + (plan.project || '') + ' · ' + (plan.generatedAt || '') + ' · ' + items.length + ' 条'];
  const open = items.filter((item) => item.status === 'open');
  if (!items.length) {
    lines.push('（没有需要结构性修复的 finding；继续保持 7 天窗口内的慢调用率）');
  } else {
    items.slice(0, 8).forEach((item) => {
      lines.push('  [' + item.severity + '] ' + item.id + ' · ' + item.kind + ' · ' + item.title + ' · 估算 ' + fmtMs(item.estimateSavingsMs));
      lines.push('      结构动作：' + item.structuralFix);
      lines.push('      验收：' + item.acceptance + (item.feedbackId ? ' · 反馈 ' + item.feedbackId : ''));
    });
    if (items.length > 8) lines.push('  …还有 ' + (items.length - 8) + ' 条，用 --json 查看');
  }
  lines.push('状态：open ' + open.length + ' / 合计 ' + items.length);
  if (promoted) {
    const created = Array.isArray(promoted.created) ? promoted.created : [];
    const skipped = Array.isArray(promoted.skipped) ? promoted.skipped : [];
    lines.push('--promote：新建反馈 ' + created.length + ' 条 · 跳过 ' + skipped.length + ' 条（按指纹去重）');
    for (const item of created.slice(0, 5)) lines.push('  - ' + (item.id || item.feedbackId || '') + ' ← ' + (item.summary || ''));
  } else {
    lines.push('下一步：metaf eff plan --promote 把 open finding 落成 project/feedback/（进入既有闭环）');
  }
  lines.push(written && written.jsonPath ? '写入：' + relPosix(ctx.root, written.jsonPath) : '只读：--no-write 未写文件');
  printLines(lines);
  return 0;
}

// ---------- advise ----------
async function effAdvise(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, {});
  if (positional.length) throw usageError('eff advise 不接受位置参数（命令用 --cmd）');
  const command = findOption(options, ['cmd']);
  if (!command) throw usageError('eff advise 需要 --cmd "<command>"（修复：metaf eff advise --cmd "npm test"）');
  const windowDays = intOption(options, ['window'], '--window', 1);
  const result = adviseCommand(ctx, command, windowDays === null ? {} : { windowDays });
  if (isJson(globals)) {
    writeJsonOut(result);
    return 0;
  }
  if (isQuiet(globals)) return 0;
  const title = classTitleOf(result.command);
  const history = result.history || {};
  const lines = [
    '预检：' + result.command,
    '归一化：' + result.normalized,
    '分类：' + result.class + (title ? '（' + title + '）' : ''),
    history.matched
      ? '历史：匹配 ' + history.calls + ' 次 · p50 ' + fmtMs(history.p50Ms) + ' · p95 ' + fmtMs(history.p95Ms) + ' · max ' + fmtMs(history.maxMs) + ' · 最近 ' + fmtTime(history.lastSeenAt) + '（示例：' + oneLineCommand(history.sampleCommand || '', 100) + '）'
      : '历史：无匹配（confidence=' + result.confidence + '；先跑 ' + FIX_INGEST + ' 采集）',
    '建议：' + (result.recommendation.mode === 'background' ? '后台执行' : '前台执行') + ' · 预算 ' + fmtMs(result.recommendation.budgetMs),
    '理由：' + result.recommendation.reason,
    '替代写法：' + (result.alternative || '无（未命中保守改写规则；如确需加快，用 metaf eff bench -- <命令> 实测后再换）'),
    '置信度：' + result.confidence + '（历史样本 ' + (history.calls || 0) + ' 条）'
  ];
  printLines(lines);
  return 0;
}

// ---------- bench ----------
async function effBench(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, { booleans: ['save'] });
  const command = positional.join(' ').trim();
  if (!command) throw usageError('eff bench 需要要实测的命令（修复：metaf eff bench -- npm test）');
  // 长任务类未显式指定采样次数时默认单次（设计 §4：避免多次全量套件把测量窗口撑爆）；显式参数优先。
  const reducedSampling = prefersReducedSampling(command);
  const explicitRuns = intOption(options, ['runs'], '--runs', 1);
  const explicitWarmup = intOption(options, ['warmup'], '--warmup', 0);
  const runs = explicitRuns === null ? (reducedSampling ? 1 : DEFAULT_RUNS) : explicitRuns;
  const warmup = explicitWarmup === null ? (reducedSampling ? 0 : DEFAULT_WARMUP) : explicitWarmup;
  const explicitBudget = numberOption(options, ['budget-ms'], '--budget-ms', 1);
  const configBudget = findConfigBudget(ctx, normalizeCommand(command));
  const budgetMs = explicitBudget === null ? configBudget : explicitBudget;

  const measured = benchCommand(command, { runs, warmup, cwd: ctx.root });
  const item = {
    command: measured.command,
    runs: measured.runs,
    warmup: measured.warmup,
    samplesMs: measured.samplesMs,
    medianMs: measured.medianMs,
    p95Ms: measured.p95Ms,
    minMs: measured.minMs,
    maxMs: measured.maxMs,
    ok: measured.ok
  };
  if (budgetMs !== null) item.budgetMs = budgetMs;
  if (budgetMs !== null && measured.medianMs > budgetMs) item.ok = false;

  let saved = null;
  if (options.save) saved = saveBench(ctx, item);
  const benchFile = saved ? relPosix(ctx.root, saved.path) : relPosix(ctx.root, ctx.paths.efficiencyBenchFile);

  if (isJson(globals)) {
    writeJsonOut({
      ok: item.ok,
      command: item.command,
      runs: item.runs,
      warmup: item.warmup,
      samplesMs: item.samplesMs,
      medianMs: item.medianMs,
      p95Ms: item.p95Ms,
      minMs: item.minMs,
      maxMs: item.maxMs,
      budgetMs: item.budgetMs ?? null,
      reducedSampling,
      saved: Boolean(saved),
      benchFile,
      failures: measured.failures,
      estimate: true
    });
    return item.ok ? 0 : 1;
  }
  if (isQuiet(globals)) return item.ok ? 0 : 1;
  const lines = [
    '基准：' + item.command,
    '采样：runs ' + item.runs + ' · warmup ' + item.warmup + ' · 样本 ' + item.samplesMs.map((value) => value + 'ms').join(' / '),
    '统计：中位 ' + fmtMs(item.medianMs) + ' · p95 ' + fmtMs(item.p95Ms) + ' · min ' + fmtMs(item.minMs) + ' · max ' + fmtMs(item.maxMs) + '（串行空闲采集，含进程启动开销，方向性参考）'
  ];
  if (budgetMs !== null) {
    lines.push('预算：' + fmtMs(budgetMs) + (explicitBudget !== null ? '（--budget-ms）' : '（config.efficiency.budgets）') + ' → ' +
      (item.ok ? '✓ ok（中位 ' + fmtMs(item.medianMs) + ' ≤ 预算）' : '✗ 超预算（中位 ' + fmtMs(item.medianMs) + ' > 预算）'));
  } else {
    lines.push('预算：未配置（用 --budget-ms 临时指定，或在 config.efficiency.budgets 登记默认预算）');
  }
  if (reducedSampling) {
    lines.push(explicitRuns === null && explicitWarmup === null
      ? '提示：长任务类默认单次采样（runs 1 / warmup 0，显式 --runs/--warmup 优先）；建议后台执行（ops_bash run_in_background → job_output(wait:true)），且测量命令不计入判定基数'
      : '提示：长任务类建议后台执行（ops_bash run_in_background → job_output(wait:true)），且测量命令不计入判定基数');
  }
  if (measured.failures.length) {
    lines.push('失败：');
    for (const failure of measured.failures.slice(0, 5)) lines.push('  - ' + failure);
  }
  lines.push(saved ? '保存：' + benchFile + '（按 command 合并同命令条目）' : '保存：未保存（加 --save 写 bench.v1.json）');
  printLines(lines);
  return item.ok ? 0 : 1;
}

// ---------- check ----------
async function effCheck(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, { booleans: ['strict'] });
  if (positional.length) throw usageError('eff check 不接受位置参数：' + positional.join(' '));
  const result = evaluateEfficiency(ctx, {});
  let payload;
  let gateOk;
  if (!result) {
    payload = {
      ok: true,
      enabled: false,
      status: 'unknown',
      severity: 'warning',
      strict: Boolean(options.strict),
      messages: [{
        severity: 'info',
        path: 'project/config.json',
        message: '未启用 efficiency（opt-in）：在 project/config.json 增加 "efficiency": {"enabled": true}（格式见 FORMATS §19.4）后，运行 ' + FIX_INGEST + ' && ' + FIX_REPORT + ' 启用'
      }],
      detail: '未启用（opt-in）'
    };
    gateOk = true;
  } else {
    const strictFail = Boolean(options.strict) && result.status === 'warn';
    gateOk = result.status !== 'bad' && !strictFail;
    payload = { ...result, ok: gateOk, enabled: true, strict: Boolean(options.strict) };
  }
  if (isJson(globals)) {
    writeJsonOut(payload);
    return gateOk ? 0 : 1;
  }
  if (isQuiet(globals) && gateOk) return 0;
  const lines = ['工具调用效率门禁：' + STATUS_SYMBOL[payload.status] + ' ' + payload.status + ' · ' + payload.detail];
  for (const message of payload.messages) {
    const symbol = message.severity === 'warning' ? '⚠' : '·';
    lines.push('  ' + symbol + ' ' + (message.path ? message.path + '：' : '') + message.message);
  }
  if (payload.status === 'bad') lines.push('结论：失败（status=bad；修复后重跑 metaf eff check）');
  else if (payload.status === 'warn') lines.push('结论：通过（有 ' + payload.messages.filter((item) => item.severity === 'warning').length + ' 条 warning' + (options.strict ? '；--strict 下按失败处理' : '；--strict 下会失败') + '）');
  else if (payload.status === 'unknown') lines.push('结论：未知（数据不足，不计失败；先运行 ' + FIX_INGEST + '）');
  else lines.push('结论：通过');
  printLines(lines);
  return gateOk ? 0 : 1;
}

// ---------- trend ----------
// 同口径复测：current 默认读 report.v1.json；--window 时从 calls 重算（不写文件）。
// 分类 delta 用 raw 对 old baseline；verdict 的 slowRatio 用 basis（设计 §2.3）。
async function effTrend(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, {});
  if (positional.length) throw usageError('eff trend 不接受位置参数：' + positional.join(' '));
  const windowDays = intOption(options, ['window'], '--window', 1);
  const warnings = [];
  const budgets = resolveBudgets(ctx, warnings);
  let current;
  if (windowDays !== null) {
    const loaded = loadCalls(ctx, { windowDays });
    current = analyzeWithContext(ctx, recordsOf(loaded), { windowDays, budgets });
  } else {
    const state = readReportState(ctx);
    if (!state.exists) {
      throw runtimeError('缺少当前效率报告 ' + relPosix(ctx.root, ctx.paths.efficiencyReportFile) + '（修复：先运行 node bin/metaf.mjs eff report，或用 metaf eff trend --window <days> 从 calls 重算）');
    }
    if (state.error) throw runtimeError(state.error + '（修复：重新运行 node bin/metaf.mjs eff report）');
    current = state.report;
  }

  const rawBaseline = findOption(options, ['baseline']);
  const baselinePath = rawBaseline ? (isAbsolute(String(rawBaseline)) ? String(rawBaseline) : join(ctx.root, String(rawBaseline))) : ctx.paths.efficiencyBaselineFile;
  const baselineLabel = rawBaseline ? String(rawBaseline) : relPosix(ctx.root, baselinePath);
  const baselineState = readBaselineState(baselinePath);
  if (!baselineState.exists) {
    throw runtimeError('缺少效率基线文件 ' + baselineLabel + '（修复：先运行 node bin/metaf.mjs ' + FIX_BASELINE + ' 固化基线）');
  }
  if (baselineState.error) throw runtimeError(baselineState.error + '（修复：用 ' + FIX_BASELINE + ' 重新固化）');

  const trend = buildTrend(current, baselineState.baseline, { budgets });
  if (isJson(globals)) {
    writeJsonOut(trend);
    return 0;
  }
  if (isQuiet(globals)) return 0;
  printLines(renderTrendLines(trend));
  return 0;
}

// ---------- guide ----------
// 会话卫生卡：12 类各给 structuralFix + 可复制模板；高危类（file-dump/test-suite/wait-poll/network-fetch/powershell）在前。
function guideItems() {
  const byCode = new Map(CLASSES.map((entry) => [entry.code, entry]));
  const ordered = [];
  for (const code of GUIDE_PRIORITY) {
    const entry = byCode.get(code);
    if (entry) ordered.push(entry);
  }
  for (const entry of CLASSES) {
    if (!GUIDE_PRIORITY.includes(entry.code)) ordered.push(entry);
  }
  return ordered.map((entry) => ({
    code: entry.code,
    title: entry.title,
    severityHint: GUIDE_SEVERITY[entry.code] || 'med',
    structuralFix: entry.structuralFix,
    template: entry.template,
    acceptance: entry.acceptance,
    ownerHint: entry.ownerHint,
    targetReduction: entry.targetReduction
  }));
}

async function effGuide(ctx, argv, globals) {
  const { positional } = parseArgs(argv, {});
  if (positional.length) throw usageError('eff guide 不接受位置参数：' + positional.join(' '));
  const items = guideItems();
  if (isJson(globals)) {
    writeJsonOut({ ok: true, items });
    return 0;
  }
  if (isQuiet(globals)) return 0;
  const lines = ['工具调用效率卫生卡 · 12 类（高危优先；口径见 contracts/FORMATS.md §19 与 spec/12-tool-efficiency.md）', ''];
  for (const item of items) {
    lines.push(item.code + ' · ' + item.title + (item.severityHint === 'high' ? '（高危）' : ''));
    lines.push('  配方：' + item.structuralFix);
    lines.push('  模板：' + item.template);
  }
  lines.push('');
  lines.push('下一步：metaf eff advise --cmd "<命令>" 单命令预检 · metaf eff bench -- <命令> 实测 · metaf eff trend 复测');
  printLines(lines);
  return 0;
}

export async function run(ctx, argv, globals) {
  const sub = argv[0];
  const rest = argv.slice(1);
  if (!sub) throw usageError('缺少子命令（修复：metaf eff ingest|report|top|plan|advise|bench|check|trend|guide；metaf eff --help 查看用法）');
  switch (sub) {
    case 'ingest': return effIngest(ctx, rest, globals);
    case 'report': return effReport(ctx, rest, globals);
    case 'top': return effTop(ctx, rest, globals);
    case 'plan': return effPlan(ctx, rest, globals);
    case 'advise': return effAdvise(ctx, rest, globals);
    case 'bench': return effBench(ctx, rest, globals);
    case 'check': return effCheck(ctx, rest, globals);
    case 'trend': return effTrend(ctx, rest, globals);
    case 'guide': return effGuide(ctx, rest, globals);
    default:
      throw usageError('未知子命令：eff ' + sub + '（修复：metaf eff ingest|report|top|plan|advise|bench|check|trend|guide）');
  }
}

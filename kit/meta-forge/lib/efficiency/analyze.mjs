import { basename } from 'node:path';

import { assertValid, validateEfficiencyPlan, validateEfficiencyReport } from '../core/schema.mjs';
import { isObject, isString, localIso, normalizeSpace, readText, truncate, writeJson, writeText } from '../core/util.mjs';
import { CLASSES, DEFAULT_SLOW_MS, classifyCommand, detectRepeatFamilies, estimateSavingsMs, isMeasurementCommand, isShellRecord, REPEAT_FINDING_CODE } from './rules.mjs';
import { loadCalls } from './telemetry.mjs';

// 诊断层：calls.v1.jsonl → report.v1.json + REPORT.md。
// 契约：contracts/FORMATS.md §19.2（严格字段）、§19.4（配置）；阈值口径：ADR-0010 / spec/12-tool-efficiency.md。

export const DEFAULT_WINDOW_DAYS = 7;

export const DEFAULT_BUDGETS = Object.freeze({
  slowMs: 5000,
  slowRatioWarn: 0.08,
  slowRatioError: 0.15,
  p95WarnMs: 8000,
  p95ErrorMs: 20000,
  foregroundWarnMs: 60000,
  foregroundErrorMs: 120000,
  repeatMinCount: 3,
  minCalls: 20
});

const BUDGET_KEYS = Object.keys(DEFAULT_BUDGETS);
const RATIO_KEYS = ['slowRatioWarn', 'slowRatioError'];
const INTEGER_KEYS = ['minCalls', 'repeatMinCount'];
const DURATION_KEYS = ['p95WarnMs', 'p95ErrorMs', 'foregroundWarnMs', 'foregroundErrorMs'];

function num(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function positiveNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function toMs(value, fallback) {
  if (value == null) return fallback;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function ratio3(numerator, denominator) {
  const den = num(denominator, 0);
  if (den <= 0) return 0;
  return Math.round((num(numerator, 0) / den) * 1000) / 1000;
}

function pct(value) {
  return (Math.round(num(value, 0) * 1000) / 10) + '%';
}

function seconds(ms) {
  return Math.round(num(ms, 0) / 1000);
}

// 最近秩分位数（确定性、无插值）：p ∈ 0-100。
export function quantile(sortedValues, p) {
  if (!Array.isArray(sortedValues) || sortedValues.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sortedValues.length);
  const index = Math.min(sortedValues.length - 1, Math.max(0, rank - 1));
  return sortedValues[index];
}

function configEfficiency(ctx) {
  return ctx && ctx.config && isObject(ctx.config.efficiency) ? ctx.config.efficiency : {};
}

// 读取并校验阈值；非法字段回退默认并把原因 push 进 warnings（CLI §3.10：非法配置不阻塞命令）。
export function resolveBudgets(ctx, warnings = []) {
  const eff = configEfficiency(ctx);
  const budgets = {};
  for (const key of BUDGET_KEYS) {
    const fallback = DEFAULT_BUDGETS[key];
    const raw = eff[key];
    if (raw === undefined || raw === null) {
      budgets[key] = fallback;
      continue;
    }
    const value = Number(raw);
    let ok = Number.isFinite(value) && value >= 0;
    if (ok && RATIO_KEYS.includes(key)) ok = value <= 1;
    if (ok && INTEGER_KEYS.includes(key)) ok = Number.isInteger(value) && value > 0;
    if (ok && (key === 'slowMs' || DURATION_KEYS.includes(key))) ok = value > 0;
    if (ok) budgets[key] = value;
    else {
      budgets[key] = fallback;
      warnings.push('config.efficiency.' + key + ' 非法（' + JSON.stringify(raw) + '），已回退默认 ' + fallback);
    }
  }
  for (const pair of [['slowRatioWarn', 'slowRatioError', '慢调用率'], ['p95WarnMs', 'p95ErrorMs', 'p95'], ['foregroundWarnMs', 'foregroundErrorMs', '前台单次']]) {
    const [warnKey, errorKey, label] = pair;
    if (budgets[warnKey] > budgets[errorKey]) {
      warnings.push('config.efficiency 阈值倒挂（' + label + ' warn > error），' + warnKey + '/' + errorKey + ' 已回退默认');
      budgets[warnKey] = DEFAULT_BUDGETS[warnKey];
      budgets[errorKey] = DEFAULT_BUDGETS[errorKey];
    }
  }
  return budgets;
}

export function resolveWindowDays(ctx) {
  const eff = configEfficiency(ctx);
  const days = Number(eff.windowDays);
  return Number.isFinite(days) && days > 0 ? Math.floor(days) : DEFAULT_WINDOW_DAYS;
}

function reportStateOf(ctx) {
  const file = ctx.paths.efficiencyReportFile;
  const text = readText(file, null);
  if (text == null) return { exists: false, report: null, error: null, file, raw: null };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { exists: true, report: null, error: 'report.v1.json 不是合法 JSON：' + err.message, file, raw: null };
  }
  const validation = validateEfficiencyReport(parsed, 'project/efficiency/report.v1.json');
  if (!validation.ok) {
    const detail = validation.errors.slice(0, 3).map((issue) => issue.path + ' ' + issue.message).join('；');
    return { exists: true, report: null, error: 'report.v1.json 校验失败：' + detail, file, raw: parsed };
  }
  return { exists: true, report: parsed, error: null, file, raw: parsed };
}

export function readReportState(ctx) {
  return reportStateOf(ctx);
}

export function readReport(ctx) {
  return reportStateOf(ctx).report;
}

function planStateOf(ctx) {
  const file = ctx.paths.efficiencyPlanFile;
  const text = readText(file, null);
  if (text == null) return { exists: false, plan: null, error: null, file, raw: null };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { exists: true, plan: null, error: 'plan.v1.json 不是合法 JSON：' + err.message, file, raw: null };
  }
  const validation = validateEfficiencyPlan(parsed, 'project/efficiency/plan.v1.json');
  if (!validation.ok) {
    const detail = validation.errors.slice(0, 3).map((issue) => issue.path + ' ' + issue.message).join('；');
    return { exists: true, plan: null, error: 'plan.v1.json 校验失败：' + detail, file, raw: parsed };
  }
  return { exists: true, plan: parsed, error: null, file, raw: parsed };
}

export function readPlanState(ctx) {
  return planStateOf(ctx);
}

export function readPlan(ctx) {
  return planStateOf(ctx).plan;
}

// exceptions.json + config.efficiency.ignorePatterns（FORMATS §19.4/§19.5）。pattern 支持子串或 /regex/。
function compileMatcher(pattern) {
  const text = String(pattern);
  if (text.length > 2 && text.startsWith('/') && text.lastIndexOf('/') > 0) {
    const last = text.lastIndexOf('/');
    const flags = text.slice(last + 1) || 'i';
    try {
      const regexp = new RegExp(text.slice(1, last), flags);
      return (command) => regexp.test(String(command));
    } catch (err) {
      return null;
    }
  }
  const needle = text.toLowerCase();
  return (command) => String(command).toLowerCase().includes(needle);
}

function loadExceptionMatchers(ctx, warnings) {
  const entries = [];
  const text = readText(ctx.paths.efficiencyExceptionsFile, null);
  if (text != null) {
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      warnings.push('exceptions.json 不是合法 JSON，已忽略（修复：按 FORMATS §19.5 重写）');
    }
    const items = parsed && Array.isArray(parsed.items) ? parsed.items : Array.isArray(parsed) ? parsed : [];
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (!isObject(item) || !isString(item.pattern) || !item.pattern.trim()) {
        warnings.push('exceptions.json items[' + index + '] 缺少 pattern，已忽略');
        continue;
      }
      const reason = isString(item.reason) ? item.reason.trim() : '';
      if (!reason) warnings.push('exceptions.json 条目「' + item.pattern + '」缺少 reason，报告与 check 视为未登记理由');
      entries.push({ pattern: item.pattern.trim(), reason, owner: isString(item.owner) ? item.owner : null, since: isString(item.since) ? item.since : null, source: 'exceptions.json' });
    }
  }
  const ignore = configEfficiency(ctx).ignorePatterns;
  if (Array.isArray(ignore)) {
    for (const pattern of ignore) {
      if (isString(pattern) && pattern.trim()) {
        entries.push({ pattern: pattern.trim(), reason: 'config.efficiency.ignorePatterns', owner: null, since: null, source: 'config' });
      }
    }
  }
  const matchers = [];
  for (const entry of entries) {
    const test = compileMatcher(entry.pattern);
    if (!test) {
      warnings.push('例外规则无法解析：' + entry.pattern + '（支持子串或 /regex/），已忽略');
      continue;
    }
    matchers.push({ ...entry, test });
  }
  return matchers;
}

function severityOf(estimate) {
  if (estimate >= 60000) return 'high';
  if (estimate >= 10000) return 'med';
  return 'low';
}

function projectLabel(project, fallback) {
  if (!isString(project) || !project.trim()) return fallback;
  const parts = project.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : fallback;
}

function distinctSources(records) {
  const sources = [...new Set(records.map((record) => record.source).filter((value) => isString(value) && value))];
  if (sources.length === 0) return 'unknown';
  if (sources.length === 1) return sources[0];
  return 'mixed';
}

function buildFindings(classStats, repeatFamilies, warnings) {
  const findings = [];
  for (const stat of classStats.values()) {
    const calls = stat.calls - stat.exemptCalls - stat.measurementCalls;
    const blockedMs = stat.blockedMs - stat.exemptBlockedMs - stat.measurementBlockedMs;
    if (calls <= 0 || blockedMs <= 0) continue;
    const estimate = estimateSavingsMs(stat.entry, blockedMs);
    if (estimate <= 0) continue;
    const evidence = [];
    const topCommands = [...stat.commands].sort((a, b) => b.blockedMs - a.blockedMs).slice(0, 3);
    for (const item of topCommands) {
      evidence.push('blockedMs=' + Math.round(item.blockedMs) + ' · ' + truncate(normalizeSpace(item.command), 120));
    }
    for (const family of repeatFamilies) {
      if (classifyCommand(family.sampleCommand).code !== stat.entry.code) continue;
      evidence.push('重复家族：' + truncate(normalizeSpace(family.sampleCommand), 100) + ' ×' + family.count + '（' + seconds(family.blockedMs) + 's）');
      break;
    }
    if (stat.exemptCalls > 0) evidence.push('另有 ' + stat.exemptCalls + ' 次已登记例外（' + seconds(stat.exemptBlockedMs) + 's），不计入该条');
    findings.push({
      code: stat.entry.code,
      title: stat.entry.title + '：' + calls + ' 次阻塞 ' + seconds(blockedMs) + 's',
      severity: severityOf(estimate),
      calls,
      blockedMs: Math.round(blockedMs),
      estimateSavingsMs: estimate,
      evidence,
      structuralFix: stat.entry.structuralFix,
      acceptance: stat.entry.acceptance,
      ownerHint: stat.entry.ownerHint
    });
  }
  for (const family of repeatFamilies) {
    const estimate = Math.round(num(family.blockedMs, 0) * 0.5); // repeat-family 固定系数 0.5（Lead 决策 / spec/12 §4）
    if (estimate <= 0) continue;
    findings.push({
      code: REPEAT_FINDING_CODE,
      title: '重复命令家族：' + truncate(normalizeSpace(family.sampleCommand), 80) + ' ×' + family.count + '（' + seconds(family.blockedMs) + 's）',
      severity: severityOf(estimate),
      calls: family.count,
      blockedMs: Math.round(family.blockedMs),
      estimateSavingsMs: estimate,
      evidence: [truncate(normalizeSpace(family.sampleCommand), 200), family.hint],
      structuralFix: '把重复命令合并为一次批处理/脚本，或在证据复用中缓存结果；同一输入不重复执行',
      acceptance: '7 天内该家族调用次数下降 ≥50%，或登记例外',
      ownerHint: 'project'
    });
  }
  findings.sort((a, b) => b.estimateSavingsMs - a.estimateSavingsMs || b.blockedMs - a.blockedMs || a.code.localeCompare(b.code));
  if (findings.length > 20) warnings.push('findings 超过 20 条，已按估算可回收时间截断（完整分类见 classes/repeats）');
  return findings.slice(0, 20);
}

// 严格 FORMATS §19.2：exceptions 命中记录计入 summary（透明），但不进 findings/status；
// 判定基数另存 report.basis（额外字段，validator 允许），供 statusOf / metrics 复用。
export function analyzeWithContext(ctx, records, options = {}) {
  const warnings = [];
  let inputRecords = records;
  let opts = options;
  if (!Array.isArray(records)) {
    opts = isObject(records) ? records : {};
    const loaded = loadCalls(ctx, { windowDays: opts.windowDays, now: opts.now });
    inputRecords = loaded.records;
    warnings.push(...loaded.warnings);
  }
  const nowMs = toMs(opts.now, Date.now());
  const windowDays = positiveNumber(opts.windowDays) || resolveWindowDays(ctx);
  const budgets = isObject(opts.budgets) ? { ...DEFAULT_BUDGETS, ...opts.budgets } : resolveBudgets(ctx, warnings);
  const slowMs = num(budgets.slowMs, DEFAULT_SLOW_MS);
  const minCalls = num(budgets.minCalls, DEFAULT_BUDGETS.minCalls);
  const repeatMinCount = num(budgets.repeatMinCount, DEFAULT_BUDGETS.repeatMinCount);
  const from = nowMs - windowDays * 24 * 60 * 60 * 1000;

  const windowRecords = inputRecords.filter((record) => record && isObject(record) && num(record.startedAt, 0) >= from);
  const shellRecords = windowRecords.filter(isShellRecord);
  const nonShellRecords = windowRecords.filter((record) => !isShellRecord(record));

  const shellValues = shellRecords.map((record) => Math.max(0, num(record.blockedMs, 0))).sort((a, b) => a - b);
  const blockedTotal = shellValues.reduce((total, value) => total + value, 0);

  // 测量命令（本项目 eff 自身调用）：透明计入 summary，但从判定基数/可回收估算/findings/repeats 剔除。
  const measurementSet = new Set();
  for (const record of shellRecords) {
    if (isString(record.command) && isMeasurementCommand(record.command)) measurementSet.add(record);
  }
  const measurementBlockedTotal = shellRecords.reduce((total, record) => (measurementSet.has(record) ? total + Math.max(0, num(record.blockedMs, 0)) : total), 0);
  const slowRecords = shellRecords.filter((record) => num(record.blockedMs, 0) >= slowMs);
  const slowBlocked = slowRecords.reduce((total, record) => total + Math.max(0, num(record.blockedMs, 0)), 0);
  const errorCalls = shellRecords.filter((record) => record.error === true).length;

  const summary = {
    calls: windowRecords.length,
    shellCalls: shellRecords.length,
    nonShellCalls: nonShellRecords.length,
    blockedMs: Math.round(blockedTotal),
    slowCalls: slowRecords.length,
    slowRatio: ratio3(slowRecords.length, shellRecords.length),
    slowTimeShare: ratio3(slowBlocked, blockedTotal),
    p50Ms: Math.round(quantile(shellValues, 50)),
    p90Ms: Math.round(quantile(shellValues, 90)),
    p95Ms: Math.round(quantile(shellValues, 95)),
    p99Ms: Math.round(quantile(shellValues, 99)),
    maxMs: Math.round(shellValues.length ? shellValues[shellValues.length - 1] : 0),
    foregroundLongCalls: shellRecords.filter((record) => record.mode === 'foreground').length,
    backgroundedLongCalls: shellRecords.filter((record) => record.mode === 'background').length,
    errorCalls,
    errorRatio: ratio3(errorCalls, shellRecords.length),
    sessions: new Set(windowRecords.map((record) => record.session).filter((value) => isString(value) && value)).size,
    measurementCalls: measurementSet.size,
    measurementBlockedMs: Math.round(measurementBlockedTotal)
  };

  // 例外登记：只有带 command 的 shell 记录可被 pattern 命中。
  const exceptionMatchers = loadExceptionMatchers(ctx, warnings);
  const exceptionStats = exceptionMatchers.map((matcher) => ({ matcher, matchedCalls: 0, matchedMs: 0 }));
  const exemptIds = new Set();
  for (const record of shellRecords) {
    if (!isString(record.command) || !record.command) continue;
    for (const stat of exceptionStats) {
      if (!stat.matcher.test(record.command)) continue;
      stat.matchedCalls += 1;
      stat.matchedMs += Math.max(0, num(record.blockedMs, 0));
      exemptIds.add(record.id);
      break;
    }
  }
  const nonExemptShell = shellRecords.filter((record) => !exemptIds.has(record.id));
  // work shell = 非例外 + 非测量：findings/repeats 与判定基数都只在这个集合上算。
  const workShell = nonExemptShell.filter((record) => !measurementSet.has(record));

  // classes 只统计 shell 记录，按 blockedMs 降序；share = blockedMs / summary.blockedMs。
  const classStats = new Map();
  for (const entry of CLASSES) {
    classStats.set(entry.code, { entry, calls: 0, blockedMs: 0, runtimeMs: 0, exemptCalls: 0, exemptBlockedMs: 0, measurementCalls: 0, measurementBlockedMs: 0, commands: [] });
  }
  for (const record of shellRecords) {
    const entry = classifyCommand(record.command || '');
    const stat = classStats.get(entry.code);
    const blocked = Math.max(0, num(record.blockedMs, 0));
    stat.calls += 1;
    stat.blockedMs += blocked;
    if (Number.isFinite(Number(record.runtimeMs))) stat.runtimeMs += Math.max(0, num(record.runtimeMs, 0));
    if (exemptIds.has(record.id)) {
      stat.exemptCalls += 1;
      stat.exemptBlockedMs += blocked;
    } else if (measurementSet.has(record)) {
      stat.measurementCalls += 1;
      stat.measurementBlockedMs += blocked;
    } else if (isString(record.command) && record.command.trim()) {
      stat.commands.push({ command: record.command, blockedMs: blocked });
    }
  }
  const classes = [...classStats.values()]
    .filter((stat) => stat.calls > 0)
    .map((stat) => {
      const blockedMs = Math.round(stat.blockedMs);
      const workBlockedMs = Math.max(0, Math.round(stat.blockedMs - stat.exemptBlockedMs - stat.measurementBlockedMs));
      return {
        code: stat.entry.code,
        title: stat.entry.title,
        calls: stat.calls,
        blockedMs,
        workBlockedMs,
        runtimeMs: Math.round(stat.runtimeMs),
        avgMs: stat.calls > 0 ? Math.round(stat.blockedMs / stat.calls) : 0,
        share: ratio3(stat.blockedMs, blockedTotal),
        estimateSavingsMs: estimateSavingsMs(stat.entry, workBlockedMs),
        recommendation: stat.entry.recommendation
      };
    })
    .sort((a, b) => b.blockedMs - a.blockedMs || a.code.localeCompare(b.code));

  // repeats 只统计 work shell（剔除例外与测量命令，与 findings 同口径，避免把测量动作再推成修复项）。
  const repeatFamilies = detectRepeatFamilies(workShell, { repeatMinCount, slowMs }).slice(0, 20);

  const topSlow = [...shellRecords]
    .sort((a, b) => num(b.blockedMs, 0) - num(a.blockedMs, 0) || String(a.id).localeCompare(String(b.id)))
    .slice(0, 50)
    .map((record) => ({
      id: record.id,
      at: localIso(new Date(num(record.startedAt, nowMs))),
      tool: record.tool,
      mode: record.mode || 'unknown',
      measurement: measurementSet.has(record),
      blockedMs: Math.round(num(record.blockedMs, 0)),
      runtimeMs: Number.isFinite(Number(record.runtimeMs)) ? Math.round(Number(record.runtimeMs)) : null,
      class: classifyCommand(record.command || '').code,
      command: isString(record.command) ? record.command : null,
      session: record.session || null,
      project: projectLabel(record.project, (ctx && ctx.config && ctx.config.name) || 'unknown')
    }));

  const byToolMap = new Map();
  for (const record of windowRecords) {
    const tool = isString(record.tool) && record.tool ? record.tool : 'unknown';
    let bucket = byToolMap.get(tool);
    if (!bucket) {
      bucket = { tool, calls: 0, blockedMs: 0, slowCalls: 0, values: [] };
      byToolMap.set(tool, bucket);
    }
    const blocked = Math.max(0, num(record.blockedMs, 0));
    bucket.calls += 1;
    bucket.blockedMs += blocked;
    bucket.values.push(blocked);
    if (blocked >= slowMs) bucket.slowCalls += 1;
  }
  const byTool = [...byToolMap.values()]
    .map((bucket) => ({
      tool: bucket.tool,
      calls: bucket.calls,
      blockedMs: Math.round(bucket.blockedMs),
      slowCalls: bucket.slowCalls,
      p95Ms: Math.round(quantile(bucket.values.sort((a, b) => a - b), 95))
    }))
    .sort((a, b) => b.blockedMs - a.blockedMs || a.tool.localeCompare(b.tool));

  const findings = buildFindings(classStats, repeatFamilies, warnings);

  const exceptions = exceptionStats.map((stat) => ({
    pattern: stat.matcher.pattern,
    reason: stat.matcher.reason,
    source: stat.matcher.source,
    matchedCalls: stat.matchedCalls,
    matchedMs: Math.round(stat.matchedMs)
  }));

  // 判定基数：剔除例外命中与测量命令后的 shell 指标（summary 保持透明全量）。
  const workValues = workShell.map((record) => Math.max(0, num(record.blockedMs, 0))).sort((a, b) => a - b);
  const workSlow = workShell.filter((record) => num(record.blockedMs, 0) >= slowMs);
  const foregroundMaxMs = workShell
    .filter((record) => record.mode === 'foreground')
    .reduce((max, record) => Math.max(max, num(record.blockedMs, 0)), 0);
  const basis = {
    shellCalls: workShell.length,
    slowCalls: workSlow.length,
    slowRatio: ratio3(workSlow.length, workShell.length),
    p95Ms: Math.round(quantile(workValues, 95)),
    foregroundMaxMs: Math.round(foregroundMaxMs),
    measurementCalls: nonExemptShell.length - workShell.length,
    excludedCalls: shellRecords.length - nonExemptShell.length
  };

  // 测量命令分区：透明列全量（含被例外命中的测量调用），但不进判定基数。
  const measurementClassMap = new Map();
  for (const record of shellRecords) {
    if (!measurementSet.has(record)) continue;
    const entry = classifyCommand(record.command || '');
    let bucket = measurementClassMap.get(entry.code);
    if (!bucket) {
      bucket = { code: entry.code, title: entry.title, calls: 0, blockedMs: 0 };
      measurementClassMap.set(entry.code, bucket);
    }
    bucket.calls += 1;
    bucket.blockedMs += Math.max(0, num(record.blockedMs, 0));
  }
  const measurement = {
    calls: measurementSet.size,
    blockedMs: Math.round(measurementBlockedTotal),
    share: ratio3(measurementBlockedTotal, blockedTotal),
    classes: [...measurementClassMap.values()]
      .map((bucket) => ({ code: bucket.code, title: bucket.title, calls: bucket.calls, blockedMs: Math.round(bucket.blockedMs) }))
      .sort((a, b) => b.blockedMs - a.blockedMs || a.code.localeCompare(b.code))
  };
  if (measurement.share > 0.5) {
    warnings.push('测量命令占 shell 阻塞 ' + pct(measurement.share) + '（' + measurement.calls + ' 次 / ' + seconds(measurement.blockedMs) + 's），已从判定基数与 findings 剔除；复测用 metaf eff trend 同口径对比');
  }

  if (shellRecords.length === 0) warnings.push('窗口内没有 shell 调用记录（先跑 metaf eff ingest，或放宽 --window）');
  else if (shellRecords.length < minCalls) warnings.push('shell 调用样本不足（' + shellRecords.length + ' < minCalls ' + minCalls + '），状态按 unknown 处理');

  const report = {
    schemaVersion: 1,
    generatedAt: localIso(new Date(nowMs)),
    project: (ctx && ctx.config && ctx.config.name) || (ctx && ctx.root ? basename(ctx.root) : 'unknown'),
    source: distinctSources(windowRecords),
    window: {
      days: windowDays,
      from: Math.round(from),
      to: Math.round(nowMs),
      sessions: summary.sessions,
      calls: summary.calls
    },
    budgets,
    status: 'unknown',
    summary,
    measurement,
    classes,
    repeats: repeatFamilies,
    topSlow,
    byTool,
    findings,
    exceptions,
    warnings,
    basis
  };
  report.status = statusOf(report, budgets).status;
  return report;
}

// status 判定严格按 FORMATS §19.2；basis 存在时用 basis（例外记录不进 status 预算）。
export function statusOf(report, budgets) {
  const limits = isObject(budgets) ? { ...DEFAULT_BUDGETS, ...budgets } : DEFAULT_BUDGETS;
  if (!isObject(report) || !isObject(report.summary)) {
    return { status: 'unknown', reasons: ['报告缺失或不可解析（先跑 metaf eff ingest && metaf eff report）'] };
  }
  const basis = isObject(report.basis) ? report.basis : report.summary;
  const shellCalls = num(basis.shellCalls, num(report.summary.shellCalls, 0));
  if (!(shellCalls >= num(limits.minCalls, DEFAULT_BUDGETS.minCalls))) {
    return { status: 'unknown', reasons: ['shell 调用样本不足（' + shellCalls + ' 次 < minCalls ' + num(limits.minCalls, DEFAULT_BUDGETS.minCalls) + '），按 unknown 处理，不猜'] };
  }
  const slowRatio = num(basis.slowRatio, num(report.summary.slowRatio, 0));
  const p95Ms = num(basis.p95Ms, num(report.summary.p95Ms, 0));
  const foregroundMaxMs = num(basis.foregroundMaxMs, 0);

  const bad = [];
  if (slowRatio > num(limits.slowRatioError, DEFAULT_BUDGETS.slowRatioError)) bad.push('慢调用率 ' + pct(slowRatio) + ' > error 阈值 ' + pct(limits.slowRatioError));
  if (p95Ms > num(limits.p95ErrorMs, DEFAULT_BUDGETS.p95ErrorMs)) bad.push('p95 阻塞 ' + Math.round(p95Ms) + 'ms > error 阈值 ' + limits.p95ErrorMs + 'ms');
  if (foregroundMaxMs > num(limits.foregroundErrorMs, DEFAULT_BUDGETS.foregroundErrorMs)) bad.push('存在前台调用 ' + Math.round(foregroundMaxMs) + 'ms > 单次 error 阈值 ' + limits.foregroundErrorMs + 'ms');
  if (bad.length > 0) return { status: 'bad', reasons: bad };

  const warn = [];
  if (slowRatio > num(limits.slowRatioWarn, DEFAULT_BUDGETS.slowRatioWarn)) warn.push('慢调用率 ' + pct(slowRatio) + ' > warn 阈值 ' + pct(limits.slowRatioWarn));
  if (p95Ms > num(limits.p95WarnMs, DEFAULT_BUDGETS.p95WarnMs)) warn.push('p95 阻塞 ' + Math.round(p95Ms) + 'ms > warn 阈值 ' + limits.p95WarnMs + 'ms');
  if (foregroundMaxMs > num(limits.foregroundWarnMs, DEFAULT_BUDGETS.foregroundWarnMs)) warn.push('存在前台调用 ' + Math.round(foregroundMaxMs) + 'ms > 单次 warn 阈值 ' + limits.foregroundWarnMs + 'ms');
  if (warn.length > 0) return { status: 'warn', reasons: warn };

  return {
    status: 'ok',
    reasons: ['慢调用率 ' + pct(slowRatio) + '、p95 阻塞 ' + Math.round(p95Ms) + 'ms、前台单次最大 ' + Math.round(foregroundMaxMs) + 'ms 均在预算内']
  };
}

function renderReportMarkdown(report) {
  const summary = report.summary || {};
  const lines = [];
  lines.push('<!-- 生成物：由 metaf eff report 生成，勿手改；数据口径见 contracts/FORMATS.md §19 与 spec/12-tool-efficiency.md -->');
  lines.push('# 工具调用效率报告（' + report.project + '）');
  lines.push('');
  lines.push('- 生成时间：' + report.generatedAt + ' · 窗口：最近 ' + (report.window ? report.window.days : '?') + ' 天 · 状态：**' + report.status + '**');
  lines.push('- 数据源：' + report.source + ' · 会话 ' + (report.window ? report.window.sessions : 0) + ' 个 · 调用 ' + summary.calls + ' 次（shell ' + summary.shellCalls + ' / 非 shell ' + summary.nonShellCalls + '）');
  lines.push('- shell 阻塞合计：' + summary.blockedMs + 'ms（' + Math.round((summary.blockedMs || 0) / 1000) + 's）· 慢调用 ' + summary.slowCalls + ' 次（' + pct(summary.slowRatio) + '）· 慢调用占阻塞 ' + pct(summary.slowTimeShare));
  const basis = isObject(report.basis) ? report.basis : summary;
  const basisRatio = basis.slowRatio != null ? basis.slowRatio : summary.slowRatio;
  const basisP95 = basis.p95Ms != null ? basis.p95Ms : summary.p95Ms;
  lines.push('- 判定基数（不含例外/测量）：shell ' + (basis.shellCalls != null ? basis.shellCalls : summary.shellCalls) + ' · 慢 ' + (basis.slowCalls != null ? basis.slowCalls : summary.slowCalls) + '（' + pct(basisRatio) + '）· p95 ' + Math.round(num(basisP95, 0)) + 'ms（status 与 findings 用此口径）');
  lines.push('- 分位：p50 ' + summary.p50Ms + 'ms · p90 ' + summary.p90Ms + 'ms · p95 ' + summary.p95Ms + 'ms · p99 ' + summary.p99Ms + 'ms · max ' + summary.maxMs + 'ms');
  lines.push('- 长进程模式：前台阻塞 ' + summary.foregroundLongCalls + ' 次 · 已后台化 ' + summary.backgroundedLongCalls + ' 次');
  lines.push('- 估算可回收：方向性数字（按判定基数 workBlockedMs、系数见 spec/12 §4），不是实测承诺；验收以 bench 与 7 天趋势为准');
  lines.push('');
  lines.push('## 慢调用分类');
  lines.push('');
  lines.push('| 分类 | 次数 | 阻塞(s) | 占比 | 估算可回收(s) |');
  lines.push('| --- | ---: | ---: | ---: | ---: |');
  for (const item of report.classes || []) {
    lines.push('| ' + item.code + ' · ' + item.title + ' | ' + item.calls + ' | ' + seconds(item.blockedMs) + ' | ' + pct(item.share) + ' | ~' + seconds(item.estimateSavingsMs) + ' |');
  }
  if (!(report.classes || []).length) lines.push('| （无数据） | 0 | 0 | — | — |');
  lines.push('');
  lines.push('## 测量命令（不计入判定基数）');
  lines.push('');
  const measurement = isObject(report.measurement) ? report.measurement : null;
  if (!measurement || !(num(measurement.calls, 0) > 0)) {
    lines.push('- 无（窗口内没有 metaf eff 自身调用）');
  } else {
    lines.push('- 共 ' + measurement.calls + ' 次 / ' + seconds(measurement.blockedMs) + 's · 占 shell 阻塞 ' + pct(measurement.share) + ' · 已从 basis/findings/repeats 剔除');
    const measurementClasses = Array.isArray(measurement.classes) ? measurement.classes : [];
    if (measurementClasses.length) lines.push('- 按类：' + measurementClasses.map((item) => item.code + ' ' + item.calls + ' 次 / ' + seconds(item.blockedMs) + 's').join(' · '));
    const topMeasurement = (report.topSlow || []).filter((item) => item.measurement).slice(0, 3);
    if (topMeasurement.length) lines.push('- Top ' + topMeasurement.length + '：' + topMeasurement.map((item) => truncate(normalizeSpace(item.command || ''), 80) + '（' + seconds(item.blockedMs) + 's）').join(' · '));
  }
  lines.push('');
  lines.push('## 重复命令家族（Top ' + (report.repeats || []).length + '）');
  lines.push('');
  if ((report.repeats || []).length === 0) lines.push('- 无（门槛：count ≥ ' + (report.budgets ? report.budgets.repeatMinCount : 3) + ' 且累计阻塞 ≥ ' + (report.budgets ? report.budgets.slowMs : 5000) + 'ms）');
  for (const family of report.repeats || []) {
    lines.push('- ' + truncate(normalizeSpace(family.sampleCommand), 100) + ' × ' + family.count + ' · ' + seconds(family.blockedMs) + 's · 慢 ' + family.slowCount + ' 次');
  }
  lines.push('');
  lines.push('## 最慢调用（Top ' + (report.topSlow || []).length + '）');
  lines.push('');
  for (const item of report.topSlow || []) {
    lines.push('- ' + item.blockedMs + 'ms · ' + item.at + ' · ' + item.class + ' · ' + truncate(normalizeSpace(item.command || ''), 110) + (item.measurement ? ' · 测量命令' : ''));
  }
  if (!(report.topSlow || []).length) lines.push('- 无');
  lines.push('');
  lines.push('## 结构修复建议（findings）');
  lines.push('');
  for (const finding of report.findings || []) {
    lines.push('### ' + finding.title + '（' + finding.severity + ' · ' + finding.code + '）');
    lines.push('');
    lines.push('- 证据：' + (finding.evidence || []).join('；'));
    lines.push('- 结构动作：' + finding.structuralFix);
    lines.push('- 验收：' + finding.acceptance);
    lines.push('- 归属：' + finding.ownerHint + ' · 估算可回收 ~' + seconds(finding.estimateSavingsMs) + 's（方向性）');
    lines.push('');
  }
  if (!(report.findings || []).length) lines.push('- 无（样本不足或无超阈值分类）');
  lines.push('');
  lines.push('## 已登记例外');
  lines.push('');
  if (!(report.exceptions || []).length) lines.push('- 无（登记方式：project/efficiency/exceptions.json，格式见 FORMATS §19.5）');
  for (const item of report.exceptions || []) {
    lines.push('- ' + item.pattern + ' 命中 ' + item.matchedCalls + ' 次 / ' + seconds(item.matchedMs) + 's · ' + (item.reason || '（缺 reason）'));
  }
  lines.push('');
  if ((report.warnings || []).length) {
    lines.push('## 警告');
    lines.push('');
    for (const warning of report.warnings) lines.push('- ' + warning);
    lines.push('');
  }
  lines.push('> 复跑：node bin/metaf.mjs eff ingest && node bin/metaf.mjs eff report');
  return lines.join('\n') + '\n';
}

export function writeReport(ctx, report) {
  const validation = validateEfficiencyReport(report, 'project/efficiency/report.v1.json');
  assertValid('工具调用效率报告', validation);
  writeJson(ctx.paths.efficiencyReportFile, report);
  writeText(ctx.paths.efficiencyReportMd, renderReportMarkdown(report));
  return { jsonPath: ctx.paths.efficiencyReportFile, mdPath: ctx.paths.efficiencyReportMd };
}

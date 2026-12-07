// metaf eff trend：当前报告 vs 基线报告的同口径复测（contracts/CLI.md §3.10、设计 TCE-FIXES §2）。
// 纪律（硬要求）：
//   - 分类/总量对比用 raw：current.classes[].blockedMs vs baseline.classes[].blockedMs。baseline 是旧口径
//     （无测量命令排除），必须同口径；绝不能用 current.basis 对 baseline.summary 冒充改进。
//   - verdict 的 slowRatioOk 用判定基数 basis（设计示例：raw 0.094 超 8% 而 basis 0.07 判 true），
//     阈值读 config.efficiency.slowRatioWarn，不硬编码。
//   - 只有 baseline.findings 里出现过的类才计入 verdict 的 targetReduction 判定（不引入新类）。
import { runtimeError } from '../core/errors.mjs';
import { assertValid, validateEfficiencyReport } from '../core/schema.mjs';
import { isObject, localIso, readText, writeJson } from '../core/util.mjs';
import { CLASS_BY_CODE, REPEAT_TARGET_REDUCTION } from './rules.mjs';
import { DEFAULT_BUDGETS } from './analyze.mjs';

export const BASELINE_RELATIVE = 'project/efficiency/baseline.v1.json';
const FALLBACK_TARGET_REDUCTION = 0.3;

function num(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function round(value, digits) {
  const factor = Math.pow(10, digits);
  return Math.round(num(value, 0) * factor) / factor;
}

function ratio(numerator, denominator) {
  const den = num(denominator, 0);
  if (den <= 0) return null;
  return round((num(numerator, 0) - den) / den, 3);
}

function targetReductionOf(code) {
  const entry = CLASS_BY_CODE[code];
  const value = entry ? Number(entry.targetReduction) : NaN;
  return Number.isFinite(value) && value > 0 && value <= 1 ? value : FALLBACK_TARGET_REDUCTION;
}

function repeatTotals(repeats) {
  let calls = 0;
  let blockedMs = 0;
  for (const family of Array.isArray(repeats) ? repeats : []) {
    if (!isObject(family)) continue;
    calls += num(family.count, 0);
    blockedMs += Math.max(0, num(family.blockedMs, 0));
  }
  return { calls, blockedMs };
}

function classRow(code, baselineBlockedMs, currentBlockedMs, targetReduction, judged) {
  const deltaRatio = baselineBlockedMs > 0 ? round((currentBlockedMs - baselineBlockedMs) / baselineBlockedMs, 3) : null;
  const ok = baselineBlockedMs <= 0 ? true : currentBlockedMs <= baselineBlockedMs * (1 - targetReduction);
  return { code, baselineBlockedMs, currentBlockedMs, deltaRatio, targetReduction, ok, judged: Boolean(judged) };
}

function reportSummaryOf(report) {
  return isObject(report) && isObject(report.summary) ? report.summary : {};
}

// 覆盖可比性（v0.4.1 补丁，三态）：同口径纪律只管「定义」，不管「覆盖」。
// 复测主用例是「相邻完整窗口滚动复测」（baseline 12-01..12-07 vs current 12-07..12-14），
// 所以不能只看窗口末端差；按重叠比例分 same-window / rolling / unknown 三态，只有
// 「同一时间窗重复报告但样本覆盖不同」或「窗口跨度不同」才判不可比。
const COVERAGE_SAME_WINDOW_OVERLAP_RATIO = 0.5;
const COVERAGE_SPAN_TOLERANCE_RATIO = 0.05;
const COVERAGE_SHELL_CALLS_TOLERANCE_RATIO = 0.2;

function msOrNull(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : null;
}

function fmtSpanHours(ms) {
  return Math.round((num(ms, 0) / 3600000) * 10) / 10 + 'h';
}

function fmtSpanDays(ms) {
  return Math.round((num(ms, 0) / 86400000) * 10) / 10 + 'd';
}

function buildCoverage(current, baseline) {
  const curSummary = reportSummaryOf(current);
  const baseSummary = reportSummaryOf(baseline);
  const baselineShellCalls = Math.round(num(baseSummary.shellCalls, 0));
  const currentShellCalls = Math.round(num(curSummary.shellCalls, 0));
  let shellCallsRatio = null;
  if (baselineShellCalls > 0) shellCallsRatio = round((currentShellCalls - baselineShellCalls) / baselineShellCalls, 3);
  else if (currentShellCalls === 0) shellCallsRatio = 0;

  const curWindow = isObject(current.window) ? current.window : null;
  const baseWindow = isObject(baseline.window) ? baseline.window : null;
  const baseFrom = baseWindow ? msOrNull(baseWindow.from) : null;
  const baseTo = baseWindow ? msOrNull(baseWindow.to) : null;
  const curFrom = curWindow ? msOrNull(curWindow.from) : null;
  const curTo = curWindow ? msOrNull(curWindow.to) : null;
  const baselineSpanMs = baseFrom !== null && baseTo !== null ? baseTo - baseFrom : null;
  const currentSpanMs = curFrom !== null && curTo !== null ? curTo - curFrom : null;
  const overlapMs = baseFrom !== null && baseTo !== null && curFrom !== null && curTo !== null
    ? Math.max(0, Math.min(baseTo, curTo) - Math.max(baseFrom, curFrom))
    : null;
  const overlapFraction = overlapMs !== null && baselineSpanMs !== null && baselineSpanMs > 0
    ? round(overlapMs / baselineSpanMs, 3)
    : (overlapMs !== null && baselineSpanMs !== null ? 0 : null);
  const windowToDeltaMs = baseTo !== null && curTo !== null ? curTo - baseTo : null;

  const coverage = {
    mode: 'unknown',
    baselineSpanMs,
    currentSpanMs,
    overlapMs,
    overlapFraction,
    windowToDeltaMs,
    baselineShellCalls,
    currentShellCalls,
    shellCallsRatio,
    comparable: null,
    reasons: []
  };
  if (baseFrom === null || baseTo === null || curFrom === null || curTo === null) {
    coverage.reasons.push('窗口信息缺失，无法判断覆盖可比性');
    return coverage;
  }
  coverage.mode = overlapFraction >= COVERAGE_SAME_WINDOW_OVERLAP_RATIO ? 'same-window' : 'rolling';

  const spanOk = baselineSpanMs > 0 && Math.abs(currentSpanMs - baselineSpanMs) <= COVERAGE_SPAN_TOLERANCE_RATIO * baselineSpanMs;
  if (!spanOk) {
    coverage.comparable = false;
    coverage.reasons.push('窗口跨度不同（基线 ' + fmtSpanHours(baselineSpanMs) + ' vs 当前 ' + fmtSpanHours(currentSpanMs) + '），先统一 --window');
    return coverage;
  }
  if (coverage.mode === 'same-window' && shellCallsRatio !== null && Math.abs(shellCallsRatio) > COVERAGE_SHELL_CALLS_TOLERANCE_RATIO) {
    coverage.comparable = false;
    coverage.reasons.push('同一时间窗重复报告但 shell 调用 ' + baselineShellCalls + '→' + currentShellCalls + '（' + fmtSignedPercent(shellCallsRatio) + '）覆盖不同，delta 不可当行为变化');
    return coverage;
  }
  coverage.comparable = true;
  return coverage;
}

// 人类/verdict 共用说明；comparable=true 返回 null（rolling 可比时用人类信息行说明）。
function coverageNoteOf(coverage) {
  if (!coverage || coverage.comparable === true) return null;
  if (coverage.comparable === null) {
    return '覆盖可比性未知：' + coverage.reasons.join(' · ') + '；delta 仅供参考';
  }
  return '覆盖不可比：' + coverage.reasons.join(' · ');
}


// 读取基线文件：存在 → {exists:true, baseline}；缺失/损坏 → 不抛，让 CLI 给出中文修复命令。
// 只要求 report 形状（summary 对象），不强制完整校验：--baseline 可指向历史/裁剪报告。
export function readBaselineState(file) {
  const text = readText(file, null);
  if (text == null) return { exists: false, baseline: null, error: null, file };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { exists: true, baseline: null, error: '基线文件不是合法 JSON：' + err.message, file };
  }
  if (!isObject(parsed) || !isObject(parsed.summary)) {
    return { exists: true, baseline: null, error: '基线文件不是合法报告（缺少 summary 对象；修复：用 metaf eff report --save-baseline 重新固化）', file };
  }
  return { exists: true, baseline: parsed, error: null, file };
}

// eff report --save-baseline：显式把当前报告复制为 baseline.v1.json（默认路径之外不覆盖）。
export function saveBaseline(ctx, report) {
  if (!ctx || !ctx.paths || !ctx.paths.efficiencyBaselineFile) {
    throw runtimeError('缺少项目上下文（ctx.paths）；eff report --save-baseline 只能在 MetaForge 项目内运行');
  }
  const validation = validateEfficiencyReport(report, 'project/efficiency/report.v1.json');
  assertValid('效率基线', validation);
  writeJson(ctx.paths.efficiencyBaselineFile, report);
  return { path: ctx.paths.efficiencyBaselineFile };
}

export function buildTrend(current, baseline, options = {}) {
  const budgets = { ...DEFAULT_BUDGETS, ...(isObject(options.budgets) ? options.budgets : {}) };
  const slowRatioMax = num(budgets.slowRatioWarn, DEFAULT_BUDGETS.slowRatioWarn);
  const minCalls = num(budgets.minCalls, DEFAULT_BUDGETS.minCalls);
  const curSummary = reportSummaryOf(current);
  const baseSummary = reportSummaryOf(baseline);
  const coverage = buildCoverage(current, baseline);
  const curBasis = isObject(current.basis) ? current.basis : null;
  const basisShellCalls = num(curBasis && curBasis.shellCalls != null ? curBasis.shellCalls : curSummary.shellCalls, 0);
  const basisSlowRatio = num(curBasis && curBasis.slowRatio != null ? curBasis.slowRatio : curSummary.slowRatio, 0);
  const basisP95Ms = num(curBasis && curBasis.p95Ms != null ? curBasis.p95Ms : curSummary.p95Ms, 0);
  const insufficient = basisShellCalls < minCalls;

  const currentByCode = new Map();
  for (const item of Array.isArray(current.classes) ? current.classes : []) {
    if (isObject(item) && item.code) currentByCode.set(String(item.code), Math.max(0, num(item.blockedMs, 0)));
  }
  const findingCodes = new Set();
  for (const finding of Array.isArray(baseline.findings) ? baseline.findings : []) {
    if (isObject(finding) && finding.code) findingCodes.add(String(finding.code));
  }
  const classes = [];
  for (const item of Array.isArray(baseline.classes) ? baseline.classes : []) {
    if (!isObject(item) || !item.code) continue;
    const code = String(item.code);
    const baselineBlockedMs = Math.round(Math.max(0, num(item.blockedMs, 0)));
    const currentBlockedMs = Math.round(currentByCode.get(code) || 0);
    classes.push(classRow(code, baselineBlockedMs, currentBlockedMs, targetReductionOf(code), findingCodes.has(code)));
  }
  // repeat-family 不是分类（不进 report.classes），但趋势同样复测：用 repeats 累计 blockedMs 对 baseline 同口径。
  const baseRepeat = repeatTotals(baseline.repeats);
  const curRepeat = repeatTotals(current.repeats);
  if (baseRepeat.calls > 0 || findingCodes.has('repeat-family')) {
    classes.push(classRow('repeat-family', Math.round(baseRepeat.blockedMs), Math.round(curRepeat.blockedMs), REPEAT_TARGET_REDUCTION, findingCodes.has('repeat-family')));
  }

  const slowRatioOk = insufficient ? null : basisSlowRatio <= slowRatioMax + 1e-9;
  const failing = [];
  if (!insufficient) {
    if (!slowRatioOk) failing.push('slowRatio');
    for (const row of classes) {
      if (row.judged && !row.ok) failing.push(row.code);
    }
  }
  const verdict = {
    slowRatioOk,
    thresholds: { slowRatioMax },
    failing,
    insufficient
  };
  if (insufficient) {
    verdict.message = '当前窗口判定基数 shell 调用 ' + basisShellCalls + ' 次 < minCalls ' + minCalls + '，样本不足不下结论（先跑 metaf eff ingest/report，或用 --window 放宽窗口）';
  }
  // 覆盖不可比时只加说明，不吞 failing、不改 ok 语义（复测读数仍如实呈现）。
  const coverageNote = coverageNoteOf(coverage);
  if (coverageNote) verdict.coverageNote = coverageNote;

  return {
    ok: !insufficient && slowRatioOk === true && failing.length === 0,
    generatedAt: isObject(options) && options.generatedAt ? options.generatedAt : localIso(),
    baseline: {
      generatedAt: baseSummary && baseline.generatedAt ? baseline.generatedAt : null,
      status: baseline.status || 'unknown',
      slowRatio: num(baseSummary.slowRatio, 0),
      p95Ms: Math.round(num(baseSummary.p95Ms, 0)),
      blockedMs: Math.round(num(baseSummary.blockedMs, 0)),
      shellCalls: num(baseSummary.shellCalls, 0)
    },
    current: {
      generatedAt: current.generatedAt || null,
      status: current.status || 'unknown',
      slowRatio: num(curSummary.slowRatio, 0),
      p95Ms: Math.round(num(curSummary.p95Ms, 0)),
      blockedMs: Math.round(num(curSummary.blockedMs, 0)),
      shellCalls: num(curSummary.shellCalls, 0),
      basis: {
        shellCalls: basisShellCalls,
        slowRatio: basisSlowRatio,
        p95Ms: Math.round(basisP95Ms)
      }
    },
    delta: {
      slowRatioPp: round((num(curSummary.slowRatio, 0) - num(baseSummary.slowRatio, 0)) * 100, 2),
      slowRatioRatio: ratio(num(curSummary.slowRatio, 0), num(baseSummary.slowRatio, 0)),
      p95Ratio: ratio(num(curSummary.p95Ms, 0), num(baseSummary.p95Ms, 0)),
      blockedMsRatio: ratio(num(curSummary.blockedMs, 0), num(baseSummary.blockedMs, 0))
    },
    coverage,
    classes,
    verdict
  };
}

function fmtMs(value) {
  const ms = num(value, 0);
  if (ms >= 1000) return Math.round(ms / 100) / 10 + 's';
  return Math.round(ms) + 'ms';
}

function fmtPercent(value) {
  return Math.round(num(value, 0) * 1000) / 10 + '%';
}

function fmtSignedPercent(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'n/a';
  const pct = Math.round(Number(value) * 1000) / 10;
  return (pct > 0 ? '+' : '') + pct + '%';
}

function fmtSignedPp(value) {
  const pp = Math.round(num(value, 0) * 100) / 100;
  return (pp > 0 ? '+' : '') + pp + 'pp';
}

function fmtTime(value) {
  if (!value) return '未知';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '未知';
  const pad = (n) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

// 人类输出：基线/当前两行 + 分类 delta 表 + verdict 行（✓/✗ 每项 + 未达标清单）。
export function renderTrendLines(trend) {
  const lines = [];
  const base = trend.baseline || {};
  const cur = trend.current || {};
  const verdict = trend.verdict || {};
  lines.push('趋势复测 · 基线 ' + fmtTime(base.generatedAt) + '（' + (base.status || 'unknown') + '）→ 当前 ' + fmtTime(cur.generatedAt) + '（' + (cur.status || 'unknown') + '）');
  lines.push('slowRatio ' + fmtPercent(base.slowRatio) + ' → ' + fmtPercent(cur.slowRatio) + '（' + fmtSignedPp(trend.delta && trend.delta.slowRatioPp) + ' / ' + fmtSignedPercent(trend.delta && trend.delta.slowRatioRatio) + '）· p95 ' + fmtMs(base.p95Ms) + ' → ' + fmtMs(cur.p95Ms) + '（' + fmtSignedPercent(trend.delta && trend.delta.p95Ratio) + '）· blocked ' + fmtMs(base.blockedMs) + ' → ' + fmtMs(cur.blockedMs) + '（' + fmtSignedPercent(trend.delta && trend.delta.blockedMsRatio) + '）');
  const curBasis = cur.basis || {};
  lines.push('口径：分类/总量用 raw 同口径对比（baseline 无测量排除）；判定基数 basis 仅旁证：慢调用率 ' + fmtPercent(curBasis.slowRatio) + ' · p95 ' + fmtMs(curBasis.p95Ms));
  if (trend.coverage && trend.coverage.mode === 'rolling' && trend.coverage.comparable === true) {
    const coverage = trend.coverage;
    const overlapLabel = num(coverage.overlapMs, 0) <= 0 ? '窗口不重叠' : '窗口重叠 ' + fmtPercent(coverage.overlapFraction);
    lines.push('覆盖：滚动复测（' + overlapLabel + '，跨度一致 ' + fmtSpanDays(coverage.currentSpanMs) + '）· shell ' + coverage.baselineShellCalls + '→' + coverage.currentShellCalls + '（' + fmtSignedPercent(coverage.shellCallsRatio) + '，属行为信号）');
  } else if (verdict.coverageNote) {
    lines.push('⚠ ' + verdict.coverageNote);
  }
  lines.push('分类 delta（raw；✓/✗ 按 targetReduction，· = baseline.findings 未出现、不计入 verdict）');
  const classes = Array.isArray(trend.classes) ? trend.classes : [];
  if (!classes.length) lines.push('  （基线无分类数据）');
  for (const row of classes) {
    const targetPct = Math.round(num(row.targetReduction, 0) * 100);
    const mark = row.judged ? (row.ok ? '✓' : '✗') : '·';
    const delta = row.deltaRatio === null ? 'n/a' : fmtSignedPercent(row.deltaRatio);
    lines.push('  ' + mark + ' ' + String(row.code).padEnd(18) + ' ' + fmtMs(row.baselineBlockedMs) + ' → ' + fmtMs(row.currentBlockedMs) + '（' + delta + '，目标 -' + targetPct + '%）');
  }
  if (verdict.insufficient) {
    lines.push('判定：? ' + verdict.message);
    return lines;
  }
  const judged = classes.filter((row) => row.judged);
  const passed = judged.filter((row) => row.ok).length;
  lines.push('判定：' + (verdict.slowRatioOk ? '✓' : '✗') + ' slowRatio ' + fmtPercent(curBasis.slowRatio) + ' ≤ ' + fmtPercent(verdict.thresholds ? verdict.thresholds.slowRatioMax : 0) +
    ' · ' + (judged.length === 0 || passed === judged.length ? '✓' : '✗') + ' 基线 findings 类达标 ' + passed + '/' + judged.length);
  if (verdict.failing && verdict.failing.length) {
    lines.push('未达标：' + verdict.failing.join('、') + '（继续按 metaf eff plan / guide 的结构动作修，7 天后再复测）');
  } else {
    lines.push('结论：全部判据通过（' + (trend.ok ? 'trend ok' : '仍有未达标项') + '）');
  }
  return lines;
}

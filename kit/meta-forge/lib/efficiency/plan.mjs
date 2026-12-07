import { basename, join } from 'node:path';

import { assertValid, validateEfficiencyPlan, validateFeedback } from '../core/schema.mjs';
import { validationError } from '../core/errors.mjs';
import {
  compactDateStamp,
  fingerprint as makeFingerprint,
  isObject,
  isString,
  listDirFiles,
  localIso,
  normalizeSpace,
  readJson,
  truncate,
  writeJson
} from '../core/util.mjs';
import { CLASS_BY_CODE, getClass, REPEAT_FINDING_CODE } from './rules.mjs';

// 结构性修复层：report.v1.json findings → plan.v1.json 结构动作，并可 --promote 落成 feedback。
// 契约：contracts/FORMATS.md §19.3；闭环：source=telemetry → project/feedback/ → task/retro。

const SEVERITIES = ['low', 'med', 'high'];
const PLAN_KINDS = ['background', 'scope', 'reuse', 'batch', 'tool-choice', 'budget', 'exceptions', 'rfc'];
const SEVERITY_RANK = { low: 1, med: 2, high: 3 };

function num(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toMs(value, fallback) {
  if (value == null) return fallback;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function severityOf(estimateMs) {
  if (estimateMs >= 60000) return 'high';
  if (estimateMs >= 10000) return 'med';
  return 'low';
}

function severityEnum(value) {
  return SEVERITIES.includes(value) ? value : 'med';
}

function kindForCode(code) {
  if (code === REPEAT_FINDING_CODE) return 'reuse'; // repeat-family 固定 kind=reuse（Lead 决策 / spec/12 §4）
  const entry = CLASS_BY_CODE[code];
  return entry && PLAN_KINDS.includes(entry.kind) ? entry.kind : 'scope';
}

function stringList(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => isString(item) && item.trim()).map((item) => item.trim());
}

function looksLikeContext(value) {
  return isObject(value) && isObject(value.paths) && (value.paths.efficiencyPlanFile || value.paths.project);
}

function looksLikeReport(value) {
  return isObject(value) && isObject(value.summary);
}

function repeatItem(report, family, index, createdAt) {
  const estimate = Math.round(num(family.blockedMs, 0) * 0.5);
  const code = REPEAT_FINDING_CODE;
  return {
    id: 'E-' + code + '-' + index,
    code,
    severity: severityOf(estimate),
    title: '重复命令家族：' + truncate(normalizeSpace(family.sampleCommand), 80) + ' ×' + num(family.count, 0) + '（' + Math.round(num(family.blockedMs, 0) / 1000) + 's）',
    evidence: [truncate(normalizeSpace(family.sampleCommand), 200), isString(family.hint) ? family.hint : ''],
    structuralFix: '把重复命令合并为一次批处理/脚本，或在证据复用中缓存结果；同一输入不重复执行',
    acceptance: '7 天内该家族调用次数下降 ≥50%，或登记例外',
    estimateSavingsMs: estimate,
    kind: 'reuse',
    status: 'open',
    feedbackId: null,
    createdAt
  };
}

function findingItem(finding, index, createdAt) {
  const code = normalizeSpace(finding.code) || 'other';
  const entry = getClass(code);
  const estimate = Math.max(0, num(finding.estimateSavingsMs, 0));
  return {
    id: 'E-' + code + '-' + index,
    code,
    severity: severityEnum(finding.severity),
    title: normalizeSpace(finding.title) || entry.title,
    evidence: stringList(finding.evidence),
    structuralFix: normalizeSpace(finding.structuralFix) || entry.structuralFix,
    acceptance: normalizeSpace(finding.acceptance) || entry.acceptance,
    estimateSavingsMs: estimate,
    kind: kindForCode(code),
    status: 'open',
    feedbackId: null,
    createdAt
  };
}

// report findings → plan（幂等）。已 linked/closed 项按 item id 合并保留 feedbackId，不重开已关闭项。
// 签名：buildPlan(report, {budgets, now, existingPlan})；兼容三参 buildPlan(ctx, report, options)。
export function buildPlan(reportOrCtx, optionsOrReport = {}, maybeOptions = {}) {
  let ctx = null;
  let report = reportOrCtx;
  let opts = optionsOrReport;
  if (looksLikeContext(reportOrCtx)) {
    ctx = reportOrCtx;
    report = optionsOrReport;
    opts = isObject(maybeOptions) ? maybeOptions : {};
  }
  opts = isObject(opts) ? opts : {};
  if (!looksLikeReport(report)) {
    throw validationError('缺少可用的效率报告（修复：先跑 node bin/metaf.mjs eff report 生成 project/efficiency/report.v1.json）');
  }
  const nowMs = toMs(opts.now, Date.now());
  const createdAt = localIso(new Date(nowMs));
  let existingPlan = isObject(opts.existingPlan) && Array.isArray(opts.existingPlan.items) ? opts.existingPlan : null;
  if (!existingPlan && ctx && ctx.paths && ctx.paths.efficiencyPlanFile) {
    const loaded = readJson(ctx.paths.efficiencyPlanFile, null);
    if (isObject(loaded) && Array.isArray(loaded.items)) existingPlan = loaded;
  }

  const items = [];
  const codeCount = new Map();
  const findings = Array.isArray(report.findings) ? report.findings.filter(isObject) : [];
  for (const finding of findings) {
    const code = normalizeSpace(finding.code) || 'other';
    const next = (codeCount.get(code) || 0) + 1;
    codeCount.set(code, next);
    items.push(findingItem(finding, next, createdAt));
  }
  // findings 被 20 条截断或无 finding 时，用 repeats 兜底生成 action（仍走 repeat-family 口径）。
  if (items.length === 0 && Array.isArray(report.repeats)) {
    let index = 0;
    for (const family of report.repeats.filter(isObject).slice(0, 5)) {
      index += 1;
      items.push(repeatItem(report, family, index, createdAt));
    }
  }

  const existingItems = existingPlan ? existingPlan.items.filter(isObject) : [];
  const existingById = new Map(existingItems.filter((item) => isString(item.id)).map((item) => [item.id, item]));
  for (const item of items) {
    const old = existingById.get(item.id);
    if (!old) continue;
    if (old.status === 'closed') {
      item.status = 'closed';
      item.feedbackId = isString(old.feedbackId) ? old.feedbackId : null;
    } else if (old.status === 'linked' || isString(old.feedbackId)) {
      item.status = 'linked';
      item.feedbackId = isString(old.feedbackId) ? old.feedbackId : null;
    }
    if (isString(old.createdAt) && item.status !== 'open') item.createdAt = old.createdAt;
  }
  // 找不到同名 finding 的历史项（已 linked/closed）保留，避免丢失关闭记录。
  const currentIds = new Set(items.map((item) => item.id));
  for (const old of existingItems) {
    if (!isString(old.id) || currentIds.has(old.id)) continue;
    if (old.status !== 'linked' && old.status !== 'closed' && !isString(old.feedbackId)) continue;
    const entry = getClass(isString(old.code) ? old.code : 'other');
    items.push({
      id: old.id,
      code: isString(old.code) && old.code ? old.code : 'other',
      severity: severityEnum(old.severity),
      title: isString(old.title) && old.title.trim() ? old.title.trim() : old.id,
      evidence: stringList(old.evidence),
      structuralFix: isString(old.structuralFix) && old.structuralFix.trim() ? old.structuralFix.trim() : entry.structuralFix,
      acceptance: isString(old.acceptance) && old.acceptance.trim() ? old.acceptance.trim() : entry.acceptance,
      estimateSavingsMs: Math.max(0, num(old.estimateSavingsMs, 0)),
      kind: PLAN_KINDS.includes(old.kind) ? old.kind : kindForCode(isString(old.code) ? old.code : 'other'),
      status: old.status === 'closed' ? 'closed' : 'linked',
      feedbackId: isString(old.feedbackId) ? old.feedbackId : null,
      createdAt: isString(old.createdAt) ? old.createdAt : createdAt
    });
    currentIds.add(old.id);
  }

  const plan = {
    schemaVersion: 1,
    generatedAt: createdAt,
    project: isString(report.project) && report.project ? report.project : 'unknown',
    items
  };
  assertValid('工具调用效率计划', validateEfficiencyPlan(plan, 'project/efficiency/plan.v1.json'));
  return plan;
}

export function writePlan(ctx, plan) {
  assertValid('工具调用效率计划', validateEfficiencyPlan(plan, 'project/efficiency/plan.v1.json'));
  writeJson(ctx.paths.efficiencyPlanFile, plan);
  return { jsonPath: ctx.paths.efficiencyPlanFile };
}

function nextFeedbackIdFactory(feedbacks, nowMs) {
  const stamp = compactDateStamp(new Date(nowMs));
  const prefix = 'F-' + stamp + '-';
  let max = 0;
  for (const feedback of feedbacks) {
    if (!isObject(feedback) || !isString(feedback.id) || !feedback.id.startsWith(prefix)) continue;
    const sequence = Number.parseInt(feedback.id.slice(prefix.length), 10);
    if (Number.isFinite(sequence) && sequence > max) max = sequence;
  }
  return function nextId() {
    max += 1;
    return prefix + String(max).padStart(2, '0');
  };
}

function loadExistingFeedback(ctx, warnings) {
  const feedbacks = [];
  const files = listDirFiles(ctx.paths.feedback, (name) => name.endsWith('.json'));
  for (const file of files) {
    const feedback = readJson(file, null);
    if (!isObject(feedback)) {
      warnings.push(relName(ctx, file) + ' 不是合法 JSON，已跳过');
      continue;
    }
    const validation = validateFeedback(feedback, relName(ctx, file));
    if (!validation.ok) {
      warnings.push(relName(ctx, file) + ' 校验失败，已跳过（' + validation.errors[0].path + ' ' + validation.errors[0].message + '）');
      continue;
    }
    feedbacks.push(feedback);
  }
  return feedbacks;
}

function relName(ctx, file) {
  const root = String((ctx && ctx.root) || '').replace(/\\/g, '/');
  const normalized = String(file).replace(/\\/g, '/');
  return root && normalized.startsWith(root) ? normalized.slice(root.length + 1) : normalized;
}

function feedbackSummaryOf(item) {
  return normalizeSpace('工具效率: ' + item.title);
}

function buildVerbatim(item, summary) {
  const lines = [];
  lines.push('工具调用效率 finding：' + item.title);
  lines.push('');
  lines.push('- 分类：' + item.code + ' · 严重度：' + item.severity + ' · kind：' + item.kind);
  lines.push('- 估算可回收：~' + Math.round(num(item.estimateSavingsMs, 0) / 1000) + 's（方向性估算，不是实测承诺；验收以 bench 与 7 天趋势为准）');
  lines.push('- 结构动作：' + item.structuralFix);
  lines.push('- 验收标准：' + item.acceptance);
  if (Array.isArray(item.evidence) && item.evidence.length > 0) {
    lines.push('- 证据：');
    for (const evidence of item.evidence.slice(0, 6)) lines.push('  - ' + evidence);
  }
  lines.push('');
  lines.push('复跑：node bin/metaf.mjs eff ingest && node bin/metaf.mjs eff report && node bin/metaf.mjs eff plan');
  lines.push('关闭：修复后用 node bin/metaf.mjs feedback close <本反馈id> --resolution <结论> --verified-by <验证证据>；');
  lines.push('若确属合法长任务：在 project/efficiency/exceptions.json 登记 pattern 与 reason（FORMATS §19.5）。');
  return summary + '\n\n' + lines.join('\n');
}

// 只把 open 且 severity >= minSeverity 的项落成 feedback（source=telemetry / channel=session / tag=tooling），
// 按 fingerprint 去重并把已有 feedback 回填到 item.feedbackId；最后写回 plan。
export function promoteFindings(ctx, plan, options = {}) {
  const opts = isObject(options) ? options : {};
  const nowMs = toMs(opts.now, Date.now());
  const minSeverity = SEVERITIES.includes(opts.minSeverity) ? opts.minSeverity : 'med';
  const minRank = SEVERITY_RANK[minSeverity];
  const warnings = [];
  if (!isObject(plan) || !Array.isArray(plan.items)) {
    throw validationError('缺少可用的修复计划（修复：先跑 node bin/metaf.mjs eff plan 生成 project/efficiency/plan.v1.json）');
  }
  const existingFeedbacks = loadExistingFeedback(ctx, warnings);
  const byFingerprint = new Map();
  for (const feedback of existingFeedbacks) {
    if (isString(feedback.fingerprint) && !byFingerprint.has(feedback.fingerprint)) byFingerprint.set(feedback.fingerprint, feedback);
  }
  const nextId = nextFeedbackIdFactory(existingFeedbacks, nowMs);
  const created = [];
  const skipped = [];
  for (const item of plan.items) {
    if (!isObject(item) || item.status !== 'open') continue;
    if (SEVERITY_RANK[severityEnum(item.severity)] < minRank) {
      skipped.push({ itemId: item.id, reason: 'severity ' + item.severity + ' < ' + minSeverity });
      continue;
    }
    const summary = feedbackSummaryOf(item);
    const fingerprint = makeFingerprint(summary, 'tooling');
    const duplicate = byFingerprint.get(fingerprint);
    if (duplicate) {
      item.status = 'linked';
      item.feedbackId = duplicate.id;
      skipped.push({ itemId: item.id, reason: '已有相同 fingerprint 的反馈', feedbackId: duplicate.id });
      continue;
    }
    const feedback = {
      schemaVersion: 1,
      id: nextId(),
      project: (ctx && ctx.config && ctx.config.name) || (ctx && ctx.root ? basename(ctx.root) : 'unknown'),
      createdAt: localIso(new Date(nowMs)),
      source: 'telemetry',
      channel: 'session',
      verbatim: buildVerbatim(item, summary),
      summary,
      tags: ['tooling'],
      severity: severityEnum(item.severity),
      status: 'open',
      relatedTasks: [],
      relatedRetros: [],
      evidence: [{ path: 'project/efficiency/report.v1.json' }, { path: 'project/efficiency/plan.v1.json' }],
      resolution: null,
      fingerprint
    };
    assertValid('反馈 ' + feedback.id, validateFeedback(feedback, 'project/feedback/' + feedback.id + '.json'));
    writeJson(join(ctx.paths.feedback, feedback.id + '.json'), feedback);
    byFingerprint.set(fingerprint, feedback);
    item.status = 'linked';
    item.feedbackId = feedback.id;
    created.push(feedback);
  }
  assertValid('工具调用效率计划', validateEfficiencyPlan(plan, 'project/efficiency/plan.v1.json'));
  writeJson(ctx.paths.efficiencyPlanFile, plan);
  return { created, skipped, warnings };
}

import { isIsoDate, isNonEmptyString, isObject, isString } from './util.mjs';
import { CliError } from './errors.mjs';
import { ADAPTER_NAMES, isKnownAdapterName } from './adapters.mjs';

export const KINDS = ['game', 'app', 'lib', 'research', 'toolbox', 'toolkit', 'generic', 'qianxing'];
export const SEVERITIES = ['low', 'med', 'high'];
export const DEBT_SEVERITIES = ['P0', 'P1', 'P2', 'P3'];
export const GOAL_STATUSES = ['active', 'done', 'paused'];
export const TASK_STATUSES = ['open', 'claimed', 'done', 'blocked'];
export const FEEDBACK_STATUSES = ['open', 'triaged', 'planned', 'fixed', 'wontfix', 'duplicate'];
export const FEEDBACK_SOURCES = ['player', 'user', 'test', 'telemetry', 'support', 'team'];
export const FEEDBACK_CHANNELS = ['session', 'voice', 'chat', 'export', 'issue', 'review'];
export const FEEDBACK_TAGS = ['ux', 'perception', 'balance', 'data', 'liveops', 'perf', 'content', 'ai', 'team', 'tooling', 'docs', 'api', 'context', 'other'];
export const FRICTION_TAGS = ['context', 'api', 'perf', 'docs', 'tooling', 'content', 'team', 'product', 'ux', 'balance', 'data', 'liveops', 'perception', 'growth'];
export const ACCEPTANCE_KINDS = ['test', 'verify', 'screenshot', 'data', 'perf', 'manual', 'validation'];
export const EFFICIENCY_STATUSES = ['ok', 'warn', 'bad', 'unknown'];
export const EFFICIENCY_PLAN_KINDS = ['background', 'scope', 'reuse', 'batch', 'tool-choice', 'budget', 'exceptions', 'rfc'];
export const EFFICIENCY_PLAN_STATUSES = ['open', 'linked', 'closed'];
export const HANDOFF_SECTIONS = [
  '## 0. 新会话开场白',
  '## 1. 状态一句话',
  '## 2. 目标与下一步',
  '## 3. 最近迭代',
  '## 4. 风险与技术债',
  '## 5. 关键决策',
  '## 6. 验证与健康',
  '## 7. 仓库地图',
  '## 8. 协作约束摘要',
  '## 9. 交接元数据'
];

export function makeResult() {
  return { ok: true, errors: [], warnings: [] };
}

export function pushError(result, path, message) {
  result.ok = false;
  result.errors.push({ path, message });
}

export function pushWarning(result, path, message) {
  result.warnings.push({ path, message });
}

function requireObject(result, value, path) {
  if (!isObject(value)) {
    pushError(result, path, '必须是 JSON 对象');
    return false;
  }
  return true;
}

function requireSchemaVersion(result, value, path) {
  if (!isObject(value)) return;
  if (value.schemaVersion !== 1) pushError(result, path + '.schemaVersion', '必须为 1');
}

function requireString(result, value, path, allowEmpty = false) {
  if (allowEmpty) {
    if (!isString(value)) pushError(result, path, '必须是字符串');
    return;
  }
  if (!isNonEmptyString(value)) pushError(result, path, '必须是非空字符串');
}

function requireEnum(result, value, path, allowed) {
  if (!allowed.includes(value)) pushError(result, path, '必须为 ' + allowed.join('|'));
}

function requireArray(result, value, path) {
  if (!Array.isArray(value)) {
    pushError(result, path, '必须是数组');
    return false;
  }
  return true;
}

export function validateConfig(config) {
  const result = makeResult();
  if (!requireObject(result, config, 'project/config.json')) return result;
  requireSchemaVersion(result, config, 'project/config.json');
  requireString(result, config.name, 'name');
  requireEnum(result, config.kind, 'kind', KINDS);
  if (config.adapter !== undefined && !isKnownAdapterName(config.adapter)) {
    pushError(result, 'adapter', '必须为 ' + ADAPTER_NAMES.join('|'));
  }
  if (config.toolkit !== undefined && config.toolkit !== null && !isNonEmptyString(config.toolkit)) {
    pushError(result, 'toolkit', '必须是非空字符串或 null');
  }
  if (config.keyFiles !== undefined) {
    if (requireArray(result, config.keyFiles, 'keyFiles')) {
      config.keyFiles.forEach((item, index) => {
        if (!isObject(item) || !isNonEmptyString(item.path)) pushError(result, 'keyFiles[' + index + '].path', '必须是非空字符串');
      });
    }
  }
  if (config.handoff !== undefined && config.handoff !== null) {
    if (!isObject(config.handoff)) pushError(result, 'handoff', '必须是对象');
    else {
      const maxLines = config.handoff.maxLines;
      if (maxLines !== undefined && (typeof maxLines !== 'number' || maxLines < 40 || maxLines > 400)) {
        pushError(result, 'handoff.maxLines', '必须是 40-400 的数字');
      }
    }
  }
  if (config.health !== undefined && config.health !== null) {
    if (!isObject(config.health)) pushError(result, 'health', '必须是对象');
    else {
      for (const [key, value] of Object.entries(config.health)) {
        if (!isString(value)) pushError(result, 'health.' + key, '必须是字符串命令');
      }
    }
  }
  if (config.acceptance !== undefined) {
    if (requireArray(result, config.acceptance, 'acceptance')) {
      config.acceptance.forEach((item, index) => {
        if (!isObject(item)) {
          pushError(result, 'acceptance[' + index + ']', '必须是对象');
          return;
        }
        requireString(result, item.id, 'acceptance[' + index + '].id');
        requireString(result, item.cmd, 'acceptance[' + index + '].cmd');
        if (item.kind !== undefined) requireEnum(result, item.kind, 'acceptance[' + index + '].kind', ACCEPTANCE_KINDS);
      });
    }
  }
  // v0.3 可选门禁覆盖：{ "<checkId>": "error" | "off" }（FORMATS §4/§12；缺省 = 保持检查默认 severity）。
  if (config.checks !== undefined) {
    if (!isObject(config.checks)) {
      pushError(result, 'checks', '必须是对象：{ "<checkId>": "error" | "off" }');
    } else {
      for (const [id, mode] of Object.entries(config.checks)) {
        if (!id) pushError(result, 'checks', 'checkId 必须是非空字符串');
        if (mode !== 'error' && mode !== 'off') pushError(result, 'checks.' + id, '必须为 error|off');
      }
    }
  }
  // v0.4 可选工具调用效率配置（FORMATS §19.4，opt-in）。
  if (config.efficiency !== undefined) {
    const eff = config.efficiency;
    if (!isObject(eff)) {
      pushError(result, 'efficiency', '必须是对象（格式见 FORMATS §19.4）');
    } else {
      if (eff.enabled !== undefined && typeof eff.enabled !== 'boolean') pushError(result, 'efficiency.enabled', '必须是 boolean');
      const numeric = ['windowDays', 'minCalls', 'keepDays', 'slowMs', 'slowRatioWarn', 'slowRatioError', 'p95WarnMs', 'p95ErrorMs', 'foregroundWarnMs', 'foregroundErrorMs', 'repeatMinCount'];
      for (const key of numeric) {
        if (eff[key] === undefined) continue;
        if (typeof eff[key] !== 'number' || !Number.isFinite(eff[key]) || eff[key] < 0) pushError(result, 'efficiency.' + key, '必须是非负数字');
      }
      for (const key of ['slowRatioWarn', 'slowRatioError']) {
        if (typeof eff[key] === 'number' && (eff[key] < 0 || eff[key] > 1)) pushError(result, 'efficiency.' + key, '必须在 0-1 之间');
      }
      if (eff.budgets !== undefined) {
        if (requireArray(result, eff.budgets, 'efficiency.budgets')) {
          eff.budgets.forEach((item, index) => {
            if (!isObject(item) || !isNonEmptyString(item.cmd)) {
              pushError(result, 'efficiency.budgets[' + index + ']', '需要 cmd 非空字符串');
              return;
            }
            if (typeof item.budgetMs !== 'number' || !Number.isFinite(item.budgetMs) || item.budgetMs <= 0) {
              pushError(result, 'efficiency.budgets[' + index + '].budgetMs', '必须是正数（毫秒）');
            }
          });
        }
      }
      if (eff.ignorePatterns !== undefined) {
        if (requireArray(result, eff.ignorePatterns, 'efficiency.ignorePatterns')) {
          eff.ignorePatterns.forEach((item, index) => requireString(result, item, 'efficiency.ignorePatterns[' + index + ']'));
        }
      }
    }
  }
  return result;
}

export function validateState(state) {
  const result = makeResult();
  if (!requireObject(result, state, 'project/state.json')) return result;
  requireSchemaVersion(result, state, 'project/state.json');
  requireString(result, state.phase, 'phase');
  if (!isIsoDate(state.updatedAt)) pushError(result, 'updatedAt', '必须是 ISO 时间');
  if (requireArray(result, state.goals, 'goals')) {
    state.goals.forEach((goal, index) => {
      if (!isObject(goal)) {
        pushError(result, 'goals[' + index + ']', '必须是对象');
        return;
      }
      requireString(result, goal.id, 'goals[' + index + '].id');
      requireString(result, goal.title, 'goals[' + index + '].title');
      requireEnum(result, goal.status, 'goals[' + index + '].status', GOAL_STATUSES);
    });
  }
  if (requireArray(result, state.nextActions, 'nextActions')) {
    state.nextActions.forEach((action, index) => requireString(result, action, 'nextActions[' + index + ']'));
  }
  for (const key of ['constraints', 'knownRisks']) {
    if (state[key] !== undefined && requireArray(result, state[key], key)) {
      state[key].forEach((item, index) => requireString(result, item, key + '[' + index + ']'));
    }
  }
  if (state.evidence !== undefined) {
    if (requireArray(result, state.evidence, 'evidence')) {
      if (state.evidence.length > 8) pushWarning(result, 'evidence', '建议不超过 8 条');
      state.evidence.forEach((item, index) => {
        if (!isObject(item) || !isNonEmptyString(item.path)) pushError(result, 'evidence[' + index + '].path', '必须是非空字符串');
        if (item.readable !== undefined && typeof item.readable !== 'boolean') pushError(result, 'evidence[' + index + '].readable', '必须是 boolean');
      });
    }
  }
  if (state.nextSessionPrompt !== undefined) {
    if (!isString(state.nextSessionPrompt)) pushError(result, 'nextSessionPrompt', '必须是字符串');
    else if (state.nextSessionPrompt.split('\n').length > 3) pushWarning(result, 'nextSessionPrompt', '建议不超过 3 行');
  }
  return result;
}

export function validateDebt(debt) {
  const result = makeResult();
  if (!requireObject(result, debt, 'project/debt.json')) return result;
  requireSchemaVersion(result, debt, 'project/debt.json');
  if (requireArray(result, debt.items, 'items')) {
    debt.items.forEach((item, index) => {
      if (!isObject(item)) {
        pushError(result, 'items[' + index + ']', '必须是对象');
        return;
      }
      requireString(result, item.id, 'items[' + index + '].id');
      requireString(result, item.title, 'items[' + index + '].title');
      requireEnum(result, item.severity, 'items[' + index + '].severity', DEBT_SEVERITIES);
    });
  }
  return result;
}

export function validateTask(task, filePath = 'project/tasks') {
  const result = makeResult();
  if (!requireObject(result, task, filePath)) return result;
  requireSchemaVersion(result, task, filePath);
  if (!isNonEmptyString(task.id) || !/^T-\d{8}-\d{2}$/.test(task.id)) pushError(result, 'id', '格式必须为 T-YYYYMMDD-NN');
  requireString(result, task.title, 'title');
  if (task.goal !== undefined) requireString(result, task.goal, 'goal');
  requireEnum(result, task.status, 'status', TASK_STATUSES);
  if (requireArray(result, task.scope, 'scope')) {
    task.scope.forEach((item, index) => requireString(result, item, 'scope[' + index + ']'));
  }
  if (task.acceptance !== undefined && requireArray(result, task.acceptance, 'acceptance')) {
    task.acceptance.forEach((item, index) => requireString(result, item, 'acceptance[' + index + ']'));
  }
  if (!isIsoDate(task.createdAt)) pushError(result, 'createdAt', '必须是 ISO 时间');
  if (!isIsoDate(task.updatedAt)) pushError(result, 'updatedAt', '必须是 ISO 时间');
  if (task.status === 'claimed' && !isNonEmptyString(task.owner)) pushError(result, 'owner', 'claimed 状态必须有 owner');
  if (task.relatedFeedback !== undefined && requireArray(result, task.relatedFeedback, 'relatedFeedback')) {
    task.relatedFeedback.forEach((item, index) => { if (!isString(item)) pushError(result, 'relatedFeedback[' + index + ']', '必须是字符串'); });
  }
  return result;
}

export function validateRetro(retro, filePath = 'project/retro') {
  const result = makeResult();
  if (!requireObject(result, retro, filePath)) return result;
  requireSchemaVersion(result, retro, filePath);
  if (!isNonEmptyString(retro.id) || !/^R-\d{8}-\d{2}$/.test(retro.id)) pushError(result, 'id', '格式必须为 R-YYYYMMDD-NN');
  requireString(result, retro.project, 'project');
  if (!isIsoDate(retro.generatedAt)) pushError(result, 'generatedAt', '必须是 ISO 时间');
  if (!isObject(retro.range)) pushError(result, 'range', '必须是对象');
  requireString(result, retro.summary, 'summary');
  if (requireArray(result, retro.frictions, 'frictions')) {
    retro.frictions.forEach((item, index) => {
      if (!isObject(item)) {
        pushError(result, 'frictions[' + index + ']', '必须是对象');
        return;
      }
      requireEnum(result, item.tag, 'frictions[' + index + '].tag', FRICTION_TAGS);
      requireEnum(result, item.severity, 'frictions[' + index + '].severity', SEVERITIES);
      requireString(result, item.detail, 'frictions[' + index + '].detail');
    });
  }
  if (retro.relatedFeedback !== undefined && requireArray(result, retro.relatedFeedback, 'relatedFeedback')) {
    retro.relatedFeedback.forEach((item, index) => { if (!isString(item)) pushError(result, 'relatedFeedback[' + index + ']', '必须是字符串'); });
  }
  return result;
}

export function validateFeedback(feedback, filePath = 'project/feedback') {
  const result = makeResult();
  if (!requireObject(result, feedback, filePath)) return result;
  requireSchemaVersion(result, feedback, filePath);
  if (!isNonEmptyString(feedback.id) || !/^F-\d{8}-\d{2}$/.test(feedback.id)) pushError(result, 'id', '格式必须为 F-YYYYMMDD-NN');
  requireString(result, feedback.project, 'project');
  if (!isIsoDate(feedback.createdAt)) pushError(result, 'createdAt', '必须是 ISO 时间');
  requireEnum(result, feedback.source, 'source', FEEDBACK_SOURCES);
  requireString(result, feedback.summary, 'summary');
  if (requireArray(result, feedback.tags, 'tags')) {
    if (feedback.tags.length === 0) pushError(result, 'tags', '至少一个 tag');
    feedback.tags.forEach((tag, index) => requireEnum(result, tag, 'tags[' + index + ']', FEEDBACK_TAGS));
  }
  requireEnum(result, feedback.severity, 'severity', SEVERITIES);
  requireEnum(result, feedback.status, 'status', FEEDBACK_STATUSES);
  if (feedback.channel !== undefined) requireEnum(result, feedback.channel, 'channel', FEEDBACK_CHANNELS);
  if (feedback.verbatim !== undefined && !isString(feedback.verbatim)) pushError(result, 'verbatim', '必须是字符串');
  requireString(result, feedback.fingerprint, 'fingerprint');
  if (feedback.status === 'fixed' || feedback.status === 'wontfix') {
    if (!isObject(feedback.resolution) || !isNonEmptyString(feedback.resolution.summary)) {
      pushError(result, 'resolution.summary', feedback.status + ' 状态必须有 resolution.summary');
    }
  }
  if (feedback.evidence !== undefined && requireArray(result, feedback.evidence, 'evidence')) {
    if (feedback.evidence.length > 8) pushWarning(result, 'evidence', '建议不超过 8 条');
    feedback.evidence.forEach((item, index) => {
      if (!isObject(item) || !isNonEmptyString(item.path)) pushError(result, 'evidence[' + index + '].path', '必须是非空字符串');
    });
  }
  return result;
}

// qianxing.config.json（千星奇域 kind 的宿主/套件配置，独立于 project/config.json）。
// hostRoot 为空字符串表示未配置（hostRootSource=unset），不算错误。
export const QIANXING_HOST_ROOT_SOURCES = ['unset', 'env', 'config'];
export const QIANXING_CONFIG_FILE = 'qianxing.config.json';

export function validateQianxingConfig(config, filePath = QIANXING_CONFIG_FILE) {
  const result = makeResult();
  if (!requireObject(result, config, filePath)) return result;
  requireSchemaVersion(result, config, filePath);
  requireString(result, config.name, 'name');
  requireString(result, config.hostRoot, 'hostRoot', true);
  requireEnum(result, config.hostRootSource, 'hostRootSource', QIANXING_HOST_ROOT_SOURCES);
  requireString(result, config.suiteKit, 'suiteKit');
  if (config.knowledgeSnapshot !== undefined) {
    if (!isObject(config.knowledgeSnapshot)) pushError(result, 'knowledgeSnapshot', '必须是对象');
    else {
      for (const key of ['hostCommit', 'hostRepoHead']) {
        if (config.knowledgeSnapshot[key] !== undefined) requireString(result, config.knowledgeSnapshot[key], 'knowledgeSnapshot.' + key);
      }
      if (config.knowledgeSnapshot.counts !== undefined) {
        if (!isObject(config.knowledgeSnapshot.counts)) pushError(result, 'knowledgeSnapshot.counts', '必须是对象（知识文件 → 条数）');
        else {
          for (const [key, value] of Object.entries(config.knowledgeSnapshot.counts)) {
            if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) pushError(result, 'knowledgeSnapshot.counts.' + key, '必须是非负数字');
          }
        }
      }
    }
  }
  if (config.notes !== undefined) requireString(result, config.notes, 'notes', true);
  return result;
}

export function validateHealth(health) {
  const result = makeResult();
  if (!requireObject(result, health, 'project/metrics/health.json')) return result;
  requireSchemaVersion(result, health, 'project/metrics/health.json');
  if (!isIsoDate(health.generatedAt)) pushError(result, 'generatedAt', '必须是 ISO 时间');
  if (typeof health.ok !== 'boolean') pushError(result, 'ok', '必须是 boolean');
  if (health.checks !== undefined && !isObject(health.checks)) pushError(result, 'checks', '必须是对象');
  return result;
}

export function validateMetafConfig(config) {
  const result = makeResult();
  if (!requireObject(result, config, 'metaf.config.json')) return result;
  requireSchemaVersion(result, config, 'metaf.config.json');
  if (requireArray(result, config.projects, 'projects')) {
    config.projects.forEach((project, index) => {
      if (!isObject(project) || !isNonEmptyString(project.name) || !isNonEmptyString(project.path)) {
        pushError(result, 'projects[' + index + ']', '需要 name 与 path');
      }
    });
  }
  return result;
}

function requireNumbers(result, object, path, keys) {
  if (!isObject(object)) return;
  for (const key of keys) {
    if (object[key] === undefined) continue;
    if (typeof object[key] !== 'number' || !Number.isFinite(object[key])) pushError(result, path + '.' + key, '必须是数字');
  }
}

// 工具调用效率报告（FORMATS §19.2）：生成物，校验结构而非内容；未知字段保留。
export function validateEfficiencyReport(report, filePath = 'project/efficiency/report.v1.json') {
  const result = makeResult();
  if (!requireObject(result, report, filePath)) return result;
  requireSchemaVersion(result, report, filePath);
  if (!isIsoDate(report.generatedAt)) pushError(result, 'generatedAt', '必须是 ISO 时间');
  requireString(result, report.project, 'project');
  requireEnum(result, report.status, 'status', EFFICIENCY_STATUSES);
  if (!isObject(report.window)) pushError(result, 'window', '必须是对象');
  else requireNumbers(result, report.window, 'window', ['days', 'from', 'to', 'sessions', 'calls']);
  if (!isObject(report.summary)) pushError(result, 'summary', '必须是对象');
  else requireNumbers(result, report.summary, 'summary', ['calls', 'shellCalls', 'nonShellCalls', 'blockedMs', 'slowCalls', 'slowRatio', 'slowTimeShare', 'p50Ms', 'p90Ms', 'p95Ms', 'p99Ms', 'maxMs', 'foregroundLongCalls', 'backgroundedLongCalls', 'errorCalls', 'errorRatio', 'sessions']);
  if (!isObject(report.budgets)) pushError(result, 'budgets', '必须是对象');
  else requireNumbers(result, report.budgets, 'budgets', ['slowMs', 'slowRatioWarn', 'slowRatioError', 'p95WarnMs', 'p95ErrorMs', 'foregroundWarnMs', 'foregroundErrorMs', 'repeatMinCount', 'minCalls']);
  for (const key of ['classes', 'repeats', 'topSlow', 'byTool', 'findings', 'exceptions']) {
    if (report[key] !== undefined) requireArray(result, report[key], key);
  }
  // additive（v0.4.1 measurement 排除）：新字段一律可选，旧报告仍合法。
  if (isObject(report.summary)) {
    requireNumbers(result, report.summary, 'summary', ['measurementCalls', 'measurementBlockedMs']);
  }
  if (report.measurement !== undefined) {
    if (!isObject(report.measurement)) pushError(result, 'measurement', '必须是对象');
    else {
      requireNumbers(result, report.measurement, 'measurement', ['calls', 'blockedMs', 'share']);
      if (report.measurement.classes !== undefined) requireArray(result, report.measurement.classes, 'measurement.classes');
    }
  }
  if (report.basis !== undefined) {
    if (!isObject(report.basis)) pushError(result, 'basis', '必须是对象（判定基数 = shell − exceptions − measurement）');
    else requireNumbers(result, report.basis, 'basis', ['shellCalls', 'slowCalls', 'slowRatio', 'p95Ms', 'foregroundMaxMs', 'measurementCalls', 'excludedCalls']);
  }
  if (Array.isArray(report.classes)) {
    report.classes.forEach((item, index) => {
      if (!isObject(item)) return;
      if (item.workBlockedMs !== undefined) requireNumbers(result, item, 'classes[' + index + ']', ['workBlockedMs']);
    });
  }
  if (Array.isArray(report.topSlow)) {
    report.topSlow.forEach((item, index) => {
      if (!isObject(item)) return;
      if (item.measurement !== undefined && typeof item.measurement !== 'boolean') {
        pushError(result, 'topSlow[' + index + '].measurement', '必须是 boolean');
      }
    });
  }
  return result;
}

// 工具调用效率修复计划（FORMATS §19.3）：open|linked|closed 状态机。
export function validateEfficiencyPlan(plan, filePath = 'project/efficiency/plan.v1.json') {
  const result = makeResult();
  if (!requireObject(result, plan, filePath)) return result;
  requireSchemaVersion(result, plan, filePath);
  if (!isIsoDate(plan.generatedAt)) pushError(result, 'generatedAt', '必须是 ISO 时间');
  requireString(result, plan.project, 'project');
  if (requireArray(result, plan.items, 'items')) {
    plan.items.forEach((item, index) => {
      const path = 'items[' + index + ']';
      if (!isObject(item)) {
        pushError(result, path, '必须是对象');
        return;
      }
      requireString(result, item.id, path + '.id');
      requireString(result, item.code, path + '.code');
      requireEnum(result, item.severity, path + '.severity', SEVERITIES);
      requireString(result, item.title, path + '.title');
      requireString(result, item.structuralFix, path + '.structuralFix');
      requireString(result, item.acceptance, path + '.acceptance');
      if (typeof item.estimateSavingsMs !== 'number' || !Number.isFinite(item.estimateSavingsMs) || item.estimateSavingsMs < 0) {
        pushError(result, path + '.estimateSavingsMs', '必须是非负数字');
      }
      requireEnum(result, item.kind, path + '.kind', EFFICIENCY_PLAN_KINDS);
      requireEnum(result, item.status, path + '.status', EFFICIENCY_PLAN_STATUSES);
      if (item.feedbackId !== undefined && item.feedbackId !== null && !isString(item.feedbackId)) {
        pushError(result, path + '.feedbackId', '必须是字符串或 null');
      }
    });
  }
  return result;
}

export function assertValid(label, result) {
  if (!result.ok) {
    const lines = result.errors.slice(0, 8).map((item) => '  - ' + item.path + '：' + item.message);
    throw new CliError(label + ' 校验失败：\n' + lines.join('\n'), { exitCode: 1, kind: 'validation' });
  }
  return result;
}

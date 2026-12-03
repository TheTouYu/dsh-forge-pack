import { dirname, join, resolve } from 'node:path';

import { parseArgs } from '../core/args.mjs';
import { usageError } from '../core/errors.mjs';
import { findRepoRoot } from '../core/repo.mjs';
import { validateFeedback, validateRetro, validateTask } from '../core/schema.mjs';
import {
  countLines,
  ensureDir,
  isObject,
  listDirFiles,
  localIso,
  normalizeSpace,
  pathExists,
  readJson,
  relPosix,
  tokenEstimate,
  truncate,
  writeJson,
  writeText
} from '../core/util.mjs';
import { loadExperienceRecords } from '../lab/experience.mjs';

export const help = `元指标计算与快照（7 个指标，格式见 contracts/FORMATS.md §16、ADR-0003）

用法：
  metaf metrics [--json] [--out <file>]
    --json        stdout 输出稳定 JSON（schemaVersion/generatedAt/project/metrics/actions）
    --out <file>  指标 JSON 输出路径（默认 metrics/method.json；相对路径基于项目根目录）
                  人读报告固定写 metrics/METHOD-REPORT.md

指标：iterationVelocity / reentryCost / feedbackClosure / frictionRecurrence /
      acceptanceCoverage / methodDrift / teamThroughput
规则：每个指标输出 value + status(ok|warn|bad|unknown) + 一句动作；数据不足 = unknown；
      只读项目与已接入项目，不写项目状态；每个指标必须映射一个可执行动作。`;

const VELOCITY_AVG_MIN = 8;
const VELOCITY_AVG_MAX = 20;
const VELOCITY_DAYS_OK = 2;
const TOKEN_WARN = 2500;
const TOKEN_BAD = 4000;
const AGE_OK_HOURS = 24;
const MEDIAN_CLOSE_OK = 48;
const OPEN_WARN = 10;
const HIGH_BAD = 3;
const ACCEPTANCE_MIN = 3;
const PASS_RATIO_OK = 0.8;

const THRESHOLDS = {
  iterationVelocity: 'avgCommits ' + VELOCITY_AVG_MIN + '-' + VELOCITY_AVG_MAX + ' 且 daysSinceLastRetro ≤' + VELOCITY_DAYS_OK + ' → ok；<5 或 >25、>3 天 → warn（spec/08 §2；数据不足 = unknown）',
  reentryCost: 'HANDOFF 行数 ≤max、无 head 漂移、age ≤' + AGE_OK_HOURS + 'h → ok；超行数预算/token > ' + TOKEN_WARN + '/漂移/age >' + AGE_OK_HOURS + 'h → warn；行数超预算 20% 或 token > ' + TOKEN_BAD + ' → bad；无 HANDOFF → unknown',
  feedbackClosure: 'highOpen=0 且中位关闭 ≤' + MEDIAN_CLOSE_OK + 'h → ok；highOpen ≥ ' + HIGH_BAD + ' → bad；highOpen>0/未闭环 >' + OPEN_WARN + '/中位 >' + MEDIAN_CLOSE_OK + 'h → warn；无反馈记录 → unknown',
  frictionRecurrence: '最大复现 <2 → ok；=2 → warn；≥3 → bad；无摩擦 → unknown',
  acceptanceCoverage: 'acceptance ≥' + ACCEPTANCE_MIN + ' 条、health 通过率 ≥' + Math.round(PASS_RATIO_OK * 100) + '%、不 stale → ok；health.ok=false → bad；缺失/落后/覆盖不足 → warn；acceptance 与 health 都为空 → unknown',
  methodDrift: 'outdated=0 → ok；1-2 → warn；>2 → bad；无登记项目 → unknown',
  teamThroughput: 'unowned=0 且平均关闭 ≤24h → ok；unowned>0 或平均 >24h → warn；无任务卡 → unknown'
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
  const value = { handoffLines: null, tokenEstimate: null, headDrift: null, ageHours: null };
  if (!pathExists(mdFile)) {
    return {
      value,
      status: 'unknown',
      action: '没有 HANDOFF：先运行 metaf handoff 生成交接包，新会话回接成本才可测量。'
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
  const maxLines = (ctx.config && ctx.config.handoff && ctx.config.handoff.maxLines) || 160;
  let status = 'ok';
  let action = '交接包健康：HANDOFF ≤' + maxLines + ' 行、与 HEAD 同步，新会话可直接恢复。';
  if (value.handoffLines > maxLines * 1.2 || (value.tokenEstimate != null && value.tokenEstimate > TOKEN_BAD)) {
    status = 'bad';
    action = '交接包严重超预算：把细节移进契约/文档，HANDOFF 只保留 L0（目标/下一步/风险/验证）。';
  } else if (value.handoffLines > maxLines || (value.tokenEstimate != null && value.tokenEstimate > TOKEN_WARN) || value.headDrift === true || (value.ageHours != null && value.ageHours > AGE_OK_HOURS)) {
    status = 'warn';
    action = '交接包需要刷新/精简：重跑 metaf handoff，控制 ≤' + maxLines + ' 行、与 HEAD 同步，age 尽量 ≤' + AGE_OK_HOURS + 'h。';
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

export function computeMetrics(ctx) {
  const now = new Date();
  const metrics = {
    iterationVelocity: metricIterationVelocity(ctx, now),
    reentryCost: metricReentryCost(ctx),
    feedbackClosure: metricFeedbackClosure(ctx, now),
    frictionRecurrence: metricFrictionRecurrence(ctx),
    acceptanceCoverage: metricAcceptanceCoverage(ctx),
    methodDrift: metricMethodDrift(ctx),
    teamThroughput: metricTeamThroughput(ctx)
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
    case 'reentryCost': return 'handoff ' + fmt(value.handoffLines) + ' 行 · tokens ' + fmt(value.tokenEstimate) + ' · headDrift ' + fmt(value.headDrift) + ' · age ' + fmt(value.ageHours) + 'h';
    case 'feedbackClosure': return 'open ' + fmt(value.open) + ' · fixed ' + fmt(value.fixed) + ' · highOpen ' + fmt(value.highOpen) + ' · medianClose ' + fmt(value.medianCloseHours) + 'h';
    case 'frictionRecurrence': return 'top ' + value.top.length + (value.top[0] ? ' · 首位 ×' + value.top[0].count + ' ' + truncate(value.top[0].fingerprint, 40) : '');
    case 'acceptanceCoverage': return 'acceptance ' + fmt(value.acceptanceEntries) + ' · health ' + fmt(value.passing) + '/' + fmt(value.healthChecks) + ' · stale ' + fmt(value.stale);
    case 'methodDrift': return 'thisKit ' + fmt(value.thisKit) + ' · projects ' + value.projects.length + ' · outdated ' + fmt(value.outdated);
    case 'teamThroughput': return 'done ' + fmt(value.done) + ' · open ' + fmt(value.open) + ' · claimed ' + fmt(value.claimed) + ' · unowned ' + fmt(value.unowned) + ' · avgClose ' + fmt(value.avgCloseHours) + 'h';
    default: return JSON.stringify(value);
  }
}

function buildMarkdown(result, sample) {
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
  const { options } = parseArgs(argv, {});
  if (!ctx.paths) throw usageError('当前目录不是 MetaForge 项目（缺少 project/config.json）');
  const result = computeMetrics(ctx);
  const jsonPath = resolveOutPath(ctx, options.out) || join(ctx.paths.metricsTop, 'method.json');
  const markdownPath = join(ctx.paths.metricsTop, 'METHOD-REPORT.md');
  ensureDir(dirname(jsonPath));
  ensureDir(dirname(markdownPath));
  writeJson(jsonPath, result);
  writeText(markdownPath, buildMarkdown(result, { retros: loadRetros(ctx, []).length, feedback: loadFeedbacks(ctx, []).length, tasks: loadTasks(ctx, []).length }));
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
  lines.push('快照：' + relPosix(ctx.root, jsonPath) + ' · 报告：' + relPosix(ctx.root, markdownPath));
  process.stdout.write(lines.join('\n') + '\n');
  return 0;
}

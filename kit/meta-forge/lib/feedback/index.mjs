import { resolve } from 'node:path';

import { parseArgs } from '../core/args.mjs';
import { usageError, validationError, runtimeError } from '../core/errors.mjs';
import {
  assertValid,
  validateFeedback,
  validateRetro,
  validateTask,
  FEEDBACK_CHANNELS,
  FEEDBACK_SOURCES,
  FEEDBACK_STATUSES,
  FEEDBACK_TAGS,
  SEVERITIES
} from '../core/schema.mjs';
import {
  fingerprint as makeFingerprint,
  isNonEmptyString,
  isObject,
  listDirFiles,
  compactDateStamp,
  localIso,
  normalizeSpace,
  pathExists,
  readJson,
  relPosix,
  truncate,
  writeJson
} from '../core/util.mjs';

export const help = `反馈一等公民（project/feedback/<id>.json，格式见 contracts/FORMATS.md §8）

用法：
  metaf feedback add --summary <s> [--verbatim <s>|--verbatim-file <p>]
      [--source player|user|test|telemetry|support|team] [--channel <c>]
      [--tag <t>]... [--severity low|med|high] [--evidence <p>]... [--force] [--json]
  metaf feedback list [--status open|all|<status>] [--tag <t>] [--severity <s>] [--json]
  metaf feedback show <id> [--json]
  metaf feedback triage <id> --status triaged|planned|wontfix [--task T-...]... [--note <s>] [--json]
  metaf feedback close <id> --resolution <s> [--status fixed|wontfix|duplicate] [--of F-...]
      [--task T-...]... [--commit <h>] [--verified-by <s>] [--json]
  metaf feedback link <id> (--task T-... | --retro R-...)... [--json]

规则：
- add 自动生成 fingerprint（归一化 summary#首 tag）并查重；重复只 warning 提示已有 id，--force 可强制新增。
- 状态机 open → triaged → planned → fixed | wontfix | duplicate；close 只接受后三种，fixed/wontfix 必须有 resolution。
- 关联任务/复盘为双向：feedback.relatedTasks ↔ task.relatedFeedback，feedback.relatedRetros ↔ retro.relatedFeedback。
- --json 时 stdout 只输出一个 JSON 对象，警告写 stderr。`;

const OPEN_STATUSES = ['open', 'triaged', 'planned'];
const CLOSED_STATUSES = ['fixed', 'wontfix', 'duplicate'];
const SEV_WEIGHT = { high: 3, med: 2, low: 1 };

function warn(collection, message) {
  collection.push(message);
}

function printWarnings(messages, globals) {
  if (!globals || globals.quiet) return;
  for (const message of messages) process.stderr.write('警告：' + message + '\n');
}

function emit(globals, payload, humanLines) {
  if (globals && globals.json) {
    process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
    return;
  }
  if (!globals || !globals.quiet) process.stdout.write(humanLines.join('\n') + '\n');
}

function ensureEnum(value, allowed, label) {
  if (!allowed.includes(value)) {
    throw usageError('参数 ' + label + ' 必须是 ' + allowed.join('|') + '（收到：' + String(value) + '）');
  }
}

function splitList(value) {
  if (value == null) return [];
  const raw = Array.isArray(value) ? value : [value];
  const items = [];
  for (const entry of raw) {
    for (const part of String(entry).split(',')) {
      const trimmed = part.trim();
      if (trimmed) items.push(trimmed);
    }
  }
  return items;
}

export function feedbackFileOf(ctx, id) {
  return resolve(ctx.paths.feedback, id + '.json');
}

/** 读取全部反馈，返回 {feedback, file} 包装（保持格式原样，不追加内部字段）。 */
export function loadFeedbackItems(ctx, warnings = []) {
  const items = [];
  for (const file of listDirFiles(ctx.paths.feedback, (name) => name.endsWith('.json'))) {
    const feedback = readJson(file, null);
    if (!isObject(feedback)) {
      warn(warnings, relPosix(ctx.root, file) + ' 不是合法 JSON，已跳过');
      continue;
    }
    const result = validateFeedback(feedback, relPosix(ctx.root, file));
    if (!result.ok) {
      for (const issue of result.errors) warn(warnings, issue.path + '：' + issue.message);
      continue;
    }
    items.push({ feedback, file });
  }
  return items;
}

export function sortFeedback(items) {
  return [...items].sort((a, b) => {
    const weight = (SEV_WEIGHT[b.feedback.severity] || 0) - (SEV_WEIGHT[a.feedback.severity] || 0);
    if (weight !== 0) return weight;
    return String(a.feedback.id).localeCompare(String(b.feedback.id));
  });
}

/** 供 status/check 复用：未关闭/已关闭计数与 high 未闭环。 */
export function feedbackStats(ctx) {
  const warnings = [];
  const items = loadFeedbackItems(ctx, warnings);
  const stats = { total: items.length, open: 0, triaged: 0, planned: 0, fixed: 0, wontfix: 0, duplicate: 0, highOpen: 0, medOpen: 0, items: sortFeedback(items).map((item) => item.feedback) };
  for (const { feedback } of items) {
    if (OPEN_STATUSES.includes(feedback.status)) {
      stats.open += 1;
      if (feedback.status === 'triaged') stats.triaged += 1;
      if (feedback.status === 'planned') stats.planned += 1;
      if (feedback.severity === 'high') stats.highOpen += 1;
      if (feedback.severity === 'med') stats.medOpen += 1;
    } else if (CLOSED_STATUSES.includes(feedback.status)) {
      stats[feedback.status] += 1;
    }
  }
  return { stats, warnings };
}

function nextFeedbackId(ctx) {
  const stamp = compactDateStamp(new Date());
  const prefix = 'F-' + stamp + '-';
  let max = 0;
  for (const { feedback } of loadFeedbackItems(ctx, [])) {
    if (!isNonEmptyString(feedback.id) || !feedback.id.startsWith(prefix)) continue;
    const seq = Number.parseInt(feedback.id.slice(prefix.length), 10);
    if (Number.isFinite(seq) && seq > max) max = seq;
  }
  return prefix + String(max + 1).padStart(2, '0');
}

function writeFeedback(ctx, feedback) {
  const result = validateFeedback(feedback, relPosix(ctx.root, feedbackFileOf(ctx, feedback.id)));
  assertValid('反馈 ' + feedback.id, result);
  writeJson(feedbackFileOf(ctx, feedback.id), feedback);
  return feedback;
}

function findTask(ctx, id) {
  for (const file of listDirFiles(ctx.paths.tasks, (name) => name.endsWith('.json'))) {
    const task = readJson(file, null);
    if (isObject(task) && task.id === id) return { task, file };
  }
  return null;
}

function findRetro(ctx, id) {
  for (const file of listDirFiles(ctx.paths.retro, (name) => name.endsWith('.json'))) {
    const retro = readJson(file, null);
    if (isObject(retro) && retro.id === id) return { retro, file };
  }
  return null;
}

/** 双向关联：feedback.relatedTasks/relatedRetros + task/retro.relatedFeedback。 */
export function linkFeedbackTargets(ctx, feedback, targets, warnings) {
  let linked = 0;
  for (const taskId of targets.tasks) {
    const found = findTask(ctx, taskId);
    if (!found) {
      warn(warnings, '任务卡不存在，已跳过关联：' + taskId);
      continue;
    }
    if (!Array.isArray(found.task.relatedFeedback)) found.task.relatedFeedback = [];
    if (!found.task.relatedFeedback.includes(feedback.id)) found.task.relatedFeedback.push(feedback.id);
    assertValid('任务卡 ' + taskId, validateTask(found.task, relPosix(ctx.root, found.file)));
    writeJson(found.file, found.task);
    if (!Array.isArray(feedback.relatedTasks)) feedback.relatedTasks = [];
    if (!feedback.relatedTasks.includes(taskId)) feedback.relatedTasks.push(taskId);
    linked += 1;
  }
  const retroDir = ctx.paths.retro;
  for (const retroId of targets.retros) {
    const found = pathExists(retroDir) ? findRetro(ctx, retroId) : null;
    if (!found) {
      warn(warnings, '复盘不存在，已跳过关联：' + retroId);
      continue;
    }
    if (!Array.isArray(found.retro.relatedFeedback)) found.retro.relatedFeedback = [];
    if (!found.retro.relatedFeedback.includes(feedback.id)) found.retro.relatedFeedback.push(feedback.id);
    assertValid('复盘 ' + retroId, validateRetro(found.retro, relPosix(ctx.root, found.file)));
    writeJson(found.file, found.retro);
    if (!Array.isArray(feedback.relatedRetros)) feedback.relatedRetros = [];
    if (!feedback.relatedRetros.includes(retroId)) feedback.relatedRetros.push(retroId);
    linked += 1;
  }
  return linked;
}

function resolveInputPath(ctx, raw) {
  return raw && raw.startsWith('/') ? raw : resolve(ctx.cwd || ctx.root, raw);
}

function buildFeedback(ctx, options, tags) {
  const now = localIso(new Date());
  const summary = normalizeSpace(options.summary);
  const verbatimFile = options['verbatim-file'];
  const verbatimSource = verbatimFile ? ctx.readText(resolveInputPath(ctx, verbatimFile), null) : options.verbatim;
  if (verbatimFile && verbatimSource == null) {
    throw runtimeError('读取 --verbatim-file 失败：' + verbatimFile);
  }
  const evidence = splitList(options.evidence).map((path) => ({ path }));
  return {
    schemaVersion: 1,
    id: nextFeedbackId(ctx),
    project: ctx.config.name || (ctx.root || '').split('/').pop() || 'unknown',
    createdAt: now,
    source: options.source || 'user',
    channel: options.channel || 'session',
    verbatim: verbatimSource == null ? summary : String(verbatimSource),
    summary,
    tags,
    severity: options.severity || 'med',
    status: 'open',
    relatedTasks: [],
    relatedRetros: [],
    evidence,
    resolution: null,
    fingerprint: makeFingerprint(summary, tags[0])
  };
}

function cmdAdd(ctx, argv, globals) {
  const { options } = parseArgs(argv, {
    booleans: ['force'],
    multiples: ['tag', 'evidence']
  });
  const summary = normalizeSpace(options.summary);
  if (!summary) throw usageError('feedback add 需要 --summary <一句话问题>');
  const source = options.source || 'user';
  const channel = options.channel || 'session';
  const severity = options.severity || 'med';
  ensureEnum(source, FEEDBACK_SOURCES, '--source');
  ensureEnum(channel, FEEDBACK_CHANNELS, '--channel');
  ensureEnum(severity, SEVERITIES, '--severity');
  let tags = splitList(options.tag);
  const warnings = [];
  if (tags.length === 0) {
    tags = ['other'];
    warn(warnings, '未提供 --tag，已默认使用 other');
  }
  for (const tag of tags) ensureEnum(tag, FEEDBACK_TAGS, '--tag');

  const feedback = buildFeedback(ctx, options, tags);
  for (const item of feedback.evidence) {
    if (!pathExists(resolveInputPath(ctx, item.path))) warn(warnings, '证据文件不存在（仅记录路径）：' + item.path);
  }

  const existing = loadFeedbackItems(ctx, warnings).find((item) => item.feedback.fingerprint === feedback.fingerprint);
  if (existing && !options.force) {
    warn(warnings, '已存在相同 fingerprint 的反馈 ' + existing.feedback.id + '（--force 可强制新增）');
    printWarnings(warnings, globals);
    const payload = { schemaVersion: 1, created: false, duplicateOf: existing.feedback.id, feedback: existing.feedback, warnings };
    emit(globals, payload, [
      '未新增：已存在相同 fingerprint 的反馈 ' + existing.feedback.id + ' · ' + existing.feedback.summary,
      '（如确认是新问题，加 --force 强制新增）'
    ]);
    return 0;
  }

  writeFeedback(ctx, feedback);
  printWarnings(warnings, globals);
  const payload = { schemaVersion: 1, created: true, duplicateOf: null, feedback, warnings };
  emit(globals, payload, [
    '已记录反馈 ' + feedback.id + ' · ' + feedback.summary,
    '  severity=' + feedback.severity + ' tags=' + feedback.tags.join(',') + ' source=' + feedback.source + ' channel=' + feedback.channel,
    '  fingerprint=' + feedback.fingerprint
  ]);
  return 0;
}

function statusFilterMatches(status, filter) {
  if (filter === 'all') return true;
  if (filter === 'open') return OPEN_STATUSES.includes(status);
  return status === filter;
}

function cmdList(ctx, argv, globals) {
  const { options } = parseArgs(argv, {});
  const warnings = [];
  const filter = options.status || 'open';
  if (filter !== 'open' && filter !== 'all') ensureEnum(filter, FEEDBACK_STATUSES, '--status');
  if (options.severity) ensureEnum(options.severity, SEVERITIES, '--severity');
  const tags = splitList(options.tag);
  let items = loadFeedbackItems(ctx, warnings)
    .map((item) => item.feedback)
    .filter((feedback) => statusFilterMatches(feedback.status, filter));
  if (options.severity) items = items.filter((feedback) => feedback.severity === options.severity);
  if (tags.length > 0) items = items.filter((feedback) => tags.every((tag) => (feedback.tags || []).includes(tag)));
  const sorted = sortFeedback(items.map((feedback) => ({ feedback }))).map((item) => item.feedback);
  printWarnings(warnings, globals);
  const human = sorted.length === 0
    ? ['反馈：无（筛选：status=' + filter + '）']
    : ['反馈 ' + sorted.length + ' 条（status=' + filter + '）：'].concat(sorted.map((feedback) =>
        '  ' + feedback.id + ' [' + feedback.severity + '] ' + feedback.status + ' ' + (feedback.tags || []).join(',') + ' · ' + truncate(feedback.summary, 70)
      ));
  emit(globals, { schemaVersion: 1, total: sorted.length, items: sorted }, human);
  return 0;
}

function findFeedbackEntry(ctx, id, warnings) {
  const items = loadFeedbackItems(ctx, warnings);
  const found = items.find((item) => item.feedback.id === id);
  if (!found) throw validationError('未找到反馈：' + id + '（修复：metaf feedback list --status all 查看已有反馈）');
  return { items, found };
}

function relatedViews(ctx, feedback, warnings) {
  const relatedTasks = [];
  const relatedRetros = [];
  for (const taskId of feedback.relatedTasks || []) {
    const found = findTask(ctx, taskId);
    if (found) relatedTasks.push({ id: found.task.id, title: found.task.title, status: found.task.status, owner: found.task.owner ?? null });
    else warn(warnings, 'feedback.relatedTasks 引用的任务卡不存在：' + taskId);
  }
  for (const retroId of feedback.relatedRetros || []) {
    const found = pathExists(ctx.paths.retro) ? findRetro(ctx, retroId) : null;
    if (found) relatedRetros.push({ id: found.retro.id, summary: truncate(found.retro.summary, 60), generatedAt: found.retro.generatedAt });
    else warn(warnings, 'feedback.relatedRetros 引用的复盘不存在：' + retroId);
  }
  return { relatedTasks, relatedRetros };
}

function cmdShow(ctx, argv, globals) {
  const { positional } = parseArgs(argv, {});
  const id = positional[0];
  if (!id) throw usageError('feedback show 需要 <id>（如 F-20261203-01）');
  const warnings = [];
  const { items, found } = findFeedbackEntry(ctx, id, warnings);
  const feedback = found.feedback;
  const { relatedTasks, relatedRetros } = relatedViews(ctx, feedback, warnings);
  const duplicates = items
    .map((item) => item.feedback)
    .filter((other) => other.id !== feedback.id && other.fingerprint === feedback.fingerprint)
    .map((other) => other.id);
  const human = [
    feedback.id + ' · ' + feedback.status + ' · ' + feedback.severity + ' · ' + feedback.source + '/' + feedback.channel,
    '  summary：' + feedback.summary,
    '  verbatim：' + truncate(feedback.verbatim || feedback.summary, 200),
    '  tags：' + (feedback.tags || []).join(',') + ' · fingerprint：' + feedback.fingerprint,
    '  createdAt：' + feedback.createdAt,
    '  关联任务：' + (relatedTasks.length ? relatedTasks.map((task) => task.id + '(' + task.status + ')').join(' ') : '无'),
    '  关联复盘：' + (relatedRetros.length ? relatedRetros.map((retro) => retro.id).join(' ') : '无'),
    '  证据：' + ((feedback.evidence || []).length ? feedback.evidence.map((item) => item.path).join(' ') : '无'),
    '  resolution：' + (feedback.resolution ? feedback.resolution.summary : '无'),
    '  重复指纹：' + (duplicates.length ? duplicates.join(' ') : '无')
  ];
  printWarnings(warnings, globals);
  emit(globals, { schemaVersion: 1, feedback, relatedTasks, relatedRetros, duplicates, warnings }, human);
  return 0;
}

function cmdTriage(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, { multiples: ['task'] });
  const id = positional[0];
  if (!id) throw usageError('feedback triage 需要 <id>');
  const target = options.status;
  if (!target) throw usageError('feedback triage 需要 --status triaged|planned|wontfix');
  ensureEnum(target, ['triaged', 'planned', 'wontfix'], '--status');
  const warnings = [];
  const { found } = findFeedbackEntry(ctx, id, warnings);
  const feedback = found.feedback;
  if (CLOSED_STATUSES.includes(feedback.status)) {
    throw validationError('反馈 ' + id + ' 已是关闭状态 ' + feedback.status + '，不能再 triage（修复：需要改结论请用 feedback close）');
  }
  const rank = { open: 0, triaged: 1, planned: 2 };
  if (target !== 'wontfix' && rank[feedback.status] != null && rank[target] < rank[feedback.status]) {
    throw validationError('状态机不允许从 ' + feedback.status + ' 回退到 ' + target + '（只能 open → triaged → planned → fixed|wontfix|duplicate）');
  }
  const from = feedback.status;
  const note = options.note ? normalizeSpace(options.note) : '';
  if (target === 'wontfix') {
    if (!note) throw usageError('triage --status wontfix 需要 --note 说明不修复的原因（写入 resolution.summary）');
    feedback.resolution = { summary: note, commit: null, verifiedBy: null, at: localIso(new Date()) };
  }
  feedback.status = target;
  if (!Array.isArray(feedback.history)) feedback.history = [];
  feedback.history.push({ at: localIso(new Date()), action: 'triage', from, to: target, note: note || null });
  linkFeedbackTargets(ctx, feedback, { tasks: splitList(options.task), retros: [] }, warnings);
  writeFeedback(ctx, feedback);
  printWarnings(warnings, globals);
  const payload = { schemaVersion: 1, feedback, warnings };
  emit(globals, payload, [
    '反馈 ' + feedback.id + ' → ' + feedback.status + ' · ' + feedback.summary,
    (options.note ? '  note：' + normalizeSpace(options.note) : ''),
    '  关联任务：' + ((feedback.relatedTasks || []).join(' ') || '无')
  ].filter(Boolean));
  return 0;
}

function cmdClose(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, { multiples: ['task'] });
  const id = positional[0];
  if (!id) throw usageError('feedback close 需要 <id>');
  const target = options.status || 'fixed';
  ensureEnum(target, CLOSED_STATUSES, '--status');
  const summary = options.resolution ? normalizeSpace(options.resolution) : '';
  const ofId = options.of ? normalizeSpace(options.of) : '';
  if ((target === 'fixed' || target === 'wontfix') && !summary) {
    throw usageError('feedback close --status ' + target + ' 需要 --resolution <解决结论>');
  }
  const warnings = [];
  const { found } = findFeedbackEntry(ctx, id, warnings);
  const feedback = found.feedback;
  if (CLOSED_STATUSES.includes(feedback.status)) {
    throw validationError('反馈 ' + id + ' 已关闭（' + feedback.status + '）；如需更新结论请先 reopen 或新建反馈');
  }
  const verifiedBy = options['verified-by'] || null;
  if (target === 'fixed' && !verifiedBy) {
    warn(warnings, 'fixed 缺少 --verified-by 感知验收证据（spec/04 §3：fixed 要有玩家复玩/截图/数据证据，否则只是“代码改了”）');
  }
  if (target === 'duplicate' && !summary && !ofId) {
    warn(warnings, 'duplicate 未提供 --of / --resolution：无法指向原反馈 id（spec/04 §3）');
  }
  const from = feedback.status;
  feedback.status = target;
  const resolutionSummary = target === 'duplicate'
    ? (summary || (ofId ? '重复于 ' + ofId : ''))
    : summary;
  feedback.resolution = resolutionSummary
    ? {
        summary: resolutionSummary,
        commit: options.commit || null,
        verifiedBy: target === 'fixed' ? verifiedBy : (verifiedBy || null),
        at: localIso(new Date())
      }
    : null;
  if (!Array.isArray(feedback.history)) feedback.history = [];
  feedback.history.push({ at: localIso(new Date()), action: 'close', from, to: target, note: summary || null });
  linkFeedbackTargets(ctx, feedback, { tasks: splitList(options.task), retros: [] }, warnings);
  writeFeedback(ctx, feedback);
  printWarnings(warnings, globals);
  const payload = { schemaVersion: 1, feedback, warnings };
  emit(globals, payload, [
    '反馈 ' + feedback.id + ' 已关闭 → ' + feedback.status + ' · ' + feedback.summary,
    '  resolution：' + (feedback.resolution ? feedback.resolution.summary : '无'),
    '  关联任务：' + ((feedback.relatedTasks || []).join(' ') || '无')
  ]);
  return 0;
}

function cmdLink(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, { multiples: ['task', 'retro'] });
  const id = positional[0];
  if (!id) throw usageError('feedback link 需要 <id>');
  const tasks = splitList(options.task);
  const retros = splitList(options.retro);
  if (tasks.length === 0 && retros.length === 0) {
    throw usageError('feedback link 需要 --task T-... 或 --retro R-...');
  }
  const warnings = [];
  const { found } = findFeedbackEntry(ctx, id, warnings);
  const feedback = found.feedback;
  const linked = linkFeedbackTargets(ctx, feedback, { tasks, retros }, warnings);
  if (linked === 0) {
    printWarnings(warnings, globals);
    throw validationError('没有可关联的目标：' + [...tasks, ...retros].join(' ') + '（修复：先确认任务卡/复盘 id 存在）');
  }
  writeFeedback(ctx, feedback);
  printWarnings(warnings, globals);
  const payload = { schemaVersion: 1, feedback, linked, warnings };
  emit(globals, payload, [
    '反馈 ' + feedback.id + ' 已关联 ' + linked + ' 个目标',
    '  关联任务：' + ((feedback.relatedTasks || []).join(' ') || '无'),
    '  关联复盘：' + ((feedback.relatedRetros || []).join(' ') || '无')
  ]);
  return 0;
}

export async function run(ctx, argv, globals) {
  const sub = argv[0];
  const rest = argv.slice(1);
  if (!sub || sub === 'help') {
    process.stdout.write(help + '\n');
    return 0;
  }
  if (!ctx.paths) throw validationError('当前目录不是 MetaForge 项目（缺少 project/config.json）');
  switch (sub) {
    case 'add': return cmdAdd(ctx, rest, globals);
    case 'list': return cmdList(ctx, rest, globals);
    case 'show': return cmdShow(ctx, rest, globals);
    case 'triage': return cmdTriage(ctx, rest, globals);
    case 'close': return cmdClose(ctx, rest, globals);
    case 'link': return cmdLink(ctx, rest, globals);
    default:
      throw usageError('未知 feedback 子命令：' + sub + '（可用：add / list / show / triage / close / link）');
  }
}

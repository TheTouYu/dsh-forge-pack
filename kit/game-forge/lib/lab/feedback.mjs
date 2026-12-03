// D1 反馈一等公民（Phase 2）：project/feedback/<id>.json 的读写、状态机与双向关联。
// 契约见 docs/LAB_OS.md §5.6；schema 校验在 schema.mjs（validateFeedback）。
import { join } from 'node:path';

import { dateStamp } from './clock.mjs';
import { usageError, validationError } from './errors.mjs';
import {
  FEEDBACK_CHANNELS,
  FEEDBACK_CLOSED_STATUSES,
  FEEDBACK_OPEN_STATUSES,
  FEEDBACK_SEVERITIES,
  FEEDBACK_SOURCES,
  FEEDBACK_STATUSES,
  FEEDBACK_TAGS,
  validateFeedback,
} from './schema.mjs';
import { ensureDir, listDirFiles, readText, uniqueStrings, writeJson } from './util.mjs';

const FEEDBACK_FILE_RE = /^F-\d{8}-\d{2}\.json$/;
const SEVERITY_WEIGHT = { high: 0, med: 1, low: 2 };

export function feedbackDir(root) {
  return join(root, 'project', 'feedback');
}

export function feedbackPath(root, id) {
  return join(feedbackDir(root), `${id}.json`);
}

export function isOpenFeedback(feedback) {
  return FEEDBACK_OPEN_STATUSES.includes(feedback?.status);
}

export function nextFeedbackId(root, now) {
  const stamp = dateStamp(now);
  ensureDir(feedbackDir(root));
  let max = 0;
  for (const file of listDirFiles(feedbackDir(root), (name) => FEEDBACK_FILE_RE.test(name))) {
    const match = /^F-(\d{8})-(\d{2})\.json$/.exec(file.split(/[\\/]/).pop());
    if (!match || match[1] !== stamp) continue;
    max = Math.max(max, Number.parseInt(match[2], 10));
  }
  return `F-${stamp}-${String(max + 1).padStart(2, '0')}`;
}

export function normalizeSummary(summary) {
  return String(summary ?? '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[，。！？、,.!?;；:：""''（）()《》【】\[\]…·\-—_]/g, '');
}

// fingerprint = summary 归一化 + 首个 tag（用于 add 去重与跨项目聚合）。
export function makeFingerprint(summary, tags) {
  const normalized = normalizeSummary(summary) || String(summary ?? '').trim().toLowerCase();
  return `${normalized}#${(tags ?? [])[0] ?? 'other'}`;
}

export function findFeedback(ctx, id) {
  const feedback = (ctx.feedbacks ?? []).find((item) => item.id === id);
  if (!feedback) {
    throw validationError(`反馈不存在：${id}（用 node bin/forge.mjs feedback list 查看现有反馈）`);
  }
  return feedback;
}

export function validateFeedbackIds(ctx, ids) {
  const unique = uniqueStrings(ids ?? []);
  const missing = unique.filter((id) => !(ctx.feedbacks ?? []).some((item) => item.id === id));
  if (missing.length > 0) {
    throw validationError(`反馈不存在：${missing.join('、')}（用 node bin/forge.mjs feedback list 查看现有反馈）`);
  }
  return unique;
}

function validateTaskIds(ctx, ids) {
  const unique = uniqueStrings(ids ?? []);
  const missing = unique.filter((id) => !(ctx.tasks ?? []).some((task) => task.id === id));
  if (missing.length > 0) {
    throw validationError(`任务不存在：${missing.join('、')}（用 node bin/forge.mjs task list 查看现有任务）`);
  }
  return unique;
}

function validateRetroIds(ctx, ids) {
  const unique = uniqueStrings(ids ?? []);
  const missing = unique.filter((id) => !(ctx.retros ?? []).some((retro) => retro.id === id));
  if (missing.length > 0) {
    throw validationError(`复盘不存在：${missing.join('、')}（用 node bin/forge.mjs retro 生成后重试）`);
  }
  return unique;
}

function writeFeedback(ctx, feedback) {
  const errors = validateFeedback(feedback);
  if (errors.length > 0) {
    throw validationError(`反馈 ${feedback.id} 校验失败：${errors.map((item) => `${item.path} ${item.message}`).join('；')}`);
  }
  writeJson(feedbackPath(ctx.root, feedback.id), feedback);
  return feedback;
}

function taskPath(ctx, id) {
  return join(ctx.root, 'project', 'tasks', `${id}.json`);
}

function retroPath(ctx, id) {
  return join(ctx.root, 'project', 'retro', `${id}.json`);
}

export function attachFeedbackToTask(ctx, task, feedbackId) {
  const relatedFeedback = uniqueStrings([...(task.relatedFeedback ?? []), feedbackId]);
  if (relatedFeedback.length === (task.relatedFeedback ?? []).length) return task;
  const updated = { ...task, relatedFeedback };
  ensureDir(join(ctx.root, 'project', 'tasks'));
  writeJson(taskPath(ctx, task.id), updated);
  return updated;
}

export function attachFeedbackToRetro(ctx, retro, feedbackId) {
  const relatedFeedback = uniqueStrings([...(retro.relatedFeedback ?? []), feedbackId]);
  if (relatedFeedback.length === (retro.relatedFeedback ?? []).length) return retro;
  const updated = { ...retro, relatedFeedback };
  ensureDir(join(ctx.root, 'project', 'retro'));
  writeJson(retroPath(ctx, retro.id), updated);
  return updated;
}

// task new --feedback / retro --feedback 的反馈侧回填。
export function linkFeedbackRelatedTask(ctx, feedbackId, taskId) {
  const feedback = findFeedback(ctx, feedbackId);
  feedback.relatedTasks = uniqueStrings([...(feedback.relatedTasks ?? []), taskId]);
  return writeFeedback(ctx, feedback);
}

export function linkFeedbackRelatedRetro(ctx, feedbackId, retroId) {
  const feedback = findFeedback(ctx, feedbackId);
  feedback.relatedRetros = uniqueStrings([...(feedback.relatedRetros ?? []), retroId]);
  return writeFeedback(ctx, feedback);
}

function uniqueTagList(rawTags) {
  const tags = uniqueStrings(rawTags ?? []);
  const invalid = tags.find((tag) => !FEEDBACK_TAGS.includes(tag));
  if (invalid) {
    throw usageError(`--tag 必须是 ${FEEDBACK_TAGS.join('|')} 之一（收到：${invalid}）`);
  }
  return tags;
}

export function addFeedback(ctx, options = {}) {
  const summary = String(options.summary ?? '').trim();
  if (!summary) throw usageError('feedback add 需要 --summary <一句话问题>（运行 node bin/forge.mjs feedback --help 查看用法）');
  const source = String(options.source ?? 'user').trim().toLowerCase();
  if (!FEEDBACK_SOURCES.includes(source)) {
    throw usageError(`--source 必须是 ${FEEDBACK_SOURCES.join('|')} 之一（收到：${source}）`);
  }
  const channel = String(options.channel ?? 'session').trim().toLowerCase();
  if (!FEEDBACK_CHANNELS.includes(channel)) {
    throw usageError(`--channel 必须是 ${FEEDBACK_CHANNELS.join('|')} 之一（收到：${channel}）`);
  }
  let tags = uniqueTagList(options.tag);
  if (tags.length === 0) tags = ['other'];
  const severity = String(options.severity ?? 'med').trim().toLowerCase();
  if (!FEEDBACK_SEVERITIES.includes(severity)) {
    throw usageError(`--severity 必须是 ${FEEDBACK_SEVERITIES.join('|')} 之一（收到：${severity}）`);
  }
  if (options.verbatim !== undefined && options['verbatim-file'] !== undefined) {
    throw usageError('--verbatim 与 --verbatim-file 只能二选一');
  }
  let verbatim = null;
  if (options['verbatim-file'] !== undefined) {
    const file = String(options['verbatim-file']);
    const text = readText(file, null);
    if (text === null) throw validationError(`--verbatim-file 读取失败：${file}（检查路径与权限）`);
    verbatim = text.trim();
  } else if (options.verbatim !== undefined) {
    verbatim = String(options.verbatim).trim();
  }
  if (verbatim !== null && verbatim === '') throw usageError('--verbatim 不能为空（原话请用 --verbatim 或 --verbatim-file 提供）');

  const fingerprint = makeFingerprint(summary, tags);
  const existing = (ctx.feedbacks ?? []).find((item) => item.fingerprint === fingerprint);
  if (existing && !options.force) {
    return {
      feedback: existing,
      duplicate: true,
      warning: `重复 fingerprint：已存在 ${existing.id}；未新增（--force 强制记录）`,
    };
  }

  const feedback = {
    schemaVersion: 1,
    id: nextFeedbackId(ctx.root, ctx.now),
    project: ctx.config.name,
    createdAt: ctx.now,
    source,
    channel,
    ...(verbatim === null ? {} : { verbatim }),
    summary,
    tags,
    severity,
    status: 'open',
    relatedTasks: [],
    relatedRetros: [],
    evidence: uniqueStrings(options.evidence ?? []).map((path) => ({ path })),
    fingerprint,
  };
  writeFeedback(ctx, feedback);
  return { feedback, duplicate: false, warning: null };
}

export function listFeedback(ctx, options = {}) {
  const filter = options.status ?? 'open';
  const allowed = ['open', 'all', ...FEEDBACK_STATUSES];
  if (!allowed.includes(filter)) {
    throw usageError(`feedback list --status 只能是 open|all|${FEEDBACK_STATUSES.join('|')}（收到：${filter}）`);
  }
  const tag = options.tag === undefined ? null : String(options.tag).trim();
  if (tag !== null && !FEEDBACK_TAGS.includes(tag)) {
    throw usageError(`feedback list --tag 必须是 ${FEEDBACK_TAGS.join('|')} 之一（收到：${tag}）`);
  }
  const severity = options.severity === undefined ? null : String(options.severity).trim();
  if (severity !== null && !FEEDBACK_SEVERITIES.includes(severity)) {
    throw usageError(`feedback list --severity 必须是 ${FEEDBACK_SEVERITIES.join('|')} 之一（收到：${severity}）`);
  }
  let feedbacks = [...(ctx.feedbacks ?? [])];
  if (filter === 'open') feedbacks = feedbacks.filter(isOpenFeedback);
  else if (filter !== 'all') feedbacks = feedbacks.filter((item) => item.status === filter);
  if (tag !== null) feedbacks = feedbacks.filter((item) => (item.tags ?? []).includes(tag));
  if (severity !== null) feedbacks = feedbacks.filter((item) => item.severity === severity);
  feedbacks.sort((a, b) => (SEVERITY_WEIGHT[a.severity] ?? 9) - (SEVERITY_WEIGHT[b.severity] ?? 9) || a.id.localeCompare(b.id));
  return {
    filter: { status: filter, tag, severity },
    count: feedbacks.length,
    feedbacks,
  };
}

export function triageFeedback(ctx, id, options = {}) {
  const feedback = findFeedback(ctx, id);
  const status = String(options.status ?? '').trim();
  const allowed = ['triaged', 'planned', 'wontfix'];
  if (!allowed.includes(status)) {
    throw usageError(`feedback triage --status 只能是 ${allowed.join('|')}（收到：${status || '（空）'}）`);
  }
  const taskIds = validateTaskIds(ctx, options.task);
  const note = options.note === undefined ? null : String(options.note).trim();
  if (status === 'wontfix' && !note) {
    throw usageError('feedback triage --status wontfix 需要 --note <一句话结论>（写入 resolution.summary）');
  }
  feedback.status = status;
  feedback.relatedTasks = uniqueStrings([...(feedback.relatedTasks ?? []), ...taskIds]);
  if (note) feedback.notes = [...(feedback.notes ?? []), { at: ctx.now, text: note }];
  if (status === 'wontfix') feedback.resolution = { summary: note, at: ctx.now };
  writeFeedback(ctx, feedback);
  for (const taskId of taskIds) {
    const task = (ctx.tasks ?? []).find((item) => item.id === taskId);
    attachFeedbackToTask(ctx, task, feedback.id);
  }
  return feedback;
}

export function closeFeedback(ctx, id, options = {}) {
  const feedback = findFeedback(ctx, id);
  const status = String(options.status ?? 'fixed').trim();
  if (!FEEDBACK_CLOSED_STATUSES.includes(status)) {
    throw usageError(`feedback close --status 只能是 ${FEEDBACK_CLOSED_STATUSES.join('|')}（收到：${status}）`);
  }
  const resolution = String(options.resolution ?? '').trim();
  if (!resolution) throw usageError(`feedback close 需要 --resolution <一句话结论>（关闭 ${feedback.id}）`);
  const taskIds = validateTaskIds(ctx, options.task);
  feedback.status = status;
  feedback.relatedTasks = uniqueStrings([...(feedback.relatedTasks ?? []), ...taskIds]);
  const entry = { summary: resolution };
  if (options.commit !== undefined && String(options.commit).trim()) entry.commit = String(options.commit).trim();
  if (options['verified-by'] !== undefined && String(options['verified-by']).trim()) {
    entry.verifiedBy = String(options['verified-by']).trim();
  }
  entry.at = ctx.now;
  feedback.resolution = entry;
  writeFeedback(ctx, feedback);
  for (const taskId of taskIds) {
    const task = (ctx.tasks ?? []).find((item) => item.id === taskId);
    attachFeedbackToTask(ctx, task, feedback.id);
  }
  return feedback;
}

export function linkFeedback(ctx, id, options = {}) {
  const feedback = findFeedback(ctx, id);
  const taskIds = validateTaskIds(ctx, options.task);
  const retroIds = validateRetroIds(ctx, options.retro);
  if (taskIds.length === 0 && retroIds.length === 0) {
    throw usageError('feedback link 需要 --task <T-...> 或 --retro <R-...>');
  }
  feedback.relatedTasks = uniqueStrings([...(feedback.relatedTasks ?? []), ...taskIds]);
  feedback.relatedRetros = uniqueStrings([...(feedback.relatedRetros ?? []), ...retroIds]);
  writeFeedback(ctx, feedback);
  for (const taskId of taskIds) {
    const task = (ctx.tasks ?? []).find((item) => item.id === taskId);
    attachFeedbackToTask(ctx, task, feedback.id);
  }
  for (const retroId of retroIds) {
    const retro = (ctx.retros ?? []).find((item) => item.id === retroId);
    attachFeedbackToRetro(ctx, retro, feedback.id);
  }
  return feedback;
}

export function feedbackStats(ctx) {
  const all = ctx.feedbacks ?? [];
  const open = all.filter(isOpenFeedback);
  return {
    total: all.length,
    open: open.length,
    high: open.filter((item) => item.severity === 'high').length,
    med: open.filter((item) => item.severity === 'med').length,
    low: open.filter((item) => item.severity === 'low').length,
  };
}

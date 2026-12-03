import { join } from 'node:path';

import { dateStamp } from './clock.mjs';
import { usageError, validationError } from './errors.mjs';
import { linkFeedbackRelatedTask, validateFeedbackIds } from './feedback.mjs';
import { ensureDir, listDirFiles, uniqueStrings, writeJson } from './util.mjs';

function tasksDir(root) {
  return join(root, 'project', 'tasks');
}

export function findTask(ctx, id) {
  const task = (ctx.tasks ?? []).find((item) => item.id === id);
  if (!task) {
    throw validationError(`任务不存在：${id}（用 node bin/forge.mjs task list 查看现有任务）`);
  }
  return task;
}

export function nextTaskId(root, now) {
  const stamp = dateStamp(now);
  let max = 0;
  for (const file of listDirFiles(tasksDir(root), (name) => /^T-\d{8}-\d{2}\.json$/.test(name))) {
    const match = /^T-(\d{8})-(\d{2})\.json$/.exec(file.split(/[\\/]/).pop());
    if (!match || match[1] !== stamp) continue;
    max = Math.max(max, Number.parseInt(match[2], 10));
  }
  return `T-${stamp}-${String(max + 1).padStart(2, '0')}`;
}

export function assertDependencies(ctx, depends) {
  const ids = uniqueStrings(depends ?? []);
  const missing = ids.filter((id) => !(ctx.tasks ?? []).some((task) => task.id === id));
  if (missing.length > 0) {
    throw validationError(`依赖任务不存在：${missing.join('、')}（先创建依赖任务，或去掉 --depends）`);
  }
  return ids;
}

export function createTask(ctx, options) {
  const title = String(options.title ?? '').trim();
  if (!title) throw usageError('task new 需要 --title <标题>（运行 forge task --help 查看用法）');
  const id = nextTaskId(ctx.root, ctx.now);
  const now = ctx.now;
  const relatedFeedback = validateFeedbackIds(ctx, options.feedback);
  const task = {
    schemaVersion: 1,
    id,
    title,
    role: String(options.role ?? 'dev').trim() || 'dev',
    goal: String(options.goal ?? title).trim() || title,
    status: 'open',
    owner: null,
    scope: uniqueStrings(options.scope ?? []),
    acceptance: uniqueStrings(options.acceptance ?? []),
    depends: assertDependencies(ctx, options.depends),
    relatedFeedback,
    branch: options.branch ?? null,
    worktree: options.worktree ?? null,
    createdAt: now,
    updatedAt: now,
    result: null,
  };
  ensureDir(tasksDir(ctx.root));
  writeJson(join(tasksDir(ctx.root), `${id}.json`), task);
  // 双向关联：把任务 id 回填到每条反馈的 relatedTasks。
  for (const feedbackId of relatedFeedback) linkFeedbackRelatedTask(ctx, feedbackId, task.id);
  return task;
}

export function claimTask(ctx, id, owner) {
  const name = String(owner ?? '').trim();
  if (!name) throw usageError(`task claim ${id} 需要 --owner <name>`);
  const task = findTask(ctx, id);
  if (task.status === 'done') throw validationError(`任务 ${id} 已完成，不能 claim`);
  if (task.status === 'blocked') throw validationError(`任务 ${id} 处于 blocked，先解除依赖再 claim`);
  if (task.status === 'claimed' && task.owner && task.owner !== name) {
    throw validationError(`任务 ${id} 已被 ${task.owner} claim；如要转交先 close 后新建`);
  }
  const updated = { ...task, status: 'claimed', owner: name, updatedAt: ctx.now };
  writeJson(join(tasksDir(ctx.root), `${id}.json`), updated);
  return updated;
}

export function closeTask(ctx, id, result) {
  const task = findTask(ctx, id);
  if (task.status === 'done') throw validationError(`任务 ${id} 已经关闭`);
  const updated = {
    ...task,
    status: 'done',
    result: result === undefined || result === null || String(result).trim() === '' ? null : String(result).trim(),
    updatedAt: ctx.now,
  };
  writeJson(join(tasksDir(ctx.root), `${id}.json`), updated);
  return updated;
}

export function listTasks(ctx, options = {}) {
  const filter = options.status ?? 'open';
  const tasks = [...(ctx.tasks ?? [])].sort((a, b) => a.id.localeCompare(b.id));
  if (filter === 'all') return tasks;
  return tasks.filter((task) => task.status !== 'done');
}

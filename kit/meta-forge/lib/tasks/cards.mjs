// metaf task：任务卡 new/list/claim/close + 上下文包 pack。
import { join } from 'node:path';
import { parseArgs } from '../core/args.mjs';
import { usageError } from '../core/errors.mjs';
import { assertValid, validateTask } from '../core/schema.mjs';
import {
  isoNow, loadTasks, nextSequentialId, sortTasks, statusLabel, taskStats
} from '../memory/data.mjs';
import { buildTaskPack } from './pack.mjs';

export const help = `metaf task · 任务卡 new/list/claim/close/pack

用法：
  metaf task new --title "..." [--role r] [--goal s] [--scope p]...
                 [--acceptance s]... [--depends T-...]... [--branch s]
                 [--worktree p] [--feedback F-...]... [--json]
  metaf task list [--status open|all|claimed|done|blocked] [--json]
  metaf task claim <id> --owner <name> [--json]
  metaf task close <id> [--result "..." ] [--json]
  metaf task pack <id> [--out <path>] [--json]

任务卡：project/tasks/<id>.json（FORMATS §5），id 自动递增 T-YYYYMMDD-NN。
pack：生成 <id>.context.md（≤120 行）并打印 spawn prompt。
写域由 Lead 分配；队员只改 scope 内文件。`;

function failMissing(id) {
  throw usageError('任务不存在：' + id + '（修复：metaf task list 查看现有任务，或 metaf task new --title ... 新建）');
}

function findTask(ctx, id) {
  const tasks = loadTasks(ctx);
  const task = tasks.find((item) => item.id === id);
  if (!task) failMissing(id);
  return { task, tasks };
}

function taskLine(task) {
  const owner = task.owner ? '（' + task.owner + '）' : '';
  return task.id + ' [' + statusLabel(task.status) + '] ' + task.title + owner;
}

function printTask(task) {
  process.stdout.write('任务 ' + task.id + ' [' + statusLabel(task.status) + '] ' + task.title + '\n');
  if (task.role) process.stdout.write('  角色：' + task.role + '\n');
  if (task.scope && task.scope.length) process.stdout.write('  写域：' + task.scope.join(', ') + '\n');
  if (task.acceptance && task.acceptance.length) process.stdout.write('  验收：' + task.acceptance.join('；') + '\n');
  if (task.owner) process.stdout.write('  负责人：' + task.owner + '\n');
  if (task.result) process.stdout.write('  结果：' + task.result + '\n');
}

function outputJson(value) {
  process.stdout.write(JSON.stringify(value) + '\n');
}

async function taskNew(ctx, rest, globals) {
  const { options } = parseArgs(rest, { multiples: ['scope', 'acceptance', 'depends', 'feedback'] });
  if (!options.title) throw usageError('缺少 --title（修复：metaf task new --title "任务标题" --role mf-core）');
  const existing = loadTasks(ctx);
  const id = nextSequentialId('T', existing.map((task) => task.id));
  const stamp = isoNow();
  const task = {
    schemaVersion: 1,
    id,
    title: options.title,
    role: options.role || null,
    status: 'open',
    owner: null,
    scope: options.scope || [],
    acceptance: options.acceptance || [],
    depends: options.depends || [],
    branch: options.branch || null,
    worktree: options.worktree || null,
    createdAt: stamp,
    updatedAt: stamp,
    result: null,
    relatedFeedback: options.feedback || []
  };
  if (options.goal) task.goal = options.goal;
  assertValid('任务卡 ' + id, validateTask(task, 'project/tasks/' + id + '.json'));
  ctx.writeJson(join(ctx.paths.tasks, id + '.json'), task);
  if (globals.json) return outputJson(task), 0;
  process.stdout.write('已创建任务 ' + id + '：' + task.title + '\n');
  if (task.scope.length) process.stdout.write('  写域：' + task.scope.join(', ') + '\n');
  process.stdout.write('下一步：metaf task pack ' + id + ' 生成上下文包，然后发给队友（或用 metaf task claim 认领）。\n');
  return 0;
}

async function taskList(ctx, rest, globals) {
  const { options } = parseArgs(rest, {});
  const status = options.status || 'open';
  const tasks = loadTasks(ctx);
  const counts = taskStats(tasks);
  const filtered = status === 'all' ? tasks : tasks.filter((task) => task.status === status);
  if (status !== 'all' && !['open', 'claimed', 'done', 'blocked'].includes(status)) {
    throw usageError('--status 只能是 open|all|claimed|done|blocked，收到：' + status);
  }
  const sorted = sortTasks(filtered);
  if (globals.json) return outputJson({ schemaVersion: 1, status, count: sorted.length, counts, tasks: sorted }), 0;
  process.stdout.write('任务：' + sorted.length + '（' + status + '）· 全部 open ' + counts.open + ' · claimed ' + counts.claimed + ' · done ' + counts.done + ' · blocked ' + counts.blocked + '\n');
  if (!sorted.length) {
    process.stdout.write('  （无）\n');
  } else {
    for (const task of sorted.slice(0, 30)) process.stdout.write('  ' + taskLine(task) + '\n');
    if (sorted.length > 30) process.stdout.write('  …还有 ' + (sorted.length - 30) + ' 条，用 --json 查看\n');
  }
  return 0;
}

async function taskClaim(ctx, rest, globals) {
  const { options, positional } = parseArgs(rest, {});
  const id = positional[0];
  if (!id) throw usageError('缺少任务 id（修复：metaf task claim T-YYYYMMDD-NN --owner <name>）');
  if (!options.owner || !String(options.owner).trim()) throw usageError('缺少 --owner（修复：metaf task claim ' + id + ' --owner mf-core）');
  const { task } = findTask(ctx, id);
  if (task.status === 'done') throw usageError('任务已完成，不能再 claim：' + id + '（修复：重新 new 一张任务卡，或 reopen 讨论后再用）');
  const updated = { ...task, status: 'claimed', owner: String(options.owner).trim(), updatedAt: isoNow() };
  assertValid('任务卡 ' + id, validateTask(updated, 'project/tasks/' + id + '.json'));
  ctx.writeJson(join(ctx.paths.tasks, id + '.json'), updated);
  if (globals.json) return outputJson(updated), 0;
  process.stdout.write('已认领 ' + id + ' → ' + updated.owner + '（' + statusLabel(updated.status) + '）\n');
  process.stdout.write('下一步：metaf task pack ' + id + ' 取上下文包开工；完成后 metaf task close ' + id + ' --result "..."。\n');
  return 0;
}

async function taskClose(ctx, rest, globals) {
  const { options, positional } = parseArgs(rest, {});
  const id = positional[0];
  if (!id) throw usageError('缺少任务 id（修复：metaf task close T-YYYYMMDD-NN --result "完成说明"）');
  const { task } = findTask(ctx, id);
  if (task.status === 'done') {
    if (globals.json) return outputJson(task), 0;
    process.stdout.write('任务 ' + id + ' 已是完成状态，无需重复关闭。\n');
    return 0;
  }
  const updated = { ...task, status: 'done', result: options.result != null ? String(options.result) : null, updatedAt: isoNow() };
  ctx.writeJson(join(ctx.paths.tasks, id + '.json'), updated);
  if (globals.json) return outputJson(updated), 0;
  process.stdout.write('已完成 ' + id + '：' + task.title + '\n');
  if (updated.result) process.stdout.write('  结果：' + updated.result + '\n');
  process.stdout.write('下一步：metaf retro --notes "..." 记录本轮；metaf handoff 生成交接。\n');
  return 0;
}

async function taskPack(ctx, rest, globals) {
  const { options, positional } = parseArgs(rest, {});
  const id = positional[0];
  if (!id) throw usageError('缺少任务 id（修复：metaf task pack T-YYYYMMDD-NN）');
  const { task } = findTask(ctx, id);
  return buildTaskPack(ctx, task, { out: options.out || null, globals });
}

export async function run(ctx, argv, globals) {
  const sub = argv[0];
  const rest = argv.slice(1);
  if (!sub) throw usageError('缺少子命令（修复：metaf task new|list|claim|close|pack；metaf task --help 查看用法）');
  switch (sub) {
    case 'new': return taskNew(ctx, rest, globals);
    case 'list': return taskList(ctx, rest, globals);
    case 'claim': return taskClaim(ctx, rest, globals);
    case 'close': return taskClose(ctx, rest, globals);
    case 'pack': return taskPack(ctx, rest, globals);
    default:
      throw usageError('未知子命令：task ' + sub + '（修复：metaf task new|list|claim|close|pack）');
  }
}

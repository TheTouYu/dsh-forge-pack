// metaf status：当前阶段/目标/下一步/任务/反馈/健康（只读，≤40 行）。
import { usageError } from '../core/errors.mjs';
import {
  countLines, debtStats, feedbackStats, findLastRetro, isoNow, journalTail,
  loadFeedback, loadTasks, openFeedback, readHealth, shortStamp, sortGoals, sortTasks,
  statusLabel, taskStats
} from './data.mjs';

export const help = `metaf status · 当前阶段/目标/下一步/任务/反馈/健康（只读，≤40 行）

用法：metaf status [--json]

输出顺序：仓库版本 · kind/adapter · 阶段；更新/分支/head/工作区；目标；
下一步；开放任务；反馈；健康；债务；最近 journal。
--json：机器可读（字段见 contracts/CLI.md §3.1）。
退出码：0 成功；2 用法错误。`;

const MAX_LINES = 40;

export function buildStatus(ctx) {
  const config = ctx.config || {};
  const state = ctx.state || {};
  const goals = sortGoals(state.goals); // active 优先 + priority 升序：下面按前 5 条截断不会丢掉当前主线
  const nextActions = Array.isArray(state.nextActions) ? state.nextActions : [];
  const tasks = loadTasks(ctx);
  const feedback = loadFeedback(ctx);
  const health = readHealth(ctx);
  const debt = debtStats(ctx.debt);
  const taskCounts = taskStats(tasks);
  const fbStats = feedbackStats(feedback);
  const openTasks = sortTasks(tasks).filter((task) => task.status !== 'done');
  const openFb = openFeedback(feedback);
  const journal = journalTail(ctx, 1);

  return {
    schemaVersion: 1,
    project: config.name || '未命名项目',
    kind: config.kind || 'generic',
    adapter: ctx.adapter ? ctx.adapter.name : 'generic',
    kitVersion: ctx.kit ? ctx.kit.version : '0.0.0',
    phase: state.phase || '（未设置阶段）',
    updatedAt: state.updatedAt || null,
    git: {
      branch: ctx.git.branch || null,
      head: ctx.git.head || null,
      dirty: ctx.git.dirty
    },
    goals: goals.map((goal) => ({ id: goal.id, title: goal.title, status: goal.status, priority: goal.priority ?? null })),
    nextActions: nextActions.map(String),
    tasks: {
      open: taskCounts.open,
      claimed: taskCounts.claimed,
      blocked: taskCounts.blocked,
      done: taskCounts.done,
      items: openTasks.slice(0, 5).map((task) => ({
        id: task.id, title: task.title, status: task.status, role: task.role || null, owner: task.owner || null
      }))
    },
    feedback: {
      open: fbStats.open, triaged: fbStats.triaged, planned: fbStats.planned,
      high: fbStats.high, med: fbStats.med,
      items: openFb.slice(0, 5).map((item) => ({ id: item.id, summary: item.summary, severity: item.severity, status: item.status }))
    },
    health: { ok: health ? Boolean(health.ok) : null, checks: health && health.checks ? health.checks : {} },
    debt: { p0: debt.P0, p1: debt.P1, p2: debt.P2, p3: debt.P3 },
    journalTail: journal.map((entry) => ({ date: entry.date, title: entry.title }))
  };
}

function dirtyLabel(dirty) {
  if (dirty === null || dirty === undefined) return '未知';
  return dirty ? '有未提交改动' : '干净';
}

function healthLine(health) {
  if (!health) return '健康：无数据（运行 node bin/metaf.mjs check 生成）';
  const checks = health.checks && typeof health.checks === 'object' ? Object.entries(health.checks) : [];
  const parts = checks.slice(0, 6).map(([name, value]) => {
    const ok = value && typeof value === 'object' ? value.ok !== false : Boolean(value);
    const detail = value && typeof value === 'object' && value.detail ? ' ' + value.detail : '';
    return name + ' ' + (ok ? '✓' : '✗') + detail;
  });
  return '健康：' + (health.ok ? 'ok' : '异常') + (parts.length ? ' · ' + parts.join(' · ') : ' · 无检查项');
}

function renderHuman(data) {
  const lines = [];
  lines.push(data.project + ' ' + data.kitVersion + ' · kind=' + data.kind + ' · adapter=' + data.adapter);
  lines.push('阶段：' + data.phase);
  lines.push(
    '更新：' + (data.updatedAt ? shortStamp(data.updatedAt) : '未知') +
    ' · 分支 ' + (data.git.branch || '（无 git）') +
    ' · HEAD ' + (data.git.head || 'none') +
    ' · 工作区 ' + dirtyLabel(data.git.dirty)
  );
  const activeGoals = data.goals.filter((goal) => goal.status === 'active');
  lines.push('');
  lines.push('目标：active ' + activeGoals.length + ' / done ' + data.goals.filter((g) => g.status === 'done').length + ' / paused ' + data.goals.filter((g) => g.status === 'paused').length);
  for (const goal of data.goals.slice(0, 5)) {
    lines.push('  - ' + goal.id + ' [' + statusLabel(goal.status) + '] ' + goal.title);
  }
  lines.push('');
  lines.push('下一步：');
  if (!data.nextActions.length) lines.push('  （无，写入 project/state.json 的 nextActions）');
  for (let i = 0; i < Math.min(data.nextActions.length, 6); i += 1) {
    lines.push('  ' + (i + 1) + '. ' + data.nextActions[i].replace(/^\d+[.、]\s*/, ''));
  }
  lines.push('');
  lines.push('开放任务：' + (data.tasks.open + data.tasks.claimed + data.tasks.blocked) + '（open ' + data.tasks.open + ' · claimed ' + data.tasks.claimed + (data.tasks.blocked ? ' · blocked ' + data.tasks.blocked : '') + '）');
  if (!data.tasks.items.length) lines.push('  （无开放任务）');
  for (const task of data.tasks.items) {
    lines.push('  ' + task.id + ' [' + statusLabel(task.status) + '] ' + task.title + (task.owner ? '（' + task.owner + '）' : ''));
  }
  lines.push('');
  if (!data.feedback.open) {
    lines.push('反馈：无');
  } else {
    lines.push('反馈开放：' + data.feedback.open + '（high ' + data.feedback.high + ' · med ' + data.feedback.med + '）');
    for (const item of data.feedback.items.slice(0, 3)) {
      lines.push('  ' + item.id + ' [' + statusLabel(item.status) + '] ' + item.summary);
    }
  }
  lines.push(healthLine(data.health.ok === null ? null : data.health));
  lines.push('债务：P0 ' + data.debt.p0 + ' · P1 ' + data.debt.p1 + ' · P2 ' + data.debt.p2 + ' · P3 ' + data.debt.p3);
  const lastJournal = data.journalTail[data.journalTail.length - 1];
  lines.push('最近日志：' + (lastJournal ? lastJournal.date + ' · ' + lastJournal.title : '无（运行 metaf retro）'));
  return lines.slice(0, MAX_LINES);
}

export async function run(ctx, argv, globals) {
  if (argv.length) {
    const flags = argv.filter((item) => item.startsWith('-'));
    if (flags.length) throw usageError('status 不接受参数：' + flags.join(' '));
  }
  const data = buildStatus(ctx);
  if (globals.json) {
    process.stdout.write(JSON.stringify(data) + '\n');
    return 0;
  }
  const lines = renderHuman(data);
  if (countLines(lines.join('\n')) > MAX_LINES) {
    // 双保险：契约要求 ≤40 行。
    process.stdout.write(lines.slice(0, MAX_LINES).join('\n') + '\n');
    return 0;
  }
  process.stdout.write(lines.join('\n') + '\n');
  if (ctx.git.dirty) {
    process.stderr.write('提示：工作区有未提交改动；交接前请提交（metaf status 该行为只读）。\n');
  }
  return 0;
}

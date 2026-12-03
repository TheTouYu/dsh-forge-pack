import { versionOf } from './versions.mjs';

const SEVERITY_ORDER = { P0: 0, P1: 1, P2: 2, P3: 3 };

function sortedGoals(goals) {
  return [...(goals ?? [])].sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99) || a.id.localeCompare(b.id));
}

function actionText(action) {
  return String(action ?? '').replace(/^\d+[.)、]\s*/, '').trim();
}

function sortedTasks(tasks) {
  const order = { claimed: 0, open: 1, blocked: 2, done: 3 };
  return [...(tasks ?? [])].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || a.id.localeCompare(b.id));
}

export function buildStatus(ctx) {
  const { config, state, git, debt, health, tasks, journals, retros, packageJson } = ctx;
  const goals = sortedGoals(state.goals);
  const nextActions = state.nextActions ?? [];
  const sorted = sortedTasks(tasks);
  const open = sorted.filter((task) => task.status !== 'done');
  const claimed = open.filter((task) => task.status === 'claimed');
  const done = sorted.filter((task) => task.status === 'done');
  const debtItems = debt?.items ?? [];
  const severityCounts = { P0: 0, P1: 0, P2: 0, P3: 0 };
  for (const item of debtItems) {
    if (item.status === 'closed') continue;
    severityCounts[item.severity] = (severityCounts[item.severity] ?? 0) + 1;
  }
  const latestJournal = journals[journals.length - 1] ?? null;
  const latestRetro = retros[retros.length - 1] ?? null;
  const healthChecks = health ? Object.keys(health.checks ?? {}).sort() : [];
  const healthSummary = health
    ? `${health.ok ? 'ok' : '失败'} · ${healthChecks.map((key) => `${key} ${health.checks[key].ok ? 'ok' : 'x'}${health.checks[key].detail ? ` ${health.checks[key].detail}` : ''}`).join('；') || '无检查项'}`
    : '缺失（验证后写入 project/metrics/health.json）';

  const lines = [];
  lines.push(`${config.name} v${versionOf(packageJson)} · ${config.kind} · ${state.phase}`);
  lines.push(`更新：${state.updatedAt ?? '未知'} · branch ${git.branch ?? '（非 git）'} · head ${git.head ?? '（无）'} · 工作区${git.dirty ? '脏' : '干净'}`);

  lines.push('', '目标：');
  if (goals.length === 0) lines.push('- 暂无目标');
  else goals.slice(0, 4).forEach((goal) => lines.push(`- [${goal.status}] ${goal.id} ${goal.title}（P${goal.priority ?? '-'}）`));

  lines.push('', '下一步：');
  if (nextActions.length === 0) lines.push('1. 更新 project/state.json 的 nextActions');
  else nextActions.slice(0, 6).forEach((action, index) => lines.push(`${index + 1}. ${actionText(action)}`));

  lines.push('', `开放任务：${open.length} 个（claimed ${claimed.length} · 已完成 ${done.length}）`);
  open.slice(0, 5).forEach((task) => {
    lines.push(`- ${task.id} [${task.status}] ${task.title}${task.owner ? `（${task.owner}）` : ''}`);
  });
  if (open.length > 5) lines.push(`- 其余 ${open.length - 5} 个见 node bin/forge.mjs task list`);
  if (open.length === 0) lines.push('- 无开放任务');

  const feedbacks = ctx.feedbacks ?? [];
  const openFeedback = feedbacks.filter((item) => ['open', 'triaged', 'planned'].includes(item.status));
  const feedbackHigh = openFeedback.filter((item) => item.severity === 'high').length;
  const feedbackMed = openFeedback.filter((item) => item.severity === 'med').length;
  lines.push(openFeedback.length === 0
    ? '反馈：无'
    : `反馈：${openFeedback.length} 开放（high ${feedbackHigh} · med ${feedbackMed}）`);

  lines.push('', `健康：${healthSummary}`);
  lines.push(`债务：P0 ${severityCounts.P0} · P1 ${severityCounts.P1} · P2 ${severityCounts.P2} · P3 ${severityCounts.P3}`);
  if (latestJournal) lines.push(`最近迭代：${latestJournal.date} · ${latestJournal.title.replace(`${latestJournal.date} · `, '')}`);
  else if (latestRetro) lines.push(`最近复盘：${latestRetro.id} · ${latestRetro.summary}`);
  else lines.push('最近迭代：暂无 journal（运行 node bin/forge.mjs retro 记录）');

  return {
    lines,
    data: {
      project: config.name,
      kind: config.kind,
      version: versionOf(packageJson),
      phase: state.phase,
      updatedAt: state.updatedAt ?? null,
      git: { branch: git.branch, head: git.head, dirty: git.dirty },
      goals,
      nextActions,
      tasks: {
        total: sorted.length,
        open: open.filter((task) => task.status === 'open').length,
        claimed: claimed.length,
        blocked: sorted.filter((task) => task.status === 'blocked').length,
        done: done.length,
        items: sorted.map((task) => ({ id: task.id, title: task.title, status: task.status, owner: task.owner, role: task.role })),
      },
      health: health
        ? { ok: health.ok, gitHead: health.gitHead, generatedAt: health.generatedAt, checks: health.checks }
        : null,
      debt: { counts: severityCounts, items: debtItems.filter((item) => item.status !== 'closed') },
      feedback: {
        total: feedbacks.length,
        open: openFeedback.length,
        high: feedbackHigh,
        med: feedbackMed,
        items: feedbacks.map((item) => ({ id: item.id, summary: item.summary, status: item.status, severity: item.severity, tags: item.tags })),
      },
      journal: latestJournal ? { path: latestJournal.path, date: latestJournal.date, title: latestJournal.title } : null,
      retro: latestRetro ? { id: latestRetro.id, summary: latestRetro.summary } : null,
      warnings: ctx.warnings,
    },
  };
}

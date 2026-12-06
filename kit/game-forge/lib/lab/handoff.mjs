import { join } from 'node:path';

import { validationError } from './errors.mjs';
import { estimateTokens } from './token.mjs';
import { readText, writeJson, writeText } from './util.mjs';

export const HANDOFF_TITLE_PREFIX = '# HANDOFF · ';
export const REQUIRED_HEADINGS = [
  '## 0. 新会话开场白',
  '## 1. 状态一句话',
  '## 2. 目标与下一步',
  '## 3. 最近迭代',
  '## 4. 风险与技术债',
  '## 5. 关键决策',
  '## 6. 验证与健康',
  '## 7. 仓库地图',
  '## 8. 协作约束摘要',
  '## 9. 交接元数据',
];
export const PLACEHOLDER_RE = /\bTBD\b|\bTODO\b|\bFIXME\b|待填|待补充|待定|占位符/;

const GOAL_LABELS = { active: '进行中', done: '已完成', paused: '暂停' };
const SEVERITY_ORDER = { P0: 0, P1: 1, P2: 2, P3: 3 };
const FEEDBACK_OPEN_STATUSES = ['open', 'triaged', 'planned'];
const FEEDBACK_SEVERITY_ORDER = { high: 0, med: 1, low: 2 };

export function extractConstraints(agentsText) {
  if (typeof agentsText !== 'string' || agentsText.length === 0) return [];
  const lines = agentsText.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line.includes('forge:constraints:start'));
  const end = lines.findIndex((line) => line.includes('forge:constraints:end'));
  if (start === -1 || end === -1 || end <= start) return [];
  return lines
    .slice(start + 1, end)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).trim())
    .filter(Boolean);
}

function versionOf(packageJson) {
  return packageJson && typeof packageJson.version === 'string' ? packageJson.version : '0.0.0';
}

function nodeMajor() {
  return String(process.versions.node.split('.')[0]);
}

function goalLabel(status) {
  return GOAL_LABELS[status] ?? status;
}

function sortedGoals(goals) {
  return [...(goals ?? [])].sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99) || a.id.localeCompare(b.id));
}

function sortedDebts(debt) {
  const items = debt?.items ?? [];
  return items
    .filter((item) => item.severity === 'P0' || item.severity === 'P1')
    .filter((item) => item.status !== 'closed')
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) || a.id.localeCompare(b.id));
}

function healthLine(health, currentHead) {
  if (!health) return '- 健康数据缺失：验证后写入 project/metrics/health.json（gitHead 记录当前 HEAD）。';
  const checks = Object.keys(health.checks ?? {}).sort();
  const parts = checks.map((key) => {
    const item = health.checks[key];
    return `${key} ${item.ok ? 'ok' : '失败'}${item.detail ? ` · ${item.detail}` : ''}`;
  });
  const line = parts.length > 0 ? `- 检查：${parts.join('；')}` : '- 检查：健康数据为空。';
  return line;
}

function snapshotLine(health) {
  if (!health?.snapshots) return null;
  const count = health.snapshots.count;
  const product = health.snapshots.contact;
  if (count === undefined && !product) return null;
  return `- 快照：${count ?? 0} 个${product ? ` · ${product}` : ''}`;
}

function headConsistencyLine(health, currentHead) {
  if (!health) return null;
  const stored = health.gitHead || '（未记录）';
  if (!currentHead) return `- 健康数据 gitHead：${stored}（当前仓库无 git HEAD）`;
  if (!health.gitHead) return `- 健康数据 gitHead：未记录；当前 HEAD ${currentHead}`;
  if (health.gitHead === currentHead || health.gitHead.startsWith(currentHead) || currentHead.startsWith(health.gitHead)) {
    return `- 健康数据 gitHead：${health.gitHead}（与当前 HEAD 一致）`;
  }
  return `- 健康数据 gitHead：${health.gitHead}（当前 HEAD ${currentHead}，已过期：重新验证并更新 health.json）`;
}

function buildSections(ctx, options) {
  const { config, state, debt, health, journals, decisions, git, packageJson, toolkit } = ctx;
  const name = config.name;
  const version = versionOf(packageJson ?? ctx.toolkitPackageJson);
  const branch = git.branch ?? '（detached）';
  const head = git.head ?? '（无）';
  const goals = sortedGoals(state.goals);
  const nextActions = state.nextActions ?? [];
  const journalTail = options.journalTail;
  const keyFilesMax = options.keyFilesMax;
  const debtMax = options.debtMax;
  const risksMax = options.risksMax;
  const nextMax = options.nextMax;
  const decisionsMax = options.decisionsMax;
  const goalMax = options.goalMax;
  const constraintsMax = options.constraintsMax ?? 8;
  const feedbackMax = options.feedbackMax ?? 3;
  const evidenceMax = options.evidenceMax ?? 4;
  const constraints = extractConstraints(ctx.agentsText);
  const tailJournals = journalTail > 0 ? journals.slice(-journalTail) : [];
  const openP0P1 = sortedDebts(debt);
  const risks = (state.knownRisks ?? []).filter(Boolean);
  const openFeedback = [...(ctx.feedbacks ?? [])]
    .filter((item) => FEEDBACK_OPEN_STATUSES.includes(item.status) && (item.severity === 'high' || item.severity === 'med'))
    .sort((a, b) => (FEEDBACK_SEVERITY_ORDER[a.severity] ?? 9) - (FEEDBACK_SEVERITY_ORDER[b.severity] ?? 9) || a.id.localeCompare(b.id));
  const evidence = Array.isArray(state.evidence)
    ? state.evidence.filter((item) => item && typeof item.path === 'string' && item.path.trim())
    : [];

  const lines = [];
  lines.push(`${HANDOFF_TITLE_PREFIX}${name} · ${state.phase}`, '');
  lines.push(...sectionOpening(state));
  lines.push(...sectionStatus(config, state, version, git, openP0P1, health));

  lines.push('## 2. 目标与下一步', '');
  if (goals.length === 0) {
    lines.push('- 暂无目标：把本轮目标写入 project/state.json 的 goals。');
  } else {
    goals.slice(0, goalMax).forEach((goal, index) => {
      lines.push(`${index + 1}. 【${goalLabel(goal.status)}】${goal.id} ${goal.title}（P${goal.priority ?? '-'}）`);
    });
  }
  lines.push('', '### 下一步', '');
  if (nextActions.length === 0) {
    lines.push('- 暂无下一步：更新 project/state.json 的 nextActions。');
  } else {
    nextActions.slice(0, nextMax).forEach((action, index) => lines.push(`${index + 1}. ${String(action).replace(/^\d+[.)、]\s*/, '').trim()}`));
  }
  lines.push('');

  lines.push('## 3. 最近迭代', '');
  if (tailJournals.length === 0) {
    lines.push('- 暂无 journal：每轮迭代后用 node bin/forge.mjs retro 追加。');
  } else {
    for (const journal of tailJournals) {
      const title = journal.title.replace(new RegExp(`^${journal.date}\\s*·\\s*`), '');
      lines.push(`### ${journal.date} · ${title}`);
      const bullets = journal.bullets.length > 0 ? journal.bullets : ['- （journal 为空）'];
      bullets.slice(0, 7).forEach((bullet) => lines.push(bullet));
      lines.push('');
    }
  }
  if (lines[lines.length - 1] === '' && lines[lines.length - 2] === '## 3. 最近迭代') lines.push('');

  lines.push('## 4. 风险与技术债', '');
  const debtLines = [];
  for (const item of openP0P1.slice(0, debtMax)) {
    const owner = item.owner ? `，${item.owner}` : '';
    const planned = item.planned ? `，计划 ${item.planned}` : '';
    debtLines.push(`- ${item.severity} ${item.id}：${item.title}（${item.area ?? '未标注'}${owner}${planned}）`);
  }
  for (const risk of risks.slice(0, risksMax)) debtLines.push(`- 风险：${risk}`);
  if (debtLines.length === 0) debtLines.push('- 暂无 P0/P1 开放债务与已知风险。');
  if (feedbackMax > 0 && openFeedback.length > 0) {
    debtLines.push('- 开放反馈（high/med）：');
    for (const item of openFeedback.slice(0, feedbackMax)) {
      debtLines.push(`  - ${item.id}（${item.severity}）${item.summary}`);
    }
  }
  lines.push(...debtLines, '');

  lines.push('## 5. 关键决策', '');
  if (decisions.length === 0) {
    lines.push('- 暂无 ADR；新决策按 ADR-0001 格式写入 project/decisions/。');
  } else {
    decisions.slice(0, decisionsMax).forEach((adr) => lines.push(`- ${adr.id} ${adr.title}`));
  }
  lines.push('');

  lines.push('## 6. 验证与健康', '');
  lines.push(healthLine(health, git.head));
  const snapshots = snapshotLine(health);
  if (snapshots) lines.push(snapshots);
  const consistency = headConsistencyLine(health, git.head);
  if (consistency) lines.push(consistency);
  if (evidenceMax > 0) {
    for (const item of evidence.slice(0, evidenceMax)) {
      lines.push(`- 证据：${item.path}${item.note ? ` — ${item.note}` : ''}（只读）`);
    }
  }
  lines.push('');

  lines.push('## 7. 仓库地图', '');
  const keyFiles = (config.keyFiles ?? []).slice(0, keyFilesMax);
  if (keyFiles.length === 0) {
    lines.push('- 暂无 keyFiles：写入 project/config.json 的 keyFiles。');
  } else {
    keyFiles.forEach((file) => lines.push(`- ${file.path} — ${file.role}`));
  }
  lines.push('');

  lines.push('## 8. 协作约束摘要', '');
  if (constraints.length === 0) {
    lines.push('- 未在 AGENTS.md 找到 forge:constraints 标记块：新仓库请从 templates/game 复制。');
  } else {
    constraints.slice(0, constraintsMax).forEach((item) => lines.push(`- ${item}`));
  }
  lines.push('');

  const toolkitText = toolkit
    ? `${toolkit.config.name} ${versionOf(toolkit.packageJson)}`
    : (typeof config.toolkit === 'string' ? config.toolkit : null);
  lines.push('## 9. 交接元数据', '');
  lines.push(`- git：branch ${branch} · head ${head} · dirty ${git.dirty}`);
  lines.push(`- versions：${name} ${version} · node ${nodeMajor()}`);
  if (toolkitText) lines.push(`- toolkit：${toolkitText}`);
  lines.push(`- generatedAt：${ctx.now}`);
  lines.push('- stats：lines @LINES@ · tokenEstimate @TOKENS@');
  lines.push('');
  return { lines, constraints, openP0P1, tailJournals };
}

function sectionOpening(state) {
  const lines = ['## 0. 新会话开场白', ''];
  // D2：state.nextSessionPrompt 存在时整段替换默认开场白（仍 ≤12 行）。
  const prompt = typeof state?.nextSessionPrompt === 'string' ? state.nextSessionPrompt.replace(/\r\n/g, '\n').trim() : '';
  if (prompt) {
    prompt.split('\n').slice(0, 3).forEach((line) => lines.push(line));
  } else {
    lines.push('读 HANDOFF.md 和 AGENTS.md，运行 npm run forge:status；从 §2「目标与下一步」继续。');
    lines.push('团队模式、模块化、快速迭代、技能套件迭代、上下文纪律约束见 AGENTS.md；本文件由 node bin/forge.mjs handoff 生成，不要手改。');
  }
  lines.push('');
  return lines;
}

function sectionStatus(config, state, version, git, openP0P1, health) {
  const activeGoals = (state.goals ?? []).filter((goal) => goal.status === 'active').length;
  const branch = git.branch ?? '（detached）';
  const head = git.head ?? '（无）';
  const healthText = health ? (health.ok ? 'ok' : '失败') : '缺失';
  return [
    '## 1. 状态一句话',
    '',
    `${config.name} v${version}（${config.kind}）· ${state.phase}`,
    `- 目标：active ${activeGoals} 个 · 开放 P0/P1 债务 ${openP0P1.length} 个 · 健康数据 ${healthText}`,
    `- 交接：branch ${branch} · head ${head} · 工作区 ${git.dirty ? '有未提交改动' : '干净'}`,
    '',
  ];
}

function render(ctx, options) {
  const { lines, constraints, openP0P1, tailJournals } = buildSections(ctx, options);
  // 填充 stats 占位：行数固定后计算 token，再回填（最多迭代到稳定）。
  let tokenEstimate = 0;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const provisional = lines.map((line) => line
      .replace('@LINES@', String(lines.length))
      .replace('@TOKENS@', String(tokenEstimate)));
    const next = estimateTokens(provisional.join('\n'));
    if (next === tokenEstimate) break;
    tokenEstimate = next;
  }
  const finalLines = lines.map((line) => line
    .replace('@LINES@', String(lines.length))
    .replace('@TOKENS@', String(tokenEstimate)));
  return { lines: finalLines, constraints, openP0P1, tailJournals, tokenEstimate };
}

const TRIM_STEPS = [
  {},
  { journalTail: 1 },
  { journalTail: 1, debtMax: 3, keyFilesMax: 8, risksMax: 2 },
  { journalTail: 0, debtMax: 2, keyFilesMax: 6, risksMax: 1, nextMax: 4, feedbackMax: 2, evidenceMax: 2 },
  { journalTail: 0, debtMax: 1, keyFilesMax: 4, risksMax: 0, nextMax: 3, decisionsMax: 1, goalMax: 3, feedbackMax: 1, evidenceMax: 1 },
  { journalTail: 0, debtMax: 1, keyFilesMax: 4, risksMax: 0, nextMax: 3, decisionsMax: 1, goalMax: 2, constraintsMax: 4, feedbackMax: 1, evidenceMax: 1 },
  { journalTail: 0, debtMax: 1, keyFilesMax: 3, risksMax: 0, nextMax: 2, decisionsMax: 1, goalMax: 2, constraintsMax: 2, feedbackMax: 0, evidenceMax: 0 },
];

function renderWithBudget(ctx, maxLines, handoffConfig) {
  const base = {
    journalTail: handoffConfig.journalTail,
    debtMax: 6,
    keyFilesMax: 12,
    risksMax: 3,
    nextMax: handoffConfig.nextActions,
    decisionsMax: 6,
    goalMax: 10,
    constraintsMax: 8,
    feedbackMax: 3,
    evidenceMax: 4,
  };
  let rendered = null;
  for (const step of TRIM_STEPS) {
    const options = { ...base, ...step };
    rendered = render(ctx, options);
    if (rendered.lines.length <= maxLines) return rendered;
  }
  throw validationError(`HANDOFF 生成后仍有 ${rendered.lines.length} 行，超过 maxLines=${maxLines}；请精简 project/state.json、journal 或 keyFiles。`);
}

function openDebtIds(debt) {
  return (debt?.items ?? []).filter((item) => item.status !== 'closed').map((item) => item.id).sort();
}

function buildHandoffJson(ctx, rendered, markdown) {
  const { config, state, debt, health, git, packageJson, toolkit, tasks } = ctx;
  const versions = {
    [config.name]: versionOf(packageJson ?? ctx.toolkitPackageJson),
    node: nodeMajor(),
  };
  if (toolkit) versions.toolkit = `${toolkit.config.name} ${versionOf(toolkit.packageJson)}`;
  return {
    schemaVersion: 1,
    project: config.name,
    kind: config.kind,
    generatedAt: ctx.now,
    git: {
      head: git.head,
      branch: git.branch,
      dirty: git.dirty,
      lastCommits: git.lastCommits.map((commit) => `${commit.hash} ${commit.subject}`),
    },
    phase: state.phase,
    goals: sortedGoals(state.goals),
    nextActions: (state.nextActions ?? []).slice(0, config.handoff.nextActions),
    risks: [
      ...(state.knownRisks ?? []),
      ...rendered.openP0P1.map((item) => `${item.id} ${item.title}`),
    ],
    journal: rendered.tailJournals.map((journal) => journal.path),
    decisions: (ctx.decisions ?? []).map((adr) => adr.id),
    debt: openDebtIds(debt),
    tasks: (tasks ?? []).map((task) => ({ id: task.id, title: task.title, status: task.status, owner: task.owner })),
    health: health
      ? { ok: health.ok, checks: health.checks, snapshots: health.snapshots ?? null, gitHead: health.gitHead, generatedAt: health.generatedAt }
      : null,
    versions,
    keyFiles: config.keyFiles,
    evidence: Array.isArray(state.evidence) ? state.evidence : [],
    nextSessionPrompt: state.nextSessionPrompt ?? null,
    constraints: rendered.constraints.map((item) => item.split('：')[0].slice(0, 40)),
    stats: { lines: rendered.lines.length, tokenEstimate: rendered.tokenEstimate },
  };
}

export function buildHandoff(ctx, options = {}) {
  const handoffConfig = ctx.config.handoff;
  const maxLines = options.maxLines ?? handoffConfig.maxLines;
  const rendered = renderWithBudget(ctx, maxLines, handoffConfig);
  const markdown = `${rendered.lines.join('\n')}\n`;
  const json = buildHandoffJson(ctx, rendered, markdown);
  return {
    markdown,
    json,
    lines: rendered.lines.length,
    tokenEstimate: rendered.tokenEstimate,
  };
}

export function writeHandoff(ctx) {
  const result = buildHandoff(ctx);
  writeText(join(ctx.root, 'HANDOFF.md'), result.markdown);
  writeJson(join(ctx.root, 'HANDOFF.json'), result.json);
  return { ...result, markdownPath: 'HANDOFF.md', jsonPath: 'HANDOFF.json' };
}

export function extractSection(markdown, heading) {
  if (typeof markdown !== 'string') return null;
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) return null;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^## /.test(lines[index])) {
      end = index;
      break;
    }
  }
  while (end > start && lines[end - 1] === '') end -= 1;
  return lines.slice(start, end);
}

export function handoffPrompt(ctx) {
  const markdown = readText(join(ctx.root, 'HANDOFF.md'), null);
  if (markdown === null) {
    throw validationError('HANDOFF.md 不存在：先运行 node bin/forge.mjs handoff 生成。');
  }
  const block = extractSection(markdown, '## 0. 新会话开场白');
  if (!block) throw validationError('HANDOFF.md 缺少「## 0. 新会话开场白」：运行 node bin/forge.mjs handoff 重建。');
  return block.slice(0, 12).join('\n');
}

function headingList(markdown) {
  return markdown
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('## '));
}

export function checkHandoff(ctx) {
  const errors = [];
  const warnings = [];
  const maxLines = ctx.config.handoff.maxLines;
  const markdown = readText(join(ctx.root, 'HANDOFF.md'), null);
  const json = ctx.handoffJson;
  if (markdown === null) {
    errors.push({ path: 'HANDOFF.md', message: '不存在；运行 node bin/forge.mjs handoff 生成' });
  } else {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    if (lines.length > maxLines) {
      errors.push({ path: 'HANDOFF.md', message: `${lines.length} 行，超过 maxLines=${maxLines}；运行 node bin/forge.mjs handoff 重建` });
    }
    const placeholders = lines.filter((line) => PLACEHOLDER_RE.test(line));
    if (placeholders.length > 0) {
      errors.push({ path: 'HANDOFF.md', message: `含占位符（TBD/TODO/待填等）${placeholders.length} 处；删除后重新生成` });
    }
    const headings = headingList(markdown);
    const missing = REQUIRED_HEADINGS.filter((heading) => !headings.includes(heading));
    if (missing.length > 0) {
      errors.push({ path: 'HANDOFF.md', message: `缺少标题：${missing.join('、')}；运行 node bin/forge.mjs handoff 重建` });
    }
    const positions = REQUIRED_HEADINGS.map((heading) => headings.indexOf(heading));
    const presentPositions = positions.filter((index) => index !== -1);
    const ordered = presentPositions.every((value, index) => index === 0 || value > presentPositions[index - 1]);
    if (missing.length === 0 && !ordered) {
      errors.push({ path: 'HANDOFF.md', message: '标题顺序不符合 §4 规格（0-9）；运行 node bin/forge.mjs handoff 重建' });
    }
    if (!lines[0]?.startsWith(HANDOFF_TITLE_PREFIX)) {
      errors.push({ path: 'HANDOFF.md', message: `首行必须为「# HANDOFF · <name> · <phase>」` });
    } else if (!lines[0].startsWith(`${HANDOFF_TITLE_PREFIX}${ctx.config.name} · `)) {
      errors.push({ path: 'HANDOFF.md', message: `首行项目名应为 ${ctx.config.name}` });
    }
  }
  if (json === null || json === undefined) {
    errors.push({ path: 'HANDOFF.json', message: '不存在；运行 node bin/forge.mjs handoff 生成' });
  } else {
    const requiredKeys = [
      'schemaVersion', 'project', 'kind', 'generatedAt', 'git', 'phase', 'goals',
      'nextActions', 'risks', 'journal', 'decisions', 'debt', 'tasks', 'health',
      'versions', 'keyFiles', 'constraints', 'stats',
    ];
    const missingKeys = requiredKeys.filter((key) => !(key in json));
    if (missingKeys.length > 0) {
      errors.push({ path: 'HANDOFF.json', message: `缺少字段：${missingKeys.join('、')}；运行 node bin/forge.mjs handoff 重建` });
    }
    if (json.project !== ctx.config.name) {
      errors.push({ path: 'HANDOFF.json', message: `project=${json.project} 与 config.name 不一致` });
    }
    const stored = json.git?.head ?? null;
    const current = ctx.git.head;
    if (!ctx.git.isRepo) {
      warnings.push({ path: 'HANDOFF.json', message: '非 git 仓库，跳过 git head 校验' });
    } else if (!stored) {
      errors.push({ path: 'HANDOFF.json', message: '缺少 git.head；运行 node bin/forge.mjs handoff 重建' });
    } else if (current && stored !== current && !stored.startsWith(current) && !current.startsWith(stored)) {
      warnings.push({
        path: 'HANDOFF.json',
        message: `head 漂移：记录 ${stored}，当前 HEAD ${current}（提交 HANDOFF 自身会产生一次漂移；运行 node bin/forge.mjs handoff 刷新）`,
      });
    }
    if (markdown !== null && Number.isInteger(json.stats?.lines)) {
      const actual = markdown.replace(/\r\n/g, '\n').split('\n').filter((line, index, all) => !(index === all.length - 1 && line === '')).length;
      if (json.stats.lines !== actual) {
        warnings.push({ path: 'HANDOFF.json', message: `stats.lines=${json.stats.lines} 与实际行数 ${actual} 不一致` });
      }
    }
  }
  const lines = markdown === null ? 0 : markdown.replace(/\r\n/g, '\n').split('\n').filter((line, index, all) => !(index === all.length - 1 && line === '')).length;
  return { ok: errors.length === 0, errors, warnings, lines };
}
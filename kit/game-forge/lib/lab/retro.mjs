import { join } from 'node:path';

import { dashDate, dateStamp } from './clock.mjs';
import { findRepoRoot } from './context.mjs';
import { validationError } from './errors.mjs';
import { linkFeedbackRelatedRetro, validateFeedbackIds } from './feedback.mjs';
import {
  countCommits,
  commitsSinceDate,
  getCommits,
  isCommit,
  latestTag,
} from './git.mjs';
import { FRICTION_TAGS } from './schema.mjs';
import { listDirFiles, toPosix, uniqueStrings, writeJson, writeText } from './util.mjs';
import { versionOf } from './versions.mjs';

function retroDir(root) {
  return join(root, 'project', 'retro');
}

export function nextRetroId(root, now) {
  const stamp = dateStamp(now);
  let max = 0;
  for (const file of listDirFiles(retroDir(root), (name) => /^R-\d{8}-\d{2}\.json$/.test(name))) {
    const match = /^R-(\d{8})-(\d{2})\.json$/.exec(file.split(/[\\/]/).pop());
    if (!match || match[1] !== stamp) continue;
    max = Math.max(max, Number.parseInt(match[2], 10));
  }
  return `R-${stamp}-${String(max + 1).padStart(2, '0')}`;
}

export function parseFriction(raw) {
  const text = String(raw ?? '').trim();
  if (!text) throw validationError('--friction 需要 "tag: detail" 格式');
  const separator = text.indexOf(':');
  if (separator === -1) throw validationError(`--friction 需要 "tag: detail" 格式，收到：${text}`);
  const tag = text.slice(0, separator).trim().toLowerCase();
  const detail = text.slice(separator + 1).trim();
  if (!FRICTION_TAGS.includes(tag)) {
    throw validationError(`--friction 的 tag 必须是 ${FRICTION_TAGS.join('|')}，收到：${tag}`);
  }
  if (!detail) throw validationError(`--friction 的 detail 不能为空：${text}`);
  return { tag, detail, severity: 'med' };
}

function collectRangeCommits(ctx) {
  const root = ctx.root;
  const rootRetros = [...(ctx.retros ?? [])].sort((a, b) => a.id.localeCompare(b.id));
  const previous = rootRetros[rootRetros.length - 1];
  if (previous && isCommit(root, previous.gitHead)) {
    const range = `${previous.gitHead}..HEAD`;
    return {
      commits: getCommits(root, { range, limit: 50 }),
      count: countCommits(root, range),
      from: previous.gitHead.slice(0, 7),
    };
  }
  const tag = latestTag(root);
  if (tag && isCommit(root, tag)) {
    const range = `${tag}..HEAD`;
    return { commits: getCommits(root, { range, limit: 50 }), count: countCommits(root, range), from: tag };
  }
  const latestJournal = [...(ctx.journals ?? [])].sort((a, b) => a.name.localeCompare(b.name)).pop();
  if (latestJournal) {
    const commits = commitsSinceDate(root, latestJournal.date);
    return { commits, count: commits.length, from: `journal:${latestJournal.date}` };
  }
  const commits = getCommits(root, { limit: 30 });
  return { commits, count: countCommits(root, 'HEAD') || commits.length, from: 'repo-start' };
}

function retroJournalMarkdown(retro, from, to) {
  const lines = [
    `# ${dashDate(retro.generatedAt)} · retro ${retro.id}`,
    '',
    `- 摘要：${retro.summary}`,
    `- 提交：${retro.commits} 个（${from}..${to}）`,
  ];
  if (retro.completed.length > 0) lines.push(`- 完成：${retro.completed.join('；')}`);
  if (retro.frictions.length > 0) {
    lines.push(`- 摩擦：${retro.frictions.map((item) => `[${item.tag}/${item.severity}] ${item.detail}`).join('；')}`);
  }
  if (retro.decisions.length > 0) lines.push(`- 决策：${retro.decisions.join('、')}`);
  if (retro.next.length > 0) lines.push(`- 下一步：${retro.next.join('；')}`);
  lines.push('');
  return lines.join('\n');
}

export function createRetro(ctx, options = {}) {
  const now = ctx.now;
  const id = nextRetroId(ctx.root, now);
  const range = collectRangeCommits(ctx);
  const notes = String(options.notes ?? '').trim();
  const summary = notes || `迭代 ${dashDate(now)}（${range.count} 个提交）`;
  const frictions = (options.friction ?? []).map((item) => parseFriction(item));
  const normalizeAction = (value) => String(value ?? '').replace(/^\d+[.)、]\s*/, '').trim();
  const next = uniqueStrings((options.next ?? []).map(normalizeAction));
  const completedSubjects = range.commits.map((commit) => commit.subject).slice(0, 10);
  const latestJournal = [...(ctx.journals ?? [])].sort((a, b) => a.name.localeCompare(b.name)).pop();
  const completed = completedSubjects.length > 0
    ? completedSubjects
    : (latestJournal?.bullets.map((line) => line.replace(/^-\s*/, '')).slice(0, 8) ?? []);
  const relatedFeedback = validateFeedbackIds(ctx, options.feedback);
  const health = ctx.health;
  const metrics = {};
  if (health) {
    metrics.healthOk = health.ok;
    for (const key of Object.keys(health.checks ?? {}).sort()) metrics[key] = health.checks[key].detail;
  }
  const retro = {
    schemaVersion: 1,
    id,
    project: ctx.config.name,
    generatedAt: now,
    gitHead: ctx.git.head ?? ctx.git.headFull ?? 'no-git',
    range: { from: range.from, to: 'HEAD' },
    commits: range.count,
    summary,
    completed: completed.length > 0 ? completed : ['未记录提交（先 commit 再 retro）'],
    frictions,
    decisions: (ctx.decisions ?? []).map((adr) => adr.id),
    metrics,
    next,
    ...(relatedFeedback.length > 0 ? { relatedFeedback } : {}),
  };
  const retroPath = join(retroDir(ctx.root), `${id}.json`);
  writeJson(retroPath, retro);
  for (const feedbackId of relatedFeedback) linkFeedbackRelatedRetro(ctx, feedbackId, retro.id);
  const journalName = `${dashDate(now)}-${id}.md`;
  const journalPath = join(ctx.root, 'project', 'journal', journalName);
  writeText(journalPath, retroJournalMarkdown(retro, range.from, 'HEAD'));

  let state = ctx.state;
  let statePath = null;
  if (next.length > 0) {
    const maxNext = ctx.config.handoff?.nextActions ?? 6;
    const nextActions = uniqueStrings([...next, ...(ctx.state.nextActions ?? []).map(normalizeAction)]).slice(0, maxNext);
    state = { ...ctx.state, updatedAt: now, nextActions };
    statePath = join(ctx.root, 'project', 'state.json');
    writeJson(statePath, state);
  } else {
    state = { ...ctx.state, updatedAt: now };
    statePath = join(ctx.root, 'project', 'state.json');
    writeJson(statePath, state);
  }

  let shared = null;
  const warnings = [];
  if (!options.noShare && ctx.config.lab?.shareRetro === true) {
    const toolkitRoot = ctx.toolkit?.root ?? (ctx.config.lab?.toolkitPath ? findRepoRoot(join(ctx.root, ctx.config.lab.toolkitPath)) : null);
    if (toolkitRoot) {
      const recordPath = join(toolkitRoot, ctx.toolkit?.config.lab?.experienceDir ?? 'experience', 'records', ctx.config.name, `${id}.json`);
      writeJson(recordPath, { ...retro, sharedAt: now, toolkit: `${ctx.toolkit?.config.name ?? 'game-forge'} ${versionOf(ctx.toolkit?.packageJson)}` });
      shared = recordPath;
    } else {
      warnings.push('lab.shareRetro=true 但未找到 lab.toolkitPath 指向的 toolkit，未共享 retro 记录');
    }
  }

  return {
    retro,
    retroPath: toPosix(retroPath),
    journalPath: toPosix(journalPath),
    statePath: statePath ? toPosix(statePath) : null,
    state,
    shared: shared ? toPosix(shared) : null,
    warnings,
    counts: { commits: range.count, frictions: frictions.length, next: next.length },
  };
}

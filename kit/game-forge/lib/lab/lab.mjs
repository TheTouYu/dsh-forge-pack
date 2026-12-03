import { join, resolve } from 'node:path';

import { findRepoRoot } from './context.mjs';
import { usageError } from './errors.mjs';
import { assertValid, validateFeedback, validateLabConfig, validateRetro } from './schema.mjs';
import { listDirFiles, readJson, readText, toPosix, writeJson, writeText } from './util.mjs';
import { versionOf } from './versions.mjs';

function experienceDir(ctx) {
  return join(ctx.root, ctx.config.lab?.experienceDir ?? 'experience');
}

function recordsDir(ctx) {
  return join(experienceDir(ctx), 'records');
}

function sortByName(items) {
  return [...items].sort((a, b) => a.name.localeCompare(b.name));
}

function loadLabConfig(ctx) {
  assertValid(ctx.labConfigPath ?? 'lab.config.json', validateLabConfig(ctx.labConfig));
  return ctx.labConfig;
}

// 读单个游戏仓库的反馈（容错：坏 JSON/坏 schema 只 warning，不中断 lab sync/report）。
function loadGameFeedback(gameRoot, gameName, warnings) {
  const dir = join(gameRoot, 'project', 'feedback');
  const feedbacks = [];
  for (const file of listDirFiles(dir, (name) => /^F-\d{8}-\d{2}\.json$/.test(name))) {
    const name = file.split(/[\\/]/).pop();
    const text = readText(file, null);
    if (text === null) continue;
    let feedback = null;
    try {
      feedback = JSON.parse(text);
    } catch {
      warnings.push(`${gameName}/project/feedback/${name} JSON 解析失败，已跳过`);
      continue;
    }
    const errors = validateFeedback(feedback);
    if (errors.length > 0) {
      warnings.push(`${gameName}/project/feedback/${name} 校验失败，已跳过：${errors.map((item) => item.path).join('；')}`);
      continue;
    }
    feedbacks.push(feedback);
  }
  return feedbacks.sort((a, b) => a.id.localeCompare(b.id));
}

function gameMeta(ctx, game, warnings = []) {
  const gameRoot = findRepoRoot(resolve(ctx.root, game.path));
  if (!gameRoot) {
    return { name: game.name, path: game.path, phase: null, toolkitVersion: null, retroCount: 0, latestRetro: null, feedbacks: [], missing: true };
  }
  const gameState = readJson(join(gameRoot, 'project', 'state.json'), null);
  const packageJson = readJson(join(gameRoot, 'package.json'), null);
  const retroFiles = listDirFiles(join(gameRoot, 'project', 'retro'), (name) => name.endsWith('.json'));
  const retros = retroFiles
    .map((file) => readJson(file, null))
    .filter(Boolean)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const toolkitVersion = packageJson?.dependencies?.['game-forge']
    ?? packageJson?.devDependencies?.['game-forge']
    ?? (packageJson?.name === 'game-forge' ? versionOf(packageJson) : null);
  return {
    name: game.name,
    path: game.path,
    root: gameRoot,
    phase: gameState?.phase ?? null,
    toolkitVersion,
    retroCount: retros.length,
    latestRetro: retros[retros.length - 1]?.id ?? null,
    retros,
    feedbacks: loadGameFeedback(gameRoot, game.name, warnings),
  };
}

function aggregateFrictions(records, warnings) {
  const byTag = new Map();
  for (const record of records) {
    for (const friction of record.retro.frictions ?? []) {
      const entry = byTag.get(friction.tag) ?? { tag: friction.tag, count: 0, severities: { low: 0, med: 0, high: 0 }, details: [] };
      entry.count += 1;
      entry.severities[friction.severity] = (entry.severities[friction.severity] ?? 0) + 1;
      entry.details.push({ detail: friction.detail, severity: friction.severity, game: record.game });
      byTag.set(friction.tag, entry);
    }
  }
  const severityWeight = { high: 3, med: 2, low: 1 };
  const tags = [...byTag.values()]
    .map((entry) => ({
      ...entry,
      weight: entry.severities.high * 3 + entry.severities.med * 2 + entry.severities.low,
      topSeverity: entry.severities.high > 0 ? 'high' : entry.severities.med > 0 ? 'med' : 'low',
      examples: [...new Set(entry.details.map((item) => item.detail))].slice(0, 3),
    }))
    .sort((a, b) => b.weight - a.weight || b.count - a.count || a.tag.localeCompare(b.tag));
  return { tags, total: records.reduce((sum, record) => sum + (record.retro.frictions?.length ?? 0), 0) };
}

function loadFeedbackRecords(ctx, games, warnings) {
  const base = recordsDir(ctx);
  const records = [];
  for (const game of games) {
    const dir = join(base, game.name, 'feedback');
    for (const file of listDirFiles(dir, (name) => name.endsWith('.json'))) {
      const feedback = readJson(file, null);
      const errors = validateFeedback(feedback);
      if (errors.length > 0) {
        warnings.push(`${toPosix(join('experience', 'records', game.name, 'feedback', file.split(/[\\/]/).pop()))} 校验失败，已跳过`);
        continue;
      }
      records.push({ game: game.name, feedback, file });
    }
  }
  records.sort((a, b) => b.feedback.id.localeCompare(a.feedback.id) || a.game.localeCompare(b.game));
  return records;
}

function loadRecords(ctx, warnings) {
  const lab = loadLabConfig(ctx);
  const base = recordsDir(ctx);
  const configured = sortByName(lab.games ?? []);
  const games = configured.map((game) => gameMeta(ctx, game, warnings));
  const records = [];
  for (const game of games) {
    const dir = join(base, game.name);
    for (const file of listDirFiles(dir, (name) => name.endsWith('.json'))) {
      const retro = readJson(file, null);
      const errors = validateRetro(retro);
      if (errors.length > 0) {
        warnings.push(`${toPosix(join('experience', 'records', game.name, file.split(/[\\/]/).pop()))} 校验失败，已跳过`);
        continue;
      }
      records.push({ game: game.name, retro, file });
    }
  }
  records.sort((a, b) => b.retro.id.localeCompare(a.retro.id) || a.game.localeCompare(b.game));
  return { lab, games, records, feedbacks: loadFeedbackRecords(ctx, games, warnings) };
}

const FEEDBACK_OPEN = ['open', 'triaged', 'planned'];
const FEEDBACK_WEIGHT = { high: 3, med: 2, low: 1 };

function aggregateFeedback(records) {
  const perGame = new Map();
  const tagMatrix = new Map();
  const openHigh = [];
  for (const { game, feedback } of records) {
    const entry = perGame.get(game) ?? { name: game, total: 0, open: 0, closed: 0, highOpen: 0 };
    entry.total += 1;
    const open = FEEDBACK_OPEN.includes(feedback.status);
    if (open) {
      entry.open += 1;
      if (feedback.severity === 'high') {
        entry.highOpen += 1;
        openHigh.push({ game, feedback });
      }
    } else {
      entry.closed += 1;
    }
    perGame.set(game, entry);
    for (const tag of feedback.tags ?? []) {
      const item = tagMatrix.get(tag) ?? { tag, count: 0, weight: 0, byGame: new Map() };
      item.count += 1;
      item.weight += FEEDBACK_WEIGHT[feedback.severity] ?? 1;
      item.byGame.set(game, (item.byGame.get(game) ?? 0) + 1);
      tagMatrix.set(tag, item);
    }
  }
  const games = [...perGame.values()].sort((a, b) => a.name.localeCompare(b.name));
  const tags = [...tagMatrix.values()]
    .map((item) => ({
      tag: item.tag,
      count: item.count,
      weight: item.weight,
      games: [...item.byGame.keys()].sort(),
      byGame: [...item.byGame.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    }))
    .sort((a, b) => b.weight - a.weight || b.count - a.count || a.tag.localeCompare(b.tag));
  openHigh.sort((a, b) => a.feedback.id.localeCompare(b.feedback.id) || a.game.localeCompare(b.game));
  return {
    total: records.length,
    open: games.reduce((sum, item) => sum + item.open, 0),
    closed: games.reduce((sum, item) => sum + item.closed, 0),
    highOpen: openHigh.length,
    games,
    tags,
    openHigh,
    repeatedTags: tags.filter((item) => item.games.length >= 2),
  };
}

function dateOf(iso) {
  return typeof iso === 'string' ? iso.slice(0, 10) : '未知';
}

function buildReportMarkdown(ctx, loaded) {
  const { games, records } = loaded;
  const feedbackStats = aggregateFeedback(loaded.feedbacks ?? []);
  const { tags, total } = aggregateFrictions(records, ctx.warnings);
  const toolkitVersion = versionOf(ctx.packageJson);
  const lines = [];
  lines.push('# Forge Lab OS · 跨游戏经验报告', '');
  lines.push('> 生成物：由 node bin/forge.mjs lab report 生成；数据来源 experience/records/**。', '');
  lines.push('## 概览', '');
  lines.push(`- 生成时间：${ctx.now}`);
  lines.push(`- toolkit：${ctx.config.name} ${toolkitVersion}`);
  lines.push(`- 参与游戏：${games.length} 个（记录 ${records.length} 条）`);
  lines.push(`- 摩擦记录：${total} 条${tags.length > 0 ? `（${tags.map((tag) => `${tag.tag} ${tag.count}`).join(' / ')}）` : ''}`);
  lines.push(`- 反馈记录：${feedbackStats.total} 条（开放 ${feedbackStats.open} / 已关闭 ${feedbackStats.closed}；high 未闭环 ${feedbackStats.highOpen}）`);
  lines.push('');

  lines.push('## 游戏状态', '');
  if (games.length === 0) {
    lines.push('- 暂无登记游戏：写入 lab.config.json 的 games。');
  } else {
    lines.push('| 游戏 | 阶段 | retro 数 | 最新 retro | toolkit |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const game of sortByName(games)) {
      lines.push(`| ${game.name} | ${game.phase ?? (game.missing ? '未找到仓库' : '未接入')} | ${game.retroCount} | ${game.latestRetro ?? '无'} | ${game.toolkitVersion ?? '未登记'} |`);
    }
  }
  lines.push('');

  lines.push('## 摩擦聚合（按 tag）', '');
  if (tags.length === 0) {
    lines.push('- 暂无 friction 记录：每次迭代用 forge retro --friction "tag: detail" 记录。');
  } else {
    for (const tag of tags) {
      const counts = [`high ${tag.severities.high}`, `med ${tag.severities.med}`, `low ${tag.severities.low}`].join(' · ');
      lines.push(`- ${tag.tag}：${tag.count} 条（${counts}）${tag.examples.length > 0 ? ` — 例：${tag.examples.join('；')}` : ''}`);
    }
  }
  lines.push('');

  lines.push('## 反馈闭环', '');
  if (feedbackStats.total === 0) {
    lines.push('- 暂无反馈记录：用 npm run forge -- feedback add 记录玩家/用户反馈。');
  } else {
    lines.push('### 各项目开放/已关闭', '');
    for (const game of feedbackStats.games) {
      lines.push(`- ${game.name}：开放 ${game.open} / 已关闭 ${game.closed}（high 未闭环 ${game.highOpen}）`);
    }
    lines.push('', '### tag 矩阵', '');
    if (feedbackStats.tags.length === 0) {
      lines.push('- 暂无 tag 数据。');
    } else {
      for (const tag of feedbackStats.tags) {
        lines.push(`- ${tag.tag}：${tag.count} 条（${tag.byGame.map(([game, count]) => `${game} ${count}`).join(' / ')}）`);
      }
    }
    lines.push('', '### 未闭环 high', '');
    if (feedbackStats.openHigh.length === 0) {
      lines.push('- 无未闭环 high 反馈。');
    } else {
      feedbackStats.openHigh.slice(0, 10).forEach(({ game, feedback }) => {
        lines.push(`- ${game} · ${feedback.id}：${feedback.summary}`);
      });
    }
    lines.push('', '### 跨游戏重复 tag → RFC 候选', '');
    if (feedbackStats.repeatedTags.length === 0) {
      lines.push('- 暂无跨游戏重复 tag（只有 1 个游戏或 tag 不重叠）。');
    } else {
      feedbackStats.repeatedTags.forEach((tag) => {
        lines.push(`- ${tag.tag}：出现在 ${tag.games.length} 个游戏（${tag.games.join(' / ')}，共 ${tag.count} 条）→ 建议提 RFC`);
      });
    }
  }
  lines.push('');

  lines.push('## TOP 5 待改进', '');
  const top = tags.slice(0, 5);
  if (top.length === 0) lines.push('- 暂无待改进项。');
  else top.forEach((tag, index) => {
    const example = tag.examples[0] ?? '待补充样例';
    lines.push(`${index + 1}. [${tag.tag}] ${example}（×${tag.count}，最严重 ${tag.topSeverity}）`);
  });
  lines.push('');

  lines.push('## 迭代建议', '');
  if (top.length === 0) {
    lines.push('- 收集更多游戏 retro 后自动生成建议。');
  } else {
    for (const tag of top) {
      const suggestion = {
        context: '把上下文约束/交接模板补进 AGENTS 或 templates',
        api: '评估 API 兼容性并记录 ADR；必要时发 RFC',
        perf: '增加基准场景与性能预算棘轮',
        docs: '更新技能文档与 README 命令表',
        tooling: '把摩擦点变成 check/test 或修复 CLI',
        content: '沉淀内容创作配方到技能',
        team: '调整任务拆分与协作约束',
      }[tag.tag] ?? '评估并记录 RFC';
      lines.push(`- ${tag.tag}：${suggestion}（依据 ${tag.count} 条记录）`);
    }
  }
  lines.push('');

  lines.push('## 最近记录', '');
  const recent = records.slice(0, 10);
  if (recent.length === 0) lines.push('- 暂无 retro 记录。');
  else recent.forEach((record) => {
    lines.push(`- ${dateOf(record.retro.generatedAt)} · ${record.game} · ${record.retro.id} · ${record.retro.summary}`);
  });
  lines.push('');
  return { markdown: `${lines.join('\n')}\n`, tags, total, feedback: feedbackStats };
}

export function generateReport(ctx, options = {}) {
  const loaded = loadRecords(ctx, ctx.warnings);
  const built = buildReportMarkdown(ctx, loaded);
  const target = join(experienceDir(ctx), 'REPORT.md');
  writeText(target, built.markdown);
  return {
    reportPath: toPosix(target),
    markdown: built.markdown,
    games: sortByName(loaded.games).map((game) => ({
      name: game.name,
      phase: game.phase,
      retroCount: game.retroCount,
      latestRetro: game.latestRetro,
      toolkitVersion: game.toolkitVersion,
      missing: game.missing ?? false,
    })),
    records: loaded.records.length,
    frictions: built.total,
    top: built.tags.slice(0, 5).map((tag) => ({ tag: tag.tag, count: tag.count, topSeverity: tag.topSeverity, example: tag.examples[0] ?? null })),
    feedback: {
      total: built.feedback.total,
      open: built.feedback.open,
      closed: built.feedback.closed,
      highOpen: built.feedback.highOpen,
      repeatedTags: built.feedback.repeatedTags.map((tag) => tag.tag),
      games: built.feedback.games.map((game) => ({ name: game.name, open: game.open, closed: game.closed, highOpen: game.highOpen })),
    },
    ...options.extra,
  };
}

export function syncExperience(ctx) {
  if (ctx.config.kind !== 'toolkit') {
    throw usageError(`forge lab sync 仅用于 kind=toolkit 仓库（当前 kind=${ctx.config.kind}）`);
  }
  const lab = loadLabConfig(ctx);
  const base = recordsDir(ctx);
  let added = 0;
  let deduped = 0;
  let feedbackAdded = 0;
  let feedbackDeduped = 0;
  const warnings = [];
  const games = sortByName(lab.games ?? []);
  for (const game of games) {
    const meta = gameMeta(ctx, game, warnings);
    if (meta.missing) {
      warnings.push(`游戏仓库不存在，跳过：${game.name}（${game.path}）`);
      continue;
    }
    const targetDir = join(base, game.name);
    for (const retro of meta.retros) {
      const dest = join(targetDir, `${retro.id}.json`);
      const existing = readJson(dest, null);
      if (existing) {
        deduped += 1;
        continue;
      }
      writeJson(dest, retro);
      added += 1;
    }
    for (const feedback of meta.feedbacks ?? []) {
      const dest = join(base, game.name, 'feedback', `${feedback.id}.json`);
      const existing = readJson(dest, null);
      if (existing) {
        feedbackDeduped += 1;
        continue;
      }
      writeJson(dest, feedback);
      feedbackAdded += 1;
    }
  }
  const report = generateReport(ctx);
  return {
    added,
    deduped,
    feedbackAdded,
    feedbackDeduped,
    games: games.length,
    records: report.records,
    frictions: report.frictions,
    top: report.top,
    feedback: report.feedback,
    reportPath: report.reportPath,
    warnings,
  };
}

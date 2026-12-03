import { resolve } from 'node:path';

import { localIso, normalizeSpace, readJson, truncate } from '../core/util.mjs';

const OPEN_STATUSES = ['open', 'triaged', 'planned'];
const SEV_WEIGHT = { high: 3, med: 2, low: 1 };
const SEVERITY_ORDER = ['high', 'med', 'low'];

function resolveToolkitVersion(root, config, pkg) {
  if (!config || !config.toolkit || !pkg) return null;
  const toolkit = config.toolkit;
  if (pkg.name === toolkit) return toolkit + ' ' + (pkg.version || '未知');
  const dep = (pkg.dependencies && pkg.dependencies[toolkit]) || (pkg.devDependencies && pkg.devDependencies[toolkit]) || null;
  if (!dep) return toolkit + '（未声明版本）';
  if (typeof dep === 'string' && (dep.startsWith('file:') || dep.startsWith('link:'))) {
    const nested = readJson(resolve(root, dep.slice(5), 'package.json'), null);
    if (nested && nested.version) return toolkit + ' ' + nested.version;
    return toolkit + ' ' + dep;
  }
  return toolkit + ' ' + dep;
}

function projectRows(sources, records) {
  const retroCount = new Map();
  const feedbackCount = new Map();
  const latestRetro = new Map();
  for (const { project, retro } of records.retros) {
    retroCount.set(project, (retroCount.get(project) || 0) + 1);
    const prev = latestRetro.get(project);
    if (!prev || String(retro.id) > String(prev)) latestRetro.set(project, retro.id);
  }
  for (const { project } of records.feedback) feedbackCount.set(project, (feedbackCount.get(project) || 0) + 1);

  const rows = [];
  const seen = new Set();
  for (const source of sources) {
    const name = source.name;
    seen.add(name);
    const found = Boolean(source.found);
    const health = found ? (source.health ? (source.health.ok ? 'ok' : 'bad') : 'unknown') : 'unknown';
    rows.push({
      name,
      path: source.path,
      found,
      kind: found && source.config ? source.config.kind : null,
      phase: found && source.state ? truncate(normalizeSpace(source.state.phase || ''), 48) : null,
      health,
      toolkit: found ? resolveToolkitVersion(source.root, source.config, source.pkg) : null,
      retroCount: retroCount.get(name) || 0,
      feedbackCount: feedbackCount.get(name) || 0,
      latestRetro: latestRetro.get(name) || null,
      missing: found ? source.missing.slice() : ['项目不可用']
    });
  }
  for (const name of new Set([...retroCount.keys(), ...feedbackCount.keys()])) {
    if (seen.has(name)) continue;
    rows.push({
      name,
      path: '(仅 records)',
      found: false,
      kind: null,
      phase: null,
      health: 'unknown',
      toolkit: null,
      retroCount: retroCount.get(name) || 0,
      feedbackCount: feedbackCount.get(name) || 0,
      latestRetro: latestRetro.get(name) || null,
      missing: ['项目不可用（仅使用已同步记录）']
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return rows;
}

function aggregateFrictions(records) {
  const byTag = new Map();
  const byFingerprint = new Map();
  const byProject = new Map();
  let total = 0;
  for (const { project, retro } of records.retros) {
    for (const friction of retro.frictions || []) {
      const tag = friction.tag;
      const detail = normalizeSpace(friction.detail || '');
      const severity = friction.severity || 'med';
      total += 1;
      const projectEntry = byProject.get(project) || { project, count: 0, tags: new Set() };
      projectEntry.count += 1;
      projectEntry.tags.add(tag);
      byProject.set(project, projectEntry);

      const tagEntry = byTag.get(tag) || {
        tag,
        count: 0,
        severities: { high: 0, med: 0, low: 0 },
        projects: new Set(),
        examples: []
      };
      tagEntry.count += 1;
      tagEntry.severities[severity] = (tagEntry.severities[severity] || 0) + 1;
      tagEntry.projects.add(project);
      tagEntry.examples.push({ detail: truncate(detail, 90), severity, project });
      byTag.set(tag, tagEntry);

      const fingerprint = tag + ':' + detail.toLowerCase();
      const fpEntry = byFingerprint.get(fingerprint) || {
        fingerprint,
        tag,
        detail: truncate(detail, 100),
        count: 0,
        projects: new Set(),
        maxSeverity: 'low'
      };
      fpEntry.count += 1;
      fpEntry.projects.add(project);
      if (SEV_WEIGHT[severity] > SEV_WEIGHT[fpEntry.maxSeverity]) fpEntry.maxSeverity = severity;
      byFingerprint.set(fingerprint, fpEntry);
    }
  }
  const tags = [...byTag.values()]
    .map((entry) => ({
      tag: entry.tag,
      count: entry.count,
      severities: entry.severities,
      projects: [...entry.projects].sort(),
      examples: entry.examples.slice(0, 3)
    }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  const crossProjectTags = tags.filter((entry) => entry.projects.length >= 2);
  const recurring = [...byFingerprint.values()]
    .filter((entry) => entry.count >= 2)
    .map((entry) => ({ ...entry, projects: [...entry.projects].sort() }))
    .sort((a, b) => b.count - a.count || SEV_WEIGHT[b.maxSeverity] - SEV_WEIGHT[a.maxSeverity] || a.fingerprint.localeCompare(b.fingerprint));
  const highSeverity = [...byFingerprint.values()]
    .filter((entry) => entry.maxSeverity === 'high' && entry.count < 2)
    .map((entry) => ({ ...entry, projects: [...entry.projects].sort() }))
    .sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
  const projects = [...byProject.values()]
    .map((entry) => ({ project: entry.project, count: entry.count, tags: [...entry.tags].sort() }))
    .sort((a, b) => b.count - a.count || a.project.localeCompare(b.project));
  return { total, tags, recurring, highSeverity, crossProjectTags, projects };
}

function aggregateFeedback(records) {
  const tagMatrix = new Map();
  const unclosedHigh = [];
  const statusCounts = { open: 0, triaged: 0, planned: 0, fixed: 0, wontfix: 0, duplicate: 0, highOpen: 0 };
  const fpGroups = new Map();
  const projects = new Set();
  for (const { project, feedback } of records.feedback) {
    projects.add(project);
    const isOpen = OPEN_STATUSES.includes(feedback.status);
    if (isOpen) {
      statusCounts.open += 1;
      if (feedback.status === 'triaged') statusCounts.triaged += 1;
      if (feedback.status === 'planned') statusCounts.planned += 1;
      if (feedback.severity === 'high') {
        statusCounts.highOpen += 1;
        unclosedHigh.push({ id: feedback.id, project, summary: truncate(feedback.summary, 80), severity: feedback.severity, status: feedback.status, createdAt: feedback.createdAt });
      }
    } else if (feedback.status in statusCounts) {
      statusCounts[feedback.status] += 1;
    }
    for (const tag of feedback.tags || []) {
      const entry = tagMatrix.get(tag) || { tag, open: 0, closed: 0, total: 0, projects: new Set() };
      entry.total += 1;
      if (isOpen) entry.open += 1;
      else entry.closed += 1;
      entry.projects.add(project);
      tagMatrix.set(tag, entry);
    }
    const key = feedback.fingerprint || (normalizeSpace(feedback.summary || '').toLowerCase() + '#' + (feedback.tags || [])[0]);
    const group = fpGroups.get(key) || { fingerprint: key, summary: truncate(feedback.summary, 90), tags: feedback.tags || [], count: 0, projects: new Set(), statuses: [] };
    group.count += 1;
    group.projects.add(project);
    group.statuses.push(feedback.status);
    fpGroups.set(key, group);
  }
  const tags = [...tagMatrix.values()]
    .map((entry) => ({ tag: entry.tag, open: entry.open, closed: entry.closed, total: entry.total, projects: [...entry.projects].sort() }))
    .sort((a, b) => b.total - a.total || a.tag.localeCompare(b.tag));
  unclosedHigh.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const fingerprintRecurrence = [...fpGroups.values()]
    .filter((entry) => entry.count >= 2)
    .map((entry) => ({ ...entry, projects: [...entry.projects].sort() }))
    .sort((a, b) => b.count - a.count || a.fingerprint.localeCompare(b.fingerprint));
  return {
    total: records.feedback.length,
    ...statusCounts,
    tags,
    unclosedHigh,
    fingerprintRecurrence,
    crossProjectTags: tags.filter((entry) => entry.projects.length >= 2),
    projects: [...projects].sort()
  };
}

function buildRfcCandidates(frictions, feedback) {
  const candidates = [];
  for (const entry of frictions.recurring) {
    candidates.push({
      kind: 'friction',
      key: entry.fingerprint,
      title: entry.detail,
      count: entry.count,
      projects: entry.projects,
      severity: entry.maxSeverity,
      suggestion: '同一摩擦复现 ' + entry.count + ' 次：升级为 RFC / 修改模板或 API / 加一条 check，避免第三次再写一遍（原则 7）。'
    });
  }
  for (const entry of frictions.highSeverity) {
    candidates.push({
      kind: 'friction-high',
      key: entry.fingerprint,
      title: entry.detail,
      count: entry.count,
      projects: entry.projects,
      severity: 'high',
      suggestion: '严重度 high 的摩擦即使只复现 1 次也达 RFC 候选（spec/05 §4）：评估升级为契约/检查/模板，或记录不升级理由。'
    });
  }
  for (const entry of frictions.crossProjectTags) {
    candidates.push({
      kind: 'friction-tag',
      key: entry.tag,
      title: '摩擦 tag：' + entry.tag,
      count: entry.count,
      projects: entry.projects,
      severity: entry.severities.high > 0 ? 'high' : entry.severities.med > 0 ? 'med' : 'low',
      suggestion: '跨 ' + entry.projects.length + ' 个项目的系统性摩擦：抽成 L0/L1 通用机制（模板、检查或契约），而不是逐项目修补。'
    });
  }
  for (const entry of feedback.fingerprintRecurrence) {
    candidates.push({
      kind: 'feedback',
      key: entry.fingerprint,
      title: entry.summary,
      count: entry.count,
      projects: entry.projects,
      severity: 'med',
      suggestion: '同一反馈复现 ' + entry.count + ' 次：说明修复没有解决根因，重新 triage 并补验收证据。'
    });
  }
  for (const entry of feedback.crossProjectTags) {
    candidates.push({
      kind: 'feedback-tag',
      key: entry.tag,
      title: '反馈 tag：' + entry.tag,
      count: entry.total,
      projects: entry.projects,
      severity: 'med',
      suggestion: '跨 ' + entry.projects.length + ' 个项目出现的反馈类型：升级为通用模板/技能条款或产品规范。'
    });
  }
  candidates.sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind) || String(a.key).localeCompare(String(b.key)));
  return candidates;
}

function deriveConclusions(model) {
  const conclusions = [];
  const next = [];
  const found = model.projects.filter((row) => row.found).length;
  if (model.projects.length === 0) {
    conclusions.push('未登记任何接入项目：metaf.config.json 的 projects 为空，经验回流没有数据源。');
    next.push('在 metaf.config.json 登记至少一个项目，再运行 metaf lab sync。');
  } else {
    conclusions.push('登记项目 ' + model.projects.length + ' 个（可用 ' + found + ' 个）；已聚合 retro ' + model.stats.retros + ' 条、feedback ' + model.stats.feedback + ' 条。');
    if (found === 0) {
      conclusions.push('登记项目均不可用：path 无法解析到含 project/config.json 的仓库，报告只反映已同步记录。');
      next.push('检查 metaf.config.json 的项目 path（相对本项目根目录），或先在有路径的仓库运行 sync。');
    }
  }
  if (model.frictions.total === 0) {
    conclusions.push('暂无摩擦记录：L2 经验没有回流，无法回答“哪个摩擦该升级”的问题。');
    next.push('在各项目补写带 frictions 的 project/retro/<id>.json 后重新 sync。');
  } else {
    const top = model.frictions.tags[0];
    conclusions.push('摩擦 ' + model.frictions.total + ' 条，最集中 tag：' + top.tag + '（' + top.count + ' 次）；跨项目 tag ' + model.frictions.crossProjectTags.length + ' 个。');
    if (model.frictions.recurring.length > 0) {
      conclusions.push('同一摩擦复现 ≥2 的指纹 ' + model.frictions.recurring.length + ' 个：已达 RFC/模板升级门槛。');
      next.push('为复现 ≥2 的摩擦立 RFC、改模板/API 或加 check（原则 7），并在下次 sync 验证复现率下降。');
    }
    if (model.frictions.crossProjectTags.length > 0) {
      conclusions.push('跨项目复现的摩擦 tag：' + model.frictions.crossProjectTags.map((entry) => entry.tag).join(' / ') + '；应从单项目修补升级为通用机制。');
    }
    if (model.frictions.highSeverity.length > 0) {
      conclusions.push('high 严重度摩擦 ' + model.frictions.highSeverity.length + ' 个（单次也达 RFC 候选）：评估升级为契约/检查，或在 retro 记录不升级理由。');
    }
  }
  if (model.feedback.total === 0) {
    conclusions.push('暂无反馈记录：反馈闭环没有输入，“用户是否感知到”无法验收。');
    next.push('用 metaf feedback add 记录玩家/用户反馈，并 feedback link 关联任务/复盘。');
  } else {
    const closed = model.feedback.fixed + model.feedback.wontfix + model.feedback.duplicate;
    conclusions.push('反馈 ' + model.feedback.total + ' 条：未闭环 ' + model.feedback.open + '（high ' + model.feedback.highOpen + '）/ 已关闭 ' + closed + '。');
    if (model.feedback.highOpen > 0) next.push('把 high 未闭环反馈排进任务卡（metaf feedback list --severity high）。');
    if (model.feedback.open > 0) next.push('对未闭环反馈执行 triage/close，保持闭环率。');
  }
  const badHealth = model.projects.filter((row) => row.health === 'bad');
  if (badHealth.length > 0) {
    conclusions.push('健康异常项目：' + badHealth.map((row) => row.name).join(' / ') + '（health.ok=false）。');
    next.push('先修复健康异常项目的检查，再继续聚合经验（否则数据不可信）。');
  }
  const gapProjects = model.projects.filter((row) => row.missing.length > 0).map((row) => row.name + '（' + row.missing.join('/') + '）');
  if (gapProjects.length > 0) {
    conclusions.push('接入项目存在数据缺口：' + gapProjects.join('；') + '；经验聚合只覆盖部分事实。');
    next.push('补齐各项目 project/retro、project/feedback、project/metrics/health.json，缺失数据不猜测。');
  }
  next.push('把本轮结论写进 project/decisions/ADR 或契约/模板，作为下次迭代的输入。');
  return { conclusions: [...new Set(conclusions)], next: [...new Set(next)] };
}

export function buildReportModel(ctx, options = {}) {
  const sources = options.sources || [];
  const records = options.records || { retros: [], feedback: [] };
  const warnings = [...new Set(options.warnings || [])];
  const projects = projectRows(sources, records);
  const frictions = aggregateFrictions(records);
  const feedback = aggregateFeedback(records);
  const rfcCandidates = buildRfcCandidates(frictions, feedback);
  const kitName = (ctx.config && ctx.config.name) || 'meta-forge';
  const model = {
    generatedAt: localIso(new Date()),
    kit: { name: kitName, version: (ctx.kit && ctx.kit.version) || '未知' },
    projects,
    frictions,
    feedback,
    rfcCandidates,
    conclusions: [],
    next: [],
    warnings,
    stats: {
      projects: projects.length,
      foundProjects: projects.filter((row) => row.found).length,
      retros: records.retros.length,
      feedback: records.feedback.length,
      frictions: frictions.total,
      recurring: frictions.recurring.length,
      rfcCandidates: rfcCandidates.length,
      reportLines: 0,
      reportPath: null
    }
  };
  const derived = deriveConclusions(model);
  model.conclusions = derived.conclusions;
  model.next = derived.next;
  return model;
}

function tableRow(cells) {
  return '| ' + cells.join(' | ') + ' |';
}

export function buildReportMarkdown(ctx, model) {
  const lines = [];
  lines.push('# MetaForge · 跨项目经验报告', '');
  lines.push('> 生成物：由 node bin/metaf.mjs lab sync|report 生成；数据来源 experience/records/** 与 metaf.config.json 登记项目的只读元数据。请勿手改。', '');

  lines.push('## 概览', '');
  lines.push('- 生成时间：' + model.generatedAt);
  lines.push('- 工具链：' + model.kit.name + ' ' + model.kit.version);
  lines.push('- 登记项目：' + model.stats.projects + ' 个（可用 ' + model.stats.foundProjects + ' 个）');
  lines.push('- 记录：retro ' + model.stats.retros + ' 条 · feedback ' + model.stats.feedback + ' 条');
  lines.push('- 摩擦记录：' + model.frictions.total + ' 条');
  lines.push('- RFC 候选：' + model.rfcCandidates.length + ' 个');
  lines.push('');

  lines.push('## 1. 项目矩阵', '');
  if (model.projects.length === 0) {
    lines.push('- 暂无登记项目：写入 metaf.config.json 的 projects。', '');
  } else {
    lines.push(tableRow(['项目', '阶段', '健康', '工具版本', 'retro', 'feedback', '最新 retro']));
    lines.push(tableRow(['---', '---', '---', '---', '---', '---', '---']));
    for (const row of model.projects) {
      lines.push(tableRow([
        row.name,
        row.phase || (row.found ? '未知' : '不可用'),
        row.health,
        row.toolkit || '未知',
        String(row.retroCount),
        String(row.feedbackCount),
        row.latestRetro || '无'
      ]));
    }
    lines.push('');
    const gaps = model.projects.filter((row) => row.missing.length > 0);
    if (gaps.length > 0) {
      lines.push('数据缺口（警告跳过，不猜测）：');
      for (const row of gaps) lines.push('- ' + row.name + '：缺少 ' + row.missing.join(' / '));
      lines.push('');
    }
  }

  lines.push('## 2. 摩擦聚合（tag × severity）', '');
  if (model.frictions.total === 0) {
    lines.push('- 暂无摩擦记录：retro 中未写 frictions，或项目未同步。', '');
  } else {
    lines.push('- 合计 ' + model.frictions.total + ' 条；tag 分布：' + model.frictions.tags.map((entry) => entry.tag + ' ' + entry.count).join(' / '));
    lines.push('');
    lines.push(tableRow(['tag', '次数', 'high', 'med', 'low', '项目']));
    lines.push(tableRow(['---', '---', '---', '---', '---', '---']));
    for (const entry of model.frictions.tags) {
      lines.push(tableRow([entry.tag, String(entry.count), String(entry.severities.high), String(entry.severities.med), String(entry.severities.low), entry.projects.join(', ')]));
    }
    lines.push('');
    lines.push('### 跨项目复现（≥2 项目）', '');
    if (model.frictions.crossProjectTags.length === 0) {
      lines.push('- 暂无跨项目复现 tag（只在一个项目中出现的摩擦先在本项目修）。');
    } else {
      for (const entry of model.frictions.crossProjectTags.slice(0, 8)) {
        lines.push('- [' + entry.tag + '] ' + entry.count + ' 次（' + entry.projects.join(', ') + '）— 例：' + truncate(entry.examples[0] ? entry.examples[0].detail : '', 100));
      }
    }
    lines.push('');
  }

  lines.push('## 3. 反馈闭环', '');
  const closed = model.feedback.fixed + model.feedback.wontfix + model.feedback.duplicate;
  if (model.feedback.total === 0) {
    lines.push('- 暂无反馈记录：用 metaf feedback add 记录，并关联任务/复盘。', '');
  } else {
    lines.push('- 总数 ' + model.feedback.total + ' · 未闭环 ' + model.feedback.open + '（high ' + model.feedback.highOpen + '）· 已关闭 ' + closed + '（fixed ' + model.feedback.fixed + ' / wontfix ' + model.feedback.wontfix + ' / duplicate ' + model.feedback.duplicate + '）');
    lines.push('');
    lines.push(tableRow(['tag', '未闭环', '已关闭', '合计', '项目']));
    lines.push(tableRow(['---', '---', '---', '---', '---']));
    for (const entry of model.feedback.tags) {
      lines.push(tableRow([entry.tag, String(entry.open), String(entry.closed), String(entry.total), entry.projects.join(', ')]));
    }
    lines.push('');
    lines.push('### 未闭环 high', '');
    if (model.feedback.unclosedHigh.length === 0) {
      lines.push('- 暂无未闭环 high 反馈。');
    } else {
      for (const item of model.feedback.unclosedHigh.slice(0, 10)) {
        lines.push('- ' + item.id + ' · ' + item.project + ' · ' + item.status + ' · ' + item.summary);
      }
    }
    lines.push('');
  }

  lines.push('## 4. RFC 候选（复现 ≥2）', '');
  if (model.rfcCandidates.length === 0) {
    lines.push('- 暂无：同一摩擦/反馈复现 ≥2 次才升级为 RFC / 模板 / 检查（反对“只写一次经验”）。', '');
  } else {
    model.rfcCandidates.slice(0, 12).forEach((candidate, index) => {
      lines.push((index + 1) + '. [' + candidate.kind + '] ' + truncate(candidate.title, 100) + '（×' + candidate.count + '，项目：' + candidate.projects.join(', ') + '）');
      lines.push('   - 建议：' + candidate.suggestion);
    });
    lines.push('');
  }

  lines.push('## 5. 方法结论与下一步', '');
  lines.push('### 结论', '');
  for (const conclusion of model.conclusions) lines.push('- ' + conclusion);
  lines.push('');
  lines.push('### 下一步', '');
  model.next.forEach((item, index) => lines.push((index + 1) + '. ' + item));
  lines.push('');
  return lines.join('\n');
}
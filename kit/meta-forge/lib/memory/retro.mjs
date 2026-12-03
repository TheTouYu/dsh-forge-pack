// metaf retro：写 project/retro/R-YYYYMMDD-NN.json + journal，更新 state（不自动写 HANDOFF）。
import { join } from 'node:path';
import { parseArgs } from '../core/args.mjs';
import { CliError, usageError } from '../core/errors.mjs';
import { FRICTION_TAGS, assertValid, validateRetro } from '../core/schema.mjs';
import { appendJournal } from './journal.mjs';
import { truncate } from '../core/util.mjs';
import {
  compactStamp, findLastRetro, isoNow, loadFeedbackById, loadRetros,
  nextSequentialId, readHealth
} from './data.mjs';

export const help = `metaf retro · 写迭代复盘 + 日志，更新 state（不自动写 HANDOFF）

用法：
  metaf retro [--notes "一句话"] [--next "下一步"]... [--friction "tag: detail"]...
              [--feedback F-YYYYMMDD-NN]... [--id R-YYYYMMDD-NN] [--json]

- 计算自上次 retro 以来的 commits；写 project/retro/<id>.json（FORMATS §6）。
- 追加 project/journal/YYYY-MM-DD-<id>.md（≤20 行）。
- 更新 state.updatedAt 与 nextActions（去重，≤6）；--feedback 双向关联。
- 不自动生成 HANDOFF（由 metaf handoff 负责）。

friction tag：context|api|perf|docs|tooling|content|team|product|ux|balance|data|liveops|perception|growth`;

function parseFriction(raw) {
  const value = String(raw || '');
  const colon = value.indexOf(':');
  const cjkColon = value.indexOf('：');
  const index = colon >= 0 && (cjkColon < 0 || colon < cjkColon) ? colon : cjkColon;
  if (index <= 0) {
    throw usageError('--friction 格式应为 "tag: detail"，收到：' + value + '（修复：metaf retro --friction "tooling: 命令帮助不全"）');
  }
  const tag = value.slice(0, index).trim();
  const detail = value.slice(index + 1).trim();
  if (!FRICTION_TAGS.includes(tag)) {
    throw usageError('friction tag 不合法：' + tag + '（修复：使用 ' + FRICTION_TAGS.join('|') + ' 之一）');
  }
  if (!detail) throw usageError('--friction 的 detail 不能为空（修复：--friction "tag: 具体摩擦"）');
  return { tag, detail, severity: 'med' };
}

function dedupe(items) {
  return [...new Set(items.filter((item) => String(item).trim() !== ''))];
}

function commitsOfRange(ctx, lastRetro) {
  const from = lastRetro && lastRetro.gitHead ? String(lastRetro.gitHead) : null;
  if (from) {
    const list = ctx.git.commitsSince(from);
    return { from, list, count: list.length };
  }
  const list = ctx.git.lastCommits(20);
  const total = ctx.git.commitCount();
  return { from: '(initial)', list, count: list.length > 0 ? total : 0 };
}

function collectDecisions(commits) {
  const found = new Set();
  for (const commit of commits) {
    const matches = String(commit.subject || '').match(/ADR-\d{4}/g);
    if (matches) matches.forEach((item) => found.add(item));
  }
  return [...found];
}

function healthMetrics(health) {
  const metrics = {};
  if (!health || !health.checks || typeof health.checks !== 'object') return metrics;
  for (const [name, value] of Object.entries(health.checks)) {
    if (value && typeof value === 'object' && value.detail) metrics[name] = String(value.detail);
    else if (typeof value === 'boolean') metrics[name] = value ? 'ok' : 'fail';
    if (Object.keys(metrics).length >= 3) break;
  }
  return metrics;
}

export async function run(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, { multiples: ['next', 'friction', 'feedback'] });
  if (positional.length) throw usageError('retro 不接受位置参数：' + positional.join(' '));

  const retros = loadRetros(ctx);
  const lastRetro = findLastRetro(retros);
  const range = commitsOfRange(ctx, lastRetro);
  const now = isoNow();

  let id = options.id;
  if (id != null) {
    if (!/^R-\d{8}-\d{2}$/.test(String(id))) {
      throw usageError('--id 格式必须为 R-YYYYMMDD-NN（修复：metaf retro --id R-' + compactStamp() + '-01）');
    }
    if (retros.some((retro) => retro.id === id)) {
      throw usageError('复盘 ID 已存在：' + id + '（修复：换一个 --id 或直接运行 metaf retro 自动编号）');
    }
  } else {
    id = nextSequentialId('R', retros.map((retro) => retro.id));
  }

  const notes = typeof options.notes === 'string' ? options.notes.trim() : '';
  const frictions = (options.friction || []).map(parseFriction);
  const next = dedupe(options.next || []);
  const relatedFeedback = dedupe(options.feedback || []);
  for (const feedbackId of relatedFeedback) {
    if (!/^F-\d{8}-\d{2}$/.test(feedbackId)) {
      throw usageError('--feedback 格式必须为 F-YYYYMMDD-NN，收到：' + feedbackId + '（修复：先用 metaf feedback list 查 id）');
    }
    if (!loadFeedbackById(ctx, feedbackId)) {
      process.stderr.write('⚠ 关联反馈不存在：' + feedbackId + '（已写入 retro.relatedFeedback，稍后可用 metaf feedback link 补登）\n');
    }
  }

  const retro = {
    schemaVersion: 1,
    id,
    project: (ctx.config && ctx.config.name) || '未命名项目',
    generatedAt: now,
    gitHead: ctx.git.head || 'unknown',
    range: { from: range.from, to: 'HEAD' },
    commits: range.count,
    summary: notes || (range.count > 0 ? '迭代完成：' + range.count + ' 个提交' : '常规迭代（无新提交）'),
    completed: range.list.slice(0, 8).map((commit) => commit.subject),
    frictions,
    decisions: collectDecisions(range.list),
    metrics: healthMetrics(readHealth(ctx)),
    next,
    relatedFeedback
  };

  assertValid('复盘 ' + id, validateRetro(retro, 'project/retro/' + id + '.json'));
  ctx.writeJson(join(ctx.paths.retro, id + '.json'), retro);
  const journal = appendJournal(ctx, retro);

  let stateUpdated = false;
  if (ctx.state) {
    const merged = dedupe([...next, ...(Array.isArray(ctx.state.nextActions) ? ctx.state.nextActions : [])]).slice(0, 6);
    const updatedState = { ...ctx.state, updatedAt: now, nextActions: merged };
    ctx.writeJson(ctx.paths.stateFile, updatedState);
    ctx.state = updatedState;
    stateUpdated = true;
  } else {
    process.stderr.write('⚠ project/state.json 不存在或无法解析，已跳过 state 更新（修复：metaf adopt 或补 state.json）\n');
  }

  const linked = [];
  for (const feedbackId of relatedFeedback) {
    const feedback = loadFeedbackById(ctx, feedbackId);
    if (!feedback) continue;
    const relatedRetros = dedupe([...(Array.isArray(feedback.relatedRetros) ? feedback.relatedRetros : []), id]);
    ctx.writeJson(join(ctx.paths.feedback, feedbackId + '.json'), { ...feedback, relatedRetros });
    linked.push(feedbackId);
  }

  if (globals.json) {
    process.stdout.write(JSON.stringify(retro) + '\n');
    return 0;
  }
  process.stdout.write('已写复盘 ' + id + '（commits ' + retro.commits + ' · 摩擦 ' + frictions.length + ' · 决策 ' + retro.decisions.length + '）\n');
  process.stdout.write('- 复盘：project/retro/' + id + '.json\n');
  process.stdout.write('- 日志：' + journal.file.replace(ctx.root + '/', '') + '（' + journal.lines + ' 行）\n');
  if (stateUpdated) process.stdout.write('- state：updatedAt 已更新，nextActions ' + retro.next.length + ' 条（去重后 ≤6）\n');
  if (linked.length) process.stdout.write('- 反馈：已双向关联 ' + linked.join(', ') + '\n');
  process.stdout.write('下一步：node bin/metaf.mjs handoff 生成交接包（retro 不自动写 HANDOFF）。\n');
  return 0;
}

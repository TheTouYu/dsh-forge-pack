// metaf handoff：生成/校验 HANDOFF.md + HANDOFF.json（固定 10 节，≤config.handoff.maxLines）。
import { parseArgs } from '../core/args.mjs';
import { CliError, usageError } from '../core/errors.mjs';
import { countLines, splitLines, tokenEstimate, truncate } from '../core/util.mjs';
import { HANDOFF_SECTIONS } from '../core/schema.mjs';
import {
  debtStats, findLastRetro, isoNow, journalTail, loadFeedback, loadRetros, loadTasks,
  openFeedback, parseHandoffMarkdown, readConstraints, readDecisions, readHandoffMd,
  readHealth, severityLabel, shortStamp, sortGoals, sortTasks, statusLabel, taskStats
} from './data.mjs';

export const help = `metaf handoff · 生成/校验交接包（HANDOFF.md + HANDOFF.json）

用法：
  metaf handoff                生成 HANDOFF.md 与 HANDOFF.json（写文件）
  metaf handoff --check        只校验现有 HANDOFF.md（exit 1 失败）
  metaf handoff --prompt       只打印新会话开场白（≤12 行）
  metaf handoff --json         机器可读输出

规则：固定 10 节标题、总行数 ≤ config.handoff.maxLines（默认 160）、
禁止 TBD/TODO 占位符；§0 优先用 state.nextSessionPrompt；§4 追加开放
feedback（high/med ≤3）；§6 含 evidence；§9 含 git/版本/generatedAt/行数/token。
修复格式错误后重跑；head 漂移只 warning。`;

const DEFAULT_MAX_LINES = 160;
const PLACEHOLDER_PATTERN = /\b(TBD|TODO|FIXME)\b|占位符/;

export function handoffMaxLines(ctx) {
  const value = ctx.config && ctx.config.handoff ? ctx.config.handoff.maxLines : undefined;
  return typeof value === 'number' && value >= 40 && value <= 400 ? value : DEFAULT_MAX_LINES;
}

function sanitize(text) {
  return String(text == null ? '' : text).replace(/\b(TBD|TODO|FIXME)\b/gi, '待定');
}

function healthOkLabel(health) {
  if (!health) return '无数据';
  return health.ok ? 'ok' : '异常';
}

function buildModel(ctx) {
  const config = ctx.config || {};
  const state = ctx.state || {};
  const tasks = loadTasks(ctx);
  const feedback = loadFeedback(ctx);
  const health = readHealth(ctx);
  const debt = debtStats(ctx.debt);
  const taskCounts = taskStats(tasks);
  const openFb = openFeedback(feedback).filter((item) => item.severity === 'high' || item.severity === 'med');
  const journal = journalTail(ctx, Number(config.handoff && config.handoff.journalTail) || 2);
  const decisions = readDecisions(ctx);
  const constraints = readConstraints(ctx);
  const prompts = state.nextSessionPrompt
    ? splitLines(state.nextSessionPrompt).map((line) => line.trim()).filter(Boolean)
    : [];

  return {
    name: config.name || '未命名项目',
    kind: config.kind || 'generic',
    adapter: ctx.adapter ? ctx.adapter.name : 'generic',
    version: (ctx.pkg && ctx.pkg.version) || ctx.kit.version,
    kitVersion: ctx.kit.version,
    phase: state.phase || '（未设置阶段）',
    generatedAt: isoNow(),
    git: {
      branch: ctx.git.branch || null,
      head: ctx.git.head || null,
      dirty: ctx.git.dirty,
      lastCommits: ctx.git.lastCommits(5)
    },
    goals: sortGoals(state.goals),
    nextActions: Array.isArray(state.nextActions) ? state.nextActions.map(String) : [],
    knownRisks: Array.isArray(state.knownRisks) ? state.knownRisks.map(String) : [],
    evidence: Array.isArray(state.evidence) ? state.evidence : [],
    nextSessionPrompt: prompts.length ? prompts.join('\n') : null,
    tasks: sortTasks(tasks).map((task) => ({ id: task.id, title: task.title, status: task.status, role: task.role || null, owner: task.owner || null })),
    taskCounts,
    feedback: feedback.map((item) => ({ id: item.id, summary: item.summary, severity: item.severity, status: item.status })),
    openFeedback: openFb.slice(0, 3),
    health,
    debt,
    journal,
    decisions,
    constraints,
    keyFiles: Array.isArray(config.keyFiles) ? config.keyFiles : []
  };
}

function defaultPromptLines() {
  return [
    '读 HANDOFF.md 和 AGENTS.md，运行 npm run metaf:status；从 §2「目标与下一步」继续。',
    '团队/写域/交接约束见 AGENTS.md §1；本文件由 node bin/metaf.mjs handoff 生成，不要手改。'
  ];
}

function buildSections(model, level) {
  const sections = [];
  const heading = (text) => ({ heading: text, lines: [] });
  const push = (section, lines) => { for (const line of lines) section.lines.push(sanitize(line)); };

  const titleLines = [];
  titleLines.push('# HANDOFF · ' + model.name + ' · ' + model.phase);
  sections.push({ heading: null, lines: titleLines });

  const s0 = heading(HANDOFF_SECTIONS[0]);
  push(s0, model.nextSessionPrompt ? splitLines(model.nextSessionPrompt) : defaultPromptLines());
  if (s0.lines.length < 12) push(s0, ['本文件由 node bin/metaf.mjs handoff 生成，不要手改；完整约束见 AGENTS.md §1。']);
  sections.push(s0);

  const s1 = heading(HANDOFF_SECTIONS[1]);
  push(s1, [
    model.phase,
    '',
    '- 仓库：' + model.name + ' ' + model.version + '（' + model.kind + '/' + model.adapter + '）· 健康 ' + healthOkLabel(model.health) +
      ' · active 目标 ' + model.goals.filter((goal) => goal.status === 'active').length +
      ' · open P0/P1 债务 ' + model.debt.normal,
    '- 交接：branch ' + (model.git.branch || '（无 git）') + ' · head ' + (model.git.head || 'none') + ' · 工作区 ' + (model.git.dirty ? '有未提交改动' : '干净')
  ]);
  sections.push(s1);

  const s2 = heading(HANDOFF_SECTIONS[2]);
  const goalLimit = level > 0 ? 5 : 8;
  if (!model.goals.length) push(s2, ['（state.goals 为空）']);
  // model.goals 已按 sortGoals 排好（active 优先、priority 升序）：截断不会把当前主线挤掉。
  model.goals.slice(0, goalLimit).forEach((goal, index) => {
    push(s2, [(index + 1) + '. [' + statusLabel(goal.status) + '] ' + goal.id + ' ' + goal.title + (goal.priority ? '（P' + goal.priority + '）' : '')]);
  });
  push(s2, ['', '### 下一步']);
  const actionLimit = level > 0 ? 4 : 6;
  if (!model.nextActions.length) push(s2, ['（state.nextActions 为空）']);
  model.nextActions.slice(0, actionLimit).forEach((action, index) => {
    push(s2, [(index + 1) + '. ' + action.replace(/^\d+[.、]\s*/, '')]);
  });
  sections.push(s2);

  const s3 = heading(HANDOFF_SECTIONS[3]);
  const entryLimit = level > 0 ? 1 : model.journal.length;
  if (!model.journal.length) push(s3, ['（暂无 journal：运行 metaf retro 记录本轮迭代）']);
  for (const entry of model.journal.slice(-entryLimit)) {
    push(s3, ['### ' + entry.date + ' · ' + entry.title]);
    const contentLimit = level > 0 ? 4 : 8;
    for (const line of entry.content.slice(0, contentLimit)) push(s3, [line]);
  }
  sections.push(s3);

  const s4 = heading(HANDOFF_SECTIONS[4]);
  const debtLimit = level > 0 ? 3 : 6;
  for (const item of model.debt.open.slice(0, debtLimit)) {
    push(s4, ['- ' + item.severity + ' ' + item.id + '：' + item.title + '（' + (item.area || '未分区') + (item.planned ? ' · 计划 ' + item.planned : '') + '）']);
  }
  const riskLimit = level > 0 ? 2 : 4;
  for (const risk of model.knownRisks.slice(0, riskLimit)) push(s4, ['- 风险：' + risk]);
  const fbLimit = level > 0 ? 1 : 3;
  for (const item of model.openFeedback.slice(0, fbLimit)) {
    push(s4, ['- 反馈 ' + item.id + ' [' + item.severity + '/' + item.status + '] ' + truncate(item.summary, 80)]);
  }
  if (!s4.lines.length) push(s4, ['（无 P0/P1 债务与高风险反馈）']);
  sections.push(s4);

  const s5 = heading(HANDOFF_SECTIONS[5]);
  const decisionLimit = level > 0 ? 3 : 6;
  if (!model.decisions.length) push(s5, ['（project/decisions 暂无 ADR）']);
  for (const decision of model.decisions.slice(-decisionLimit)) push(s5, ['- ' + decision.title]);
  sections.push(s5);

  const s6 = heading(HANDOFF_SECTIONS[6]);
  if (model.health) {
    const checks = model.health.checks && typeof model.health.checks === 'object' ? Object.entries(model.health.checks) : [];
    const summary = checks.slice(0, 6).map(([name, value]) => {
      const ok = value && typeof value === 'object' ? value.ok !== false : Boolean(value);
      const detail = value && typeof value === 'object' && value.detail ? ' ' + value.detail : '';
      return name + ' ' + (ok ? '✓' : '✗') + detail;
    });
    push(s6, ['- 健康：' + (model.health.ok ? 'ok' : '异常') + (summary.length ? ' · ' + summary.join(' · ') : ' · 无检查项')]);
    push(s6, ['- 生成：' + shortStamp(model.health.generatedAt) + ' · gitHead ' + (model.health.gitHead || '未知') + (model.git.head && model.health.gitHead && model.health.gitHead !== model.git.head ? '（与当前 HEAD 不一致）' : '')]);
    if (model.health.snapshots && typeof model.health.snapshots === 'object') {
      const snapshots = model.health.snapshots;
      push(s6, ['- 快照：' + (snapshots.count ?? 0) + ' 个' + (snapshots.contact ? ' · ' + snapshots.contact : '')]);
    }
  } else {
    push(s6, ['- 健康：无 project/metrics/health.json（运行 node bin/metaf.mjs check 后更新）']);
  }
  const evidence = model.evidence.slice(0, level > 0 ? 2 : 4);
  for (const item of evidence) {
    push(s6, ['- 证据：' + item.path + (item.note ? '（' + item.note + '）' : '') + (item.readable === false ? ' [不可读]' : '')]);
  }
  if (!evidence.length) push(s6, ['- 证据：state.evidence 未登记（外部证据请登记路径，只读引用）']);
  sections.push(s6);

  const s7 = heading(HANDOFF_SECTIONS[7]);
  const keyFileLimit = level > 0 ? 6 : 12;
  if (!model.keyFiles.length) push(s7, ['（config.keyFiles 为空）']);
  for (const entry of model.keyFiles.slice(0, keyFileLimit)) {
    push(s7, ['- ' + entry.path + ' — ' + (entry.role || '')]);
  }
  sections.push(s7);

  const s8 = heading(HANDOFF_SECTIONS[8]);
  if (model.constraints.found) {
    const limit = level > 0 ? 6 : 25;
    push(s8, model.constraints.lines.slice(0, limit));
  } else {
    push(s8, ['- ' + (model.constraints.message || 'AGENTS.md 缺少约束块') + '（修复：运行 metaf check 查看指引）']);
  }
  sections.push(s8);

  const s9 = heading(HANDOFF_SECTIONS[9]);
  push(s9, [
    '- git：branch ' + (model.git.branch || '（无 git）') + ' · head ' + (model.git.head || 'none') + ' · dirty ' + (model.git.dirty ? '是' : '否'),
    '- 版本：metaf ' + model.kitVersion + ' · schemaVersion 1 · package ' + model.version,
    '- generatedAt：' + model.generatedAt + ' · 固定 10 节 · 行数上限 ' + handoffMaxLinesOf(model),
    '- stats：lines {lines} · token ≈ {tokens} · HANDOFF.json 已同步生成'
  ]);
  sections.push(s9);
  return sections;
}

function handoffMaxLinesOf(model) {
  return model.maxLines || DEFAULT_MAX_LINES;
}

export function renderHandoff(ctx, model) {
  model = { ...model, maxLines: handoffMaxLines(ctx) };
  for (let level = 0; level < 3; level += 1) {
    const sections = buildSections(model, level);
    const lines = [];
    for (const section of sections) {
      if (section.heading) lines.push(section.heading);
      lines.push(...section.lines);
      if (section.heading) lines.push('');
    }
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    let text = lines.join('\n') + '\n';
    const lineCount = countLines(text);
    const tokens = tokenEstimate(text);
    text = text.replace('{lines}', String(lineCount)).replace('{tokens}', String(tokens));
    if (lineCount <= model.maxLines) {
      const parsed = validateHandoffText(ctx, text);
      if (!parsed.ok) {
        throw new CliError('生成的 HANDOFF 未通过自检：\n' + parsed.errors.slice(0, 5).map((item) => '  - ' + item.message).join('\n'), { exitCode: 3, kind: 'runtime' });
      }
      return { text, data: buildHandoffJson(ctx, model, text) };
    }
  }
  throw new CliError('HANDOFF 无法压缩到 ' + model.maxLines + ' 行：请精简 project/journal 或 state.goals/nextActions（修复：减少 journal 条数或缩短条目）', { exitCode: 1, kind: 'validation' });
}

function buildHandoffJson(ctx, model, text) {
  const lastRetro = findLastRetro(loadRetros(ctx));
  return {
    schemaVersion: 1,
    project: model.name,
    kind: model.kind,
    adapter: model.adapter,
    generatedAt: model.generatedAt,
    git: model.git,
    phase: model.phase,
    goals: model.goals,
    nextActions: model.nextActions,
    risks: model.knownRisks,
    journal: model.journal.map((entry) => ({ date: entry.date, title: entry.title, file: entry.name })),
    decisions: model.decisions.map((item) => item.title),
    debt: model.debt.items,
    tasks: model.tasks,
    feedback: model.feedback,
    health: model.health,
    versions: { metaf: model.kitVersion, schemaVersion: 1, package: model.version },
    keyFiles: model.keyFiles,
    constraints: model.constraints.lines,
    evidence: model.evidence,
    nextSessionPrompt: model.nextSessionPrompt,
    lastRetro: lastRetro ? lastRetro.id : null,
    stats: { lines: countLines(text), tokenEstimate: tokenEstimate(text) }
  };
}

export function validateHandoffText(ctx, text) {
  const errors = [];
  const warnings = [];
  const path = 'HANDOFF.md';
  const addError = (message) => errors.push({ path, message });
  const addWarning = (message) => warnings.push({ path, message });
  if (text == null) {
    addError('HANDOFF.md 不存在（修复：node bin/metaf.mjs handoff 生成）');
    return { ok: false, errors, warnings, parsed: null, lineCount: 0 };
  }
  const parsed = parseHandoffMarkdown(text);
  const maxLines = handoffMaxLines(ctx);
  const lineCount = countLines(text);
  if (!parsed.title) addError('首行必须是「# HANDOFF · <项目名> · <阶段>」（修复：运行 node bin/metaf.mjs handoff 重新生成）');
  if (parsed.missing.length) {
    for (const heading of parsed.missing) addError('缺少固定标题「' + heading + '」（修复：运行 node bin/metaf.mjs handoff 重新生成）');
  } else {
    let lastIndex = -1;
    for (const section of parsed.sections) {
      if (section.index < lastIndex) {
        addError('标题顺序错误：「' + section.heading + '」（修复：重新生成 HANDOFF，标题顺序固定）');
        break;
      }
      lastIndex = section.index;
    }
  }
  if (lineCount > maxLines) addError('总行数 ' + lineCount + ' 超过上限 ' + maxLines + '（修复：精简 journal/state，或调整 config.handoff.maxLines）');
  splitLines(text).forEach((line, index) => {
    if (PLACEHOLDER_PATTERN.test(line)) addError('第 ' + (index + 1) + ' 行含占位符/TODO（修复：把未定内容写进 state.nextActions 或删除该行）');
  });
  const s0 = parsed.sections[0] ? parsed.sections[0].lines : [];
  if (!s0.length) addError('§0 新会话开场白为空（修复：在 state.nextSessionPrompt 写开场白或重新生成）');
  if (s0.length > 12) addError('§0 有 ' + s0.length + ' 行，超过 12 行上限（修复：精简 state.nextSessionPrompt）');
  const s9text = (parsed.sections[9] ? parsed.sections[9].lines : []).join('\n');
  for (const token of ['head', 'branch', 'generatedAt', 'token']) {
    if (!new RegExp(token, 'i').test(s9text)) addError('§9 交接元数据缺少 ' + token + '（修复：重新生成 HANDOFF）');
  }
  const headMatch = /head[:：]?\s*([0-9a-f]{6,40})/i.exec(s9text);
  if (headMatch && ctx.git.head && headMatch[1] !== ctx.git.head) {
    addWarning('HANDOFF 记录的 head ' + headMatch[1] + ' 与当前 ' + ctx.git.head + ' 不一致（修复：node bin/metaf.mjs handoff）');
  }
  if (!ctx.readText(ctx.paths.handoffJson, null)) addWarning('HANDOFF.json 不存在（修复：node bin/metaf.mjs handoff）');
  return { ok: errors.length === 0, errors, warnings, parsed, lineCount };
}

function printPrompt(ctx, globals) {
  const text = readHandoffMd(ctx);
  let lines = [];
  if (text) {
    const parsed = parseHandoffMarkdown(text);
    lines = parsed.sections[0] ? parsed.sections[0].lines.slice(0, 12) : [];
  }
  if (!lines.length && ctx.state && ctx.state.nextSessionPrompt) {
    lines = splitLines(ctx.state.nextSessionPrompt).slice(0, 12);
  }
  if (!lines.length) lines = defaultPromptLines();
  if (globals.json) {
    process.stdout.write(JSON.stringify({ nextSessionPrompt: lines.join('\n'), lines: lines.length }) + '\n');
  } else {
    process.stdout.write(lines.join('\n') + '\n');
  }
  return 0;
}

async function runCheck(ctx, globals) {
  const result = validateHandoffText(ctx, readHandoffMd(ctx));
  if (globals.json) {
    process.stdout.write(JSON.stringify({ ok: result.ok, errors: result.errors, warnings: result.warnings, stats: { lines: result.lineCount, maxLines: handoffMaxLines(ctx) } }) + '\n');
    return result.ok ? 0 : 1;
  }
  for (const warning of result.warnings) process.stdout.write('⚠ ' + warning.path + '：' + warning.message + '\n');
  for (const error of result.errors) process.stderr.write('错误：' + error.message + '\n');
  if (result.ok) process.stdout.write('HANDOFF 校验通过：' + result.lineCount + ' 行（上限 ' + handoffMaxLines(ctx) + '）；10 节齐全、无占位符。\n');
  else process.stderr.write('HANDOFF 校验失败：' + result.errors.length + ' 个错误（修复后重跑 node bin/metaf.mjs handoff --check）。\n');
  return result.ok ? 0 : 1;
}

export async function run(ctx, argv, globals) {
  const { options } = parseArgs(argv, { booleans: ['check', 'prompt'] });
  if (options.check && options.prompt) throw usageError('--check 与 --prompt 不能同时使用');
  if (options.check) return runCheck(ctx, globals);
  if (options.prompt) return printPrompt(ctx, globals);

  const model = buildModel(ctx);
  const { text, data } = renderHandoff(ctx, model);
  ctx.writeText(ctx.paths.handoffMd, text);
  ctx.writeJson(ctx.paths.handoffJson, data);
  const lines = countLines(text);
  if (globals.json) {
    process.stdout.write(JSON.stringify(data) + '\n');
    return 0;
  }
  process.stdout.write('已生成 HANDOFF.md（' + lines + ' 行 / 上限 ' + handoffMaxLines(ctx) + '，token ≈ ' + tokenEstimate(text) + '）与 HANDOFF.json\n');
  process.stdout.write('下一步：把 §0 粘给新会话；metaf handoff --check 校验；提交 HANDOFF.md。\n');
  return 0;
}

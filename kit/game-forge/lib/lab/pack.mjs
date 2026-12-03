import { isAbsolute, join, relative, resolve } from 'node:path';

import { validationError } from './errors.mjs';
import { extractConstraints, extractSection } from './handoff.mjs';
import { estimateTokens } from './token.mjs';
import { listFilesMatching, readText, stripRepoPrefix, toPosix, uniqueStrings, writeText } from './util.mjs';

export const PACK_MAX_LINES = 120;
export const PACK_HEADINGS = [
  '## 目标 / 角色 / 写域 / 依赖',
  '## 约束',
  '## 验收标准',
  '## 接手摘要',
  '## 文件大纲',
  '## 契约摘要',
  '## 验证命令',
  '## 报告格式',
  '## 生成信息',
];

const CODE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.jsx', '.tsx', '.json', '.css', '.html']);

function isCodeFile(rel) {
  const dot = rel.lastIndexOf('.');
  return dot !== -1 && CODE_EXTENSIONS.has(rel.slice(dot).toLowerCase());
}

function lineCount(text) {
  return text.length === 0 ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

function collectExports(text) {
  const names = [];
  const patterns = [
    [/^\s*export\s+(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm, 'function'],
    [/^\s*export\s+(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/gm, 'class'],
    [/^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm, 'const'],
    [/^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm, 'function'],
    [/^\s*class\s+([A-Za-z_$][\w$]*)/gm, 'class'],
  ];
  const seen = new Set();
  for (const [regex, kind] of patterns) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(text)) !== null) {
      const label = `${kind} ${match[1]}`;
      if (seen.has(label)) continue;
      seen.add(label);
      names.push(label);
      if (names.length >= 6) return names;
    }
  }
  const namedExports = /^\s*export\s*\{([^}]*)\}/gm;
  let named;
  while ((named = namedExports.exec(text)) !== null && names.length < 6) {
    for (const part of named[1].split(',')) {
      const cleaned = part.trim().split(/\s+as\s+/)[0].trim();
      if (!cleaned) continue;
      const label = `export ${cleaned}`;
      if (seen.has(label)) continue;
      seen.add(label);
      names.push(label);
      if (names.length >= 6) break;
    }
  }
  return names;
}

function outlineFile(ctx, rel) {
  if (!isCodeFile(rel)) return `- ${rel}`;
  const abs = join(ctx.root, rel);
  const text = readText(abs, null);
  if (text === null) return `- ${rel}（文件缺失）`;
  if (Buffer.byteLength(text, 'utf8') > 200_000) return `- ${rel}（>200KB，跳过）`;
  const names = collectExports(text);
  if (names.length === 0) return `- ${rel}（${lineCount(text)} 行，无顶层导出）`;
  return `- ${rel}：${names.join('、')}`;
}

export function normalizeScopes(ctx, scope) {
  const repoName = ctx.config?.name;
  return uniqueStrings(scope ?? []).map((item) => stripRepoPrefix(item, repoName));
}

export function outlineScope(ctx, scope, limit = 20) {
  const patterns = normalizeScopes(ctx, scope);
  if (patterns.length === 0) return { lines: ['- 未指定写域：按 Lead 指示，或先在任务卡补 scope。'], files: [], total: 0 };
  const files = listFilesMatching(ctx.root, patterns);
  const lines = files.slice(0, limit).map((rel) => outlineFile(ctx, rel));
  if (files.length > limit) lines.push(`- 其余 ${files.length - limit} 个文件省略（共 ${files.length} 个）`);
  if (files.length === 0) lines.push(`- 写域内暂无可枚举文件（scope：${patterns.join('、')}）`);
  return { lines, files, total: files.length };
}

function handoffSummaryLines(ctx) {
  const markdown = readText(join(ctx.root, 'HANDOFF.md'), null);
  if (markdown) {
    const lines = [];
    for (const heading of ['## 1. 状态一句话', '## 2. 目标与下一步']) {
      const section = extractSection(markdown, heading);
      if (!section) continue;
      section.slice(1).forEach((line) => {
        if (!line || line.startsWith('###')) return;
        lines.push(line);
      });
    }
    if (lines.length > 0) return lines.slice(0, 15);
  }
  const fallback = [`- 阶段：${ctx.state.phase}`];
  for (const goal of (ctx.state.goals ?? []).filter((item) => item.status === 'active').slice(0, 3)) {
    fallback.push(`- 目标：${goal.id} ${goal.title}（${goal.status}）`);
  }
  for (const action of (ctx.state.nextActions ?? []).slice(0, 3)) fallback.push(`- 下一步：${action}`);
  if (fallback.length === 1) fallback.push('- 暂无目标与下一步：更新 project/state.json。');
  return fallback.slice(0, 15);
}

function cliCommandHint(ctx) {
  if (ctx.config.kind === 'toolkit') return 'node ./bin/forge.mjs';
  if (ctx.toolkit) {
    return `node ./${toPosix(relative(ctx.root, join(ctx.toolkit.root, 'bin', 'forge.mjs')))}`;
  }
  return 'npm run forge --';
}

function verificationLines(ctx) {
  const lines = [];
  const health = ctx.config.health ?? {};
  for (const key of Object.keys(health).sort()) {
    lines.push(`- ${key}：${health[key]}`);
  }
  lines.push(`- 交接自检：${cliCommandHint(ctx)} handoff --check`);
  if (lines.length === 1) lines.unshift('- 未在 config.health 配置验证命令：至少运行 npm test 与手测。');
  return lines;
}

function contractsLines(ctx) {
  const lines = [
    '- 任务契约：只改写域；不新增运行时依赖；Node 24；零依赖脚本优先。',
    '- 冲突处理：规格冲突以 docs/LAB_OS.md 为准；需要改契约先问 Lead。',
  ];
  const refs = [];
  if (ctx.config.kind === 'toolkit') {
    if (ctx.readText('docs/CONTRACT.md') !== null) refs.push('docs/CONTRACT.md');
    if (ctx.readText('docs/LAB_OS.md') !== null) refs.push('docs/LAB_OS.md');
    if (ctx.readText('contracts/SUMMARY.md') !== null) refs.push('contracts/SUMMARY.md');
  } else if (ctx.toolkit) {
    const base = toPosix(relative(ctx.root, ctx.toolkit.root));
    refs.push(`${base}/docs/LAB_OS.md`);
  }
  if (refs.length > 0) lines.push(`- 参考：${refs.join('、')}`);
  return lines;
}

function reportTemplate(task) {
  return JSON.stringify({ task: task.id, commits: [], files: [], evidence: [], risks: [], next: [] });
}

function buildPackLines(ctx, task, options) {
  const scope = task.scope ?? [];
  const depends = task.depends ?? [];
  const role = task.role || 'dev';
  const branch = task.branch || '（未指定，由 Lead 分配）';
  const worktree = task.worktree || '（在仓库根工作）';
  const lines = [];
  lines.push(`# TASK ${task.id} · ${task.title}`, '');

  lines.push('## 目标 / 角色 / 写域 / 依赖', '');
  lines.push(`- 目标：${task.goal || task.title}`);
  lines.push(`- 角色：${role}`);
  lines.push(`- 写域：${scope.length > 0 ? scope.join('、') : '未指定（按 Lead 指示）'}`);
  lines.push(`- 依赖：${depends.length > 0 ? depends.join('、') : '无'}`);
  lines.push(`- 分支：${branch}`);
  lines.push(`- worktree：${worktree}`);
  lines.push('');

  lines.push('## 约束', '');
  const constraints = extractConstraints(ctx.agentsText);
  if (constraints.length === 0) {
    lines.push('- 未找到 AGENTS.md 的 forge:constraints 标记块：按仓库 AGENTS.md 的通用约束执行。');
  } else {
    constraints.slice(0, 25).forEach((item) => lines.push(`- ${item}`));
  }
  lines.push('');

  lines.push('## 验收标准', '');
  const acceptance = task.acceptance ?? [];
  if (acceptance.length === 0) lines.push('- 写域内实现完成，验证命令全绿，并向 Lead 提交一行 JSON 报告。');
  else acceptance.forEach((item) => lines.push(`- ${item}`));
  lines.push('');

  lines.push('## 接手摘要', '');
  lines.push(...handoffSummaryLines(ctx), '');

  lines.push('## 文件大纲', '');
  const outline = outlineScope(ctx, scope, options.outlineLimit ?? 20);
  lines.push(...outline.lines, '');

  lines.push('## 契约摘要', '');
  lines.push(...contractsLines(ctx), '');

  lines.push('## 验证命令', '');
  lines.push(...verificationLines(ctx), '');

  lines.push('## 报告格式', '');
  lines.push('完成后向 Lead 发一行 JSON（commits/files/evidence/risks/next）：', '');
  lines.push('```', reportTemplate(task), '```', '');

  lines.push('## 生成信息', '');
  lines.push(`- task：${task.id}（${task.status}${task.owner ? ` · ${task.owner}` : ''}）`);
  lines.push(`- generatedAt：${ctx.now}`);
  lines.push('- tokenEstimate：@TOKENS@');
  lines.push('- 来源：HANDOFF.md、project/state.json、AGENTS.md、写域文件（只读，未内联源码）');
  lines.push('');
  return lines;
}

export function buildContextPack(ctx, task, options = {}) {
  const maxLines = options.maxLines ?? PACK_MAX_LINES;
  const attempts = [
    {},
    { outlineLimit: 12 },
    { outlineLimit: 6 },
    { outlineLimit: 0, summaryLimit: 8 },
  ];
  let lines = null;
  for (const attempt of attempts) {
    lines = buildPackLines(ctx, task, attempt);
    if (lines.length <= maxLines) break;
  }
  // 填充 token 估算占位
  let tokenEstimate = 0;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const provisional = lines.map((line) => line.replace('@TOKENS@', String(tokenEstimate)));
    const next = estimateTokens(provisional.join('\n'));
    if (next === tokenEstimate) break;
    tokenEstimate = next;
  }
  const finalLines = lines.map((line) => line.replace('@TOKENS@', String(tokenEstimate)));
  while (finalLines.length > 0 && finalLines[finalLines.length - 1] === '') finalLines.pop();
  const markdown = `${finalLines.join('\n')}\n`;
  const lineTotal = finalLines.length;
  if (lineTotal > maxLines) {
    throw validationError(`Context Pack 生成后仍有 ${lineTotal} 行，超过 ${maxLines} 行上限；请精简任务验收标准或 scope。`);
  }
  return { markdown, lines: lineTotal, tokenEstimate, files: outlineScope(ctx, task.scope ?? []).files };
}

export function packPath(ctx, task, out) {
  if (out) return isAbsolute(out) ? out : resolve(ctx.root, out);
  return join(ctx.root, 'project', 'tasks', `${task.id}.context.md`);
}

export function writeContextPack(ctx, task, options = {}) {
  const built = buildContextPack(ctx, task, options);
  const target = packPath(ctx, task, options.out);
  writeText(target, built.markdown);
  return {
    ...built,
    path: target,
    relativePath: toPosix(relative(ctx.root, target)),
    spawnPrompt: buildSpawnPrompt(ctx, task, toPosix(relative(ctx.root, target))),
  };
}

export function buildSpawnPrompt(ctx, task, packRelativePath) {
  const scope = (task.scope ?? []).join('、') || '（任务卡未指定，按 Lead 指示）';
  const worktree = task.worktree || ctx.root;
  const branch = task.branch || '（由 Lead 分配）';
  return [
    `你是 ${task.role || 'dev'}（会话内队友），任务 ${task.id} · ${task.title}。`,
    `工作目录：${worktree}`,
    `分支：${branch}`,
    `开工前只读：${packRelativePath}（≤120 行任务上下文包）与 AGENTS.md；不要通读整个仓库。`,
    `写域：${scope}；不要改出写域，不 merge/push，不启动 dev server。`,
    `完成后：小步 git commit，运行 pack 的验证命令，把一行 JSON 报告发回 Lead，然后执行 ${cliCommandHint(ctx)} task close ${task.id}。`,
  ].join('\n');
}

// metaf task pack：生成项目上下文包（≤120 行）并打印 spawn prompt。
import { isAbsolute, join, relative, resolve } from 'node:path';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { CliError } from '../core/errors.mjs';
import { countLines, readText, tokenEstimate, toPosix, truncate } from '../core/util.mjs';
import {
  isoNow, loadFeedbackById, parseHandoffMarkdown, readConstraints, readHandoffMd
} from '../memory/data.mjs';

const MAX_PACK_LINES = 120;
const MAX_FILES = 20;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.metaf']);

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const source = escaped
    .replace(/\*\*\//g, '(?:.*/)?')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  return new RegExp('^' + source + '$');
}

function walkFiles(root, relativeDir = '', out = [], limit = 4000) {
  let entries;
  try {
    entries = readdirSync(join(root, relativeDir), { withFileTypes: true });
  } catch (err) {
    return out;
  }
  for (const entry of entries) {
    if (out.length >= limit) return out;
    if (entry.name.startsWith('.')) continue;
    const rel = relativeDir ? relativeDir + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkFiles(root, rel, out, limit);
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

export function expandScopeFiles(ctx, scope = []) {
  const files = new Set();
  const missing = [];
  let allFiles = null;
  for (const raw of scope) {
    const pattern = toPosix(String(raw || '').trim()).replace(/^\.\//, '');
    if (!pattern) continue;
    if (!/[*?]/.test(pattern)) {
      const abs = resolve(ctx.root, pattern);
      if (existsSync(abs) && statSync(abs).isDirectory()) {
        for (const rel of walkFiles(ctx.root, pattern.replace(/\/$/, ''))) files.add(rel);
      } else if (existsSync(abs) && statSync(abs).isFile()) {
        files.add(pattern);
      } else {
        missing.push(pattern);
      }
      continue;
    }
    if (!allFiles) allFiles = walkFiles(ctx.root);
    const regExp = globToRegExp(pattern);
    for (const rel of allFiles) {
      if (regExp.test(rel)) files.add(rel);
    }
  }
  return { files: [...files].sort(), missing };
}

function outlineLine(ctx, rel) {
  const abs = resolve(ctx.root, rel);
  const text = ctx.readText(abs, null);
  if (text == null) return '- ' + rel + '（不可读）';
  if (text.includes('\u0000')) return '- ' + rel + '（二进制，略）';
  const lines = countLines(text);
  if (/\.(md|json)$/i.test(rel)) return '- ' + rel + '（' + lines + ' 行）';
  const names = new Set();
  for (const match of text.matchAll(/export\s+(?:async\s+)?(?:const|let|var|function\*?|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
  for (const match of text.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name) names.add(name);
    }
  }
  const exportText = names.size ? '导出：' + [...names].slice(0, 6).join(', ') + (names.size > 6 ? ' …' : '') : '无 export';
  return truncate('- ' + rel + '（' + lines + ' 行）— ' + exportText, 130);
}

function handoffSummaryLines(ctx) {
  const text = readHandoffMd(ctx);
  if (!text) return ['（HANDOFF.md 不存在：先运行 node bin/metaf.mjs handoff）'];
  const parsed = parseHandoffMarkdown(text);
  const lines = [...(parsed.sections[1] ? parsed.sections[1].lines : []), ...(parsed.sections[2] ? parsed.sections[2].lines : [])]
    .filter((line) => line.trim() !== '');
  if (!lines.length) return ['（HANDOFF §1-§2 为空）'];
  return lines.slice(0, 15);
}

function feedbackLines(ctx, task) {
  const ids = Array.isArray(task.relatedFeedback) ? task.relatedFeedback : [];
  if (!ids.length) return ['（无关联反馈）'];
  const lines = [];
  for (const id of ids.slice(0, 5)) {
    const feedback = loadFeedbackById(ctx, id);
    if (!feedback) {
      lines.push('- ' + id + '（反馈文件缺失，稍后用 metaf feedback link 补登）');
      continue;
    }
    lines.push('- ' + id + ' [' + feedback.severity + '/' + feedback.status + '] ' + truncate(feedback.summary, 70) +
      (feedback.verbatim ? '：' + truncate(feedback.verbatim, 60) : ''));
  }
  return lines.slice(0, 15);
}

function contractLines(ctx, limit) {
  const lines = [];
  const keyFiles = Array.isArray(ctx.config && ctx.config.keyFiles) ? ctx.config.keyFiles : [];
  for (const entry of keyFiles.slice(0, limit)) lines.push('- ' + entry.path + ' — ' + (entry.role || ''));
  for (const doc of ['contracts/CLI.md', 'contracts/FORMATS.md']) {
    if (ctx.readText(resolve(ctx.root, doc), null) != null) lines.push('- ' + doc + ' — 契约（冻结，先读相关小节）');
  }
  return lines.length ? lines : ['（config.keyFiles 为空，先登记关键文件）'];
}

function verifyLines(ctx) {
  const health = ctx.config && ctx.config.health ? ctx.config.health : {};
  const entries = Object.entries(health);
  if (!entries.length) return ['- （config.health 为空：先登记 npm test / npm run verify）'];
  return entries.slice(0, 8).map(([name, cmd]) => '- ' + name + '：' + cmd);
}

function render(pack) {
  const lines = [];
  const addSection = (heading, sectionLines) => {
    lines.push(heading);
    lines.push(...sectionLines);
    lines.push('');
  };
  lines.push('# TASK ' + pack.task.id + ' · ' + pack.task.title);
  lines.push('');
  addSection('## 目标 / 角色 / 写域 / 依赖', pack.overview);
  addSection('## 约束（AGENTS.md 标记块原文，≤25 行）', pack.constraints);
  addSection('## 验收标准', pack.acceptance);
  addSection('## 反馈上下文（关联 feedback 的 verbatim/summary，≤15 行）', pack.feedback);
  addSection('## 接手摘要（HANDOFF §1-§2，≤15 行）', pack.handoff);
  addSection('## 文件大纲（scope 内每文件 1 行，≤20 文件）', pack.outline);
  addSection('## 契约摘要（config.keyFiles 与 docs 链接）', pack.contracts);
  addSection('## 验证命令（config.health）', pack.verify);
  addSection('## 报告格式', ['完成后报告：branch / commits / 文件清单 / 验证命令与数字 / 兼容性 / 风险与未完成；然后 metaf task close ' + pack.task.id + ' --result "..."。']);
  lines.push('## 生成信息');
  lines.push('- id：' + pack.task.id + ' · generatedAt：' + pack.generatedAt + ' · 行数：' + '{lines}' + '/120 · token ≈ {tokens}');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function trimToLimit(pack) {
  const trimmables = [pack.outline, pack.feedback, pack.handoff, pack.constraints, pack.contracts, pack.acceptance];
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const lines = render(pack);
    const lineCount = lines.length;
    const tokens = tokenEstimate(lines.join('\n'));
    const text = lines.join('\n').replace('{lines}', String(lineCount)).replace('{tokens}', String(tokens)) + '\n';
    if (lineCount <= MAX_PACK_LINES) return { text, lines: lineCount, tokens };
    const target = trimmables.find((arr, index) => arr.length > (index === 0 ? 1 : 1));
    if (!target) {
      throw new CliError('任务上下文包无法压缩到 ' + MAX_PACK_LINES + ' 行：请精简任务卡 scope/acceptance 或 project/journal（修复：减少 scope 文件或缩短验收描述）', { exitCode: 1, kind: 'validation' });
    }
    target.pop();
  }
  throw new CliError('任务上下文包压缩失败（内部错误）', { exitCode: 3, kind: 'runtime' });
}

export function buildTaskPackContent(ctx, task) {
  const constraintsBlock = readConstraints(ctx);
  const constraints = constraintsBlock.found
    ? constraintsBlock.lines.slice(0, 25)
    : ['- ' + (constraintsBlock.message || 'AGENTS.md 缺少约束块') + '（修复：运行 metaf check 查看指引）'];
  const acceptance = (Array.isArray(task.acceptance) && task.acceptance.length)
    ? task.acceptance.map((item, index) => (index + 1) + '. ' + item)
    : ['（未填写验收标准：请让 Lead 在任务卡补 acceptance）'];
  const { files } = expandScopeFiles(ctx, Array.isArray(task.scope) ? task.scope : []);
  const outline = files.length
    ? files.slice(0, MAX_FILES).map((rel) => outlineLine(ctx, rel))
    : ['（scope 内暂无可读文件；先按任务卡写域创建）'];
  const overview = [
    '- 目标：' + (task.goal || task.title),
    '- 角色：' + (task.role || '（未指定）'),
    '- 写域：' + ((task.scope && task.scope.length) ? task.scope.join(', ') : '（未指定，禁止写文件）'),
    '- 依赖：' + ((task.depends && task.depends.length) ? task.depends.join(', ') : '无'),
    '- 分支/工作树：' + (task.branch || '（未指定）') + ' · ' + (task.worktree || '（未指定）'),
    '- 状态：' + task.status + (task.owner ? '（owner：' + task.owner + '）' : '（未认领）')
  ];
  return {
    task,
    generatedAt: isoNow(),
    overview,
    constraints,
    acceptance,
    feedback: feedbackLines(ctx, task),
    handoff: handoffSummaryLines(ctx),
    outline,
    contracts: contractLines(ctx, 6),
    verify: verifyLines(ctx)
  };
}

export function spawnPrompt(ctx, task, packPath) {
  const rel = toPosix(relative(ctx.root, packPath));
  const scope = (task.scope && task.scope.length) ? task.scope.join(', ') : '（未指定）';
  return [
    '—— spawn prompt（复制给队友）——',
    '你是 ' + (task.role || '队友') + '，在 ' + (task.worktree || '（worktree 未指定）') + '（分支 ' + (task.branch || '（未指定）') + '）工作。',
    '先读 ' + rel + '（≤120 行）+ AGENTS.md + contracts/CLI.md + contracts/FORMATS.md 相关小节；不要通读仓库，只读写域相关文件。',
    '写域：' + scope + '。越界前先 send_message lead 申请；零新增依赖，中文错误信息。',
    '完成后：小步 commit；node bin/metaf.mjs check 通过；send_message lead 报告 branch/commits/文件清单/验证数字/兼容性/风险；然后 metaf task close ' + task.id + ' --result "..."。'
  ].join('\n');
}

export function buildTaskPack(ctx, task, options = {}) {
  const pack = buildTaskPackContent(ctx, task);
  const { text, lines, tokens } = trimToLimit(pack);
  const outPath = options.out
    ? (isAbsolute(options.out) ? options.out : resolve(ctx.root, options.out))
    : join(ctx.paths.tasks, task.id + '.context.md');
  ctx.writeText(outPath, text);
  const prompt = spawnPrompt(ctx, task, outPath);
  if (options.globals && options.globals.json) {
    process.stdout.write(JSON.stringify({
      schemaVersion: 1, id: task.id, path: toPosix(relative(ctx.root, outPath)),
      lines, maxLines: MAX_PACK_LINES, tokenEstimate: tokens, prompt
    }) + '\n');
    return 0;
  }
  process.stdout.write('已生成上下文包：' + toPosix(relative(ctx.root, outPath)) + '（' + lines + ' 行 / 上限 ' + MAX_PACK_LINES + '，token ≈ ' + tokens + '）\n');
  process.stdout.write('\n' + prompt + '\n');
  return 0;
}

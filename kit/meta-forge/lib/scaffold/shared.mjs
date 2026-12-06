import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { CliError, runtimeError, usageError } from '../core/errors.mjs';
import { localIso, readJson, readText, toPosix, writeJson, writeText } from '../core/util.mjs';

// 目标项目 kind 与模板目录一一对应（toolbox 为旧值，归一到 toolkit）。
export const INIT_KINDS = ['generic', 'game', 'app', 'lib', 'research', 'toolkit', 'qianxing'];
export const KIND_LABELS = {
  generic: '通用项目',
  game: '游戏',
  app: '应用/服务',
  lib: '库/SDK',
  research: '研究/实验',
  toolkit: '工具套件',
  toolbox: '工具套件',
  qianxing: '千星奇域游戏'
};

// vendored kit 的受管目录（升级/清单只覆盖这些）。
export const KIT_ENTRIES = ['bin', 'lib', 'VERSION', 'templates'];

// vendored 模式下目标仓库 package.json 注入的脚本。
export const METAF_SCRIPTS = {
  metaf: 'node metaf/bin/metaf.mjs',
  'metaf:status': 'node metaf/bin/metaf.mjs status',
  'metaf:handoff': 'node metaf/bin/metaf.mjs handoff',
  'metaf:retro': 'node metaf/bin/metaf.mjs retro',
  'metaf:task': 'node metaf/bin/metaf.mjs task',
  'metaf:feedback': 'node metaf/bin/metaf.mjs feedback',
  'metaf:check': 'node metaf/bin/metaf.mjs check',
  'metaf:lab': 'node metaf/bin/metaf.mjs lab',
  'metaf:metrics': 'node metaf/bin/metaf.mjs metrics',
  'metaf:doctor': 'node metaf/bin/metaf.mjs doctor'
};

// AGENTS.md 约束块内容（不含标记行，≤25 行）。
export const CONSTRAINTS_LINES = [
  '团队模式：一个会话 = Lead + 按需创建的队友；Lead 负责架构/契约/集成/验收/沟通，执行交给队友。',
  '写域隔离：每个队友一个写域、一张任务卡、一个 worktree；跨域需求先消息 Lead，不自行越界。',
  '快速迭代：每个提交可运行；小步合并；先证据（测试/截图/数据）再说话。',
  '反馈闭环：用户/玩家反馈落 project/feedback/ 并关联任务/复盘。',
  '上下文纪律：下次要用的信息必须进 project/、契约或测试；队友只拿任务卡和上下文包。',
  '兼容红线：不破坏既有格式与语义；新增字段一律可选。',
  '交接：用户说"生成 handoff"或上下文接近上限时运行 npm run metaf:handoff。'
];

export function nowLocalIso() {
  return localIso(new Date());
}

export function isInside(parent, child) {
  const rel = relative(resolve(parent), resolve(child)); // 跨盘时是绝对路径；`..foo` 是真子目录
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
}

// 从 start 向上查找安装了 vendored kit 的项目根（.metaf/config.json）。
export function findInstallRoot(start) {
  let dir = resolve(start || process.cwd());
  for (;;) {
    if (existsSync(join(dir, '.metaf', 'config.json')) || existsSync(join(dir, 'metaf', 'bin', 'metaf.mjs'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// 校验 kit 源目录完整性；不完整抛运行时错误（exit 3）。
export function assertKitSource(kitRoot, options = {}) {
  const requireTemplates = options.requireTemplates !== false;
  if (!kitRoot || !existsSync(kitRoot)) {
    throw runtimeError('找不到 MetaForge kit 源目录（修复：确认在 MetaForge 仓库内运行，或加 --source <meta-forge 路径>）');
  }
  const missing = [];
  for (const rel of ['bin/metaf.mjs', 'lib/core/util.mjs', 'VERSION']) {
    if (!existsSync(join(kitRoot, rel))) missing.push(rel);
  }
  if (requireTemplates) {
    for (const rel of ['templates/_shared', 'templates/generic']) {
      if (!existsSync(join(kitRoot, rel))) missing.push((rel + '/').replace(/\/$/, '/'));
    }
  }
  if (missing.length) {
    throw runtimeError('kit 源不完整，缺少：' + missing.join('、') + '（修复：在完整 MetaForge 仓库运行，或 git checkout 后重试）');
  }
  return kitRoot;
}

export function kitVersionOf(kitRoot) {
  const text = readText(join(kitRoot, 'VERSION'), null);
  return text ? text.trim() : null;
}

// 把模板变量渲染进文本；未知变量视为模板缺陷（防止把 {{x}} 漏进目标仓库）。
export function renderTemplate(text, vars, label = '模板') {
  const unknown = [];
  const rendered = String(text).replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) return String(vars[key] == null ? '' : vars[key]);
    unknown.push(key);
    return match;
  });
  if (unknown.length) {
    throw runtimeError('模板变量未定义：' + [...new Set(unknown)].map((key) => '{{' + key + '}}').join('、') + '（文件：' + label + '）');
  }
  return rendered;
}

export function renderRelativePath(relPath, vars, label = '模板路径') {
  const parts = String(relPath).split('/').map((segment) => renderTemplate(segment, vars, label + '#' + segment));
  return parts.join('/');
}

export function slugifyName(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '') || 'app';
}

export function isValidName(value) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(value || ''));
}

// 递归列文件（含隐藏文件，跳过 .git / node_modules）。
export function walkFiles(root, options = {}) {
  const skip = new Set(options.skipDirs || ['.git', 'node_modules']);
  const out = [];
  if (!root || !existsSync(root)) return out;
  const visit = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      return;
    }
    for (const entry of entries) {
      if (skip.has(entry.name)) continue;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) visit(abs);
      else if (entry.isFile()) out.push(abs);
    }
  };
  visit(root);
  return out.sort();
}

export function makeVars(input = {}) {
  const kind = input.kind || 'generic';
  const adapter = input.adapter || kind;
  const now = new Date();
  const date = localIso(now).slice(0, 10);
  return {
    name: input.name || '项目',
    slug: input.slug || slugifyName(input.name || 'app'),
    kind,
    adapter,
    kindLabel: KIND_LABELS[kind] || KIND_LABELS[adapter] || '项目',
    kitVersion: input.kitVersion || '0.0.0',
    generatedAt: input.generatedAt || localIso(now),
    date,
    dateCompact: date.replace(/-/g, ''),
    phase: input.phase || '初始化',
    gitInfo: input.gitInfo || '未初始化 git',
    acceptanceSummary: input.acceptanceSummary || '验收命令（见 project/config.json）',
    sourcePath: input.sourcePath || ''
  };
}

// 复制一个模板目录到目标目录，返回 created/skipped（相对目标根的路径）。
export function copyTemplateDir(sourceDir, targetDir, vars, options = {}) {
  const result = { created: [], skipped: [] };
  if (!existsSync(sourceDir)) return result;
  for (const abs of walkFiles(sourceDir)) {
    const relRaw = toPosix(relative(sourceDir, abs));
    const rel = renderRelativePath(relRaw, vars, relRaw);
    const out = join(targetDir, rel.split('/').join('/'));
    if (options.skipExisting && existsSync(out)) {
      result.skipped.push(rel);
      continue;
    }
    const text = readFileSync(abs, 'utf8');
    writeText(out, renderTemplate(text, vars, relRaw));
    result.created.push(rel);
  }
  return result;
}

// 先 _shared 再 kind（kind 覆盖同名文件，如 project/config.json）。
export function copyTemplateLayer(kitRoot, kind, targetDir, vars, options = {}) {
  const created = [];
  const skipped = [];
  const dirs = [join(kitRoot, 'templates', '_shared'), join(kitRoot, 'templates', kind)];
  for (const dir of dirs) {
    const part = copyTemplateDir(dir, targetDir, vars, options);
    created.push(...part.created);
    skipped.push(...part.skipped);
  }
  return { created, skipped };
}

// 复制 vendored kit（bin/lib/VERSION/templates），字节级复制，不渲染。
export function copyKit(kitRoot, metaDir, options = {}) {
  const result = { copied: [], skipped: [] };
  for (const entry of KIT_ENTRIES) {
    const source = join(kitRoot, entry);
    if (!existsSync(source)) continue;
    const sourceFiles = statSync(source).isDirectory() ? walkFiles(source) : [source];
    for (const abs of sourceFiles) {
      const rel = toPosix(relative(kitRoot, abs));
      const out = join(metaDir, rel.split('/').join('/'));
      if (options.skipExisting && existsSync(out)) {
        result.skipped.push(rel);
        continue;
      }
      mkdirSync(dirname(out), { recursive: true });
      copyFileSync(abs, out);
      result.copied.push(rel);
    }
  }
  return result;
}

export function sha256FileHex(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

// 生成 .metaf/manifest.json：{schemaVersion:1, files:{相对路径: sha256}}。
export function buildManifest(metaDir) {
  const files = {};
  for (const abs of walkFiles(metaDir)) {
    files[toPosix(relative(metaDir, abs))] = sha256FileHex(abs);
  }
  const sorted = {};
  for (const key of Object.keys(files).sort()) sorted[key] = files[key];
  return { schemaVersion: 1, files: sorted };
}

export function readMetafConfig(root) {
  return readJson(join(root, '.metaf', 'config.json'), null);
}

export function readManifest(root) {
  return readJson(join(root, '.metaf', 'manifest.json'), null);
}

export function writeMetafMeta(root, input) {
  const installedAt = input.installedAt || nowLocalIso();
  const config = {
    schemaVersion: 1,
    kitVersion: input.kitVersion,
    installedAt,
    sourcePath: toPosix(resolve(input.sourcePath || '')),
    template: input.template || null,
    manifestVersion: 1
  };
  writeJson(join(root, '.metaf', 'config.json'), config);
  const manifest = input.manifest || buildManifest(join(root, 'metaf'));
  writeJson(join(root, '.metaf', 'manifest.json'), manifest);
  return { config, manifest };
}

export function readPackageJson(file) {
  const text = readText(file, null);
  if (text == null) return { exists: false, value: null, invalid: false };
  try {
    return { exists: true, value: JSON.parse(text), invalid: false };
  } catch (err) {
    return { exists: true, value: null, invalid: true, error: err.message };
  }
}

// 注入 metaf:* 脚本。overwrite=true 时覆盖冲突值（init 语义），false 只补缺失（adopt 语义）。
export function mergeMetafScripts(pkg, options = {}) {
  const overwrite = options.overwrite !== false;
  const next = { ...(pkg || {}) };
  const scripts = { ...(next.scripts || {}) };
  const added = [];
  const changed = [];
  const kept = [];
  for (const [name, command] of Object.entries(METAF_SCRIPTS)) {
    if (scripts[name] === undefined) {
      scripts[name] = command;
      added.push(name);
    } else if (scripts[name] === command) {
      continue;
    } else if (overwrite) {
      scripts[name] = command;
      changed.push(name);
    } else {
      kept.push(name);
    }
  }
  const sorted = {};
  for (const key of Object.keys(scripts).sort()) sorted[key] = scripts[key];
  next.scripts = sorted;
  return { pkg: next, added, changed, kept };
}

export function constraintsBlock() {
  return ['<!-- forge:constraints:start -->', ...CONSTRAINTS_LINES.map((line) => '- ' + line), '<!-- forge:constraints:end -->'].join('\n');
}

export function hasConstraintsBlock(text) {
  return String(text || '').includes('<!-- forge:constraints:start -->') && String(text || '').includes('<!-- forge:constraints:end -->');
}

export function appendConstraintsBlock(text) {
  const source = String(text || '');
  if (hasConstraintsBlock(source)) return source;
  const base = source.replace(/\s+$/, '');
  const block = '## MetaForge 协作约束（metaf adopt 追加）\n\n' + constraintsBlock();
  return (base ? base + '\n\n' : '') + block + '\n';
}

export function ensureProjectDirs(root) {
  const dirs = [
    'project/tasks',
    'project/retro',
    'project/feedback',
    'project/journal',
    'project/decisions',
    'project/metrics',
    'docs',
    'metrics'
  ];
  for (const rel of dirs) mkdirSync(join(root, rel), { recursive: true });
}

export function readTemplateText(kitRoot, rel) {
  const file = join(kitRoot, 'templates', rel.split('/').join('/'));
  const text = readText(file, null);
  if (text == null) throw runtimeError('模板缺失：templates/' + rel + '（修复：确认 kit 源完整）');
  return text;
}

export function renderTemplateFile(kitRoot, rel, vars) {
  return renderTemplate(readTemplateText(kitRoot, rel), vars, 'templates/' + rel);
}

export function templateKindFor(kind) {
  return INIT_KINDS.includes(kind) ? kind : (kind === 'toolbox' ? 'toolkit' : 'generic');
}

export function compareVersions(a, b) {
  const parse = (value) => String(value || '0').split('.').map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const l = left[i] || 0;
    const r = right[i] || 0;
    if (l > r) return 1;
    if (l < r) return -1;
  }
  return 0;
}

export function joinLimited(items, max = 8) {
  const list = items.slice(0, max).map((item) => String(item));
  return list.join('、') + (items.length > max ? ' 等 ' + items.length + ' 项' : '');
}

export function cliErrorFromUsage(message) {
  return usageError(message);
}

export function assert(condition, message) {
  if (!condition) throw new CliError(message, { exitCode: 3, kind: 'runtime' });
}

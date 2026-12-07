#!/usr/bin/env node
// tools/build.mjs — 生产构建模板：零依赖按清单复制到 .releases/v-<ts>-<short>/，写 build.json 并校验必备文件。
// 配置见 tools/deploy.config.json；构建产物供 deploy 原子切换 / lan-server 静态服务使用。
//
// 用法:
//   node tools/build.mjs [--config tools/deploy.config.json] [--out <目录>] [--dry-run] [--json] [--help]
//
// 退出码: 0 成功；1 配置/源文件/复制/校验失败（中文说明）。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { copyTree } from './lib/copy-tree.mjs';

const HELP = [
  'build — 生产构建模板（零依赖、按清单复制、写 build.json）',
  '',
  '用法: node tools/build.mjs [选项]',
  '',
  '选项:',
  '  --config <path>  部署配置（默认 tools/deploy.config.json）',
  '  --out <dir>      构建输出目录（默认 .releases/v-<时间戳>-<短 commit>）',
  '  --dry-run        只校验源文件与清单，不复制',
  '  --json           输出稳定 JSON 结构',
  '  --help           显示本帮助',
  '',
  '配置字段（tools/deploy.config.json）:',
  '  name / version / versionFrom  构建信息；versionFrom 默认 package.json',
  '  dist / releases                deploy 的 dist 与版本目录（默认 dist / .releases）',
  '  files[]                        要复制的文件或目录（相对仓库根）',
  '  required[]                     构建后必须存在的文件（相对输出目录）',
  '  entry                          入口文件（默认 index.html）',
  '  rewrites[]                     [{ file, from, to }] 构建后字符串替换（如 importmap 路径）',
  '  health { enabled, path, timeoutMs }  deploy 健康检查（默认 /__health）',
  '  keep                           保留旧版本数（默认 2）',
].join('\n');

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

function parseArgs(argv) {
  const options = { config: 'tools/deploy.config.json', out: null, dryRun: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--dry-run') { options.dryRun = true; continue; }
    if (arg === '--json') { options.json = true; continue; }
    if (arg === '--config' || arg === '--out') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) fail(arg + ' 需要一个路径');
      if (arg === '--config') options.config = value;
      else options.out = value;
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    fail('多余的参数：' + arg + '（build 不需要位置参数）');
  }
  return options;
}

function loadConfig(configPath) {
  const absolute = resolve(configPath);
  if (!existsSync(absolute)) {
    fail('找不到部署配置：' + absolute + '（默认 tools/deploy.config.json；可从模板复制）');
  }
  let config;
  try {
    config = JSON.parse(readFileSync(absolute, 'utf8'));
  } catch (error) {
    fail('部署配置不是合法 JSON：' + absolute + '（' + ((error && error.message) || error) + '）');
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) fail('部署配置顶层必须是 JSON 对象：' + absolute);
  if (!Array.isArray(config.files) || config.files.length === 0) fail('部署配置缺少 files 数组：' + absolute + '（要复制的文件/目录清单）');
  const root = resolve(dirname(absolute), '..');
  const normalized = {
    schemaVersion: config.schemaVersion === 1 ? 1 : 1,
    name: typeof config.name === 'string' && config.name ? config.name : 'my-game',
    version: typeof config.version === 'string' ? config.version : null,
    versionFrom: config.versionFrom === false ? false : (config.versionFrom || 'package.json'),
    dist: config.dist || 'dist',
    releases: config.releases || '.releases',
    entry: config.entry || 'index.html',
    keep: Number.isInteger(config.keep) && config.keep > 0 ? config.keep : 2,
    files: config.files.map(String),
    required: Array.isArray(config.required) ? config.required.map(String) : [],
    rewrites: Array.isArray(config.rewrites) ? config.rewrites : [],
    health: Object.assign({ enabled: true, path: '/__health', timeoutMs: 5000 }, config.health || {}),
  };
  return { config: normalized, root, configPath: absolute };
}

function pad(value, width) {
  return String(value).padStart(width || 2, '0');
}

function releaseStamp(date) {
  const now = date || new Date();
  return String(now.getUTCFullYear()) + pad(now.getUTCMonth() + 1) + pad(now.getUTCDate())
    + '-' + pad(now.getUTCHours()) + pad(now.getUTCMinutes()) + pad(now.getUTCSeconds())
    + String(now.getUTCMilliseconds()).padStart(3, '0');
}

function gitShort(root) {
  const result = spawnSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
  if (!result.error && result.status === 0 && result.stdout && result.stdout.trim()) return result.stdout.trim();
  return 'local';
}

function readVersion(root, config) {
  if (config.version) return config.version;
  if (config.versionFrom === false) return '0.0.0';
  try {
    const pkg = JSON.parse(readFileSync(resolve(root, config.versionFrom), 'utf8'));
    if (pkg && typeof pkg.version === 'string' && pkg.version) return pkg.version;
  } catch (error) {
    // 没有 package.json 也能构建：版本退回 0.0.0
  }
  return '0.0.0';
}

function uniqueOut(baseOut) {
  let out = baseOut;
  let index = 2;
  while (existsSync(out)) {
    out = baseOut + '-' + index;
    index += 1;
  }
  return out;
}

function listMissing(root, config) {
  const missing = [];
  for (const entry of config.files) {
    const source = resolve(root, entry);
    if (!existsSync(source)) missing.push({ from: entry, path: source });
  }
  return missing;
}

function applyRewrites(outDir, config) {
  const applied = [];
  const warnings = [];
  for (const rewrite of config.rewrites) {
    if (!rewrite || typeof rewrite !== 'object' || !rewrite.file || typeof rewrite.from !== 'string' || typeof rewrite.to !== 'string') {
      warnings.push('忽略非法 rewrites 条目：' + JSON.stringify(rewrite));
      continue;
    }
    const target = resolve(outDir, rewrite.file);
    if (!existsSync(target)) {
      warnings.push('rewrites 目标不存在：' + rewrite.file);
      continue;
    }
    const text = readFileSync(target, 'utf8');
    if (!text.includes(rewrite.from)) {
      warnings.push('rewrites 未命中：' + rewrite.file + ' 里没有 ' + JSON.stringify(rewrite.from));
      continue;
    }
    writeFileSync(target, text.split(rewrite.from).join(rewrite.to), 'utf8');
    applied.push({ file: rewrite.file, from: rewrite.from, to: rewrite.to });
  }
  return { applied, warnings };
}

function build(options) {
  const loaded = loadConfig(options.config);
  const config = loaded.config;
  const root = loaded.root;
  const version = readVersion(root, config);
  const short = gitShort(root);
  const stamp = releaseStamp(new Date());
  const releasesDir = resolve(root, config.releases);
  const defaultOut = join(releasesDir, 'v-' + stamp + '-' + short);
  const out = options.out ? resolve(root, options.out) : uniqueOut(defaultOut);
  const missing = listMissing(root, config);
  const plan = {
    ok: missing.length === 0,
    dryRun: options.dryRun,
    config: loaded.configPath,
    root,
    out,
    name: config.name,
    version,
    short,
    entry: config.entry,
    files: config.files.map((entry) => ({ from: entry, to: entry })),
    required: config.required,
    rewrites: config.rewrites.length,
    missing: missing.map((entry) => ({ from: entry.from, path: entry.path })),
    builtAt: new Date().toISOString(),
  };
  if (missing.length > 0) {
    fail('缺少构建源文件/目录：\n' + missing.map((entry) => '  - ' + entry.from + '（' + entry.path + '）').join('\n')
      + '\n提示：检查 tools/deploy.config.json 的 files 清单，或补齐文件后再构建。');
  }
  if (options.dryRun) {
    plan.warnings = [];
    return plan;
  }

  try {
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    for (const entry of config.files) {
      const source = resolve(root, entry);
      const target = join(out, entry);
      mkdirSync(dirname(target), { recursive: true });
      copyTree(source, target);
    }
  } catch (error) {
    fail('复制构建文件失败：' + ((error && error.message) || error) + '（输出：' + out + '）');
  }

  const missingRequired = config.required.filter((entry) => !existsSync(join(out, entry)));
  if (missingRequired.length > 0) {
    fail('构建产物缺少必需文件：\n' + missingRequired.map((entry) => '  - ' + entry).join('\n')
      + '\n提示：检查 tools/deploy.config.json 的 required 清单与 files 是否覆盖。');
  }

  const rewriteResult = applyRewrites(out, config);
  const buildInfo = {
    schemaVersion: 1,
    generator: 'game-forge templates/game/tools/build.mjs',
    name: config.name,
    version,
    entry: config.entry,
    builtAt: new Date().toISOString(),
    stamp,
    commit: short,
    files: config.files,
    required: config.required,
    rewrites: rewriteResult.applied,
  };
  writeFileSync(join(out, 'build.json'), JSON.stringify(buildInfo, null, 2) + '\n', 'utf8');
  plan.warnings = rewriteResult.warnings;
  plan.written = relative(root, out);
  return plan;
}

function renderHuman(report) {
  const lines = [];
  if (report.dryRun) {
    lines.push('构建预检（--dry-run）：未复制任何文件。');
    lines.push('  仓库根：' + report.root);
    lines.push('  计划输出：' + report.out);
    lines.push('  名称/版本：' + report.name + ' · ' + report.version + ' · ' + report.short);
    lines.push('  复制清单（' + report.files.length + ' 项）：' + report.files.map((entry) => entry.from).join(', '));
    if (report.required.length > 0) lines.push('  必须文件：' + report.required.join(', '));
    lines.push('  源文件齐全，可以正式构建。');
    return lines.join('\n');
  }
  lines.push('构建完成：' + report.written);
  lines.push('  名称/版本：' + report.name + ' · ' + report.version + ' · ' + report.short);
  lines.push('  复制清单（' + report.files.length + ' 项）：' + report.files.map((entry) => entry.from).join(', '));
  lines.push('  入口：' + report.entry + ' · 构建信息：build.json');
  if (report.warnings.length > 0) {
    lines.push('  WARN：');
    for (const warning of report.warnings) lines.push('    ! ' + warning);
  }
  return lines.join('\n');
}

function main(argv) {
  const wantsJson = argv.includes('--json');
  try {
    const options = parseArgs(argv);
    if (options.help) {
      console.log(HELP);
      return 0;
    }
    const report = build(options);
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else console.log(renderHuman(report));
    return report.ok ? 0 : 1;
  } catch (error) {
    const message = error instanceof CliError ? error.message : ((error && error.message) || String(error));
    console.error('[build] 错误：' + message);
    if (wantsJson) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    return 1;
  }
}

process.exit(main(process.argv.slice(2)));

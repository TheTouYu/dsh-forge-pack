#!/usr/bin/env node
// tools/story-check.mjs — 剧情数据校验门禁（零依赖）：
// 扫描 src/content/story*.js|.json（或 --file）→ validateStoryScript + 叙事资产引用检查。
//
// 用法:
//   node tools/story-check.mjs [--file <path>]... [--dir src/content] [--assets <atlas.json|dir>]
//                              [--strict-assets] [--json] [--help]
//
// 说明:
//   - 默认在工作目录的 src/content 下找 story*.js / story*.mjs / story*.json；
//   - 资产检查读 atlas.json 的 frames/images/audio 键；找不到 atlas 时跳过（不阻断）；
//   - 结构错误或 --strict-assets 下的资产缺失 -> 退出码 1；warning 不阻断。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { importKit } from './lib/kit-deps.mjs';
const {
  validateStoryScript,
  collectStoryAssetRefs,
  summarizeStory,
} = await importKit('engine/story/script.js');

const HELP = [
  'story-check — 剧情数据校验门禁（story schema + 引用资产）',
  '',
  '用法: node tools/story-check.mjs [选项]',
  '',
  '选项:',
  '  --file <path>     校验指定剧本（可重复；.js/.mjs 动态 import，.json 解析）',
  '  --dir <dir>       扫描目录（默认 src/content）',
  '  --assets <path>   atlas.json 或其目录（默认 assets/dist/atlas.json，缺失则跳过资产检查）',
  '  --strict-assets   资产缺失也算 error（默认 warning）',
  '  --json            输出稳定 JSON',
  '  --help            显示本帮助',
  '',
  '退出码: 0 通过；1 schema/引用/资产(strict) 错误或读文件失败。',
].join('\n');

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

function parseArgs(argv) {
  const options = { files: [], dir: null, assets: null, strictAssets: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--json') {
      options.json = true;
      continue;
    }
    if (arg === '--strict-assets') {
      options.strictAssets = true;
      continue;
    }
    if (arg === '--file' || arg === '--dir' || arg === '--assets') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) fail(arg + ' 需要一个值');
      if (arg === '--file') options.files.push(value);
      else if (arg === '--dir') options.dir = value;
      else options.assets = value;
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    fail('多余的参数：' + arg);
  }
  return options;
}

function loadAtlas(assetsOption, cwd) {
  let path = null;
  if (assetsOption) {
    const resolved = resolve(cwd, assetsOption);
    if (!existsSync(resolved)) fail('找不到资产清单：' + resolved);
    if (statSync(resolved).isDirectory()) {
      const candidates = [join(resolved, 'atlas.json'), join(resolved, 'dist', 'atlas.json')];
      path = candidates.find((candidate) => existsSync(candidate)) || null;
      if (!path) fail('目录里没有 atlas.json：' + resolved);
    } else {
      path = resolved;
    }
  } else {
    const candidate = join(cwd, 'assets', 'dist', 'atlas.json');
    if (existsSync(candidate)) path = candidate;
  }
  if (!path) return { path: null, assets: null };
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    fail('atlas.json 解析失败：' + ((error && error.message) || error));
  }
  const images = new Set([
    ...Object.keys(manifest.frames || {}),
    ...Object.keys(manifest.images || {}),
  ]);
  const audio = new Set(Object.keys(manifest.audio || {}));
  return { path, assets: { images, audio } };
}

function defaultFiles(cwd, dirOption) {
  const dir = resolve(cwd, dirOption || 'src/content');
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir)
    .filter((name) => /^story.*\.(js|mjs|json)$/.test(name))
    .sort()
    .map((name) => join(dir, name));
}

function pickStory(moduleValue) {
  if (moduleValue && typeof moduleValue === 'object') {
    if (Array.isArray(moduleValue.scenes)) return moduleValue;
    if (moduleValue.default && Array.isArray(moduleValue.default.scenes)) return moduleValue.default;
    for (const value of Object.values(moduleValue)) {
      if (value && typeof value === 'object' && Array.isArray(value.scenes)) return value;
    }
  }
  return null;
}

async function loadStoryFile(file) {
  if (/\.json$/i.test(file)) {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      fail('JSON 解析失败 ' + file + '：' + ((error && error.message) || error));
    }
  }
  try {
    const moduleValue = await import(pathToFileURL(file).href);
    const story = pickStory(moduleValue);
    if (!story) fail('文件没有导出含 scenes[] 的剧本对象：' + file);
    return story;
  } catch (error) {
    if (error instanceof CliError) throw error;
    fail('加载剧本失败 ' + file + '：' + ((error && error.message) || error));
  }
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(HELP);
    return 0;
  }
  const cwd = process.cwd();
  const files = options.files.length > 0
    ? options.files.map((file) => resolve(cwd, file))
    : defaultFiles(cwd, options.dir);
  if (files.length === 0) {
    fail('没有找到剧本：在 ' + resolve(cwd, options.dir || 'src/content') + ' 放 story*.js/.json，或用 --file 指定');
  }
  const atlas = loadAtlas(options.assets, cwd);
  const results = [];
  for (const file of files) {
    if (!existsSync(file) || !statSync(file).isFile()) fail('找不到剧本文件：' + file);
    const story = await loadStoryFile(file);
    const report = validateStoryScript(story, {
      assets: atlas.assets,
      strictAssets: options.strictAssets,
    });
    const summary = summarizeStory(story);
    const refs = collectStoryAssetRefs(story);
    results.push({
      file,
      relative: relative(cwd, file),
      ok: report.ok,
      errors: report.errors,
      warnings: report.warnings,
      sceneCount: summary.scenes,
      beatCount: summary.beats,
      dialogueLines: summary.dialogueLines,
      estimatedMs: summary.estimatedMs,
      beatTypes: Object.keys(summary.byType).sort(),
      assetRefs: refs,
    });
  }
  const report = {
    tool: 'story-check',
    schemaVersion: 1,
    ok: results.every((result) => result.ok),
    assets: atlas.path,
    assetCheck: !!atlas.assets,
    strictAssets: options.strictAssets,
    files: results,
    summary: {
      files: results.length,
      okFiles: results.filter((result) => result.ok).length,
      errors: results.reduce((sum, result) => sum + result.errors.length, 0),
      warnings: results.reduce((sum, result) => sum + result.warnings.length, 0),
    },
  };
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('[story] story-check · ' + results.length + ' 个剧本 · 资产检查 ' + (atlas.path || '跳过（无 atlas.json）'));
    for (const result of results) {
      console.log('[story] ' + result.relative + ': ' + (result.ok ? 'ok' : 'FAIL') + ' · 场景 ' + result.sceneCount + ' · 节拍 ' + result.beatCount + ' · 台词 ' + result.dialogueLines + ' · 预估 ' + Math.round(result.estimatedMs / 1000) + 's');
      for (const error of result.errors) console.log('[story]   x ' + error.path + '：' + error.message);
      for (const warning of result.warnings) console.log('[story]   ! ' + warning.path + '：' + warning.message);
    }
    console.log('[story] 汇总: ' + report.summary.okFiles + '/' + report.summary.files + ' 通过 · errors ' + report.summary.errors + ' · warnings ' + report.summary.warnings);
  }
  return report.ok ? 0 : 1;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  const message = error && error.message ? error.message : String(error);
  console.error('[story] 失败：' + message);
  process.exitCode = 1;
}

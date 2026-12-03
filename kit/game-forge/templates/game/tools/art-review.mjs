#!/usr/bin/env node
// tools/art-review.mjs — 生成图审核门禁：尺寸/越界、空格、去背残色、格线、色板一致性、最小可辨识尺寸。
//
// 用法:
//   node tools/art-review.mjs [--plan tools/art-plan.json] [--root <项目根>]
//                             [--bible docs/ART-BIBLE.md] [--palette "#rrggbb,#..."|--no-palette]
//                             [--allow-missing] [--json] [--help]
//
// 说明:
//   - 按 art-plan.json 的 output 路径读取生成图，用对应 sheetSpec 审核；
//   - 色板默认从 ART-BIBLE.md 里的 #rrggbb 色值提取（没有则不校验色板一致性）；
//   - errors 阻塞进入切图/交付；warnings 必须人工看过再决定；
//   - 退出码: 0 全部图无 error；1 有 error/缺图（--allow-missing 时缺图只 warning）；2 参数错误。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

class CliError extends Error {}

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const { importKit } = await import('./lib/kit-deps.mjs');

const HELP = [
  'art-review — 生成图审核门禁（artkit/review）',
  '',
  '用法: node tools/art-review.mjs [选项]',
  '',
  '选项:',
  '  --plan <path>       生成计划（默认 tools/art-plan.json，回退工具目录旁模板）',
  '  --root <dir>        output 路径基准（默认当前工作目录）',
  '  --bible <path>      美术圣经（默认 docs/ART-BIBLE.md / project/ART-BIBLE.md，回退模板）',
  '  --palette <list>    指定色板 "#rrggbb,#rrggbb"（覆盖 ART-BIBLE 提取）',
  '  --no-palette        不校验色板一致性',
  '  --allow-missing     缺生成图只 warning（预览/准备阶段用）',
  '  --json              输出稳定 JSON',
  '  --help              显示本帮助',
  '',
  '下一步: 全部无 error → node tools/art-slice.mjs 切图 → 人工筛选/盲测 → PROVENANCE delivered=true。',
].join('\n');

function parseArgs(argv) {
  const options = { plan: null, root: process.cwd(), bible: null, palette: null, noPalette: false, allowMissing: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--plan') options.plan = argv[++i];
    else if (arg === '--root') options.root = argv[++i];
    else if (arg === '--bible') options.bible = argv[++i];
    else if (arg === '--palette') options.palette = argv[++i];
    else if (arg === '--no-palette') options.noPalette = true;
    else if (arg === '--allow-missing') options.allowMissing = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new CliError('未知参数：' + arg);
  }
  return options;
}

function pickFile(candidates) {
  for (const file of candidates) {
    if (file && existsSync(file)) return file;
  }
  return null;
}

function hexPaletteFrom(text) {
  if (!text) return null;
  const found = [...text.matchAll(/#[0-9a-fA-F]{6}\b/g)].map((m) => m[0].toUpperCase());
  const unique = [...new Set(found)];
  return unique.length > 0 ? unique : null;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return 0;
  }
  const { reviewSheet } = await importKit('artkit/review.mjs');
  const { resolveSheetSpec } = await importKit('artkit/generate.mjs');

  const planPath = pickFile([
    options.plan,
    join(process.cwd(), 'tools', 'art-plan.json'),
    join(TOOLS_DIR, 'art-plan.json'),
  ]);
  if (!planPath) throw new CliError('找不到 art-plan.json（--plan 指定或放在 tools/ 下）');
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  if (!plan || !Array.isArray(plan.images) || plan.images.length === 0) {
    throw new CliError('art-plan.json 缺少 images[]：' + planPath);
  }

  const root = resolve(options.root);
  let palette = options.noPalette ? null : options.palette ? options.palette.split(',').map((s) => s.trim()).filter(Boolean) : null;
  if (!palette && !options.noPalette) {
    const biblePath = pickFile([
      options.bible,
      join(process.cwd(), 'docs', 'ART-BIBLE.md'),
      join(process.cwd(), 'project', 'ART-BIBLE.md'),
      join(TOOLS_DIR, '..', 'docs', 'ART-BIBLE.md'),
    ]);
    if (biblePath) palette = hexPaletteFrom(readFileSync(biblePath, 'utf8'));
  }

  const images = [];
  for (const [index, image] of plan.images.entries()) {
    const id = image.id || 'image-' + (index + 1);
    const rel = image.output;
    if (!rel) {
      images.push({ id, path: null, ok: false, errors: ['缺少 output 路径'], warnings: [] });
      continue;
    }
    const file = isAbsolute(rel) ? rel : join(root, rel);
    if (!existsSync(file)) {
      const message = '生成图不存在：' + file;
      images.push({ id, path: file, ok: false, errors: options.allowMissing ? [] : [message], warnings: options.allowMissing ? [message] : [] });
      continue;
    }
    let report;
    try {
      const spec = resolveSheetSpec(image.sheetSpec);
      report = reviewSheet(readFileSync(file), spec, palette ? { palette } : {});
    } catch (error) {
      images.push({ id, path: file, ok: false, errors: [error.message], warnings: [] });
      continue;
    }
    images.push({ id, path: file, ok: report.errors.length === 0, errors: report.errors.slice(), warnings: report.warnings.slice() });
  }

  const summary = {
    images: images.length,
    ok: images.filter((image) => image.ok).length,
    errors: images.reduce((sum, image) => sum + image.errors.length, 0),
    warnings: images.reduce((sum, image) => sum + image.warnings.length, 0),
  };

  if (options.json) {
    console.log(JSON.stringify({ schemaVersion: 1, plan: planPath, root, palette, images, summary }, null, 2));
  } else {
    console.log('[review] plan ' + planPath + ' · root ' + root + ' · 色板 ' + (palette ? palette.length + ' 色' : '不校验'));
    for (const image of images) {
      console.log((image.ok ? '✓' : '✗') + ' ' + image.id + ' · ' + (image.path || '') + ' · errors ' + image.errors.length + ' / warnings ' + image.warnings.length);
      for (const message of image.errors) console.log('    ! ' + message);
      for (const message of image.warnings) console.log('    ~ ' + message);
    }
    console.log('[review] ' + summary.ok + '/' + summary.images + ' 通过 · errors ' + summary.errors + ' · warnings ' + summary.warnings);
  }
  return summary.errors > 0 ? 1 : 0;
}

main()
  .then((code) => { process.exitCode = code; })
  .catch((error) => {
    console.error('\n[art-review] ' + (error && error.message ? error.message : error));
    process.exitCode = error instanceof CliError ? 2 : 1;
  });

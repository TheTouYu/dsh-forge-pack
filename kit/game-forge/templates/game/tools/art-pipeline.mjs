#!/usr/bin/env node
// tools/art-pipeline.mjs — 美术管线脚手架（零依赖）：
// tools/art-sources.json 参考图/AI 生图清单 → artkit 提取色板/像素预览 → project/assets/PROVENANCE.json 草案。
//
// 用法:
//   node tools/art-pipeline.mjs [--sources tools/art-sources.json] [--out project/assets]
//                              [--colors 8] [--size 32] [--dry-run] [--json] [--help]
//
// 说明:
//   - 不写 assets/dist；只写 PROVENANCE.json 与 ART-REVIEW.json（色板 + ASCII 像素预览，供人工筛选）。
//   - 缺图/JPEG 不可解码等只算 issue 警告；PROVENANCE schema 错误（如占位符 delivered=true）才非零退出。
//   - 退出码: 0 成功；1 参数/清单/schema/写盘失败。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importKit } from './lib/kit-deps.mjs';
const {
  ARTKIT_VERSION,
  buildProvenance,
  extractPalette,
  ingestFromFile,
  pixelize,
  summarizeProvenance,
  validateProvenance,
} = await importKit('artkit/index.mjs');

const HERE = dirname(fileURLToPath(import.meta.url));

const HELP = [
  'art-pipeline — 参考图/AI 生图 → 色板/像素预览 + 来源清单（PROVENANCE）草案',
  '',
  '用法: node tools/art-pipeline.mjs [选项]',
  '',
  '选项:',
  '  --sources <path>  来源清单（默认 tools/art-sources.json，回退到工具目录旁的模板清单）',
  '  --out <dir>       输出目录（默认 project/assets；写 PROVENANCE.json + ART-REVIEW.json）',
  '  --colors <n>      每个来源提取的主色数（默认 8，1..256）',
  '  --size <n>        像素预览逻辑长边（默认 32）',
  '  --dry-run         只打印，不写任何文件',
  '  --json            输出稳定 JSON（含 provenance / palettes / previews / issues）',
  '  --help            显示本帮助',
  '',
  '清单条目字段:',
  '  path              参考图相对清单文件的路径（.png / .json；.jpg 需先转 PNG）',
  '  sourceType        original-work | ai-generated | commissioned | procedural-placeholder',
  '  license           授权说明（缺省会在 PROVENANCE 校验里告警）',
  '  model / prompt / seed   AI 生图用的模型、提示词、seed（可复盘）',
  '  note / createdAt   备注与生成时间（可选）',
  '',
  '下一步: 人工筛图 → 盲测识别 → 补 license → 去 --dry-run 落盘 → 在游戏里接 assetkit palette/帧。',
].join('\n');

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

function parseArgs(argv) {
  const options = { sources: null, out: 'project/assets', colors: 8, size: 32, dryRun: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }
    if (arg === '--json') {
      options.json = true;
      continue;
    }
    if (arg === '--sources' || arg === '--out' || arg === '--colors' || arg === '--size') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) fail(arg + ' 需要一个值');
      if (arg === '--colors' || arg === '--size') {
        const number = Number(value);
        if (!Number.isInteger(number) || number <= 0) fail(arg + ' 需要正整数，收到 ' + JSON.stringify(value));
        if (number > 256) fail(arg + ' 不能超过 256');
        options[arg === '--colors' ? 'colors' : 'size'] = number;
      } else {
        options[arg.slice(2)] = value;
      }
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    fail('多余的参数：' + arg + '（art-pipeline 不收位置参数）');
  }
  return options;
}

function defaultSourcesPath() {
  const local = resolve('tools/art-sources.json');
  if (existsSync(local)) return local;
  return join(HERE, 'art-sources.json');
}

function excerpt(lines, maxLines = 8) {
  if (lines.length <= maxLines) return lines.join('\n');
  return lines.slice(0, maxLines).join('\n') + '\n...（共 ' + lines.length + ' 行）';
}

function buildReport(manifestPath, options) {
  let ingested;
  try {
    ingested = ingestFromFile(manifestPath, { strict: false });
  } catch (error) {
    fail('读取来源清单失败：' + error.message);
  }
  const palettes = [];
  for (const entry of ingested.entries) {
    if (!entry.image) continue;
    const extracted = extractPalette(entry.image, { count: options.colors, sourcePath: entry.path });
    const preview = pixelize(entry.image, {
      size: options.size,
      palette: extracted.colors,
      name: entry.id + '_preview',
      alphaThreshold: 8,
    });
    palettes.push({
      id: entry.id,
      sourcePath: entry.path,
      sourceType: entry.sourceType,
      pixelSize: { width: entry.image.width, height: entry.image.height },
      palette: extracted.colors,
      assetkitPalette: extracted.assetkitPalette,
      logical: { w: preview.w, h: preview.h, scale: preview.scale },
      preview: { cols: preview.preview.cols, rows: preview.preview.rows, palette: preview.preview.palette, ascii: preview.preview.ascii },
    });
  }
  const draftEntries = ingested.entries.map((entry) => ({
    id: entry.id,
    sourceType: entry.sourceType,
    sourcePath: entry.path,
    license: entry.license,
    model: entry.model,
    prompt: entry.prompt,
    seed: entry.seed,
    note: entry.note,
    createdAt: entry.createdAt,
    delivered: entry.image != null && entry.sourceType !== 'procedural-placeholder',
  }));
  const provenance = buildProvenance(draftEntries);
  const validation = validateProvenance(provenance);
  const summary = summarizeProvenance(provenance);
  return {
    tool: 'art-pipeline',
    artkitVersion: ARTKIT_VERSION,
    dryRun: options.dryRun,
    manifest: {
      path: manifestPath,
      sources: ingested.entries.length,
      decoded: palettes.length,
      issues: ingested.issues.map((issue) => ({ id: issue.id, path: issue.path, message: issue.message })),
    },
    palettes,
    provenance,
    validation,
    summary,
  };
}

function humanLines(report, outDir) {
  const lines = [];
  lines.push('[art] artkit v' + report.artkitVersion + ' · 清单 ' + report.manifest.path);
  lines.push('[art] 来源 ' + report.manifest.sources + ' 条 · 可解码图像 ' + report.manifest.decoded + ' 条 · 缺图/不可读 ' + report.manifest.issues.length + ' 条');
  for (const issue of report.manifest.issues) {
    lines.push('[art] ! ' + issue.path + '：' + issue.message);
  }
  for (const record of report.palettes) {
    lines.push('[art] 色板 ' + record.id + '（' + record.pixelSize.width + 'x' + record.pixelSize.height + '）: ' + record.palette.map((entry) => entry.hex + '×' + entry.count).join(' '));
    lines.push('      像素预览 ' + record.logical.w + 'x' + record.logical.h + ' (scale ' + record.logical.scale + '):');
    for (const line of excerpt(record.preview.ascii.split('\n')).split('\n')) lines.push('      ' + line);
  }
  const counts = Object.entries(report.summary.byType).map(([type, number]) => type + '=' + number).join(' ');
  lines.push('[art] PROVENANCE 草案: ' + report.summary.assets + ' assets（delivered ' + report.summary.delivered + '）· errors ' + report.validation.errors.length + ' · warnings ' + report.validation.warnings.length + (counts ? ' · ' + counts : ''));
  for (const warning of report.validation.warnings) lines.push('[art] ! ' + warning);
  if (report.validation.errors.length > 0) {
    for (const error of report.validation.errors) lines.push('[art] x ' + error);
    lines.push('[art] 草案未通过校验：修正清单后再写盘（清单里 procedural-placeholder 不得 delivered=true）。');
    return lines;
  }
  if (report.dryRun) {
    lines.push('[art] dry-run：未写文件；去掉 --dry-run 将写入 ' + join(outDir, 'PROVENANCE.json') + ' 与 ART-REVIEW.json');
  } else {
    lines.push('[art] 已写入 ' + join(outDir, 'PROVENANCE.json') + ' 与 ' + join(outDir, 'ART-REVIEW.json'));
  }
  lines.push('[art] 下一步（人工，不可省）：');
  lines.push('  1. 人工筛选：对照 ART-BIBLE.md 的禁用元素/比例，删掉跑偏候选（在清单 note 记原因）。');
  lines.push('  2. 盲测：把参考图与最终像素版给 3 人看，10 秒说不出同一角色/气质就重做。');
  lines.push('  3. 补齐 license/model/prompt，确认 delivered 只对真正进构建的资产为 true。');
  lines.push('  4. 在游戏里接 assetkit：把 assetkitPalette 写进 assetkit/palette.js，再按帧导出 atlas。');
  return lines;
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(HELP);
    return 0;
  }
  const manifestPath = resolve(options.sources || defaultSourcesPath());
  if (!existsSync(manifestPath)) {
    fail('找不到来源清单：' + manifestPath + '（可从 tools/art-sources.json 模板复制）');
  }
  const outDir = resolve(options.out);
  const report = buildReport(manifestPath, options);
  const ok = report.validation.ok;
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const line of humanLines(report, outDir)) console.log(line);
  }
  if (!ok) return 1;
  if (options.dryRun) return 0;
  try {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'PROVENANCE.json'), JSON.stringify(report.provenance, null, 2) + '\n');
    writeFileSync(join(outDir, 'ART-REVIEW.json'), JSON.stringify({
      schemaVersion: 1,
      generatedAt: report.provenance.generatedAt,
      manifest: report.manifest.path,
      note: '色板与像素预览候选，供人工筛选/盲测；不是最终资产。',
      palettes: report.palettes,
    }, null, 2) + '\n');
  } catch (error) {
    fail('写盘失败：' + ((error && error.message) || error));
  }
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  const message = error && error.message ? error.message : String(error);
  console.error('[art] 失败：' + message);
  if (process.env.ART_PIPELINE_DEBUG === '1' && error && error.stack) console.error(error.stack);
  process.exitCode = 1;
}

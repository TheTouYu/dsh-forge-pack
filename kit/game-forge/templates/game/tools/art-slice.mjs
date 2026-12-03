#!/usr/bin/env node
// tools/art-slice.mjs — 生成图 → 按计划 sheetSpec 切图 → frames + PROVENANCE 草案。
//
// 用法:
//   node tools/art-slice.mjs [--plan tools/art-plan.json] [--requests tools/art-requests.json]
//                            [--out project/assets/generated] [--provenance project/assets/PROVENANCE.json]
//                            [--dry-run] [--json] [--help]
//
// 说明:
//   - 生成图的 output 路径以「项目根目录（当前工作目录）」为基准解析；
//   - 切出的每帧写 PNG + frames.json，并把每帧登记为 sourceType=ai-generated 的 PROVENANCE 条目；
//   - delivered 一律先写 false：人工筛选/盲测通过后才由人改 true（占位符/未验收资产不进交付）。
//   - 退出码: 0 至少切出一张图且 PROVENANCE 草案通过校验；1 参数/解码/schema 错误或一张图都没切出来。
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importKit } from './lib/kit-deps.mjs';
const { ARTKIT_VERSION } = await importKit('artkit/index.mjs');
const { buildGenerationProvenance, buildSheetRequest, resolveSheetSpec, SHEET_PRESETS } = await importKit('artkit/generate.mjs');
const { sliceSheet } = await importKit('artkit/sheet.mjs');
const { buildProvenance, summarizeProvenance, validateProvenance } = await importKit('artkit/provenance.mjs');
const { encodePNG } = await importKit('assetkit/png.js');

const HERE = dirname(fileURLToPath(import.meta.url));

const HELP = [
  'art-slice — 生成图 → 按 sheetSpec 切帧 + PROVENANCE 草案',
  '',
  '用法: node tools/art-slice.mjs [选项]',
  '',
  '选项:',
  '  --plan <path>         生成计划（默认 tools/art-plan.json，回退模板）',
  '  --requests <path>     请求记录（默认 tools/art-requests.json；缺省则用计划重建 prompt）',
  '  --out <dir>           帧输出目录（默认 project/assets/generated，相对项目根目录）',
  '  --provenance <path>   PROVENANCE 草案（默认 project/assets/PROVENANCE.json）',
  '  --dry-run             只打印，不写帧/清单',
  '  --json                输出稳定 JSON',
  '  --help                显示本帮助',
].join('\n');

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

function parseArgs(argv) {
  const options = { plan: null, requests: null, out: null, provenance: null, dryRun: false, json: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--dry-run') { options.dryRun = true; continue; }
    if (arg === '--json') { options.json = true; continue; }
    if (['--plan', '--requests', '--out', '--provenance'].includes(arg)) {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) fail(arg + ' 需要一个值');
      options[arg.slice(2)] = value;
      index += 1;
      continue;
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    fail('多余的参数：' + arg + '（art-slice 不收位置参数）');
  }
  return options;
}

function defaultPlanPath() {
  const local = resolve('tools/art-plan.json');
  if (existsSync(local)) return local;
  return join(HERE, 'art-plan.json');
}

function readJson(path, where) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    fail(where + '不是合法 JSON：' + path + '（' + error.message + '）');
  }
}

function sheetSpecFor(entry) {
  if (entry.sheetSpec != null) return entry.sheetSpec;
  if (typeof entry.kind === 'string' && SHEET_PRESETS[entry.kind]) return entry.kind;
  return 'generic';
}

function fallbackRequest(entry, plan) {
  return buildSheetRequest({
    id: entry.id,
    kind: entry.kind || 'generic',
    characterSpec: entry.characterSpec != null ? entry.characterSpec : entry.subject,
    sheetSpec: sheetSpecFor(entry),
    style: plan.style,
    negative: plan.negative,
    model: entry.model || plan.model,
    seed: entry.seed,
    output: entry.output || 'reference/generated/' + entry.id + '.png',
    note: entry.note,
  });
}

function loadExistingProvenance(path) {
  if (!existsSync(path)) return null;
  const existing = readJson(path, 'PROVENANCE');
  if (!existing || !Array.isArray(existing.assets)) fail('已有 PROVENANCE 缺少 assets 数组：' + path);
  return existing;
}

function buildReport(options) {
  const planPath = resolve(options.plan || defaultPlanPath());
  const plan = readJson(planPath, '生成计划');
  if (!Array.isArray(plan.images) || plan.images.length === 0) fail('生成计划缺少非空 images 数组：' + planPath);
  const requestsPath = resolve(options.requests || 'tools/art-requests.json');
  let requestsDoc = null;
  if (existsSync(requestsPath)) requestsDoc = readJson(requestsPath, '请求记录');
  const requestById = new Map();
  if (requestsDoc && Array.isArray(requestsDoc.requests)) {
    for (const request of requestsDoc.requests) if (request && request.id) requestById.set(request.id, request);
  }
  const outDir = resolve(options.out || 'project/assets/generated');
  const provenancePath = resolve(options.provenance || 'project/assets/PROVENANCE.json');
  const sheets = [];
  const issues = [];
  const allEntries = [];
  for (const entry of plan.images) {
    if (!entry || typeof entry !== 'object' || !entry.id) fail('art-plan.images 存在缺少 id 的条目');
    const sheetRel = entry.output || 'reference/generated/' + entry.id + '.png';
    const sheetAbs = resolve(sheetRel);
    if (!existsSync(sheetAbs)) {
      issues.push({ id: entry.id, path: sheetRel, message: '生成图不存在：先按 art-requests.json 出图，再跑 art-slice' });
      continue;
    }
    const request = requestById.get(entry.id) || fallbackRequest(entry, plan);
    let sliced;
    try {
      sliced = sliceSheet(readFileSync(sheetAbs), resolveSheetSpec(sheetSpecFor(entry)));
    } catch (error) {
      issues.push({ id: entry.id, path: sheetRel, message: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const modifiedAt = statSync(sheetAbs).mtime;
    const meta = {
      model: request.model || entry.model || plan.model || null,
      prompt: request.prompt || null,
      seed: request.seed != null ? request.seed : entry.seed != null ? entry.seed : null,
      createdAt: modifiedAt.toISOString(),
    };
    const frames = sliced.frames.map((frame) => {
      const fileAbs = join(outDir, entry.id, frame.name + '.png');
      return {
        name: frame.name,
        kind: frame.kind,
        w: frame.w,
        h: frame.h,
        opaque: frame.opaque,
        sourceRect: frame.sourceRect,
        trim: frame.trim,
        file: relative(process.cwd(), fileAbs),
        png: frame,
      };
    });
    for (const frame of frames) {
      if (!options.dryRun) {
        try {
          mkdirSync(dirname(resolve(frame.file)), { recursive: true });
          writeFileSync(resolve(frame.file), encodePNG(frame.png.w, frame.png.h, frame.png.rgba));
        } catch (error) {
          fail('写帧失败：' + frame.file + '（' + ((error && error.message) || error) + '）');
        }
      }
    }
    const provenanceEntries = buildGenerationProvenance({
      request,
      meta,
      frames,
      sheetPath: sheetRel,
      license: entry.license || (requestsDoc && requestsDoc.license) || plan.license,
    });
    allEntries.push(...provenanceEntries);
    sheets.push({
      id: entry.id,
      sheetPath: sheetRel,
      size: sliced.source,
      spec: {
        cols: sliced.spec.cols,
        rows: sliced.spec.rows,
        cell: sliced.spec.cell,
        margin: sliced.spec.margin,
        gap: sliced.spec.gap,
        keyColor: sliced.spec.keyColor,
      },
      request: { model: meta.model, prompt: meta.prompt, seed: meta.seed },
      warnings: sliced.warnings,
      frames: frames.map(({ png, ...rest }) => rest),
    });
  }
  const existing = loadExistingProvenance(provenancePath);
  const ownedSheets = new Set(sheets.map((sheet) => sheet.sheetPath));
  const kept = existing ? existing.assets.filter((asset) => !ownedSheets.has(asset.sourcePath)) : [];
  const provenance = buildProvenance([...kept, ...allEntries]);
  const validation = validateProvenance(provenance);
  const summary = summarizeProvenance(provenance);
  const framesFile = join(outDir, 'frames.json');
  const report = {
    schemaVersion: 1,
    tool: 'art-slice',
    artkitVersion: ARTKIT_VERSION,
    generatedAt: new Date().toISOString(),
    dryRun: options.dryRun === true,
    plan: { path: planPath },
    requests: { path: requestsDoc ? requestsPath : null, used: requestsDoc != null },
    outDir,
    framesFile,
    provenanceFile: provenancePath,
    sheets,
    issues,
    provenance,
    validation,
    summary,
  };
  return { report, outDir, framesFile, provenancePath };
}

function humanLines(report) {
  const lines = [];
  lines.push('[slice] plan ' + report.plan.path + (report.requests.used ? ' · requests ' + report.requests.path : ' · requests 缺失，按计划重建 prompt'));
  const frames = report.sheets.reduce((total, sheet) => total + sheet.frames.length, 0);
  lines.push('[slice] 切出 ' + report.sheets.length + '/' + (report.sheets.length + report.issues.length) + ' 张图的 ' + frames + ' 帧');
  for (const issue of report.issues) lines.push('[slice] ! ' + issue.path + '：' + issue.message);
  for (const sheet of report.sheets) {
    lines.push('[slice] ' + sheet.id + ' → ' + sheet.frames.length + ' 帧（' + sheet.sheetPath + '）');
    for (const warning of sheet.warnings) lines.push('[slice]   ! ' + warning);
  }
  lines.push('[slice] PROVENANCE 草案: ' + report.summary.assets + ' assets（delivered ' + report.summary.delivered +
    '）· errors ' + report.validation.errors.length + ' · warnings ' + report.validation.warnings.length);
  for (const warning of report.validation.warnings) lines.push('[slice]   ! ' + warning);
  for (const error of report.validation.errors) lines.push('[slice]   x ' + error);
  if (report.dryRun) {
    lines.push('[slice] dry-run：未写帧/清单；去掉 --dry-run 将写入 ' + report.outDir + ' 与 ' + report.provenanceFile);
  } else {
    lines.push('[slice] 已写 ' + report.framesFile + ' 与 ' + report.provenanceFile);
  }
  lines.push('[slice] 下一步（人工，不可省）: 逐帧筛图 → 盲测（≥6/7）→ 补 license → 只对进构建的帧改 delivered=true。');
  return lines;
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) { console.log(HELP); return 0; }
  const { report, outDir, framesFile, provenancePath } = buildReport(options);
  const frames = report.sheets.reduce((total, sheet) => total + sheet.frames.length, 0);
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const line of humanLines(report)) console.log(line);
  }
  if (frames === 0) fail('一张图都没有切出来：先按 art-requests.json 生成图片并放到计划的 output 路径');
  if (!report.validation.ok) fail('PROVENANCE 草案未通过校验，未写盘');
  if (!options.dryRun) {
    try {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(framesFile, JSON.stringify({
        schemaVersion: 1,
        tool: 'art-slice',
        generatedAt: report.generatedAt,
        plan: report.plan.path,
        sheets: report.sheets,
        issues: report.issues,
      }, null, 2) + '\n');
      mkdirSync(dirname(provenancePath), { recursive: true });
      writeFileSync(provenancePath, JSON.stringify(report.provenance, null, 2) + '\n');
    } catch (error) {
      fail('写盘失败：' + ((error && error.message) || error));
    }
  }
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error('[slice] 失败：' + ((error && error.message) || error));
  process.exitCode = 1;
}

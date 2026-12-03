#!/usr/bin/env node
// tools/art-generate.mjs — 生成计划 → 统一生成请求（不真正调 API）。
//
// 用法:
//   node tools/art-generate.mjs [--plan tools/art-plan.json] [--bible project/ART-BIBLE.md]
//                              [--out tools/art-requests.json] [--model gpt-image-1]
//                              [--dry-run] [--json] [--help]
//
// 说明:
//   - 只产出 art-requests.json（prompt + sheetSpec + 输出路径），供人工或后续 API 适配器消费；
//   - 无 key 时照常产出请求并在末尾提示；本工具永远不发起网络请求、不写 key。
//   - 退出码: 0 成功；1 参数/计划/写盘错误。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importKit } from './lib/kit-deps.mjs';
const { ARTKIT_VERSION } = await importKit('artkit/index.mjs');
const { SHEET_PRESETS, buildSheetRequest, extractStyleFromBible } = await importKit('artkit/generate.mjs');

const HERE = dirname(fileURLToPath(import.meta.url));

const HELP = [
  'art-generate — 生成计划 → 统一生成请求（不调 API）',
  '',
  '用法: node tools/art-generate.mjs [选项]',
  '',
  '选项:',
  '  --plan <path>    生成计划（默认 tools/art-plan.json，回退到工具目录旁模板）',
  '  --bible <path>   美术圣经（默认 project/ART-BIBLE.md / docs/ART-BIBLE.md，回退模板）',
  '  --out <path>     请求输出（默认 tools/art-requests.json）',
  '  --model <name>   覆盖模型名（默认取计划 model）',
  '  --dry-run        只打印 prompt，不写文件',
  '  --json           输出稳定 JSON',
  '  --help           显示本帮助',
  '',
  '安全: 不读取/不写入任何 API key；真正生成由 artkit/generate.mjs 的 createHttpProvider 消费本文件。',
].join('\n');

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

function parseArgs(argv) {
  const options = { plan: null, bible: null, out: null, model: null, dryRun: false, json: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--dry-run') { options.dryRun = true; continue; }
    if (arg === '--json') { options.json = true; continue; }
    if (['--plan', '--bible', '--out', '--model'].includes(arg)) {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) fail(arg + ' 需要一个值');
      options[arg.slice(2)] = value;
      index += 1;
      continue;
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    fail('多余的参数：' + arg + '（art-generate 不收位置参数）');
  }
  return options;
}

function defaultPlanPath() {
  const local = resolve('tools/art-plan.json');
  if (existsSync(local)) return local;
  return join(HERE, 'art-plan.json');
}

function defaultBiblePath() {
  for (const candidate of ['project/ART-BIBLE.md', 'docs/ART-BIBLE.md']) {
    const absolute = resolve(candidate);
    if (existsSync(absolute)) return absolute;
  }
  const template = join(HERE, '..', 'docs', 'ART-BIBLE.md');
  return existsSync(template) ? template : null;
}

function readJson(path, where) {
  if (!existsSync(path)) fail('找不到' + where + '：' + path);
  let data;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    fail(where + '不是合法 JSON：' + path + '（' + error.message + '）');
  }
  return data;
}

function sheetSpecFor(entry) {
  if (entry.sheetSpec != null) return entry.sheetSpec;
  if (typeof entry.kind === 'string' && SHEET_PRESETS[entry.kind]) return entry.kind;
  return 'generic';
}

function buildReport(options) {
  const planPath = resolve(options.plan || defaultPlanPath());
  const plan = readJson(planPath, '生成计划');
  if (!Array.isArray(plan.images) || plan.images.length === 0) fail('生成计划缺少非空 images 数组：' + planPath);
  const biblePath = options.bible ? resolve(options.bible) : defaultBiblePath();
  let bible = null;
  let extracted = { styleKeywords: [], negatives: [], sectionsFound: { style: false, negative: false } };
  if (biblePath) {
    if (!existsSync(biblePath)) fail('找不到美术圣经：' + biblePath);
    extracted = extractStyleFromBible(readFileSync(biblePath, 'utf8'));
    bible = { path: biblePath, styleKeywords: extracted.styleKeywords, negatives: extracted.negatives };
  }
  const model = options.model || plan.model || 'gpt-image-1';
  const style = [extracted.styleKeywords, plan.style];
  const negative = [plan.negative, extracted.negatives.join('；')];
  const requests = plan.images.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || !entry.id) fail('art-plan.images[' + index + '] 缺少 id');
    return buildSheetRequest({
      id: entry.id,
      kind: entry.kind || 'generic',
      characterSpec: entry.characterSpec != null ? entry.characterSpec : entry.subject,
      sheetSpec: sheetSpecFor(entry),
      style,
      negative,
      model: entry.model || model,
      seed: entry.seed,
      output: entry.output || 'reference/generated/' + entry.id + '.png',
      note: entry.note,
      providerOptions: entry.providerOptions,
    });
  });
  const outPath = resolve(options.out || 'tools/art-requests.json');
  return {
    outPath,
    report: {
      schemaVersion: 1,
      tool: 'art-generate',
      artkitVersion: ARTKIT_VERSION,
      generatedAt: new Date().toISOString(),
      dryRun: options.dryRun === true,
      plan: { path: planPath },
      bible,
      model,
      requests,
    },
  };
}

function humanLines(report, outPath) {
  const lines = [];
  lines.push('[gen] plan ' + report.plan.path + (report.bible ? ' · bible ' + report.bible.path : ' · bible 未找到（用默认风格词）'));
  lines.push('[gen] 模型 ' + report.model + ' · 请求 ' + report.requests.length + ' 张图（每张多格 → 多素材）');
  if (report.bible) {
    lines.push('[gen] ART-BIBLE 风格词 ' + report.bible.styleKeywords.length + ' 个 · 禁用项 ' + report.bible.negatives.length + ' 条');
  }
  report.requests.forEach((request, index) => {
    lines.push('');
    lines.push('[gen] 请求 ' + (index + 1) + '/' + report.requests.length + ' · ' + request.id + ' · kind=' + request.kind +
      ' · ' + request.sheetSpec.cols + 'x' + request.sheetSpec.rows + ' 格 · seed=' + (request.seed == null ? '-' : request.seed));
    lines.push('      输出 ' + request.output);
    for (const line of request.prompt.split('\n')) lines.push('      ' + line);
  });
  lines.push('');
  if (report.dryRun) {
    lines.push('[gen] dry-run：未写文件；去掉 --dry-run 将写入 ' + outPath);
  } else {
    lines.push('[gen] 已写入 ' + outPath + '（' + report.requests.length + ' 条请求）');
  }
  const hasKey = Boolean(process.env.ARTGEN_API_KEY || process.env.GAME_FORGE_ART_API_KEY);
  lines.push(hasKey
    ? '[gen] 检测到 ARTGEN_API_KEY（不外显）：本工具不直接调用生成服务；用 artkit/generate.mjs 的 createHttpProvider 消费 art-requests.json。'
    : '[gen] 未检测到 ARTGEN_API_KEY：请求已可供人工/图片模型执行；后续用户提供 endpoint/key 后再接 createHttpProvider。');
  lines.push('[gen] 下一步: 人工/模型按 output 路径出图 → node tools/art-slice.mjs 切图 → art-pipeline 色板/像素化 → 盲测。');
  return lines;
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) { console.log(HELP); return 0; }
  const { outPath, report } = buildReport(options);
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const line of humanLines(report, outPath)) console.log(line);
  }
  if (!options.dryRun) {
    try {
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
    } catch (error) {
      fail('写盘失败：' + ((error && error.message) || error));
    }
  }
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error('[gen] 失败：' + ((error && error.message) || error));
  process.exitCode = 1;
}

#!/usr/bin/env node
// tools/aibench.mjs — AI 回归基线（适配器驱动、零依赖、无网络、中文输出）。
//
// 固定局面集跑一遍确定性搜索，把 move / depth / score / nodes / time 记录成基线；
// 之后每次运行默认对比基线：move 变化 FAIL（--allow-change 放行）、depth 下降 >20% WARN。
// 接口与门禁口径见 docs/DIFFICULTY.md。
//
// 用法:
//   node tools/aibench.mjs                 # 对比基线（无基线时自动生成）
//   node tools/aibench.mjs --update        # 重建基线 project/metrics/aibench.json
//   node tools/aibench.mjs --allow-change  # 允许 move 变化（引擎升级后重建基线前先看变化）
//   node tools/aibench.mjs --self-test     # 内置玩具适配器自检（不读游戏代码，不写文件）
//
// 退出码: 0 PASS/WARN；1 存在 FAIL 或参数/适配器错误（中文说明）。
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const HELP = [
  'aibench — AI 回归基线（适配器驱动、零依赖、无网络、中文输出）',
  '',
  '用法: node tools/aibench.mjs [选项]',
  '',
  '选项:',
  '  --adapter <path>     适配器文件（默认 tools/ai.adapter.mjs；目录则取其中 ai.adapter.mjs）',
  '  --baseline <path>    基线文件（默认 project/metrics/aibench.json）',
  '  --level <id>         基准使用的难度阶（默认适配器 levels() 的最后一阶）',
  '  --time-ms <n>        每步思考时间预算（默认 100ms）',
  '  --seed <n>           固定随机种子（默认 20261203）',
  '  --update             重建基线并写入文件',
  '  --allow-change       允许 move 变化：变化记 WARN 而不是 FAIL（引擎升级时用）',
  '  --self-test          用内置玩具适配器自检（不读写基线文件）',
  '  --json               输出稳定 JSON 结构',
  '  --help               显示本帮助',
  '',
  '门禁: move 变化 → FAIL（--allow-change 降级 WARN）；depth 相对基线下降 >20% → WARN；基线缺局面 → WARN 并提示 --update。',
  '适配器接口: levels / positions / engine(level, {timeMs, seed}) → { move(state), stats()? }（见 docs/DIFFICULTY.md）。',
].join('\n');

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

function requireNumber(raw, flag, options) {
  const settings = options || {};
  if (raw === undefined || raw === null || raw === '' || !Number.isFinite(Number(raw))) {
    fail(flag + ' 需要一个数字（收到：' + JSON.stringify(raw === undefined ? null : raw) + '）');
  }
  const value = Number(raw);
  if (settings.integer && !Number.isInteger(value)) fail(flag + ' 需要整数（收到：' + raw + '）');
  if (settings.min !== undefined && value < settings.min) fail(flag + ' 不能小于 ' + settings.min + '（收到：' + raw + '）');
  return value;
}

function parseArgs(argv) {
  const options = {
    adapter: 'tools/ai.adapter.mjs',
    baseline: 'project/metrics/aibench.json',
    level: null,
    timeMs: 100,
    seed: 20261203,
    update: false,
    allowChange: false,
    selfTest: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--json') { options.json = true; continue; }
    if (arg === '--update') { options.update = true; continue; }
    if (arg === '--allow-change') { options.allowChange = true; continue; }
    if (arg === '--self-test') { options.selfTest = true; continue; }
    if (arg === '--adapter' || arg === '--baseline') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) fail(arg + ' 需要一个路径');
      if (arg === '--adapter') options.adapter = value;
      else options.baseline = value;
      i += 1;
      continue;
    }
    if (arg === '--level') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) fail('--level 需要一个难度阶 id');
      options.level = /^-?\d+$/.test(value) ? Number(value) : value;
      i += 1;
      continue;
    }
    if (arg === '--time-ms') { options.timeMs = requireNumber(argv[i + 1], '--time-ms', { integer: true, min: 0 }); i += 1; continue; }
    if (arg === '--seed') { options.seed = requireNumber(argv[i + 1], '--seed', { integer: true, min: 0 }); i += 1; continue; }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    fail('多余的参数：' + arg + '（aibench 不需要位置参数）');
  }
  return options;
}

function adapterPath(target) {
  const absolute = resolve(target);
  let info = null;
  try { info = statSync(absolute); } catch (error) { info = null; }
  if (info && info.isDirectory()) return join(absolute, 'ai.adapter.mjs');
  return absolute;
}

function normalizeAdapter(mod, source) {
  const adapter = mod && mod.default ? mod.default : mod;
  if (!adapter || typeof adapter !== 'object') {
    fail('适配器格式错误：' + source + ' 需要 export default { ... }（aibench 接口见 docs/DIFFICULTY.md）');
  }
  for (const name of ['levels', 'positions', 'engine']) {
    if (typeof adapter[name] !== 'function') {
      fail('适配器缺少 ' + name + '()：' + source + '（aibench 接口见 docs/DIFFICULTY.md）');
    }
  }
  return adapter;
}

async function loadAdapter(target, label) {
  const absolute = adapterPath(target);
  let mod;
  try {
    mod = await import(pathToFileURL(absolute).href + '?gf=' + Date.now() + '-' + Math.random().toString(36).slice(2));
  } catch (error) {
    fail(label + '失败：' + absolute + '（' + ((error && error.message) || String(error)) + '）'
      + '\n提示：--adapter 需指向 export default 的 .mjs 文件；可先用 --self-test 验证工具本身。');
  }
  return normalizeAdapter(mod, absolute);
}

function normalizeLevels(adapter) {
  let raw;
  try { raw = adapter.levels(); } catch (error) { fail('适配器 levels() 抛错：' + ((error && error.message) || error)); }
  if (!Array.isArray(raw) || raw.length === 0) fail('适配器 levels() 必须返回非空数组');
  const levels = raw.map((entry) => {
    if (entry && typeof entry === 'object' && entry.id !== undefined) {
      return { id: entry.id, label: entry.label === undefined ? String(entry.id) : String(entry.label) };
    }
    return { id: entry, label: String(entry) };
  });
  const seen = new Set();
  for (const level of levels) {
    const key = String(level.id);
    if (seen.has(key)) fail('适配器 levels() 有重复的阶 id：' + level.id);
    seen.add(key);
  }
  return levels;
}

function normalizePositions(adapter) {
  let raw;
  try { raw = adapter.positions(); } catch (error) { fail('适配器 positions() 抛错：' + ((error && error.message) || error)); }
  if (!Array.isArray(raw) || raw.length === 0) fail('适配器 positions() 必须返回非空数组（aibench 需要固定局面集）');
  const positions = raw.map((entry) => {
    if (!entry || typeof entry !== 'object' || entry.id === undefined || entry.state === undefined) {
      fail('适配器 positions() 的元素必须是 { id, state }（收到：' + JSON.stringify(entry) + '）');
    }
    return { id: String(entry.id), state: entry.state };
  });
  const seen = new Set();
  for (const position of positions) {
    if (seen.has(position.id)) fail('适配器 positions() 有重复的局面 id：' + position.id);
    seen.add(position.id);
  }
  return positions;
}

function hash32(text) {
  let value = 0x811c9dc5 >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619) >>> 0;
  }
  return value >>> 0;
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
}

function serializeMove(move) {
  if (move === null || move === undefined) return null;
  try { return JSON.parse(JSON.stringify(move)); } catch (error) { return String(move); }
}

function runBench(adapter, level, positions, options) {
  const runs = [];
  for (const position of positions) {
    const seed = hash32(position.id + '|' + String(level) + '|' + options.seed);
    let engine;
    try {
      engine = adapter.engine(level, { timeMs: options.timeMs, seed });
    } catch (error) {
      fail('适配器 engine() 抛错：' + ((error && error.message) || error) + '（局面 ' + position.id + '）');
    }
    if (!engine || typeof engine.move !== 'function') {
      fail('适配器 engine() 必须返回 { move(state) }（局面 ' + position.id + ' 返回 ' + typeof engine + '）');
    }
    const started = process.hrtime.bigint();
    let move;
    try { move = engine.move(position.state); } catch (error) {
      fail('引擎 move() 抛错：' + ((error && error.message) || error) + '（局面 ' + position.id + '）');
    }
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    let stats = null;
    if (typeof engine.stats === 'function') {
      try { stats = engine.stats(); } catch (error) { stats = null; }
    }
    runs.push({
      id: position.id,
      move: serializeMove(move),
      depth: stats && stats.depth !== undefined && Number.isFinite(Number(stats.depth)) ? Number(stats.depth) : null,
      score: stats && stats.score !== undefined && Number.isFinite(Number(stats.score)) ? Number(stats.score) : null,
      nodes: stats && stats.nodes !== undefined && Number.isFinite(Number(stats.nodes)) ? Number(stats.nodes) : null,
      timeMs: Math.round(elapsedMs * 100) / 100,
    });
  }
  return runs;
}

function baselineMeta(runs, options, adapterLabel) {
  return {
    schemaVersion: 1,
    tool: 'aibench',
    adapter: adapterLabel,
    level: options.level,
    timeMs: options.timeMs,
    seed: options.seed,
    positions: runs.length,
    generatedAt: new Date().toISOString(),
    runs,
  };
}

function readBaseline(file) {
  if (!existsSync(file)) return null;
  let raw;
  try { raw = readFileSync(file, 'utf8'); } catch (error) { fail('读取基线失败：' + file + '（' + ((error && error.message) || error) + '）'); }
  let data;
  try { data = JSON.parse(raw); } catch (error) { fail('基线不是合法 JSON：' + file + '（' + ((error && error.message) || error) + '）；确认文件没被手改坏，或 --update 重建。'); }
  if (!data || typeof data !== 'object' || !Array.isArray(data.runs)) {
    fail('基线格式错误：' + file + ' 缺少 runs 数组（aibench 基线格式见 docs/DIFFICULTY.md，可 --update 重建）');
  }
  return data;
}

function writeBaseline(file, data) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
  } catch (error) {
    fail('写基线失败：' + file + '（' + ((error && error.message) || error) + '）');
  }
}

function compareRuns(runs, baseline, options) {
  const byId = new Map();
  for (const entry of baseline.runs) {
    if (entry && entry.id !== undefined) byId.set(String(entry.id), entry);
  }
  const diffs = [];
  const warnings = [];
  let failCount = 0;
  let warnCount = 0;
  let changed = 0;
  let scoreDelta = 0;
  let scoreCount = 0;
  let depthWarnCount = 0;
  for (const run of runs) {
    const base = byId.get(run.id);
    if (!base) {
      warnCount += 1;
      warnings.push('基线缺少局面 ' + run.id + '：新增/变更局面集后请 --update 重建');
      continue;
    }
    byId.delete(run.id);
    const moveChanged = stableStringify(run.move) !== stableStringify(base.move);
    if (moveChanged) changed += 1;
    if (Number.isFinite(Number(run.score)) && Number.isFinite(Number(base.score))) {
      scoreDelta += Number(run.score) - Number(base.score);
      scoreCount += 1;
    }
    const baseDepth = Number(base.depth);
    const depthDrop = Number.isFinite(baseDepth) && baseDepth > 0 && Number.isFinite(Number(run.depth))
      ? (baseDepth - Number(run.depth)) / baseDepth
      : 0;
    const depthRegressed = depthDrop > 0.2;
    if (depthRegressed) { depthWarnCount += 1; warnCount += 1; }
    let verdict;
    if (moveChanged) {
      if (options.allowChange) {
        verdict = 'WARN';
        warnCount += 1;
        warnings.push('局面 ' + run.id + ' move 变化（--allow-change 已放行，重建基线前请人工确认）');
      } else {
        verdict = 'FAIL';
        failCount += 1;
        warnings.push('局面 ' + run.id + ' move 变化：' + stableStringify(base.move) + ' → ' + stableStringify(run.move) + '（如属预期改进用 --allow-change / --update）');
      }
    } else if (depthRegressed) {
      verdict = 'WARN';
      warnings.push('局面 ' + run.id + ' depth 下降 ' + Math.round(depthDrop * 100) + '%：' + base.depth + ' → ' + run.depth);
    } else {
      verdict = 'PASS';
    }
    diffs.push({
      id: run.id,
      moveChanged,
      depth: { baseline: base.depth === undefined ? null : base.depth, current: run.depth },
      depthDrop: Math.round(depthDrop * 1000) / 1000,
      timeMs: { baseline: base.timeMs === undefined ? null : base.timeMs, current: run.timeMs },
      score: { baseline: base.score === undefined ? null : base.score, current: run.score },
      nodes: { baseline: base.nodes === undefined ? null : base.nodes, current: run.nodes },
      verdict,
    });
  }
  for (const id of byId.keys()) {
    warnCount += 1;
    warnings.push('当前适配器缺少基线局面 ' + id + '（局面集缩小时需 --update）');
  }
  return {
    diffs,
    warnings,
    summary: { fail: failCount, warn: warnCount, changed, depthWarn: depthWarnCount, positions: runs.length },
    avgScoreDelta: scoreCount > 0 ? Math.round((scoreDelta / scoreCount) * 100) / 100 : null,
  };
}

function makeReport(options, fields) {
  return Object.assign({
    ok: true,
    tool: 'aibench',
    adapter: null,
    baseline: null,
    level: options.level,
    timeMs: options.timeMs,
    seed: options.seed,
    positions: 0,
    runs: [],
    summary: { fail: 0, warn: 0, changed: 0, positions: 0 },
    warnings: [],
    elapsedMs: 0,
  }, fields);
}

function renderHuman(report) {
  const lines = [];
  if (report.mode === 'self-test') {
    lines.push('=== aibench --self-test（内置玩具适配器 · 取数游戏）===');
    lines.push('自检：固定局面连跑两遍，move/depth 应完全一致（不读写基线文件）。');
  } else {
    lines.push('aibench：适配器 ' + report.adapter);
    lines.push('基线：' + report.baseline + (report.baselineGeneratedAt ? '（生成于 ' + report.baselineGeneratedAt + '）' : ''));
  }
  lines.push('阶=' + report.level + ' · 局面 ' + report.positions + ' · 每步 timeMs=' + report.timeMs + ' · seed=' + report.seed
    + ' · 用时 ' + report.elapsedMs + 'ms');
  lines.push('');
  if (report.mode === 'update' || report.mode === 'self-test') {
    lines.push('结果：' + report.summary.positions + ' 个局面，基线' + (report.mode === 'update' ? '已写入 ' + report.baseline : '未写文件（自检）') + '。');
  } else {
    lines.push('对比：move 变化 ' + report.summary.changed
      + ' · depth 下降 ' + (report.summary.depthWarn || 0)
      + ' · 平均 score Δ ' + (report.avgScoreDelta === null ? '-' : report.avgScoreDelta)
      + ' · FAIL ' + report.summary.fail + ' / WARN ' + report.summary.warn);
  }
  if (report.warnings.length > 0) {
    lines.push('');
    lines.push('WARN（' + report.warnings.length + '）：');
    for (const warning of report.warnings) lines.push('  ! ' + warning);
  }
  lines.push('');
  if (report.ok) lines.push('aibench PASS：无 move 变化，depth 无 >20% 回归。');
  else lines.push('aibench FAIL：存在 move 变化或基线缺失；确认属预期后用 --allow-change / --update（见 docs/DIFFICULTY.md）。');
  return lines.join('\n');
}

function selfTest(toy, options) {
  const levels = normalizeLevels(toy);
  const level = options.level === null ? levels[levels.length - 1].id : options.level;
  const positions = normalizePositions(toy);
  const first = runBench(toy, level, positions, options);
  const second = runBench(toy, level, positions, options);
  const baseline = { runs: first };
  const compared = compareRuns(second, baseline, options);
  const ok = compared.summary.fail === 0;
  return makeReport(options, {
    ok,
    mode: 'self-test',
    adapter: '内置玩具适配器（取数游戏）',
    baseline: null,
    level,
    positions: positions.length,
    runs: second,
    summary: compared.summary,
    warnings: ['--self-test 使用内置玩具适配器，只验证工具/适配器接口与对比逻辑可用，不代表真实游戏强度。'].concat(compared.warnings),
  });
}

async function main(argv) {
  const wantsJson = argv.includes('--json');
  try {
    const options = parseArgs(argv);
    if (options.help) {
      console.log(HELP);
      return 0;
    }
    const startedAt = Date.now();
    let report;
    if (options.selfTest) {
      const toy = await import('./toy-adapter.mjs');
      report = selfTest(toy.createToyAdapter(), options);
    } else {
      const adapter = await loadAdapter(options.adapter, '加载适配器');
      const levels = normalizeLevels(adapter);
      const level = options.level === null ? levels[levels.length - 1].id : options.level;
      if (!levels.some((entry) => String(entry.id) === String(level))) {
        fail('--level ' + level + ' 不在适配器 levels() 里（可用：' + levels.map((entry) => entry.id).join(', ') + '）');
      }
      const positions = normalizePositions(adapter);
      const baselineFile = resolve(options.baseline);
      const runs = runBench(adapter, level, positions, options);
      const baseline = options.update ? null : readBaseline(baselineFile);
      if (options.update || baseline === null) {
        const data = baselineMeta(runs, { ...options, level }, adapterPath(options.adapter));
        writeBaseline(baselineFile, data);
        const warnings = options.update ? [] : ['未找到基线，已自动生成；后续运行将对比它（重建请用 --update）'];
        report = makeReport(options, {
          mode: options.update ? 'update' : 'update',
          adapter: adapterPath(options.adapter),
          baseline: baselineFile,
          level,
          positions: positions.length,
          runs,
          summary: { fail: 0, warn: 0, changed: 0, positions: runs.length },
          warnings,
        });
      } else {
        const compared = compareRuns(runs, baseline, options);
        report = makeReport(options, {
          mode: 'compare',
          adapter: adapterPath(options.adapter),
          baseline: baselineFile,
          baselineGeneratedAt: baseline.generatedAt || null,
          level,
          positions: positions.length,
          runs,
          diffs: compared.diffs,
          summary: compared.summary,
          avgScoreDelta: compared.avgScoreDelta,
          warnings: compared.warnings,
          ok: compared.summary.fail === 0,
        });
      }
    }
    report.elapsedMs = Date.now() - startedAt;
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else console.log(renderHuman(report));
    return report.ok ? 0 : 1;
  } catch (error) {
    const message = error instanceof CliError ? error.message : ((error && error.message) || String(error));
    console.error('[aibench] 错误：' + message);
    if (wantsJson) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));

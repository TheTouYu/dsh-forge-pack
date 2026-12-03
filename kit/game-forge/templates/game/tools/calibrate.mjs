#!/usr/bin/env node
// tools/calibrate.mjs — 相邻难度阶自对弈矩阵（适配器驱动、零依赖、无网络、中文输出）。
//
// 默认读 tools/ai.adapter.mjs；--self-test 用内置玩具适配器（取数游戏）证明工具与适配器接口可用。
// 接口、目标胜率带与样本量规则见 docs/DIFFICULTY.md。
//
// 用法:
//   node tools/calibrate.mjs [--levels 3,4] [--games 6] [--time-ms 120] [--min-winrate 0.55]
//        [--min-decisive 4] [--seed 20261203] [--max-plies 120] [--adapter tools/ai.adapter.mjs]
//        [--baseline <旧引擎适配器目录|文件>] [--self-test] [--json] [--help]
//
// 口径:
//   - 相邻阶（弱, 强）轮流先后手各打 --games 局；和棋不计入胜率分母。
//   - 决出胜负 < --min-decisive 局 → WARN（小样本只作方向）；强阶胜率 < 50% → FAIL；< --min-winrate → WARN。
//   - --baseline 进入 A/B 模式：当前适配器 vs 基线适配器同阶自对弈（规则用当前适配器，基线只提供 engine）。
//   - --self-test 不读任何游戏代码，自检通过即证明模板可用。
//
// 退出码: 0 全部 PASS/WARN；1 存在 FAIL 或参数/适配器错误（中文说明）。
import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const HELP = [
  'calibrate — 相邻难度阶自对弈矩阵（适配器驱动、零依赖、无网络、中文输出）',
  '',
  '用法: node tools/calibrate.mjs [选项]',
  '',
  '选项:',
  '  --adapter <path>     适配器文件（默认 tools/ai.adapter.mjs；目录则取其中 ai.adapter.mjs）',
  '  --levels <a,b>       只校准这些难度阶（默认适配器全部相邻阶）',
  '  --games <n>          每对局数（默认 6；轮流先后手）',
  '  --time-ms <n>        每步思考时间预算（默认 120ms，可用适配器 params(level).timeMs 覆盖）',
  '  --min-winrate <0-1>  强阶目标胜率下限（默认 0.55）',
  '  --min-decisive <n>   最少决出胜负局数，低于此只 WARN（默认 4）',
  '  --seed <n>           固定随机种子，保证可复现（默认 20261203）',
  '  --max-plies <n>      单局最大手数，超过记和棋（默认 120）',
  '  --baseline <path>    A/B 模式：旧引擎适配器目录/文件（只读 engine，可与当前适配器对比）',
  '  --self-test          用内置玩具适配器自检（不读游戏代码，CI 可用，默认每对 30 局）',
  '  --json               输出稳定 JSON 结构',
  '  --help               显示本帮助',
  '',
  '判定: 决出胜负 < min-decisive → WARN；强阶胜率 < 50% → FAIL；< min-winrate → WARN；否则 PASS。',
  '适配器接口: levels / initial / apply / status / engine / key / params（见 docs/DIFFICULTY.md）。',
].join('\n');

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

function pct(value) {
  return Math.round(value * 100) + '%';
}

function requireNumber(raw, flag, options) {
  const settings = options || {};
  const value = Number(raw);
  if (raw === undefined || raw === null || raw === '' || !Number.isFinite(value)) {
    fail(flag + ' 需要一个数字（收到：' + JSON.stringify(raw === undefined ? null : raw) + '）');
  }
  if (settings.integer && !Number.isInteger(value)) {
    fail(flag + ' 需要整数（收到：' + raw + '）');
  }
  if (settings.min !== undefined && value < settings.min) {
    fail(flag + ' 不能小于 ' + settings.min + '（收到：' + raw + '）');
  }
  if (settings.max !== undefined && value > settings.max) {
    fail(flag + ' 不能大于 ' + settings.max + '（收到：' + raw + '）');
  }
  return value;
}

function parseLevelsArg(raw) {
  if (!raw || raw.startsWith('--')) fail('--levels 需要一个逗号分隔的阶列表（例如 3,4）');
  const tokens = raw.split(',').map((token) => token.trim()).filter(Boolean);
  if (tokens.length === 0) fail('--levels 不能为空（例如 3,4）');
  return tokens;
}

function parseArgs(argv) {
  const options = {
    adapter: 'tools/ai.adapter.mjs',
    levels: null,
    games: 6,
    gamesExplicit: false,
    timeMs: 120,
    timeMsExplicit: false,
    seed: 20261203,
    maxPlies: 120,
    minWinrate: 0.55,
    minDecisive: 4,
    baseline: null,
    selfTest: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--json') { options.json = true; continue; }
    if (arg === '--self-test') { options.selfTest = true; continue; }
    if (arg === '--adapter' || arg === '--baseline') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) fail(arg + ' 需要一个路径');
      if (arg === '--adapter') options.adapter = value;
      else options.baseline = value;
      i += 1;
      continue;
    }
    if (arg === '--levels') { options.levels = parseLevelsArg(argv[i + 1]); i += 1; continue; }
    if (arg === '--games') { options.games = requireNumber(argv[i + 1], '--games', { integer: true, min: 2, max: 1000 }); options.gamesExplicit = true; i += 1; continue; }
    if (arg === '--time-ms') { options.timeMs = requireNumber(argv[i + 1], '--time-ms', { integer: true, min: 0, max: 60000 }); options.timeMsExplicit = true; i += 1; continue; }
    if (arg === '--seed') { options.seed = requireNumber(argv[i + 1], '--seed', { integer: true, min: 0 }); i += 1; continue; }
    if (arg === '--max-plies') { options.maxPlies = requireNumber(argv[i + 1], '--max-plies', { integer: true, min: 2, max: 2000 }); i += 1; continue; }
    if (arg === '--min-winrate') { options.minWinrate = requireNumber(argv[i + 1], '--min-winrate', { min: 0, max: 1 }); i += 1; continue; }
    if (arg === '--min-decisive') { options.minDecisive = requireNumber(argv[i + 1], '--min-decisive', { integer: true, min: 1 }); i += 1; continue; }
    if (arg === '--baseline' || arg === '--allow-change') {
      fail(arg + ' 不属于 calibrate（--baseline 用法见上；--allow-change 是 aibench 的选项）');
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    fail('多余的参数：' + arg + '（calibrate 不需要位置参数）');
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

function normalizeAdapter(mod, source, mode) {
  const adapter = mod && mod.default ? mod.default : mod;
  if (!adapter || typeof adapter !== 'object') {
    fail('适配器格式错误：' + source + ' 需要 export default { ... }（接口见 docs/DIFFICULTY.md）');
  }
  const required = mode === 'bench'
    ? ['levels', 'positions', 'engine']
    : ['levels', 'initial', 'apply', 'status', 'engine', 'key'];
  for (const name of required) {
    if (typeof adapter[name] !== 'function') {
      fail('适配器缺少 ' + name + '()：' + source + '（' + (mode === 'bench' ? 'aibench' : 'calibrate') + ' 接口见 docs/DIFFICULTY.md）');
    }
  }
  return adapter;
}

async function loadAdapter(target, label, mode) {
  const absolute = adapterPath(target);
  let mod;
  try {
    mod = await import(pathToFileURL(absolute).href + '?gf=' + Date.now() + '-' + Math.random().toString(36).slice(2));
  } catch (error) {
    fail(label + '失败：' + absolute + '（' + ((error && error.message) || String(error)) + '）'
      + '\n提示：--adapter 需指向 export default 的 .mjs 文件；可先用 --self-test 验证工具本身。');
  }
  return normalizeAdapter(mod, absolute, mode);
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

function selectLevels(allLevels, requested) {
  if (!requested) return allLevels;
  const wanted = new Set(requested.map(String));
  const selected = allLevels.filter((level) => wanted.has(String(level.id)));
  for (const token of requested) {
    if (!allLevels.some((level) => String(level.id) === String(token))) {
      fail('--levels 中的 ' + token + ' 不在适配器 levels() 里（可用：' + allLevels.map((level) => level.id).join(', ') + '）');
    }
  }
  if (selected.length < 2) fail('至少需要两个难度阶才能算相邻对（--levels 当前只选了 ' + selected.length + ' 个）');
  return selected;
}

function normalizeStatus(value) {
  if (value === null || value === undefined) return null;
  if (value === 'draw') return 'draw';
  if (value === 'red' || value === 'first') return 'first';
  if (value === 'black' || value === 'second') return 'second';
  fail('适配器 status() 返回非法值：' + JSON.stringify(value) + '（允许 red / black / draw / null，first/second 为别名）');
}

function mixSeed(seed, ply, salt) {
  let value = ((seed >>> 0) ^ Math.imul((ply + 1) >>> 0, 0x9e3779b1) ^ Math.imul(((salt >>> 0) + 1) >>> 0, 0x85ebca6b)) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d) >>> 0;
  value ^= value >>> 15;
  return value >>> 0;
}

function timeFor(adapter, level, options) {
  if (options.timeMsExplicit) return options.timeMs;
  if (typeof adapter.params === 'function') {
    let params;
    try { params = adapter.params(level.id); } catch (error) { fail('适配器 params() 抛错：' + ((error && error.message) || error)); }
    if (params && Number.isFinite(Number(params.timeMs))) return Math.max(0, Number(params.timeMs));
  }
  return options.timeMs;
}

function playGame(context) {
  let state;
  try { state = context.rules.initial(); } catch (error) { fail('适配器 initial() 抛错：' + ((error && error.message) || error)); }
  if (!state || typeof state !== 'object') fail('适配器 initial() 必须返回状态对象');
  let plies = 0;
  while (true) {
    let status;
    try { status = normalizeStatus(context.rules.status(state)); } catch (error) {
      if (error instanceof CliError) throw error;
      fail('适配器 status() 抛错：' + ((error && error.message) || error));
    }
    if (status === 'first' || status === 'second' || status === 'draw') return { winner: status, plies };
    if (plies >= context.maxPlies) return { winner: 'draw', plies };
    const firstSide = plies % 2 === 0;
    const engineAdapter = firstSide ? context.firstAdapter : context.secondAdapter;
    const level = firstSide ? context.firstLevel : context.secondLevel;
    const timeMs = firstSide ? context.firstTimeMs : context.secondTimeMs;
    let engine;
    try {
      engine = engineAdapter.engine(level, { timeMs: timeMs, seed: mixSeed(context.seed, plies, firstSide ? 0 : 1) });
    } catch (error) {
      fail('适配器 engine() 抛错：' + ((error && error.message) || error) + '（' + context.label + '）');
    }
    if (!engine || typeof engine.move !== 'function') {
      fail('适配器 engine() 必须返回 { move(state) }（' + context.label + '）');
    }
    let move;
    try { move = engine.move(state); } catch (error) { fail('引擎 move() 抛错：' + ((error && error.message) || error) + '（' + context.label + '）'); }
    if (move === null || move === undefined) return { winner: 'draw', plies };
    let next;
    try { next = context.rules.apply(state, move); } catch (error) { fail('适配器 apply() 抛错：' + ((error && error.message) || error) + '（' + context.label + '）'); }
    if (!next || typeof next !== 'object') fail('适配器 apply() 必须返回新状态对象（' + context.label + '）');
    const before = context.rules.key(state);
    const after = context.rules.key(next);
    if (before === after) {
      fail('适配器 apply() 后 key() 未变化：落子可能没有真正生效（' + context.label + '，move=' + JSON.stringify(move) + '）');
    }
    state = next;
    plies += 1;
  }
}

function judgePair(pair, options) {
  const decisive = pair.strongWins + pair.weakWins;
  const winrate = decisive > 0 ? pair.strongWins / decisive : null;
  const notes = [];
  let verdict = 'PASS';
  if (decisive < options.minDecisive) {
    verdict = 'WARN';
    notes.push('决出胜负 ' + decisive + ' 局 < ' + options.minDecisive + '，小样本只作方向');
    if (winrate !== null && winrate < 0.5) notes.push('小样本下顺序反转（' + pct(winrate) + '），建议加 --games 复测');
  } else if (winrate !== null && winrate < 0.5) {
    verdict = 'FAIL';
    notes.push('顺序反转：强阶胜率 ' + pct(winrate) + ' < 50%');
  } else if (winrate !== null && winrate < options.minWinrate) {
    verdict = 'WARN';
    notes.push('强阶胜率 ' + pct(winrate) + ' < 目标 ' + pct(options.minWinrate));
  } else if (winrate === null) {
    verdict = 'WARN';
    notes.push('全部和棋，统计功效不足');
  }
  return {
    decisive,
    winrate,
    verdict,
    notes,
    avgPlies: pair.games > 0 ? Math.round((pair.pliesTotal / pair.games) * 10) / 10 : null,
  };
}

function judgeAB(row, options) {
  const decisive = row.currentWins + row.baselineWins;
  const winrate = decisive > 0 ? row.currentWins / decisive : null;
  const notes = [];
  let verdict = 'PASS';
  if (decisive < options.minDecisive) {
    verdict = 'WARN';
    notes.push('决出胜负 ' + decisive + ' 局 < ' + options.minDecisive + '，小样本只作方向');
  } else if (winrate !== null && winrate < 0.4) {
    verdict = 'FAIL';
    notes.push('当前引擎明显弱于基线：胜率 ' + pct(winrate) + ' < 40%');
  } else if (winrate !== null && winrate < 0.5) {
    verdict = 'WARN';
    notes.push('当前引擎未占优：胜率 ' + pct(winrate) + ' < 50%');
  } else if (winrate === null) {
    verdict = 'WARN';
    notes.push('全部和棋，统计功效不足');
  }
  return {
    decisive,
    winrate,
    verdict,
    notes,
    avgPlies: row.games > 0 ? Math.round((row.pliesTotal / row.games) * 10) / 10 : null,
  };
}

function summarize(rows) {
  const summary = { pass: 0, warn: 0, fail: 0 };
  for (const row of rows) {
    if (row.verdict === 'PASS') summary.pass += 1;
    else if (row.verdict === 'WARN') summary.warn += 1;
    else summary.fail += 1;
  }
  return summary;
}

function runMatrix(options, adapter, mode, adapterLabel) {
  const allLevels = normalizeLevels(adapter);
  const selected = selectLevels(allLevels, options.levels);
  const rows = [];
  for (let index = 0; index < selected.length - 1; index += 1) {
    const weak = selected[index];
    const strong = selected[index + 1];
    const pairIndex = index;
    let strongWins = 0;
    let weakWins = 0;
    let draws = 0;
    let pliesTotal = 0;
    for (let game = 0; game < options.games; game += 1) {
      const strongIsFirst = game % 2 === 0;
      const firstLevel = strongIsFirst ? strong : weak;
      const secondLevel = strongIsFirst ? weak : strong;
      const result = playGame({
        rules: adapter,
        firstAdapter: adapter,
        secondAdapter: adapter,
        firstLevel: firstLevel.id,
        secondLevel: secondLevel.id,
        firstTimeMs: timeFor(adapter, firstLevel, options),
        secondTimeMs: timeFor(adapter, secondLevel, options),
        seed: mixSeed(options.seed, game, pairIndex * 131 + 7),
        maxPlies: options.maxPlies,
        label: '弱阶 ' + weak.label + ' / 强阶 ' + strong.label,
      });
      pliesTotal += result.plies;
      if (result.winner === 'first') { if (strongIsFirst) strongWins += 1; else weakWins += 1; }
      else if (result.winner === 'second') { if (strongIsFirst) weakWins += 1; else strongWins += 1; }
      else draws += 1;
    }
    const judged = judgePair({ strongWins, weakWins, draws, pliesTotal, games: options.games }, options);
    rows.push({
      weak: weak.id,
      strong: strong.id,
      weakLabel: weak.label,
      strongLabel: strong.label,
      games: options.games,
      strongWins,
      weakWins,
      draws,
      decisive: judged.decisive,
      winrate: judged.winrate,
      avgPlies: judged.avgPlies,
      verdict: judged.verdict,
      notes: judged.notes,
    });
  }
  const summary = summarize(rows);
  const warnings = [];
  if (mode === 'self-test') {
    warnings.push('--self-test 使用内置玩具适配器（取数游戏），只验证工具与适配器接口可用，不代表真实游戏强度。');
  }
  return {
    ok: summary.fail === 0,
    mode,
    adapter: adapterLabel,
    config: {
      games: options.games,
      timeMs: options.timeMs,
      timeMsExplicit: options.timeMsExplicit,
      seed: options.seed,
      maxPlies: options.maxPlies,
      minWinrate: options.minWinrate,
      minDecisive: options.minDecisive,
      levels: selected.map((level) => level.id),
      baseline: options.baseline === null ? null : adapterPath(options.baseline),
    },
    pairs: rows,
    summary,
    elapsedMs: 0,
    warnings,
  };
}

function runAB(options, current, baseline) {
  const currentLevels = normalizeLevels(current);
  const selected = selectLevels(currentLevels, options.levels);
  const rows = [];
  for (const level of selected) {
    let currentWins = 0;
    let baselineWins = 0;
    let draws = 0;
    let pliesTotal = 0;
    for (let game = 0; game < options.games; game += 1) {
      const currentIsFirst = game % 2 === 0;
      const result = playGame({
        rules: current,
        firstAdapter: currentIsFirst ? current : baseline,
        secondAdapter: currentIsFirst ? baseline : current,
        firstLevel: level.id,
        secondLevel: level.id,
        firstTimeMs: timeFor(current, level, options),
        secondTimeMs: timeFor(baseline, level, options),
        seed: mixSeed(options.seed, game, 991 + game),
        maxPlies: options.maxPlies,
        label: 'A/B 阶 ' + level.label,
      });
      pliesTotal += result.plies;
      if (result.winner === 'first') {
        if (currentIsFirst) currentWins += 1; else baselineWins += 1;
      } else if (result.winner === 'second') {
        if (currentIsFirst) baselineWins += 1; else currentWins += 1;
      } else draws += 1;
    }
    const row = { level: level.id, levelLabel: level.label, games: options.games, currentWins, baselineWins, draws, pliesTotal };
    const judged = judgeAB(row, options);
    rows.push({
      level: row.level,
      levelLabel: row.levelLabel,
      games: row.games,
      currentWins,
      baselineWins,
      draws,
      decisive: judged.decisive,
      winrate: judged.winrate,
      avgPlies: judged.avgPlies,
      verdict: judged.verdict,
      notes: judged.notes,
    });
  }
  const summary = summarize(rows);
  return {
    ok: summary.fail === 0,
    mode: 'ab',
    adapter: adapterPath(options.adapter),
    baselineAdapter: adapterPath(options.baseline),
    config: {
      games: options.games,
      timeMs: options.timeMs,
      timeMsExplicit: options.timeMsExplicit,
      seed: options.seed,
      maxPlies: options.maxPlies,
      minWinrate: options.minWinrate,
      minDecisive: options.minDecisive,
      levels: selected.map((level) => level.id),
      baseline: adapterPath(options.baseline),
    },
    comparisons: rows,
    summary,
    elapsedMs: 0,
    warnings: ['A/B 模式要求基线适配器与当前适配器使用相同的 state 格式和 levels() id，通常只替换 engine()。'],
  };
}

function renderHuman(report) {
  const lines = [];
  if (report.mode === 'ab') {
    lines.push('=== 新旧引擎 A/B 自对弈（当前 vs 基线）===');
    lines.push('当前适配器：' + report.adapter);
    lines.push('基线适配器：' + report.baselineAdapter);
  } else if (report.mode === 'self-test') {
    lines.push('=== calibrate --self-test（内置玩具适配器 · 取数游戏）===');
  } else {
    lines.push('=== 相邻难度阶自对弈矩阵 ===');
    lines.push('适配器：' + report.adapter);
  }
  const cfg = report.config;
  lines.push('口径：每对 ' + cfg.games + ' 局轮流先后手 · 每步 timeMs=' + cfg.timeMs + ' · seed=' + cfg.seed
    + ' · maxPlies=' + cfg.maxPlies + ' · 目标胜率 >=' + pct(cfg.minWinrate)
    + ' · 决出胜负 <' + cfg.minDecisive + ' 局只 WARN');
  lines.push('');
  if (report.mode === 'ab') {
    lines.push('阶        局数  当前胜  基线胜   和   当前胜率  平均手数  判定');
    for (const row of report.comparisons) {
      lines.push(String(row.levelLabel).padEnd(10)
        + String(row.games).padStart(4)
        + String(row.currentWins).padStart(7)
        + String(row.baselineWins).padStart(7)
        + String(row.draws).padStart(5)
        + (row.winrate === null ? '-' : pct(row.winrate)).padStart(9)
        + String(row.avgPlies === null ? '-' : row.avgPlies).padStart(9)
        + '  ' + row.verdict + (row.notes.length ? '（' + row.notes.join('；') + '）' : ''));
    }
  } else {
    lines.push('弱阶            强阶            局数  强胜  弱胜   和   强胜率  平均手数  判定');
    for (const row of report.pairs) {
      lines.push(String(row.weakLabel).padEnd(15)
        + String(row.strongLabel).padEnd(15)
        + String(row.games).padStart(4)
        + String(row.strongWins).padStart(6)
        + String(row.weakWins).padStart(6)
        + String(row.draws).padStart(5)
        + (row.winrate === null ? '-' : pct(row.winrate)).padStart(9)
        + String(row.avgPlies === null ? '-' : row.avgPlies).padStart(9)
        + '  ' + row.verdict + (row.notes.length ? '（' + row.notes.join('；') + '）' : ''));
    }
  }
  lines.push('');
  lines.push('汇总：PASS ' + report.summary.pass + ' / WARN ' + report.summary.warn + ' / FAIL ' + report.summary.fail
    + ' · 用时 ' + report.elapsedMs + 'ms');
  for (const warning of report.warnings) lines.push('提示：' + warning);
  if (report.summary.fail > 0) {
    lines.push('校准 FAIL：存在顺序反转或明显强度回归，先修引擎/参数再发布（见 docs/DIFFICULTY.md）。');
  } else if (report.summary.warn > 0) {
    lines.push('校准 PASS（含 WARN：小样本或未达目标带，按口径不阻塞发布，建议加 --games 复测）。');
  } else {
    lines.push('校准 PASS：相邻阶顺序单调，强阶胜率达到目标带。');
  }
  return lines.join('\n');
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
      const adapter = toy.createToyAdapter();
      const selfOptions = { ...options };
      if (!selfOptions.gamesExplicit) selfOptions.games = 30;
      report = runMatrix(selfOptions, adapter, 'self-test', '内置玩具适配器（取数游戏）');
    } else if (options.baseline) {
      const current = await loadAdapter(options.adapter, '加载适配器', 'calibrate');
      const baseline = await loadAdapter(options.baseline, '加载基线适配器', 'calibrate');
      report = runAB(options, current, baseline);
    } else {
      const adapter = await loadAdapter(options.adapter, '加载适配器', 'calibrate');
      report = runMatrix(options, adapter, 'matrix', adapterPath(options.adapter));
    }
    report.elapsedMs = Date.now() - startedAt;
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else console.log(renderHuman(report));
    return report.ok ? 0 : 1;
  } catch (error) {
    const message = error instanceof CliError ? error.message : ((error && error.message) || String(error));
    console.error('[calibrate] 错误：' + message);
    if (wantsJson) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));

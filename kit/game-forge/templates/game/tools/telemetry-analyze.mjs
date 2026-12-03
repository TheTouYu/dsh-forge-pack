#!/usr/bin/env node
// tools/telemetry-analyze.mjs — 玩家数据（遥测）分析模板。
// 零依赖（仅 node: 内置模块）、无网络、中文输出。契约见 docs/TELEMETRY.md。
//
// 用法:
//   node tools/telemetry-analyze.mjs <数据.json> [--serious-min-ms 3000] [--min-sample 30]
//        [--json] [--out <报告.md>] [--help]
//
// 口径:
//   - 认真局 = 每手平均耗时 >= --serious-min-ms（默认 3000ms）；快速局忽略胜负但计数。
//   - 胜率 = 胜 / (胜 + 负)，和棋单列；样本 < --min-sample 时只给方向。
//   - 输出「建议观察清单」= 实验建议，不是自动改参结论。
//
// 退出码: 0 分析完成（可能含 WARN）；1 参数 / 文件 / JSON 错误（中文说明）。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const HELP = [
  'telemetry-analyze — 玩家数据（遥测）分析模板（零依赖、无网络、中文输出）',
  '',
  '用法: node tools/telemetry-analyze.mjs <数据.json> [选项]',
  '',
  '选项:',
  '  --serious-min-ms <n>  认真局阈值：每手平均耗时 >= n 毫秒（默认 3000）',
  '  --min-sample <n>      每个统计组的最小样本数，低于此只给方向（默认 30）',
  '  --json                输出稳定 JSON 结构（便于 CI / 脚本 / 测试）',
  '  --out <path>          额外写 Markdown 报告（例如 project/metrics/telemetry-report.md）',
  '  --help                显示本帮助',
  '',
  '口径: 认真局 = seconds*1000/plies >= serious-min-ms；快速局忽略胜负但计数；',
  '      胜率 = 胜/(胜+负)，和棋单列；样本不足时输出「建议观察清单」而不是结论。',
  '输入: 见 docs/TELEMETRY.md 的导出 schema（app / schemaVersion / matches[]）。',
  '隐私: 本工具只读本地文件，不上传、不联网、不记录设备标识。',
].join('\n');

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

function parseArgs(argv) {
  const out = { file: null, seriousMinMs: 3000, minSample: 30, json: false, out: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      out.help = true;
      continue;
    }
    if (arg === '--json') {
      out.json = true;
      continue;
    }
    if (arg === '--serious-min-ms' || arg === '--min-sample') {
      const raw = argv[i + 1];
      const value = Number(raw);
      if (!Number.isFinite(value) || value <= 0) {
        fail(arg + ' 需要一个正数（收到：' + JSON.stringify(raw) + '）');
      }
      if (arg === '--serious-min-ms') out.seriousMinMs = value;
      else out.minSample = Math.floor(value);
      i += 1;
      continue;
    }
    if (arg === '--out') {
      const target = argv[i + 1];
      if (!target || target.startsWith('--')) fail('--out 需要一个 Markdown 文件路径');
      out.out = target;
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    if (out.file) fail('只能指定一个数据文件（多余参数：' + arg + '）');
    out.file = arg;
  }
  if (!out.help && !out.file) fail('缺少数据文件参数（用 --help 查看用法）');
  return out;
}

function rateOf(row) {
  const decisive = row.win + row.loss;
  return decisive > 0 ? row.win / decisive : null;
}

function pct(value) {
  return Math.round(value * 100) + '%';
}

function levelLabel(value) {
  if (value === undefined || value === null || value === '') return '(未标关卡)';
  return String(value);
}

function sortLevels(rows) {
  return rows.sort((a, b) => {
    const an = Number(a.level);
    const bn = Number(b.level);
    const aNum = Number.isFinite(an);
    const bNum = Number.isFinite(bn);
    if (aNum && bNum) return an - bn;
    if (aNum) return -1;
    if (bNum) return 1;
    return String(a.level).localeCompare(String(b.level), 'zh-Hans-CN');
  });
}

const RESULTS = new Set(['win', 'loss', 'draw']);
const VOTES = new Set(['tooEasy', 'justRight', 'tooHard']);
const VOTE_LABELS = { tooEasy: '偏易', justRight: '刚好', tooHard: '偏难' };

function newLevelRow(level) {
  return {
    level,
    total: 0,
    serious: 0,
    quick: 0,
    win: 0,
    loss: 0,
    draw: 0,
    votes: { tooEasy: 0, justRight: 0, tooHard: 0 },
  };
}

function analyze(data, options) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('导出数据顶层必须是 JSON 对象');
  }
  const warnings = [];
  if (data.schemaVersion !== 1) {
    warnings.push('schemaVersion 不是 1（实际 ' + JSON.stringify(data.schemaVersion) + '），按兼容模式继续');
  }
  if (typeof data.app !== 'string' || !data.app) {
    warnings.push('缺少 app 字段（按「未知应用」继续）');
  }
  if (!Array.isArray(data.matches)) {
    fail('缺少 matches 数组：无法分析对局记录（见 docs/TELEMETRY.md）');
  }

  const totals = {
    total: data.matches.length,
    invalid: 0,
    missingTiming: 0,
    badResult: 0,
    badVote: 0,
    serious: 0,
    quick: 0,
    win: 0,
    loss: 0,
    draw: 0,
    votes: { tooEasy: 0, justRight: 0, tooHard: 0 },
    undo: 0,
    hint: 0,
    pliesSum: 0,
    pliesCount: 0,
    movesMatches: 0,
    movesCount: 0,
  };
  const levelMap = new Map();
  const reasons = new Map();

  for (let index = 0; index < data.matches.length; index += 1) {
    const match = data.matches[index];
    if (!match || typeof match !== 'object' || Array.isArray(match)) {
      totals.invalid += 1;
      continue;
    }
    const key = levelLabel(match.level);
    if (!levelMap.has(key)) levelMap.set(key, newLevelRow(key));
    const row = levelMap.get(key);
    row.total += 1;

    const plies = Number(match.plies);
    const seconds = Number(match.seconds);
    const hasTiming = Number.isFinite(plies) && plies > 0 && Number.isFinite(seconds) && seconds >= 0;
    let kind = 'unknown';
    if (hasTiming) {
      const avgMs = (seconds * 1000) / plies;
      kind = avgMs >= options.seriousMinMs ? 'serious' : 'quick';
      totals[kind] += 1;
      row[kind] += 1;
      totals.pliesSum += plies;
      totals.pliesCount += 1;
    } else {
      totals.missingTiming += 1;
    }

    const resultOk = RESULTS.has(match.result);
    if (!resultOk) totals.badResult += 1;
    if (kind === 'serious' && resultOk) {
      totals[match.result] += 1;
      row[match.result] += 1;
    }

    if (match.difficultyVote !== undefined && match.difficultyVote !== null && match.difficultyVote !== '') {
      if (VOTES.has(match.difficultyVote)) {
        totals.votes[match.difficultyVote] += 1;
        row.votes[match.difficultyVote] += 1;
      } else {
        totals.badVote += 1;
      }
    }

    if (match.undo) totals.undo += 1;
    if (match.hint) totals.hint += 1;
    if (match.reason) {
      const reason = String(match.reason);
      reasons.set(reason, (reasons.get(reason) || 0) + 1);
    }
    if (Array.isArray(match.moves)) {
      totals.movesMatches += 1;
      totals.movesCount += match.moves.length;
    }
  }

  if (totals.invalid > 0) warnings.push(totals.invalid + ' 条对局不是对象，已跳过');
  if (totals.missingTiming > 0) warnings.push(totals.missingTiming + ' 条对局缺少合法 plies/seconds，未计入认真/快速口径');
  if (totals.badResult > 0) warnings.push(totals.badResult + ' 条对局 result 不是 win/loss/draw，已跳过胜负统计');
  if (totals.badVote > 0) warnings.push(totals.badVote + ' 条对局 difficultyVote 非法，已忽略该票');

  const levelRows = sortLevels([...levelMap.values()]).map((row) => {
    const rate = rateOf(row);
    const sampleEnough = row.serious >= options.minSample;
    const rowWarnings = [];
    if (row.serious > 0 && !sampleEnough) {
      rowWarnings.push('认真局 ' + row.serious + ' < ' + options.minSample + '，该关只给方向');
    }
    return {
      level: row.level,
      total: row.total,
      serious: row.serious,
      quick: row.quick,
      win: row.win,
      loss: row.loss,
      draw: row.draw,
      winrate: rate,
      votes: row.votes,
      sampleEnough,
      warnings: rowWarnings,
    };
  });

  const overallRate = rateOf(totals);
  if (totals.serious < options.minSample) {
    warnings.push('认真局样本 ' + totals.serious + ' < ' + options.minSample + '：结论仅供方向参考（可用 --min-sample 调整口径）');
  }
  for (const row of levelRows) {
    if (row.warnings.length) warnings.push(row.level + '：' + row.warnings[0]);
  }

  const observations = [];
  if (totals.serious < options.minSample) {
    observations.push('认真局样本 ' + totals.serious + ' < ' + options.minSample + '：只给方向，不要据此直接改数值；建议继续收集，或临时调低 --min-sample 做快速排查。');
  }
  for (const row of levelRows) {
    if (row.serious < 3 || row.winrate === null) continue;
    if (row.winrate < 0.4) {
      observations.push(row.level + ' 认真局胜率 ' + pct(row.winrate) + '（' + row.serious + ' 局）偏低 → 建议观察：该关是否过难、规则是否清楚；用难度票与对局录像交叉验证。');
    } else if (row.winrate > 0.85) {
      observations.push(row.level + ' 认真局胜率 ' + pct(row.winrate) + '（' + row.serious + ' 局）偏高 → 建议观察：该关是否过易或 AI 放水；确认后再决定是否上调。');
    }
  }
  const totalVotes = totals.votes.tooEasy + totals.votes.justRight + totals.votes.tooHard;
  if (totalVotes >= 3) {
    if (totals.votes.tooHard / totalVotes > 0.5) {
      observations.push('全量难度票「偏难」占 ' + pct(totals.votes.tooHard / totalVotes) + ' → 建议观察：整体偏难还是引导不足；先看低关卡认真局胜率再决定是否调参。');
    } else if (totals.votes.tooEasy / totalVotes > 0.5) {
      observations.push('全量难度票「偏易」占 ' + pct(totals.votes.tooEasy / totalVotes) + ' → 建议观察：是否需要增加中后期挑战；不要只看单关胜率。');
    }
  }
  for (const row of levelRows) {
    const votes = row.votes.tooEasy + row.votes.justRight + row.votes.tooHard;
    if (row.serious < 3 || votes < 3) continue;
    if (row.votes.tooHard / votes > 0.5) {
      observations.push(row.level + ' 难度票「偏难」占 ' + pct(row.votes.tooHard / votes) + '（' + votes + ' 票）→ 建议观察：该关参数是否过强，或失败反馈不清。');
    }
  }
  const timed = totals.serious + totals.quick;
  if (timed >= 3 && totals.quick / timed > 0.5) {
    observations.push('快速局占 ' + pct(totals.quick / timed) + '（每手平均 < ' + options.seriousMinMs + 'ms）→ 建议观察：是否刷局/挂机；验收时请玩家认真玩 5 局后再导出。');
  }
  if (totals.serious >= 5 && (totals.undo + totals.hint) / totals.serious > 0.5) {
    observations.push('认真局中撤销/提示使用率 ' + pct((totals.undo + totals.hint) / totals.serious) + ' → 建议观察：难度与引导是否匹配，避免用撤销掩盖挫败。');
  }
  if (observations.length === 0) {
    observations.push('暂无需要立即关注的观察点：保持当前口径继续收集样本，样本足够后再决定调整。');
  }

  const extras = {
    hasStats: !!(data.stats && typeof data.stats === 'object'),
    achievements: Array.isArray(data.achievements) ? data.achievements.length : 0,
    hasAiMemory: !!(data.aiMemory && typeof data.aiMemory === 'object'),
  };

  return {
    ok: true,
    app: typeof data.app === 'string' && data.app ? data.app : '(未知应用)',
    schemaVersion: data.schemaVersion === undefined ? null : data.schemaVersion,
    configVersion: data.configVersion === undefined ? null : data.configVersion,
    exportedAt: data.exportedAt === undefined ? null : data.exportedAt,
    generatedAt: new Date().toISOString(),
    config: { seriousMinMs: options.seriousMinMs, minSample: options.minSample },
    totals: {
      matches: totals.total,
      invalid: totals.invalid,
      missingTiming: totals.missingTiming,
      badResult: totals.badResult,
      badVote: totals.badVote,
      serious: totals.serious,
      quick: totals.quick,
      win: totals.win,
      loss: totals.loss,
      draw: totals.draw,
      winrate: overallRate,
      avgPlies: totals.pliesCount > 0 ? Math.round((totals.pliesSum / totals.pliesCount) * 10) / 10 : null,
      seriousShare: timed > 0 ? totals.serious / timed : null,
    },
    levels: levelRows,
    votes: totals.votes,
    behavior: {
      undo: totals.undo,
      hint: totals.hint,
      reasons: [...reasons.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => (b.count - a.count) || a.reason.localeCompare(b.reason, 'zh-Hans-CN')),
      matchesWithMoves: totals.movesMatches,
      avgMoves: totals.movesMatches > 0 ? Math.round((totals.movesCount / totals.movesMatches) * 10) / 10 : null,
    },
    extras,
    warnings,
    observations,
  };
}

function renderHuman(report) {
  const lines = [];
  lines.push('玩家数据分析 · ' + report.app + ' · schemaVersion=' + String(report.schemaVersion));
  lines.push('阈值：认真局 >= ' + report.config.seriousMinMs + 'ms/手 · 最小样本 ' + report.config.minSample);
  lines.push('导出时间：' + (report.exportedAt || '(未知)') + ' · 分析时间：' + report.generatedAt);
  const t = report.totals;
  lines.push('');
  lines.push('对局 ' + t.matches + ' 条：认真 ' + t.serious + ' · 快速 ' + t.quick
    + ' · 缺少计时 ' + t.missingTiming + ' · 非法 ' + t.invalid);
  lines.push('认真局胜负：胜 ' + t.win + ' · 负 ' + t.loss + ' · 和 ' + t.draw
    + ' · 胜率 ' + (t.winrate === null ? '-' : pct(t.winrate))
    + ' · 平均 ' + (t.avgPlies === null ? '-' : t.avgPlies) + ' 手');
  lines.push('');
  lines.push('关卡            认真   快速   胜   负   和   胜率    难度票(易/正/难)');
  if (report.levels.length === 0) {
    lines.push('(无对局)');
  }
  for (const row of report.levels) {
    const votes = row.votes.tooEasy + '/' + row.votes.justRight + '/' + row.votes.tooHard;
    lines.push(
      String(row.level).padEnd(16)
      + String(row.serious).padStart(4)
      + String(row.quick).padStart(7)
      + String(row.win).padStart(5)
      + String(row.loss).padStart(4)
      + String(row.draw).padStart(4)
      + '   ' + (row.winrate === null ? '-' : pct(row.winrate)).padStart(5)
      + '    ' + votes,
    );
  }
  lines.push('');
  lines.push('难度票合计：偏易 ' + report.votes.tooEasy + ' · 刚好 ' + report.votes.justRight + ' · 偏难 ' + report.votes.tooHard);
  lines.push('行为：撤销 ' + report.behavior.undo + ' 局 · 提示 ' + report.behavior.hint + ' 局'
    + ' · 带 moves 的对局 ' + report.behavior.matchesWithMoves
    + (report.behavior.reasons.length ? ' · 结束原因 ' + report.behavior.reasons.slice(0, 3).map((r) => r.reason + '×' + r.count).join('、') : ''));
  lines.push('');
  if (report.warnings.length > 0) {
    lines.push('WARN（' + report.warnings.length + '）：');
    for (const warning of report.warnings) lines.push('  ! ' + warning);
  } else {
    lines.push('WARN：无');
  }
  lines.push('');
  lines.push('建议观察清单（实验建议，不直接给结论）：');
  report.observations.forEach((item, index) => lines.push('  ' + (index + 1) + '. ' + item));
  return lines.join('\n');
}

function renderMarkdown(report) {
  const lines = [];
  lines.push('# 玩家数据分析报告');
  lines.push('');
  lines.push('- 应用：' + report.app);
  lines.push('- schemaVersion：' + String(report.schemaVersion) + ' · configVersion：' + String(report.configVersion));
  lines.push('- 导出时间：' + (report.exportedAt || '(未知)') + ' · 分析时间：' + report.generatedAt);
  lines.push('- 口径：认真局 >= ' + report.config.seriousMinMs + 'ms/手 · 最小样本 ' + report.config.minSample + ' · 胜率 = 胜/(胜+负)');
  lines.push('');
  lines.push('## 总览');
  lines.push('');
  lines.push('| 指标 | 数值 |');
  lines.push('| --- | --- |');
  const t = report.totals;
  lines.push('| 对局数 | ' + t.matches + ' |');
  lines.push('| 认真局 / 快速局 | ' + t.serious + ' / ' + t.quick + ' |');
  lines.push('| 认真局 胜/负/和 | ' + t.win + ' / ' + t.loss + ' / ' + t.draw + ' |');
  lines.push('| 认真局胜率 | ' + (t.winrate === null ? '-' : pct(t.winrate)) + ' |');
  lines.push('| 平均手数 | ' + (t.avgPlies === null ? '-' : t.avgPlies) + ' |');
  lines.push('');
  lines.push('## 关卡胜率（认真局）');
  lines.push('');
  lines.push('| 关卡 | 认真局 | 快速局 | 胜 | 负 | 和 | 胜率 | 难度票（易/正/难） |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const row of report.levels) {
    lines.push('| ' + row.level + ' | ' + row.serious + ' | ' + row.quick + ' | ' + row.win + ' | ' + row.loss
      + ' | ' + row.draw + ' | ' + (row.winrate === null ? '-' : pct(row.winrate))
      + ' | ' + row.votes.tooEasy + '/' + row.votes.justRight + '/' + row.votes.tooHard + ' |');
  }
  lines.push('');
  lines.push('## 难度票分布');
  lines.push('');
  lines.push('偏易 ' + report.votes.tooEasy + ' · 刚好 ' + report.votes.justRight + ' · 偏难 ' + report.votes.tooHard);
  lines.push('');
  lines.push('## 行为与复盘');
  lines.push('');
  lines.push('- 撤销局数：' + report.behavior.undo + ' · 提示局数：' + report.behavior.hint);
  lines.push('- 带 moves 的对局：' + report.behavior.matchesWithMoves
    + (report.behavior.avgMoves === null ? '' : ' · 平均 moves 长度 ' + report.behavior.avgMoves));
  if (report.behavior.reasons.length > 0) {
    lines.push('- 结束原因：' + report.behavior.reasons.map((r) => r.reason + '×' + r.count).join('、'));
  }
  lines.push('');
  lines.push('## WARN');
  lines.push('');
  if (report.warnings.length === 0) lines.push('无');
  else for (const warning of report.warnings) lines.push('- ' + warning);
  lines.push('');
  lines.push('## 建议观察清单（实验建议，不直接给结论）');
  lines.push('');
  report.observations.forEach((item, index) => lines.push((index + 1) + '. ' + item));
  lines.push('');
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
    const file = resolve(options.file);
    let raw;
    try {
      raw = readFileSync(file, 'utf8');
    } catch (error) {
      fail('读取数据文件失败：' + options.file + '（' + (error && error.message ? error.message : error) + '）');
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch (error) {
      fail('数据文件不是合法 JSON：' + options.file + '（' + (error && error.message ? error.message : error) + '）');
    }
    const report = analyze(data, options);
    if (options.out) {
      const outPath = resolve(options.out);
      try {
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, renderMarkdown(report), 'utf8');
      } catch (error) {
        fail('写 Markdown 报告失败：' + options.out + '（' + (error && error.message ? error.message : error) + '）');
      }
    }
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else console.log(renderHuman(report));
    if (options.out) console.error('[telemetry-analyze] 报告已写入：' + resolve(options.out));
    return 0;
  } catch (error) {
    const message = error instanceof CliError ? error.message : ((error && error.message) || String(error));
    console.error('[telemetry-analyze] 错误：' + message);
    if (wantsJson) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    return 1;
  }
}

process.exit(main(process.argv.slice(2)));

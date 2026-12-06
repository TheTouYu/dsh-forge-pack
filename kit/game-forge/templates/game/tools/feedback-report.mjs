#!/usr/bin/env node
// tools/feedback-report.mjs — 局域网匿名玩家数据（JSONL）汇总模板。
// 数据来源：lan-server.mjs 以 --feedback <file> 开启后，POST /api/feedback 追加的行：
//   每行 { receivedAt, payload }；payload 遵循 docs/TELEMETRY.md 的导出 schema（app/schemaVersion/exportedAt/matches）。
// 口径与 tools/telemetry-analyze.mjs 一致，只是把多份快照汇总：
//   认真局 = seconds / plies >= --min-serious（默认 3 秒/手）；胜率 = 胜/(胜+负)，和棋单列；
//   样本 < --min-sample（默认 30）只给方向；输出分关胜率 / 难度票 / 认真局计数 / 样本告警 / moves 可用性。
// 零依赖（仅 node: 内置模块）、无网络、中文输出；坏行容错（跳过并 WARN，不影响其余数据）。
//
// 用法:
//   node tools/feedback-report.mjs [--file data/feedback.jsonl] [--out <报告.md>] [--json]
//        [--min-serious 3] [--min-sample 30] [--help]
//
// 退出码: 0 汇总完成（可能含 WARN）；1 参数 / 文件错误（中文说明）。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const HELP = [
  'feedback-report — 局域网匿名玩家数据（JSONL）汇总模板（零依赖、无网络、中文输出）',
  '',
  '用法: node tools/feedback-report.mjs [选项]',
  '',
  '选项:',
  '  --file <path>        反馈 JSONL（默认 data/feedback.jsonl；lan-server --feedback 落盘的位置）',
  '  --out <path>         额外写 Markdown 报告（如 project/metrics/feedback-report.md）',
  '  --json               输出稳定 JSON 结构（便于 CI / 测试）',
  '  --min-serious <秒>   认真局阈值：每手平均耗时 >= n 秒（默认 3）',
  '  --min-sample <n>     每个统计组的最小样本数，低于此只给方向（默认 30）',
  '  --help               显示本帮助',
  '',
  '输入: JSONL，每行 { receivedAt, payload }；payload 遵循 docs/TELEMETRY.md（app / schemaVersion / exportedAt / matches[]）。',
  '      坏行会跳过并 WARN；也兼容直接贴 payload（无 receivedAt 包装）的行。',
  '口径: 认真局 = seconds/plies >= min-serious；快速局计数但忽略胜负；胜率 = 胜/(胜+负)，和棋单列。',
  '输出: 分关胜率 · 难度票分布 · 认真局计数 · 样本告警 · moves 可用性（能否复盘）· 建议观察清单。',
  '隐私: 只读本地文件，不上传、不联网、不输出设备标识；汇报时引用结论，不贴原始 JSON。',
].join('\n');

const DEFAULT_FILE = 'data/feedback.jsonl';
const RESULTS = new Set(['win', 'loss', 'draw']);
const VOTES = new Set(['tooEasy', 'justRight', 'tooHard']);
const VOTE_LABELS = { tooEasy: '偏易', justRight: '刚好', tooHard: '偏难' };

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function parseArgs(argv) {
  const out = { file: DEFAULT_FILE, out: null, json: false, minSerious: 3, minSample: 30, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { out.help = true; continue; }
    if (arg === '--json') { out.json = true; continue; }
    if (arg === '--file' || arg === '--out' || arg === '--min-serious' || arg === '--min-sample') {
      const value = argv[i + 1];
      if (value === undefined || value === '' || value.startsWith('--')) {
        fail(arg + ' 需要一个值（用 --help 查看用法）');
      }
      if (arg === '--file') out.file = value;
      else if (arg === '--out') out.out = value;
      else if (arg === '--min-serious') {
        const seconds = Number(value);
        if (!Number.isFinite(seconds) || seconds <= 0) fail('--min-serious 需要一个正数秒（收到：' + JSON.stringify(value) + '）');
        out.minSerious = seconds;
      } else {
        const sample = Number(value);
        if (!Number.isFinite(sample) || sample <= 0) fail('--min-sample 需要一个正整数（收到：' + JSON.stringify(value) + '）');
        out.minSample = Math.floor(sample);
      }
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) fail('未知选项：' + arg + '（用 --help 查看用法）');
    fail('多余的参数：' + arg + '（feedback-report 不需要位置参数，用 --file 指定文件）');
  }
  return out;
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

function rateOf(row) {
  const decisive = row.win + row.loss;
  return decisive > 0 ? row.win / decisive : null;
}

function pct(value) {
  return Math.round(value * 100) + '%';
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function newLevelRow(level) {
  return {
    level,
    matches: 0,
    serious: 0,
    quick: 0,
    win: 0,
    loss: 0,
    draw: 0,
    votes: { tooEasy: 0, justRight: 0, tooHard: 0 },
    movesMatches: 0,
  };
}

/** 读 JSONL：坏行与坏 payload 都容错；返回 entries（含 receivedAt / payload）与统计。 */
export function loadEntries(file) {
  const raw = readFileSync(file, 'utf8');
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const entries = [];
  const skippedLines = [];
  for (let index = 0; index < lines.length; index += 1) {
    const text = lines[index].trim();
    if (!text) continue;
    let value;
    try {
      value = JSON.parse(text);
    } catch (error) {
      skippedLines.push({ line: index + 1, reason: 'JSON 解析失败' });
      continue;
    }
    if (!isObject(value)) {
      skippedLines.push({ line: index + 1, reason: '不是 JSON 对象' });
      continue;
    }
    let receivedAt = null;
    let payload = null;
    if (isObject(value.payload)) {
      receivedAt = typeof value.receivedAt === 'string' ? value.receivedAt : (value.receivedAt === undefined ? null : String(value.receivedAt));
      payload = value.payload;
      if (!isObject(payload) || !Array.isArray(payload.matches)) {
        // payload 不是合法导出快照（缺 matches）→ 记为坏 payload，不中断
        entries.push({ line: index + 1, receivedAt, payload: null, badPayload: true });
        continue;
      }
    } else if (Array.isArray(value.matches)) {
      // 兼容直接贴导出 JSON（无 receivedAt/payload 包装）
      payload = value;
    } else {
      skippedLines.push({ line: index + 1, reason: '缺少 payload 对象' });
      continue;
    }
    entries.push({ line: index + 1, receivedAt, payload, badPayload: false });
  }
  return { entries, skippedLines };
}

export function analyze(entries, options) {
  const warnings = [];
  const totals = {
    snapshots: 0,
    badPayloads: 0,
    matches: 0,
    invalid: 0,
    missingTiming: 0,
    badResult: 0,
    badVote: 0,
    serious: 0,
    quick: 0,
    win: 0,
    loss: 0,
    draw: 0,
    undo: 0,
    hint: 0,
    pliesSum: 0,
    pliesCount: 0,
    votes: { tooEasy: 0, justRight: 0, tooHard: 0 },
    movesMatches: 0,
    movesCount: 0,
    seriousWithMoves: 0,
  };
  const levelMap = new Map();
  const perSnapshot = [];
  let latest = null;

  for (const entry of entries) {
    if (entry.badPayload) {
      totals.badPayloads += 1;
      continue;
    }
    const payload = entry.payload;
    totals.snapshots += 1;
    const snapshotRow = {
      line: entry.line,
      receivedAt: entry.receivedAt,
      app: typeof payload.app === 'string' && payload.app ? payload.app : '(未知应用)',
      schemaVersion: payload.schemaVersion === undefined ? null : payload.schemaVersion,
      exportedAt: typeof payload.exportedAt === 'string' ? payload.exportedAt : null,
      matches: payload.matches.length,
      serious: 0,
      quick: 0,
      invalid: 0,
    };
    if (snapshotRow.schemaVersion !== null && snapshotRow.schemaVersion !== 1) {
      warnings.push('第 ' + entry.line + ' 行快照 schemaVersion=' + JSON.stringify(snapshotRow.schemaVersion) + '（期望 1），按兼容模式继续');
    }
    if (!isObject(payload)) continue;

    for (const match of payload.matches) {
      if (!isObject(match)) {
        totals.invalid += 1;
        snapshotRow.invalid += 1;
        continue;
      }
      totals.matches += 1;
      const key = levelLabel(match.level);
      if (!levelMap.has(key)) levelMap.set(key, newLevelRow(key));
      const row = levelMap.get(key);
      row.matches += 1;

      const plies = Number(match.plies);
      const seconds = Number(match.seconds);
      const hasTiming = Number.isFinite(plies) && plies > 0 && Number.isFinite(seconds) && seconds >= 0;
      let kind = 'unknown';
      if (hasTiming) {
        const avgSeconds = seconds / plies;
        kind = avgSeconds >= options.minSerious ? 'serious' : 'quick';
        totals[kind] += 1;
        snapshotRow[kind] += 1;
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

      if (Array.isArray(match.moves) && match.moves.length > 0) {
        totals.movesMatches += 1;
        totals.movesCount += match.moves.length;
        row.movesMatches += 1;
        if (kind === 'serious') totals.seriousWithMoves += 1;
        snapshotRow.moves = (snapshotRow.moves || 0) + 1;
      }
    }
    perSnapshot.push(snapshotRow);
    latest = snapshotRow;
  }

  totals.votes = { tooEasy: 0, justRight: 0, tooHard: 0 };
  // 难度票是 match 级累计；重新汇总（避免 totals 初始化后忘记挂载）
  for (const row of levelMap.values()) {
    for (const key of Object.keys(totals.votes)) totals.votes[key] += row.votes[key];
  }
  const timed = totals.serious + totals.quick;
  const avgPlies = totals.pliesCount > 0 ? round1(totals.pliesSum / totals.pliesCount) : null;
  const overallRate = rateOf(totals);
  const levelRows = sortLevels([...levelMap.values()]).map((row) => {
    const sampleEnough = row.serious >= options.minSample;
    return {
      level: row.level,
      matches: row.matches,
      serious: row.serious,
      quick: row.quick,
      win: row.win,
      loss: row.loss,
      draw: row.draw,
      winrate: rateOf(row),
      votes: row.votes,
      movesMatches: row.movesMatches,
      sampleEnough,
    };
  });

  // ---- WARN：坏行 / 坏 payload / 缺字段 / 样本 ----
  if (totals.badPayloads > 0) warnings.push(totals.badPayloads + ' 份快照缺少合法的 payload.matches 数组，已跳过');
  if (totals.invalid > 0) warnings.push(totals.invalid + ' 条对局不是对象，已跳过');
  if (totals.missingTiming > 0) warnings.push(totals.missingTiming + ' 条对局缺少合法 plies/seconds，未计入认真/快速口径');
  if (totals.badResult > 0) warnings.push(totals.badResult + ' 条对局 result 不是 win/loss/draw，已跳过胜负统计');
  if (totals.badVote > 0) warnings.push(totals.badVote + ' 条对局 difficultyVote 非法，已忽略该票');
  if (timed === 0) warnings.push('没有带合法计时的对局：无法区分认真/快速局，先确认导出含 plies/seconds');
  if (totals.serious < options.minSample) {
    warnings.push('认真局样本 ' + totals.serious + ' < ' + options.minSample + '：结论仅供参考方向（先继续收集，或临时调低 --min-sample）');
  }
  for (const row of levelRows) {
    if (row.serious > 0 && !row.sampleEnough) {
      warnings.push(row.level + '：认真局 ' + row.serious + ' < ' + options.minSample + '，该关只给方向');
    }
  }
  let movesAvailability = '不可用';
  let replayReady = false;
  if (totals.matches > 0 && totals.movesMatches === 0) {
    movesAvailability = '不可用（0 局带 moves，无法复盘根因）';
    warnings.push('所有对局都没有 moves：无法做根因复盘；导出/上传时请保留 moves 字段');
  } else if (totals.matches > 0) {
    replayReady = totals.seriousWithMoves > 0 || totals.movesMatches > 0;
    if (totals.movesMatches < totals.matches) {
      movesAvailability = '部分（' + totals.movesMatches + '/' + totals.matches + ' 局带 moves；认真局 ' + totals.seriousWithMoves + '/' + totals.serious + '）';
      warnings.push('只有 ' + totals.movesMatches + '/' + totals.matches + ' 局带 moves：缺 moves 的局无法复盘，结论要以可复盘局为准');
    } else {
      movesAvailability = '可用（' + totals.movesMatches + '/' + totals.matches + ' 局带 moves）';
    }
  }

  // ---- 建议观察清单（实验建议，不是自动改参结论） ----
  const observations = [];
  if (totals.serious < options.minSample) {
    observations.push('认真局样本 ' + totals.serious + ' < ' + options.minSample + '：只给方向，不要据此直接改数值（先收集或调低 --min-sample 做快速排查）。');
  }
  for (const row of levelRows) {
    if (row.serious < 3 || row.winrate === null) continue;
    if (row.winrate < 0.4) {
      observations.push(row.level + ' 认真局胜率 ' + pct(row.winrate) + '（' + row.serious + ' 局）偏低 → 建议观察：该关是否过难 / 规则是否清楚；用难度票与复盘数据交叉验证。');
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
  if (timed >= 3 && totals.quick / timed > 0.5) {
    observations.push('快速局占 ' + pct(totals.quick / timed) + '（每手平均 < ' + options.minSerious + ' 秒）→ 建议观察：是否刷局/试玩；验收时请玩家认真玩 5 局后再上传。');
  }
  if (totals.serious >= 5 && (totals.undo + totals.hint) / totals.serious > 0.5) {
    observations.push('认真局中撤销/提示使用率 ' + pct((totals.undo + totals.hint) / totals.serious) + ' → 建议观察：难度与引导是否匹配。');
  }
  if (totals.matches > 0 && totals.movesMatches === 0) {
    observations.push('无 moves 可复盘 → 建议在导出/上传前确认快照含逐手 moves（见 docs/TELEMETRY.md §2）。');
  }
  if (observations.length === 0) {
    observations.push('暂无需要立即关注的观察点：保持当前口径继续收集样本，样本足够后再决定调整。');
  }

  return {
    tool: 'feedback-report',
    generatedAt: new Date().toISOString(),
    config: { minSeriousSeconds: options.minSerious, minSample: options.minSample },
    snapshots: totals.snapshots,
    badPayloads: totals.badPayloads,
    totals: {
      snapshots: totals.snapshots,
      matches: totals.matches,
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
      avgPlies,
      seriousShare: timed > 0 ? totals.serious / timed : null,
      undo: totals.undo,
      hint: totals.hint,
    },
    levels: levelRows,
    votes: totals.votes,
    moves: {
      matchesWithMoves: totals.movesMatches,
      seriousWithMoves: totals.seriousWithMoves,
      avgMoves: totals.movesMatches > 0 ? round1(totals.movesCount / totals.movesMatches) : null,
      availability: movesAvailability,
      replayReady,
    },
    latest,
    perSnapshot,
    warnings,
    observations,
  };
}

function renderLevelTable(report) {
  const lines = [];
  lines.push('关卡            对局   认真   快速   胜   负   和   胜率    难度票(易/正/难)   moves');
  if (report.levels.length === 0) {
    lines.push('(无对局)');
    return lines;
  }
  for (const row of report.levels) {
    lines.push(
      String(row.level).padEnd(14)
      + String(row.matches).padStart(4)
      + String(row.serious).padStart(7)
      + String(row.quick).padStart(7)
      + String(row.win).padStart(5)
      + String(row.loss).padStart(4)
      + String(row.draw).padStart(4)
      + '   ' + (row.winrate === null ? '-' : pct(row.winrate)).padStart(5)
      + '    ' + (row.votes.tooEasy + '/' + row.votes.justRight + '/' + row.votes.tooHard).padEnd(10)
      + ' ' + row.movesMatches,
    );
  }
  return lines;
}

function renderHuman(report, file, skippedLines) {
  const lines = [];
  const t = report.totals;
  lines.push('玩家反馈数据汇总（局域网匿名快照）· 应用：' + (report.latest ? report.latest.app : '(未知)'));
  lines.push('数据文件：' + file);
  lines.push('快照 ' + report.snapshots + ' 份 · 对局 ' + t.matches + ' 条 · 分析时间：' + report.generatedAt);
  lines.push('口径：认真局 = 每手平均 >= ' + report.config.minSeriousSeconds + ' 秒 · 最小样本 ' + report.config.minSample + ' · 胜率 = 胜/(胜+负)');
  if (skippedLines.length > 0) lines.push('坏行：跳过 ' + skippedLines.length + ' 行（' + skippedLines.slice(0, 3).map((item) => '第 ' + item.line + ' 行：' + item.reason).join('；') + (skippedLines.length > 3 ? ' …' : '') + '）');
  lines.push('');
  lines.push('认真局 ' + t.serious + ' · 快速局 ' + t.quick + ' · 缺少计时 ' + t.missingTiming + ' · 非法 ' + t.invalid + ' · 坏快照 ' + report.badPayloads);
  lines.push('认真局胜负：胜 ' + t.win + ' · 负 ' + t.loss + ' · 和 ' + t.draw + ' · 胜率 ' + (t.winrate === null ? '-' : pct(t.winrate)));
  lines.push('');
  lines.push(...renderLevelTable(report));
  lines.push('');
  lines.push('难度票合计：偏易 ' + report.votes.tooEasy + ' · 刚好 ' + report.votes.justRight + ' · 偏难 ' + report.votes.tooHard);
  lines.push('moves 可用性：' + report.moves.availability
    + (report.moves.avgMoves === null ? '' : ' · 平均 ' + report.moves.avgMoves + ' 手/局'));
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

function renderMarkdown(report, file, skippedLines) {
  const lines = [];
  const t = report.totals;
  lines.push('# 玩家反馈数据报告');
  lines.push('');
  lines.push('- 应用：' + (report.latest ? report.latest.app : '(未知)') + ' · 数据文件：`' + file + '`');
  lines.push('- 快照：' + report.snapshots + ' 份 · 对局：' + t.matches + ' 条 · 坏行：' + skippedLines.length + ' · 坏快照：' + report.badPayloads);
  lines.push('- 口径：认真局 >= ' + report.config.minSeriousSeconds + ' 秒/手 · 最小样本 ' + report.config.minSample + ' · 胜率 = 胜/(胜+负)');
  lines.push('- 生成：`node tools/feedback-report.mjs`（只读本地 JSONL，不联网）· ' + report.generatedAt);
  lines.push('');
  lines.push('## 总览');
  lines.push('');
  lines.push('| 指标 | 数值 |');
  lines.push('| --- | --- |');
  lines.push('| 认真局 / 快速局 | ' + t.serious + ' / ' + t.quick + ' |');
  lines.push('| 认真局 胜/负/和 | ' + t.win + ' / ' + t.loss + ' / ' + t.draw + ' |');
  lines.push('| 认真局胜率 | ' + (t.winrate === null ? '-' : pct(t.winrate)) + ' |');
  lines.push('| 缺少计时 / 非法对局 | ' + t.missingTiming + ' / ' + t.invalid + ' |');
  lines.push('| 撤销 / 提示 | ' + t.undo + ' / ' + t.hint + ' |');
  lines.push('| moves 可用性 | ' + report.moves.availability + ' |');
  lines.push('');
  lines.push('## 分关胜率（认真局）');
  lines.push('');
  lines.push('| 关卡 | 对局 | 认真 | 快速 | 胜 | 负 | 和 | 胜率 | 难度票（易/正/难） | moves |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const row of report.levels) {
    lines.push('| ' + row.level + ' | ' + row.matches + ' | ' + row.serious + ' | ' + row.quick + ' | ' + row.win
      + ' | ' + row.loss + ' | ' + row.draw + ' | ' + (row.winrate === null ? '-' : pct(row.winrate))
      + ' | ' + row.votes.tooEasy + '/' + row.votes.justRight + '/' + row.votes.tooHard + ' | ' + row.movesMatches + ' |');
  }
  lines.push('');
  lines.push('## 难度票分布');
  lines.push('');
  lines.push('偏易 ' + report.votes.tooEasy + ' · 刚好 ' + report.votes.justRight + ' · 偏难 ' + report.votes.tooHard);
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
    if (!existsSync(file)) {
      fail('读取反馈文件失败：' + options.file + '（不存在）\n提示：先启动 node tools/lan-server.mjs --feedback ' + DEFAULT_FILE + '，让玩家在局域网版上传数据。');
    }
    let loaded;
    try {
      loaded = loadEntries(file);
    } catch (error) {
      fail('读取反馈文件失败：' + options.file + '（' + (error && error.message ? error.message : error) + '）');
    }
    const report = analyze(loaded.entries, options);
    if (loaded.skippedLines.length > 0) {
      report.warnings.unshift('跳过 ' + loaded.skippedLines.length + ' 行无法解析的 JSONL（坏行容错，不影响其余数据）');
    }
    if (report.snapshots === 0) {
      const lines = [];
      lines.push('暂无玩家反馈数据：' + file + (loaded.skippedLines.length ? '（跳过 ' + loaded.skippedLines.length + ' 行坏行）' : ''));
      lines.push('提示：玩家在局域网版上传后，这里会汇总分关胜率 / 难度票 / 认真局 / moves 可用性。');
      if (options.json) {
        console.log(JSON.stringify({
          ok: true,
          tool: 'feedback-report',
          file,
          snapshots: 0,
          skippedLines: loaded.skippedLines,
          badPayloads: report.badPayloads,
          config: report.config,
          totals: report.totals,
          levels: [],
          votes: report.votes,
          moves: report.moves,
          warnings: [],
          observations: ['暂无数据：先收集玩家上传的 JSONL。'],
        }, null, 2));
      } else {
        console.log(lines.join('\n'));
      }
      return 0;
    }
    if (options.out) {
      const outPath = resolve(options.out);
      try {
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, renderMarkdown(report, options.file, loaded.skippedLines), 'utf8');
      } catch (error) {
        fail('写 Markdown 报告失败：' + options.out + '（' + (error && error.message ? error.message : error) + '）');
      }
    }
    if (options.json) {
      console.log(JSON.stringify({
        ok: true,
        tool: 'feedback-report',
        file: options.file,
        generatedAt: report.generatedAt,
        config: report.config,
        snapshots: report.snapshots,
        skippedLines: loaded.skippedLines,
        badPayloads: report.badPayloads,
        totals: report.totals,
        levels: report.levels,
        votes: report.votes,
        moves: report.moves,
        latest: report.latest,
        perSnapshot: report.perSnapshot,
        warnings: report.warnings,
        observations: report.observations,
      }, null, 2));
    } else {
      console.log(renderHuman(report, options.file, loaded.skippedLines));
    }
    if (options.out) console.error('[feedback-report] 报告已写入：' + resolve(options.out));
    return 0;
  } catch (error) {
    const message = error instanceof CliError ? error.message : ((error && error.message) || String(error));
    console.error('[feedback-report] 错误：' + message);
    if (wantsJson) console.log(JSON.stringify({ ok: false, tool: 'feedback-report', error: message }, null, 2));
    return 1;
  }
}

process.exit(main(process.argv.slice(2)));

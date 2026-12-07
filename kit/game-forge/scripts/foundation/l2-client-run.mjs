#!/usr/bin/env node
// scripts/foundation/l2-client-run.mjs — L2 真机「客户端 Lua 真的跑了」判据（f23 门禁）
//
// 契约：docs/foundation/L2-REDO-PLAN.md §3（交互档 = 真机 f23 客户端 boot 行）
//       docs/foundation/L2-CONTRACT.md §2（gate code E_L2_CLIENT_RUN_MISSING）
// 解析器：qianxing/verify/devicelog.mjs（wire 事实已在那边用 20 个真实样本核实）
//
// 通道口径（不是猜的，见 devicelog.mjs 文件头 + 本机样本实测）：
//   entry field22 = 服务端节点图 print（f22，样本 marker qax-server-signal-armed / qax-l2-logic-…）
//   entry field23 = 客户端 Lua print（f23，样本 [shapefit-test] op=boot ok=1 …）
//   ⇒ 「服务端 marker 命中」不能证明客户端脚本跑了；客户端只能看 f23。
//
// 判定（三态，退出码固定）：
//   verified (0)  f23 里有 --marker 行（默认 "[qax] module="）
//   red      (1)  有 --since 之后的新日志，但 f23 里没有 marker 行
//                → E_L2_CLIENT_RUN_MISSING，detail 必带 "f22=N f23=M" + 最近一条日志时间
//   pending  (2)  --since 之后没有新日志（用户还没试玩）或参数错；不算失败，不写红
//                参数/环境错用 gate=error + exit 2（与 pending 同码，靠 gate 字段区分）
//
// 用法：
//   node scripts/foundation/l2-client-run.mjs --map-id 1073741883 --marker "[qax] module="
//   node scripts/foundation/l2-client-run.mjs --map-id 1073741883 --since <地图 .gil 路径>   # 窗口=地图最后一次写入
//   node scripts/foundation/l2-client-run.mjs --map-id 1073741883 --json
//
// 纪律：纯只读。只读 Beyond_Debug_Log/*.gia 与（--since 给文件时）那个文件的 mtime；
//       不写 .gil、不建图、不 resync、不调宿主 CLI。判定只用真实日志字节，不伪造样本。

import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveHostRoot } from "../../qianxing/adapters/host-tools.mjs";
import { deviceLogDir, listDeviceLogs, parseDeviceLog } from "../../qianxing/verify/devicelog.mjs";

export const SCHEMA_VERSION = 1;
export const EVIDENCE_KIND = "foundation-l2-client-run";
/** 默认客户端 boot 行前缀（qianxing/lua/CONTRACT.md §1 的日志锚点格式）。 */
export const DEFAULT_CLIENT_MARKER = "[qax] module=";
/** 契约 §2 闸门 code。 */
export const CLIENT_RUN_CODE = "E_L2_CLIENT_RUN_MISSING";
export const USAGE_CODE = "E_L2_CLIENT_RUN_USAGE";

export const GATES = Object.freeze({ VERIFIED: "verified", RED: "red", PENDING: "pending-user", ERROR: "error" });
export const EXIT_CODES = Object.freeze({ verified: 0, red: 1, "pending-user": 2, error: 2 });

export const USAGE = [
  "usage: node scripts/foundation/l2-client-run.mjs --map-id <id> [--marker <text>] [--since <file|ts>] [--json]",
  "",
  "  --map-id <id>     要验的地图 id（用于对账 + 自动解析地图名过滤日志；本命令不碰 .gil）",
  "  --map-name <name> 关卡名（日志 entry 的 levelName）；不给就用 --map-id 从宿主 maps 列表解析",
  "  --marker <text>   f23 里必须出现的客户端日志锚（默认 \"" + DEFAULT_CLIENT_MARKER + "\"）",
  "  --since <f|ts>    只看这个点之后的日志：文件路径（取 mtime）或时间戳",
  "                    时间戳形态：2026-12-07 15:59:25 / 2026-12-07_15-59-25 / ISO / epoch(ms|s)",
  "  --player-id <id>  指定玩家目录（默认按 BeyondLocal 下排序取第一个）",
  "  --log-root <dir>  指定 BeyondLocal / 玩家目录 / Beyond_Debug_Log / LocalLow 根",
  "  --limit <n>       最多扫多少份日志（默认 40，最新优先）",
  "  --json            结构化输出到 stdout（日志/人读信息走 stderr）",
  "",
  "退出码：0 verified / 1 红（E_L2_CLIENT_RUN_MISSING）/ 2 pending 或参数错",
].join("\n");

// ============================ 纯函数：日志通道 ============================

/**
 * 一份真机日志 → f22/f23 记录。
 * @param {Uint8Array|Buffer} buffer
 * @returns {{ok:boolean, reason:string|null, entries:number, f22:Array, f23:Array}}
 */
export function parseClientChannels(buffer) {
  const parsed = parseDeviceLog(buffer);
  if (!parsed.ok) return { ok: false, reason: parsed.reason ?? "解析失败", entries: 0, levelName: null, f22: [], f23: [] };
  const f22 = [];
  const f23 = [];
  for (const entry of parsed.entries) {
    const base = {
      time: entry.time ?? null,
      levelName: entry.levelName ?? null,
      entityTemplateId: entry.entityTemplateId ?? null,
      frame: entry.frame ?? null,
    };
    for (const text of entry.markers) f22.push({ ...base, channel: "f22", text });
    for (const text of entry.messages) f23.push({ ...base, channel: "f23", text });
  }
  // 日志里唯一的「这是哪张图」的线索：entry.field6 = 关卡名（样本「透雨」/「GF-F2-UI-…」）。
  // 同一个玩家的多张图会混在一个 Beyond_Debug_Log 目录里，不按关卡名过滤就会把别人试玩别的图的
  // f22-only 日志当成本图「客户端没跑」（2026-12-07 17:22 真实假红）。
  const levelName = parsed.entries.find((entry) => typeof entry.levelName === "string" && entry.levelName.trim())?.levelName.trim() ?? null;
  return { ok: true, reason: null, entries: parsed.entries.length, levelName, f22, f23 };
}

/**
 * 按关卡名过滤日志（纯函数）：
 *   - 日志关卡名已知且 ≠ 期望关卡名 ⇒ 排除（别的图的试玩）；
 *   - 日志关卡名未知（旧格式/空字段）⇒ 保留（不能证明不是本图，保持原行为）。
 */
export function filterScansByLevel(scans, expectedLevel) {
  const list = Array.isArray(scans) ? scans : [];
  const expected = String(expectedLevel ?? "").trim();
  if (!expected) return { kept: list.slice(), excluded: [], expectedLevel: null };
  const kept = [];
  const excluded = [];
  for (const scan of list) {
    const level = String(scan?.levelName ?? "").trim();
    if (level && level !== expected) excluded.push(scan);
    else kept.push(scan);
  }
  return { kept, excluded, expectedLevel: expected };
}

/** f23 记录里找锚（子串匹配，大小写敏感——日志锚是脚本自己写的）。 */
export function findClientMarker(records, marker) {
  const needle = String(marker ?? "");
  if (needle === "") return [];
  return (Array.isArray(records) ? records : []).filter((record) => record && typeof record.text === "string" && record.text.includes(needle));
}

/** 有多少条 f22/f23 记录（记录口径：一条 field22/field23 = 一行）。 */
export function countChannels(scans) {
  const list = Array.isArray(scans) ? scans : [];
  let f22 = 0;
  let f23 = 0;
  for (const scan of list) {
    if (!scan || scan.ok !== true) continue;
    f22 += Array.isArray(scan.f22) ? scan.f22.length : 0;
    f23 += Array.isArray(scan.f23) ? scan.f23.length : 0;
  }
  return { f22, f23 };
}

// ============================ 纯函数：时间窗口 ============================

const TS_PATTERN = /^(\d{4})[-/](\d{2})[-/](\d{2})[ _T](\d{2})[:-](\d{2})[:-](\d{2})/;

/**
 * 解析 --since 的时间戳形态（纯函数；文件路径由 resolveSince 处理）。
 * @returns {{ok:boolean, kind:"time"|"file", value:number|null, label:string, reason?:string}}
 */
export function parseSinceValue(raw) {
  const text = String(raw ?? "").trim();
  if (text === "") return { ok: false, kind: "time", value: null, label: "", reason: "--since 为空" };
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    if (!Number.isFinite(n) || n <= 0) return { ok: false, kind: "time", value: null, label: text, reason: "不是正的 epoch" };
    // 10 位是秒（~2001–2286），13 位是毫秒；两者都用暗号量级判断，不靠猜。
    const ms = n >= 1e11 ? n : n * 1000;
    return { ok: true, kind: "time", value: ms, label: text };
  }
  // 带时区后缀（...Z / +08:00）必须直接交给 Date.parse：硬套 TS_PATTERN 会把 Z 当本地时间（差 8h 的坑）。
  if (/(?:[zZ]|[+-]d{2}:?d{2})$/.test(text)) {
    const zoned = Date.parse(text);
    if (Number.isFinite(zoned)) return { ok: true, kind: "time", value: zoned, label: text };
  }
  const match = TS_PATTERN.exec(text);
  if (match) {
    const [, y, mo, d, h, mi, s] = match;
    const value = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)).getTime();
    if (Number.isFinite(value)) return { ok: true, kind: "time", value, label: text };
  }
  const parsed = Date.parse(text);
  if (Number.isFinite(parsed)) return { ok: true, kind: "time", value: parsed, label: text };
  return { ok: false, kind: "time", value: null, label: text, reason: "认不出的时间戳：" + text };
}

/**
 * --since 可以是文件（取 mtime）或时间戳。
 * @param {string} raw
 * @param {{stat?:(p:string)=>object|null}} [options] 测试可注入
 */
export function resolveSince(raw, options = {}) {
  const stat = typeof options.stat === "function" ? options.stat : statSafe;
  const text = String(raw ?? "").trim();
  if (text === "") return { ok: false, kind: "time", value: null, label: "", reason: "--since 为空" };
  const info = stat(text);
  if (info && typeof info.mtimeMs === "number" && Number.isFinite(info.mtimeMs)) {
    return { ok: true, kind: "file", value: info.mtimeMs, label: path.resolve(text) };
  }
  return parseSinceValue(text);
}

/** null / undefined / "" / NaN 都当「没有窗口」——注意 Number(null) === 0，不能直接 Number.isFinite(Number(x))。 */
export function toSinceMs(value) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

/** 按 mtime 过滤：fresh = mtime >= since 的日志（since 为 null 时全部算 fresh）。 */
export function filterScansSince(scans, sinceMs) {
  const list = Array.isArray(scans) ? scans : [];
  const since = toSinceMs(sinceMs);
  if (since === null) return { fresh: list.slice(), stale: [], sinceMs: null };
  const fresh = [];
  const stale = [];
  for (const scan of list) {
    const mtime = Number(scan && scan.mtimeMs);
    if (!Number.isFinite(mtime)) continue;
    if (mtime >= since) fresh.push(scan);
    else stale.push(scan);
  }
  return { fresh, stale, sinceMs: since };
}

// ============================ 纯函数：判定 ============================

function timeLabelOf(scan) {
  if (!scan) return null;
  if (typeof scan.timestamp === "string" && scan.timestamp) return scan.timestamp;
  if (Number.isFinite(scan.mtimeMs)) return new Date(scan.mtimeMs).toISOString();
  return null;
}

/**
 * 三态判定（纯函数：只吃 scans，不碰文件系统）。
 * @param {object} input
 * @param {Array} input.scans  每项 {name, mtimeMs, ok, f22[], f23[], timestamp?, bytes?}
 * @param {string} input.marker f23 必须命中的锚
 * @param {number|null} [input.sinceMs] 窗口起点（毫秒）
 */
export function evaluateClientRun({ scans, marker, sinceMs = null, logDirFound = true, expectedLevel = null } = {}) {
  const needle = String(marker ?? DEFAULT_CLIENT_MARKER);
  const list = Array.isArray(scans) ? scans : [];
  const { fresh: freshAll, stale } = filterScansSince(list, sinceMs);
  // 过大日志（不解析）先从窗口里摘出来：它们既不能证明 f23 有、也不能证明 f23 没有。
  const oversized = freshAll.filter((scan) => scan && scan.skippedTooLarge === true);
  const freshSized = freshAll.filter((scan) => !(scan && scan.skippedTooLarge === true));
  // 关卡名过滤：同一个 Beyond_Debug_Log 里混着多张图的试玩，别的图的 f22-only 日志不能判本图红。
  const { kept: fresh, excluded, expectedLevel: expectedLevelLabel } = filterScansByLevel(freshSized, expectedLevel);
  const counted = countChannels(fresh);
  const allCount = countChannels(list);
  const markerHits = [];
  for (const scan of fresh) {
    if (!scan || scan.ok !== true) continue;
    for (const record of findClientMarker(scan.f23, needle)) {
      markerHits.push({ file: scan.name ?? null, time: record.time ?? null, levelName: record.levelName ?? null, frame: record.frame ?? null, text: record.text });
    }
  }
  const latest = fresh
    .slice()
    .sort((a, b) => Number(b && b.mtimeMs) - Number(a && a.mtimeMs) || String(b && b.name).localeCompare(String(a && a.name)))[0] ?? null;
  const windowMs = toSinceMs(sinceMs);
  const sinceLabel = windowMs === null ? null : new Date(windowMs).toISOString();
  const unfreshable = fresh.filter((scan) => scan && !(scan.ok === true)).map((scan) => scan.name ?? "?");
  const common = {
    marker: needle,
    f22: counted.f22,
    f23: counted.f23,
    f22All: allCount.f22,
    f23All: allCount.f23,
    freshFiles: fresh.map((scan) => scan.name ?? null),
    staleFiles: stale.map((scan) => scan.name ?? null),
    expectedLevel: expectedLevelLabel,
    excludedFiles: excluded.map((scan) => scan.name ?? null),
    excludedLevels: [...new Set(excluded.map((scan) => String(scan?.levelName ?? "").trim()).filter(Boolean))],
    skippedTooLargeFiles: oversized.map((scan) => scan.name ?? null),
    latestLog: latest ? { name: latest.name ?? null, time: timeLabelOf(latest), mtimeMs: latest.mtimeMs ?? null } : null,
    sinceMs: windowMs,
    sinceLabel,
    markerHits,
  };

  if (markerHits.length > 0) {
    return {
      ...common,
      gate: GATES.VERIFIED,
      code: null,
      detail:
        "f22=" + counted.f22 + " f23=" + counted.f23 + "：f23 命中 " + markerHits.length + " 行（最近日志 " + String(common.latestLog?.name) + "）",
    };
  }
  if (!logDirFound) {
    return {
      ...common,
      gate: GATES.PENDING,
      code: null,
      detail: "找不到真机日志目录（Beyond_Debug_Log）；先在编辑器里试玩一次，或传 --log-root",
    };
  }
  if (list.length === 0) {
    return { ...common, gate: GATES.PENDING, code: null, detail: "Beyond_Debug_Log 里没有 *.gia 日志；先在编辑器里试玩一次" };
  }
  if (fresh.length === 0) {
    if (oversized.length > 0) {
      return {
        ...common,
        gate: GATES.PENDING,
        code: null,
        detail:
          "窗口内最新日志过大（>" + (MAX_PARSE_BYTES / (1024 * 1024)).toFixed(1) + " MB）已跳过解析：" + oversized.map((scan) => scan.name).join(",") +
          "；无法判断客户端是否跑了（大概率是别的图每帧 print）。确认试玩的是本图，或删掉该日志/用 --since 限定窗口后重跑",
      };
    }
    if (freshSized.length > 0 && excluded.length > 0) {
      return {
        ...common,
        gate: GATES.PENDING,
        code: null,
        detail:
          "窗口内 " + freshSized.length + " 份日志都属于其他关卡（level=" + (common.excludedLevels.join(",") || "?") + "），没有关卡名 " + JSON.stringify(expectedLevelLabel) + " 的日志；确认你试玩的是这张图，或改 --map-name",
      };
    }
    return {
      ...common,
      gate: GATES.PENDING,
      code: null,
      detail:
        "没有 --since" + (sinceLabel ? "(" + sinceLabel + ")" : "") + " 之后的新日志（共 " + list.length + " 份，最新 " + String(common.latestLog?.name ?? timeLabelOf(list[0])) + "）；去试玩几秒再跑",
    };
  }
  const staleNote = unfreshable.length > 0 ? "；解析失败 " + unfreshable.length + " 份（" + unfreshable.join(",") + "）" : "";
  if (counted.f23 === 0) {
    return {
      ...common,
      gate: GATES.RED,
      code: CLIENT_RUN_CODE,
      detail:
        "f22=" + counted.f22 + " f23=0" +
        "；最近日志 " + String(common.latestLog?.name) + "（" + String(common.latestLog?.time) + "）" +
        "：服务端打了 " + counted.f22 + " 行、客户端一行都没有（脚本没被调用）" + staleNote,
    };
  }
  return {
    ...common,
    gate: GATES.RED,
    code: CLIENT_RUN_CODE,
    detail:
      "f22=" + counted.f22 + " f23=" + counted.f23 +
      "；最近日志 " + String(common.latestLog?.name) + "（" + String(common.latestLog?.time) + "）" +
      "：客户端有日志但没有锚 " + JSON.stringify(needle) + "（锚点/入口不对）" + staleNote,
  };
}

// ============================ 文件层（只读） ============================

function statSafe(target) {
  try {
    return statSync(target);
  } catch {
    return null;
  }
}

/**
 * 单份日志解析上限（默认 8 MiB）。
 * 为什么要有：2026-12-07 17:38 出现一份 102 MB 的真机日志（另一张图每帧 print），
 * scanDeviceLogs 逐份 readFileSync + parseDeviceLog 会直接把 4GB 堆打爆（真实 OOM，
 * 不是测试环境）。超限日志只记元数据（名字/大小/mtime）不解析，并在 warnings 里点名。
 */
export const MAX_PARSE_BYTES = 8 * 1024 * 1024;

/** 扫日志目录：最新优先，逐份解析通道；超过 MAX_PARSE_BYTES 的跳过解析。 */
export function scanDeviceLogs({ dir, limit = 40, maxParseBytes = MAX_PARSE_BYTES } = {}) {
  let entries;
  try {
    entries = listDeviceLogs({ dir, limit: Number(limit) });
  } catch {
    entries = [];
  }
  const scans = [];
  for (const entry of entries) {
    const bytes = Number(entry.bytes);
    if (Number.isFinite(bytes) && Number.isFinite(maxParseBytes) && maxParseBytes > 0 && bytes > maxParseBytes) {
      scans.push({
        name: entry.name,
        path: entry.path,
        bytes,
        mtimeMs: entry.mtimeMs,
        timestamp: entry.timestamp ?? null,
        levelName: null,
        ok: false,
        reason: "日志过大（" + (bytes / (1024 * 1024)).toFixed(1) + " MB > " + (maxParseBytes / (1024 * 1024)).toFixed(1) + " MB）跳过解析",
        entries: 0,
        f22: [],
        f23: [],
        skippedTooLarge: true,
      });
      continue;
    }
    let channels;
    try {
      channels = parseClientChannels(readFileSync(entry.path));
    } catch (error) {
      channels = { ok: false, reason: "读取失败：" + (error && error.message ? error.message : String(error)), entries: 0, f22: [], f23: [] };
    }
    scans.push({
      name: entry.name,
      path: entry.path,
      bytes: entry.bytes,
      mtimeMs: entry.mtimeMs,
      timestamp: entry.timestamp ?? null,
      levelName: channels.levelName ?? null,
      ok: channels.ok,
      reason: channels.reason,
      entries: channels.entries,
      f22: channels.f22,
      f23: channels.f23,
    });
  }
  return scans;
}

// ============================ 文件层：地图名解析（只读宿主 maps 列表） ============================

/**
 * --map-id → 关卡名（宿主 `maps --format json`，只读）。
 * 日志里唯一的「这是哪张图」线索是 entry.levelName；不解析就只能靠用户手传 --map-name。
 * 失败一律返回 null + reason（不阻断：过滤退化为「不过滤」，保持旧行为）。
 */
export function resolveMapNameFromHost({ mapId, hostRoot, runner } = {}) {
  if (!hostRoot) return { ok: false, name: null, reason: "没有宿主根" };
  const run = typeof runner === "function" ? runner : (argv) => spawnSync(process.execPath, [path.join(hostRoot, "bin", "gsts.mjs"), ...argv], { cwd: hostRoot, encoding: "utf8", timeout: 120000, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
  const result = run(["maps", "--format", "json"]);
  const text = String(result?.stdout ?? "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return { ok: false, name: null, reason: "maps 列表不是 JSON" };
  try {
    const json = JSON.parse(text.slice(start, end + 1));
    const hit = (Array.isArray(json.maps) ? json.maps : []).find((item) => Number(item?.mapId) === Number(mapId));
    if (!hit || typeof hit.name !== "string" || !hit.name.trim()) return { ok: false, name: null, reason: "maps 列表里没有 map " + mapId };
    return { ok: true, name: hit.name.trim(), reason: null };
  } catch (error) {
    return { ok: false, name: null, reason: "maps JSON 解析失败：" + String(error?.message || error) };
  }
}

// ============================ CLI ============================

function parseArgs(argv) {
  const args = { mapId: null, mapName: null, marker: DEFAULT_CLIENT_MARKER, since: null, json: false, playerId: null, logRoot: null, limit: 40, help: false };
  const tokens = Array.isArray(argv) ? argv.slice() : [];
  const take = (flag, index) => {
    const value = tokens[index + 1];
    if (value === undefined || String(value).startsWith("--")) throw new Error(flag + " 需要值");
    return value;
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === "--help" || token === "-h") args.help = true;
    else if (token === "--json") args.json = true;
    else if (token === "--map-id") { args.mapId = Number(take(token, i)); i += 1; }
    else if (token === "--map-name") { args.mapName = take(token, i); i += 1; }
    else if (token === "--marker") { args.marker = take(token, i); i += 1; }
    else if (token === "--since") { args.since = take(token, i); i += 1; }
    else if (token === "--player-id") { args.playerId = take(token, i); i += 1; }
    else if (token === "--log-root") { args.logRoot = take(token, i); i += 1; }
    else if (token === "--limit") { args.limit = Number(take(token, i)); i += 1; }
    else throw new Error("未知参数：" + token);
  }
  return args;
}

function nextSteps(result) {
  if (result.gate === GATES.VERIFIED) return ["客户端 boot 行已取证：把这份日志文件名贴进 experience/foundation/user-evidence/U-L2-01/ 即可收口。"];
  if (result.gate === GATES.PENDING) return ["去编辑器打开目标图 → 点试玩 → 等 3 秒 → 退出 → 重跑本命令（加 --since <地图 .gil> 更准）。"];
  return [
    "红：先确认日志是本次试玩的（文件名时间 ≈ 你试玩的时间）。",
    "再看客户端脚本入口：引擎只调用全局 OnInit/OnStart/OnEnable/OnDisable/OnUpdate/OnLevelUpdate/OnDestroy。",
    "复现入口缺失：E:/tools/lua53/lua5.3.exe -e \"dofile('qianxing/lua/<脚本>.lua') print(type(OnStart))\"（nil = 不会跑）。",
    "修好脚本入口后重新 register/mount（宿主写盘归写者队友），再试玩重跑本命令。",
  ];
}

export function renderResult(result) {
  const lines = [];
  lines.push("[f23] map=" + String(result.mapId ?? "-") + " gate=" + result.gate + (result.code ? " code=" + result.code : ""));
  lines.push("  detail: " + result.detail);
  if (result.mapName) lines.push("  关卡名过滤: " + String(result.mapName) + "（来源 " + String(result.mapNameSource ?? "?") + "）");
  if (result.latestLog) lines.push("  最近日志: " + String(result.latestLog.name) + "（" + String(result.latestLog.time) + "）");
  if (result.sinceMs !== null && Number.isFinite(result.sinceMs)) lines.push("  窗口起点: " + result.sinceLabel);
  lines.push("  统计: f22=" + result.f22 + " f23=" + result.f23 + "（窗口内）· 全部 f22=" + result.f22All + " f23=" + result.f23All);
  if (Array.isArray(result.freshFiles) && result.freshFiles.length > 0) lines.push("  窗口内日志: " + result.freshFiles.join(", "));
  if (Array.isArray(result.excludedFiles) && result.excludedFiles.length > 0) lines.push("  已排除（别的关卡）: " + result.excludedFiles.join(", ") + "（level=" + (result.excludedLevels ?? []).join(",") + "）");
  if (Array.isArray(result.skippedTooLargeFiles) && result.skippedTooLargeFiles.length > 0) {
    lines.push("  跳过解析（过大）: " + result.skippedTooLargeFiles.map((item) => (typeof item === "string" ? item : String(item?.name ?? "?"))).join(", "));
  }
  if (Array.isArray(result.markerHits) && result.markerHits.length > 0) {
    for (const hit of result.markerHits.slice(0, 5)) lines.push("  f23 命中: " + String(hit.file) + " · " + String(hit.text));
  }
  for (const step of result.next ?? []) lines.push("  next: " + step);
  return lines;
}

export function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    process.stderr.write("[" + USAGE_CODE + "] " + message + "\n" + USAGE + "\n");
    return EXIT_CODES.error;
  }
  if (args.help) {
    process.stdout.write(USAGE + "\n");
    return EXIT_CODES.error;
  }
  if (!Number.isSafeInteger(args.mapId) || args.mapId <= 0) {
    process.stderr.write("[" + USAGE_CODE + "] --map-id 必须是正整数\n" + USAGE + "\n");
    return EXIT_CODES.error;
  }
  let since = { ok: true, kind: "time", value: null, label: "" };
  if (args.since !== null) {
    since = resolveSince(args.since);
    if (!since.ok) {
      process.stderr.write("[" + USAGE_CODE + "] --since 解析失败：" + String(since.reason ?? args.since) + "\n" + USAGE + "\n");
      return EXIT_CODES.error;
    }
  }
  // 关卡名：显式 --map-name 优先；否则从宿主 maps 列表按 map-id 解析（只读；失败只退化不过滤）
  let expectedLevel = args.mapName ? String(args.mapName).trim() : null;
  let mapNameSource = expectedLevel ? "arg" : null;
  const mapNameWarnings = [];
  if (!expectedLevel) {
    try {
      const hostRoot = resolveHostRoot({ projectRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..") }).root;
      const resolved = resolveMapNameFromHost({ mapId: args.mapId, hostRoot });
      if (resolved.ok) {
        expectedLevel = resolved.name;
        mapNameSource = "host-maps";
      } else {
        mapNameWarnings.push("解析地图名失败（" + String(resolved.reason) + "）：日志不按关卡名过滤，可能把别的图的试玩算进窗口");
      }
    } catch (error) {
      mapNameWarnings.push("解析地图名失败（" + String(error?.message || error) + "）：日志不按关卡名过滤");
    }
  }
  const located = deviceLogDir({ playerId: args.playerId ?? undefined, root: args.logRoot ?? undefined });
  const scans = located.found ? scanDeviceLogs({ dir: located.dir, limit: args.limit }) : [];
  const tooLarge = scans.filter((scan) => scan.skippedTooLarge === true);
  const evaluated = evaluateClientRun({
    scans,
    marker: args.marker,
    sinceMs: since.ok ? since.value : null,
    logDirFound: located.found,
    expectedLevel,
  });
  const result = {
    schemaVersion: SCHEMA_VERSION,
    kind: EVIDENCE_KIND,
    mapId: args.mapId,
    marker: evaluated.marker,
    gate: evaluated.gate,
    code: evaluated.code,
    detail: evaluated.detail,
    f22: evaluated.f22,
    f23: evaluated.f23,
    f22All: evaluated.f22All,
    f23All: evaluated.f23All,
    markerHits: evaluated.markerHits,
    latestLog: evaluated.latestLog,
    freshFiles: evaluated.freshFiles,
    staleFiles: evaluated.staleFiles,
    since: args.since === null ? null : { raw: args.since, kind: since.kind, value: since.value, label: since.label },
    logDir: located.dir,
    playerId: located.playerId ?? (args.playerId ?? null),
    mapName: expectedLevel,
    mapNameSource,
    excludedFiles: evaluated.excludedFiles ?? [],
    excludedLevels: evaluated.excludedLevels ?? [],
    warnings: [
      ...(located.warnings ?? []),
      ...mapNameWarnings,
      ...(tooLarge.length > 0 ? ["跳过过大日志 " + tooLarge.length + " 份（>" + (MAX_PARSE_BYTES / (1024 * 1024)).toFixed(1) + " MB，可能是别的图每帧 print）：" + tooLarge.map((scan) => scan.name).join(",")] : []),
    ],
    skippedTooLargeFiles: tooLarge.map((scan) => ({ name: scan.name, bytes: scan.bytes })),
    scanned: scans.map((scan) => ({ name: scan.name, mtimeMs: scan.mtimeMs, timestamp: scan.timestamp, bytes: scan.bytes, ok: scan.ok, entries: scan.entries, f22: scan.f22.length, f23: scan.f23.length, skippedTooLarge: scan.skippedTooLarge === true })),
    exitCode: EXIT_CODES[evaluated.gate] ?? EXIT_CODES.error,
  };
  result.next = nextSteps(result);
  if (args.json) process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  else process.stdout.write(renderResult(result).join("\n") + "\n");
  for (const warning of result.warnings) process.stderr.write("[warn] " + warning + "\n");
  return result.exitCode;
}

const invokedDirectly = (() => {
  try {
    return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (invokedDirectly) process.exit(main());

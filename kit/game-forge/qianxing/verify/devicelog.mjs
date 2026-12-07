// qianxing/verify/devicelog.mjs — 真机调试日志（Beyond_Debug_Log/*.gia）解析与新鲜度审计
// 契约：docs/foundation/L0-CONTRACT.md §4.4 / §2.1（E_LOG_MARKER_MISSING 的真机侧输入）
//
// 纯函数 + 本地文件：不依赖模拟器 / 宿主 / 网络。parseDeviceLog 对任意 bytes 不抛异常：
// 截断、垃圾、空输入一律 { ok:false, reason }。
//
// ── wire 格式（2026-12-07 用 20 个真实样本 hexdump 核实，不是猜的） ──────────────
// 文件 = 8 字节头 + protobuf-style body：
//   头：u32 BE @0 = fileSize-4；u32 BE @4 = body 长度（= fileSize-8）。
//   body：顶层 repeated field 1（tag 0x0a）length-delimited，每条 = 一条日志 entry；
//   每条 entry 是嵌套 message，字段（样本实测，未知字段原样保留）：
//     1 varint   会话/地图 code（与文件名 <code> 段一致，样本 3615..3638）
//     2 string   会话 id（形如 47504-110170759-1796524256-154615）
//     3 varint   stage（部分 entry 有）
//     4 string   时间戳 2026/12/06_10:30:56
//     5 varint   playerId（与文件名末段一致，样本 110170759）
//     6 string   关卡名（样本「透雨」）
//     7 message  { 1: varint, 2: varint guid }
//     8 varint
//     9 varint   场景实体模板 id（样本 1094713345）
//     10 message { 2: varint frame/序号 }
//     11 message { 1: varint, 2: string 控件/目标名 }
//     21 message 结构化事件负载（嵌套较深，样本大量出现）
//     22 message { 1: varint code, 2: string marker } —— marker 记录
//     23 message { 1: varint?, 2: string 日志文本 } —— 文本日志
// marker（qax-server-signal-armed / qax-server-bgm / slice-boot / tetris-boot 等）都在 22.2。
//
// length-delimited payload 的归类规则：先按 UTF-8 可打印文本归类为 string，否则尝试按
// protobuf message 递归解析；两者都失败则按 opaque bytes 记录（不据此判失败——二进制负载
// 是合法数据）。只有 body 顶层解析失败 / 头长度不一致才 ok:false。

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const DEVICE_LOG_DIR_NAME = "Beyond_Debug_Log";
export const DEVICE_LOG_HEADER_BYTES = 8;
/** 契约 §4.4 的默认期望 marker（模拟器侧口径；真机日志应显式传 marker，见 auditDeviceLog）。 */
export const DEFAULT_EXPECT_MARKERS = Object.freeze(["game boot ok"]);

const GAME_DIR_NAME = "原神";
const VENDOR_DIR_NAME = "miHoYo";
const MAX_DEPTH = 8;
const MAX_VARINTS = 4096;

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readU32BE(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function readVarint(bytes, offset, end) {
  let value = 0;
  let shift = 0;
  let index = offset;
  while (index < end) {
    const byte = bytes[index];
    index += 1;
    if (shift > 53) return null; // 超过 Number 安全整数就先判失败，不静默丢精度
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return { value, end: index };
    shift += 7;
  }
  return null;
}

function decodeUtf8(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function isPrintableText(text) {
  if (typeof text !== "string") return false;
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code === 9 || code === 10 || code === 13) continue;
    if (code < 0x20 || code === 0x7f) return false;
    if (code >= 0xd800 && code <= 0xdfff) return false; // 孤立代理项
  }
  return true;
}

function textPayload(bytes) {
  if (bytes.length === 0) return "";
  const text = decodeUtf8(bytes);
  if (text === null) return null;
  return isPrintableText(text) ? text : null;
}

/**
 * 解析一段 protobuf-style message。
 * @returns {Array|null} 字段数组；解析失败返回 null（不抛）。
 * 字段形状：{ field, wire, value? , text?, bytes?, children? }
 */
function parseMessage(bytes, start, end, depth) {
  const fields = [];
  let offset = start;
  while (offset < end) {
    const tag = readVarint(bytes, offset, end);
    if (!tag || tag.value < 8) return null;
    const field = Math.floor(tag.value / 8);
    const wire = tag.value % 8;
    offset = tag.end;
    if (wire === 0) {
      const value = readVarint(bytes, offset, end);
      if (!value) return null;
      fields.push({ field, wire, value: value.value });
      offset = value.end;
    } else if (wire === 1) {
      if (offset + 8 > end) return null;
      fields.push({ field, wire, fixed64: true });
      offset += 8;
    } else if (wire === 2) {
      const length = readVarint(bytes, offset, end);
      if (!length || length.value > end - length.end) return null;
      const payloadStart = length.end;
      const payloadEnd = payloadStart + length.value;
      const payload = bytes.subarray(payloadStart, payloadEnd);
      const text = textPayload(payload);
      if (text !== null) {
        fields.push({ field, wire, text, length: length.value });
      } else {
        const children = depth + 1 <= MAX_DEPTH ? parseMessage(bytes, payloadStart, payloadEnd, depth + 1) : null;
        if (children) fields.push({ field, wire, children, length: length.value });
        else fields.push({ field, wire, bytes: length.value });
      }
      offset = payloadEnd;
    } else if (wire === 5) {
      if (offset + 4 > end) return null;
      fields.push({ field, wire, fixed32: true });
      offset += 4;
    } else {
      return null;
    }
  }
  return fields;
}

function fieldsOf(fields, number) {
  return Array.isArray(fields) ? fields.filter((entry) => entry.field === number) : [];
}

function scalarOf(fields, number) {
  for (const entry of fieldsOf(fields, number)) {
    if (entry.wire === 0 && Number.isFinite(entry.value)) return entry.value;
  }
  return null;
}

function textOf(fields, number) {
  for (const entry of fieldsOf(fields, number)) {
    if (entry.wire === 2 && typeof entry.text === "string") return entry.text;
  }
  return null;
}

function nestedOf(fields, number) {
  for (const entry of fieldsOf(fields, number)) {
    if (entry.wire === 2 && Array.isArray(entry.children)) return entry.children;
  }
  return null;
}

function collectLeaves(fields, depth, out) {
  for (const entry of fields) {
    if (entry.wire === 2 && Array.isArray(entry.children)) {
      if (depth < MAX_DEPTH) collectLeaves(entry.children, depth + 1, out);
    } else {
      out.push(entry);
    }
  }
  return out;
}

function decodeEntry(fields, index) {
  const nested7 = nestedOf(fields, 7);
  const nested10 = nestedOf(fields, 10);
  const nested11 = nestedOf(fields, 11);
  const markerFields = fieldsOf(fields, 22).map((entry) => (Array.isArray(entry.children) ? textOf(entry.children, 2) : null));
  const messageFields = fieldsOf(fields, 23).map((entry) => (Array.isArray(entry.children) ? textOf(entry.children, 2) : null));
  return {
    index,
    code: scalarOf(fields, 1),
    sessionId: textOf(fields, 2),
    stage: scalarOf(fields, 3),
    time: textOf(fields, 4),
    playerId: scalarOf(fields, 5),
    levelName: textOf(fields, 6),
    guid: nested7 ? scalarOf(nested7, 2) : null,
    flag: scalarOf(fields, 8),
    entityTemplateId: scalarOf(fields, 9),
    frame: nested10 ? scalarOf(nested10, 2) : null,
    target: nested11 ? { flag: scalarOf(nested11, 1), name: textOf(nested11, 2) } : null,
    markers: markerFields.filter((value) => typeof value === "string"),
    messages: messageFields.filter((value) => typeof value === "string"),
    fields,
  };
}

function emptyParseResult(bytes, reason) {
  return {
    ok: false,
    reason,
    bytes: typeof bytes === "number" ? bytes : 0,
    entries: [],
    strings: [],
    markers: [],
    varints: [],
    header: null,
  };
}

/**
 * 解析一份真机调试日志（契约 §4.4）。
 * @param {Uint8Array|Buffer} buffer
 * @returns {{ok:boolean, reason?:string, bytes:number, entries:Array, strings:string[], markers:string[], varints:number[], header:object|null}}
 */
export function parseDeviceLog(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : null;
  if (!bytes) return emptyParseResult(0, "parseDeviceLog 需要 Uint8Array/Buffer/ArrayBuffer");
  const size = bytes.length;
  if (size === 0) return emptyParseResult(0, "空 buffer：0 字节");
  if (size < DEVICE_LOG_HEADER_BYTES) return emptyParseResult(size, "截断：不足 " + DEVICE_LOG_HEADER_BYTES + " 字节头");
  const header0 = readU32BE(bytes, 0);
  const declaredBody = readU32BE(bytes, 4);
  const actualBody = size - DEVICE_LOG_HEADER_BYTES;
  const header = { declaredFileLess4: header0, declaredBody, actualBody };
  if (declaredBody !== actualBody) {
    return {
      ...emptyParseResult(
        size,
        declaredBody > actualBody
          ? "截断：头声明 body " + declaredBody + "B，实际只有 " + actualBody + "B"
          : "头长度不一致：头声明 body " + declaredBody + "B，实际 " + actualBody + "B（尾部多出 " + (actualBody - declaredBody) + "B）"
      ),
      header,
    };
  }
  if (header0 !== size - 4) {
    return { ...emptyParseResult(size, "头第 0 个字 " + header0 + " != fileSize-4=" + (size - 4)), header };
  }
  const bodyStart = DEVICE_LOG_HEADER_BYTES;
  const bodyEnd = size;
  const topFields = parseMessage(bytes, bodyStart, bodyEnd, 0);
  if (!topFields) return { ...emptyParseResult(size, "body 不是合法 wire message（protobuf-style 解析失败）"), header };

  const entries = [];
  const strings = [];
  const seenStrings = new Set();
  const markers = [];
  const seenMarkers = new Set();
  const varints = [];
  const seenVarints = new Set();
  const pushString = (value) => {
    if (typeof value !== "string" || seenStrings.has(value)) return;
    seenStrings.add(value);
    strings.push(value);
  };
  let index = 0;
  for (const topEntry of topFields) {
    if (topEntry.wire !== 2 || !Array.isArray(topEntry.children)) continue;
    const entry = decodeEntry(topEntry.children, index);
    index += 1;
    entries.push(entry);
    for (const text of [entry.sessionId, entry.time, entry.levelName, entry.target?.name]) pushString(text);
    for (const marker of entry.markers) {
      if (!seenMarkers.has(marker)) {
        seenMarkers.add(marker);
        markers.push(marker);
      }
      pushString(marker);
    }
    for (const message of entry.messages) pushString(message);
    for (const leaf of collectLeaves(topEntry.children, 0, [])) {
      if (leaf.wire === 0 && Number.isFinite(leaf.value) && varints.length < MAX_VARINTS && !seenVarints.has(leaf.value)) {
        seenVarints.add(leaf.value);
        varints.push(leaf.value);
      } else if (leaf.wire === 2 && typeof leaf.text === "string") {
        pushString(leaf.text);
      }
    }
  }
  return { ok: true, reason: null, bytes: size, entries, strings, markers, varints, header };
}

const FILENAME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})_(\d+)_(\d+)\.gia$/i;

/** 解析文件名 2026-12-06_10-30-56_3638_110170759.gia（不是该形态返回 null 字段）。 */
export function parseDeviceLogFilename(name) {
  const base = path.basename(String(name || ""));
  const match = FILENAME_PATTERN.exec(base);
  if (!match) return { timestamp: null, mapCode: null, playerId: null };
  const [, year, month, day, hour, minute, second, code, playerId] = match;
  return {
    timestamp: year + "-" + month + "-" + day + " " + hour + ":" + minute + ":" + second,
    mapCode: Number(code),
    playerId: Number(playerId),
  };
}

/** 从文件头 + 第一条 entry 里取 sessionId（文件可能被截断成前缀，故容错）。 */
function readFirstEntrySessionId(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < DEVICE_LOG_HEADER_BYTES) return null;
  let offset = DEVICE_LOG_HEADER_BYTES;
  const end = bytes.length;
  while (offset < end) {
    const tag = readVarint(bytes, offset, end);
    if (!tag || tag.value < 8) return null;
    const wire = tag.value % 8;
    offset = tag.end;
    if (wire !== 2) return null;
    const length = readVarint(bytes, offset, end);
    if (!length || length.value > end - length.end) return null;
    const payloadStart = length.end;
    const payloadEnd = payloadStart + length.value;
    const fields = parseMessage(bytes, payloadStart, payloadEnd, 1);
    if (fields) {
      const sessionId = textOf(fields, 2);
      if (typeof sessionId === "string" && sessionId.length > 0) return sessionId;
    }
    offset = payloadEnd;
  }
  return null;
}

function statSyncSafe(target) {
  try {
    return statSync(target);
  } catch {
    return null;
  }
}

function isDirectory(target) {
  const info = statSyncSafe(target);
  return Boolean(info && info.isDirectory());
}

function isBeyondLocalRoot(dir) {
  if (!isDirectory(dir)) return false;
  let children;
  try {
    children = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of children) {
    if (!entry.isDirectory()) continue;
    if (/^\d+$/.test(entry.name)) return true;
  }
  return false;
}

function localLowRoots() {
  const roots = [];
  const seen = new Set();
  const push = (value) => {
    if (!value) return;
    const resolved = path.resolve(value);
    if (seen.has(resolved)) return;
    seen.add(resolved);
    roots.push(resolved);
  };
  push(process.env.GAMEFORGE_LOCAL_LOW);
  if (process.env.LOCALAPPDATA) push(path.resolve(process.env.LOCALAPPDATA, "..", "LocalLow"));
  if (process.env.USERPROFILE) push(path.join(process.env.USERPROFILE, "AppData", "Local", "Low"));
  return roots;
}

function beyondLocalCandidates(base) {
  return [
    base,
    path.join(base, "BeyondLocal"),
    path.join(base, GAME_DIR_NAME, "BeyondLocal"),
    path.join(base, VENDOR_DIR_NAME, GAME_DIR_NAME, "BeyondLocal"),
    path.join(base, "LocalLow", VENDOR_DIR_NAME, GAME_DIR_NAME, "BeyondLocal"),
  ];
}

function resolveBeyondLocal(root, warnings) {
  const bases = [];
  if (typeof root === "string" && root.trim()) bases.push(path.resolve(root.trim()));
  else bases.push(...localLowRoots());
  for (const base of bases) {
    for (const candidate of beyondLocalCandidates(base)) {
      if (isBeyondLocalRoot(candidate)) return candidate;
    }
    // root 直接给到 <BeyondLocal>/<playerId> 或 <playerId>/Beyond_Debug_Log 也接受。
    const baseName = path.basename(base);
    if (/^\d+$/.test(baseName)) {
      const parent = path.dirname(base);
      if (isDirectory(path.join(base, DEVICE_LOG_DIR_NAME)) && isBeyondLocalRoot(parent)) return parent;
      if (baseName === DEVICE_LOG_DIR_NAME && isBeyondLocalRoot(parent)) return parent;
    }
    if (baseName === DEVICE_LOG_DIR_NAME) {
      const playerDir = path.dirname(base);
      const parent = path.dirname(playerDir);
      if (isBeyondLocalRoot(parent)) return parent;
    }
  }
  warnings.push("找不到 BeyondLocal 目录（root=" + (bases[0] || "null") + "；可显式传 root 或设置 GAMEFORGE_LOCAL_LOW）");
  return null;
}

function playerDirsOf(beyondLocal) {
  const players = [];
  let entries;
  try {
    entries = readdirSync(beyondLocal, { withFileTypes: true });
  } catch {
    return players;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!/^\d+$/.test(entry.name)) continue;
    players.push(entry.name);
  }
  players.sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
  return players;
}

/**
 * 定位真机日志目录（契约 §4.4）。
 * root 可以是 LocalLow / miHoYo / 原神 / BeyondLocal / <playerId> / Beyond_Debug_Log，
 * 也可以是任意父目录（会按 <root>/.../BeyondLocal 候选逐级探测）。
 */
export function deviceLogDir({ playerId, root } = {}) {
  const warnings = [];
  const beyondLocal = resolveBeyondLocal(root, warnings);
  if (!beyondLocal) return { found: false, dir: null, players: [], warnings };
  const players = playerDirsOf(beyondLocal);
  let target = playerId === undefined || playerId === null || playerId === "" ? null : String(playerId);
  if (!target) {
    if (players.length === 0) {
      warnings.push("BeyondLocal 下没有 playerId 目录：" + beyondLocal);
      return { found: false, dir: null, players, warnings };
    }
    target = players[0];
    warnings.push("未显式传 playerId，按排序取第一个玩家 " + target + "（players=" + players.join(",") + "）");
  }
  const dir = path.join(beyondLocal, target, DEVICE_LOG_DIR_NAME);
  const found = isDirectory(dir);
  if (!found) warnings.push("日志目录不存在：" + dir);
  return { found, dir: found ? dir : dir, players, warnings };
}

/** 读文件头前缀拿 sessionId（给 listDeviceLogs 用；失败返回 null 不抛）。 */
function sessionIdOfFile(file, bytes) {
  try {
    const head = readFileSync(file).subarray(0, Math.min(bytes, 65536));
    return readFirstEntrySessionId(head);
  } catch {
    return null;
  }
}

/**
 * 列出目录下的 *.gia（mtime 倒序，契约 §4.4）。
 * 每条：{ path, name, bytes, mtimeMs, sessionId, mapCode, timestamp, playerId }
 */
export function listDeviceLogs({ dir, limit = 5 } = {}) {
  if (typeof dir !== "string" || !dir || !isDirectory(dir)) return [];
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const entries = [];
  for (const name of names) {
    if (!/\.gia$/i.test(name)) continue;
    const file = path.join(dir, name);
    const info = statSyncSafe(file);
    if (!info || !info.isFile()) continue;
    const parts = parseDeviceLogFilename(name);
    entries.push({
      path: file,
      name,
      bytes: info.size,
      mtimeMs: info.mtimeMs,
      sessionId: sessionIdOfFile(file, info.size),
      mapCode: parts.mapCode,
      timestamp: parts.timestamp,
      playerId: parts.playerId,
    });
  }
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
  const count = Number(limit);
  if (Number.isFinite(count) && count > 0) return entries.slice(0, Math.floor(count));
  return entries;
}

function inferMtimeMs(item, warnings) {
  if (typeof item === "number" && Number.isFinite(item)) return item;
  if (typeof item === "string" && item.length > 0) {
    const info = statSyncSafe(item);
    if (info && info.isFile()) return info.mtimeMs;
    warnings.push("newerThan 文件不存在或不是文件：" + item);
    return null;
  }
  if (isObject(item)) {
    const value = Number(item.mtimeMs);
    if (Number.isFinite(value)) return value;
    if (typeof item.path === "string") return inferMtimeMs(item.path, warnings);
  }
  warnings.push("newerThan 项无法解析 mtime：" + JSON.stringify(item));
  return null;
}

/**
 * 审计一份真机日志（契约 §4.4）：解析 + marker + 新鲜度。
 * @param {object} [input]
 * @param {string|object} [input.file] 日志路径（或 listDeviceLogs 的条目）
 * @param {string[]} [input.expectMarkers] 期望出现的 marker（默认契约口径 ["game boot ok"]；
 *        真机日志实际 marker 如 qax-server-signal-armed，调用方应显式传）
 * @param {Array<string|number|object>} [input.newerThan] 参照文件（路径/mtimeMs/{mtimeMs}）：
 *        任一参照 mtime 晚于日志 mtime → freshness=stale
 * @returns {{ok:boolean, path:string|null, entries:number, markers:string[], freshness:"ok"|"stale"|"absent", checks:Array, parsed:boolean, bytes:number, warnings:string[]}}
 */
export function auditDeviceLog({ file, expectMarkers = DEFAULT_EXPECT_MARKERS, newerThan = [] } = {}) {
  const warnings = [];
  const checks = [];
  const target = typeof file === "string" ? file : isObject(file) && typeof file.path === "string" ? file.path : null;
  const addCheck = (id, status, detail) => checks.push({ id, status, detail });

  const info = target ? statSyncSafe(target) : null;
  if (!target || !info || !info.isFile()) {
    const detail = !target ? "file 缺失或不是路径字符串" : "日志文件不存在：" + target;
    addCheck("deviceLog.exists", "fail", detail);
    return {
      ok: false,
      path: target,
      entries: 0,
      markers: [],
      freshness: "absent",
      checks,
      parsed: false,
      bytes: 0,
      warnings,
    };
  }
  addCheck("deviceLog.exists", "pass", "文件存在 " + info.size + "B");

  let buffer;
  try {
    buffer = readFileSync(target);
  } catch (error) {
    const detail = "日志读取失败：" + (error && error.message ? error.message : String(error));
    addCheck("deviceLog.parse", "fail", detail);
    return {
      ok: false,
      path: target,
      entries: 0,
      markers: [],
      freshness: "absent",
      checks,
      parsed: false,
      bytes: info.size,
      warnings,
    };
  }
  const parsed = parseDeviceLog(buffer);
  if (!parsed.ok) {
    addCheck("deviceLog.parse", "fail", "wire 解析失败：" + parsed.reason);
    const freshness = freshnessOf(info.mtimeMs, newerThan, warnings);
    addCheck("deviceLog.entries", "fail", "解析失败，entries 不可用");
    addCheck("deviceLog.markers", "fail", "解析失败，markers 不可用");
    addCheck("deviceLog.freshness", freshness === "stale" ? "fail" : "pass", freshnessDetail(info.mtimeMs, newerThan, freshness, warnings));
    return {
      ok: false,
      path: target,
      entries: 0,
      markers: [],
      freshness,
      checks,
      parsed: false,
      bytes: buffer.length,
      warnings,
    };
  }
  addCheck("deviceLog.parse", "pass", "wire 解析成功：entries=" + parsed.entries.length + " markers=" + parsed.markers.length);
  const entries = parsed.entries.length;
  addCheck("deviceLog.entries", entries > 0 ? "pass" : "fail", entries > 0 ? "entries=" + entries : "entries=0：日志没有任何 entry");
  const wanted = Array.isArray(expectMarkers) ? expectMarkers.filter((marker) => typeof marker === "string" && marker.length > 0) : [];
  const markerText = new Set(parsed.markers);
  const stringText = new Set(parsed.strings);
  const missing = [];
  for (const marker of wanted) {
    if (markerText.has(marker) || stringText.has(marker)) continue;
    missing.push(marker);
  }
  addCheck(
    "deviceLog.markers",
    missing.length === 0 ? "pass" : "fail",
    missing.length === 0
      ? "期望 marker 全部命中：" + wanted.join(", ")
      : "缺少 marker：" + missing.join(", ")
  );
  const freshness = freshnessOf(info.mtimeMs, newerThan, warnings);
  addCheck("deviceLog.freshness", freshness === "ok" ? "pass" : "fail", freshnessDetail(info.mtimeMs, newerThan, freshness, warnings));
  return {
    ok: checks.every((check) => check.status === "pass"),
    path: target,
    entries,
    markers: parsed.markers,
    freshness,
    checks,
    parsed: true,
    bytes: buffer.length,
    warnings,
  };
}

function freshnessOf(mtimeMs, newerThan, warnings) {
  const reference = [];
  for (const item of Array.isArray(newerThan) ? newerThan : []) {
    const value = inferMtimeMs(item, warnings);
    if (value !== null) reference.push(value);
  }
  if (reference.length === 0) return "ok";
  return reference.some((value) => value > mtimeMs) ? "stale" : "ok";
}

function freshnessDetail(mtimeMs, newerThan, freshness, warnings) {
  const reference = [];
  for (const item of Array.isArray(newerThan) ? newerThan : []) {
    const value = inferMtimeMs(item, warnings);
    if (value !== null) reference.push(value);
  }
  if (reference.length === 0) return "无参照文件（newerThan 为空），freshness=ok";
  const newest = Math.max(...reference);
  return freshness === "stale"
    ? "日志 mtime=" + mtimeMs + " 早于参照 mtime=" + newest + "：日志过期（改完东西没重新跑真机）"
    : "日志 mtime=" + mtimeMs + " 不早于参照 mtime=" + newest;
}

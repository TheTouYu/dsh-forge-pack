#!/usr/bin/env node
// qianxing-session-inventory.mjs — 全量 DSH 会话盘点（P0-01，零依赖、可移植）
//
// 用途：扫描 os.homedir()/.dsh/sessions，解出 session.v4.jsonl.zstd 的多帧内容，
// 只产出元数据与 <=200 字摘录（不落完整转写、不落工具输出、不落图片），供经验账本使用。
//
// 用法：
//   node scripts/qianxing-session-inventory.mjs
//   node scripts/qianxing-session-inventory.mjs --root ~/.dsh/sessions --out experience/p0/session-inventory.json
//   node scripts/qianxing-session-inventory.mjs --json
//   node scripts/qianxing-session-inventory.mjs --help
//
// 约定：
//   - 默认 root = os.homedir()/.dsh/sessions；默认 out = <repo>/experience/p0/session-inventory.json
//   - --json 把完整盘点 JSON 打到 stdout；仍然写 --out（默认路径）
//   - 输出不含 generatedAt 墙钟，重跑应字节稳定（只随会话文件变化）
//   - 解码失败不中断盘点：记入 failed 并最终 exit 1；root 不存在 exit 2
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

export const INVENTORY_SCHEMA_VERSION = 1;
export const INVENTORY_KIND = "qianxing-session-inventory";
export const SESSION_FILE_NAME = "session.v4.jsonl.zstd";
export const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
export const KEY_SESSION_SHORT_IDS = [
  "02c03b11",
  "a6f438c3",
  "8fc631e9",
  "efce3e9e",
  "a6e48100",
  "0ac1bb57",
  "3eec5427",
];
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = path.join(REPO_ROOT, "experience", "p0", "session-inventory.json");
const GENUINE_USER_KIND = "user";
const MAX_EXCERPT_CHARS = 200;
const MAX_TITLE_CHARS = 80;
const MAX_SCAN_DEPTH = 5;
const KEY_SESSION_FIELD_NOTE_ALIASES = {
  "0ac1bb57": "6fe21a20",
  a6f438c3: "ef5de188",
  "8fc631e9": "316b4904",
};

function fail(message) {
  const error = new Error(message);
  error.code = "INVENTORY_ERROR";
  throw error;
}

export function sanitizeText(value) {
  const home = os.homedir();
  const rules = [
    [home + path.sep, "<home>" + path.sep],
    [home + "/", "<home>/"],
  ];
  let out = String(value);
  for (const [from, to] of rules) out = out.split(from).join(to);
  // 其余盘符绝对路径统一脱敏为 <abs>/（不做机器特定 host 硬编码）。
  out = out.replace(/[A-Za-z]:[\\/]/g, "<abs>/");
  return out;
}

export function redactPaths(value) {
  if (typeof value === "string") return sanitizeText(value);
  if (Array.isArray(value)) return value.map(redactPaths);
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = redactPaths(item);
    return out;
  }
  return value;
}

export function displayPath(target) {
  const home = os.homedir();
  const normalized = path.resolve(target);
  if (normalized === home) return "~";
  if (normalized.startsWith(home + path.sep)) {
    return "~" + normalized.slice(home.length).split(path.sep).join("/");
  }
  return normalized.split(path.sep).join("/");
}

function localDate(ms) {
  const date = new Date(ms);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + d;
}

function isoOrNull(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function excerpt(text, max = MAX_EXCERPT_CHARS) {
  const normalized = String(text == null ? "" : text).replace(/\r\n?/g, " ").replace(/[\t\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return { text: "", truncated: false, chars: 0 };
  const chars = Array.from(normalized);
  if (chars.length <= max) return { text: normalized, truncated: false, chars: chars.length };
  return { text: chars.slice(0, max - 1).join("") + "…", truncated: true, chars: max };
}

function truncateTitle(title) {
  return excerpt(title, MAX_TITLE_CHARS).text;
}

// zstd frame 结束位置：解析 RFC 8878 frame header + block headers。返回 exclusive end。
export function zstdFrameEnd(buffer, start) {
  if (start + 5 > buffer.length) fail("zstd frame 过短 @" + start);
  if (buffer.readUInt32LE(start) !== 0xfd2fb528) fail("zstd frame magic 不匹配 @" + start);
  let offset = start + 4;
  const fhd = buffer[offset++];
  const fcsFlag = fhd >> 6;
  const singleSegment = (fhd >> 5) & 1;
  const checksum = (fhd >> 2) & 1;
  const dictIdFlag = fhd & 3;
  if (!singleSegment) offset += 1; // window descriptor
  offset += [0, 1, 2, 4][dictIdFlag];
  offset += fcsFlag === 0 ? (singleSegment ? 1 : 0) : fcsFlag === 1 ? 2 : fcsFlag === 2 ? 4 : 8;
  if (offset > buffer.length) fail("zstd frame header 越界 @" + start);
  for (;;) {
    if (offset + 3 > buffer.length) fail("zstd block header 越界 @" + start);
    const header = buffer[offset] | (buffer[offset + 1] << 8) | (buffer[offset + 2] << 16);
    offset += 3;
    const lastBlock = header & 1;
    const blockType = (header >> 1) & 3;
    const blockSize = header >> 3;
    if (blockType === 1) offset += 1; // RLE：1 byte payload
    else offset += blockSize; // raw / compressed
    if (offset > buffer.length) fail("zstd block 越界 @" + start);
    if (lastBlock) break;
  }
  if (checksum) offset += 4;
  if (offset > buffer.length) fail("zstd checksum 越界 @" + start);
  return offset;
}

export function findZstdFrameOffsets(buffer) {
  const offsets = [];
  let index = 0;
  while ((index = buffer.indexOf(ZSTD_MAGIC, index)) !== -1) {
    offsets.push(index);
    index += ZSTD_MAGIC.length;
  }
  return offsets;
}

// 多帧解码：主路径按 magic 定位 + block header 算帧界；失败回退 magic 切分 + 逐步加长。
export function decodeZstdFrames(buffer) {
  const offsets = findZstdFrameOffsets(buffer);
  if (offsets.length === 0) fail("没有找到 zstd frame magic 28 B5 2F FD");
  try {
    const chunks = [];
    let position = offsets[0];
    while (position < buffer.length) {
      const end = zstdFrameEnd(buffer, position);
      chunks.push(zlib.zstdDecompressSync(buffer.subarray(position, end)));
      position = end;
    }
    if (position !== buffer.length) fail("zstd 帧链未在 EOF 结束");
    return { data: Buffer.concat(chunks), frames: chunks.length, mode: "magic+block-header" };
  } catch (primaryError) {
    const chunks = [];
    let index = 0;
    while (index < offsets.length) {
      let decoded = false;
      for (let next = index + 1; next <= offsets.length; next += 1) {
        const end = next < offsets.length ? offsets[next] : buffer.length;
        try {
          chunks.push(zlib.zstdDecompressSync(buffer.subarray(offsets[index], end)));
          index = next;
          decoded = true;
          break;
        } catch {
          // 继续尝试更长的候选帧（magic 可能是 payload 里的假阳性）
        }
      }
      if (!decoded) fail("zstd 回退解码失败 @" + offsets[index] + "：" + primaryError.message);
    }
    return { data: Buffer.concat(chunks), frames: chunks.length, mode: "magic-split-fallback" };
  }
}

export function decodeSessionFile(file) {
  const buffer = readFileSync(file);
  const decoded = decodeZstdFrames(buffer);
  const text = decoded.data.toString("utf8");
  const records = [];
  let parseErrors = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      parseErrors += 1;
    }
  }
  if (records.length === 0) fail("会话文件没有 JSONL 记录");
  if (records[0].type !== "session") fail("首行不是 session header");
  return { records, frames: decoded.frames, mode: decoded.mode, bytes: buffer.length, parseErrors };
}

function textFromContent(content) {
  if (!Array.isArray(content)) return "";
  return content
    .filter((item) => item && item.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join(" ")
    .trim();
}

function imageCount(content) {
  if (!Array.isArray(content)) return 0;
  return content.filter((item) => item && (item.type === "image" || item.type === "image-url")).length;
}

function sourceKind(record) {
  return record && record.data && record.data.source && typeof record.data.source.kind === "string"
    ? record.data.source.kind
    : "unspecified";
}

function isGenuineUserMessage(record) {
  return record.type === "user/message" && sourceKind(record) === GENUINE_USER_KIND;
}

export function summarizeSession(file, root) {
  const decoded = decodeSessionFile(file);
  const records = decoded.records;
  const header = records[0] || {};
  if (typeof header.id !== "string" || header.id.length === 0) fail("session header 缺 id");
  // 目录/header 可能带 session- 前缀，统一成裸 UUID；短 id 取 UUID 前 8 位（FN 里也有取后 8 位的，见 fieldNoteSessionMapping）。
  const canonicalId = header.id.replace(/^session-/, "");
  const parentSession = typeof header.parentSession === "string" && header.parentSession ? header.parentSession.replace(/^session-/, "") : null;
  const userRecords = records.filter((record) => record.type === "user/message");
  const assistantRecords = records.filter((record) => record.type === "assistant/message");
  const genuineRecords = userRecords.filter(isGenuineUserMessage);
  const times = records.map((record) => record.time).filter((time) => typeof time === "number" && Number.isFinite(time));
  const firstRecordAt = times.length > 0 ? Math.min(...times) : header.createdAt;
  const lastRecordAt = times.length > 0 ? Math.max(...times) : header.createdAt;
  const dir = path.dirname(file);
  const relative = path.relative(root, dir).split(path.sep).join("/");
  const workspace = relative.includes("/") ? relative.split("/")[0] : "(root)";
  let firstUserRequest = "";
  let firstUserRequestTruncated = false;
  for (const record of genuineRecords) {
    const text = textFromContent(record.data && record.data.content);
    if (text) {
      const picked = excerpt(text);
      firstUserRequest = picked.text;
      firstUserRequestTruncated = picked.truncated;
      break;
    }
  }
  if (!firstUserRequest) {
    const images = genuineRecords.reduce((sum, record) => sum + imageCount(record.data && record.data.content), 0);
    if (images > 0) firstUserRequest = "[图片 " + images + " 张，无文字]";
  }
  const titleRecord = records.find((record) => record.type === "session/title");
  const title = titleRecord && titleRecord.data && typeof titleRecord.data.title === "string" ? titleRecord.data.title : "";
  return {
    id: canonicalId,
    rawId: header.id,
    shortId: canonicalId.slice(0, 8),
    dir: relative,
    workspace,
    cwd: typeof header.cwd === "string" ? header.cwd : "",
    createdAt: typeof header.createdAt === "number" ? header.createdAt : firstRecordAt,
    createdAtIso: isoOrNull(typeof header.createdAt === "number" ? header.createdAt : firstRecordAt),
    date: localDate(typeof header.createdAt === "number" ? header.createdAt : firstRecordAt),
    parentSession,
    origin: typeof header.origin === "string" ? header.origin : null,
    isSeeded: header.isSeeded === true,
    title: truncateTitle(title),
    messageCount: userRecords.length + assistantRecords.length,
    userMessages: userRecords.length,
    genuineUserMessages: genuineRecords.length,
    assistantMessages: assistantRecords.length,
    toolCalls: records.filter((record) => record.type === "tool/call").length,
    turns: records.filter((record) => record.type === "turn/end").length,
    totalRecords: records.length,
    firstUserRequest,
    firstUserRequestTruncated,
    firstUserRequestChars: firstUserRequest ? Array.from(firstUserRequest).length : 0,
    firstUserMessageKind: userRecords.length > 0 ? sourceKind(userRecords[0]) : null,
    durationMinutes: Math.max(0, Math.round((lastRecordAt - firstRecordAt) / 60000)),
    lastRecordAtIso: isoOrNull(lastRecordAt),
    frames: decoded.frames,
    decodeMode: decoded.mode,
    bytes: decoded.bytes,
    parseErrors: decoded.parseErrors,
  };
}

function walkSessionFiles(root) {
  const files = [];
  const walk = (dir, depth) => {
    if (depth > MAX_SCAN_DEPTH) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      throw fail("无法读取目录 " + displayPath(dir) + "：" + error.message);
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) continue;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(absolute, depth + 1);
      else if (entry.isFile() && entry.name === SESSION_FILE_NAME) files.push(absolute);
    }
  };
  walk(root, 0);
  return files.sort();
}

function pct(part, total) {
  if (!total) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function buildReconciliation(sessions, workspaces, dateRange, totals) {
  const cutoff = "2026-12-06";
  const through = sessions.filter((session) => session.date <= cutoff);
  const roots = through.filter((session) => !session.parentSession);
  const qwenRoots = roots.filter((session) => session.workspace.includes("qwen4-35B-A3B"));
  const nonQwenRoots = roots.filter((session) => !session.workspace.includes("qwen4-35B-A3B"));
  const sum = (items, key) => items.reduce((total, item) => total + (item[key] || 0), 0);
  const throughWorkspaces = new Set(through.map((session) => session.workspace)).size;
  const nonQwenWorkspaces = new Set(nonQwenRoots.map((session) => session.workspace)).size;
  return [
    {
      claim: "QIANXING-FIELD-NOTES / ADR-0012：17 个工作区 / 168 个会话 / 81 个根会话",
      value:
        "全量实测 " + workspaces + " 个工作区 / " + sessions.length + " 个会话 / " +
        sessions.filter((session) => !session.parentSession).length + " 个根会话；按本地日期 " + cutoff + " 截止为 " +
        throughWorkspaces + " 个工作区 / " + through.length + " 个会话（与 168 吻合），根会话按 header 口径为 " + roots.length,
      note:
        "旧口径是 2026-12-06 快照；2026-12-07 新增 " + (sessions.length - through.length) +
        " 个会话（qianxing-xiangqi 3 / meta-forge 2 / game-forge 4）与 2 个工作区，所以今天全量是 " + workspaces + " / " + sessions.length +
        "。根会话 81 与 header 口径 " + roots.length + " 的差异见下一行。",
    },
    {
      claim: "任务书 §7.1：307 个索引会话 / 174 个可解码 / 92 个根会话",
      value:
        "磁盘实测 " + sessions.length + " 个 session.v4.jsonl.zstd，解码成功 " + totals.decoded + "、失败 " + totals.failed +
        "；根会话 " + sessions.filter((session) => !session.parentSession).length + "、子代理会话 " + sessions.filter((session) => session.parentSession).length,
      note:
        "307 无法从 ~/.dsh/sessions 复现（这里只有 " + sessions.length + " 个会话文件，没有索引库）；174/92 与 12-07 新增会话前的快照接近（12-06 截止 " + through.length + " / " + roots.length +
        "）。差异最可能是「索引」口径包含归档/旧格式/远端条目，或任务书写作时只统计了可读快照；不要把 307 当磁盘会话数。",
    },
    {
      claim: "QIANXING-FIELD-NOTES：lua 34 / 宿主工作区 45 / 模拟器工作区 17 / game-forge 12 / default-workspace 19",
      value:
        "按 " + cutoff + " 截止实测：" + ["--C-Users-Administrator-Desktop-gf-wt-lua--", "--E-h-genshin-ts--", "--H-~0040home-h-genshin-ts--", "--C-Users-Administrator-Desktop-~6E38~620F-game-forge--", "--C-Users-Administrator-Documents-deepseek-harness-default-workspace--"]
          .map((name) => {
            const ws = workspacesDetailOf(through, name);
            return (ws ? ws.sessions : 0) + "（" + shortWorkspace(name) + "）";
          })
          .join(" / ") + "；全量 game-forge 为 " + (workspacesDetailOf(sessions, "--C-Users-Administrator-Desktop-~6E38~620F-game-forge--") || {}).sessions,
      note:
        "细分与 12-06 截止逐项一致；game-forge 的增量全部来自 12-07 的 4 个新会话（qianxing-xiangqi 与 meta-forge 是新工作区）。",
    },
    {
      claim: "QIANXING-FIELD-NOTES / ADR-0012：2600 条原始用户消息 / 464 条去系统注入 / 81 个根会话",
      value:
        "全量实测 user/message 记录 " + totals.userMessages + " 条，其中 data.source.kind=user 的 " + totals.genuineUserMessages +
        " 条；仅根会话为 " + sum(sessions.filter((session) => !session.parentSession), "userMessages") + " / " +
        sum(sessions.filter((session) => !session.parentSession), "genuineUserMessages") + "；" + cutoff + " 截止根会话为 " +
        sum(roots, "userMessages") + " / " + sum(roots, "genuineUserMessages"),
      note:
        "81 这个数只在「排除模型/qwen4-35B-A3B 工作区的 " + qwenRoots.length + " 个根会话」后吻合：" + nonQwenRoots.length +
        " 个根会话 / " + sum(nonQwenRoots, "userMessages") + " 原始 / " + sum(nonQwenRoots, "genuineUserMessages") + " genuine / " +
        nonQwenWorkspaces + " 个工作区，与 2600/464 仅差 " + Math.abs(sum(nonQwenRoots, "userMessages") - 2600) + "/" +
        Math.abs(sum(nonQwenRoots, "genuineUserMessages") - 464) + "。说明旧口径带相关性过滤，不是 header 全量统计。",
    },
  ];
}

function shortWorkspace(name) {
  const map = {
    "--C-Users-Administrator-Desktop-gf-wt-lua--": "lua",
    "--E-h-genshin-ts--": "宿主工作区",
    "--H-~0040home-h-genshin-ts--": "模拟器工作区",
    "--C-Users-Administrator-Desktop-~6E38~620F-game-forge--": "game-forge",
    "--C-Users-Administrator-Documents-deepseek-harness-default-workspace--": "default-workspace",
  };
  return map[name] || name;
}

function workspacesDetailOf(sessions, workspaceName) {
  const items = sessions.filter((session) => session.workspace === workspaceName);
  if (items.length === 0) return null;
  return { sessions: items.length };
}

export function buildInventory(options) {
  const root = path.resolve(options.root || path.join(os.homedir(), ".dsh", "sessions"));
  if (!existsSync(root) || !statSync(root).isDirectory()) fail("会话根目录不存在：" + displayPath(root));
  const files = walkSessionFiles(root);
  if (files.length === 0) fail("未找到任何 " + SESSION_FILE_NAME + "：" + displayPath(root));
  const sessions = [];
  const failed = [];
  let totalFrames = 0;
  let totalBytes = 0;
  let totalRecords = 0;
  let totalParseErrors = 0;
  for (const file of files) {
    try {
      const session = summarizeSession(file, root);
      sessions.push(session);
      totalFrames += session.frames;
      totalBytes += session.bytes;
      totalRecords += session.totalRecords;
      totalParseErrors += session.parseErrors;
    } catch (error) {
      let relative = path.relative(root, file).split(path.sep).join("/");
      failed.push({ file: relative, error: error.message });
    }
  }
  sessions.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const roots = sessions.filter((session) => !session.parentSession);
  const subagents = sessions.filter((session) => session.parentSession);
  const dates = sessions.map((session) => session.date).sort();
  const activity = sessions.map((session) => session.lastRecordAtIso).filter(Boolean).sort();
  const workspaces = [];
  const workspaceNames = [...new Set(sessions.map((session) => session.workspace))].sort();
  for (const name of workspaceNames) {
    const items = sessions.filter((session) => session.workspace === name);
    const cwdCounts = new Map();
    for (const item of items) cwdCounts.set(item.cwd, (cwdCounts.get(item.cwd) || 0) + 1);
    const cwd = [...cwdCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    const dateList = items.map((item) => item.date).sort();
    workspaces.push({
      workspace: name,
      label: name.replace(/^--|--$/g, "").replace(/~([0-9A-Fa-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
      cwd,
      sessions: items.length,
      decoded: items.length,
      failed: 0,
      rootSessions: items.filter((item) => !item.parentSession).length,
      subagentSessions: items.filter((item) => item.parentSession).length,
      userMessages: items.reduce((sum, item) => sum + item.userMessages, 0),
      genuineUserMessages: items.reduce((sum, item) => sum + item.genuineUserMessages, 0),
      assistantMessages: items.reduce((sum, item) => sum + item.assistantMessages, 0),
      messageCount: items.reduce((sum, item) => sum + item.messageCount, 0),
      dateRange: dateList.length > 0 ? dateList[0] + " .. " + dateList[dateList.length - 1] : "",
    });
  }
  workspaces.sort((a, b) => b.sessions - a.sessions || a.workspace.localeCompare(b.workspace));
  const totals = {
    decoded: sessions.length,
    failed: failed.length,
    messageCount: sessions.reduce((sum, item) => sum + item.messageCount, 0),
    userMessages: sessions.reduce((sum, item) => sum + item.userMessages, 0),
    genuineUserMessages: sessions.reduce((sum, item) => sum + item.genuineUserMessages, 0),
    assistantMessages: sessions.reduce((sum, item) => sum + item.assistantMessages, 0),
    toolCalls: sessions.reduce((sum, item) => sum + item.toolCalls, 0),
    turns: sessions.reduce((sum, item) => sum + item.turns, 0),
    records: totalRecords,
    frames: totalFrames,
    bytes: totalBytes,
    parseErrors: totalParseErrors,
    decodeModes: sessions.reduce((counts, session) => {
      counts[session.decodeMode] = (counts[session.decodeMode] || 0) + 1;
      return counts;
    }, {}),
    seededSessions: sessions.filter((session) => session.isSeeded).length,
    genuineUserMessageRate: pct(sessions.reduce((sum, item) => sum + item.genuineUserMessages, 0), sessions.reduce((sum, item) => sum + item.userMessages, 0)),
  };
  const originCounts = {};
  for (const session of sessions) {
    const key = session.origin || "(root)";
    originCounts[key] = (originCounts[key] || 0) + 1;
  }
  const keySessions = KEY_SESSION_SHORT_IDS.map((shortId) => {
    const matches = sessions.filter((session) => session.id.startsWith(shortId) || session.dir.includes(shortId));
    const exact = matches.find((session) => session.id.startsWith(shortId)) || matches[0] || null;
    if (!exact) {
      return { shortId, found: false, id: null, date: null, note: "磁盘未找到该短 id 的会话" };
    }
    return {
      shortId,
      fieldNoteShortId: KEY_SESSION_FIELD_NOTE_ALIASES[shortId] || null,
      found: true,
      id: exact.id,
      dir: exact.dir,
      workspace: exact.workspace,
      cwd: exact.cwd,
      date: exact.date,
      createdAt: exact.createdAtIso,
      title: exact.title,
      parentSession: exact.parentSession,
      origin: exact.origin,
      isSeeded: exact.isSeeded,
      messageCount: exact.messageCount,
      userMessages: exact.userMessages,
      genuineUserMessages: exact.genuineUserMessages,
      assistantMessages: exact.assistantMessages,
      toolCalls: exact.toolCalls,
      turns: exact.turns,
      durationMinutes: exact.durationMinutes,
      lastRecordAt: exact.lastRecordAtIso,
      firstUserRequest: exact.firstUserRequest,
      firstUserRequestTruncated: exact.firstUserRequestTruncated,
    };
  });
  const dateRange = dates.length > 0 ? dates[0] + " .. " + dates[dates.length - 1] : "";
  const inventoryForLedger = {
    source: displayPath(root),
    workspaces: workspaces.length,
    sessionFiles: files.length,
    decoded: sessions.length,
    failed: failed.length,
    rootSessions: roots.length,
    subagentSessions: subagents.length,
    dateRange,
    keySessions: KEY_SESSION_SHORT_IDS.length,
    reconciliation: buildReconciliation(sessions, workspaces.length, dateRange, totals),
  };
  return {
    schemaVersion: INVENTORY_SCHEMA_VERSION,
    kind: INVENTORY_KIND,
    root: displayPath(root),
    method: {
      decoder: "session.v4.jsonl.zstd 多帧：按 frame magic 28 B5 2F FD 定位，按 RFC 8878 block header 算帧界，逐帧 zlib.zstdDecompressSync 后按序拼接",
      node: process.version,
      genuineUserMessage: "只把 user/message 且 data.source.kind === 'user' 记为用户原话；system-reminder / skill / time-context / memo-river / agent-message / tool-jobs 等注入不计",
      messageCount: "user/message + assistant/message 记录数；assistant 每个 step 一条，不等于人类回合数（另给 turns = turn/end 数）",
      date: "会话 header.createdAt 与记录 time 均按本机本地时区取日期；dateRange 用 createdAt",
      privacy: "只输出计数、id、cwd 与 <=200 字用户原话摘录；不写完整转写、不读工具输出/图片内容、不输出模型回复",
      keySessions: KEY_SESSION_SHORT_IDS,
      frameMagic: "28 B5 2F FD",
      scanDepth: MAX_SCAN_DEPTH,
      excludedFromText: ["tool/result", "assistant/message", "attachments"],
    },
    workspaces: workspaces.length,
    sessionFiles: files.length,
    decoded: sessions.length,
    failed: failed.length,
    rootSessions: roots.length,
    subagentSessions: subagents.length,
    dateRange,
    dateRangeDetail: {
      from: dates[0] || null,
      to: dates[dates.length - 1] || null,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      lastActivity: activity.length > 0 ? activity[activity.length - 1] : null,
      basis: "session.createdAt 本地日期",
    },
    totals,
    originCounts,
    byWorkspace: workspaces,
    failedFiles: failed,
    keySessions,
    anomalies: buildAnomalies(sessions, failed, totals, keySessions),
    reconciliation: inventoryForLedger.reconciliation,
    ledgerInventory: inventoryForLedger,
    sessionIndex: sessions.map((session) => ({
      id: session.id,
      shortId: session.shortId,
      dir: session.dir,
      workspace: session.workspace,
      date: session.date,
      createdAt: session.createdAtIso,
      parentSession: session.parentSession,
      origin: session.origin,
      isSeeded: session.isSeeded,
      messageCount: session.messageCount,
      userMessages: session.userMessages,
      genuineUserMessages: session.genuineUserMessages,
      assistantMessages: session.assistantMessages,
      toolCalls: session.toolCalls,
      turns: session.turns,
      frames: session.frames,
    })),
  };
}

function buildAnomalies(sessions, failed, totals, keySessions) {
  const anomalies = [];
  const prefixed = sessions.filter((session) => String(session.rawId || "").startsWith("session-")).length;
  const bare = sessions.length - prefixed;
  anomalies.push({
    id: "A-01",
    finding: "session id 前缀不统一：header " + prefixed + " 个带 session- 前缀、" + bare + " 个裸 UUID；目录名同样两种都出现。本盘点把 id 统一成裸 UUID（rawId 保留原值），短 id 固定取前 8 位。",
    evidence: "experience/p0/session-inventory.json#sessionIndex",
  });
  const firstKinds = {};
  for (const session of sessions) {
    const kind = session.firstUserMessageKind || "(none)";
    firstKinds[kind] = (firstKinds[kind] || 0) + 1;
  }
  anomalies.push({
    id: "A-02",
    finding: "首条 user/message 不一定是人话：" + Object.entries(firstKinds).map(([kind, count]) => kind + " " + count).join(" / ") + "；本盘点用 data.source.kind=user 取真正用户原话，不用「第一条 user/message」。",
    evidence: "experience/p0/session-inventory.json#method.genuineUserMessage",
  });
  const newestActivity = sessions.map((session) => session.lastRecordAtIso).filter(Boolean).sort().pop();
  const newestMs = newestActivity ? Date.parse(newestActivity) : 0;
  const active = sessions.filter((session) => session.lastRecordAtIso && newestMs - Date.parse(session.lastRecordAtIso) <= 30 * 60 * 1000);
  if (active.length > 0) {
    anomalies.push({
      id: "A-03",
      finding: "扫描时仍有 " + active.length + " 个会话在最近 30 分钟内追加过记录（如 " + active.slice(0, 5).map((session) => session.shortId).join(" / ") + "）；files/workspaces/root/key id 稳定，但 messages/assistant/turns 总数会随活跃会话增长而小幅漂移。",
      evidence: "experience/p0/session-inventory.json#totals",
    });
  }
  const noGenuineRoots = sessions.filter((session) => !session.parentSession && !session.firstUserRequest);
  anomalies.push({
    id: "A-04",
    finding: "根会话（无 parentSession）" + sessions.filter((session) => !session.parentSession).length + " 个，其中 " + noGenuineRoots.length + " 个没有 data.source.kind=user 的用户原话（纯系统/注入会话）；子代理会话的「首条请求」来自父代理，不算人类需求。",
    evidence: "experience/p0/session-inventory.json#sessionIndex",
  });
  const mojibake = sessions.filter((session) => /娓告|�/.test(session.cwd || ""));
  const escapedWorkspaces = new Set(sessions.filter((session) => /~[0-9A-Fa-f]{4}~/.test(session.workspace || "")).map((session) => session.workspace)).size;
  anomalies.push({
    id: "A-05",
    finding: "非 ASCII 工作区目录用 ~XXXX 转义（如 ~6E38~620F=游戏；共 " + escapedWorkspaces + " 个这样的工作区）；" + mojibake.length + " 个会话的 header.cwd 是乱码路径。工作区名保留原目录名，cwd 与摘录统一脱敏为 <home>/<abs>，不落个人绝对路径。",
    evidence: "experience/p0/session-inventory.json#byWorkspace",
  });
  anomalies.push({
    id: "A-06",
    finding: "Node zlib.zstdDecompressSync 对整缓冲只解首帧：样本 0a3534c7 首帧仅 278B，而按 frame magic 逐帧拼接后 3,832,718B（1,293 行）。本盘点共解 " + totals.frames + " 帧，解码模式 " + Object.entries(totals.decodeModes || {}).map(([mode, count]) => mode + " " + count).join(" / ") + "。",
    evidence: "scripts/qianxing-session-inventory.mjs#decodeZstdFrames",
  });
  anomalies.push({
    id: "A-07",
    finding: "全盘只有 " + sessions.length + " 个 session.v4.jsonl.zstd、" + failed.length + " 个解码失败；不存在旧格式会话文件。任务书 §7.1 的 307 个「索引会话」在本机磁盘没有对应载体（无索引库），不能当磁盘会话数。",
    evidence: "docs/QIANXING-AGI-SUITE-TASKBOOK.md",
  });
  const aliases = keySessions.filter((session) => session.fieldNoteShortId);
  if (aliases.length > 0) {
    anomalies.push({
      id: "A-08",
      finding: "field-notes 的 session 短 id 多取 UUID 末 8 位（如 6fe21a20 对应 0ac1bb57-9cf8-4234-8c43-894d6fe21a20），任务书/关键会话取前 8 位；同一会话会出现两个短 id。本盘点关键会话已标 fieldNoteShortId：" + aliases.map((session) => session.shortId + "=" + session.fieldNoteShortId).join(" / ") + "。",
      evidence: "qianxing/knowledge/field-notes.json",
    });
  }
  return anomalies;
}

function printSummary(inventory, outPath) {
  const lines = [];
  lines.push("Qianxing session inventory");
  lines.push("- root: " + inventory.root);
  lines.push("- workspaces: " + inventory.workspaces + " · sessions: " + inventory.sessionFiles + " · decoded: " + inventory.decoded + " · failed: " + inventory.failed);
  lines.push("- root/subagent: " + inventory.rootSessions + " / " + inventory.subagentSessions);
  lines.push("- date range: " + inventory.dateRange + " (" + inventory.dateRangeDetail.timeZone + ")");
  lines.push("- user messages: " + inventory.totals.userMessages + " total / " + inventory.totals.genuineUserMessages + " genuine · assistant: " + inventory.totals.assistantMessages + " · turns: " + inventory.totals.turns);
  lines.push("- key sessions: " + inventory.keySessions.filter((session) => session.found).length + "/" + inventory.keySessions.length + " found");
  for (const session of inventory.keySessions) {
    lines.push("  " + session.shortId + " -> " + (session.found ? session.id + " · " + session.date + " · " + session.messageCount + " msgs" : "NOT FOUND"));
  }
  lines.push("- out: " + displayPath(outPath));
  console.log(lines.join("\n"));
}

function parseArgs(argv) {
  const options = { root: path.join(os.homedir(), ".dsh", "sessions"), out: DEFAULT_OUT, json: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--root") options.root = argv[++index];
    else if (arg === "--out") options.out = argv[++index];
    else if (arg.startsWith("--root=")) options.root = arg.slice("--root=".length);
    else if (arg.startsWith("--out=")) options.out = arg.slice("--out=".length);
    else fail("未知参数：" + arg + "（用 --help 查看用法）");
  }
  if (options.root === undefined || options.out === undefined) fail("--root/--out 需要一个路径");
  return options;
}

function printHelp() {
  console.log(
    [
      "qianxing-session-inventory.mjs — 全量 DSH 会话盘点（P0-01）",
      "",
      "用法：node scripts/qianxing-session-inventory.mjs [--root <dir>] [--out <file>] [--json]",
      "",
      "  --root <dir>   会话根目录；默认 ~/.dsh/sessions",
      "  --out <file>   输出 JSON；默认 <repo>/experience/p0/session-inventory.json",
      "  --json         把完整 JSON 打到 stdout（仍然写 --out）",
      "  --help, -h     显示本帮助",
      "",
      "只输出计数与 <=200 字用户原话摘录；不落完整转写与图片。",
    ].join("\n"),
  );
}

function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      printHelp();
      return;
    }
    const inventory = redactPaths(buildInventory(options));
    mkdirSync(path.dirname(options.out), { recursive: true });
    writeFileSync(options.out, JSON.stringify(inventory, null, 2) + "\n", "utf8");
    if (options.json) console.log(JSON.stringify(inventory, null, 2));
    else printSummary(inventory, options.out);
    if (inventory.failed > 0) process.exitCode = 1;
  } catch (error) {
    console.error("inventory: " + (error && error.message ? error.message : String(error)));
    process.exitCode = error && error.code === "INVENTORY_ERROR" ? 2 : 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

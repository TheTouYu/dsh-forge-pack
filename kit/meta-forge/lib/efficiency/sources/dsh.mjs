import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import * as zlib from 'node:zlib';

import { runtimeError } from '../../core/errors.mjs';
import { isDir, listDirDirs, listDirFiles, localIso } from '../../core/util.mjs';
import { DEFAULT_SLOW_MS } from '../rules.mjs';

// DSH 会话数据源：~/.dsh/sessions/<projectKey>/<sessionDir>/session.v4.jsonl.zstd。
// 文件是 append-only 多帧 zstd：每个 flush 追加一个独立帧，所以必须先按帧边界解码（不能用整缓冲区一次性解压）。
// 契约：contracts/FORMATS.md §19.1；口径：ADR-0010。

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

export function zstdAvailable() {
  return typeof zlib.zstdDecompressSync === 'function' && typeof zlib.zstdCompressSync === 'function';
}

// 规范化项目绝对路径：分隔符统一为 /、去尾部斜杠（Windows 盘符保留原大小写）。
export function normalizeProjectPath(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let posix = value.trim().replace(/\\/g, '/');
  posix = posix.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  if (/^[A-Za-z]:$/.test(posix)) posix += '/';
  return posix || null;
}

// Windows 大小写不敏感：比较用的小写形式。
export function canonicalProjectPath(value) {
  const posix = normalizeProjectPath(value);
  return posix ? posix.toLowerCase() : null;
}

// candidate 是否等于 root 或位于 root 之下（默认项目过滤，CLI 第 3.10 节）。
export function projectContains(rootPath, candidatePath) {
  const root = canonicalProjectPath(rootPath);
  const candidate = canonicalProjectPath(candidatePath);
  if (!root || !candidate) return false;
  if (candidate === root) return true;
  return candidate.startsWith(root.endsWith('/') ? root : root + '/');
}

export function isAvailable(sessionsDir) {
  if (!zstdAvailable()) {
    return {
      ok: false,
      reason: '当前 Node（' + process.version + '）没有内置 zstd（node:zlib 缺少 zstdDecompressSync），无法解码 DSH session.v4.jsonl.zstd。'
        + '请升级到 Node >= 24，或改用 --source jsonl --in <file>（EFF_NO_ZSTD）'
    };
  }
  if (!sessionsDir || !isDir(sessionsDir)) {
    return { ok: false, reason: 'DSH 会话目录不存在：' + String(sessionsDir || '(空)') + '（可用 --sessions <dir> 指定，或 --source jsonl --in <file>）' };
  }
  return { ok: true, reason: '' };
}

// 列出所有 session.v4.jsonl.zstd（扩展名 *.zstd，兼容未来的 v5 命名）。
export function listSessions(sessionsDir) {
  const out = [];
  if (!isDir(sessionsDir)) return out;
  for (const projectDir of listDirDirs(sessionsDir)) {
    for (const sessionDir of listDirDirs(projectDir)) {
      for (const file of listDirFiles(sessionDir, (name) => name.endsWith('.zstd'))) {
        try {
          const stat = statSync(file);
          out.push({ file, projectKey: basename(projectDir), size: stat.size, mtimeMs: Math.round(stat.mtimeMs) });
        } catch (err) {
          // 单个文件 stat 失败不阻塞整体列举
        }
      }
    }
  }
  out.sort((a, b) => a.file.localeCompare(b.file));
  return out;
}

function findMagicOffsets(buffer) {
  const offsets = [];
  for (let i = 0; i + 4 <= buffer.length; i += 1) {
    if (buffer[i] === 0x28 && buffer[i + 1] === 0xb5 && buffer[i + 2] === 0x2f && buffer[i + 3] === 0xfd) offsets.push(i);
  }
  return offsets;
}

// 从帧头 + 块头精确计算一帧的结束偏移（不依赖解压是否抛错：Node zstd 对截断/拼接是静默部分输出的）。
function parseFrameSize(buffer, start) {
  if (start + 4 > buffer.length) return null;
  if (buffer[start] !== 0x28 || buffer[start + 1] !== 0xb5 || buffer[start + 2] !== 0x2f || buffer[start + 3] !== 0xfd) return null;
  let pos = start + 4;
  if (pos >= buffer.length) return null;
  const descriptor = buffer[pos];
  pos += 1;
  const fcsFlag = descriptor >> 6;
  const singleSegment = (descriptor >> 5) & 1;
  const contentChecksum = (descriptor >> 2) & 1;
  const dictFlag = descriptor & 3;
  let fcsSize;
  if (fcsFlag === 0) fcsSize = singleSegment ? 1 : 0;
  else if (fcsFlag === 1) fcsSize = 2;
  else if (fcsFlag === 2) fcsSize = 4;
  else fcsSize = 8;
  if (!singleSegment) pos += 1; // Window_Descriptor
  pos += [0, 1, 2, 4][dictFlag]; // Dictionary_ID
  let contentSize = null;
  if (fcsSize > 0) {
    if (pos + fcsSize > buffer.length) return null;
    if (fcsSize === 1) contentSize = buffer[pos];
    else if (fcsSize === 2) contentSize = buffer.readUInt16LE(pos) + 256;
    else if (fcsSize === 4) contentSize = buffer.readUInt32LE(pos);
    else contentSize = Number(buffer.readBigUInt64LE(pos));
    pos += fcsSize;
  }
  for (;;) {
    if (pos + 3 > buffer.length) return null;
    const header = buffer[pos] | (buffer[pos + 1] << 8) | (buffer[pos + 2] << 16);
    pos += 3;
    const lastBlock = header & 1;
    const blockType = (header >> 1) & 3;
    const blockSize = header >>> 3;
    if (blockType === 0 || blockType === 2) pos += blockSize; // Raw_Block / Compressed_Block
    else if (blockType === 1) pos += 1; // RLE_Block
    else return null; // 保留类型 = 非法帧
    if (pos > buffer.length) return null;
    if (lastBlock) break;
  }
  if (contentChecksum) pos += 4;
  if (pos > buffer.length) return null;
  return { end: pos, contentSize };
}

// 多帧 zstd 解码：magic 扫描定位候选起点 → 帧结构精确切边界 → 逐帧 zstdDecompressSync。
// 伪 magic / 解压失败 → 跳到下一个 magic；尾部截断帧只 warning，不影响已解出的帧。
export function decodeZstdFrames(buffer) {
  const warnings = [];
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer || []);
  if (buffer.length === 0) return { text: '', frames: 0, warnings: ['会话文件为空'] };
  const offsets = findMagicOffsets(buffer);
  if (offsets.length === 0) {
    return { text: buffer.toString('utf8'), frames: 0, warnings: ['未找到 zstd 帧 magic，按纯文本 JSONL 解析'] };
  }
  if (offsets[0] !== 0) warnings.push('文件头存在 ' + offsets[0] + ' 字节非 zstd 帧数据，已跳过');
  let text = '';
  let frames = 0;
  let index = 0;
  let start = offsets[0];
  while (start != null && start < buffer.length) {
    const parsed = parseFrameSize(buffer, start);
    if (!parsed) {
      // 伪 magic 或截断尾帧：跳到下一个 magic 继续；没有下一个就是文件尾截断。
      let next = null;
      while (index < offsets.length && offsets[index] <= start) index += 1;
      if (index < offsets.length) next = offsets[index];
      if (next == null) {
        warnings.push('文件尾部存在截断/无法解析的 zstd 帧（偏移 ' + start + '），已忽略');
        break;
      }
      warnings.push('跳过无法解析的 zstd 数据段（偏移 ' + start + '），继续扫描后续帧');
      start = next;
      continue;
    }
    try {
      const chunk = zlib.zstdDecompressSync(buffer.subarray(start, parsed.end));
      if (parsed.contentSize != null && chunk.length !== parsed.contentSize) {
        warnings.push('zstd 帧解压长度与帧头声明不一致（偏移 ' + start + '：' + chunk.length + ' != ' + parsed.contentSize + '），按部分内容保留');
      }
      text += chunk.toString('utf8');
      frames += 1;
    } catch (err) {
      warnings.push('zstd 帧解压失败（偏移 ' + start + '）：' + (err && err.message ? err.message : String(err)));
    }
    const end = parsed.end;
    if (end >= buffer.length) break;
    const nextMagic = buffer[end] === 0x28 && buffer[end + 1] === 0xb5 && buffer[end + 2] === 0x2f && buffer[end + 3] === 0xfd;
    if (nextMagic) {
      start = end;
      continue;
    }
    // 帧边界后不是 magic：向后搜索下一个 magic 重同步。
    const resync = offsets.find((offset) => offset > end);
    if (resync == null) {
      warnings.push('帧边界后存在 ' + (buffer.length - end) + ' 字节非帧数据（偏移 ' + end + '），已忽略');
      break;
    }
    warnings.push('帧边界后存在非帧数据（偏移 ' + end + '），已跳到下一个 magic 重同步');
    start = resync;
  }
  return { text, frames, warnings };
}

// 只解前几帧拿 session 元事件（sessionId/cwd）：默认项目过滤时用它先判断会话归属，避免全量解码。
// 返回 {meta, warnings, frames, buffer}；buffer 供需要完整解码的调用方复用，避免二次读盘。
export function readSessionHead(file, maxFrames = 8) {
  let buffer;
  try {
    buffer = readFileSync(file);
  } catch (err) {
    throw runtimeError('读取 DSH 会话文件失败：' + file + '（修复：确认 --sessions 指向 ~/.dsh/sessions，或该会话文件可读）');
  }
  const warnings = [];
  if (buffer.length === 0) return { meta: null, warnings: ['会话文件为空'], frames: 0, buffer };
  const offsets = findMagicOffsets(buffer);
  if (offsets.length === 0) return { meta: null, warnings: ['未找到 zstd 帧 magic，无法读取会话元事件'], frames: 0, buffer };
  let start = offsets[0];
  let index = 0;
  let frames = 0;
  while (start != null && start < buffer.length && frames < maxFrames) {
    const parsed = parseFrameSize(buffer, start);
    if (!parsed) break;
    let text = '';
    try {
      text = zlib.zstdDecompressSync(buffer.subarray(start, parsed.end)).toString('utf8');
    } catch (err) {
      warnings.push('会话头帧解压失败（偏移 ' + start + '）：' + (err && err.message ? err.message : String(err)));
      break;
    }
    frames += 1;
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let event;
      try {
        event = JSON.parse(trimmed);
      } catch (err) {
        continue;
      }
      if (event && event.type === 'session' && typeof event.id === 'string' && event.id) {
        return { meta: event, warnings, frames, buffer };
      }
    }
    const end = parsed.end;
    if (end >= buffer.length) break;
    const nextIsMagic = buffer[end] === 0x28 && buffer[end + 1] === 0xb5 && buffer[end + 2] === 0x2f && buffer[end + 3] === 0xfd;
    if (nextIsMagic) {
      start = end;
      continue;
    }
    while (index < offsets.length && offsets[index] <= end) index += 1;
    start = index < offsets.length ? offsets[index] : null;
  }
  warnings.push('前 ' + frames + ' 帧内未找到 session 元事件（已读帧数上限 ' + maxFrames + '）');
  return { meta: null, warnings, frames, buffer };
}

// 读取一个会话文件 → {meta, events, warnings}。meta 是 type=session 的元事件（含 id/cwd/parentSession/origin）。
// providedBuffer 可选：调用方已读入文件内容时避免二次 I/O。
export function readSession(file, providedBuffer) {
  let buffer;
  try {
    buffer = providedBuffer || readFileSync(file);
  } catch (err) {
    throw runtimeError('读取 DSH 会话文件失败：' + file + '（修复：确认 --sessions 指向 ~/.dsh/sessions，或该会话文件可读）');
  }
  const decoded = decodeZstdFrames(buffer);
  const warnings = decoded.warnings.slice();
  const events = [];
  let badLines = 0;
  for (const line of decoded.text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const event = JSON.parse(trimmed);
      if (event && typeof event === 'object') events.push(event);
      else badLines += 1;
    } catch (err) {
      badLines += 1;
    }
  }
  if (badLines > 0) warnings.push('会话 ' + basename(file) + ' 有 ' + badLines + ' 行非法 JSON，已跳过');
  let meta = null;
  for (const event of events) {
    if (event.type === 'session' && typeof event.id === 'string' && event.id) {
      meta = event;
      break;
    }
  }
  if (!meta) warnings.push('会话 ' + basename(file) + ' 缺少 session 元事件，无法确定 sessionId/cwd');
  return { meta, events, warnings, frames: decoded.frames };
}

function toNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function parseArguments(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    return {};
  }
}

function extractCommand(argumentsObject) {
  if (!argumentsObject || typeof argumentsObject !== 'object') return null;
  for (const key of ['command', 'cmd', 'commandLine', 'script', 'shell']) {
    if (typeof argumentsObject[key] === 'string' && argumentsObject[key].trim()) {
      return argumentsObject[key].slice(0, 4000);
    }
  }
  return null;
}

function contentBytes(content) {
  if (content == null) return 0;
  if (typeof content === 'string') return Buffer.byteLength(content, 'utf8');
  if (Array.isArray(content)) {
    let total = 0;
    for (const part of content) {
      if (typeof part === 'string') total += Buffer.byteLength(part, 'utf8');
      else if (part && typeof part.text === 'string') total += Buffer.byteLength(part.text, 'utf8');
      else if (part != null) total += Buffer.byteLength(JSON.stringify(part), 'utf8');
    }
    return total;
  }
  return Buffer.byteLength(JSON.stringify(content), 'utf8');
}

function modeOf(blockedMs, runtimeMs, slowMs) {
  if (runtimeMs != null && runtimeMs >= slowMs) {
    if (blockedMs < 2000) return 'background';
    if (blockedMs >= slowMs) return 'foreground';
  }
  return 'unknown';
}

function errorOf(isError, settled) {
  if (isError === true) return true;
  const status = settled && settled.data && settled.data.status;
  if (typeof status === 'string' && status !== 'completed') return true;
  return false;
}

function exitOf(settled) {
  const detail = settled && settled.data && settled.data.detail;
  if (typeof detail !== 'string') return null;
  const match = /exit code:\s*(-?\d+)/i.exec(detail);
  if (!match) return null;
  const code = Number(match[1]);
  return Number.isFinite(code) ? code : null;
}

// 事件流 → 规范化 calls 记录（FORMATS §19.1）。优先 PTC 分派配对（tool/ptc-dispatch-start ⇄ tool/ptc-dispatch）；
// 没有 PTC 事件的旧会话退回 tool/call ⇄ tool/result。
export function normalizeSessionCalls(meta, events, options = {}) {
  const sessionId = (meta && typeof meta.id === 'string' && meta.id) || options.sessionId || null;
  if (!sessionId) return [];
  const project = normalizeProjectPath(meta && meta.cwd);
  const agent = (meta && (meta.agentPreset || meta.agentName)) || null;
  const slowMs = Number.isFinite(options.slowMs) && options.slowMs > 0 ? options.slowMs : DEFAULT_SLOW_MS;
  const recordedAt = options.now ? localIso(new Date(options.now)) : localIso(new Date());

  const starts = new Map();
  const dispatches = new Map();
  const callEvents = new Map();
  const resultEvents = new Map();
  const registered = new Map();
  const settled = new Map();

  for (const event of events || []) {
    if (!event || typeof event.type !== 'string') continue;
    const data = event.data && typeof event.data === 'object' ? event.data : null;
    if (!data) continue;
    if (event.type === 'tool/ptc-dispatch-start' && typeof data.subCallId === 'string') {
      if (!starts.has(data.subCallId)) starts.set(data.subCallId, event);
    } else if (event.type === 'tool/ptc-dispatch' && typeof data.subCallId === 'string') {
      dispatches.set(data.subCallId, event);
    } else if (event.type === 'tool/call' && typeof data.callId === 'string') {
      callEvents.set(data.callId, event);
    } else if (event.type === 'tool/result') {
      const callId = data.toolCallId || (data.source && data.source.callId);
      if (typeof callId === 'string') resultEvents.set(callId, event);
    } else if (event.type === 'job/registered') {
      const callId = data.toolCall && data.toolCall.callId;
      if (typeof callId === 'string') registered.set(callId, event);
    } else if (event.type === 'job/settled') {
      const callId = data.toolCall && data.toolCall.callId;
      if (typeof callId === 'string') settled.set(callId, event);
    }
  }

  const records = new Map();
  const addRecord = (callKey, startEvent, finishEvent, argumentsObject) => {
    const startedAt = toNumber(startEvent && startEvent.time);
    const finishedAt = toNumber(finishEvent && finishEvent.time);
    if (startedAt == null || finishedAt == null) return;
    const blockedMs = Math.max(0, Math.round(finishedAt - startedAt));
    const finishData = (finishEvent && finishEvent.data) || {};
    const jobRegistered = registered.get(callKey);
    const jobSettled = settled.get(callKey);
    let runtimeMs = null;
    if (jobRegistered && jobSettled) {
      const jobStart = toNumber(jobRegistered.data && jobRegistered.data.startedAt);
      const jobEnd = toNumber(jobSettled.data && jobSettled.data.finishedAt);
      if (jobStart != null && jobEnd != null) runtimeMs = Math.max(0, Math.round(jobEnd - jobStart));
    }
    const tool = String(finishData.name || (startEvent && startEvent.data && startEvent.data.name) || '');
    if (!tool) return;
    const jobKind = (jobRegistered && jobRegistered.data && typeof jobRegistered.data.kind === 'string') ? jobRegistered.data.kind : null;
    const isShell = jobKind === 'bash' || jobKind === 'pwsh' || tool === 'ops_bash' || tool === 'bash' || tool === 'pwsh';
    const command = isShell ? extractCommand(argumentsObject) : null;
    const id = createHash('sha1').update(sessionId + ':' + callKey, 'utf8').digest('hex');
    if (records.has(id)) return;
    const record = {
      schemaVersion: 1,
      id,
      source: 'dsh-session',
      session: sessionId,
      project,
      agent,
      tool,
      command,
      startedAt: Math.round(startedAt),
      blockedMs
    };
    if (runtimeMs != null) record.runtimeMs = runtimeMs;
    record.mode = modeOf(blockedMs, runtimeMs, slowMs);
    const exit = exitOf(jobSettled);
    if (exit != null) record.exit = exit;
    record.error = errorOf(finishData.isError, jobSettled);
    record.outputBytes = contentBytes(finishData.content);
    if (jobKind) record.jobKind = jobKind;
    record.recordedAt = recordedAt;
    records.set(id, record);
  };

  if (dispatches.size > 0) {
    for (const [subCallId, dispatchEvent] of dispatches) {
      const startEvent = starts.get(subCallId);
      if (!startEvent) continue; // 截断/中断分派：没有开始事件，跳过
      const argsRaw = (dispatchEvent.data && dispatchEvent.data.arguments) || (startEvent.data && startEvent.data.arguments);
      addRecord(subCallId, startEvent, dispatchEvent, parseArguments(argsRaw));
    }
  } else {
    for (const [callId, callEvent] of callEvents) {
      const resultEvent = resultEvents.get(callId);
      if (!resultEvent) continue;
      const argsRaw = callEvent.data && callEvent.data.arguments;
      addRecord(callId, callEvent, resultEvent, parseArguments(argsRaw));
    }
  }
  return [...records.values()];
}

import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

import { runtimeError, usageError } from '../core/errors.mjs';
import { isDir, isObject, isString, localIso, readJson, readText, toPosix, writeJson } from '../core/util.mjs';
import { DEFAULT_SLOW_MS } from './rules.mjs';
import {
  canonicalProjectPath,
  isAvailable,
  listSessions,
  normalizeProjectPath,
  normalizeSessionCalls,
  projectContains,
  readSession,
  readSessionHead,
  zstdAvailable
} from './sources/dsh.mjs';
import { readRecords } from './sources/jsonl.mjs';

// 遥测采集（TCE）：DSH 会话 / 通用 JSONL → project/efficiency/calls.v1.jsonl + state.v1.json。
// 契约：contracts/FORMATS.md §19.1/§19.6；命令：contracts/CLI.md §3.10。

export function defaultSessionsDir() {
  return join(homedir(), '.dsh', 'sessions');
}

function toDateMs(value, fallback) {
  if (value == null) return fallback;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function positiveNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function slowMsOf(ctx) {
  const configured = ctx && ctx.config && ctx.config.efficiency && ctx.config.efficiency.slowMs;
  return positiveNumber(configured) || DEFAULT_SLOW_MS;
}

function resolveInputFile(ctx, inputFile) {
  if (isAbsolute(inputFile)) return inputFile;
  const base = (ctx && (ctx.cwd || ctx.root)) || process.cwd();
  return resolve(base, inputFile);
}

function ensureParent(file) {
  mkdirSync(dirname(file), { recursive: true });
}

function atomicWriteText(file, text) {
  ensureParent(file);
  const temp = file + '.tmp-' + process.pid + '-' + Date.now().toString(36);
  try {
    writeFileSync(temp, text, 'utf8');
    renameSync(temp, file);
  } catch (err) {
    try {
      unlinkSync(temp);
    } catch (cleanupErr) {
      // 临时文件清理失败不影响主错误
    }
    throw runtimeError('写入 ' + file + ' 失败：' + (err && err.message ? err.message : String(err)));
  }
}

// 读取增量状态（损坏/缺失返回 null；调用方按“全量重建”处理，不阻塞命令）。
export function readIngestState(ctx) {
  const state = readJson(ctx.paths.efficiencyStateFile, null);
  return isObject(state) ? state : null;
}

function readCallsRecords(ctx, warnings) {
  const text = readText(ctx.paths.efficiencyCallsFile, null);
  if (text == null) return [];
  const records = [];
  let lineNo = 0;
  for (const line of text.split(/\r?\n/)) {
    lineNo += 1;
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      warnings.push('calls.v1.jsonl 第 ' + lineNo + ' 行非法 JSON，已跳过');
      continue;
    }
    if (!isObject(parsed) || !isString(parsed.id)) {
      warnings.push('calls.v1.jsonl 第 ' + lineNo + ' 行缺少 id，已跳过');
      continue;
    }
    if (typeof parsed.startedAt !== 'number' || typeof parsed.blockedMs !== 'number') {
      warnings.push('calls.v1.jsonl 第 ' + lineNo + ' 行缺少 startedAt/blockedMs，已跳过');
      continue;
    }
    records.push(parsed);
  }
  return records;
}

function writeCallsRecords(ctx, records) {
  const sorted = [...records].sort((a, b) => Number(a.startedAt || 0) - Number(b.startedAt || 0) || String(a.id).localeCompare(String(b.id)));
  const text = sorted.length ? sorted.map((record) => JSON.stringify(record)).join('\n') + '\n' : '';
  atomicWriteText(ctx.paths.efficiencyCallsFile, text);
  return sorted;
}

// 读取窗口内记录（只保留 project == ctx.root 的记录）。opts: {windowDays, now}
export function loadCalls(ctx, opts = {}) {
  const warnings = [];
  const all = readCallsRecords(ctx, warnings);
  const rootKey = canonicalProjectPath(ctx && ctx.root);
  let records = all;
  if (rootKey) records = all.filter((record) => canonicalProjectPath(record.project) === rootKey);
  const windowDays = positiveNumber(opts.windowDays);
  if (windowDays != null) {
    const nowMs = toDateMs(opts.now, Date.now());
    const from = nowMs - windowDays * 24 * 60 * 60 * 1000;
    records = records.filter((record) => Number(record.startedAt) >= from);
  }
  records = [...records].sort((a, b) => Number(a.startedAt || 0) - Number(b.startedAt || 0) || String(a.id).localeCompare(String(b.id)));
  return { records, warnings };
}

function normalizeTimestamp(value) {
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  // 兼容秒级时间戳导出
  return Math.round(num < 1e12 ? num * 1000 : num);
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null) return value;
  }
  return null;
}

export function modeOfRecord(blockedMs, runtimeMs, slowMs = DEFAULT_SLOW_MS) {
  const blocked = Number(blockedMs);
  const runtime = runtimeMs == null ? null : Number(runtimeMs);
  if (Number.isFinite(runtime) && runtime >= slowMs) {
    if (blocked < 2000) return 'background';
    if (blocked >= slowMs) return 'foreground';
  }
  return 'unknown';
}

// 原始记录（含别名 {tool,cmd,ts,durationMs,exit} / FORMATS §19.1 完整记录）→ 规范化 calls 记录；不合法返回 null。
// 第三参 options.session 仅用于 ingest 时给无 session 字段的记录兜底标识。
export function normalizeRecord(raw, source = 'jsonl', options = {}) {
  if (!isObject(raw)) return null;
  const tool = firstString(raw.tool, raw.toolName, raw.tool_name, raw.name);
  const startedAt = normalizeTimestamp(firstDefined(raw.startedAt, raw.ts, raw.time, raw.timestamp, raw.started_at));
  const blockedRaw = firstDefined(raw.blockedMs, raw.blocked_ms, raw.durationMs, raw.duration, raw.ms, raw.elapsedMs);
  if (!tool || startedAt == null || blockedRaw == null || blockedRaw === '') return null;
  const blockedMs = Number(blockedRaw);
  if (!Number.isFinite(blockedMs) || blockedMs < 0) return null;

  const commandRaw = firstString(raw.command, raw.cmd, raw.commandLine, raw.shell, raw.script);
  const command = commandRaw ? commandRaw.slice(0, 4000) : null;
  const jobKind = firstString(raw.jobKind, raw.job_kind);
  const runtimeRaw = firstDefined(raw.runtimeMs, raw.runtime_ms, raw.processMs);
  const runtimeNumber = Number(runtimeRaw);
  const runtimeMs = runtimeRaw != null && Number.isFinite(runtimeNumber) && runtimeNumber >= 0 ? Math.round(runtimeNumber) : null;
  const session = firstString(raw.session, raw.sessionId, raw.session_id) || options.session || 'jsonl';
  const rawProject = firstString(raw.project, raw.cwd, raw.projectPath);
  const project = rawProject && (rawProject.includes(':') || rawProject.startsWith('/') || rawProject.startsWith('\\'))
    ? normalizeProjectPath(rawProject)
    : null;
  const agent = firstString(raw.agent);
  const modeRaw = String(raw.mode || '').toLowerCase();
  const mode = ['foreground', 'background', 'unknown'].includes(modeRaw)
    ? modeRaw
    : modeOfRecord(blockedMs, runtimeMs, options.slowMs || DEFAULT_SLOW_MS);
  const exitRaw = firstDefined(raw.exit, raw.exitCode, raw.exit_code);
  const exitNumber = Number(exitRaw);
  const exit = exitRaw != null && Number.isFinite(exitNumber) ? exitNumber : null;
  const error = raw.error === true || raw.isError === true;
  const outputBytesRaw = firstDefined(raw.outputBytes, raw.output_bytes, raw.bytes);
  const outputBytesNumber = Number(outputBytesRaw);
  const outputBytes = outputBytesRaw != null && Number.isFinite(outputBytesNumber) && outputBytesNumber >= 0 ? Math.round(outputBytesNumber) : 0;
  const recordedAt = isString(raw.recordedAt) && raw.recordedAt.trim() ? raw.recordedAt : localIso(options.now ? new Date(options.now) : new Date());
  let id = firstString(raw.id);
  if (!id) {
    const stable = [session, tool, command || '', startedAt, Math.round(blockedMs), firstString(raw.subCallId, raw.callId) || ''].join('|');
    id = createHash('sha1').update(stable, 'utf8').digest('hex');
  }
  const record = {
    schemaVersion: 1,
    id,
    source: source === 'dsh-session' ? 'dsh-session' : 'jsonl',
    session,
    project,
    agent,
    tool,
    command,
    startedAt,
    blockedMs: Math.round(blockedMs)
  };
  if (runtimeMs != null) record.runtimeMs = runtimeMs;
  record.mode = mode;
  if (exit != null) record.exit = exit;
  record.error = error;
  record.outputBytes = outputBytes;
  if (jobKind) record.jobKind = jobKind;
  record.recordedAt = recordedAt;
  return record;
}

function mergeRecords(kept, fresh) {
  const byId = new Map();
  for (const record of kept) byId.set(record.id, record);
  let added = 0;
  for (const record of fresh) {
    if (!byId.has(record.id)) added += 1;
    byId.set(record.id, record);
  }
  return { records: [...byId.values()], added };
}

function finishIngest(ctx, source, records, stateExtra, options) {
  const sorted = writeCallsRecords(ctx, records);
  const elapsedMs = Date.now() - options.t0;
  const state = {
    schemaVersion: 1,
    updatedAt: localIso(new Date(options.nowMs)),
    source,
    includeAllProjects: options.allProjects === true,
    files: stateExtra.files || {},
    lastRun: {
      sessionsScanned: stateExtra.sessionsScanned || 0,
      sessionsChanged: stateExtra.sessionsChanged || 0,
      recordsTotal: sorted.length,
      elapsedMs,
      ...(isObject(stateExtra.diagnostics) ? { headReads: stateExtra.diagnostics.headReads || 0, fullDecodes: stateExtra.diagnostics.fullDecodes || 0 } : {})
    }
  };
  writeJson(ctx.paths.efficiencyStateFile, state);
  return {
    schemaVersion: 1,
    source,
    sessionsScanned: stateExtra.sessionsScanned || 0,
    sessionsChanged: stateExtra.sessionsChanged || 0,
    recordsTotal: sorted.length,
    recordsAdded: stateExtra.recordsAdded || 0,
    recordsRemoved: stateExtra.recordsRemoved || 0,
    elapsedMs,
    warnings: options.warnings
  };
}

function ingestDsh(ctx, options) {
  const { sessionsDir, allProjects, keepDays, nowMs, warnings, t0 } = options;
  const previousState = readIngestState(ctx);
  const previousFiles = previousState && isObject(previousState.files) ? previousState.files : {};
  const oldRecords = readCallsRecords(ctx, warnings);
  const sessions = listSessions(sessionsDir);
  const nextFiles = {};
  const replacedSessions = new Set();
  const freshRecords = [];
  const slowMs = slowMsOf(ctx);
  const modeChanged = Boolean(previousState) && previousState.includeAllProjects === true !== allProjects;
  let sessionsScanned = 0;
  let sessionsChanged = 0;
  let headReads = 0;
  let fullDecodes = 0;
  if (modeChanged) {
    // 项目过滤口径翻转（--all-projects 开关）：旧记录全部作废旧会话口径，按新口径重建。
    for (const previous of Object.values(previousFiles)) {
      if (previous && isString(previous.sessionId)) replacedSessions.add(previous.sessionId);
    }
  }
  for (const session of sessions) {
    sessionsScanned += 1;
    const key = toPosix(join(session.projectKey, basename(dirname(session.file)), basename(session.file)));
    const previous = previousFiles[key];
    const known = isObject(previous) && isString(previous.sessionId);
    const unchanged = !modeChanged && known && previous.size === session.size && previous.mtimeMs === session.mtimeMs;
    if (unchanged) {
      // 命中增量缓存：只更新 state（不读文件、不读首帧）。
      nextFiles[key] = previous;
      continue;
    }
    sessionsChanged += 1;
    if (known) replacedSessions.add(previous.sessionId);
    try {
      let include;
      if (allProjects) include = true;
      else if (known && isString(previous.project)) include = projectContains(ctx.root, previous.project);
      else {
        // 新会话（state 无 cwd 缓存）：只解头帧拿 sessionId/cwd 判断归属；不匹配就丢弃剩余帧。
        const head = readSessionHead(session.file);
        headReads += 1;
        for (const warning of head.warnings) warnings.push(warning);
        if (!head.meta || !isString(head.meta.id)) continue;
        include = projectContains(ctx.root, head.meta.cwd);
        if (!include) {
          nextFiles[key] = { size: session.size, mtimeMs: session.mtimeMs, sessionId: head.meta.id, project: normalizeProjectPath(head.meta.cwd), included: false };
          continue;
        }
        const read = readSession(session.file, head.buffer);
        fullDecodes += 1;
        for (const warning of read.warnings) warnings.push(warning);
        if (!read.meta || !isString(read.meta.id)) continue;
        nextFiles[key] = { size: session.size, mtimeMs: session.mtimeMs, sessionId: read.meta.id, project: normalizeProjectPath(read.meta.cwd), included: true };
        replacedSessions.add(read.meta.id);
        freshRecords.push(...normalizeSessionCalls(read.meta, read.events, { slowMs, now: nowMs }));
        continue;
      }
      if (!include) {
        // 已判定不属于当前项目：不读文件（不读首帧），仅刷新 size/mtime 缓存。
        nextFiles[key] = { size: session.size, mtimeMs: session.mtimeMs, sessionId: previous.sessionId, project: previous.project, included: false };
        continue;
      }
      const read = readSession(session.file);
      fullDecodes += 1;
      for (const warning of read.warnings) warnings.push(warning);
      if (!read.meta || !isString(read.meta.id)) {
        nextFiles[key] = { size: session.size, mtimeMs: session.mtimeMs, sessionId: known ? previous.sessionId : null, project: known ? previous.project : null, included: false };
        continue;
      }
      nextFiles[key] = { size: session.size, mtimeMs: session.mtimeMs, sessionId: read.meta.id, project: normalizeProjectPath(read.meta.cwd), included: true };
      replacedSessions.add(read.meta.id);
      freshRecords.push(...normalizeSessionCalls(read.meta, read.events, { slowMs, now: nowMs }));
    } catch (err) {
      warnings.push(err && err.message ? err.message : String(err));
    }
  }
  for (const [key, previous] of Object.entries(previousFiles)) {
    if (!nextFiles[key] && previous && isString(previous.sessionId)) replacedSessions.add(previous.sessionId);
  }
  const cutoff = nowMs - keepDays * 24 * 60 * 60 * 1000;
  const keptOld = oldRecords.filter((record) => !replacedSessions.has(record.session));
  const keptInWindow = keptOld.filter((record) => Number(record.startedAt) >= cutoff);
  const freshInWindow = freshRecords.filter((record) => Number(record.startedAt) >= cutoff);
  const merged = mergeRecords(keptInWindow, freshInWindow);
  return finishIngest(ctx, 'dsh-session', merged.records, {
    files: nextFiles,
    sessionsScanned,
    sessionsChanged,
    recordsAdded: merged.added,
    recordsRemoved: oldRecords.length - keptInWindow.length,
    diagnostics: { headReads, fullDecodes }
  }, { nowMs, allProjects, warnings, t0 });
}

function ingestJsonl(ctx, options) {
  const { inputFile, keepDays, nowMs, warnings, t0 } = options;
  let stat;
  try {
    stat = statSync(inputFile);
  } catch (err) {
    throw runtimeError('通用 JSONL 输入文件不存在或不可读：' + inputFile + '（修复：确认 --in 路径）');
  }
  const previousState = readIngestState(ctx);
  const previousFiles = previousState && isObject(previousState.files) ? previousState.files : {};
  const key = 'jsonl:' + toPosix(resolve(inputFile));
  const previous = previousFiles[key];
  const oldRecords = readCallsRecords(ctx, warnings);
  const nextFiles = { ...previousFiles };
  const mtimeMs = Math.round(stat.mtimeMs);
  if (previous && isObject(previous) && previous.size === stat.size && previous.mtimeMs === mtimeMs && Array.isArray(previous.sessionIds)) {
    return {
      schemaVersion: 1,
      source: 'jsonl',
      sessionsScanned: 1,
      sessionsChanged: 0,
      recordsTotal: oldRecords.length,
      recordsAdded: 0,
      recordsRemoved: 0,
      elapsedMs: Date.now() - t0,
      warnings
    };
  }
  const parsed = readRecords(inputFile);
  for (const warning of parsed.warnings) warnings.push(warning);
  const fileSession = 'jsonl:' + basename(inputFile);
  const freshRecords = [];
  let skipped = 0;
  const projectRoot = normalizeProjectPath(ctx.root);
  for (const raw of parsed.records) {
    const record = normalizeRecord(raw, 'jsonl', { session: fileSession, now: nowMs });
    if (!record) {
      skipped += 1;
      continue;
    }
    if (!record.project) record.project = projectRoot;
    freshRecords.push(record);
  }
  if (skipped > 0) warnings.push(skipped + ' 条记录缺少必要字段（tool/startedAt/blockedMs），已跳过');
  const previousSessionIds = previous && Array.isArray(previous.sessionIds) ? previous.sessionIds : null;
  const kept = oldRecords.filter((record) => {
    if (record.source !== 'jsonl') return true;
    if (previousSessionIds) return !previousSessionIds.includes(record.session);
    return false; // 状态缺失时清除旧的通用 JSONL 记录，避免重复
  });
  const cutoff = nowMs - keepDays * 24 * 60 * 60 * 1000;
  const keptInWindow = kept.filter((record) => Number(record.startedAt) >= cutoff);
  const freshInWindow = freshRecords.filter((record) => Number(record.startedAt) >= cutoff);
  const sessionIds = [...new Set(freshInWindow.map((record) => record.session))];
  nextFiles[key] = { size: stat.size, mtimeMs, sessionIds };
  const merged = mergeRecords(keptInWindow, freshInWindow, warnings);
  const removed = (oldRecords.length - kept.length) + (kept.length - keptInWindow.length);
  return finishIngest(ctx, 'jsonl', merged.records, {
    files: nextFiles,
    sessionsScanned: 1,
    sessionsChanged: 1,
    recordsAdded: merged.added,
    recordsRemoved: removed
  }, { nowMs, allProjects: previousState && previousState.includeAllProjects === true, warnings, t0 });
}

// 采集入口：options={source:'auto'|'dsh'|'jsonl', sessionsDir, inputFile, allProjects, keepDays, now}
export async function ingest(ctx, options = {}) {
  const t0 = Date.now();
  const warnings = [];
  const nowMs = toDateMs(options.now, Date.now());
  const requested = String(options.source || 'auto').toLowerCase();
  if (!['auto', 'dsh', 'jsonl'].includes(requested)) {
    throw usageError('--source 必须是 auto|dsh|jsonl（收到：' + String(options.source) + '）');
  }
  const effConfig = (ctx && ctx.config && ctx.config.efficiency) || {};
  const keepDays = positiveNumber(options.keepDays) || positiveNumber(effConfig.keepDays) || 30;
  const allProjects = options.allProjects === true;
  const sessionsDir = options.sessionsDir || options.sessions || defaultSessionsDir();
  const inputFile = options.inputFile || options.inFile || null;

  let source = requested;
  if (source === 'auto') {
    if (zstdAvailable() && isAvailable(sessionsDir).ok) source = 'dsh';
    else if (inputFile) source = 'jsonl';
    else {
      const availability = isAvailable(sessionsDir);
      const notReady = zstdAvailable() ? availability.reason : '当前 Node（' + process.version + '）没有内置 zstd（EFF_NO_ZSTD）';
      throw runtimeError(notReady + '；请用 Node >= 24 采集 DSH 会话，或 --source jsonl --in <file>（格式见 contracts/FORMATS.md §19.1）');
    }
  }
  if (source === 'dsh') {
    if (!zstdAvailable()) {
      throw runtimeError('EFF_NO_ZSTD：当前 Node（' + process.version + '）没有内置 zstd，无法解码 DSH session.v4.jsonl.zstd。请升级 Node >= 24，或改用 --source jsonl --in <file>');
    }
    const availability = isAvailable(sessionsDir);
    if (!availability.ok) throw runtimeError(availability.reason);
    return ingestDsh(ctx, { sessionsDir, allProjects, keepDays, nowMs, warnings, t0 });
  }
  if (!inputFile) {
    throw usageError('--source jsonl 需要 --in <file>（通用工具调用记录 JSONL，格式见 contracts/FORMATS.md §19.1）');
  }
  return ingestJsonl(ctx, { inputFile: resolveInputFile(ctx, inputFile), keepDays, nowMs, warnings, t0 });
}

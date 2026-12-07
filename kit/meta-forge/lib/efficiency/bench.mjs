// metaf eff bench：串行空闲实测命令耗时，写 bench.v1.json（contracts/FORMATS.md §19.5、ADR-0010）。
// 口径：samplesMs 含进程启动/调用开销（ADR-0010 §背景第 5 条），测量必须串行、空闲（spec/07 §6.5）；
//       runs 默认 3、warmup 默认 1（长任务类由 CLI 减采样为 1/0，见 prefersReducedSampling）；
//       p95 在 runs<20 时接近最大值，只作方向性参考，不作为验收承诺。
import { spawnSync } from 'node:child_process';
import { arch, cpus, platform } from 'node:os';
import { performance } from 'node:perf_hooks';

import { runtimeError, usageError } from '../core/errors.mjs';
import { isObject, localIso, pathExists, readJson, writeJson } from '../core/util.mjs';
import { classifyCommand } from './rules.mjs';

export const BENCH_SCHEMA_VERSION = 1;
export const DEFAULT_RUNS = 3;
export const DEFAULT_WARMUP = 1;
export const DEFAULT_TIMEOUT_MS = 300000;

// 长任务类命令：未显式给 --runs/--warmup 时 CLI 默认单次采样（设计 §4），避免 4 次全量套件之类的
// 自狗粮采样把效率窗口撑爆（samplesMs 含进程启动开销，方向性参考即可）。显式参数优先。
export const REDUCED_SAMPLING_CLASSES = ['test-suite', 'build-compile', 'network-fetch', 'server-foreground', 'python-script', 'long-node-script'];

export function prefersReducedSampling(command) {
  const entry = classifyCommand(command || '');
  return Boolean(entry && REDUCED_SAMPLING_CLASSES.includes(entry.code));
}

// bench.v1.json items 的契约字段（FORMATS §19.5）；返回对象里的 exitCodes/failures 不落盘。
const ITEM_KEYS = ['command', 'runs', 'warmup', 'samplesMs', 'medianMs', 'p95Ms', 'minMs', 'maxMs', 'budgetMs', 'ok'];

function toCount(value, fallback, min, flag) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < min) {
    throw usageError(flag + ' 需要 >= ' + min + ' 的整数（修复：' + flag + ' ' + Math.max(min, fallback) + '）');
  }
  return num;
}

// nearest-rank 分位（n 小时 p95 ≈ max）。
function percentile(sorted, ratio) {
  if (!sorted.length) return 0;
  const rank = Math.ceil(ratio * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index];
}

function median(sorted) {
  if (!sorted.length) return 0;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function statsOf(samplesMs) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  return {
    medianMs: median(sorted),
    p95Ms: percentile(sorted, 0.95),
    minMs: sorted.length ? sorted[0] : 0,
    maxMs: sorted.length ? sorted[sorted.length - 1] : 0
  };
}

function failureOf(index, result) {
  if (result.error) {
    const code = result.error.code ? ' ' + result.error.code : '';
    return '第 ' + (index + 1) + ' 次执行失败' + code + '：' + result.error.message;
  }
  if (result.status !== 0) {
    const signal = result.signal ? '（信号 ' + result.signal + '）' : '';
    return '第 ' + (index + 1) + ' 次退出码 ' + result.status + signal;
  }
  return null;
}

// 串行实测一条命令。
// 返回 {command, runs, warmup, samplesMs, medianMs, p95Ms, minMs, maxMs, ok, exitCodes, failures}；
// ok = 全部 runs 退出码 0 且未超时（预算判定由 CLI 用 budgetMs 叠加，见 index.mjs）。
export function benchCommand(command, options = {}) {
  const cmd = String(command == null ? '' : command).trim();
  if (!cmd) throw usageError('eff bench 需要要实测的命令（修复：metaf eff bench -- npm test）');
  const runs = toCount(options.runs, DEFAULT_RUNS, 1, '--runs');
  const warmup = toCount(options.warmup, DEFAULT_WARMUP, 0, '--warmup');
  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) && Number(options.timeoutMs) > 0
    ? Math.floor(Number(options.timeoutMs))
    : DEFAULT_TIMEOUT_MS;
  const cwd = options.cwd || process.cwd();
  const spawnOptions = { shell: true, cwd, stdio: 'ignore', timeout: timeoutMs, windowsHide: true };

  // warmup 不计入样本（预热 JIT/文件缓存）；失败也照跑，结果只在正式样本里判定。
  for (let i = 0; i < warmup; i += 1) spawnSync(cmd, spawnOptions);

  const samplesMs = [];
  const exitCodes = [];
  const failures = [];
  for (let i = 0; i < runs; i += 1) {
    const startedAt = performance.now();
    const result = spawnSync(cmd, spawnOptions);
    samplesMs.push(Math.round(performance.now() - startedAt));
    exitCodes.push(result.status);
    const failure = failureOf(i, result);
    if (failure) failures.push(failure);
  }
  const stats = statsOf(samplesMs);
  return {
    command: cmd,
    runs,
    warmup,
    samplesMs,
    medianMs: stats.medianMs,
    p95Ms: stats.p95Ms,
    minMs: stats.minMs,
    maxMs: stats.maxMs,
    ok: failures.length === 0,
    exitCodes,
    failures
  };
}

function benchEnvironment() {
  return {
    platform: platform(),
    arch: arch(),
    node: process.version,
    cpuCount: cpus().length,
    note: '串行空闲采样；samplesMs 含进程启动开销，性能数字为方向性参考（spec/07 §6.5）'
  };
}

// 只保留契约字段（FORMATS §19.5）；budgetMs 缺省时不写。
function normalizeItem(item) {
  const source = isObject(item) ? item : {};
  const samplesMs = Array.isArray(source.samplesMs) ? source.samplesMs.map((value) => Math.round(Number(value) || 0)) : [];
  const stats = statsOf(samplesMs);
  const normalized = {
    command: String(source.command == null ? '' : source.command).trim(),
    runs: Number.isInteger(source.runs) && source.runs > 0 ? source.runs : samplesMs.length,
    warmup: Number.isInteger(source.warmup) && source.warmup >= 0 ? source.warmup : DEFAULT_WARMUP,
    samplesMs,
    medianMs: Number.isFinite(Number(source.medianMs)) ? Math.round(Number(source.medianMs)) : stats.medianMs,
    p95Ms: Number.isFinite(Number(source.p95Ms)) ? Math.round(Number(source.p95Ms)) : stats.p95Ms,
    minMs: Number.isFinite(Number(source.minMs)) ? Math.round(Number(source.minMs)) : stats.minMs,
    maxMs: Number.isFinite(Number(source.maxMs)) ? Math.round(Number(source.maxMs)) : stats.maxMs,
    ok: source.ok !== false
  };
  if (Number.isFinite(Number(source.budgetMs)) && Number(source.budgetMs) > 0) normalized.budgetMs = Math.round(Number(source.budgetMs));
  for (const key of ITEM_KEYS) {
    if (normalized[key] === undefined) delete normalized[key];
  }
  return normalized;
}

// 读取 bench.v1.json：{exists, error, bench, path}；不存在不算错误，损坏给 error 不抛。
export function readBench(ctx) {
  const path = ctx && ctx.paths ? ctx.paths.efficiencyBenchFile : null;
  if (!path || !pathExists(path)) return { exists: false, error: null, bench: null, path };
  const raw = readJson(path, null);
  if (!isObject(raw) || !Array.isArray(raw.items)) {
    return { exists: true, error: 'bench.v1.json 不是合法基准文件（缺少 items 数组）', bench: null, path };
  }
  return { exists: true, error: null, bench: raw, path };
}

export function loadBench(ctx) {
  return readBench(ctx).bench;
}

// 按 command 合并写入（同命令替换、其余保留），并刷新 generatedAt/gitHead/kitVersion/environment。
export function saveBench(ctx, item) {
  if (!ctx || !ctx.paths) throw runtimeError('缺少项目上下文（ctx.paths）；eff bench --save 只能在 MetaForge 项目内运行');
  const normalized = normalizeItem(item);
  if (!normalized.command) throw usageError('bench 条目缺少 command（修复：metaf eff bench --save -- npm test）');
  const current = readBench(ctx);
  const items = (current.bench && Array.isArray(current.bench.items) ? current.bench.items : [])
    .filter(isObject)
    .map((entry) => normalizeItem(entry));
  const index = items.findIndex((entry) => entry.command === normalized.command);
  if (index >= 0) items[index] = normalized;
  else items.push(normalized);
  items.sort((a, b) => a.command.localeCompare(b.command));
  const bench = {
    schemaVersion: BENCH_SCHEMA_VERSION,
    generatedAt: localIso(),
    gitHead: (ctx.git && ctx.git.head) || null,
    kitVersion: (ctx.kit && ctx.kit.version) || null,
    environment: benchEnvironment(),
    items
  };
  writeJson(ctx.paths.efficiencyBenchFile, bench);
  return { bench, path: ctx.paths.efficiencyBenchFile };
}

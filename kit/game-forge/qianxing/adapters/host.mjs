// qianxing/adapters/host.mjs — 宿主 CLI 薄适配器（spawn + 占位符解析 + stdout 解析）
//
// 红线（ADR-0003/0004）：
// - 不重写宿主命令语义：argv 原样透传，只把 argv[0]="gsts" 解析成 node <hostBin>；
// - 占位符只来自调用方显式给的值，缺值即记 missing，不猜存档路径；
// - 零运行时依赖：node:child_process / node:crypto / node:fs / node:path。

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { resolveHostRoot } from "./host-tools.mjs";

export const OUTPUT_LIMIT = 20000;
export const PLACEHOLDER_NAMES = ["hostBin", "outDir", "hostProject", "gil", "mapId", "createdMapId"];

const NL = String.fromCharCode(10);
const CR = String.fromCharCode(13);

function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch (error) {
    return false;
  }
}

/**
 * 选一份能解析 playerId 的宿主配置（D-011）：多账号 BeyondLocal 下，宿主 maps/maps:resync 等命令
 * 不带 -c 会直接报 playerId is required。只认显式路径与 <hostRoot>/gsts.config.ts，
 * 且配置里必须能读到正数 playerId（避免把生成器里 playerId=0 的 fallback 配置传进去）。
 */
export function detectHostConfig(hostRoot, explicit) {
  const candidates = [];
  if (explicit) candidates.push(path.resolve(explicit));
  if (hostRoot) candidates.push(path.join(path.resolve(hostRoot), "gsts.config.ts"));
  for (const file of candidates) {
    if (!file || !isFile(file)) continue;
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      continue;
    }
    const match = /playerId\s*:\s*(\d+)/.exec(text);
    if (match && Number(match[1]) > 0) return file;
  }
  return null;
}

/**
 * 解析宿主根：--host 给根目录，--host-bin 直接给 CLI 脚本；都不给时走 host-tools 的解析链
 * （env → qianxing.host.json → sources.json 记录值兜底，source=recorded），不写死任何绝对路径。
 * built 语义与 host/detect.mjs 一致。
 */
export function resolveHostTarget(options = {}) {
  const explicitBin = options.hostBin ? path.resolve(options.hostBin) : null;
  let hostRoot;
  let source;
  if (options.host || explicitBin) {
    const inferredRoot = explicitBin ? path.dirname(path.dirname(explicitBin)) : null;
    hostRoot = path.resolve(options.host ?? inferredRoot);
    source = options.hostBin ? "hostBin" : "host";
  } else {
    const resolved = resolveHostRoot();
    hostRoot = resolved.root;
    source = resolved.source;
  }
  const hostBin = explicitBin ?? path.join(hostRoot, "bin", "gsts.mjs");
  const distEntry = path.join(hostRoot, "dist", "src", "cli", "gsts.js");
  return {
    root: hostRoot,
    bin: hostBin,
    distEntry: distEntry,
    binExists: isFile(hostBin),
    distExists: isFile(distEntry),
    built: isFile(hostBin) && isFile(distEntry),
    source: source,
  };
}

export function truncateText(value, limit = OUTPUT_LIMIT) {
  const text = String(value ?? "");
  return { text: text.slice(0, limit), bytes: Buffer.byteLength(text), truncated: text.length > limit };
}

function replacePlaceholders(arg, values, missing) {
  const text = String(arg);
  let out = "";
  let index = 0;
  while (index < text.length) {
    const start = text.indexOf("{", index);
    if (start < 0) {
      out += text.slice(index);
      break;
    }
    const end = text.indexOf("}", start + 1);
    if (end < 0) {
      out += text.slice(index);
      break;
    }
    const name = text.slice(start + 1, end);
    const known = /^[A-Za-z][A-Za-z0-9_]*$/.test(name);
    const value = known ? values[name] : undefined;
    if (known && value !== undefined && value !== null && value !== "") {
      out += text.slice(index, start) + String(value);
    } else {
      if (known && !missing.includes(name)) missing.push(name);
      out += text.slice(index, end + 1);
    }
    index = end + 1;
  }
  return out;
}

/** 把 argv 里的 {hostBin} {outDir} {hostProject} {gil} {mapId} {createdMapId} 换实参。 */
export function resolvePlaceholders(argv, values = {}) {
  const missing = [];
  const resolved = (Array.isArray(argv) ? argv : []).map((arg) => replacePlaceholders(arg, values, missing));
  return { argv: resolved, missing: missing };
}

/** node -e 的字符串字面量里，Windows 路径反斜杠会被 JS 当转义符；只在引号内补转义。 */
function escapeQuotedBackslashes(expression) {
  const text = String(expression);
  let out = "";
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (quote) {
      if (ch === "\\") {
        out += "\\\\";
        continue;
      }
      if (ch === quote) quote = null;
      out += ch;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    out += ch;
  }
  return out;
}

/** 只把命令头映射到真实可执行文件；其余参数原样保留（不改宿主语义）。 */
export function toSpawn(argv, context = {}) {
  const head = argv[0];
  const rest = argv.slice(1);
  if (head === "gsts") {
    if (!context.hostBin) throw Object.assign(new Error("缺少 hostBin：无法执行 gsts"), { code: "HOST_BIN_REQUIRED" });
    // D-011：全局 -c 必须在子命令之前；调用方自己给 -c/--config 时不重复注入，不改变命令语义。
    const hasConfig = rest.some((arg) => arg === "-c" || arg === "--config" || String(arg).startsWith("--config="));
    const configArgs = context.hostConfig && !hasConfig ? ["-c", path.resolve(context.hostConfig)] : [];
    return { kind: "gsts", file: process.execPath, args: [context.hostBin, ...configArgs, ...rest] };
  }
  if (head === "node") {
    const args = rest.slice();
    // node -e 只求值不打印；回读需要 stdout 读数，这里只包一层 stdout.write，不改变表达式语义。
    if (args[0] === "-e" && args.length >= 2) {
      args[1] = "process.stdout.write(String(" + escapeQuotedBackslashes(args[1]) + "))";
    }
    return { kind: "node", file: process.execPath, args: args };
  }
  if (head === "sha256sum") return { kind: "sha256sum", internal: true, file: null, args: rest };
  throw Object.assign(new Error("不支持的命令：" + head + "（执行器只允许 gsts/node/sha256sum，避免改写宿主语义）"), { code: "UNSUPPORTED_COMMAND" });
}

/** 解析 stdout：整段 JSON > 末行 JSON > 首尾花括号切片；保留文本供断言与证据。 */
export function parseStdout(stdout) {
  const text = String(stdout ?? "");
  const trimmed = text.trim();
  const parsed = { json: null, jsonSource: null, parseError: null, text: truncateText(text).text };
  if (!trimmed) return parsed;
  try {
    parsed.json = JSON.parse(trimmed);
    parsed.jsonSource = "whole";
    return parsed;
  } catch (error) {
    parsed.parseError = error.message;
  }
  const lines = trimmed.split(NL).map((line) => line.split(CR).join(""));
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index].trim();
    if (line.startsWith("{") || line.startsWith("[")) {
      try {
        parsed.json = JSON.parse(line);
        parsed.jsonSource = "line:" + (index + 1);
        return parsed;
      } catch (error) {
        // 继续往前找
      }
    }
  }
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try {
      parsed.json = JSON.parse(trimmed.slice(first, last + 1));
      parsed.jsonSource = "slice";
    } catch (error) {
      // 保留 parseError，调用方按文本处理
    }
  }
  return parsed;
}

export function collectMapIds(value, out = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) collectMapIds(item, out);
    return out;
  }
  if (!value || typeof value !== "object") return out;
  for (const [key, item] of Object.entries(value)) {
    if (/^(mapId|map_id|levelId|level_id)$/.test(key) && Number.isSafeInteger(item) && item > 0) out.add(item);
    else collectMapIds(item, out);
  }
  return out;
}

export function findFirstKeyNumber(value, keys, depth = 0) {
  if (!value || typeof value !== "object" || depth > 6) return null;
  if (!Array.isArray(value)) {
    for (const key of keys) {
      const item = value[key];
      if (Number.isSafeInteger(item) && item > 0) return item;
    }
  }
  const items = Array.isArray(value) ? value : Object.values(value);
  for (const item of items) {
    const found = findFirstKeyNumber(item, keys, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

export function numberAfterKey(text, keys) {
  const source = String(text ?? "");
  for (const key of keys) {
    const index = source.indexOf(key);
    if (index < 0) continue;
    let cursor = index + key.length;
    while (cursor < source.length && !/[0-9]/.test(source[cursor])) cursor += 1;
    let digits = "";
    while (cursor < source.length && /[0-9]/.test(source[cursor])) {
      digits += source[cursor];
      cursor += 1;
    }
    if (digits) return Number(digits);
  }
  return null;
}

/** 从 maps:create 输出里取新 mapId；取不到就返回 null，由执行器 fail-closed。 */
export function extractCreatedMapId(parsed, stdout) {
  const json = parsed ? parsed.json : null;
  const direct = findFirstKeyNumber(json, ["mapId", "map_id", "levelId", "level_id"]);
  if (direct !== null) return { mapId: direct, source: "json" };
  const ids = collectMapIds(json);
  if (ids.size === 1) return { mapId: Array.from(ids)[0], source: "json" };
  const fromText = numberAfterKey(parsed ? parsed.text : stdout, ["mapId", "map_id"]);
  if (fromText !== null) return { mapId: fromText, source: "text" };
  return { mapId: null, source: null, candidates: Array.from(ids) };
}

export function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(file);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export function runProcess(spec, options = {}) {
  const started = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve({ ...value, durationMs: Date.now() - started });
    };
    let child;
    try {
      child = spawn(spec.file, spec.args, {
        cwd: options.cwd,
        env: options.env ? { ...process.env, ...options.env } : process.env,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      finish({ exitCode: null, signal: null, stdout: "", stderr: "", timedOut: false, truncated: false, error: error.message });
      return;
    }
    const limit = options.stdoutLimit ?? 1024 * 1024;
    let stdout = "";
    let stderr = "";
    let truncated = false;
    let timedOut = false;
    let timer = null;
    const collect = (chunk, which) => {
      const text = String(chunk);
      if (which === "stdout" && stdout.length < limit) stdout += text;
      else if (which === "stderr" && stderr.length < limit) stderr += text;
      if (stdout.length >= limit || stderr.length >= limit) truncated = true;
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => collect(chunk, "stdout"));
    child.stderr.on("data", (chunk) => collect(chunk, "stderr"));
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      finish({ exitCode: null, signal: null, stdout: stdout, stderr: stderr, timedOut: timedOut, truncated: truncated, error: error.message });
    });
    child.on("close", (code, signal) => {
      if (timer) clearTimeout(timer);
      finish({ exitCode: code, signal: signal ?? null, stdout: stdout, stderr: stderr, timedOut: timedOut, truncated: truncated, error: null });
    });
    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill();
        } catch (error) {
          // 已退出
        }
      }, options.timeoutMs);
    }
  });
}

/** 执行一条计划命令：占位符解析 -> spawn -> 解析 stdout；非零退出码不抛异常。 */
export async function runCommand(argv, context = {}, options = {}) {
  const started = Date.now();
  const resolution = resolvePlaceholders(argv, context);
  const base = {
    argv: resolution.argv,
    missing: resolution.missing,
    exitCode: null,
    signal: null,
    stdout: "",
    stderr: "",
    timedOut: false,
    truncated: false,
    parsed: null,
    durationMs: 0,
  };
  if (resolution.missing.length > 0) {
    return {
      ...base,
      ok: false,
      error: "PLACEHOLDER_UNRESOLVED",
      message: "占位符缺值：" + resolution.missing.join(", "),
      durationMs: Date.now() - started,
    };
  }
  let spec;
  try {
    spec = toSpawn(resolution.argv, context);
  } catch (error) {
    return { ...base, ok: false, error: error.code ?? "UNSUPPORTED_COMMAND", message: error.message, durationMs: Date.now() - started };
  }
  if (spec.kind === "sha256sum") {
    const file = spec.args[0];
    if (!file || !isFile(file)) {
      return {
        ...base,
        ok: false,
        error: "FILE_NOT_FOUND",
        exitCode: 1,
        stderr: "sha256sum: 文件不存在: " + String(file),
        durationMs: Date.now() - started,
      };
    }
    try {
      const sha = await sha256File(file);
      return {
        ...base,
        ok: true,
        internal: true,
        exitCode: 0,
        stdout: sha + "  " + path.basename(file),
        parsed: parseStdout(sha),
        durationMs: Date.now() - started,
      };
    } catch (error) {
      return { ...base, ok: false, error: "HASH_FAILED", exitCode: 1, stderr: String(error.message), durationMs: Date.now() - started };
    }
  }
  const result = await runProcess(spec, options);
  return {
    ...base,
    ...result,
    parsed: parseStdout(result.stdout),
    file: spec.file,
    spawnArgs: spec.args,
    kind: spec.kind,
    ok: result.exitCode === 0 && !result.timedOut && !result.error,
    durationMs: Date.now() - started,
  };
}

/** 游戏未运行检查（可选）：只在 --check-game 时跑 tasklist。 */
export async function probeGameRunning(options = {}) {
  if (!options.enabled) {
    return { status: "skipped", detail: "未启用 --check-game（tasklist 检查可选，记录为跳过）", matches: [] };
  }
  if (process.platform !== "win32") {
    return { status: "skipped", detail: "非 Windows，跳过 tasklist 检查", matches: [] };
  }
  const result = await runProcess({ file: "tasklist", args: ["/fo", "csv", "/nh"] }, { timeoutMs: 10000 });
  if (result.error || result.exitCode !== 0) {
    return { status: "skipped", detail: "tasklist 不可用：" + (result.error ?? "exit " + String(result.exitCode)), matches: [] };
  }
  const matches = [];
  for (const line of result.stdout.split(NL)) {
    if (/genshin|yuanshen|原神/i.test(line)) {
      const name = line.split(",")[0];
      matches.push(name.split(String.fromCharCode(34)).join(""));
    }
  }
  if (matches.length > 0) return { status: "fail", detail: "检测到游戏/编辑器进程：" + matches.join(", "), matches: matches };
  return { status: "pass", detail: "未检测到游戏/编辑器进程", matches: [] };
}

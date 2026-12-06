// scripts/qianxing-l0.mjs — 千星验证栈 L0：只读冒烟（<60s，可 CI）
//
// 设计口径（docs/VERIFICATION-REFLECTION.md §4）：L0 只读、零写盘、可重复。
// 覆盖宿主 23 个 assets 命令里所有**只读可执行**路径 + maps/node-graphs/mounts 三条装配回读。
//
// 用法：
//   node scripts/qianxing-l0.mjs                      # 宿主按 host-tools 解析（env → qianxing.host.json → sources 记录值），地图 1073741850
//   node scripts/qianxing-l0.mjs --map-id 1073741827
//   node scripts/qianxing-l0.mjs --gil <path.gil>
//   node scripts/qianxing-l0.mjs --json               # 证据 JSON 打到 stdout
//   node scripts/qianxing-l0.mjs --out experience/evidence/qianxing-l0-readonly.json
//
// 退出码：0 全通过；1 任一断言失败；2 参数/环境错误（宿主未构建、地图找不到）。
//
// 红线：绝不带 --write / --output 以外的写参数；--output 一律不传。只跑只读子命令。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { HostToolError, resolveHostRoot } from "../qianxing/adapters/host-tools.mjs";

export const L0_SCHEMA_VERSION = 1;
export const L0_KIND = "qianxing-l0-readonly";
export const DEFAULT_MAP_ID = 1073741850;
export const PER_PROBE_TIMEOUT_MS = 30000;

function parseArgs(argv) {
  const out = { host: null, mapId: null, gil: null, saveRoot: null, json: false, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--host") out.host = next();
    else if (arg === "--map-id") out.mapId = Number(next());
    else if (arg === "--gil") out.gil = next();
    else if (arg === "--save-root") out.saveRoot = next();
    else if (arg === "--json") out.json = true;
    else if (arg === "--out") out.out = next();
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  return out;
}

function usage() {
  return [
    "千星 L0 只读冒烟：node scripts/qianxing-l0.mjs [--host <root>] [--map-id <id> | --gil <file>] [--json] [--out <file>]",
    "只跑只读命令；任一断言失败退出码 1。",
  ].join("\n");
}

function sha256File(file) {
  try {
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  } catch {
    return null;
  }
}

/** 在 BeyondLocal/<player>/Beyond_Local_Save_Level/<mapId>/<mapId>.gil 里找地图；找不到返回 null。 */
export function locateGil(mapId, saveRoot = null) {
  const roots = saveRoot
    ? [saveRoot]
    : [path.join(os.homedir(), "AppData", "LocalLow", "miHoYo", "原神", "BeyondLocal")];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    let players;
    try {
      players = readdirSync(root);
    } catch {
      continue;
    }
    for (const player of players) {
      const gil = path.join(root, player, "Beyond_Local_Save_Level", String(mapId), String(mapId) + ".gil");
      try {
        if (statSync(gil).isFile()) return gil;
      } catch {
        // 继续找
      }
    }
  }
  return null;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function must(text, re, label) {
  if (!re.test(text)) return "缺少标记：" + (label || re.source);
  return null;
}

/**
 * 只读探针表。每条：id / argv / kind / assert(text) → null=通过，字符串=失败原因。
 * 全部在项目外只读执行（--gil 指向真实地图，不加任何写参数）。
 */
export function buildProbes(gil) {
  const json = (value) => {
    const parsed = parseJson(value);
    if (parsed === undefined) return "输出不是 JSON";
    return null;
  };
  const hasKey = (key) => (text) => {
    const parsed = parseJson(text);
    if (parsed === undefined) return "输出不是 JSON";
    return parsed && Object.prototype.hasOwnProperty.call(parsed, key) ? null : "JSON 缺少键 " + key;
  };
  const arrayAt = (key, min = 0) => (text) => {
    const parsed = parseJson(text);
    if (parsed === undefined) return "输出不是 JSON";
    const arr = parsed && parsed[key];
    if (!Array.isArray(arr)) return "JSON." + key + " 不是数组";
    if (arr.length < min) return "JSON." + key + " 少于 " + min + " 条（实际 " + arr.length + "）";
    return null;
  };
  const countLine = (re) => (text) => must(text, re, re.source);
  const anyText = (min = 1) => (text) => (text.trim().length >= min ? null : "输出为空");

  return [
    // —— 地图/装配层（已接入 6 个 assets 域的回读）——
    { id: "maps.list", kind: "assembly", argv: ["maps", "--format", "json"], assert: arrayAt("maps", 1), note: "地图列表可读" },
    { id: "mounts.list", kind: "assembly", argv: ["assets:mounts", "list", "--gil", gil], assert: countLine(/== node graphs \(\d+\) ==[\s\S]*== definitions \(\d+\) ==[\s\S]*== entities \(\d+\) ==[\s\S]*== graphs not mounted anywhere \(\d+\) ==/), note: "四段文字 survey" },
    { id: "node-graphs.read", kind: "assembly", argv: ["assets:node-graphs", "read", "--gil", gil, "--json"], assert: arrayAt("graphs", 0), note: "节点图 JSON" },
    { id: "signals.inspect", kind: "assembly", argv: ["assets:signals", "inspect", "--gil", gil], assert: countLine(/signals=\d+/), note: "文本契约：signals=N" },
    { id: "ui.list", kind: "assembly", argv: ["assets:ui", "list", "--gil", gil, "--flat", "--format", "json"], assert: arrayAt("flat", 1), note: "控件树 + 层级根" },
    { id: "scripts.list", kind: "assembly", argv: ["assets:scripts", "list", "--gil", gil], assert: countLine(/registryEntries=\d+/), note: "脚本注册表" },
    // —— resources 域（未接入，只读盘点）——
    { id: "achievements.list", kind: "resources", argv: ["assets:achievements", "list", "--gil", gil], assert: countLine(/root25/), note: "文本（--format json 在 1850 崩溃：canonical JSON does not support undefined）" },
    { id: "factions.list", kind: "resources", argv: ["assets:factions", "list", "--gil", gil], assert: countLine(/阵营表（root11）/), note: "root11 阵营表" },
    { id: "structs.list", kind: "resources", argv: ["assets:structs", "list", "--gil", gil], assert: anyText(1), note: "空图也会打印占位行" },
    { id: "global-timers.list", kind: "resources", argv: ["assets:global-timers", "list", "--gil", gil], assert: countLine(/global timers/), note: "root12" },
    { id: "custom-variables.list", kind: "resources", argv: ["assets:custom-variables", "--gil", gil, "--entity", "1094713345", "--list", "--format", "json"], assert: hasKey("variables"), note: "必须 GSTS_CONFIG 或宿主工程 cwd；否则先报 config 再报 --entity" },
    // —— world 域（未接入，只读盘点）——
    { id: "resources.list", kind: "world", argv: ["assets:resources", "list", "--gil", gil, "--format", "json"], assert: arrayAt("entities", 1), note: "root4/8/5 资源 + 摆放实体" },
    { id: "entities.export", kind: "world", argv: ["assets:entities", "--gil", gil, "--format", "json"], assert: arrayAt("entities", 1), note: "root5 场景实体导出" },
    { id: "terrain.list", kind: "world", argv: ["assets:terrain", "list", "--gil", gil, "--format", "json"], assert: arrayAt("tiles", 1), note: "root7 f4 地形格" },
    { id: "library-inject.list", kind: "world", argv: ["assets:library-inject", "--list", "--gil", gil], assert: countLine(/记录=\d+/), note: "素材库（--list 只读）" },
    // —— bindings 域（未接入，只读盘点）——
    { id: "skill-config.list", kind: "bindings", argv: ["assets:skill-config", "list", "--gil", gil], assert: anyText(1), note: "技能配置" },
    { id: "unit-status.list", kind: "bindings", argv: ["assets:unit-status", "list", "--gil", gil], assert: anyText(1), note: "单位状态" },
    { id: "skill-variables.list", kind: "bindings", argv: ["assets:skill-variables", "list", "--gil", gil], assert: countLine(/skillVariables=\d+/), note: "root15 type=30" },
  ];
}

/** 不跑的探针：显式记录，不静默漏。 */
export const L0_EXCLUDED = [
  { id: "gadgets.search", reason: "联网公共 API，L0 要求离线确定性" },
  { id: "static-assemblies.preview", reason: "需要 assets 配置；宿主自带 gsts.config.ts 的 assets 不是对象（真机实测报错），留 L1 用临时工程跑" },
  { id: "creations.inspect", reason: "需要 --target 造物记录 id；1850 无造物记录（实测报 没有找到造物记录）" },
  { id: "prefabs.create", reason: "只有写路径（create），无只读子命令 → L1" },
  { id: "aux.attach", reason: "只有写路径（attach），无只读子命令 → L1" },
];

function runHost(hostRoot, argv, extraEnv) {
  const bin = path.join(hostRoot, "bin", "gsts.mjs");
  const started = Date.now();
  const result = spawnSync(process.execPath, [bin, ...argv], {
    cwd: hostRoot,
    encoding: "utf8",
    timeout: PER_PROBE_TIMEOUT_MS,
    env: { ...process.env, ...extraEnv },
    maxBuffer: 32 * 1024 * 1024,
  });
  const ms = Date.now() - started;
  const text = String(result.stdout || "");
  const stderr = String(result.stderr || "");
  return { exitCode: result.status, signal: result.signal, ms, text, stderr, timedOut: result.error && result.error.code === "ETIMEDOUT" };
}

/** --host / env QIANXING_HOST（旧名）优先；都未给时走 host-tools 解析链。 */
function resolveL0Host(options = {}) {
  const explicit = options.host || process.env.QIANXING_HOST;
  if (explicit) return { root: path.resolve(explicit), source: options.host ? "option" : "env" };
  return resolveHostRoot();
}

export function runL0(options = {}) {
  const mapId = Number(options.mapId) || DEFAULT_MAP_ID;
  const gil = options.gil ? path.resolve(options.gil) : locateGil(mapId, options.saveRoot || null);
  let host;
  try {
    host = resolveL0Host(options);
  } catch (error) {
    if (!(error instanceof HostToolError)) throw error;
    return {
      ok: false,
      code: error.code,
      message: error.message + "（受影响用例：L0 只读冒烟 scripts/qianxing-l0.mjs 的 18 条宿主命令探针）",
      evidence: {
        schemaVersion: L0_SCHEMA_VERSION,
        kind: L0_KIND,
        generatedAt: new Date().toISOString(),
        host: { root: null, source: null, error: error.toJSON() },
        map: { mapId, gil, sha256: gil ? sha256File(gil) : null },
        probes: [],
        excluded: L0_EXCLUDED,
        summary: { total: 0, pass: 0, fail: 1, elapsedMs: 0 },
        ok: false,
      },
    };
  }
  const hostRoot = host.root;
  const bin = path.join(hostRoot, "bin", "gsts.mjs");
  const evidence = {
    schemaVersion: L0_SCHEMA_VERSION,
    kind: L0_KIND,
    generatedAt: new Date().toISOString(),
    host: { root: hostRoot, source: host.source, bin, binExists: existsSync(bin) },
    map: { mapId, gil, sha256: gil ? sha256File(gil) : null },
    probes: [],
    excluded: L0_EXCLUDED,
    summary: { total: 0, pass: 0, fail: 0, elapsedMs: 0 },
  };
  if (!existsSync(bin)) {
    return {
      ok: false,
      code: "HOST_NOT_BUILT",
      message: "宿主未构建：" + bin + "（宿主根 source=" + host.source + "；先在宿主 checkout 里 npm run build，或设 QIANXING_HOST_ROOT 指向已构建的宿主）",
      evidence,
    };
  }
  if (!gil) {
    return { ok: false, code: "MAP_NOT_FOUND", message: "找不到地图 " + mapId + " 的 .gil（用 --gil 指定）", evidence };
  }
  const started = Date.now();
  const probes = buildProbes(gil);
  for (const probe of probes) {
    const run = runHost(hostRoot, probe.argv, { GSTS_CONFIG: path.join(hostRoot, "gsts.config.ts") });
    let failure = null;
    if (run.timedOut) failure = "超时（" + PER_PROBE_TIMEOUT_MS + "ms）";
    else if (run.exitCode !== 0) failure = "退出码 " + run.exitCode + (run.stderr.trim() ? "：" + run.stderr.trim().split("\n")[0] : "");
    else if (!run.text.trim()) failure = "输出为空";
    else failure = probe.assert(run.text);
    evidence.probes.push({
      id: probe.id,
      kind: probe.kind,
      argv: ["gsts", ...probe.argv],
      exitCode: run.exitCode,
      ms: run.ms,
      bytes: Buffer.byteLength(run.text),
      sha256: createHash("sha256").update(run.text).digest("hex"),
      pass: failure === null,
      failure,
      note: probe.note,
      sample: run.text.trim().split("\n").slice(0, 3).join(" ⏎ ").slice(0, 240),
    });
  }
  evidence.summary = {
    total: evidence.probes.length,
    pass: evidence.probes.filter((p) => p.pass).length,
    fail: evidence.probes.filter((p) => !p.pass).length,
    elapsedMs: Date.now() - started,
  };
  evidence.ok = evidence.summary.fail === 0;
  return { ok: evidence.ok, evidence };
}

export function summarizeL0(evidence) {
  const s = evidence.summary;
  const lines = [];
  lines.push("L0 只读冒烟 · 宿主 " + evidence.host.root + " · 地图 " + evidence.map.mapId);
  lines.push("  " + s.pass + "/" + s.total + " 通过 · " + s.fail + " 失败 · " + s.elapsedMs + "ms");
  for (const probe of evidence.probes) {
    lines.push("  " + (probe.pass ? "✓" : "✗") + " " + probe.id.padEnd(22) + (probe.exitCode === 0 ? String(probe.ms + "ms").padStart(7) : "exit " + probe.exitCode) + (probe.failure ? " — " + probe.failure : ""));
  }
  if (evidence.excluded.length > 0) {
    lines.push("  未跑（显式记录）：" + evidence.excluded.map((e) => e.id).join(", "));
  }
  return lines.join("\n");
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(String(error && error.message ? error.message : error));
    console.error(usage());
    process.exitCode = 2;
    return;
  }
  if (args.help) {
    console.log(usage());
    return;
  }
  const result = runL0({ host: args.host, mapId: args.mapId, gil: args.gil, saveRoot: args.saveRoot });
  const evidence = result.evidence;
  if (!result.ok && result.code) {
    console.error(result.message);
    evidence.summary = { total: 0, pass: 0, fail: 1, elapsedMs: 0 };
    evidence.ok = false;
  }
  const target = args.out ? path.resolve(args.out) : path.resolve("experience/evidence/qianxing-l0-readonly-" + new Date().toISOString().slice(0, 10).replace(/-/g, "") + ".json");
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(evidence, null, 2) + "\n");
  if (args.json) console.log(JSON.stringify(evidence, null, 2));
  else {
    console.log(summarizeL0(evidence));
    console.log("  证据：" + path.relative(process.cwd(), target));
  }
  if (!evidence.ok) process.exitCode = 1;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) main(process.argv.slice(2));

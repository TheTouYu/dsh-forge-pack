#!/usr/bin/env node
// scripts/foundation/l2-derive.mjs — .gil（唯一真源）→ 模拟器存档：L2 派生档的输入侧
//
// 契约：docs/foundation/L2-CONTRACT.md §3（「渲染证据必须来自由 .gil 派生的模拟器存档，不再用从蓝图另写一份的存档」）
//       + ADR-0016（.gil 唯一真源）+ D-031（读侧 Data 84/96 分派）
//
// 为什么单独一条文件：l2-ref 原来的主体渲染走 generatePackage → buildSimulatorSave（从蓝图另写一份），
// 蓝图里可能"看起来合理"的字段 .gil 一个都没写 —— 两边不一致就是假绿（连续三次踩过）。
// 这里把「真取宿主 tree + 读 wire + 派生 + 挂脚本」关进一条链，l2-ref --from-gil 调它；
// 纯判据（根选择 / 闸门 code / 占位识别）单独导出，单测不碰宿主与模拟器。
//
// 口径（违反任一即假绿）：
//   1) tree 必须**现取**（assets:ui list --gil <map> --tree），不吃旧回读快照：几何/父子只信宿主当前回读；
//   2) 取子树用 rootIds：显式 --root > 布局实例节点的父（布局面板）> 实例节点自身 > 全部客户端根；
//      不选子树会把官方控件（小地图/技能区…）也派生进去，白拿一堆 E_L2_DERIVE_KIND_UNSUPPORTED；
//   3) missingPolicy 默认 error：缺 anchor/size 字段直接红，不按"看起来合理"补 0.5/stretch；
//   4) 脚本：只挂 .gil 里真实登记（f50）并被 f74 挂到的条目，内联 f5 优先、external 次之；缺源 → 记 missing 并红。
//
// 用法（一般由 l2-ref --from-gil 调用；也可独立跑）：
//   node scripts/foundation/l2-derive.mjs --gil <map.gil> [--root <id>] [--instance-node <id>]
//        [--canvas pc-16-9] [--out <dir>] [--player-id <id>] [--json]
// 退出码：0 派生与判据全绿 / 1 判据红（E_L2_DERIVE_*）/ 2 参数或环境错。
//
// 纪律：只读 .gil 与宿主；只写 --out（默认 qianxing/out/foundation-l2-derive/<map>-<stamp>）；
//       不建图、不 resync、不写宿主 .gil。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveHostRoot } from "../../qianxing/adapters/host-tools.mjs";
import { readControlFields } from "../../qianxing/ui/gilfields.mjs";
import { buildSimulatorSaveFromGil, flattenGilTree, readGilControlFields } from "../../qianxing/sim/from-gil.mjs";
import { buildUiConfigSource, extractScriptEntries, stripUtf8Bom } from "./l2-ui.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const DEFAULT_PLAYER_ID = 110170759;

export const GIL_DERIVE_SCHEMA_VERSION = 1;
export const GIL_DERIVE_KIND = "foundation-l2-derive";
/** 派生档唯一红码（契约 §2）：派生与 .gil 字段不一致 / 被迫补默认值。 */
export const DERIVE_GATE_CODE = "E_L2_DERIVE_DRIFT";
/** 环境错码（宿主不可用/树读不出）：不是产物判据，调用方按环境处理。 */
export const DERIVE_HOST_CODE = "E_L2_DERIVE_HOST_UNAVAILABLE";

function asArray(value) {
  return Array.isArray(value) ? value : [];
}
function asObject(value) {
  return value && typeof value === "object" ? value : {};
}

/**
 * 派生根（纯函数）：显式 rootId → instanceNode 的父（布局面板）→ instanceNode 自身 → null（全部客户端根）。
 * @param {{treeJson:object, rootId?:number|null, instanceNodeId?:number|null}} input
 * @returns {{roots:number[]|null, source:string, detail:string}}
 */
export function selectDeriveRoots({ treeJson, rootId = null, instanceNodeId = null } = {}) {
  const flat = flattenGilTree(treeJson);
  const byId = new Map(flat.map((node) => [node.id, node]));
  const explicit = Number(rootId);
  if (Number.isSafeInteger(explicit) && explicit > 0) {
    if (byId.has(explicit)) return { roots: [explicit], source: "explicit", detail: "显式 root=" + explicit };
    return { roots: null, source: "explicit-miss", detail: "显式 root=" + explicit + " 不在宿主 tree 里（树变了？）" };
  }
  const instance = Number(instanceNodeId);
  if (Number.isSafeInteger(instance) && instance > 0 && byId.has(instance)) {
    const parent = byId.get(instance).parentId;
    if (Number.isSafeInteger(parent) && parent > 0 && byId.has(parent)) {
      return { roots: [parent], source: "instance-parent", detail: "实例节点 " + instance + " 的父（布局面板）=" + parent };
    }
    return { roots: [instance], source: "instance", detail: "实例节点 " + instance + " 没有可用父节点，以自身为根" };
  }
  return { roots: null, source: "all-client-roots", detail: "没有 root/instanceNode：派生全部客户端控件根（会有 MULTI_ROOT warn）" };
}

/** 派生 issue 计数（纯函数）。 */
export function deriveIssueCounts(issues) {
  const byCode = {};
  let error = 0;
  let warn = 0;
  const list = asArray(issues);
  for (const issue of list) {
    const code = String(asObject(issue).code || "UNKNOWN");
    byCode[code] = (byCode[code] || 0) + 1;
    if (asObject(issue).severity === "error") error += 1;
    else warn += 1;
  }
  return { total: list.length, error, warn, byCode };
}

/**
 * 派生档闸门（纯函数）：任何 error 级 issue 或脚本缺源 → E_L2_DERIVE_DRIFT。
 * warn（例如 imageType 未知枚举、MULTI_ROOT、不在 11 类里的 kind）不算红，但必须进证据。
 * @param {{issues?:Array, scriptInfo?:object|null}} input
 */
export function deriveGateCodes({ issues = [], scriptInfo = null } = {}) {
  const counts = deriveIssueCounts(issues);
  const missingScripts = asArray(asObject(scriptInfo).missing);
  const codes = [];
  if (counts.error > 0) codes.push(DERIVE_GATE_CODE);
  if (missingScripts.length > 0) codes.push(DERIVE_GATE_CODE);
  return {
    ok: codes.length === 0,
    codes: [...new Set(codes)],
    counts,
    missingScripts: missingScripts.length,
  };
}

/**
 * 派生侧占位白块（纯函数）：image 节点没有显式 imageColor 或 imageId。
 * 与 l2-ref 的 findPlaceholderImages（蓝图口径）同判据，只是输入换成派生模型节点。
 * @param {Array} nodes deriveLayoutModel().nodes
 */
export function findDerivedPlaceholders(nodes) {
  const out = [];
  const walk = (list, parentPath) => {
    for (const raw of asArray(list)) {
      const node = asObject(raw);
      const kind = String(node.kind || node.gilKind || "");
      const props = asObject(node.props);
      const id = String(node.gilId ?? node.id ?? "control");
      const here = parentPath ? parentPath + "/" + id : id;
      if (kind === "image") {
        const color = props.imageColor;
        const imageId = props.imageId;
        if (color === undefined || color === null || color === "") {
          out.push({ id, name: node.name ?? null, path: here, reason: "image 控件缺少显式 imageColor（默认白块）" });
        } else if (imageId === undefined || imageId === null) {
          out.push({ id, name: node.name ?? null, path: here, reason: "image 控件缺少 imageId（静态图形资产）" });
        }
      }
      walk(node.children, here);
    }
  };
  walk(nodes, "");
  return out;
}

/**
 * 从 .gil 字节收集「已登记 + 已挂载」的脚本源（纯读；外部文件缺失记 missing，不猜）。
 * @param {{gilBytes:Buffer, mapDir:string, read?:object}} input
 */
export function collectGilScripts({ gilBytes, mapDir, read = null } = {}) {
  const entries = extractScriptEntries(gilBytes);
  const fields = read && read.records instanceof Map ? read : readControlFields(gilBytes);
  const mounts = [];
  for (const control of asArray(fields.controls)) {
    for (const guid of asArray(control.scripts)) mounts.push({ hostId: String(control.id), hostName: control.name, guid: Number(guid) });
  }
  const scripts = [];
  const attached = [];
  const missing = [];
  for (const mount of mounts) {
    const entry = entries.find((item) => Number(item.guid) === mount.guid);
    if (!entry) {
      missing.push({ hostId: mount.hostId, guid: mount.guid, reason: "not-in-f50" });
      continue;
    }
    let source = entry.source && entry.source.length ? Buffer.from(entry.source) : null;
    let sourceFrom = "inline-f5";
    if (!source) {
      const rel = String(entry.filePath ?? "").replace(/^default_import_file[\\/]/, "");
      const candidates = [
        path.join(mapDir, "external_lua_file", String(entry.filePath ?? "")),
        path.join(mapDir, "external_lua_file", rel),
      ];
      for (const candidate of candidates) {
        if (existsSync(candidate)) {
          source = stripUtf8Bom(readFileSync(candidate));
          sourceFrom = "external";
          break;
        }
      }
    }
    if (!source) {
      missing.push({ hostId: mount.hostId, guid: mount.guid, reason: "no-source" });
      continue;
    }
    scripts.push({ controlId: mount.hostId, path: entry.filePath || "derived.lua", source: source.toString("utf8") });
    attached.push({
      hostId: mount.hostId,
      hostName: mount.hostName,
      guid: mount.guid,
      name: entry.name ?? null,
      sourceFrom,
      bytes: source.length,
      sha256: createHash("sha256").update(source).digest("hex"),
    });
  }
  return {
    scripts,
    info: {
      entries: entries.map((item) => ({ guid: item.guid, name: item.name ?? null, filePath: item.filePath ?? null, inlineBytes: item.source ? item.source.length : 0 })),
      mounts: mounts.length,
      attached,
      missing,
    },
  };
}

/**
 * 现取宿主的控件树（只读；不吃旧回读快照）。
 * @returns {{ok:boolean, code?:string, tree?:object, argv?:string, stderr?:string}}
 */
export function readGilTree({ hostRoot, gilPath, playerId = null, mapId = null, outDir } = {}) {
  if (!hostRoot) return { ok: false, code: DERIVE_HOST_CODE, detail: "没有宿主根（QIANXING_HOST_ROOT / qianxing.config.json / sources.json）" };
  mkdirSync(outDir, { recursive: true });
  const configPath = path.join(outDir, "gsts.l2derive.config.mjs");
  writeFileSync(configPath, buildUiConfigSource({ playerId: Number.isSafeInteger(Number(playerId)) ? Number(playerId) : null, mapId: Number(mapId) || null }));
  const argv = ["assets:ui", "list", "--gil", String(gilPath), "--tree", "--format", "json"];
  const run = spawnSync(process.execPath, [path.join(hostRoot, "bin", "gsts.mjs"), "--config", configPath, ...argv], {
    cwd: hostRoot,
    encoding: "utf8",
    timeout: 180000,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  const stdout = String(run.stdout ?? "");
  const stderr = String(run.stderr ?? "");
  if (run.status !== 0 && !stdout.trim()) {
    return { ok: false, code: DERIVE_HOST_CODE, detail: "宿主 assets:ui list 失败（exit " + String(run.status) + "）", stderr: stderr.slice(-1500) };
  }
  const start = stdout.indexOf("{");
  const end = stdout.lastIndexOf("}");
  if (start < 0 || end <= start) return { ok: false, code: DERIVE_HOST_CODE, detail: "assets:ui list 输出里没有 JSON", stderr: (stderr || stdout).slice(-1500) };
  let tree = null;
  try {
    tree = JSON.parse(stdout.slice(start, end + 1));
  } catch (error) {
    return { ok: false, code: DERIVE_HOST_CODE, detail: "assets:ui list 的 JSON 解析失败：" + String((error && error.message) || error), stderr: stderr.slice(-1500) };
  }
  return { ok: true, tree, argv: ["gsts.mjs", ...argv].join(" ") };
}

/**
 * 一条链：现取 tree → 读 wire → 收脚本 → 派生模拟器存档。
 * @returns {Promise<{ok:boolean, code?:string, detail?:string, ...}>}
 */
export async function deriveSimulatorSave({
  gilPath,
  hostRoot = null,
  playerId = null,
  mapId = null,
  outDir,
  canvasId = "pc-16-9",
  rootId = null,
  instanceNodeId = null,
  missingPolicy = "error",
  name = null,
} = {}) {
  const gil = path.resolve(String(gilPath ?? ""));
  if (!existsSync(gil)) return { ok: false, code: DERIVE_HOST_CODE, detail: "找不到 .gil：" + gil };
  const dir = path.resolve(String(outDir ?? path.join(ROOT, "qianxing", "out", "foundation-l2-derive", "run")));
  mkdirSync(dir, { recursive: true });
  const host = hostRoot || (() => {
    try {
      const resolved = resolveHostRoot({ projectRoot: ROOT });
      return resolved && resolved.root ? resolved.root : null;
    } catch {
      return null;
    }
  })();
  const gilBytes = readFileSync(gil);
  const mapDir = path.dirname(gil);
  const treeRead = readGilTree({ hostRoot: host, gilPath: gil, playerId: playerId ?? DEFAULT_PLAYER_ID, mapId, outDir: dir });
  if (!treeRead.ok) return { ok: false, code: treeRead.code ?? DERIVE_HOST_CODE, detail: treeRead.detail, stderr: treeRead.stderr ?? null };
  const roots = selectDeriveRoots({ treeJson: treeRead.tree, rootId, instanceNodeId });
  // 两套解析器各司其职（都别混用）：
  //   - 派生吃 qianxing/sim/from-gil.mjs 的 readGilControlFields（records 带 platforms/missingByPlatform/text/image）；
  //   - 脚本挂载吃 qianxing/ui/gilfields.mjs 的 readControlFields（记录带 scripts guid 表）。
  // 把 gilfields 的读结果喂给派生器会得到「每个平台都缺 5 个字段」的假红（实测踩过一次）。
  const deriveFields = readGilControlFields(gilBytes);
  if (!deriveFields || deriveFields.ok !== true) {
    return { ok: false, code: DERIVE_GATE_CODE, detail: "读 .gil 控件字段失败：" + String(deriveFields && deriveFields.reason ? deriveFields.reason : "unknown") };
  }
  const mountFields = readControlFields(gilBytes);
  const collected = collectGilScripts({ gilBytes, mapDir, read: mountFields });
  const savePath = path.join(dir, "derived.save.json");
  const build = await buildSimulatorSaveFromGil({
    gilTreeJson: treeRead.tree,
    controlFields: deriveFields,
    outPath: savePath,
    canvasId,
    rootIds: roots.roots,
    missingPolicy,
    allowDeriveErrors: true,
    scripts: collected.scripts,
    name: name || "L2 派生产物（map " + String(mapId ?? "?") + "）",
  });
  const warnings = asArray(build.warnings);
  const buildFailures = asArray(build.buildFailures);
  // 静默丢节点 = 假绿的经典形态（模型说 N 个，存档里少 M 个）。派生器自己只报 warnings，
  // 这里把它升成 error 级 issue：派生产物节点数必须等于作用域控件数（契约 §2 E_L2_DERIVE_DRIFT）。
  const issues = asArray(build.issues).slice();
  if (buildFailures.length > 0) {
    issues.push({
      code: "E_L2_DERIVE_COUNT_MISMATCH",
      severity: "error",
      id: null,
      detail:
        "派生产物少了 " + buildFailures.length + " 个控件（studio createNode 失败被静默丢弃）：" +
        buildFailures.slice(0, 5).map((item) => item.id + "(" + item.kind + ")： " + String(item.reason || "").slice(0, 120)).join("；") +
        " ⇒ 派生节点 " + String(build.nodes ?? "?") + " 个模型 / 实际入存档 " + (Number(build.nodes ?? 0) - buildFailures.length) + " 个",
    });
  }
  const gates = deriveGateCodes({ issues, scriptInfo: collected.info });
  const doc = {
    schemaVersion: GIL_DERIVE_SCHEMA_VERSION,
    kind: GIL_DERIVE_KIND,
    generatedAt: new Date().toISOString(),
    gil: { path: gil, bytes: gilBytes.length, sha256: createHash("sha256").update(gilBytes).digest("hex") },
    host: { root: host ?? null },
    tree: { argv: treeRead.argv ?? null },
    root: roots,
    canvasId,
    missingPolicy,
    savePath,
    derived: build.ok
      ? {
          ok: true,
          nodes: build.nodes,
          issues,
          issueCounts: gates.counts,
          summary: typeof build.summary === "object" ? build.summary : null,
          warnings,
          buildFailures,
          saveNodes: Number(build.nodes ?? 0) - buildFailures.length,
          modelStats: asObject(build.model).stats ?? null,
          fillSatisfied: asObject(build.model).fillSatisfied ?? null,
        }
      : { ok: false, reason: build.reason ?? "派生失败", issues, issueCounts: gates.counts },
    scriptInfo: collected.info,
    placeholders: build.ok ? findDerivedPlaceholders(asObject(build.model).nodes) : [],
    unknownImageType: issues.filter((issue) => issue.code === "E_L2_DERIVE_IMAGE_TYPE_UNKNOWN").length,
    gates,
    ok: Boolean(build.ok) && gates.ok,
  };
  writeFileSync(path.join(dir, "L2-DERIVE-EVIDENCE.json"), JSON.stringify(doc, null, 2) + "\n");
  doc.evidencePath = path.join(dir, "L2-DERIVE-EVIDENCE.json");
  return doc;
}

// ---------------------------------------------------------------------------
// CLI（独立跑：排查"派生出来的东西到底长什么样"）
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const out = {
    gil: null,
    rootId: null,
    instanceNodeId: null,
    canvasId: "pc-16-9",
    out: null,
    playerId: DEFAULT_PLAYER_ID,
    mapId: null,
    missingPolicy: "error",
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw Object.assign(new Error(arg + " 缺值"), { code: "ARGS_INVALID" });
      return value;
    };
    if (arg === "--gil") out.gil = next();
    else if (arg === "--root") out.rootId = Number(next());
    else if (arg === "--instance-node") out.instanceNodeId = Number(next());
    else if (arg === "--canvas") out.canvasId = String(next());
    else if (arg === "--out") out.out = next();
    else if (arg === "--player-id") out.playerId = Number(next());
    else if (arg === "--map-id") out.mapId = Number(next());
    else if (arg === "--missing-policy") out.missingPolicy = String(next());
    else if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  if (!out.help && !out.gil) throw Object.assign(new Error("缺 --gil"), { code: "ARGS_INVALID" });
  return out;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

const USAGE = [
  "L2 派生档（.gil → 模拟器存档）：node scripts/foundation/l2-derive.mjs --gil <map.gil> [--root <id>] [--instance-node <id>]",
  "  [--canvas pc-16-9] [--out <dir>] [--player-id <id>] [--map-id <id>] [--json]",
  "退出码：0 派生与判据全绿 / 1 判据红（E_L2_DERIVE_*）/ 2 参数或环境错",
].join("\n");

async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(USAGE + "\n");
    return 0;
  }
  const dir = path.resolve(options.out ?? path.join(ROOT, "qianxing", "out", "foundation-l2-derive", String(options.mapId ?? "map") + "-" + stamp()));
  const doc = await deriveSimulatorSave({
    gilPath: options.gil,
    playerId: options.playerId,
    mapId: options.mapId,
    outDir: dir,
    canvasId: options.canvasId,
    rootId: options.rootId,
    instanceNodeId: options.instanceNodeId,
    missingPolicy: options.missingPolicy,
  });
  if (options.json) process.stdout.write(JSON.stringify(doc, null, 2) + "\n");
  else {
    const lines = [
      "L2 派生档：" + (doc.ok ? "通过" : "未通过") + " · canvas " + options.canvasId,
      "  .gil " + String(doc.gil?.sha256 ?? "?").slice(0, 12) + " / " + String(doc.gil?.bytes ?? "?") + "B",
      "  根：" + (doc.root?.detail ?? "?") + "（roots=" + JSON.stringify(doc.root?.roots ?? null) + "）",
      "  派生：" + (doc.derived?.ok ? String(doc.derived.nodes) + " nodes" : "失败：" + doc.derived?.reason) +
        " · issues " + JSON.stringify(doc.derived?.issueCounts?.byCode ?? {}),
      "  脚本：attached " + asArray(doc.scriptInfo?.attached).length + " / mounts " + String(doc.scriptInfo?.mounts ?? 0) + " / missing " + asArray(doc.scriptInfo?.missing).length,
      "  占位白块：" + asArray(doc.placeholders).length,
      "  闸门：" + (doc.gates?.codes?.length ? doc.gates.codes.join(",") : "无红"),
      "  证据 " + String(doc.evidencePath ?? ""),
    ];
    process.stdout.write(lines.join("\n") + "\n");
  }
  if (doc.code === DERIVE_HOST_CODE) return 2;
  return doc.ok ? 0 : 1;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      process.stderr.write("foundation-l2-derive: " + (error && error.stack ? error.stack : String(error)) + "\n");
      process.exit(error && error.code === "ARGS_INVALID" ? 2 : 1);
    });
}

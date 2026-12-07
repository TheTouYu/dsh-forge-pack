#!/usr/bin/env node
// scripts/foundation/l2-ui.mjs — L2 运行时底座 · 客户端控件树 + Lua 三同步（T-20261207-08）
//
// 契约：docs/foundation/L2-CONTRACT.md §1.2（P2/P3/P5 三条装配路径）/ §2（闸门 code）/ §4（证据包）
// 主体：scripts/foundation/l2-subject.mjs（buildL2Subject() → { blueprint, expect }；唯一真源）
// 范例：scripts/foundation/verify-map.mjs（宿主调用 + 回读 + 证据/清理照抄同一套，不另造）
//
// 一条命令跑完：建图/resync → P3（容器 → 实例化 → 控件树 → 回读）→ P5（原型 → 模板 clone）
//              → P2（shapefit 直写 .gil → deepEqual/重名 skip/--force 追加）→ Lua（register/mount/三同步）
//              → 四个真实负例 → 证据 → 删临时图
//
// 用法：
//   node scripts/foundation/l2-ui.mjs                       # 建临时图 GF-F2-UI-<ts>，跑完删除
//   node scripts/foundation/l2-ui.mjs --keep                # 保留临时图给用户核验 U-L2-01
//   node scripts/foundation/l2-ui.mjs --map-id 1073741880    # 复用已有图（不建、不删；供 l2.mjs 编排）
//   node scripts/foundation/l2-ui.mjs --record experience/foundation/l2
//   node scripts/foundation/l2-ui.mjs --json                # 结构化摘要到 stdout，日志走 stderr
//   node scripts/foundation/l2-ui.mjs --max-controls 6      # 本机快速自检（与 --record 互斥）
//
// 退出码：0 断言全过（正向三步 + Lua 三同步 + 四个负例按指定 code 红）/ 1 有断言不过 / 2 环境或参数错误
//
// ── 计数口径（契约 §1 变更 2026-12-07 13:2x）──────────────────────────────────────────────
// expect.controls = 202（面板全部子控件，含模拟器专属件）
// expect.gilControls = 201（**.gil 侧只创建这些**；ClientUICursorEventAreaControl 宿主 CLI 无 create 类型）
// 交叉回读基准 = gilControls；simulatorOnly 差异写进 evidence.simulatorOnly（声明，不静默忽略）。
//
// ── 实测事实（宿主仓库 @14f8715d，2026-12-07；路径见 sources.json#hostRoot。与契约写法冲突处按实测实现并在 evidence.risks 点名）──
// 1. 语义 kind（textbox/image/custom-button/input-box/message-queue）的 --on container:<id> 只对**悬浮页容器**
//    成立：裸容器报「缺少 f503 成员列表」，有 f503 但无悬浮页 t42 归属报「不属于任何悬浮页」。
//    客户端容器树只能用 client-* kind 追加（--type client-textbox|client-image|client-button …），
//    宿主对缺 f503 的容器节点会**自动插入**成员表（ui/src/create.ts appendClientChild）。
//    ⇒ 契约 §1.2 P3 写的 --type textbox|image 与宿主不符：本脚本按 client-* 实现，负例 (a) 保留语义 kind 的红证。
// 2. create --type client-container 一次产出两套（模板组/模板节点 + 布局实例组/实例节点）；
//    随后 container instantiate 会 skipped=already-instantiated —— 要真的复制子树必须 --force。
// 3. client-* 控件 create 只接 --id/--name（几何来自 donor），几何要 update --position/--size 二次写；
//    --text 对 client-* 不可写（宿主逐字：「client-* 控件文本由容器模板定义，当前 CLI 不可写」）。
// 4. template clone 缺 --id 会静默产出 id=0 的坏模板且退出码 0 —— 只能靠回读 id===0 判红。
// 5. **退出码陷阱**：宿主打了 [error]… 之后退出码仍是 0 ⇒ 所有断言必须解析文本 + 回读，不看 exitCode。
// 6. 任何写后必须 maps:resync 收口再比 Save/Temp 双 sha（L1 契约 §1 Temp 自同步缺口）。
//
// 红线：默认 out 落 gitignored 的 qianxing/out/foundation-l2-ui/<ts>/；tracked 证据必须显式 --record，
//       且 --record 会把绝对路径脱敏成 <BeyondLocal> / <hostRoot> / 仓库相对路径。

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { HostToolError, looksLikeHostRoot, resolveHostRoot } from "../../qianxing/adapters/host-tools.mjs";
import { parseFields } from "../../qianxing/tools/vendor/qax-diff.mjs";
import { buildL2Subject } from "./l2-subject.mjs";
import {
  buildHostInfo,
  buildInitArgv,
  buildListArgv,
  buildResyncArgv,
  evaluateChecks,
  findMapEntry,
  hostCommitOf,
  makeCheck,
  makeSkip,
  makeWarn,
  mapPathCandidates,
  parseCreateOutput,
  parseInitOutput,
  parseMapsList,
  parseResyncOutput,
  readMapShas,
  relPath,
  removeTree,
  resolveSaveLocations,
  runGsts,
  sha256Of,
  stampNow,
  summarizeText,
  writeJsonFile,
} from "./verify-map.mjs";

export const L2UI_SCHEMA_VERSION = 1;
export const L2UI_EVIDENCE_KIND = "foundation-l2-ui-evidence";
/** 临时图名前缀（L1 纪律：只删自己建的图，前缀即闸门）。 */
export const UI_MAP_PREFIX = "GF-F2-UI-";
export const SPEC_PATH = "scripts/foundation/l2-subject.mjs";
export const LUA_SOURCE_PATH = "qianxing/lua/l2-subject.lua";
export const LUA_SCRIPT_NAME = "l2-subject";
export const LUA_SCRIPT_REMOTE_PATH = "lua/l2-subject.lua";
export const SHAPEFIT_FIXTURE = "qianxing/shapefit/fixtures/gia/container-node-oracle.gia";
export const SHAPEFIT_IMPORT = "qianxing/shapefit/import.mjs";
export const DEFAULT_OUT_ROOT = path.join("qianxing", "out", "foundation-l2-ui");
export const DEFAULT_RECORD_DIR = path.join("experience", "foundation", "l2");
export const USER_EVIDENCE = "experience/foundation/user-evidence/U-L2-01/";
/** 编辑器默认布局名（ID 由回读解析，不硬编码）。 */
export const DEFAULT_LAYOUT_NAME = "默认布局";
export const TEMPLATE_BASELINE = 3;
/** 宿主 CLI 没有 create 类型的控件（只存在于模拟器产物；差异必须显式声明）。 */
export const SIMULATOR_ONLY_TYPES = Object.freeze(["ClientUICursorEventAreaControl"]);

/** 契约 §2 闸门 code（只列本脚本会判的；图/渲染/交互档属 T-09 / T-14）。 */
export const L2UI_CODES = {
  CONTAINER_CREATE_FAILED: "E_L2_CONTAINER_CREATE_FAILED",
  BARE_CONTAINER_APPEND: "E_L2_BARE_CONTAINER_APPEND",
  INSTANCE_MISSING: "E_L2_INSTANCE_MISSING",
  TEMPLATE_COUNT_LOW: "E_L2_TEMPLATE_COUNT_LOW",
  TREE_COUNT_MISMATCH: "E_L2_TREE_COUNT_MISMATCH",
  /** 控件建出来了但几何 ≠ 规格（全是宿主默认 (500,700)/100×40 ⇒ 编辑器里叠成一坨）。 */
  GEOMETRY_MISMATCH: "E_L2_GEOMETRY_MISMATCH",
  LUA_SYNC_MISMATCH: "E_L2_LUA_SYNC_MISMATCH",
  MOUNT_UNPAIRED: "E_L2_MOUNT_UNPAIRED",
  CLEANUP_FAILED: "E_L2_CLEANUP_FAILED",
  /** L1 契约同名闸门：Save/Temp 不同源（写命令有 Temp 自同步缺口）。 */
  TEMP_SAVE_MISMATCH: "E_TEMP_SAVE_MISMATCH",
  READBACK_MISSING: "E_MAP_READBACK_MISSING",
};

/** P5 三个原型（tetris 配方 cell/stext/hit 的最小等价：文本框 / 图片 / 按钮）。 */
export const PROTOTYPES = Object.freeze([
  { name: "l2-proto-text", type: "client-textbox" },
  { name: "l2-proto-image", type: "client-image" },
  { name: "l2-proto-button", type: "client-button" },
]);

/** 主体控件类型 → 宿主 client-* kind（实测可追加面；见文件头事实 1）。 */
export const CLIENT_KIND_BY_CONTROL_TYPE = Object.freeze({
  ClientUITextBoxControl: "client-textbox",
  ClientUIImageControl: "client-image",
  ClientUIContainerControl: "client-container",
});

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

// ============================ 纯函数：名字 / 配置 ============================

export function uiMapName(stamp) {
  return UI_MAP_PREFIX + String(stamp);
}

export function isUiMapName(name) {
  return typeof name === "string" && name.startsWith(UI_MAP_PREFIX) && name.length > UI_MAP_PREFIX.length + 5;
}

export function assertUiMapName(name) {
  if (!isUiMapName(name)) {
    throw new Error("拒绝操作非 " + UI_MAP_PREFIX + " 临时图：" + JSON.stringify(name ?? null));
  }
  return true;
}

/** 每图项目配置（tetris 配方第 1 步）：inject.mapId 指向本图，写命令的 writeBack 才会 resync Temp。 */
export function buildUiConfigSource({ playerId, region, mapId }) {
  const inject = [];
  if (region) inject.push('gameRegion: "' + region + '"');
  if (Number.isSafeInteger(playerId)) inject.push("playerId: " + playerId);
  if (Number.isSafeInteger(mapId) && mapId > 0) inject.push("mapId: " + mapId);
  return (
    "// 由 scripts/foundation/l2-ui.mjs 生成（L2 临时图写盘用；勿手工维护）\n" +
    "export default { inject: { " + inject.join(", ") + " } };\n"
  );
}

export function writeUiConfig({ outDir, playerId, region, mapId }) {
  mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, "gsts.l2ui.config.mjs");
  writeFileSync(file, buildUiConfigSource({ playerId, region, mapId }));
  return file;
}

/**
 * 从蓝图里选 .gil 侧要创建的控件（跳过模拟器专属类型）。
 * 返回 { creatable, skipped, unsupported }；creatable 保持蓝图 children 的原始顺序（z 语义靠它）。
 */
export function selectCreatableControls(children, { simulatorOnlyTypes = SIMULATOR_ONLY_TYPES, typeMap = CLIENT_KIND_BY_CONTROL_TYPE } = {}) {
  const skipTypes = new Set(simulatorOnlyTypes);
  const creatable = [];
  const skipped = [];
  const unsupported = [];
  for (const control of Array.isArray(children) ? children : []) {
    const base = {
      id: control.id,
      name: control.name,
      type: control.type,
      position: [Number(control.props?.position?.x ?? 0), Number(control.props?.position?.y ?? 0)],
      size: [Number(control.props?.size?.x ?? 0), Number(control.props?.size?.y ?? 0)],
    };
    if (skipTypes.has(control.type)) {
      skipped.push({ id: control.id, name: control.name, type: control.type });
      continue;
    }
    const kind = typeMap[control.type] ?? null;
    if (!kind) {
      unsupported.push({ id: control.id, name: control.name, type: control.type });
      continue;
    }
    creatable.push({ ...base, kind });
  }
  return { creatable, skipped, unsupported };
}

// ============================ 纯函数：宿主 argv ============================
// 坑（verify-map 实测）：--config 必须在子命令**前面**，宿主从 program.opts() 读全局 --config。

export function uiArgv(configPath, rest) {
  return ["--config", String(configPath), ...rest];
}

export function buildCreateMapArgv({ configPath, name }) {
  return uiArgv(configPath, ["maps:create", "--name", String(name)]);
}

export function buildTreeArgv({ configPath, gilPath }) {
  return uiArgv(configPath, ["assets:ui", "list", "--gil", String(gilPath), "--tree", "--format", "json"]);
}

export function buildFlatArgv({ configPath, gilPath }) {
  return uiArgv(configPath, ["assets:ui", "list", "--gil", String(gilPath), "--flat", "--format", "json"]);
}

export function buildContainerCreateArgv({ configPath, gilPath, layoutId, name }) {
  return uiArgv(configPath, [
    "assets:ui", "create",
    "--type", "client-container",
    "--on", "layout:" + layoutId,
    "--name", String(name),
    "--gil", String(gilPath),
    "--write", "--yes", "--format", "json",
  ]);
}

/** 客户端控件追加（--type client-*；kind ∈ client-textbox|client-image|client-button）。 */
export function buildClientControlArgv({ configPath, gilPath, kind, containerId, name }) {
  return uiArgv(configPath, [
    "assets:ui", "create",
    "--type", String(kind),
    "--on", "container:" + containerId,
    "--name", String(name),
    "--gil", String(gilPath),
    "--write", "--yes", "--format", "json",
  ]);
}

/** 语义 kind 追加（负例 (a)：裸容器必须红；不给 --write，失败即无副作用）。 */
export function buildSemanticControlArgv({ configPath, gilPath, kind, containerId, name }) {
  return uiArgv(configPath, [
    "assets:ui", "create",
    "--type", String(kind),
    "--on", "container:" + containerId,
    "--name", String(name),
    "--gil", String(gilPath),
  ]);
}

export function buildGeometryArgv({ configPath, gilPath, controlId, position, size }) {
  return uiArgv(configPath, [
    "assets:ui", "update", String(controlId),
    "--position", position[0] + "," + position[1],
    "--size", size[0] + "," + size[1],
    "--gil", String(gilPath),
    "--write", "--format", "json",
  ]);
}

export function buildTemplateListArgv({ configPath, gilPath }) {
  return uiArgv(configPath, ["assets:ui", "template", "list", "--gil", String(gilPath), "--format", "json"]);
}

export function buildTemplateCloneArgv({ configPath, gilPath, sourceId, id, name, topLevel = true }) {
  const argv = ["assets:ui", "template", "clone", String(sourceId), "--gil", String(gilPath), "--name", String(name)];
  if (id !== undefined && id !== null) argv.push("--id", String(id));
  if (topLevel) argv.push("--top-level");
  argv.push("--write", "--yes", "--format", "json");
  return uiArgv(configPath, argv);
}

export function buildDiscoverArgv({ configPath, gilPath }) {
  return uiArgv(configPath, ["assets:ui", "container", "discover", "--gil", String(gilPath), "--format", "json"]);
}

export function buildInstantiateArgv({ configPath, gilPath, containerId, layoutId, systemDonor, force }) {
  const argv = [
    "assets:ui", "container", "instantiate",
    "--container", String(containerId),
    "--layout", String(layoutId),
    "--gil", String(gilPath),
  ];
  if (systemDonor) argv.push("--system-donor", String(systemDonor));
  if (force) argv.push("--force");
  argv.push("--write", "--yes", "--format", "json");
  return uiArgv(configPath, argv);
}

export function buildScriptRegisterArgv({ configPath, mapId, name, remotePath, sourceFile }) {
  return uiArgv(configPath, [
    "assets:scripts", "register",
    "--name", String(name),
    "--path", String(remotePath),
    "--source-file", String(sourceFile),
    "--map-id", String(mapId),
    "--write", "--format", "json",
  ]);
}

export function buildScriptUpdateArgv({ configPath, mapId, name, sourceFile }) {
  return uiArgv(configPath, [
    "assets:scripts", "update",
    "--name", String(name),
    "--source-file", String(sourceFile),
    "--map-id", String(mapId),
    "--write", "--format", "json",
  ]);
}

/** 副本上用：register 到显式 .gil（不碰本图 Temp）。 */
export function buildScriptRegisterToGilArgv({ configPath, name, remotePath, sourceFile, gilPath }) {
  return uiArgv(configPath, [
    "assets:scripts", "register",
    "--name", String(name),
    "--path", String(remotePath),
    "--source-file", String(sourceFile),
    "--gil", String(gilPath),
    "--write", "--format", "json",
  ]);
}

/** 副本上用：只写内联 + external，不 resync（负例 (d)）。 */
export function buildScriptUpdateToGilArgv({ configPath, name, sourceFile, gilPath }) {
  return uiArgv(configPath, [
    "assets:scripts", "update",
    "--name", String(name),
    "--source-file", String(sourceFile),
    "--gil", String(gilPath),
    "--write", "--format", "json",
  ]);
}

export function buildScriptListArgv({ configPath, mapId }) {
  return uiArgv(configPath, ["assets:scripts", "list", "--map-id", String(mapId), "--format", "json"]);
}

export function buildScriptMountsArgv({ configPath, mapId }) {
  return uiArgv(configPath, ["assets:scripts", "mounts", "--map-id", String(mapId), "--format", "json"]);
}

export function buildScriptMountsGilArgv({ configPath, gilPath }) {
  return uiArgv(configPath, ["assets:scripts", "mounts", "--gil", String(gilPath), "--format", "json"]);
}

export function buildScriptMountArgv({ configPath, mapId, hostId, scriptGuid }) {
  return uiArgv(configPath, [
    "assets:scripts", "mount",
    "--host", String(hostId),
    "--script", String(scriptGuid),
    "--map-id", String(mapId),
    "--write", "--format", "json",
  ]);
}

// ============================ 纯函数：stdout 解析 ============================
// 帧格式逐字对宿主源码（assets_ui.ts / assets_ui_container.ts / assets_scripts.ts）核实；
// --format json 时摘要走 stdout、日志走 stderr，故这里只吃 stdout。

function parseStableJson(stdout, what) {
  const text = String(stdout ?? "").trim();
  if (!text) return { ok: false, error: what + " 输出为空" };
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: what + " 输出不是 JSON（前 200 字：" + summarizeText(text, 200) + "）" };
  }
  if (!json || typeof json !== "object") return { ok: false, error: what + " 输出不是对象" };
  return { ok: true, json };
}

/** 从混合输出里取第一个 JSON 对象（import.mjs 会先打 JSON 再打 "written <path>"）。 */
export function parseFirstJsonObject(stdout) {
  const text = String(stdout ?? "");
  const start = text.indexOf("{");
  if (start < 0) return { ok: false, error: "输出里没有 JSON 对象" };
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        const slice = text.slice(start, i + 1);
        try {
          return { ok: true, json: JSON.parse(slice) };
        } catch (error) {
          return { ok: false, error: "JSON 解析失败：" + (error && error.message ? error.message : String(error)) };
        }
      }
    }
  }
  return { ok: false, error: "JSON 不完整（未闭合）" };
}

/** assets:ui create --type client-container → 四件套（组/节点 × 模板/实例）。 */
export function parseContainerCreate(stdout) {
  const parsed = parseStableJson(stdout, "client-container create");
  if (!parsed.ok) return parsed;
  const json = parsed.json;
  const ids = {
    containerId: Number(json.containerId),
    childId: Number(json.childId),
    templateGroupId: Number(json.templateGroupId),
    templateChildId: Number(json.templateChildId),
  };
  const bad = Object.entries(ids).filter(([, value]) => !Number.isSafeInteger(value) || value <= 0);
  if (bad.length > 0) {
    return { ok: false, error: "client-container create 缺 id：" + bad.map(([key]) => key).join(","), raw: json };
  }
  return { ok: true, ...ids, writePerformed: json.writePerformed === true, kind: json.kind ?? null };
}

/** assets:ui create --type client-* → newId/parentId。 */
export function parseClientControlCreate(stdout) {
  const parsed = parseStableJson(stdout, "client control create");
  if (!parsed.ok) return parsed;
  const newId = Number(parsed.json.newId);
  if (!Number.isSafeInteger(newId) || newId <= 0) return { ok: false, error: "client control create 缺 newId", raw: parsed.json };
  return {
    ok: true,
    newId,
    parentId: Number.isSafeInteger(Number(parsed.json.parentId)) ? Number(parsed.json.parentId) : null,
    kindOf: parsed.json.kindOf ?? parsed.json.kind ?? null,
    writePerformed: parsed.json.writePerformed === true,
  };
}

/** assets:ui list --tree --format json → {tree, flat, sourceSha256}。 */
export function parseUiTree(stdout) {
  const parsed = parseStableJson(stdout, "ui list --tree");
  if (!parsed.ok) return { ...parsed, tree: [], flat: [] };
  const json = parsed.json;
  if (!Array.isArray(json.tree) || !Array.isArray(json.flat)) {
    return { ok: false, error: "ui list 输出缺 tree/flat 数组", tree: [], flat: [] };
  }
  return {
    ok: true,
    tree: json.tree,
    flat: json.flat,
    sourceSha256: typeof json.sourceSha256 === "string" ? json.sourceSha256 : null,
    recordSetHash: typeof json.recordSetHash === "string" ? json.recordSetHash : null,
  };
}

/** 深度优先展开概念树 → [{id, kind, name, parentId, depth, path}]（id 可能是 "未归属" 这类字符串锚）。 */
export function flattenUiTree(tree) {
  const out = [];
  const walk = (node, parentId, depth) => {
    if (!node || typeof node !== "object") return;
    out.push({
      id: node.id,
      kind: node.kind ?? null,
      name: typeof node.name === "string" ? node.name : null,
      parentId,
      depth,
      path: typeof node.path === "string" ? node.path : null,
    });
    for (const child of Array.isArray(node.children) ? node.children : []) walk(child, node.id, depth + 1);
  };
  for (const node of Array.isArray(tree) ? tree : []) walk(node, null, 0);
  return out;
}

/**
 * 几何判定纯函数（D-029 回归用）：比对「规格条目」与「.gil 回读节点」的 position/size。
 * 宿主默认几何是 (500,700)/100×40 —— 不写几何时 201 个控件全一样，这条就是抓它的闸门。
 */
export function evaluateGeometry(entries, flatNodes) {
  const byId = new Map((Array.isArray(flatNodes) ? flatNodes : []).map((node) => [node.id, node]));
  const mismatches = [];
  const positions = [];
  for (const entry of entries) {
    const node = byId.get(entry.id);
    const geo = node && node.geometry ? node.geometry : null;
    const pos = geo && Array.isArray(geo.position) ? geo.position : null;
    const size = geo && Array.isArray(geo.size) ? geo.size : null;
    // creatable 的 position/size 是 [x, y] 数组（selectCreatableControls 的光栅化），不是 {x,y}
    const wantPos = [Math.round(entry.position[0]), Math.round(entry.position[1])];
    const wantSize = [Math.round(entry.size[0]), Math.round(entry.size[1])];
    if (!node || !geo || !pos || !size) {
      mismatches.push({ id: entry.id, name: entry.name, reason: "回读缺几何", want: { position: wantPos, size: wantSize } });
      positions.push("missing");
      continue;
    }
    const gotPos = [Math.round(pos[0]), Math.round(pos[1])];
    const gotSize = [Math.round(size[0]), Math.round(size[1])];
    positions.push(gotPos.join(","));
    if (gotPos[0] !== wantPos[0] || gotPos[1] !== wantPos[1] || gotSize[0] !== wantSize[0] || gotSize[1] !== wantSize[1]) {
      mismatches.push({ id: entry.id, name: entry.name, want: { position: wantPos, size: wantSize }, got: { position: gotPos, size: gotSize } });
    }
  }
  return {
    checked: entries.length,
    mismatchCount: mismatches.length,
    mismatches: mismatches.slice(0, 8),
    distinctPositions: new Set(positions).size,
  };
}

/** 带几何的扁平化（几何断言专用；flattenUiTree 故意只留结构字段，别混用）。 */
export function flattenUiTreeGeometry(tree) {
  const out = [];
  const walk = (node, depth) => {
    if (!node || typeof node !== "object") return;
    out.push({
      id: node.id,
      name: typeof node.name === "string" ? node.name : null,
      kind: node.kind ?? null,
      depth,
      geometry: node.geometry && typeof node.geometry === "object" ? node.geometry : null,
      props: node.props ?? null,
    });
    for (const child of Array.isArray(node.children) ? node.children : []) walk(child, depth + 1);
  };
  for (const node of Array.isArray(tree) ? tree : []) walk(node, 0);
  return out;
}

export function findUiNode(nodes, id) {
  const want = String(id);
  return (Array.isArray(nodes) ? nodes : []).find((node) => String(node && node.id) === want) ?? null;
}

/** 某节点的全部后代（不含自己；按树序，用 depth 截断）。 */
export function subtreeOf(nodes, rootId) {
  const list = Array.isArray(nodes) ? nodes : [];
  const root = findUiNode(list, rootId);
  if (!root) return [];
  const start = list.indexOf(root);
  const out = [];
  for (let i = start + 1; i < list.length; i += 1) {
    if (list[i].depth <= root.depth) break;
    out.push(list[i]);
  }
  return out;
}

export function directChildrenOf(nodes, rootId) {
  const root = findUiNode(nodes, rootId);
  if (!root) return [];
  return subtreeOf(nodes, rootId).filter((node) => node.depth === root.depth + 1);
}

/** 默认布局 id：按名字找（maps:init 后恒为 1073741825，但不硬编码）。 */
export function findLayoutId(tree) {
  const nodes = flattenUiTree(tree);
  const byName = nodes.find((node) => node.kind === "layout" && node.name === DEFAULT_LAYOUT_NAME);
  if (byName) return { ok: true, layoutId: Number(byName.id) };
  const first = nodes.find((node) => node.kind === "layout");
  if (first) return { ok: true, layoutId: Number(first.id), nameFallback: true };
  return { ok: false, error: "回读里没有布局记录（kind=layout）" };
}

/** 控件树判据：实例节点下 spec 名字集合与数量（契约 §2 E_L2_TREE_COUNT_MISMATCH）。 */
export function judgeControlTree({ nodes, rootId, specNames }) {
  const expected = Array.isArray(specNames) ? specNames : [];
  const under = subtreeOf(nodes, rootId);
  const counts = new Map();
  for (const node of under) {
    if (typeof node.name !== "string") continue;
    counts.set(node.name, (counts.get(node.name) ?? 0) + 1);
  }
  const missing = [];
  const duplicated = [];
  for (const name of expected) {
    const count = counts.get(name) ?? 0;
    if (count === 0) missing.push(name);
    else if (count > 1) duplicated.push({ name, count });
  }
  const specSet = new Set(expected);
  const names = [...specSet].filter((name) => (counts.get(name) ?? 0) > 0).sort();
  const extraNames = [...counts.keys()].filter((name) => !specSet.has(name)).sort();
  return {
    ok: missing.length === 0 && duplicated.length === 0 && names.length === expected.length && expected.length > 0,
    expected: expected.length,
    count: expected.length - missing.length,
    names,
    missing,
    duplicated,
    extraNames,
    descendants: under.length,
  };
}

/** container discover --format json → 模板/实例清单。 */
export function parseDiscover(stdout) {
  const parsed = parseStableJson(stdout, "container discover");
  if (!parsed.ok) return parsed;
  const json = parsed.json;
  return {
    ok: true,
    templateCount: Number(json.templateCount ?? (Array.isArray(json.templates) ? json.templates.length : 0)),
    instanceCount: Number(json.instanceCount ?? (Array.isArray(json.instances) ? json.instances.length : 0)),
    templates: Array.isArray(json.templates) ? json.templates : [],
    instances: Array.isArray(json.instances) ? json.instances : [],
    standaloneTemplateNodes: Array.isArray(json.standaloneTemplateNodes) ? json.standaloneTemplateNodes : [],
    sourceSha256: typeof json.sourceSha256 === "string" ? json.sourceSha256 : null,
  };
}

/** 容器组 → 模板节点/实例节点（discover 回读；instantiate skip 时兜底）。 */
export function containerPieces(discover, { templateGroupId }) {
  const templates = Array.isArray(discover && discover.templates) ? discover.templates : [];
  const instances = Array.isArray(discover && discover.instances) ? discover.instances : [];
  const template = templates.find((item) => Number(item.groupId) === Number(templateGroupId)) ?? null;
  const instance = instances.find((item) => Number(item.templateGroupId) === Number(templateGroupId)) ?? null;
  const templateNodes = template && Array.isArray(template.nodeIds) ? template.nodeIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0) : [];
  const instanceNodes = instance && Array.isArray(instance.nodeIds) ? instance.nodeIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0) : [];
  return {
    ok: Boolean(template) && templateNodes.length > 0,
    templateGroupId: Number(templateGroupId),
    templateNodeId: templateNodes[0] ?? 0,
    instanceGroupId: instance ? Number(instance.groupId) : 0,
    instanceNodeId: instanceNodes[0] ?? 0,
    instanceChildCount: instance ? Number(instance.childCount ?? 0) : 0,
    templateChildCount: template ? Number(template.childCount ?? 0) : 0,
  };
}

/** 从 discover 回读里挑某模板组的实例节点（跳过 instantiate 时用）。 */
export function instanceNodeOf(discover, { templateGroupId }) {
  const pieces = containerPieces(discover, { templateGroupId });
  if (pieces.instanceNodeId > 0) {
    return { ok: true, nodeId: pieces.instanceNodeId, groupId: pieces.instanceGroupId, childCount: pieces.instanceChildCount, templateGroupId: pieces.templateGroupId };
  }
  const instances = Array.isArray(discover && discover.instances) ? discover.instances : [];
  for (const item of instances) {
    const nodeIds = Array.isArray(item.nodeIds) ? item.nodeIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0) : [];
    if (nodeIds.length > 0) {
      return { ok: true, nodeId: nodeIds[0], groupId: Number(item.groupId), childCount: Number(item.childCount ?? 0), templateGroupId: Number(item.templateGroupId) };
    }
  }
  return { ok: false, error: "discover 里没有带节点的实例（布局实例节点缺失）" };
}

/** container instantiate --format json → created[]（skipped / instanceNodeId / selfCheck）。 */
export function parseInstantiate(stdout) {
  const parsed = parseStableJson(stdout, "container instantiate");
  if (!parsed.ok) return parsed;
  const json = parsed.json;
  const created = Array.isArray(json.created) ? json.created : [];
  const roots = json.systemRoots && json.systemRoots.present ? json.systemRoots.present : null;
  return {
    ok: true,
    layoutId: Number(json.layoutId),
    systemRoots: roots ? { rootId: Number(roots.rootId), prototypeRootId: Number(roots.prototypeRootId), missing: Array.isArray(roots.missing) ? roots.missing : [] } : null,
    created: created.map((item) => ({
      templateGroupId: Number(item.templateGroupId),
      instanceGroupId: Number(item.instanceGroupId),
      instanceNodeId: Number(item.instanceNodeId ?? 0),
      childCount: Number(item.childCount ?? 0),
      copiedRecords: Number(item.copiedRecords ?? 0),
      selfCheck: item.selfCheck ?? null,
      skipped: item.skipped ?? null,
    })),
    candidateSha256: typeof json.candidateSha256 === "string" ? json.candidateSha256 : null,
    writePerformed: json.writePerformed === true,
  };
}

/** ui template list --format json → 模板清单。 */
export function parseTemplateList(stdout) {
  const parsed = parseStableJson(stdout, "template list");
  if (!parsed.ok) return parsed;
  const templates = Array.isArray(parsed.json.templates) ? parsed.json.templates : [];
  return {
    ok: true,
    templates: templates.map((item) => ({
      id: Number(item.id),
      name: typeof item.name === "string" ? item.name : null,
      category: item.category ?? null,
      layoutId: Number(item.layoutId ?? 0),
    })),
  };
}

/**
 * 模板判据（契约 §2 E_L2_TEMPLATE_COUNT_LOW + 已知坑「缺 --id 出 id=0 坏模板」）：
 * - found：期望名字里 id>0 的命中
 * - badIds：全表 id<=0 的记录（坏模板，任何一条都说明 clone 缺 --id）
 * - missing：期望名字没有 id>0 记录
 */
export function judgeTemplates({ templates, expectedNames }) {
  const list = Array.isArray(templates) ? templates : [];
  const expected = Array.isArray(expectedNames) ? expectedNames : [];
  const badIds = list.filter((item) => !Number.isSafeInteger(item.id) || item.id <= 0).map((item) => ({ id: item.id, name: item.name }));
  const found = [];
  const missing = [];
  for (const name of expected) {
    const hit = list.find((item) => item.name === name && Number.isSafeInteger(item.id) && item.id > 0);
    if (hit) found.push({ name, id: hit.id });
    else missing.push(name);
  }
  return {
    ok: missing.length === 0 && badIds.length === 0 && found.length >= expected.length && expected.length > 0,
    count: found.length,
    found,
    missing,
    badIds,
    templateIds: found.map((item) => item.id),
  };
}

/** assets:scripts register/update --format json → guid/外部文件路径。 */
export function parseScriptRegister(stdout) {
  const parsed = parseStableJson(stdout, "assets:scripts register");
  if (!parsed.ok) return parsed;
  const json = parsed.json;
  const entry = json.entry ?? {};
  const guid = Number(entry.guid);
  if (!Number.isSafeInteger(guid) || guid <= 0) return { ok: false, error: "register 缺 entry.guid", raw: json };
  return {
    ok: true,
    guid,
    name: entry.name ?? null,
    filePath: entry.filePath ?? null,
    sourceBytes: Number(entry.sourceBytes ?? 0),
    externalPath: typeof json.externalPath === "string" ? json.externalPath : null,
    tempSync: typeof json.tempSync === "string" ? json.tempSync : null,
    candidateSha256: typeof json.candidateSha256 === "string" ? json.candidateSha256 : null,
    dedupApplied: json.dedupApplied === true,
    writePerformed: json.writePerformed === true,
  };
}

/** assets:scripts list --format json → 登记表条目。 */
export function parseScriptList(stdout) {
  const parsed = parseStableJson(stdout, "assets:scripts list");
  if (!parsed.ok) return parsed;
  const entries = Array.isArray(parsed.json.entries) ? parsed.json.entries : [];
  return {
    ok: true,
    count: Number(parsed.json.count ?? entries.length),
    entries: entries.map((item) => ({ guid: Number(item.guid), name: item.name ?? null, filePath: item.filePath ?? null })),
  };
}

/** assets:scripts mounts --format json → 挂载清单。 */
export function parseScriptMounts(stdout) {
  const parsed = parseStableJson(stdout, "assets:scripts mounts");
  if (!parsed.ok) return parsed;
  const mounts = Array.isArray(parsed.json.mounts) ? parsed.json.mounts : [];
  return {
    ok: true,
    count: Number(parsed.json.count ?? mounts.length),
    mounts: mounts.map((item) => ({
      hostGuid: Number(item.hostGuid),
      hostName: item.hostName ?? null,
      scriptGuid: Number(item.scriptGuid),
      scriptName: item.scriptName ?? null,
    })),
  };
}

/** assets:scripts mount --format json → 摘要。 */
export function parseScriptMount(stdout) {
  const parsed = parseStableJson(stdout, "assets:scripts mount");
  if (!parsed.ok) return parsed;
  const json = parsed.json;
  return {
    ok: true,
    hostGuid: Number(json.hostGuid),
    scriptGuid: Number(json.scriptGuid),
    candidateSha256: typeof json.candidateSha256 === "string" ? json.candidateSha256 : null,
    writePerformed: json.writePerformed === true,
  };
}

// ============================ 纯函数：.gil 内联 Lua 提取 ============================
// wire 结构（宿主 gil_scripts.ts）：顶层 f50 → 容器{f1 wrapper × N, f2:1} → 条目{f1 guid,f2 name,f3 path,f5 source}；
// 另留旧三层（f50 → wrap → f50 → 容器）回退，与宿主读取口径一致。

function textOf(field) {
  if (!field || field.wire !== 2 || !field.value) return null;
  try {
    return Buffer.from(field.value).toString("utf8");
  } catch {
    return null;
  }
}

function entriesOfContainer(fields) {
  const out = [];
  for (const wrapper of fields) {
    if (wrapper.no !== 1 || wrapper.wire !== 2) continue;
    const entry = parseFields(wrapper.value);
    if (!entry) continue;
    const guidField = entry.find((f) => f.no === 1 && f.wire === 0);
    const sourceField = entry.find((f) => f.no === 5 && f.wire === 2);
    out.push({
      guid: guidField ? Number(guidField.value) : null,
      name: textOf(entry.find((f) => f.no === 2 && f.wire === 2)),
      filePath: textOf(entry.find((f) => f.no === 3 && f.wire === 2)),
      source: sourceField && sourceField.value ? Buffer.from(sourceField.value) : null,
    });
  }
  return out;
}

/** 从 .gil 字节里抽脚本登记表（内联 f5 source 原文；无 f5 时 source=null）。 */
export function extractScriptEntries(gilBytes) {
  const bytes = Buffer.from(gilBytes ?? Buffer.alloc(0));
  if (bytes.length < 24) return [];
  const payload = bytes.subarray(20, bytes.length - 4);
  let top;
  try {
    top = parseFields(payload);
  } catch {
    return [];
  }
  if (!top) return [];
  const out = [];
  for (const registry of top.filter((field) => field.no === 50 && field.wire === 2)) {
    const container = parseFields(registry.value);
    if (!container) continue;
    const direct = entriesOfContainer(container);
    if (direct.length > 0) {
      out.push(...direct);
      continue;
    }
    for (const nested of container.filter((field) => field.no === 50 && field.wire === 2)) {
      const inner = parseFields(nested.value);
      if (inner) out.push(...entriesOfContainer(inner));
    }
  }
  return out;
}

export function stripUtf8Bom(buffer) {
  const bytes = Buffer.from(buffer ?? Buffer.alloc(0));
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
}

export function sha256OfBuffer(buffer) {
  return createHash("sha256").update(Buffer.from(buffer ?? Buffer.alloc(0))).digest("hex");
}

/**
 * 三同步判据（契约 §2 E_L2_LUA_SYNC_MISMATCH）：inline(f5) == external（去 BOM）== Temp 内联。
 * 任一处缺失或三家不等 → 红，并点名哪一段不同。
 */
export function judgeLuaSync({ inlineSha, externalSha, tempSha }) {
  const legs = { inline: inlineSha ?? null, external: externalSha ?? null, temp: tempSha ?? null };
  const missing = Object.entries(legs).filter(([, value]) => typeof value !== "string" || value.length === 0).map(([key]) => key);
  if (missing.length > 0) {
    return { ok: false, code: L2UI_CODES.LUA_SYNC_MISMATCH, legs, missing, detail: "三同步缺读数：" + missing.join(",") };
  }
  const differ = [];
  if (legs.external !== legs.inline) differ.push("external≠inline");
  if (legs.temp !== legs.inline) differ.push("temp≠inline");
  if (differ.length > 0) {
    return {
      ok: false,
      code: L2UI_CODES.LUA_SYNC_MISMATCH,
      legs,
      missing: [],
      detail: "三同步不一致：" + differ.join(" · ") + "（inline=" + legs.inline.slice(0, 12) + " external=" + legs.external.slice(0, 12) + " temp=" + legs.temp.slice(0, 12) + "）",
    };
  }
  return { ok: true, code: null, legs, missing: [], detail: "inline = external = temp，sha=" + legs.inline.slice(0, 12) };
}

/**
 * register/mount 成对判据（契约 §2 E_L2_MOUNT_UNPAIRED）：
 * 有 host 必有已登记 script；有登记 script 必有挂载（反向亦然）。
 */
export function judgeMountPairs({ entries, mounts }) {
  const list = Array.isArray(entries) ? entries : [];
  const mounted = Array.isArray(mounts) ? mounts : [];
  const scriptGuids = new Set(list.map((entry) => Number(entry.guid)).filter((guid) => Number.isSafeInteger(guid) && guid > 0));
  const mountedScriptGuids = new Set(mounted.map((item) => Number(item.scriptGuid)).filter((guid) => Number.isSafeInteger(guid) && guid > 0));
  const orphanScripts = list
    .filter((entry) => Number.isSafeInteger(Number(entry.guid)) && Number(entry.guid) > 0 && !mountedScriptGuids.has(Number(entry.guid)))
    .map((entry) => ({ guid: Number(entry.guid), name: entry.name ?? null }));
  const danglingMounts = mounted
    .filter((item) => !scriptGuids.has(Number(item.scriptGuid)))
    .map((item) => ({ hostGuid: Number(item.hostGuid), scriptGuid: Number(item.scriptGuid), scriptName: item.scriptName ?? null }));
  const badHosts = mounted
    .filter((item) => !Number.isSafeInteger(Number(item.hostGuid)) || Number(item.hostGuid) <= 0)
    .map((item) => item.hostGuid);
  return {
    ok: list.length > 0 && orphanScripts.length === 0 && danglingMounts.length === 0 && badHosts.length === 0,
    entries: list.length,
    mounts: mounted.length,
    orphanScripts,
    danglingMounts,
    badHosts,
  };
}

/** 指定脚本是否挂在指定 host 上。 */
export function judgeMountOn({ mounts, hostId, scriptGuid }) {
  const list = Array.isArray(mounts) ? mounts : [];
  const hit = list.find((item) => Number(item.scriptGuid) === Number(scriptGuid) && Number(item.hostGuid) === Number(hostId));
  return {
    ok: Boolean(hit),
    detail: hit ? "script " + scriptGuid + " 挂在 host " + hostId : "找不到 host=" + hostId + " script=" + scriptGuid + " 的挂载",
  };
}

/**
 * 裸容器追加负例判据（契约 §2 E_L2_BARE_CONTAINER_APPEND）：
 * 语义 kind 追加到**没有 f503 成员表**的容器节点必须被宿主拒；出现 newId= 就是假绿。
 */
export function judgeBareContainerAppend(run) {
  const stdout = String((run && run.stdout) || "");
  const stderr = String((run && run.stderr) || "");
  const text = stdout + "\n" + stderr;
  const refused = /缺少\s*f503|不属于任何悬浮页|不是客户端容器|不是悬浮页容器/.test(text);
  const producedId = /(^|\n)newId=\d+/.test(stdout);
  const previewOnly = /preview only/.test(stdout);
  const pass = refused && !producedId;
  return {
    pass,
    refused,
    producedId,
    previewOnly,
    exitCode: run && typeof run.exitCode === "number" ? run.exitCode : null,
    hostError: (text.match(/\[error\][^\r\n]*/) ?? [null])[0],
    detail: pass
      ? "宿主按 f503/悬浮页判据拒绝追加（逐字见 hostError）"
      : producedId
        ? "宿主真的建出了 newId=" + (stdout.match(/newId=(\d+)/) ?? [])[1] + "：裸容器追加未被拦住（假绿）"
        : "宿主报错形态不符合 f503/悬浮页判据：" + summarizeText(text, 200),
  };
}

/**
 * 绝对路径兜底清洗：把任何「盘符 + 分隔符」开头的路径片段换成 <absPath>。
 * 为什么需要：宿主 stdout 摘要会被 summarizeText 截断，截断点常落在路径中间（"C:\Users\Admin…"），
 * 具体前缀规则匹配不到；兜底正则保证 tracked 证据不残留机器路径。
 */
export function scrubAbsolutePaths(text) {
  if (typeof text !== "string") return text;
  // 不用正则：盘符 / 分隔符 / 终止符全部按字符码判（源码里不必出现任何反斜杠字面量）。
  // 终止符字符码：空格 TAB CR LF 引号 尖括号 竖线 星号 问号 逗号 分号 右括号 右方括号 右花括号
  const STOP_CODES = [32, 9, 13, 10, 34, 39, 60, 62, 124, 42, 63, 44, 59, 41, 93, 125];
  const COLON = 58;
  const BACKSLASH = 92;
  const SLASH = 47;
  const isAsciiLetter = (code) => (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  let out = "";
  let i = 0;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (isAsciiLetter(code) && text.charCodeAt(i + 1) === COLON) {
      const after = text.charCodeAt(i + 2);
      if (after === BACKSLASH || after === SLASH) {
        out += "<absPath>";
        i += 3;
        while (i < text.length && STOP_CODES.indexOf(text.charCodeAt(i)) < 0) i += 1;
        continue;
      }
    }
    out += text[i];
    i += 1;
  }
  return out;
}

/** 证据脱敏（--record）：绝对路径 → <BeyondLocal> / <hostRoot> / 仓库相对路径。 */
export function redactEvidence(evidence, { hostRoot, cwd, saveLevelDir, outDir }) {
  const beyond = saveLevelDir ? path.dirname(path.dirname(path.resolve(saveLevelDir))) : null;
  // Windows 路径在证据里两种写法都会出现（宿主打 ，relPath 打 /）：两种变体都要替换，否则脱敏静默失效。
  const withVariants = (rule) => {
    if (!rule) return [];
    const [abs, to] = rule;
    const plain = String(abs);
    // 三种写法都会出现：宿主打反斜杠、relPath 打正斜杠、宿主 stdout 里的 JSON 打双反斜杠。
    return [
      [plain, to],
      [plain.replace(/\\/g, "/"), to],
      [plain.replace(/\\/g, "\\\\"), to],
    ];
  };
  const rules = [];
  if (beyond) rules.push(...withVariants([beyond, "<BeyondLocal>"]));
  if (hostRoot) rules.push(...withVariants([hostRoot, "<hostRoot>"]));
  if (outDir) rules.push(...withVariants([String(path.resolve(outDir)), relPath(cwd, outDir)]));
  if (cwd) rules.push(...withVariants([String(path.resolve(cwd)) + path.sep, ""]));
  const homedir = (() => {
    try {
      return process.env.USERPROFILE || process.env.HOME || null;
    } catch {
      return null;
    }
  })();
  if (homedir) rules.push(...withVariants([homedir, "<userHome>"]));
  const walk = (item) => {
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, walk(inner)]));
    if (typeof item !== "string") return item;
    const replaced = rules.reduce((value, [from, to]) => value.split(from).join(to), item);
    return scrubAbsolutePaths(replaced);
  };
  return walk(evidence);
}

/** 删临时图：Save 目录递归 + 平铺 .gil + Temp 兄弟目录 + quirk 目录（逐项删，不用 rmSync）。 */
export function removeUiTempMap({ saveLevelDir, mapId, name }) {
  assertUiMapName(name);
  const candidates = mapPathCandidates({ saveLevelDir, mapId });
  const removed = [];
  if (existsSync(candidates.mapDir)) {
    removeTree(candidates.mapDir);
    removed.push(candidates.mapDir);
  }
  for (const file of [candidates.saveFlat, candidates.editorTemp, candidates.saveLevelTempQuirk]) {
    if (existsSync(file)) {
      unlinkSync(file);
      removed.push(file);
    }
  }
  return { status: "removed", mapId, name, removed };
}

// ============================ 宿主执行 ============================

function hostErrorLines(run) {
  const text = String(run.stdout ?? "") + "\n" + String(run.stderr ?? "");
  return text.split(/\r?\n/).filter((line) => /\[error\]/.test(line)).map((line) => line.trim());
}

/** 宿主打了 [error] 也常是 exit 0（实测），所以 ok 判定必须看文本。 */
export function runFailed(run) {
  return !run || run.ok !== true || hostErrorLines(run).length > 0;
}

// ============================ CLI ============================

const USAGE = [
  "L2 运行时底座 · UI 侧一条命令（客户端控件树落地/回读 + Lua 三同步/mount + P2/P3/P5 + 四个负例）",
  "",
  "用法：",
  "  node scripts/foundation/l2-ui.mjs [--keep] [--record <dir>] [--json]",
  "  node scripts/foundation/l2-ui.mjs --map-id <id>        # 复用已有图（不建图、不删图；供 l2.mjs 编排）",
  "  node scripts/foundation/l2-ui.mjs --max-controls 6     # 本机快速自检（禁止与 --record 同用）",
  "",
  "选项：",
  "  --host <dir>            显式宿主根（缺省按 qianxing/adapters/host-tools.mjs#resolveHostRoot 解析）",
  "  --save-level-dir <dir>  显式 Beyond_Local_Save_Level",
  "  --player-id <n>         多账号时指定 playerId",
  "  --map-id <id>           复用已有地图（不 create、不 cleanup）",
  "  --name <地图名>         临时图名（须以 " + UI_MAP_PREFIX + " 开头；缺省 " + UI_MAP_PREFIX + "<ts>）",
  "  --out <dir>             详细产物目录（缺省 " + DEFAULT_OUT_ROOT + "/<ts>，gitignored）",
  "  --stamp <stamp>         覆盖时间戳（复跑对号用）",
  "  --keep                  保留临时图（U-L2-01 用户核验）",
  "  --no-cleanup            同上（--keep 的别名，供编排脚本用）",
  "  --geometry / --no-geometry  是否给每个控件写 position/size（默认写；不写=宿主默认 500,700/100x40 全叠一起）",
  "  --record <dir>          写脱敏证据（缺省 " + DEFAULT_RECORD_DIR + "/<ts>）",
  "  --json                  结构化摘要打到 stdout（人类摘要走 stderr）",
  "  --max-controls <n>      截断主体控件数（仅自检；与 --record 互斥）",
  "  --help                  本帮助",
  "",
  "退出码：0 通过 / 1 有断言不过 / 2 环境或参数错误",
].join("\n");

export function parseUiArgs(argv = []) {
  const out = {
    keep: false,
    noCleanup: false,
    json: false,
    help: false,
    // 几何默认写：不写就是宿主默认 (500,700)/100×40，编辑器里 201 个控件全叠在一起
    // （2026-12-07 用户比对截图抓到的假绿）。--no-geometry 只留给负例/排障。
    geometry: true,
    host: undefined,
    saveLevelDir: undefined,
    playerId: undefined,
    mapId: undefined,
    name: undefined,
    out: undefined,
    stamp: undefined,
    record: undefined,
    maxControls: undefined,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined || String(value).startsWith("--")) {
        throw Object.assign(new Error("参数缺值：" + arg), { code: "ARGS_INVALID" });
      }
      return value;
    };
    if (arg === "--keep") out.keep = true;
    else if (arg === "--no-cleanup") out.noCleanup = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--geometry") out.geometry = true;
    else if (arg === "--no-geometry") out.geometry = false;
    else if (arg === "--host") out.host = next();
    else if (arg === "--save-level-dir") out.saveLevelDir = next();
    else if (arg === "--player-id") out.playerId = Number(next());
    else if (arg === "--map-id") out.mapId = Number(next());
    else if (arg === "--name") out.name = next();
    else if (arg === "--out") out.out = next();
    else if (arg === "--stamp") out.stamp = next();
    else if (arg === "--max-controls") out.maxControls = Number(next());
    else if (arg === "--record") {
      const peek = argv[i + 1];
      if (peek === undefined || String(peek).startsWith("--")) out.record = "";
      else out.record = next();
    } else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  if (out.mapId !== undefined && (!Number.isSafeInteger(out.mapId) || out.mapId <= 0)) {
    throw Object.assign(new Error("--map-id 非法"), { code: "ARGS_INVALID" });
  }
  if (out.maxControls !== undefined && (!Number.isSafeInteger(out.maxControls) || out.maxControls <= 0)) {
    throw Object.assign(new Error("--max-controls 必须为正整数"), { code: "ARGS_INVALID" });
  }
  if (out.maxControls !== undefined && out.record !== undefined) {
    throw Object.assign(new Error("--record 与 --max-controls 互斥：入库证据必须是完整主体"), { code: "ARGS_INVALID" });
  }
  if (out.name !== undefined && !isUiMapName(out.name)) {
    throw Object.assign(new Error("--name 必须以 " + UI_MAP_PREFIX + " 开头（临时图纪律）"), { code: "ARGS_INVALID" });
  }
  return out;
}

// ============================ 主体流程 ============================

export async function runL2Ui({ argv = [], env = process.env, cwd = process.cwd(), outDirArg, quiet = false } = {}) {
  let args;
  try {
    args = parseUiArgs(argv);
  } catch (error) {
    const line = "参数错误：" + (error && error.message ? error.message : String(error));
    if (!quiet) console.error(line);
    return { exitCode: 2, lines: [line], evidence: null };
  }
  if (args.help) {
    if (!quiet) console.log(USAGE);
    return { exitCode: 0, lines: [USAGE], evidence: null };
  }

  // ---- 0) 主体规格（唯一真源）----
  let spec;
  try {
    spec = buildL2Subject();
  } catch (error) {
    const line = "主体规格构建失败：" + (error && error.message ? error.message : String(error));
    if (!quiet) console.error(line);
    return { exitCode: 2, lines: [line], evidence: null };
  }
  const { blueprint, expect } = spec;
  const gilControls = Number(expect.gilControls ?? expect.controls);
  const simulatorOnlyIds = Array.isArray(expect.simulatorOnlyControls) ? expect.simulatorOnlyControls : [];
  const selected = selectCreatableControls(blueprint.ui[0].controls[0].children ?? [], {
    simulatorOnlyTypes: SIMULATOR_ONLY_TYPES,
  });
  const allCreatable = selected.creatable;
  const creatable = args.maxControls ? allCreatable.slice(0, args.maxControls) : allCreatable;
  const specNames = creatable.map((control) => control.name);
  const expectedCount = args.maxControls ? creatable.length : gilControls;
  const stamp = args.stamp ?? stampNow();
  const outDir = path.resolve(outDirArg || args.out || path.join(DEFAULT_OUT_ROOT, stamp));

  // ---- 1) 环境（宿主 / 存档）----
  let hostTry;
  try {
    if (args.host) {
      const root = path.resolve(String(args.host));
      if (!looksLikeHostRoot(root)) throw new HostToolError("HOST_ROOT_MISSING", "显式 --host 缺宿主标记：" + root);
      hostTry = { ok: true, root, source: "option" };
    } else {
      const resolved = resolveHostRoot({ env, projectRoot: cwd });
      hostTry = { ok: true, root: resolved.root, source: resolved.source };
    }
  } catch (error) {
    hostTry = { ok: false, message: String(error && error.message ? error.message : error) };
  }
  let locations = null;
  let locationsError = null;
  try {
    locations = resolveSaveLocations({ saveLevelDirArg: args.saveLevelDir, playerIdArg: args.playerId, env });
  } catch (error) {
    locationsError = String(error && error.message ? error.message : error);
  }
  if (!hostTry.ok || !locations) {
    const lines = [];
    if (!hostTry.ok) lines.push("环境错误：宿主不可用 —— " + hostTry.message);
    if (!locations) lines.push("环境错误：存档目录不可用 —— " + locationsError);
    if (!quiet) for (const line of lines) console.error(line);
    return { exitCode: 2, lines, evidence: null };
  }

  const hostRoot = hostTry.root;
  const commit = hostCommitOf(hostRoot);
  const host = buildHostInfo({ root: hostRoot, source: hostTry.source, commit });
  const checks = [];
  const steps = [];
  const timeline = [];
  const negative = [];
  const risks = [];
  const readbackDir = path.join(outDir, "readback");
  const copyDir = path.join(outDir, "copy");
  mkdirSync(readbackDir, { recursive: true });
  mkdirSync(copyDir, { recursive: true });

  const evidence = {
    schemaVersion: L2UI_SCHEMA_VERSION,
    kind: L2UI_EVIDENCE_KIND,
    generatedAt: new Date().toISOString(),
    hostCommit: commit,
    host: { root: hostRoot, source: host.source, baseline: host.baseline, drift: host.drift, warning: host.warning },
    slice: {
      note: "本包是 L2 证据的 UI 切片（T-20261207-08）：map/tree/lua/paths/negative/cleanup 由本脚本负责；logic（T-09）/render·reference（T-14）各自补齐后合并成 kind=foundation-l2-evidence。",
      owns: ["map", "tree", "lua", "paths", "negative", "cleanup", "simulatorOnly"],
      pending: ["logic", "render", "reference"],
    },
    env: { node: process.version, platform: process.platform },
    subject: {
      spec: SPEC_PATH,
      name: blueprint.game?.name ?? null,
      controls: expect.controls,
      gilControls,
      textNodes: expect.textNodes,
      imageNodes: expect.imageNodes,
      gridCells: expect.gridCells,
      bindings: expect.bindings ?? null,
      templates: expect.templates ?? TEMPLATE_BASELINE,
      scripts: expect.scripts ?? 1,
      plannedControls: creatable.length,
      maxControls: args.maxControls ?? null,
      smoke: Boolean(args.maxControls),
    },
    simulatorOnly: {
      ids: simulatorOnlyIds,
      reason: "宿主 assets:ui create 无 ClientUICursorEventAreaControl 类型（只支持 textbox|image|custom-button|input-box|message-queue 及 client-* 旧面），真实项目靠编辑器手工加或 GIA 导入",
      crossReadbackBasis: "gilControls",
      skippedHere: selected.skipped.map((item) => item.id),
    },
    map: { mapId: null, name: null, saveGil: null, tempGil: null, saveSha: null, tempShaAfterResync: null, resyncOk: false, reused: args.mapId !== undefined },
    paths: {
      p2: { ok: false, templateRoot: null, instanceRoot: null, children: null, deepEqual: false, skippedDup: false, forceAppend: false },
      p3: { ok: false, containerGroupId: null, templateNodeId: null, instanceNode: null, createdControls: 0, geometryApplied: 0 },
      p5: { ok: false, templates: [], templateIds: [], badTemplates: [] },
    },
    tree: { ok: false, count: 0, names: [], expected: expectedCount, planned: creatable.length, readback: "readback/ui-tree.json" },
    lua: { ok: false, name: LUA_SCRIPT_NAME, guid: null, inlineSha: null, externalSha: null, tempSha: null, mountHost: null, mountsPaired: false },
    logic: null,
    render: null,
    reference: null,
    negative,
    cleanup: { status: "not-run" },
    risks,
    checks,
    steps,
    timeline,
    userEvidence: USER_EVIDENCE,
    ok: false,
  };

  const finish = (exitCode) => {
    evidence.ok = exitCode === 0;
    evidence.checks = checks;
    evidence.steps = steps;
    evidence.timeline = timeline;
    writeJsonFile(path.join(outDir, "evidence.json"), evidence);
    return { exitCode, evidence, outDir };
  };

  // ---- 2) 地图：建（或复用）→ init → resync ----
  let mapId = args.mapId ?? null;
  let mapName = args.name ?? uiMapName(stamp);
  let configPath = writeUiConfig({ outDir, playerId: locations.playerId, region: locations.region, mapId: mapId ?? 0 });

  const runHost = (id, argvList, { workdir = cwd } = {}) => {
    const run = runGsts({ hostRoot, argv: argvList, cwd: workdir });
    const entry = {
      id,
      argv: run.argv,
      exitCode: run.exitCode,
      ok: run.ok,
      durationMs: run.durationMs,
      timedOut: run.timedOut,
      errors: hostErrorLines(run),
      stdout: summarizeText(run.stdout),
      stderr: summarizeText(run.stderr),
    };
    steps.push(entry);
    return { ...run, errors: entry.errors, failed: runFailed(run) };
  };

  if (mapId === null) {
    const create = runHost("maps.create", buildCreateMapArgv({ configPath, name: mapName }), { workdir: hostRoot });
    const created = parseCreateOutput(create.stdout);
    checks.push(makeCheck("maps.create.exit", create.ok, create.ok ? "maps:create exit 0（" + create.durationMs + "ms）" : "maps:create 失败：" + summarizeText(create.stderr, 300), { code: L2UI_CODES.CONTAINER_CREATE_FAILED }));
    checks.push(makeCheck("maps.create.parse", created.ok, created.ok ? "mapId=" + created.mapId + " name=" + created.name : created.error, { code: L2UI_CODES.CONTAINER_CREATE_FAILED }));
    if (!created.ok) {
      risks.push({ id: "maps.create.parse", detail: created.error ?? "maps:create 输出无法解析", failClosed: true });
      return finish(1);
    }
    mapId = created.mapId;
    mapName = created.name || mapName;
    configPath = writeUiConfig({ outDir, playerId: locations.playerId, region: locations.region, mapId });
    const init = runHost("maps.init", buildInitArgv({ mapId, configPath }), { workdir: hostRoot });
    const initParsed = parseInitOutput(init.stdout);
    checks.push(makeCheck("maps.init.exit", init.ok, init.ok ? "maps:init exit 0（" + init.durationMs + "ms）" : "maps:init 失败：" + summarizeText(init.stderr, 300), { code: L2UI_CODES.READBACK_MISSING }));
    checks.push(makeCheck("maps.init.write-performed", initParsed.ok && initParsed.writePerformed === true, initParsed.ok ? "writePerformed=" + initParsed.writePerformed : initParsed.error, { code: L2UI_CODES.READBACK_MISSING }));
  } else {
    const list = runHost("maps.list.reuse", buildListArgv({ configPath }), { workdir: hostRoot });
    const parsedMaps = parseMapsList(list.stdout);
    const entry = parsedMaps.ok ? findMapEntry(parsedMaps.maps, mapId) : null;
    checks.push(makeCheck("maps.reuse.exists", Boolean(entry), entry ? "复用已有图 mapId=" + mapId + " name=" + entry.name : "maps 列表里找不到 mapId=" + mapId + "（--map-id 模式不建图）", { code: L2UI_CODES.READBACK_MISSING }));
    if (!entry) {
      risks.push({ id: "maps.reuse.exists", detail: "--map-id " + mapId + " 在宿主 maps 列表里不存在；与契约冲突时停下报告，不强行覆盖", failClosed: true });
      return finish(1);
    }
    mapName = entry.name || mapName;
  }
  evidence.map.mapId = mapId;
  evidence.map.name = mapName;
  checks.push(makeCheck("maps.name.prefix", isUiMapName(mapName) || args.mapId !== undefined, isUiMapName(mapName) ? "临时图名前缀 ✓ " + mapName : "复用图非临时名前缀（--map-id 模式允许）：" + mapName));

  const candidates = mapPathCandidates({ saveLevelDir: locations.saveLevelDir, mapId });
  evidence.map.saveGil = candidates.saveNested;
  evidence.map.tempGil = candidates.editorTemp;
  eventLoopNoop();
  let shas = readMapShas(candidates);
  timeline.push({ phase: "before-ui", save: shas.save, temp: shas.editorTemp });
  checks.push(makeCheck("maps.gil.exists", shas.save.exists, shas.save.exists ? "Save gil " + shas.save.bytes + "B sha=" + String(shas.save.sha256).slice(0, 12) : "Save gil 缺失：" + candidates.saveNested, { code: L2UI_CODES.READBACK_MISSING }));
  if (!shas.save.exists) {
    risks.push({ id: "maps.gil.exists", detail: "Save gil 不存在，后续全部写命令无从下手", failClosed: true });
    return finish(1);
  }

  const resync = runHost("maps.resync.initial", buildResyncArgv({ mapId, configPath }), { workdir: cwd });
  const resyncParsed = parseResyncOutput(resync.stdout);
  checks.push(makeCheck("maps.resync.initial", resync.ok && resyncParsed.ok, resyncParsed.ok ? "resynced " + resyncParsed.name + " size=" + resyncParsed.size : resyncParsed.error ?? "resync 失败", { code: L2UI_CODES.TEMP_SAVE_MISMATCH }));
  let afterInitial = readMapShas(candidates);
  evidence.map.saveSha = afterInitial.save.sha256;
  evidence.map.tempShaAfterResync = afterInitial.editorTemp.sha256;
  evidence.map.resyncOk = Boolean(afterInitial.save.sha256) && afterInitial.save.sha256 === afterInitial.editorTemp.sha256;
  checks.push(makeCheck("maps.temp-save-same", evidence.map.resyncOk, evidence.map.resyncOk ? "resync 后 Save/Temp 同源 sha=" + String(afterInitial.save.sha256).slice(0, 12) : "resync 后 Save/Temp 不同源：Save=" + String(afterInitial.save.sha256).slice(0, 12) + " Temp=" + String(afterInitial.editorTemp.sha256).slice(0, 12), { code: L2UI_CODES.TEMP_SAVE_MISMATCH }));

  // ---- 3) 布局 id（回读解析，不硬编码）----
  const tree0 = runHost("ui.tree.before", buildTreeArgv({ configPath, gilPath: shas.save.path }));
  const tree0Parsed = parseUiTree(tree0.stdout);
  const layout = tree0Parsed.ok ? findLayoutId(tree0Parsed.tree) : { ok: false, error: tree0Parsed.error };
  checks.push(makeCheck("ui.layout.found", layout.ok, layout.ok ? "默认布局 id=" + layout.layoutId + (layout.nameFallback ? "（按名字未命中，取第一条 layout）" : "") : layout.error, { code: L2UI_CODES.CONTAINER_CREATE_FAILED }));
  if (!layout.ok || !tree0Parsed.ok) {
    risks.push({ id: "ui.layout.found", detail: "回读不到默认布局：" + (layout.error ?? tree0Parsed.error), failClosed: true });
    return finish(1);
  }
  const gilPath = shas.save.path;

  // ---- 4) P3-a 容器：create client-container（容器组/节点 + 布局实例两件套）----
  const containerName = "L2-PANEL-" + stamp;
  const containerRun = runHost("p3.create-container", buildContainerCreateArgv({ configPath, gilPath, layoutId: layout.layoutId, name: containerName }));
  const container = parseContainerCreate(containerRun.stdout);
  checks.push(makeCheck("p3.container.create", container.ok, container.ok ? "容器组 " + container.templateGroupId + " / 模板节点 " + container.templateChildId + " / 实例组 " + container.containerId + " / 实例节点 " + container.childId : (container.error ?? "create 失败") + " · " + summarizeText(containerRun.stderr, 200), { code: L2UI_CODES.CONTAINER_CREATE_FAILED }));
  if (!container.ok) {
    risks.push({ id: "p3.container.create", detail: "client-container create 失败：" + (container.error ?? containerRun.errors.join(" | ")), failClosed: true });
    return finish(1);
  }
  evidence.paths.p3.containerGroupId = container.templateGroupId;
  evidence.paths.p3.templateNodeId = container.templateChildId;

  const discover0 = runHost("p3.discover.after-create", buildDiscoverArgv({ configPath, gilPath }));
  const discover0Parsed = parseDiscover(discover0.stdout);
  writeJsonFile(path.join(readbackDir, "container-discover-after-create.json"), discover0Parsed.ok ? discover0Parsed : { error: discover0Parsed.error });
  const twoPiece = discover0Parsed.ok && discover0Parsed.templates.some((tpl) => Number(tpl.groupId) === container.templateGroupId && (Array.isArray(tpl.nodeIds) ? tpl.nodeIds.map(Number) : []).includes(container.templateChildId));
  checks.push(makeCheck("p3.container.two-piece", twoPiece, twoPiece ? "discover 回读到容器组 " + container.templateGroupId + " + 容器节点 " + container.templateChildId : "discover 回读缺容器组/容器节点两件套", { code: L2UI_CODES.CONTAINER_CREATE_FAILED }));

  // ---- 5) 负例 (a) 裸 client-container 直接追加必须红（语义 kind；f503 判据）----
  const bareTargets = [
    { id: container.templateChildId, what: "模板节点" },
    { id: container.childId, what: "布局实例节点" },
  ];
  const bareRuns = [];
  for (const target of bareTargets) {
    const attempt = runHost("neg.bare-container-append." + target.what, buildSemanticControlArgv({ configPath, gilPath, kind: "textbox", containerId: target.id, name: "neg-bare-" + target.id }));
    const verdict = judgeBareContainerAppend({ stdout: attempt.stdout, stderr: attempt.stderr, exitCode: attempt.exitCode });
    bareRuns.push({ target, verdict });
  }
  const barePass = bareRuns.length > 0 && bareRuns.every((item) => item.verdict.pass);
  negative.push({
    id: "bare-container-append",
    code: L2UI_CODES.BARE_CONTAINER_APPEND,
    pass: barePass,
    detail: barePass
      ? "裸容器（无 f503）追加被宿主拒绝：" + bareRuns.map((item) => item.target.what + "→「" + (item.verdict.hostError ?? "(无 error 行)") + "」").join("；")
      : "裸容器追加未被拒绝：" + bareRuns.map((item) => item.target.what + "→" + item.verdict.detail).join("；"),
    targets: bareTargets.map((item) => ({ id: item.id, what: item.what })),
    hostError: bareRuns.map((item) => item.verdict.hostError).filter(Boolean),
    note: "语义 kind（textbox/image/…）的 --on container: 只对悬浮页容器成立；裸容器节点缺 f503 成员表即拒。客户端容器树的正向落地走 client-* kind（宿主会自动补成员表，见 risks.contract-p3-control-type）。",
  });
  checks.push(makeCheck("neg.bare-container-append", barePass, negative[negative.length - 1].detail, { code: L2UI_CODES.BARE_CONTAINER_APPEND }));

  risks.push({
    id: "contract-p3-control-type",
    detail: "契约 §1.2 P3 写「assets:ui create --type textbox|image --on container:<实例节点>」，宿主实测只对**悬浮页容器**成立（裸容器/布局实例节点报「缺少 f503」或「不属于任何悬浮页（t42 未引用）」）。本脚本按实测用 client-textbox/client-image 落地，控件数/名字回读口径不变；契约阈值未改，条文是否修订待 Lead 裁决。",
    failClosed: false,
    measured: "container:<模板节点>/<实例节点> → [error] 缺少 f503 成员列表 / [error] 不属于任何悬浮页（t42 未引用）",
  });

  // ---- 6) P2 shapefit 直写 .gil（模板 + 实例；deepEqual / 重名 skip / --force 追加）----
  const fixture = path.resolve(cwd, SHAPEFIT_FIXTURE);
  const importScript = path.resolve(cwd, SHAPEFIT_IMPORT);
  const p2 = evidence.paths.p2;
  if (!existsSync(fixture) || !existsSync(importScript)) {
    risks.push({ id: "p2.fixture-missing", detail: "缺 fixture 或 import.mjs：" + (existsSync(fixture) ? "" : fixture + " ") + (existsSync(importScript) ? "" : importScript), failClosed: true });
    checks.push(makeCheck("p2.import.first", false, "P2 前置缺失：fixture/import.mjs 不在仓库里", { code: L2UI_CODES.TREE_COUNT_MISMATCH }));
  } else {
    // 导入名带 stamp：import.mjs 的幂等闸是「全图同名模板已存在就 skip」，复用图（--map-id）里
    // 上一轮的 l2-shapefit 会让本轮"首次导入"直接 skipped，deepEqual/追加两条断言就失去意义。
    const importName = "l2-shapefit-" + stamp;
    const runImport = (id, extra) => {
      const argv = [importScript, "--gia", fixture, "--gil", gilPath, "--container", String(container.templateChildId), "--name", importName, ...extra];
      const started = Date.now();
      const result = spawnSync(process.execPath, argv, { cwd, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
      const stdout = String(result.stdout ?? "");
      const stderr = String(result.stderr ?? "");
      // import.mjs 先打 JSON、再打 "written <path>"；直接 JSON.parse 会因尾行失败（实测坑）。
      const parsedJson = parseFirstJsonObject(stdout);
      const json = parsedJson.ok ? parsedJson.json : null;
      steps.push({ id, argv: ["node", SHAPEFIT_IMPORT, ...argv.slice(1)], exitCode: typeof result.status === "number" ? result.status : null, ok: result.status === 0, durationMs: Date.now() - started, stdout: summarizeText(stdout), stderr: summarizeText(stderr), errors: result.status === 0 ? [] : [summarizeText(stderr, 300)] });
      return { ok: result.status === 0, json, stdout, stderr };
    };
    p2.shaBefore = sha256Of(readFileSync(gilPath));
    const first = runImport("p2.import.first", ["--write"]);
    p2.templateRoot = Number(first.json?.templateRoot ?? 0) || null;
    p2.instanceRoot = Number(first.json?.instanceRoot ?? 0) || null;
    p2.children = Number(first.json?.children ?? 0) || 0;
    checks.push(makeCheck("p2.import.first", first.ok && Boolean(p2.templateRoot && p2.instanceRoot), first.ok ? "模板根 " + p2.templateRoot + " / 实例根 " + p2.instanceRoot + " / children=" + p2.children : "import.mjs 失败：" + summarizeText(first.stderr, 300), { code: L2UI_CODES.TREE_COUNT_MISMATCH }));

    const treeP2 = parseUiTree(runHost("p2.tree", buildTreeArgv({ configPath, gilPath })).stdout);
    if (treeP2.ok && p2.templateRoot && p2.instanceRoot) {
      const nodes = flattenUiTree(treeP2.tree);
      const tplKids = directChildrenOf(nodes, p2.templateRoot);
      const instKids = directChildrenOf(nodes, p2.instanceRoot);
      const namesOf = (list) => list.map((node) => node.name ?? "").sort();
      p2.deepEqual = tplKids.length > 0 && tplKids.length === instKids.length && JSON.stringify(namesOf(tplKids)) === JSON.stringify(namesOf(instKids));
      p2.deepEqualDetail = { templateChildren: namesOf(tplKids), instanceChildren: namesOf(instKids) };
      checks.push(makeCheck("p2.deep-equal", p2.deepEqual, p2.deepEqual ? "模板/实例子控件 deepEqual（" + tplKids.length + " 个：" + namesOf(tplKids).join(",") + "）" : "模板子 " + tplKids.length + " ≠ 实例子 " + instKids.length + " 或名字不一致", { code: L2UI_CODES.TREE_COUNT_MISMATCH }));
    } else {
      checks.push(makeCheck("p2.deep-equal", false, "回读不到模板/实例子树（tree=" + (treeP2.ok ? "ok" : treeP2.error) + "）", { code: L2UI_CODES.TREE_COUNT_MISMATCH }));
    }

    const shaBeforeDup = sha256Of(readFileSync(gilPath));
    const dup = runImport("p2.import.dup", ["--write"]);
    const shaAfterDup = sha256Of(readFileSync(gilPath));
    p2.skippedDup = Boolean(dup.json && dup.json.skipped === true) && shaBeforeDup === shaAfterDup;
    checks.push(makeCheck("p2.dup-skipped", p2.skippedDup, p2.skippedDup ? "同名重复导入 skipped=true 且 .gil 字节未变（sha=" + shaAfterDup.slice(0, 12) + "）" : "重复导入未 skipped 或字节被改：skipped=" + String(dup.json?.skipped) + " sha " + shaBeforeDup.slice(0, 12) + "→" + shaAfterDup.slice(0, 12), { code: L2UI_CODES.TREE_COUNT_MISMATCH }));

    const forced = runImport("p2.import.force", ["--force", "--write"]);
    const shaAfterForce = sha256Of(readFileSync(gilPath));
    p2.forceAppend = forced.ok && shaAfterForce !== shaAfterDup;
    checks.push(makeCheck("p2.force-appends", p2.forceAppend, p2.forceAppend ? "--force 追加成功（sha " + shaAfterDup.slice(0, 12) + "→" + shaAfterForce.slice(0, 12) + "）" : "--force 未追加（sha 未变）", { code: L2UI_CODES.TREE_COUNT_MISMATCH }));
    p2.ok = first.ok && p2.deepEqual && p2.skippedDup && p2.forceAppend;
    p2.shaAfter = shaAfterForce;
  }

  // ---- 7) P5 原型 + 模板 clone（--top-level ×3，--id 必填）----
  const p5 = evidence.paths.p5;
  const protoIds = [];
  for (const proto of PROTOTYPES) {
    const created = runHost("p5.create-proto." + proto.name, buildClientControlArgv({ configPath, gilPath, kind: proto.type, containerId: container.templateChildId, name: proto.name }));
    const parsed = parseClientControlCreate(created.stdout);
    checks.push(makeCheck("p5.proto." + proto.name, parsed.ok, parsed.ok ? proto.name + "(" + proto.type + ") id=" + parsed.newId : (parsed.error ?? "create 失败") + " · " + summarizeText(created.stderr, 160), { code: L2UI_CODES.TEMPLATE_COUNT_LOW }));
    if (parsed.ok) protoIds.push({ name: proto.name, id: parsed.newId, type: proto.type });
  }
  const templateNames = ["l2-tpl-text", "l2-tpl-image", "l2-tpl-button"];
  const flatNow = parseUiTree(runHost("p5.tree.before-clone", buildFlatArgv({ configPath, gilPath })).stdout);
  const usedIds = new Set();
  if (flatNow.ok) for (const node of flatNow.flat) if (Number.isSafeInteger(Number(node.id)) && Number(node.id) > 0) usedIds.add(Number(node.id));
  let nextId = usedIds.size > 0 ? Math.max(...usedIds) + 1 : 1073743301;
  for (let i = 0; i < Math.min(templateNames.length, protoIds.length); i += 1) {
    while (usedIds.has(nextId)) nextId += 1;
    const target = nextId;
    usedIds.add(target);
    runHost("p5.template-clone." + templateNames[i], buildTemplateCloneArgv({ configPath, gilPath, sourceId: protoIds[i].id, id: target, name: templateNames[i], topLevel: true }));
  }
  const tplParsed = parseTemplateList(runHost("p5.template-list", buildTemplateListArgv({ configPath, gilPath })).stdout);
  writeJsonFile(path.join(readbackDir, "template-list.json"), tplParsed.ok ? tplParsed.templates : { error: tplParsed.error });
  const tplJudged = tplParsed.ok ? judgeTemplates({ templates: tplParsed.templates, expectedNames: templateNames }) : { ok: false, count: 0, found: [], missing: templateNames, badIds: [], templateIds: [] };
  const enough = tplJudged.count >= TEMPLATE_BASELINE;
  checks.push(makeCheck("p5.template-count", enough, enough ? "模板 " + tplJudged.count + " ≥ " + TEMPLATE_BASELINE + "：" + tplJudged.found.map((item) => item.name + "=" + item.id).join(",") : "模板数 " + tplJudged.count + " < " + TEMPLATE_BASELINE + "（缺 " + tplJudged.missing.join(",") + "）", { code: L2UI_CODES.TEMPLATE_COUNT_LOW }));
  checks.push(makeCheck("p5.template-id-nonzero", tplJudged.badIds.length === 0, tplJudged.badIds.length === 0 ? "模板表无 id=0 坏记录" : "模板表出现 id=0 坏模板：" + JSON.stringify(tplJudged.badIds), { code: L2UI_CODES.TEMPLATE_COUNT_LOW }));
  p5.ok = enough && tplJudged.badIds.length === 0;
  p5.templates = tplJudged.found.map((item) => item.name);
  p5.templateIds = tplJudged.templateIds;
  p5.badTemplates = tplJudged.badIds;

  // 负例 (c) template clone 不给 --id → 坏模板 id=0（在副本上跑，别污染本图）
  {
    const badCopy = path.join(copyDir, "clone-no-id.gil");
    copyFileSync(gilPath, badCopy);
    const source = protoIds[0]?.id ?? 0;
    const attempt = runHost("neg.template-clone-no-id", buildTemplateCloneArgv({ configPath, gilPath: badCopy, sourceId: source, id: undefined, name: "neg-clone-no-id", topLevel: true }));
    const badList = parseTemplateList(runHost("neg.template-clone-no-id.list", buildTemplateListArgv({ configPath, gilPath: badCopy })).stdout);
    const zeroHit = badList.ok && badList.templates.some((item) => item.id === 0);
    negative.push({
      id: "template-clone-no-id",
      code: L2UI_CODES.TEMPLATE_COUNT_LOW,
      pass: zeroHit,
      detail: zeroHit
        ? "副本上 clone 缺 --id 产出坏模板 id=0（template list 命中 " + JSON.stringify(badList.templates.filter((item) => item.id === 0)) + "），门禁按 id<=0 判红"
        : "副本上 clone 缺 --id 没有产出 id=0 记录（列表 " + JSON.stringify(badList.templates?.map((item) => item.id) ?? null) + "）",
      hostStdout: summarizeText(attempt.stdout, 300),
      copy: relPath(outDir, badCopy),
    });
    checks.push(makeCheck("neg.template-clone-no-id", zeroHit, negative[negative.length - 1].detail, { code: L2UI_CODES.TEMPLATE_COUNT_LOW }));
  }

  // ---- 8) P3-b 实例化（--force + --system-donor）→ 实例节点 ----
  const rootDonor = path.join(hostRoot, "resources", "client-ui-root-donor.gil");
  const donor = existsSync(rootDonor) ? rootDonor : null;
  if (!donor) risks.push({ id: "p3.system-donor-missing", detail: "宿主 resources/client-ui-root-donor.gil 不存在，instantiate 不传 --system-donor", failClosed: false });
  const instantiateRun = runHost("p3.instantiate", buildInstantiateArgv({ configPath, gilPath, containerId: container.templateGroupId, layoutId: layout.layoutId, systemDonor: donor, force: true }));
  const inst = parseInstantiate(instantiateRun.stdout);
  writeJsonFile(path.join(readbackDir, "instantiate.json"), inst.ok ? inst : { error: inst.error });
  checks.push(makeCheck("p3.instantiate.exit", !instantiateRun.failed && inst.ok, inst.ok ? (inst.created.map((item) => "template=" + item.templateGroupId + (item.skipped ? "(skipped:" + item.skipped + ")" : " → instance=" + item.instanceGroupId + " node=" + item.instanceNodeId + " childCount=" + item.childCount + " selfCheck=" + item.selfCheck)).join("；") || "无 created 行") : (inst.error ?? instantiateRun.errors.join(" | ") ?? "instantiate 失败"), { code: L2UI_CODES.INSTANCE_MISSING }));
  let instanceNode = 0;
  if (inst.ok) {
    const freshCreated = inst.created.find((item) => Number.isSafeInteger(item.instanceNodeId) && item.instanceNodeId > 0 && !item.skipped);
    instanceNode = freshCreated ? freshCreated.instanceNodeId : 0;
  }
  if (!instanceNode) {
    const discoverInst = parseDiscover(runHost("p3.discover.after-instantiate", buildDiscoverArgv({ configPath, gilPath })).stdout);
    const picked = discoverInst.ok ? instanceNodeOf(discoverInst, { templateGroupId: container.templateGroupId }) : { ok: false };
    if (picked.ok) {
      instanceNode = picked.nodeId;
      risks.push({ id: "p3.instantiate.skipped", detail: "instantiate 未新建实例（skipped），实例节点由 discover 回读兜底：" + instanceNode, failClosed: false });
    }
  }
  const instanceOk = Number.isSafeInteger(instanceNode) && instanceNode > 0;
  evidence.paths.p3.instanceNode = instanceOk ? instanceNode : null;
  checks.push(makeCheck("p3.instance-node", instanceOk, instanceOk ? "布局实例节点 id=" + instanceNode : "拿不到布局实例节点（E_L2_INSTANCE_MISSING）", { code: L2UI_CODES.INSTANCE_MISSING }));
  if (!instanceOk) {
    risks.push({ id: "p3.instance-node", detail: "instantiate/discover 都拿不到实例节点；控件落地 fail-closed 红", failClosed: true });
    return finish(1);
  }
  const instTree = parseUiTree(runHost("p3.tree.after-instantiate", buildTreeArgv({ configPath, gilPath })).stdout);
  const instKids = instTree.ok ? directChildrenOf(flattenUiTree(instTree.tree), instanceNode) : [];
  checks.push(makeCheck("p3.instance-has-children", instKids.length > 0, instKids.length > 0 ? "实例节点已有 " + instKids.length + " 个子控件（P2 实例子树 + P5 原型随 instantiate 复制）" : "实例节点子控件为 0（编辑器保存会剪掉整棵子树）", { code: L2UI_CODES.INSTANCE_MISSING }));

  // ---- 9) P3-c 控件树落地（按 spec 顺序 1:1；跳过 simulator-only）----
  let createdCount = 0;
  let firstFailure = null;
  let geometryApplied = 0;
  const geometryFailures = [];
  const createdEntries = [];
  for (const control of creatable) {
    const out = runHost("p3.control." + control.id, buildClientControlArgv({ configPath, gilPath, kind: control.kind, containerId: instanceNode, name: control.name }));
    const parsed = parseClientControlCreate(out.stdout);
    if (!parsed.ok) {
      firstFailure = { id: control.id, name: control.name, reason: parsed.error ?? summarizeText(out.stderr, 200), errors: out.errors };
      break;
    }
    createdCount += 1;
    createdEntries.push({ specId: control.id, id: parsed.newId, name: control.name, position: control.position, size: control.size });
    if (args.geometry) {
      const geo = runHost("p3.geometry." + control.id, buildGeometryArgv({ configPath, gilPath, controlId: parsed.newId, position: control.position, size: control.size }));
      if (!geo.failed) geometryApplied += 1;
      else geometryFailures.push(control.id);
    }
  }
  evidence.paths.p3.createdControls = createdCount;
  evidence.paths.p3.geometryApplied = geometryApplied;
  evidence.paths.p3.geometryFailures = geometryFailures.slice(0, 8);

  // ---- 9b) 几何回读断言：.gil 里每个控件的 position/size 必须等于规格 ----
  // 为什么非加不可：不写几何时宿主给默认 (500,700)/100×40，201 个控件在编辑器里叠成一坨，
  // 而「数量 + 名字集合」两条断言全绿 —— 2026-12-07 用户截图才抓到的假绿。
  let geometryReadback = null;
  if (args.geometry && createdEntries.length > 0) {
    const treeAfter = parseUiTree(runHost("p3.tree.after-controls", buildTreeArgv({ configPath, gilPath })).stdout);
    const flatAfter = treeAfter.ok ? flattenUiTreeGeometry(treeAfter.tree) : [];
    geometryReadback = evaluateGeometry(createdEntries, flatAfter);
    evidence.paths.p3.geometry = geometryReadback;
    checks.push(makeCheck(
      "p3.geometry.match",
      geometryReadback.mismatchCount === 0,
      geometryReadback.mismatchCount === 0
        ? "几何回读一致：" + geometryReadback.checked + " 个控件的 position/size 等于规格（不同位置 " + geometryReadback.distinctPositions + " 个）"
        : "几何回读不一致 " + geometryReadback.mismatchCount + " / " + geometryReadback.checked + "（首个：" + JSON.stringify(geometryReadback.mismatches[0]) + "）——编辑器里会叠在一起",
      { code: L2UI_CODES.GEOMETRY_MISMATCH },
    ));
    checks.push(makeCheck(
      "p3.geometry.distinct",
      geometryReadback.distinctPositions >= 30,
      "位置去重 " + geometryReadback.distinctPositions + " 个" + (geometryReadback.distinctPositions >= 30 ? "" : "（<30 ⇒ 大面积同点，编辑器不可读）"),
      { code: L2UI_CODES.GEOMETRY_MISMATCH },
    ));
  } else if (!args.geometry) {
    checks.push(makeSkip("p3.geometry.match", "--no-geometry：跳过几何断言（仅负例/排障用）"));
  }
  checks.push(makeCheck("p3.controls.created", createdCount === creatable.length, createdCount === creatable.length ? "实例节点下 create 了 " + createdCount + " 个控件（gilControls " + expectedCount + "）" : "只建出 " + createdCount + " / " + creatable.length + " 个控件" + (firstFailure ? "；首个失败=" + firstFailure.name + "：" + firstFailure.reason : ""), { code: L2UI_CODES.TREE_COUNT_MISMATCH }));

  runHost("maps.resync.after-ui", buildResyncArgv({ mapId, configPath }), { workdir: cwd });
  const afterUi = readMapShas(candidates);
  timeline.push({ phase: "after-ui", save: afterUi.save, temp: afterUi.editorTemp });
  evidence.map.saveSha = afterUi.save.sha256;
  evidence.map.tempShaAfterResync = afterUi.editorTemp.sha256;
  evidence.map.resyncOk = Boolean(afterUi.save.sha256) && afterUi.save.sha256 === afterUi.editorTemp.sha256;
  checks.push(makeCheck("maps.temp-save-same.after-ui", evidence.map.resyncOk, evidence.map.resyncOk ? "控件落地后 Save/Temp 同源 sha=" + String(afterUi.save.sha256).slice(0, 12) : "控件落地后 Save/Temp 不同源（先 resync 再断言）", { code: L2UI_CODES.TEMP_SAVE_MISMATCH }));

  const treeReadback = parseUiTree(runHost("ui.tree.readback", buildTreeArgv({ configPath, gilPath })).stdout);
  writeJsonFile(path.join(readbackDir, "ui-tree.json"), treeReadback.ok ? treeReadback : { error: treeReadback.error });
  const treeNodes = treeReadback.ok ? flattenUiTree(treeReadback.tree) : [];
  const treeJudged = judgeControlTree({ nodes: treeNodes, rootId: instanceNode, specNames });
  evidence.tree = {
    ok: treeJudged.ok && treeJudged.count === expectedCount,
    count: treeJudged.count,
    names: treeJudged.names,
    expected: expectedCount,
    planned: creatable.length,
    missing: treeJudged.missing.slice(0, 20),
    duplicated: treeJudged.duplicated,
    extraNames: treeJudged.extraNames,
    descendants: treeJudged.descendants,
    readback: "readback/ui-tree.json",
  };
  checks.push(makeCheck("tree.count", treeJudged.count === expectedCount, "回读控件数 " + treeJudged.count + " vs gilControls " + expectedCount + (treeJudged.missing.length ? "（缺 " + treeJudged.missing.slice(0, 5).join(",") + (treeJudged.missing.length > 5 ? "…" : "") + "）" : ""), { code: L2UI_CODES.TREE_COUNT_MISMATCH }));
  checks.push(makeCheck("tree.names", treeJudged.names.length === expectedCount && treeJudged.duplicated.length === 0, "名字集合 " + treeJudged.names.length + "/" + expectedCount + (treeJudged.duplicated.length ? "；重名 " + JSON.stringify(treeJudged.duplicated.slice(0, 3)) : ""), { code: L2UI_CODES.TREE_COUNT_MISMATCH }));
  evidence.paths.p3.ok = evidence.tree.ok && createdCount === creatable.length;

  // ---- 10) Lua：register → mount → resync → 三同步 ----
  const luaSource = path.resolve(cwd, LUA_SOURCE_PATH);
  const luaExists = existsSync(luaSource);
  checks.push(makeCheck("lua.source.exists", luaExists, luaExists ? "Lua 源 " + LUA_SOURCE_PATH + "（" + statSync(luaSource).size + "B）" : "Lua 源缺失：" + LUA_SOURCE_PATH, { code: L2UI_CODES.LUA_SYNC_MISMATCH }));
  if (luaExists) {
    // tetris 配方第 7 步：先 list 查已有 name，再 register/update。
    // 直接 register 撞名会被宿主改名成 l2-subject2（guid+1）→ 留下孤悬脚本，复用图必红。
    const listBefore = parseScriptList(runHost("lua.list.before-register", buildScriptListArgv({ configPath, mapId })).stdout);
    const existing = listBefore.ok ? listBefore.entries.find((entry) => entry.name === LUA_SCRIPT_NAME && Number(entry.guid) > 0) : null;
    let registered;
    if (existing) {
      const updateRun = runHost("lua.update", buildScriptUpdateArgv({ configPath, mapId, name: LUA_SCRIPT_NAME, sourceFile: luaSource }));
      registered = { ...parseScriptRegister(updateRun.stdout), updated: true };
      checks.push(makeCheck("lua.script.reused", registered.ok, registered.ok ? "已登记复用：update guid=" + registered.guid + "（不新建重复脚本）" : (registered.error ?? "update 失败"), { code: L2UI_CODES.LUA_SYNC_MISMATCH }));
    } else {
      const registerRun = runHost("lua.register", buildScriptRegisterArgv({ configPath, mapId, name: LUA_SCRIPT_NAME, remotePath: LUA_SCRIPT_REMOTE_PATH, sourceFile: luaSource }));
      registered = parseScriptRegister(registerRun.stdout);
      checks.push(makeCheck("lua.script.reused", registered.ok, registered.ok ? "新登记 guid=" + registered.guid : (registered.error ?? "register 失败") + " · " + summarizeText(registerRun.stderr, 160), { code: L2UI_CODES.LUA_SYNC_MISMATCH }));
      if (!registered.ok) {
        const updateRun = runHost("lua.update", buildScriptUpdateArgv({ configPath, mapId, name: LUA_SCRIPT_NAME, sourceFile: luaSource }));
        const updated = parseScriptRegister(updateRun.stdout);
        if (updated.ok) registered = { ...updated, updated: true };
      }
    }
    checks.push(makeCheck("lua.register", registered.ok, registered.ok ? "脚本 " + registered.name + " guid=" + registered.guid + " path=" + registered.filePath : (registered.error ?? "register 失败") + " · " + summarizeText(registerRun.stderr, 200), { code: L2UI_CODES.LUA_SYNC_MISMATCH }));
    if (registered.ok) {
      evidence.lua.guid = registered.guid;
      const mountRun = runHost("lua.mount", buildScriptMountArgv({ configPath, mapId, hostId: instanceNode, scriptGuid: registered.guid }));
      const mounted = parseScriptMount(mountRun.stdout);
      checks.push(makeCheck("lua.mount", mounted.ok, mounted.ok ? "mount host=" + mounted.hostGuid + " script=" + mounted.scriptGuid : (mounted.error ?? "mount 失败") + " · " + summarizeText(mountRun.stderr, 200), { code: L2UI_CODES.MOUNT_UNPAIRED }));
      evidence.lua.mountHost = instanceNode;

      runHost("maps.resync.after-lua", buildResyncArgv({ mapId, configPath }), { workdir: cwd });
      const afterLua = readMapShas(candidates);
      timeline.push({ phase: "after-lua", save: afterLua.save, temp: afterLua.editorTemp });
      evidence.map.saveSha = afterLua.save.sha256;
      evidence.map.tempShaAfterResync = afterLua.editorTemp.sha256;
      evidence.map.resyncOk = Boolean(afterLua.save.sha256) && afterLua.save.sha256 === afterLua.editorTemp.sha256;
      checks.push(makeCheck("maps.temp-save-same.after-lua", evidence.map.resyncOk, evidence.map.resyncOk ? "Lua 写后 Save/Temp 同源" : "Lua 写后 Save/Temp 不同源（先 resync 再断言）", { code: L2UI_CODES.TEMP_SAVE_MISMATCH }));

      const saveEntries = extractScriptEntries(readFileSync(gilPath));
      const tempEntries = afterLua.editorTemp.exists ? extractScriptEntries(readFileSync(afterLua.editorTemp.path)) : [];
      const saveEntry = saveEntries.find((entry) => Number(entry.guid) === registered.guid) ?? null;
      const tempEntry = tempEntries.find((entry) => Number(entry.guid) === registered.guid) ?? null;
      const externalPath = registered.externalPath ?? null;
      const externalBytes = externalPath && existsSync(externalPath) ? readFileSync(externalPath) : null;
      const inlineSha = saveEntry && saveEntry.source ? sha256OfBuffer(saveEntry.source) : null;
      const externalSha = externalBytes ? sha256OfBuffer(stripUtf8Bom(externalBytes)) : null;
      const tempSha = tempEntry && tempEntry.source ? sha256OfBuffer(tempEntry.source) : null;
      const sync = judgeLuaSync({ inlineSha, externalSha, tempSha });
      const sourceSha = sha256Of(readFileSync(luaSource));
      evidence.lua = {
        ok: sync.ok,
        name: LUA_SCRIPT_NAME,
        guid: registered.guid,
        filePath: registered.filePath,
        inlineSha,
        externalSha,
        tempSha,
        sourceSha,
        externalPath,
        externalBom: Boolean(externalBytes && externalBytes.subarray(0, 3).equals(UTF8_BOM)),
        inlineBytes: saveEntry && saveEntry.source ? saveEntry.source.length : 0,
        sourceBytes: statSync(luaSource).size,
        mountHost: instanceNode,
        mountsPaired: false,
        detail: sync.detail,
      };
      checks.push(makeCheck("lua.three-way-sync", sync.ok, sync.detail, { code: L2UI_CODES.LUA_SYNC_MISMATCH }));
      checks.push(makeCheck("lua.inline-vs-source", Boolean(inlineSha) && inlineSha === sourceSha, inlineSha === sourceSha ? "内联 f5 == 仓库源文件字节（sha=" + String(sourceSha).slice(0, 12) + "）" : "内联 f5 ≠ 仓库源文件字节（源：" + String(sourceSha).slice(0, 12) + " 内联：" + String(inlineSha).slice(0, 12) + "）", { code: L2UI_CODES.LUA_SYNC_MISMATCH }));

      const mountsParsed = parseScriptMounts(runHost("lua.mounts", buildScriptMountsArgv({ configPath, mapId })).stdout);
      writeJsonFile(path.join(readbackDir, "scripts-mounts.json"), mountsParsed.ok ? mountsParsed.mounts : { error: mountsParsed.error });
      const listParsed = parseScriptList(runHost("lua.registry", buildScriptListArgv({ configPath, mapId })).stdout);
      writeJsonFile(path.join(readbackDir, "scripts-registry.json"), listParsed.ok ? listParsed.entries : { error: listParsed.error });
      checks.push(makeCheck("lua.registry-listed", listParsed.ok && listParsed.entries.some((entry) => Number(entry.guid) === registered.guid), listParsed.ok ? "assets:scripts list 回读到 guid=" + registered.guid + "（登记 " + listParsed.count + " 条）" : (listParsed.error ?? "list 失败"), { code: L2UI_CODES.LUA_SYNC_MISMATCH }));
      // 成对判据只对「本轮这条脚本」判：复用图（--map-id）里可能有别轮留下的脚本，
      // 全局口径会把历史垃圾算成本轮失败；悬空挂载（有 host 无 script）仍按全量判。
      const ourEntry = saveEntries.find((entry) => Number(entry.guid) === registered.guid) ?? { guid: registered.guid, name: LUA_SCRIPT_NAME };
      const pairs = judgeMountPairs({ entries: [ourEntry], mounts: mountsParsed.ok ? mountsParsed.mounts : [] });
      const onHost = mountsParsed.ok ? judgeMountOn({ mounts: mountsParsed.mounts, hostId: instanceNode, scriptGuid: registered.guid }) : { ok: false, detail: mountsParsed.error };
      evidence.lua.mountsPaired = pairs.ok && onHost.ok;
      checks.push(makeCheck("lua.mount-on-instance-node", onHost.ok, onHost.detail, { code: L2UI_CODES.MOUNT_UNPAIRED }));
      checks.push(makeCheck("lua.registry-vs-mounts", pairs.ok, pairs.ok ? "登记 " + pairs.entries + " 条 / 挂载 " + pairs.mounts + " 条，双向成对" : "不成对：孤悬脚本 " + JSON.stringify(pairs.orphanScripts) + " 悬空挂载 " + JSON.stringify(pairs.danglingMounts), { code: L2UI_CODES.MOUNT_UNPAIRED }));

      // ---- 11) 负例 (b) 只 register 不 mount → 挂载断言必须红（副本上跑）----
      {
        const orphanCopy = path.join(copyDir, "orphan-register.gil");
        copyFileSync(gilPath, orphanCopy);
        const orphanName = "l2-subject-orphan";
        const orphanRegister = runHost("neg.unpaired-register", buildScriptRegisterToGilArgv({ configPath, name: orphanName, remotePath: "lua/l2-subject-orphan.lua", sourceFile: luaSource, gilPath: orphanCopy }));
        const orphanParsed = parseScriptRegister(orphanRegister.stdout);
        const orphanEntries = extractScriptEntries(readFileSync(orphanCopy));
        const orphanMounts = parseScriptMounts(runHost("neg.unpaired-mounts", buildScriptMountsGilArgv({ configPath, gilPath: orphanCopy })).stdout);
        const orphanJudged = judgeMountPairs({ entries: orphanEntries, mounts: orphanMounts.ok ? orphanMounts.mounts : [] });
        const caught = orphanParsed.ok && !orphanJudged.ok && orphanJudged.orphanScripts.some((entry) => entry.name === orphanName);
        negative.push({
          id: "register-without-mount",
          code: L2UI_CODES.MOUNT_UNPAIRED,
          pass: caught,
          detail: caught
            ? "只 register 不 mount 被成对断言抓住：孤悬脚本 " + JSON.stringify(orphanJudged.orphanScripts.filter((entry) => entry.name === orphanName))
            : "只 register 不 mount 没被判红（orphans=" + JSON.stringify(orphanJudged.orphanScripts) + " registered=" + orphanParsed.ok + "）",
          copy: relPath(outDir, orphanCopy),
          hostError: orphanRegister.errors,
        });
        checks.push(makeCheck("neg.register-without-mount", caught, negative[negative.length - 1].detail, { code: L2UI_CODES.MOUNT_UNPAIRED }));
      }

      // ---- 12) 负例 (d) 只写 external 不 resync → Temp 比对必须红（副本上跑）----
      {
        const driftCopy = path.join(copyDir, "lua-drift.gil");
        copyFileSync(gilPath, driftCopy);
        const driftSource = path.join(outDir, "lua", "l2-subject-drifted.lua");
        mkdirSync(path.dirname(driftSource), { recursive: true });
        writeFileSync(driftSource, readFileSync(luaSource, "utf8") + "-- drift: 只改内联 + external，不 resync\n");
        const updateDrift = runHost("neg.lua-drift.update", buildScriptUpdateToGilArgv({ configPath, name: LUA_SCRIPT_NAME, sourceFile: driftSource, gilPath: driftCopy }));
        const driftParsed = parseScriptRegister(updateDrift.stdout);
        const driftEntry = extractScriptEntries(readFileSync(driftCopy)).find((entry) => Number(entry.guid) === registered.guid) ?? null;
        const driftExternalPath = driftParsed.externalPath ?? null;
        const driftExternal = driftExternalPath && existsSync(driftExternalPath) ? readFileSync(driftExternalPath) : null;
        const driftInlineSha = driftEntry && driftEntry.source ? sha256OfBuffer(driftEntry.source) : null;
        const driftExternalSha = driftExternal ? sha256OfBuffer(stripUtf8Bom(driftExternal)) : null;
        const tempPathNow = afterLua.editorTemp.path;
        const tempEntryNow = existsSync(tempPathNow) ? extractScriptEntries(readFileSync(tempPathNow)).find((entry) => Number(entry.guid) === registered.guid) ?? null : null;
        const driftTempSha = tempEntryNow && tempEntryNow.source ? sha256OfBuffer(tempEntryNow.source) : null;
        const driftSync = judgeLuaSync({ inlineSha: driftInlineSha, externalSha: driftExternalSha, tempSha: driftTempSha });
        const caught = Boolean(driftInlineSha) && driftInlineSha === driftExternalSha && driftInlineSha !== driftTempSha && driftSync.ok === false;
        negative.push({
          id: "lua-external-only-no-resync",
          code: L2UI_CODES.LUA_SYNC_MISMATCH,
          pass: caught,
          detail: caught
            ? "只写内联+external、不 resync 时 Temp 仍是旧字节（inline=external=" + String(driftInlineSha).slice(0, 12) + " ≠ temp=" + String(driftTempSha).slice(0, 12) + "），三同步断言按 E_L2_LUA_SYNC_MISMATCH 红"
            : "未复现三同步红：inline=" + String(driftInlineSha).slice(0, 12) + " external=" + String(driftExternalSha).slice(0, 12) + " temp=" + String(driftTempSha).slice(0, 12) + " judged=" + JSON.stringify(driftSync.legs),
          copy: relPath(outDir, driftCopy),
          driftedSource: relPath(outDir, driftSource),
          hostError: updateDrift.errors,
        });
        checks.push(makeCheck("neg.lua-external-only-no-resync", caught, negative[negative.length - 1].detail, { code: L2UI_CODES.LUA_SYNC_MISMATCH }));
      }
    }
  }

  // ---- 13) 参考阈值（只读透传；渲染/色数判定归 T-14）----
  const referencePath = path.resolve(cwd, "experience", "foundation", "reference", "REFERENCE-RENDER.json");
  if (existsSync(referencePath)) {
    try {
      const reference = JSON.parse(readFileSync(referencePath, "utf8"));
      const nodes = Number(reference.sceneNodes ?? reference.nodes ?? 0);
      const colors = Number(reference.distinctColors ?? reference.colors ?? 0);
      evidence.reference = {
        source: "experience/foundation/reference/REFERENCE-RENDER.json",
        nodes,
        colors,
        thresholds: { minSceneNodes: Math.ceil(nodes * 0.5), minDistinctColors: Math.ceil(colors * 0.5) },
        note: "只读透传参考基线；渲染/色数判定属 T-20261207-14（l2-ref.mjs）",
      };
    } catch {
      risks.push({ id: "reference.unreadable", detail: "REFERENCE-RENDER.json 存在但解析失败；不影响 UI 切片判定", failClosed: false });
    }
  } else {
    risks.push({ id: "reference.missing", detail: "缺 experience/foundation/reference/REFERENCE-RENDER.json；参考档阈值由 T-14 fail-closed", failClosed: false });
  }

  // ---- 14) 收尾：删临时图（--keep/--no-cleanup/--map-id 不删）----
  const keepMap = args.keep || args.noCleanup || args.mapId !== undefined;
  if (keepMap) {
    evidence.cleanup = {
      status: args.mapId !== undefined ? "reused" : "kept",
      mapId,
      name: mapName,
      note: args.mapId !== undefined ? "--map-id 模式不删图（图归编排方）" : "保留给 U-L2-01 用户核验：编辑器地图列表应看到「" + mapName + "」→ 面板容器实例节点下应有 " + createdCount + " 个控件 + 1 个脚本挂载",
    };
    checks.push(makeSkip("cleanup.kept", "按 --keep/--map-id 保留临时图 " + mapId + "（契约 §2：--keep 时 cleanup 标 skipped 而非红）"));
  } else {
    let cleanup;
    try {
      cleanup = removeUiTempMap({ saveLevelDir: locations.saveLevelDir, mapId, name: mapName });
    } catch (error) {
      cleanup = { status: "failed", error: String(error && error.message ? error.message : error) };
    }
    evidence.cleanup = cleanup;
    const remain = readMapShas(candidates);
    const gone = cleanup.status !== "failed" && !remain.save.exists && !remain.editorTemp.exists;
    checks.push(makeCheck("cleanup.removed", gone, gone ? "临时图逐项删除完成（Save/Temp 都已消失）" : "删除后仍有残留：Save=" + remain.save.exists + " Temp=" + remain.editorTemp.exists + (cleanup.error ? " err=" + cleanup.error : ""), { code: L2UI_CODES.CLEANUP_FAILED }));
    const listAfter = parseMapsList(runHost("maps.list.after-cleanup", buildListArgv({ configPath }), { workdir: hostRoot }).stdout);
    const lingering = listAfter.ok ? Boolean(findMapEntry(listAfter.maps, mapId)) : true;
    checks.push(makeCheck("cleanup.not-listed", !lingering, lingering ? "maps 列表仍含已删 mapId=" + mapId : "maps 列表已不含 mapId=" + mapId, { code: L2UI_CODES.CLEANUP_FAILED }));
  }

  // ---- 15) 判定 + 落证据 ----
  if (host.drift) checks.push(makeWarn("host.drift", "宿主 HEAD " + commit + " ≠ 知识基线 " + host.baseline + "（记录实采；命令面差异导致断言失败时停下报 Lead，禁止放宽断言）"));
  if (host.drift) {
    risks.push({ id: "host.drift", detail: "宿主 HEAD " + commit + " ≠ 知识基线 " + host.baseline + "；证据记实际 HEAD，行为差异先报 Lead", failClosed: false });
  }
  evidence.negativeSummary = { total: negative.length, pass: negative.filter((item) => item.pass).length, ids: negative.map((item) => item.id) };
  const gate = evaluateChecks(checks);
  const exitCode = gate.ok ? 0 : 1;
  const result = finish(exitCode);

  if (args.record !== undefined) {
    const recordDir = path.resolve(cwd, args.record === "" ? path.join(DEFAULT_RECORD_DIR, stamp) : args.record);
    mkdirSync(recordDir, { recursive: true });
    const portable = redactEvidence(evidence, { hostRoot, cwd, saveLevelDir: locations.saveLevelDir, outDir });
    writeJsonFile(path.join(recordDir, "evidence.json"), { ...portable, generatedAt: evidence.generatedAt, outDir: relPath(cwd, outDir) });
    result.recordDir = recordDir;
  }

  const lines = renderReport({ evidence, gate, outDir });
  if (!quiet) {
    if (args.json) {
      process.stdout.write(JSON.stringify({ exitCode, outDir: relPath(cwd, outDir), evidence: summarizeForJson(evidence) }, null, 2) + "\n");
      for (const line of lines) console.error(line);
    } else {
      for (const line of lines) console.log(line);
    }
  }
  return { ...result, lines };
}

function eventLoopNoop() {}

function summarizeForJson(evidence) {
  return {
    ok: evidence.ok,
    hostCommit: evidence.hostCommit,
    subject: evidence.subject,
    simulatorOnly: evidence.simulatorOnly,
    map: evidence.map,
    tree: { ok: evidence.tree.ok, count: evidence.tree.count, names: evidence.tree.names.length },
    lua: { ok: evidence.lua.ok, inlineSha: evidence.lua.inlineSha, externalSha: evidence.lua.externalSha, tempSha: evidence.lua.tempSha, mountsPaired: evidence.lua.mountsPaired },
    paths: evidence.paths,
    negative: evidence.negative.map((item) => ({ id: item.id, pass: item.pass })),
    cleanup: evidence.cleanup,
    risks: evidence.risks.map((item) => item.id),
  };
}

function renderReport({ evidence, gate, outDir }) {
  const lines = [];
  lines.push("L2 运行时底座 · UI 切片：" + (gate.ok ? "通过" : "失败") + "（pass " + gate.counts.pass + " / fail " + gate.counts.fail + " / warn " + gate.counts.warn + " / skipped " + gate.counts.skipped + "）");
  lines.push("  宿主=" + String(evidence.host.root).replace(/\\/g, "/") + "（commit=" + (evidence.hostCommit || "未知") + (evidence.host.drift ? " · DRIFT≠" + evidence.host.baseline : "") + "）");
  lines.push("  主体=" + evidence.subject.controls + " 控件（gilControls " + evidence.subject.gilControls + " / 文本 " + evidence.subject.textNodes + " / 图形 " + evidence.subject.imageNodes + "）· 模板 " + evidence.subject.templates + " · 脚本 " + evidence.subject.scripts + " · 绑定 " + (evidence.subject.bindings ?? "-"));
  lines.push("  simulatorOnly=" + (evidence.simulatorOnly.ids.join(",") || "-") + "（" + evidence.simulatorOnly.reason + "）");
  lines.push("  地图=" + evidence.map.mapId + " " + evidence.map.name + "（resyncOk=" + evidence.map.resyncOk + (evidence.map.reused ? " · 复用" : "") + "）");
  lines.push("  回读控件数=" + evidence.tree.count + " / " + evidence.tree.expected + "（名字 " + evidence.tree.names.length + " 个）");
  lines.push("  P3 实例节点=" + evidence.paths.p3.instanceNode + " · 建控件 " + evidence.paths.p3.createdControls + " 个" + (evidence.paths.p3.geometryApplied ? " · 几何 " + evidence.paths.p3.geometryApplied : ""));
  lines.push("  P5 模板=" + (evidence.paths.p5.templateIds.join(",") || "-"));
  lines.push("  P2 模板根/实例根=" + evidence.paths.p2.templateRoot + "/" + evidence.paths.p2.instanceRoot + " deepEqual=" + evidence.paths.p2.deepEqual + " skippedDup=" + evidence.paths.p2.skippedDup + " forceAppend=" + evidence.paths.p2.forceAppend);
  lines.push("  Lua 三同步 inline=" + String(evidence.lua.inlineSha ?? "-").slice(0, 12) + " external=" + String(evidence.lua.externalSha ?? "-").slice(0, 12) + " temp=" + String(evidence.lua.tempSha ?? "-").slice(0, 12) + " mountsPaired=" + evidence.lua.mountsPaired);
  for (const item of evidence.negative) lines.push("  负例 " + item.id + "：" + (item.pass ? "红证成立 ✓ " : "未成立 ✗ ") + item.detail);
  lines.push("  收尾=" + evidence.cleanup.status + (evidence.cleanup.mapId ? "（mapId=" + evidence.cleanup.mapId + "）" : ""));
  for (const failure of gate.failures) lines.push("  FAIL " + failure.id + "：" + failure.detail + (failure.code ? " [" + failure.code + "]" : ""));
  for (const warning of gate.warnings) lines.push("  WARN " + warning.id + "：" + warning.detail);
  for (const skip of gate.skipped) lines.push("  SKIP " + skip.id + "：" + skip.detail);
  for (const risk of evidence.risks) lines.push("  RISK " + risk.id + "：" + risk.detail);
  lines.push("  证据=" + relPath(process.cwd(), path.join(outDir, "evidence.json")));
  return lines;
}

// ============================ 入口 ============================

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  const result = await runL2Ui({ argv: process.argv.slice(2), env: process.env, cwd: process.cwd() });
  process.exitCode = result && Number.isInteger(result.exitCode) ? result.exitCode : 2;
}

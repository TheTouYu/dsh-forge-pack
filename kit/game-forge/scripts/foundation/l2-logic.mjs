#!/usr/bin/env node
// scripts/foundation/l2-logic.mjs — L2-F3 逻辑闭环（服务端图 → 编译 → 注入 → 挂载 → f22）
//
// 契约：docs/foundation/L2-CONTRACT.md §2（E_L2_GRAPH_MISSING / E_L2_GRAPH_MOUNT_MISSING /
//       E_L2_F22_MISSING / E_L2_CLEANUP_FAILED）+ docs/foundation/L1-CONTRACT.md §1（环境事实）
//       + TETRIS-REFERENCE §5 第 9 步（挂载判据）+ 任务卡 T-20261207-09。
//
// 一条命令（按顺序，全部有回读）：
//   建临时图 GF-F2-LOGIC-<ts>（maps:create → maps:init --write → maps:resync）
//   → 生成宿主工程（generatePackage：2 张服务端图，含 1 张带信号的图）
//   → apply(map,resources,compile)：注册信号 + 完整 config 编译（--noinject）
//   → 负例 a：不建占位直接注入 → 宿主逐字报错 + 回读仍缺图（红）
//   → apply(map,compile,inject,mount)：图占位 → 注入 → 挂载到关卡实体 1094713345（entity 层）
//   → 回读：assets:node-graphs read --json（图存在且 nodeCount>0）+ assets:mounts list（entity 行含图）
//   → 负例 b：只 def 层挂载 → 覆盖断言红；负例 c：删 entity 挂载 → 回读红（随后恢复）
//   → maps:resync 收口（Save/Temp 同 sha）→ f22 日志扫描（pending-user / verified）
//   → 证据 → 删临时图（--keep 保留）。
//
// 退出码：0 结构+负例全过（f22 允许 pending-user）；1 有断言不过；2 环境/参数错误。
//
// ⚠ 宿主写盘纪律（L2-CONTRACT §6）：宿主 .gil/.gip/Temp 是共享可变状态，同一时刻只允许一个任务写。
//   本脚本默认执行写盘；并行任务期间只能跑 --dry-run / --checklist。
//
// 实测事实（2026-12-07 宿主仓库 @14f8715d，路径见 sources.json#hostRoot，只读核实）：
//   - 注入器按 id 找 root6 文件夹条目；地图没有同 id 的 NodeGraph 占位 → 逐字报
//     `注入失败 game_0.gia：target NodeGraph not found: <id>`（且 gsts 仍 exit 0 —— 假绿陷阱，
//     所以本脚本只认 :inject 汇总行的 fail 计数与图回读，不认退出码）。
//   - 编译产物命名（src/compiler/ir_to_gia.ts）：IR 单图 → game.gia；多图 → game_<idx>.gia。
//   - 带信号的图必须用完整 config（含 inject.mapId）+ --noinject；gsts.compile.config.ts 会报
//     signal registry is required when encoding signal nodes。
//   - 挂载 list 四段：== node graphs / == definitions / == entities / == graphs not mounted anywhere；
//     执行层只有 kind=entity（def 层只写模板，场景不执行）。
//   - f22 = 服务端节点 print，落真机 .gia 的 entry field 22（marker 文本）；f23 = 客户端 Lua（field 23）。
//     本机日志实测 marker 样本 qax-server-signal-armed / qax-server-bgm（夹具见 test/fixtures/foundation/）。

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { applyPlan, mountCoverageOf, parseMountSurvey } from "../../qianxing/apply.mjs";
import { generatePackage } from "../../qianxing/generate/index.mjs";
import { LEVEL_ENTITY_ID, planAssembly, summarizePlan } from "../../qianxing/plan.mjs";
import { deviceLogDir, listDeviceLogs, parseDeviceLog } from "../../qianxing/verify/devicelog.mjs";
import {
  buildHostInfo,
  buildInitArgv,
  buildResyncArgv,
  hostCommitOf,
  makePortableEvidence,
  mapPathCandidates,
  nextMapIdFromIds,
  parseCreateOutput,
  parseInitOutput,
  parseMapsList,
  parseResyncOutput,
  readMapShas,
  removeTree,
  resolveHostForRun,
  resolveSaveLocations,
  runGsts,
  scanMapIds,
  stampNow,
  summarizeRun,
  summarizeText,
  writeJsonFile,
  writeProjectConfig,
} from "./verify-map.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

export const L2_LOGIC_SCHEMA_VERSION = 1;
export const L2_LOGIC_EVIDENCE_KIND = "foundation-l2-logic-evidence";
export const TEMP_MAP_PREFIX = "GF-F2-LOGIC-";
export const DEFAULT_PLAYER_ID = 110170759;
export const DEFAULT_MARKER_PREFIX = "qax-l2-logic";
export const DEFAULT_OUT_ROOT = path.join("qianxing", "out", "foundation-l2-logic");
export const HOST_BASELINE_COMMIT = "93957ae5";
export const COMMAND_TIMEOUT_MS = 300000;
export const SERVER_GRAPH_FLOOR = 1073741825;
/**
 * 服务端图分配的默认起点：1073741825 是地图骨架里的默认图槽——**只读命令（listGraphs）看不见它，
 * 但注入器能匹配到它**（实测：maps:init 后 read graphs=[]，直接注入 id=1073741825 却 mode=replace 成功）。
 * 所以「不建占位直接注入必须红」只能用 >=1073741826 的 id 演示，默认分配也从这里起。
 */
export const SERVER_GRAPH_START = 1073741826;
/** 客户端图 id 段起点（0x40800001）；服务端图分配必须避开（宿主 nextGraphId 同口径）。 */
export const CLIENT_GRAPH_ID_START = 1082130433;
export const USER_EVIDENCE_SLOT = "experience/foundation/user-evidence/U-L2-01/";
export const F22_FIXTURE = path.join("test", "fixtures", "foundation", "l2-f22-sample.gia");
export const F22_FIXTURE_PROVENANCE = path.join("test", "fixtures", "foundation", "l2-f22-sample.provenance.json");
/** 试玩后日志的最小延迟：注入写盘后 30s 内产生的 .gia 不算「试玩后」（编辑器/旧会话可能刚好在写）。 */
export const F22_FRESH_DELAY_MS = 30000;

/** L2 契约 §2 的失败判据 + 本任务补的图/编译/负例扩展码（扩展码写进 detail，不放宽契约码语义）。 */
export const CHECK_CODES = Object.freeze({
  GRAPH_MISSING: "E_L2_GRAPH_MISSING",
  GRAPH_MOUNT_MISSING: "E_L2_GRAPH_MOUNT_MISSING",
  F22_MISSING: "E_L2_F22_MISSING",
  CLEANUP_FAILED: "E_L2_CLEANUP_FAILED",
  COMPILE_NO_ARTIFACT: "E_L2_COMPILE_NO_ARTIFACT",
  TEMP_SAVE_MISMATCH: "E_L2_TEMP_SAVE_MISMATCH",
  NEGATIVE_NOT_RED: "E_L2_NEGATIVE_NOT_RED",
});

/** 需要真写才能验的项（等 Lead 放行；--checklist 打印，也落 experience/foundation/l2/）。 */
export const REAL_WRITE_ITEMS = Object.freeze([
  {
    id: "map.create+init",
    item: "maps:create GF-F2-LOGIC-<ts> + maps:init --write + maps:resync",
    why: "图占位/注入/挂载都必须写 .gil；临时图是唯一合法写域",
    verify: "parseCreateOutput/parseInitOutput（writePerformed=true）+ Save/Temp sha",
  },
  {
    id: "graph.placeholder",
    item: "assets:node-graphs create --graph-id <id> --name <名> --gil <gil> --write（每张服务端图）",
    why: "注入器按 id 找 root6 条目；缺占位 → target NodeGraph not found",
    verify: "assets:node-graphs read --json 的 graphs[] 出现该 id（nodeCount 允许先 0）",
  },
  {
    id: "compile.full-config",
    item: "gsts -c <host-project>/gsts.config.ts --noinject（不是 gsts.compile.config.ts）",
    why: "带信号的图要地图信号注册表；无 inject 的 compile config 直接报 signal registry required",
    verify: "dist/src/game.gia（单图）或 game_<i>.gia（多图）+ game.json 非空",
  },
  {
    id: "inject",
    item: "gsts -c <host-project>/gsts.config.ts（inject{gameRegion,playerId,mapId,nodeGraphId}）",
    why: "注入是把 GIA 写进 .gil 的 root10；playerId 必须是真实存档目录名（本机 110170759）",
    verify: "注入汇总行 fail=0 + assets:node-graphs read --json 的 nodeCount>0（exit 0 不算）",
  },
  {
    id: "negative.a.no-placeholder",
    item: "编译后、建占位前直接跑注入（负例 a）",
    why: "证明「必须先建占位」不是口头纪律",
    verify: "宿主逐字 target NodeGraph not found + 回读仍缺图 + Save sha 未变",
  },
  {
    id: "mount.entity",
    item: "assets:mounts attach 1094713345 --graph <id> --entity --gil <gil> --write",
    why: "注入 ≠ 生效；只有 kind=entity 行会执行，def 层不执行",
    verify: "assets:mounts list：entity 行 graphs= 含该 id 且不在 not-mounted 段",
  },
  {
    id: "negative.b.def-only",
    item: "把图从 entity 摘下、只挂到 def 目标（负例 b）",
    why: "def-only 最容易被误当成功（def 行命中且不在 not-mounted 段）",
    verify: "本脚本 mountCoverage 判红（仅 def 层，场景不执行）",
  },
  {
    id: "negative.c.detach",
    item: "注入+挂载成功后 detach entity 挂载（负例 c）",
    why: "证明回读断言真的读挂载表，不是读上次的缓存",
    verify: "回读 entity 行不再含该图 → 判红；随后 re-attach 恢复绿",
  },
  {
    id: "resync.sha",
    item: "maps:resync --map-id <id>（--config）后比 Save/Temp sha",
    why: "Temp 是编辑器真读的兄弟目录；任何写后不 resync 会出现「看不到图/旧图」",
    verify: "readMapShas：save.sha256 === editorTemp.sha256",
  },
  {
    id: "f22.playtest",
    item: "用户按 U-L2-01 进图试玩，服务端 print marker 落 f22",
    why: "工程侧造不出真机日志；不许伪造 verified",
    verify: "真机 Beyond_Debug_Log/*.gia 的 field22 marker 含本次唯一 marker；否则 pending-user",
  },
  {
    id: "cleanup",
    item: "逐项 unlink + rmdir 删临时图（--keep 保留给 U-L2-01）",
    why: "rmSync 递归在本机会静默不删；临时图不能留在用户存档里",
    verify: "Save_Level/<id>/ 与 Temp/<id>.gil 均不存在；--keep 时 status=kept",
  },
]);

// ============================ 纯函数：名字 / ID / 蓝图 ============================

export function isLogicTempMapName(name) {
  return /^GF-F2-LOGIC-\d{8}-\d{6}(-\d+)?$/.test(String(name ?? ""));
}

export function logicTempMapName(stamp) {
  return TEMP_MAP_PREFIX + String(stamp ?? stampNow());
}

/**
 * 在服务端图 id 段分配 count 个空闲 id。
 * 宿主 nextGraphId（assets_node_graphs.ts:389）：只扫**服务端段**已有图 id（排除客户端段 1082130433+），
 * 取 max+1；服务端段为空时从 1073741825 起。这里显式给 id 是为了占位/注入/挂载同号。
 */
export function allocateGraphIds({ existingIds, count, floor = SERVER_GRAPH_START }) {
  const used = new Set(
    (Array.isArray(existingIds) ? existingIds : [])
      .map(Number)
      .filter((id) => Number.isSafeInteger(id) && id > 0 && id < CLIENT_GRAPH_ID_START),
  );
  const floorId = Number.isSafeInteger(floor) ? Math.max(floor, SERVER_GRAPH_START) : SERVER_GRAPH_START;
  // 与宿主 create 同口径：服务端段 max+1；段为空时从 floor（1073741825）起。
  let cursor = used.size > 0 ? Math.max(...used) + 1 : floorId;
  if (cursor < floorId) cursor = floorId;
  const out = [];
  const want = Math.max(1, Math.floor(Number(count) || 0));
  while (out.length < want) {
    while (used.has(cursor)) cursor += 1;
    if (cursor >= CLIENT_GRAPH_ID_START) throw new Error("服务端图 id 段已耗尽（cursor=" + cursor + " 落到客户端段 " + CLIENT_GRAPH_ID_START + "）");
    out.push(cursor);
    used.add(cursor);
    cursor += 1;
  }
  return out;
}

function logicNode(key, identifier, pinValues) {
  return { key, identifier, pinValues: pinValues ?? {} };
}

function logicFlow(from, to) {
  return { kind: "flow", from: { node: from, pin: "流程输出" }, to: { node: to, pin: "流程输入" } };
}

export const GRAPH_REF_MAIN = "logic-armed";
export const GRAPH_REF_SIGNAL = "logic-signal";
export const GRAPH_NAME_MAIN = "L2 逻辑·开局打印";
export const GRAPH_NAME_SIGNAL = "L2 逻辑·信号回声";
export const SIGNAL_NAME = "l2_ping";

/**
 * L2 逻辑验收蓝图（纯函数）：2 张服务端实体图，都挂关卡实体。
 * - main：On_Created → Print(<marker>)（f22 判据）
 * - signal：On_Signal(l2_ping) → Print(<marker>-signal)（带信号 → 必须完整 config 编译）
 * graphIds 必须显式给（占位/注入/挂载同号）；mapId 给真实图 id 时走 reuse。
 */
export function logicBlueprint({ mapId, playerId, graphIds, marker, region = "China", name } = {}) {
  const ids = Array.isArray(graphIds) ? graphIds.map(Number) : [];
  if (ids.length < 2 || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) {
    throw new Error("logicBlueprint 需要 2 个显式 graphIds（服务端图 id）");
  }
  const map = Number(mapId);
  const reuse = Number.isSafeInteger(map) && map > 0;
  const print = String(marker ?? DEFAULT_MARKER_PREFIX);
  return {
    schemaVersion: "0.2",
    game: { id: "l2-logic", name: "L2 逻辑闭环验收" },
    target: {},
    scenes: [],
    templates: [],
    combat: {},
    ui: [],
    content: {},
    assets: {},
    limits: {},
    coverage: {},
    buildSteps: [],
    nodeGraphs: [
      {
        id: GRAPH_REF_MAIN,
        name: GRAPH_NAME_MAIN,
        kind: "实体节点图",
        side: "server",
        numericId: ids[0],
        graphId: ids[0],
        host: { kind: "entity", role: "level", mount: "关卡实体 " + LEVEL_ENTITY_ID },
        templateRef: GRAPH_REF_MAIN,
        variables: [],
        nodes: [
          logicNode("on-created", "Trigger.Entity_Related.On_Created"),
          logicNode("log-armed", "Execution.Common_Node.Print", { "字符串": print }),
        ],
        connections: [logicFlow("on-created", "log-armed")],
        comments: [{ text: "进图打 " + print + "（f22 判据：服务端节点 print 落 marker 段）" }],
        dsl: "",
      },
      {
        id: GRAPH_REF_SIGNAL,
        name: GRAPH_NAME_SIGNAL,
        kind: "实体节点图",
        side: "server",
        numericId: ids[1],
        graphId: ids[1],
        host: { kind: "entity", role: "level", mount: "关卡实体 " + LEVEL_ENTITY_ID },
        templateRef: GRAPH_REF_SIGNAL,
        variables: [],
        nodes: [
          logicNode("on-signal", "Trigger.Signal.On_Signal", { "信号名": SIGNAL_NAME }),
          logicNode("log-signal", "Execution.Common_Node.Print", { "字符串": print + "-signal" }),
        ],
        connections: [logicFlow("on-signal", "log-signal")],
        comments: [{ text: "监听服务端信号 " + SIGNAL_NAME + "；证明带信号图必须用完整 config 编译（信号注册表来自地图）" }],
        dsl: "",
      },
    ],
    resources: { signals: [{ name: SIGNAL_NAME, params: [{ name: "value", type: "int" }] }], levelVariables: [] },
    world: {
      map: reuse
        ? { mode: "reuse", mapId: map }
        : { mode: "create", name: name ? String(name) : "L2 逻辑闭环" },
    },
    bindings: {},
    wiring: {},
    scripts: {},
    host: {
      inject: {
        gameRegion: region,
        playerId: Number(playerId) > 0 ? Number(playerId) : 0,
        mapId: reuse ? map : 0,
        nodeGraphId: ids[0],
      },
    },
  };
}

export function expectedGraphsOf(blueprint) {
  return (Array.isArray(blueprint?.nodeGraphs) ? blueprint.nodeGraphs : [])
    .filter((graph) => graph && String(graph.side ?? "server") === "server")
    .map((graph) => ({
      id: Number(graph.numericId ?? graph.graphId),
      name: graph.name ?? null,
      minNodes: Array.isArray(graph.nodes) ? graph.nodes.length : 1,
      ref: graph.id ?? null,
    }))
    .filter((graph) => Number.isSafeInteger(graph.id) && graph.id > 0);
}

// ============================ 纯函数：图回读（assets:node-graphs read --json） ============================

/**
 * 解析 assets:node-graphs read --json。宿主口径（assets_node_graphs.ts runRead）：
 * { gil, graphs: [{id,name?,nodeCount}], composites: [{id,name,category}] }。
 * 文本混入（警告/回显）时不猜：取第一个 '{' 起尝试解析，失败返回 ok:false。
 */
export function parseGraphReadback(input) {
  let json = input;
  const empty = { ok: false, reason: null, gil: null, graphs: [], composites: [] };
  if (typeof input === "string") {
    const text = input.trim();
    if (!text) return { ...empty, reason: "回读为空（assets:node-graphs read --json 没有输出）" };
    const start = text.indexOf("{");
    if (start < 0) return { ...empty, reason: "回读不是 JSON：没有 '{'" };
    try {
      json = JSON.parse(text.slice(start));
    } catch (error) {
      return { ...empty, reason: "回读 JSON 解析失败：" + String(error && error.message ? error.message : error) };
    }
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) return { ...empty, reason: "回读不是对象" };
  if (!Array.isArray(json.graphs)) return { ...empty, gil: json.gil ?? null, reason: "回读缺 graphs 数组（宿主 --json 口径）" };
  const graphs = [];
  for (const item of json.graphs) {
    const id = Number(item && item.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    graphs.push({
      id,
      name: typeof item.name === "string" ? item.name : null,
      nodeCount: Number.isFinite(Number(item.nodeCount)) ? Number(item.nodeCount) : 0,
    });
  }
  const composites = (Array.isArray(json.composites) ? json.composites : [])
    .map((item) => (item && Number.isInteger(Number(item.id)) ? { id: Number(item.id), name: item.name ?? null } : null))
    .filter(Boolean);
  return { ok: true, reason: null, gil: typeof json.gil === "string" ? json.gil : null, graphs, composites };
}

/**
 * 图存在性断言（契约 E_L2_GRAPH_MISSING）：必须按 id 命中，且 nodeCount > 0。
 * 只判「stdout 含 id」是假绿——占位图 nodeCount=0。
 */
export function evaluateGraphPresence({ readback, expected }) {
  const list = Array.isArray(expected) ? expected : [];
  const problems = [];
  const found = [];
  if (!readback || readback.ok !== true) {
    return {
      ok: false,
      code: CHECK_CODES.GRAPH_MISSING,
      problems: ["图回读不可用：" + String((readback && readback.reason) || "未知原因")],
      found,
      missing: list.map((item) => Number(item.id)),
      zeroNode: [],
      nameMismatches: [],
    };
  }
  const byId = new Map(readback.graphs.map((graph) => [graph.id, graph]));
  const missing = [];
  const zeroNode = [];
  const nameMismatches = [];
  for (const item of list) {
    const id = Number(item.id);
    const hit = byId.get(id);
    if (!hit) {
      missing.push(id);
      problems.push("图 " + id + " 不在 maps:node-graphs read 列表（未建占位或未注入）");
      continue;
    }
    if (!(hit.nodeCount > 0)) {
      zeroNode.push(id);
      problems.push("图 " + id + " nodeCount=" + hit.nodeCount + "（只有占位/注入未生效，节点数必须 > 0）");
      continue;
    }
    const minNodes = Number(item.minNodes) > 0 ? Number(item.minNodes) : 1;
    if (hit.nodeCount < minNodes) {
      problems.push("图 " + id + " nodeCount=" + hit.nodeCount + " < 蓝图节点数 " + minNodes + "（注入内容不完整）");
      found.push(hit);
      continue;
    }
    // 名称不能当存在性判据：注入器会用 GIA 里的图名覆盖占位名（实测注入后叫 _GSTS_game）。
    if (item.name && hit.name && String(item.name) !== String(hit.name)) nameMismatches.push({ id, expected: item.name, actual: hit.name });
    found.push(hit);
  }
  return {
    ok: problems.length === 0,
    code: problems.length === 0 ? null : CHECK_CODES.GRAPH_MISSING,
    problems,
    found,
    missing,
    zeroNode,
    nameMismatches,
  };
}

// ============================ 纯函数：编译产物命名 ============================

/** 产物命名契约（src/compiler/ir_to_gia.ts）：单图 game.gia；多图 game_<idx>.gia。 */
export function parseCompileArtifacts(files) {
  const names = (Array.isArray(files) ? files : []).map((file) => path.basename(String(file))).filter(Boolean);
  const gia = names.filter((name) => /\.gia$/i.test(name));
  const gameGia = gia.filter((name) => /^game\.gia$/i.test(name));
  const gameIndexed = gia
    .filter((name) => /^game_\d+\.gia$/i.test(name))
    .sort((a, b) => Number(/(\d+)/.exec(a)[1]) - Number(/(\d+)/.exec(b)[1]));
  return { names, gia, gameGia, gameIndexed };
}

export function evaluateCompileArtifacts({ files, graphCount }) {
  const parsed = parseCompileArtifacts(files);
  const count = Math.max(1, Math.floor(Number(graphCount) || 0));
  const problems = [];
  const expectedNames = count <= 1 ? ["game.gia"] : Array.from({ length: count }, (_, index) => "game_" + index + ".gia");
  if (parsed.gia.length === 0) {
    problems.push("dist/src 下 0 个 .gia（宿主编译未产出产物：exit 0 不等于有产物）");
  } else if (count <= 1) {
    if (parsed.gameGia.length === 0) problems.push("单图产物应为 game.gia，实际：" + parsed.gia.join(", "));
  } else {
    const missing = expectedNames.filter((name) => !parsed.gia.includes(name));
    if (missing.length > 0) {
      problems.push("多图产物缺按序命名：" + missing.join(", ") + "（实际：" + parsed.gia.join(", ") + "）");
    }
    if (parsed.gia.length < count) problems.push(".gia 数 " + parsed.gia.length + " < 图数 " + count);
  }
  return {
    ok: problems.length === 0,
    code: problems.length === 0 ? null : CHECK_CODES.COMPILE_NO_ARTIFACT,
    problems,
    expectedNames,
    parsed,
  };
}

// ============================ 纯函数：注入输出（含假绿陷阱） ============================
// 宿主 injectMany 对失败只 ui.error + 汇总注入了事，进程仍 exit 0（2026-12-07 读码核实）。
// 所以成功判据 = 汇总行 fail=0 且 count>=图数；失败判据 = 汇总 fail>0 或 target NodeGraph not found。

const INJECT_SUMMARY_ZH = /注入全部完成（成功\s*(\d+)，失败\s*(\d+)，共\s*(\d+)\s*个）/;
const INJECT_SUMMARY_EN = /All injections done \(ok (\d+), fail (\d+), total (\d+)\)/;
const TARGET_NOT_FOUND = /target NodeGraph not found:\s*(\d+)/g;
const INJECT_ERROR_LINE = /(注入失败|Injection failed)[^\r\n]*/g;

export function parseInjectOutput(text) {
  const source = String(text ?? "");
  const zh = INJECT_SUMMARY_ZH.exec(source);
  const en = zh ? null : INJECT_SUMMARY_EN.exec(source);
  const summary = zh
    ? { ok: Number(zh[1]), fail: Number(zh[2]), count: Number(zh[3]), line: zh[0] }
    : en
      ? { ok: Number(en[1]), fail: Number(en[2]), count: Number(en[3]), line: en[0] }
      : null;
  const targetNotFound = [];
  TARGET_NOT_FOUND.lastIndex = 0;
  let hit;
  while ((hit = TARGET_NOT_FOUND.exec(source)) !== null) {
    const id = Number(hit[1]);
    if (Number.isSafeInteger(id) && !targetNotFound.includes(id)) targetNotFound.push(id);
  }
  const errorLines = [];
  INJECT_ERROR_LINE.lastIndex = 0;
  while ((hit = INJECT_ERROR_LINE.exec(source)) !== null) {
    const line = hit[0].replace(/^\[error\]\s*/i, "").trim();
    if (line && !errorLines.includes(line)) errorLines.push(line);
  }
  return { summary, targetNotFound, errorLines };
}

export function evaluateInject({ run, text, graphCount }) {
  const source = text ?? (run ? String(run.stdout ?? "") + "\n" + String(run.stderr ?? "") : "");
  const parsed = parseInjectOutput(source);
  const count = Math.max(1, Math.floor(Number(graphCount) || 0));
  const problems = [];
  if (!parsed.summary) {
    problems.push("注入输出缺汇总行「注入全部完成（成功 X，失败 Y，共 Z 个）」——无法判定注入结果");
  } else {
    if (parsed.summary.fail > 0) problems.push("注入失败 " + parsed.summary.fail + " / 共 " + parsed.summary.count + "（宿主对失败仍 exit 0，假绿）");
    if (parsed.summary.count < count) problems.push("注入条数 " + parsed.summary.count + " < 图数 " + count);
    if (parsed.summary.ok < count) problems.push("注入成功 " + parsed.summary.ok + " < 图数 " + count);
  }
  if (parsed.targetNotFound.length > 0) problems.push("宿主逐字报错：target NodeGraph not found: " + parsed.targetNotFound.join(", "));
  if (run && run.ok === false) problems.push("注入命令退出码非 0（" + String(run.exitCode) + "）");
  return {
    ok: problems.length === 0,
    code: problems.length === 0 ? null : CHECK_CODES.GRAPH_MISSING,
    problems,
    ...parsed,
    stdoutTail: run ? summarizeText(run.stdout, 600) : null,
    stderrTail: run ? summarizeText(run.stderr, 400) : null,
  };
}

/** 负例 a：不建占位直接注入必须红：宿主逐字 target NodeGraph not found + 回读仍缺图 + sha 未变。 */
export function evaluateNegativePlaceholder({ inject, graphIds, readback, shaBefore, shaAfter }) {
  const expected = (Array.isArray(graphIds) ? graphIds : []).map(Number);
  const problems = [];
  const details = [];
  const injectProblems = inject && Array.isArray(inject.problems) ? inject.problems : [];
  const notFound = inject && Array.isArray(inject.targetNotFound) ? inject.targetNotFound : [];
  const missing = expected.filter((id) => !notFound.includes(id));
  if (missing.length > 0) problems.push("宿主没有对图 " + missing.join(", ") + " 报 target NodeGraph not found（负例没有真正触发）");
  if (injectProblems.length === 0) problems.push("注入判定意外为绿（不建占位居然成功 = 假绿）");
  const presence = evaluateGraphPresence({ readback, expected: expected.map((id) => ({ id, minNodes: 1 })) });
  if (presence.ok) problems.push("负例后回读居然有图（注入实际写进去了）");
  else details.push("回读仍缺图：" + presence.problems.join("；"));
  if (shaBefore && shaAfter && shaBefore !== shaAfter) problems.push("负例后 .gil sha 变了（" + String(shaBefore).slice(0, 12) + " -> " + String(shaAfter).slice(0, 12) + "）");
  else if (shaBefore && shaAfter) details.push("Save sha 未变 " + String(shaBefore).slice(0, 12) + "…");
  return {
    ok: problems.length === 0,
    code: problems.length === 0 ? null : CHECK_CODES.NEGATIVE_NOT_RED,
    problems,
    details,
    hostErrors: inject && Array.isArray(inject.errorLines) ? inject.errorLines.slice(0, 4) : [],
    targetNotFound: notFound,
  };
}

// ============================ 纯函数：挂载回读（四段 survey） ============================

/**
 * 挂载覆盖断言（契约 E_L2_GRAPH_MOUNT_MISSING）：
 * 每个图必须出现在 kind=entity 行 target=1094713345 的 graphs= 里，且不在 not-mounted 段。
 * def 行命中只是「模板层写成功」，场景不执行 → 必须红（ADR-0005）。
 */
export function evaluateMountPresence({ text, graphIds, entityId = LEVEL_ENTITY_ID }) {
  const survey = parseMountSurvey(text);
  const ids = (Array.isArray(graphIds) ? graphIds : []).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0);
  const mounts = ids.map((id) => ({ graphRef: "graph:" + id, graphId: id, targetId: Number(entityId), layer: "entity" }));
  const coverage = mountCoverageOf({ mounts, survey });
  const problems = coverage.problems.slice();
  for (const id of ids) {
    if (survey.unmounted.has(id)) problems.push("图 " + id + " 在 graphs not mounted anywhere 段");
  }
  return {
    ok: problems.length === 0,
    code: problems.length === 0 ? null : CHECK_CODES.GRAPH_MOUNT_MISSING,
    problems,
    okList: coverage.okList,
    entityLine: survey.entity.has(Number(entityId)) ? { targetId: Number(entityId), graphs: survey.entity.get(Number(entityId)) } : null,
    defTargets: Array.from(survey.def.keys()),
    unmounted: Array.from(survey.unmounted),
    survey,
  };
}

/** 负例 b：只 def 层挂载必须红；负例 c：删 entity 挂载必须红。两者共用「期望红」判定。 */
export function evaluateNegativeMountRed({ text, graphIds, entityId = LEVEL_ENTITY_ID, label }) {
  const presence = evaluateMountPresence({ text, graphIds, entityId });
  if (presence.ok) {
    return {
      ok: false,
      code: CHECK_CODES.NEGATIVE_NOT_RED,
      problems: [String(label || "负例") + "：覆盖断言仍然为绿（def-only / 卸载后回读不可信）"],
      detail: null,
      presence,
    };
  }
  return { ok: true, code: null, problems: [], detail: presence.problems.join("；"), presence };
}

// ============================ 纯函数：f22（真机日志） ============================

/**
 * 真机调试日志 → f22 / f23 结构。
 * wire 事实（qianxing/verify/devicelog.mjs 注释 + 本机样本实测）：entry field22 = 服务端 print（f22），
 * field23 = 客户端 Lua print（f23）。marker 样本：qax-server-signal-armed / qax-server-bgm。
 */
export function parseDeviceLogChannels(buffer) {
  const parsed = parseDeviceLog(buffer);
  if (!parsed.ok) return { ok: false, reason: parsed.reason, f22: [], f23: [], entries: 0 };
  const f22 = [];
  const f23 = [];
  for (const entry of parsed.entries) {
    for (const text of entry.markers) {
      f22.push({
        channel: "f22",
        time: entry.time ?? null,
        levelName: entry.levelName ?? null,
        entityTemplateId: entry.entityTemplateId ?? null,
        frame: entry.frame ?? null,
        text,
      });
    }
    for (const text of entry.messages) {
      f23.push({
        channel: "f23",
        time: entry.time ?? null,
        levelName: entry.levelName ?? null,
        entityTemplateId: entry.entityTemplateId ?? null,
        frame: entry.frame ?? null,
        text,
      });
    }
  }
  return { ok: true, reason: null, f22, f23, entries: parsed.entries.length };
}

export function findF22Marker(records, marker) {
  const needle = String(marker ?? "");
  const hits = (Array.isArray(records) ? records : []).filter((record) => record && typeof record.text === "string" && needle !== "" && record.text.includes(needle));
  return { ok: hits.length > 0, hits, marker: needle };
}

/** f22 记录 → 人读行（便于给用户复制/对比）；parseF22Line 是它的逆。 */
export function renderF22Line(record) {
  const item = record ?? {};
  return "[f22] " + String(item.time ?? "-") + " level=" + String(item.levelName ?? "-") + " entity=" + String(item.entityTemplateId ?? "-") + " frame=" + String(item.frame ?? "-") + " marker=" + String(item.text ?? "");
}

export function parseF22Line(line) {
  const match = /^\[f22\]\s+(\S+)\s+level=(.*?)\s+entity=(\S+)\s+frame=(\S+)\s+marker=(.*)$/.exec(String(line ?? "").trim());
  if (!match) return null;
  return {
    channel: "f22",
    time: match[1] === "-" ? null : match[1],
    levelName: match[2] === "-" ? null : match[2],
    entityTemplateId: match[3] === "-" ? null : Number(match[3]),
    frame: match[4] === "-" ? null : Number(match[4]),
    text: match[5],
  };
}

/** 试玩步骤（写进证据；用户不需要读代码）。 */
export const F22_USER_STEPS = Object.freeze([
  "1. 编辑器打开地图 GF-F2-LOGIC-<ts>（列表里可能要先刷新）；确认两张服务端图在「节点图」面板里。",
  "2. 点试玩进图；等 3 秒后按 Esc 退出（服务端 On_Created 会在进图时打印 marker）。",
  "3. 退出后跑 node scripts/foundation/l2-logic.mjs --scan-f22 --marker <marker> 只读复查；期望 f22 命中。",
  "4. 把日志文件名/时间与「试玩时看到的画面」一起贴进 experience/foundation/user-evidence/U-L2-01/。",
]);

/**
 * f22 判定：唯一 marker 命中 → verified；注入后没有任何新日志 → pending-user；
 * 有注入后的新日志但没有 marker → E_L2_F22_MISSING（试玩发生了却没打出来）。
 */
export function evaluateF22({ scans, marker, injectedAtMs, mapName = null, logDirFound = true, logsAvailable = true, freshDelayMs = F22_FRESH_DELAY_MS }) {
  const list = Array.isArray(scans) ? scans : [];
  const needle = String(marker ?? "");
  const wantedLevel = mapName ? String(mapName) : null;
  let f22Total = 0;
  const hits = [];
  for (const scan of list) {
    if (!scan || scan.ok !== true) continue;
    for (const record of scan.f22 ?? []) {
      f22Total += 1;
      if (needle && String(record.text ?? "").includes(needle)) hits.push({ file: scan.name ?? null, ...record });
    }
  }
  // 「注入后新日志」还必须是**本图**的日志：别的图的试玩不能证明本图没打 f22。
  const fresh = list.filter((scan) => {
    if (!Number.isFinite(scan && scan.mtimeMs) || !Number.isFinite(Number(injectedAtMs))) return false;
    if (scan.mtimeMs < Number(injectedAtMs) + freshDelayMs) return false;
    if (!wantedLevel) return true;
    const levels = Array.isArray(scan.levelNames) ? scan.levelNames : [];
    return levels.includes(wantedLevel);
  });
  if (hits.length > 0) return { status: "verified", ok: true, code: null, marker: needle, hits, f22Total, freshLogs: fresh.map((scan) => scan.name ?? null), problems: [] };
  if (fresh.length === 0) {
    return {
      status: "pending-user",
      ok: null,
      code: null,
      marker: needle,
      hits: [],
      f22Total,
      freshLogs: [],
      problems: [],
      reason: !logDirFound
        ? "没有真机日志目录（Beyond_Debug_Log）"
        : list.length === 0 && logsAvailable
          ? "注入后 6h 窗口内没有真机日志（目录存在，但日志都早于本次运行）"
          : list.length === 0
            ? "真机日志目录为空（没有 *.gia）"
            : "注入后本图没有新日志：用户还没试玩",
    };
  }
  return {
    status: "missing",
    ok: false,
    code: CHECK_CODES.F22_MISSING,
    marker: needle,
    hits: [],
    f22Total,
    freshLogs: fresh.map((scan) => scan.name ?? null),
    problems: ["注入后 " + fresh.length + " 份本图日志里没有 marker「" + needle + "」（f22 记录 " + f22Total + " 条）——试玩发生了但服务端 print 没落盘"],
  };
}

// ============================ 纯函数：宿主 argv / 临时图 ============================

export function buildCreateMapArgv({ name, configPath }) {
  if (!isLogicTempMapName(name)) throw new Error("临时图名必须形如 " + TEMP_MAP_PREFIX + "<YYYYMMDD-HHMMSS>：" + name);
  return ["--config", String(configPath), "maps:create", "--name", String(name)];
}

export function buildInjectArgv({ configPath }) {
  return ["-c", String(configPath)];
}

export function buildGraphReadArgv({ gil }) {
  return ["assets:node-graphs", "read", "--gil", String(gil), "--json"];
}

export function buildMountsListArgv({ gil }) {
  return ["assets:mounts", "list", "--gil", String(gil)];
}

export function buildMountArgv({ action, targetId, graphId, layer = "entity", gil, write = false }) {
  if (!["attach", "detach"].includes(action)) throw new Error("action 必须是 attach/detach：" + action);
  const argv = ["assets:mounts", action, String(targetId), "--graph", String(graphId), layer === "def" ? "--def" : "--entity", "--gil", String(gil)];
  if (write) argv.push("--write");
  return argv;
}

export function buildGraphPlaceholderArgv({ graphId, name, gil }) {
  return ["assets:node-graphs", "create", "--graph-id", String(graphId), "--name", String(name), "--gil", String(gil), "--write"];
}

/** 清理临时图：逐项 unlink + rmdir（本机 rmSync recursive 会静默不删，见 verify-map.removeTree）。 */
export function removeLogicTempMap({ saveLevelDir, mapId, name }) {
  if (!isLogicTempMapName(name)) throw new Error("拒绝删除非 " + TEMP_MAP_PREFIX + " 临时图：" + name);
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
  return { status: removed.length > 0 ? "removed" : "absent", mapId: Number(mapId), name, removed };
}

/** sha256 文件（与 verify-map 同口径）。 */
export function sha256FileOf(file) {
  try {
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  } catch {
    return null;
  }
}

// ============================ 证据聚合 ============================

export function buildVerdict(checks) {
  const list = Array.isArray(checks) ? checks : [];
  const failures = list.filter((check) => check && check.status === "fail");
  const pending = list.filter((check) => check && check.status === "pending");
  return {
    ok: failures.length === 0,
    counts: {
      pass: list.filter((check) => check && check.status === "pass").length,
      fail: failures.length,
      pending: pending.length,
      skipped: list.filter((check) => check && check.status === "skipped").length,
    },
    failures,
    pending,
  };
}

function check(id, status, detail, code = null, extra = {}) {
  return { id, status, detail: String(detail ?? ""), code, ...extra };
}

// ============================ 环境解析（只读） ============================

export function resolveEnv({ hostArg, playerIdArg, saveLevelDirArg, env = process.env } = {}) {
  const host = resolveHostForRun({ hostArg, env, projectRoot: ROOT });
  const commit = hostCommitOf(host.root);
  const locations = resolveSaveLocations({ saveLevelDirArg, playerIdArg, env });
  const hostInfo = buildHostInfo({ root: host.root, source: host.source, commit });
  const built = existsSync(path.join(host.root, "bin", "gsts.mjs")) && existsSync(path.join(host.root, "dist", "src", "cli", "gsts.js"));
  return { hostRoot: host.root, hostSource: host.source, hostInfo, built, locations };
}

function hostCommitBaselineNote(hostInfo) {
  if (!hostInfo || !hostInfo.commit) return "宿主 commit 未取到（证据记 null）";
  return "宿主 HEAD " + hostInfo.commit + (hostInfo.drift ? "（drift vs 基线 " + HOST_BASELINE_COMMIT + "）" : "（= 基线）");
}

function hostRun(ctx, argv) {
  return runGsts({ hostRoot: ctx.hostRoot, argv, cwd: ctx.hostRoot });
}

// ============================ dry-run（不写盘、不写宿主） ============================

async function runDryRun(options) {
  const env = resolveEnv({ hostArg: options.host, playerIdArg: options.playerId, saveLevelDirArg: options.saveLevelDir });
  const outDir = path.resolve(options.out ?? path.join(DEFAULT_OUT_ROOT, "dryrun-" + (options.stamp ?? stampNow())));
  mkdirSync(outDir, { recursive: true });
  const existingIds = scanMapIds(env.locations.saveLevelDir) ?? [];
  const predictedMapId = Number.isInteger(options.mapId) && options.mapId > 0 ? options.mapId : nextMapIdFromIds(existingIds);
  const predictedGil = mapPathCandidates({ saveLevelDir: env.locations.saveLevelDir, mapId: predictedMapId }).saveNested;
  // 复用既有图时先做**只读**图回读，按真实占用分配 id（不写盘）；建图模式只能预测。
  let existingGraphIds = [];
  let graphIdSource = "predicted";
  const graphReadStep = { phase: "read", argv: buildGraphReadArgv({ gil: predictedGil }), note: "只读：分配图 id 前先看地图已有图" };
  if (Number.isInteger(options.mapId) && options.mapId > 0 && existsSync(predictedGil)) {
    const probe = runGsts({ hostRoot: env.hostRoot, argv: buildGraphReadArgv({ gil: predictedGil }), cwd: env.hostRoot });
    const parsed = parseGraphReadback(probe.stdout);
    if (probe.ok && parsed.ok) {
      existingGraphIds = parsed.graphs.map((graph) => graph.id);
      graphIdSource = "readback";
    }
  }
  let graphIds;
  let graphIdsPredicted = false;
  if (Number.isInteger(options.graphId) && options.graphId > 0) {
    graphIds = [options.graphId, options.graphId + 1];
    graphIdSource = "option";
  } else {
    graphIds = allocateGraphIds({ existingIds: existingGraphIds, count: 2 });
    graphIdsPredicted = graphIdSource !== "readback";
  }
  const name = options.name ?? logicTempMapName(options.stamp ?? stampNow());
  const marker = options.marker + "-" + (options.stamp ?? stampNow());
  const blueprint = logicBlueprint({ mapId: predictedMapId, playerId: env.locations.playerId, graphIds, marker, name });
  const plan = planAssembly(blueprint, { outDir });
  const gil = mapPathCandidates({ saveLevelDir: env.locations.saveLevelDir, mapId: predictedMapId }).saveNested;
  const configPath = path.join(outDir, "gsts.l2-logic.config.mjs");
  const rowsPhase1 = await applyPlan({
    gameDir: ROOT,
    blueprint,
    plan,
    options: { dryRun: true, outDir, gil, host: env.hostRoot, stages: "map,resources,compile", timeoutMs: options.timeoutMs },
  });
  const rowsPhase2 = await applyPlan({
    gameDir: ROOT,
    blueprint,
    plan,
    options: { dryRun: true, outDir, gil, host: env.hostRoot, stages: "map,compile,inject,mount", timeoutMs: options.timeoutMs },
  });
  const commands = {
    schemaVersion: L2_LOGIC_SCHEMA_VERSION,
    kind: "foundation-l2-logic-commands",
    dryRun: true,
    host: env.hostInfo,
    map: { predictedMapId, name, graphIds, graphIdsPredicted, marker, gil, configPath },
    steps: [
      graphReadStep,
      { phase: "map", argv: buildCreateMapArgv({ name, configPath }), note: "maps:create（--config 必须在子命令前）" },
      { phase: "map", argv: buildInitArgv({ mapId: predictedMapId, configPath }) },
      { phase: "map", argv: buildResyncArgv({ mapId: predictedMapId, configPath }) },
      { phase: "compile", argv: ["gsts", "-c", path.join(outDir, "host-project", "gsts.config.ts"), "--noinject"], note: "完整 config（含 inject.mapId）；不用 gsts.compile.config.ts" },
      { phase: "negative.a", argv: buildInjectArgv({ configPath: path.join(outDir, "host-project", "gsts.config.ts") }), note: "占位前直接注入 → 必须红（target NodeGraph not found）" },
      { phase: "inject", argv: buildGraphPlaceholderArgv({ graphId: graphIds[0], name: GRAPH_NAME_MAIN, gil }) },
      { phase: "inject", argv: buildGraphPlaceholderArgv({ graphId: graphIds[1], name: GRAPH_NAME_SIGNAL, gil }) },
      { phase: "inject", argv: buildInjectArgv({ configPath: path.join(outDir, "host-project", "gsts.config.ts") }) },
      { phase: "mount", argv: buildMountArgv({ action: "attach", targetId: LEVEL_ENTITY_ID, graphId: graphIds[0], layer: "entity", gil, write: true }) },
      { phase: "mount", argv: buildMountArgv({ action: "attach", targetId: LEVEL_ENTITY_ID, graphId: graphIds[1], layer: "entity", gil, write: true }) },
      { phase: "negative.c", argv: buildMountArgv({ action: "detach", targetId: LEVEL_ENTITY_ID, graphId: graphIds[0], layer: "entity", gil, write: true }), note: "detach 后回读必须红，再 attach 恢复" },
      { phase: "sync", argv: buildResyncArgv({ mapId: predictedMapId, configPath }) },
      { phase: "cleanup", argv: null, note: "逐项 unlink + rmdir 删 Save_Level/<id>/ 与 Temp/<id>.gil（--keep 保留）" },
    ],
  };
  writeJsonFile(path.join(outDir, "plan.json"), plan);
  writeJsonFile(path.join(outDir, "commands.json"), commands);
  if (options.record) {
    const recordDir = path.resolve(options.record);
    mkdirSync(recordDir, { recursive: true });
    const portable = makePortableEvidence({ schemaVersion: L2_LOGIC_SCHEMA_VERSION, kind: "foundation-l2-logic-dryrun", generatedAt: new Date().toISOString(), env: { host: env.hostInfo, built: env.built, playerId: env.locations.playerId, saveLevelDir: env.locations.saveLevelDir }, planStatus: plan.status, commands }, { hostRoot: env.hostRoot, cwd: ROOT, saveLevelDir: env.locations.saveLevelDir });
    writeJsonFile(path.join(recordDir, "L2-LOGIC-DRYRUN.json"), portable);
  }
  if (options.json) {
    console.log(JSON.stringify({ env: { host: env.hostInfo, built: env.built, playerId: env.locations.playerId, saveLevelDir: env.locations.saveLevelDir }, planStatus: plan.status, commands }, null, 2));
  } else {
    const lines = [];
    lines.push("L2-F3 逻辑闭环 dry-run（不写盘/不跑宿主写命令）");
    lines.push("  " + hostCommitBaselineNote(env.hostInfo) + " · 宿主已构建=" + env.built);
    lines.push("  存档：" + env.locations.saveLevelDir + "（playerId=" + env.locations.playerId + "）");
    lines.push("  预测地图：" + predictedMapId + "「" + name + "」· 图 id=" + graphIds.join(",") + (graphIdsPredicted ? "（预测：建图后按回读分配）" : "（按地图现有图 id 分配）"));
    lines.push("  蓝图：" + blueprint.nodeGraphs.length + " 张服务端图（含信号 " + SIGNAL_NAME + "）· marker=" + marker);
    lines.push("");
    lines.push(summarizePlan(plan));
    const printRows = (label, rows) => {
      lines.push("");
      lines.push(label);
      for (const row of rows.rows ?? []) {
        if (row.status === "skip") continue;
        lines.push("  [" + row.status + "] " + row.id + " · " + (row.command.join(" ") || "(无命令)") + (row.missing.length ? " 缺：" + row.missing.join(",") : ""));
      }
    };
    printRows("apply 阶段 1（map,resources,compile）", rowsPhase1);
    printRows("apply 阶段 2（map,compile,inject,mount）", rowsPhase2);
    lines.push("");
    lines.push("手工步骤（negative a 在阶段 1 之后；b/c 在阶段 2 之后）：");
    for (const step of commands.steps) {
      if (["negative.a", "negative.c", "sync", "cleanup"].includes(step.phase)) lines.push("  " + step.phase + "： " + (step.argv ? "gsts " + step.argv.join(" ") : step.note));
    }
    lines.push("  negative.b： detach entity → attach --def <survey 里任一 def 目标> → mountCoverage 必须红 → detach --def → re-attach entity");
    lines.push("  f22：" + F22_USER_STEPS[0]);
    lines.push("");
    lines.push("产物：" + path.relative(process.cwd(), outDir) + "（plan.json / commands.json；dry-run 不写宿主）");
    console.log(lines.join("\n"));
  }
  return 0;
}

// ============================ 真写链（Lead 放行后才跑） ============================

async function runReal(options) {
  const env = resolveEnv({ hostArg: options.host, playerIdArg: options.playerId, saveLevelDirArg: options.saveLevelDir });
  const stamp = options.stamp ?? stampNow();
  const outDir = path.resolve(options.out ?? path.join(DEFAULT_OUT_ROOT, stamp));
  mkdirSync(outDir, { recursive: true });
  const checks = [];
  const negatives = [];
  const evidence = {
    schemaVersion: L2_LOGIC_SCHEMA_VERSION,
    kind: L2_LOGIC_EVIDENCE_KIND,
    generatedAt: new Date().toISOString(),
    ok: false,
    command: "node scripts/foundation/l2-logic.mjs" + (options.keep ? " --keep" : ""),
    outDir: path.relative(process.cwd(), outDir).split(path.sep).join("/"),
    host: env.hostInfo,
    env: { built: env.built, playerId: env.locations.playerId, saveLevelDir: env.locations.saveLevelDir, region: env.locations.region },
    map: null,
    compile: null,
    inject: null,
    logic: null,
    negatives,
    f22: null,
    cleanup: { status: options.keep ? "kept" : "unknown", removed: [] },
    userEvidence: USER_EVIDENCE_SLOT,
    steps: [],
  };
  let mapId = Number.isInteger(options.mapId) && options.mapId > 0 ? options.mapId : null;
  let mapName = null;
  let created = false;
  let ctx = null;
  try {
    if (!env.built) {
      checks.push(check("host.built", "fail", "宿主未构建（bin/gsts.mjs 与 dist/src/cli/gsts.js 必须同时存在）：" + env.hostRoot));
      return finishReal();
    }
    const configPath = writeProjectConfig({ outDir, playerId: env.locations.playerId, region: env.locations.region });
    ctx = { hostRoot: env.hostRoot, outDir, configPath, timeoutMs: options.timeoutMs, hostInfo: env.hostInfo };
    // ---- 1) 临时图（create 或复用） ----
    if (mapId === null) {
      mapName = options.name ?? logicTempMapName(stamp);
      const createRun = hostRun(ctx, buildCreateMapArgv({ name: mapName, configPath }));
      evidence.steps.push({ id: "map.create", run: summarizeRun(createRun) });
      const parsed = createRun.ok ? parseCreateOutput(createRun.stdout) : { ok: false, error: (createRun.stderr || createRun.stdout || "").slice(0, 400) };
      if (!parsed.ok) {
        checks.push(check("map.create", "fail", "maps:create 失败：" + (parsed.error ?? "未知"), "E_MAP_CREATE_FAILED", { host: summarizeRun(createRun) }));
        return finishReal();
      }
      mapId = parsed.mapId;
      mapName = parsed.name || mapName;
      created = true;
      const initRun = hostRun(ctx, buildInitArgv({ mapId, configPath }));
      evidence.steps.push({ id: "map.init", run: summarizeRun(initRun) });
      const init = initRun.ok ? parseInitOutput(initRun.stdout) : { ok: false, error: (initRun.stderr || initRun.stdout || "").slice(0, 400) };
      if (!init.ok || init.writePerformed !== true) {
        checks.push(check("map.init", "fail", "maps:init --write 失败或 writePerformed!=true：" + (init.error ?? JSON.stringify(init)), "E_MAP_CREATE_FAILED", { host: summarizeRun(initRun) }));
        return finishReal();
      }
      checks.push(check("map.init", "pass", "临时图 " + mapId + "「" + mapName + "」init writePerformed=true"));
    } else {
      mapName = options.confirmName ?? null;
      if (!mapName) {
        checks.push(check("map.reuse", "fail", "--map-id 复用必须同时给 --confirm-name <实际图名>（防止写错图）", "ARGS_INVALID"));
        return finishReal();
      }
      const listRun = hostRun(ctx, ["--config", configPath, "maps", "--format", "json"]);
      evidence.steps.push({ id: "map.reuse.read", run: summarizeRun(listRun) });
      const listParsed = parseMapsList(listRun.stdout);
      const maps = listParsed.ok ? listParsed.maps : [];
      const entry = maps.find((item) => Number(item.mapId) === mapId);
      if (!entry || String(entry.name ?? "") !== mapName) {
        checks.push(check("map.reuse", "fail", "--map-id " + mapId + " 与 --confirm-name「" + mapName + "」不匹配（实际：" + (entry ? entry.name : "不存在") + "）", "ARGS_INVALID"));
        return finishReal();
      }
      checks.push(check("map.reuse", "pass", "复用地图 " + mapId + "「" + mapName + "」（写入既有图，风险已在证据标注）"));
    }
    const candidates = mapPathCandidates({ saveLevelDir: env.locations.saveLevelDir, mapId });
    const gil = existsSync(candidates.saveNested) ? candidates.saveNested : candidates.saveFlat;
    if (!existsSync(gil)) {
      checks.push(check("map.gil", "fail", "目标 .gil 不存在：" + gil, "E_MAP_READBACK_MISSING"));
      return finishReal();
    }
    const shaInitial = sha256FileOf(gil);
    evidence.map = { mapId, name: mapName, reused: !created, saveGil: gil, tempGil: candidates.editorTemp, saveShaBefore: shaInitial, saveShaAfter: null, tempShaAfterResync: null, resyncOk: null, kept: Boolean(options.keep) };
    // ---- 2) 图 id 分配 + 蓝图 ----
    // 回读失败时**不许猜 id**：猜错会命中地图里已有的图（占位报 already exists / 注入写错图）。
    const graphReadBefore = hostRun(ctx, buildGraphReadArgv({ gil }));
    const readBefore = parseGraphReadback(graphReadBefore.stdout);
    if (!readBefore.ok) {
      checks.push(check("logic.graphs.before", "fail", "分配图 id 前回读现有图失败，拒绝猜测：" + String(readBefore.reason), CHECK_CODES.GRAPH_MISSING, { host: summarizeRun(graphReadBefore) }));
      return finishReal();
    }
    const existingGraphIds = readBefore.graphs.map((graph) => graph.id);
    const graphIds = Number.isInteger(options.graphId) && options.graphId > 0
      ? [options.graphId, options.graphId + 1]
      : allocateGraphIds({ existingIds: existingGraphIds, count: 2 });
    const collisions = graphIds.filter((id) => existingGraphIds.includes(id));
    if (collisions.length > 0) {
      checks.push(check("logic.graphs.ids", "fail", "显式 --graph-id 与地图已有图冲突：" + collisions.join(", ") + "（已有：" + existingGraphIds.join(",") + "）", CHECK_CODES.GRAPH_MISSING));
      return finishReal();
    }
    const marker = (options.marker || DEFAULT_MARKER_PREFIX) + "-" + stamp;
    const blueprint = logicBlueprint({ mapId, playerId: env.locations.playerId, graphIds, marker, name: mapName });
    const expected = expectedGraphsOf(blueprint);
    writeJsonFile(path.join(outDir, "blueprint.json"), blueprint);
    evidence.logic = { graphId: graphIds[0], graphIds, graphs: [], nodes: 0, marker, mountedOnEntity: false, entityLine: null };
    // ---- 3) 生成宿主工程 ----
    const generated = await generatePackage(blueprint, outDir);
    evidence.steps.push({ id: "generate", ok: Boolean(generated && generated.ok), files: generated?.files?.length ?? 0, warnings: (generated?.warnings ?? []).slice(0, 8) });
    const projectDir = path.join(outDir, "host-project");
    const gameTs = path.join(projectDir, "src", "game.ts");
    const gstsConfig = path.join(projectDir, "gsts.config.ts");
    if (!existsSync(gameTs) || !existsSync(gstsConfig)) {
      checks.push(check("generate.project", "fail", "宿主工程不完整（缺 src/game.ts 或 gsts.config.ts）：" + projectDir, "E_L2_COMPILE_NO_ARTIFACT"));
      return finishReal();
    }
    // ---- 4) plan + apply 阶段 1（map,resources,compile） ----
    const plan = planAssembly(blueprint, { outDir });
    writeJsonFile(path.join(outDir, "plan.json"), plan);
    evidence.plan = { planHash: plan.planHash, status: plan.status, stages: plan.stages.map((stage) => ({ stage: stage.stage, status: stage.status })) };
    if (plan.status === "blocked") {
      checks.push(check("plan", "fail", "装配计划被阻断：" + plan.blockers.map((item) => item.code + " " + item.message).join("；"), "E_PLAN_BLOCKED"));
      return finishReal();
    }
    const phase1 = await applyPlan({ gameDir: ROOT, blueprint, plan, options: { outDir, gil, host: env.hostRoot, stages: "map,resources,compile", timeoutMs: options.timeoutMs } });
    evidence.steps.push({ id: "apply.phase1", ok: phase1.ok, status: phase1.status, evidenceDir: phase1.evidenceDir ? path.relative(outDir, phase1.evidenceDir) : null, steps: (phase1.steps ?? []).map((step) => ({ id: step.id, status: step.status, readback: step.readbackStatus })) });
    if (!phase1.ok) {
      checks.push(check("apply.phase1", "fail", "apply 阶段 1（map,resources,compile）失败：status=" + phase1.status + (phase1.reason ? " reason=" + phase1.reason : ""), "E_L2_COMPILE_NO_ARTIFACT", { steps: phase1.steps }));
      return finishReal();
    }
    // ---- 5) 编译产物命名断言 ----
    const distDir = path.join(projectDir, "dist", "src");
    const artifactNames = existsSync(distDir) ? readdirSync(distDir) : [];
    const compileEval = evaluateCompileArtifacts({ files: artifactNames, graphCount: expected.length });
    const irJson = path.join(distDir, "game.json");
    let irList = null;
    if (existsSync(irJson)) {
      try {
        irList = JSON.parse(readFileSync(irJson, "utf8"));
      } catch {
        irList = null;
      }
    }
    evidence.compile = {
      config: gstsConfig,
      noinject: true,
      requested: true,
      ok: compileEval.ok && Array.isArray(irList) && irList.length > 0,
      artifacts: { count: compileEval.parsed.gia.length, names: compileEval.parsed.gia, expected: compileEval.expectedNames },
      ir: { gameJson: existsSync(irJson), count: Array.isArray(irList) ? irList.length : 0 },
      problems: compileEval.problems,
    };
    if (!evidence.compile.ok) {
      checks.push(check("compile", "fail", "编译产物不合约：" + compileEval.problems.join("；"), CHECK_CODES.COMPILE_NO_ARTIFACT));
      return finishReal();
    }
    checks.push(check("compile", "pass", "完整 config + --noinject：产物 " + compileEval.parsed.gia.join(", ") + "（" + expected.length + " 图）+ game.json"));

    // ---- 6) 负例 a：不建占位直接注入 ----
    const shaBeforeNegative = sha256FileOf(gil);
    const injectRun = hostRun(ctx, buildInjectArgv({ configPath: gstsConfig }));
    const injectEval = evaluateInject({ run: injectRun, graphCount: expected.length });
    const readAfterNegative = parseGraphReadback(hostRun(ctx, buildGraphReadArgv({ gil })).stdout);
    const shaAfterNegative = sha256FileOf(gil);
    const negativeA = evaluateNegativePlaceholder({ inject: injectEval, graphIds, readback: readAfterNegative, shaBefore: shaBeforeNegative, shaAfter: shaAfterNegative });
    negatives.push({
      id: "negative.a.no-placeholder",
      expected: "red",
      status: negativeA.ok ? "pass" : "fail",
      detail: negativeA.ok ? "宿主报 target NodeGraph not found 且回读仍缺图" : negativeA.problems.join("；"),
      hostErrors: negativeA.hostErrors,
      targetNotFound: negativeA.targetNotFound,
      inject: { summary: injectEval.summary, exitCode: injectRun.exitCode, problems: injectEval.problems, stdoutTail: injectEval.stdoutTail, stderrTail: injectEval.stderrTail },
    });
    checks.push(check("negative.a.no-placeholder", negativeA.ok ? "pass" : "fail", negativeA.ok ? "不建占位直接注入 → 红（" + negativeA.targetNotFound.map(String).join(",") + "）" : negativeA.problems.join("；"), negativeA.code));

    // ---- 7) apply 阶段 2（map,compile,inject,mount） ----
    const phase2 = await applyPlan({ gameDir: ROOT, blueprint, plan, options: { outDir, gil, host: env.hostRoot, stages: "map,compile,inject,mount", timeoutMs: options.timeoutMs } });
    evidence.steps.push({ id: "apply.phase2", ok: phase2.ok, status: phase2.status, evidenceDir: phase2.evidenceDir ? path.relative(outDir, phase2.evidenceDir) : null, steps: (phase2.steps ?? []).map((step) => ({ id: step.id, status: step.status, readback: step.readbackStatus })) });
    const injectedAtMs = Date.now();
    if (!phase2.ok) {
      checks.push(check("apply.phase2", "fail", "apply 阶段 2（map,compile,inject,mount）失败：status=" + phase2.status, CHECK_CODES.GRAPH_MISSING, { steps: phase2.steps }));
    }
    // ---- 8) 图/挂载回读（不认退出码） ----
    const graphRead = hostRun(ctx, buildGraphReadArgv({ gil }));
    const graphReadback = parseGraphReadback(graphRead.stdout);
    const presence = evaluateGraphPresence({ readback: graphReadback, expected });
    if (presence.ok) {
      evidence.logic.graphs = presence.found.map((graph) => ({ id: graph.id, name: graph.name, nodeCount: graph.nodeCount }));
      evidence.logic.nodes = presence.found.reduce((sum, graph) => sum + graph.nodeCount, 0);
    }
    if (Array.isArray(presence.nameMismatches) && presence.nameMismatches.length > 0) evidence.logic.nameMismatches = presence.nameMismatches;
    checks.push(check("logic.graphs", presence.ok ? "pass" : "fail", presence.ok ? "图回读： " + presence.found.map((graph) => graph.id + "(" + graph.nodeCount + " 节点)").join(", ") + (presence.nameMismatches.length ? "（注入器改名：" + presence.nameMismatches.map((item) => item.id + "→" + item.actual).join(",") + "）" : "") : presence.problems.join("；"), presence.code, { readback: { graphCount: graphReadback.graphs.length } }));

    const mountsRun = hostRun(ctx, buildMountsListArgv({ gil }));
    const mountEval = evaluateMountPresence({ text: mountsRun.stdout, graphIds, entityId: LEVEL_ENTITY_ID });
    evidence.logic.mountedOnEntity = mountEval.ok;
    evidence.logic.entityLine = mountEval.entityLine;
    checks.push(check("logic.mountedOnEntity", mountEval.ok ? "pass" : "fail", mountEval.ok ? "entity 行 target=" + LEVEL_ENTITY_ID + " graphs=" + mountEval.entityLine.graphs.join(",") : mountEval.problems.join("；"), mountEval.code));

    // ---- 9) 负例 b：只 def 层挂载 ----
    const defTarget = mountEval.defTargets.find((id) => id !== LEVEL_ENTITY_ID) ?? mountEval.defTargets[0] ?? null;
    if (!presence.ok || !mountEval.ok) {
      negatives.push({ id: "negative.b.def-only", expected: "red", status: "skipped", detail: "前置绿断言未通过，未跑 def-only 负例（不伪造）" });
    } else if (!defTarget) {
      negatives.push({ id: "negative.b.def-only", expected: "red", status: "fail", detail: "挂载 survey 里没有任何 def 目标可选（无法真实演示 def-only 红）" });
      checks.push(check("negative.b.def-only", "fail", "没有 def 目标可选：def-only 负例无法真实执行", CHECK_CODES.NEGATIVE_NOT_RED));
    } else {
      const detachEntity = hostRun(ctx, buildMountArgv({ action: "detach", targetId: LEVEL_ENTITY_ID, graphId: graphIds[1], layer: "entity", gil, write: true }));
      const attachDef = hostRun(ctx, buildMountArgv({ action: "attach", targetId: defTarget, graphId: graphIds[1], layer: "def", gil, write: true }));
      const defReadback = evaluateNegativeMountRed({ text: hostRun(ctx, buildMountsListArgv({ gil })).stdout, graphIds: [graphIds[1]], entityId: LEVEL_ENTITY_ID, label: "def-only" });
      const detachDef = hostRun(ctx, buildMountArgv({ action: "detach", targetId: defTarget, graphId: graphIds[1], layer: "def", gil, write: true }));
      const reattach = hostRun(ctx, buildMountArgv({ action: "attach", targetId: LEVEL_ENTITY_ID, graphId: graphIds[1], layer: "entity", gil, write: true }));
      const restored = evaluateMountPresence({ text: hostRun(ctx, buildMountsListArgv({ gil })).stdout, graphIds: [graphIds[1]], entityId: LEVEL_ENTITY_ID });
      const oldEmbedded = detachEntity.ok && attachDef.ok && detachDef.ok && reattach.ok && restored.ok;
      const status = defReadback.ok && oldEmbedded ? "pass" : "fail";
      negatives.push({
        id: "negative.b.def-only",
        expected: "red",
        status,
        detail: status === "pass" ? "只 def 层挂载（def target=" + defTarget + "）→ 覆盖断言红：" + defReadback.detail + "；已恢复 entity 挂载" : defReadback.problems.join("；") + (oldEmbedded ? "" : "；恢复失败"),
        defTarget,
        host: {
          detachEntity: summarizeRun(detachEntity),
          attachDef: summarizeRun(attachDef),
          detachDef: summarizeRun(detachDef),
          reattach: summarizeRun(reattach),
        },
        coverage: defReadback.detail,
        restored: restored.ok,
      });
      checks.push(check("negative.b.def-only", status === "pass" ? "pass" : "fail", negatives[negatives.length - 1].detail, status === "pass" ? null : CHECK_CODES.NEGATIVE_NOT_RED));
    }

    // ---- 10) 负例 c：删 entity 挂载 ----
    if (!presence.ok || !mountEval.ok) {
      negatives.push({ id: "negative.c.detach", expected: "red", status: "skipped", detail: "前置绿断言未通过，未跑 detach 负例（不伪造）" });
    } else {
      const detach = hostRun(ctx, buildMountArgv({ action: "detach", targetId: LEVEL_ENTITY_ID, graphId: graphIds[0], layer: "entity", gil, write: true }));
      const detached = evaluateNegativeMountRed({ text: hostRun(ctx, buildMountsListArgv({ gil })).stdout, graphIds: [graphIds[0]], entityId: LEVEL_ENTITY_ID, label: "detach" });
      const reattach = hostRun(ctx, buildMountArgv({ action: "attach", targetId: LEVEL_ENTITY_ID, graphId: graphIds[0], layer: "entity", gil, write: true }));
      const restored = evaluateMountPresence({ text: hostRun(ctx, buildMountsListArgv({ gil })).stdout, graphIds, entityId: LEVEL_ENTITY_ID });
      const status = detach.ok && detached.ok && reattach.ok && restored.ok ? "pass" : "fail";
      negatives.push({
        id: "negative.c.detach",
        expected: "red",
        status,
        detail: status === "pass" ? "detach 后回读红：" + detached.detail + "；已 re-attach 恢复绿" : detached.problems.join("；") + (restored.ok ? "" : "；恢复失败"),
        host: { detach: summarizeRun(detach), reattach: summarizeRun(reattach) },
        coverage: detached.detail,
        restored: restored.ok,
      });
      checks.push(check("negative.c.detach", status === "pass" ? "pass" : "fail", negatives[negatives.length - 1].detail, status === "pass" ? null : CHECK_CODES.NEGATIVE_NOT_RED));
    }

    // 负例都会临时摘挂载：最终必须再回读一次，证明地图回到「两图都在 entity 层」的状态。
    if (created || mountEval.ok) {
      const finalMounts = evaluateMountPresence({ text: hostRun(ctx, buildMountsListArgv({ gil })).stdout, graphIds, entityId: LEVEL_ENTITY_ID });
      checks.push(check("logic.mountedOnEntity.final", finalMounts.ok ? "pass" : "fail", finalMounts.ok ? "负例后最终回读：entity 行 graphs=" + finalMounts.entityLine.graphs.join(",") : "负例后最终回读失败：" + finalMounts.problems.join("；"), finalMounts.code));
    }

    // ---- 11) resync 收口 + sha ----
    const resyncRun = hostRun(ctx, buildResyncArgv({ mapId, configPath }));
    evidence.steps.push({ id: "map.resync", run: summarizeRun(resyncRun) });
    const resync = resyncRun.ok ? parseResyncOutput(resyncRun.stdout) : { ok: false, error: (resyncRun.stderr || resyncRun.stdout || "").slice(0, 400) };
    const shas = readMapShas(candidates);
    const resyncOk = Boolean(shas.save.sha256) && shas.save.sha256 === shas.editorTemp.sha256;
    evidence.map.saveShaAfter = shas.save.sha256;
    evidence.map.tempShaAfterResync = shas.editorTemp.sha256;
    evidence.map.resyncOk = resyncOk;
    checks.push(check("map.resync", resync.ok && resyncOk ? "pass" : "fail", resync.ok ? (resyncOk ? "resync 后 Save==Temp " + String(shas.save.sha256).slice(0, 12) + "…" : "Save/Temp sha 不同源（save=" + String(shas.save.sha256).slice(0, 12) + " temp=" + String(shas.editorTemp.sha256).slice(0, 12) + "）") : "maps:resync 失败：" + (resync.error ?? ""), CHECK_CODES.TEMP_SAVE_MISMATCH));

    // ---- 12) f22（真机日志只读扫描；无日志 = pending-user，不许伪造） ----
    const logInfo = deviceLogDir({ playerId: env.locations.playerId });
    const scans = [];
    const allLogs = logInfo.found ? listDeviceLogs({ dir: logInfo.dir, limit: 50 }) : [];
    if (logInfo.found) {
      const picks = allLogs.filter((item) => item.mtimeMs >= injectedAtMs - 6 * 60 * 60 * 1000);
      for (const item of picks.slice(0, 20)) {
        try {
          const channels = parseDeviceLogChannels(readFileSync(item.path));
          const levelNames = Array.from(new Set([...channels.f22, ...channels.f23].map((record) => record.levelName).filter((name) => typeof name === "string" && name)));
          scans.push({ name: item.name, mtimeMs: item.mtimeMs, ok: channels.ok, reason: channels.reason, f22: channels.f22, f23Count: channels.f23.length, levelNames });
        } catch (error) {
          scans.push({ name: item.name, mtimeMs: item.mtimeMs, ok: false, reason: String(error && error.message ? error.message : error), f22: [], f23Count: 0 });
        }
      }
    }
    const f22Eval = evaluateF22({ scans, marker, injectedAtMs, mapName, logDirFound: logInfo.found, logsAvailable: allLogs.length > 0 });
    const fixture = (() => {
      try {
        const parsed = parseDeviceLogChannels(readFileSync(path.join(ROOT, F22_FIXTURE)));
        return { file: F22_FIXTURE.split(path.sep).join("/"), ok: parsed.ok, markers: (parsed.f22 ?? []).map((record) => record.text), channels: { f22: parsed.f22.length, f23: parsed.f23.length } };
      } catch (error) {
        return { file: F22_FIXTURE, ok: false, error: String(error && error.message ? error.message : error) };
      }
    })();
    evidence.f22 = {
      status: f22Eval.status,
      ok: f22Eval.ok,
      marker,
      criteria: "真机 Beyond_Debug_Log/*.gia 的 field22（f22 marker）含本次唯一 marker「" + marker + "」",
      hits: f22Eval.hits,
      f22Total: f22Eval.f22Total,
      freshLogs: f22Eval.freshLogs,
      scanned: scans.map((scan) => ({ name: scan.name, mtimeMs: scan.mtimeMs, ok: scan.ok, f22: (scan.f22 ?? []).length, levelNames: scan.levelNames ?? [] })),
      logDir: logInfo.found ? logInfo.dir : null,
      userSteps: F22_USER_STEPS,
      parserFixture: fixture,
      reason: f22Eval.reason ?? null,
      problems: f22Eval.problems,
    };
    checks.push(
      check(
        "f22",
        f22Eval.status === "verified" ? "pass" : f22Eval.status === "pending-user" ? "pending" : "fail",
        f22Eval.status === "verified"
          ? "f22 verified：marker " + marker + " 命中 " + f22Eval.hits.length + " 条（" + f22Eval.freshLogs.join(", ") + "）"
          : f22Eval.status === "pending-user"
            ? "f22 pending-user：" + (f22Eval.reason ?? "等用户试玩") + "；判据 marker=" + marker + "；夹具解析 f22=" + (fixture.markers ?? []).length + " 条"
            : f22Eval.problems.join("；"),
        f22Eval.code,
      ),
    );

    // ---- 13) 清理 ----
    if (!created) {
      evidence.cleanup = { status: "kept", removed: [], reason: "复用既有图，不删除（--map-id 只写不删）" };
      checks.push(check("cleanup", "skipped", "复用既有图：不删除（--map-id 只写不删）"));
    } else if (!options.keep) {
      const cleanup = removeLogicTempMap({ saveLevelDir: env.locations.saveLevelDir, mapId, name: mapName });
      evidence.cleanup = { status: cleanup.status === "removed" ? "removed" : "failed", removed: cleanup.removed.map((file) => path.relative(env.locations.saveLevelDir, file).split(path.sep).join("/")), absoluteRemoved: cleanup.removed };
      const gone = !existsSync(candidates.mapDir) && !existsSync(candidates.editorTemp);
      checks.push(check("cleanup", gone ? "pass" : "fail", gone ? "临时图已删除（Save_Level/ 与 Temp/ 均不存在）" : "临时图仍有残留", CHECK_CODES.CLEANUP_FAILED));
    } else {
      evidence.cleanup = { status: "kept", removed: [] };
      checks.push(check("cleanup", "skipped", "--keep：保留临时图给 U-L2-01 用户核验"));
    }
    return finishReal();
  } catch (error) {
    checks.push(check("run", "fail", "脚本异常：" + String(error && error.stack ? error.stack.split("\n").slice(0, 4).join(" | ") : error), "E_L2_RUN_FAILED"));
    return finishReal();
  }

  function finishReal() {
    // 失败时也不把临时图留在用户存档里（--keep 例外；复用图不删）
    if (!options.keep && created && ctx && evidence.cleanup.status !== "removed" && mapId && mapName && isLogicTempMapName(mapName)) {
      try {
        const cleanup = removeLogicTempMap({ saveLevelDir: env.locations.saveLevelDir, mapId, name: mapName });
        evidence.cleanup = { status: cleanup.status === "removed" ? "removed" : "failed", removed: cleanup.removed.map((file) => path.relative(env.locations.saveLevelDir, file).split(path.sep).join("/")), absoluteRemoved: cleanup.removed, onFailure: true };
        const gone = !existsSync(mapPathCandidates({ saveLevelDir: env.locations.saveLevelDir, mapId }).mapDir);
        if (!checks.some((item) => item.id === "cleanup")) checks.push(check("cleanup", gone ? "pass" : "fail", gone ? "失败路径已清理临时图" : "失败路径清理仍有残留", CHECK_CODES.CLEANUP_FAILED));
      } catch (error) {
        checks.push(check("cleanup", "fail", "失败路径清理异常：" + String(error && error.message ? error.message : error), CHECK_CODES.CLEANUP_FAILED));
      }
    }
    const verdict = buildVerdict(checks);
    evidence.ok = verdict.ok;
    evidence.checks = checks;
    evidence.verdict = { ok: verdict.ok, counts: verdict.counts };
    const portable = makePortableEvidence(evidence, { hostRoot: env.hostRoot, cwd: ROOT, saveLevelDir: env.locations.saveLevelDir });
    portable.contractDoc = "docs/foundation/L2-CONTRACT.md";
    portable.f22UserSteps = F22_USER_STEPS;
    const evidenceFile = writeJsonFile(path.join(outDir, "L2-LOGIC-EVIDENCE.json"), portable);
    if (options.record) {
      const recordDir = path.resolve(options.record);
      mkdirSync(recordDir, { recursive: true });
      writeJsonFile(path.join(recordDir, "L2-LOGIC-EVIDENCE.json"), portable);
      writeJsonFile(path.join(recordDir, "L2-LOGIC-RUN.json"), {
        schemaVersion: L2_LOGIC_SCHEMA_VERSION,
        kind: "foundation-l2-logic-run",
        generatedAt: new Date().toISOString(),
        command: evidence.command,
        outDir: evidence.outDir,
        ok: verdict.ok,
        checks: checks.map((item) => ({ id: item.id, status: item.status, code: item.code })),
        map: evidence.map ? { mapId: evidence.map.mapId, name: evidence.map.name, reused: evidence.map.reused, kept: evidence.map.kept } : null,
        logic: evidence.logic,
        f22: evidence.f22 ? { status: evidence.f22.status, marker: evidence.f22.marker, hits: evidence.f22.hits.length, fixture: evidence.f22.parserFixture } : null,
        negatives: negatives.map((item) => ({ id: item.id, status: item.status, detail: item.detail })),
        cleanup: evidence.cleanup,
      });
    }
    if (options.json) console.log(JSON.stringify(portable, null, 2));
    else {
      const lines = [];
      lines.push("L2-F3 逻辑闭环：" + (verdict.ok ? "通过" : "失败") + (evidence.f22 && evidence.f22.status === "pending-user" ? "（f22 pending-user）" : ""));
      lines.push("  输出：" + portable.outDir + "（证据 " + path.relative(outDir, evidenceFile).split(path.sep).join("/") + "）");
      lines.push("  " + hostCommitBaselineNote(env.hostInfo) + " · 宿主已构建=" + env.built);
      if (evidence.map) lines.push("  地图：" + evidence.map.mapId + "「" + evidence.map.name + "」" + (evidence.map.reused ? "（复用）" : "（新建）") + " · " + (evidence.cleanup.status === "kept" ? "保留" : evidence.cleanup.status) + " · Save==Temp " + (evidence.map.resyncOk ? "✓" : "✗"));
      for (const item of checks) lines.push("  " + (item.status === "pass" ? "PASS" : item.status === "fail" ? "FAIL" : item.status === "pending" ? "PEND" : "SKIP") + " " + item.id + " · " + item.detail);
      if (evidence.f22) lines.push("  f22：" + evidence.f22.status + " · marker=" + evidence.f22.marker + " · 判据见证据 f22.criteria");
      lines.push("  用户证据槽：" + USER_EVIDENCE_SLOT);
      console.log(lines.join("\n"));
    }
    return verdict.ok ? 0 : 1;
  }
}

// ============================ CLI ============================

const USAGE = [
  "L2-F3 逻辑闭环（服务端图占位/编译/注入/回读/挂载/f22；默认写宿主，--dry-run 只读）",
  "",
  "用法：",
  "  node scripts/foundation/l2-logic.mjs --dry-run [--json]",
  "  node scripts/foundation/l2-logic.mjs [--keep] [--record experience/foundation/l2]",
  "  node scripts/foundation/l2-logic.mjs --map-id <id> --confirm-name <图名>   # 复用既有图（会写它）",
  "  node scripts/foundation/l2-logic.mjs --checklist",
  "  node scripts/foundation/l2-logic.mjs --scan-f22 --marker <完整 marker>   # 试玩后只读复查 f22",
  "  node scripts/foundation/l2-logic.mjs --delete-map-id <id> --confirm-name <图名>   # 只用完删图",
  "",
  "选项：",
  "  --player-id <n>     真实存档目录名（默认 110170759；写 1 会报 Beyond_Local_Save_Level not found）",
  "  --save-level-dir <dir>  显式存档目录（默认按 LOCALAPPDATA 探测）",
  "  --host <dir>        宿主根（默认走 host-tools 解析链）",
  "  --graph-id <n>      两张服务端图的起始 id（默认按地图回读分配 max+1）",
  "  --marker <s>        f22 marker 前缀（默认 qax-l2-logic；实际再拼时间戳保证唯一）",
  "  --stamp <s>         时间戳（默认本地 YYYYMMDD-HHMMSS；决定临时图名/输出目录）",
  "  --out <dir>         详细产物目录（默认 qianxing/out/foundation-l2-logic/<ts>）",
  "  --record <dir>      脱敏证据入库目录（默认不入库）",
  "  --keep              保留临时图给 U-L2-01 用户核验（默认删除）",
  "  --json              机器可读输出",
  "  --checklist         打印「需要真写才能验的项」并退出（不读宿主）",
  "退出码：0 通过（f22 pending-user 不算失败）/ 1 断言不过 / 2 环境或参数错误",
].join("\n");

export function parseL2LogicArgs(argv = []) {
  const out = {
    playerId: DEFAULT_PLAYER_ID,
    saveLevelDir: null,
    host: null,
    mapId: null,
    deleteMapId: null,
    confirmName: null,
    graphId: null,
    marker: DEFAULT_MARKER_PREFIX,
    stamp: null,
    name: null,
    out: null,
    record: null,
    keep: false,
    json: false,
    dryRun: false,
    checklist: false,
    scanF22: false,
    help: false,
    timeoutMs: COMMAND_TIMEOUT_MS,
  };
  const read = (index, flag) => {
    const value = argv[index + 1];
    if (value === undefined || String(value).startsWith("--")) throw Object.assign(new Error(flag + " 缺少值"), { code: "ARGS_INVALID" });
    return value;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--player-id") out.playerId = Number(read(index++, arg));
    else if (arg === "--save-level-dir") out.saveLevelDir = read(index++, arg);
    else if (arg === "--host") out.host = read(index++, arg);
    else if (arg === "--map-id") out.mapId = Number(read(index++, arg));
    else if (arg === "--delete-map-id") out.deleteMapId = Number(read(index++, arg));
    else if (arg === "--confirm-name") out.confirmName = read(index++, arg);
    else if (arg === "--graph-id") out.graphId = Number(read(index++, arg));
    else if (arg === "--marker") out.marker = String(read(index++, arg));
    else if (arg === "--stamp") out.stamp = String(read(index++, arg));
    else if (arg === "--name") out.name = String(read(index++, arg));
    else if (arg === "--out") out.out = read(index++, arg);
    else if (arg === "--record") out.record = read(index++, arg);
    else if (arg === "--timeout-ms") out.timeoutMs = Number(read(index++, arg));
    else if (arg === "--keep") out.keep = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--dry-run") out.dryRun = true;
    else if (arg === "--checklist") out.checklist = true;
    else if (arg === "--scan-f22") out.scanF22 = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  if (out.mapId !== null && (!Number.isSafeInteger(out.mapId) || out.mapId <= 0)) throw Object.assign(new Error("--map-id 必须是正整数"), { code: "ARGS_INVALID" });
  if (out.deleteMapId !== null && (!Number.isSafeInteger(out.deleteMapId) || out.deleteMapId <= 0)) throw Object.assign(new Error("--delete-map-id 必须是正整数"), { code: "ARGS_INVALID" });
  if (out.graphId !== null && (!Number.isSafeInteger(out.graphId) || out.graphId <= 0)) throw Object.assign(new Error("--graph-id 必须是正整数"), { code: "ARGS_INVALID" });
  if (!Number.isSafeInteger(out.playerId) || out.playerId <= 0) throw Object.assign(new Error("--player-id 必须是正整数"), { code: "ARGS_INVALID" });
  if (!Number.isFinite(out.timeoutMs) || out.timeoutMs <= 0) throw Object.assign(new Error("--timeout-ms 必须是正数"), { code: "ARGS_INVALID" });
  return out;
}

/** 只删临时图（U-L2-01 用完/失败兜底）：必须 --confirm-name 与地图列表同名。 */
export function deleteLogicMapOnly({ playerId, hostArg, deleteMapId, confirmName, env = process.env } = {}) {
  const resolved = resolveEnv({ hostArg, playerIdArg: playerId, env });
  if (!isLogicTempMapName(confirmName)) return { exitCode: 2, error: "拒绝删除：--confirm-name 必须是 " + TEMP_MAP_PREFIX + "<YYYYMMDD-HHMMSS> 形式的本次临时图名（收到：" + confirmName + "）" };
  const listRun = runGsts({ hostRoot: resolved.hostRoot, argv: ["maps", "--format", "json"], cwd: resolved.hostRoot });
  const list = parseMapsList(listRun.stdout);
  const entry = list.ok ? list.maps.find((map) => map.mapId === Number(deleteMapId)) : null;
  if (list.ok && entry && String(entry.name) !== String(confirmName)) {
    return { exitCode: 2, error: "拒绝删除：mapId " + deleteMapId + " 实际名字「" + entry.name + "」与 --confirm-name「" + confirmName + "」不一致" };
  }
  const cleanup = removeLogicTempMap({ saveLevelDir: resolved.locations.saveLevelDir, mapId: deleteMapId, name: confirmName });
  const candidates = mapPathCandidates({ saveLevelDir: resolved.locations.saveLevelDir, mapId: deleteMapId });
  const gone = !existsSync(candidates.mapDir) && !existsSync(candidates.editorTemp);
  return { exitCode: gone ? 0 : 1, cleanup: { ...cleanup, gone, listedBefore: Boolean(entry) } };
}

export function checklistText() {
  const lines = ["L2-F3 需要真写才能验的项（等 Lead 放行后逐项跑；离线阶段只做纯函数/计划/dry-run）", ""];
  for (const item of REAL_WRITE_ITEMS) {
    lines.push("- [" + item.id + "] " + item.item);
    lines.push("    为什么：" + item.why);
    lines.push("    判据：" + item.verify);
  }
  return lines.join("\n");
}

/**
 * 试玩后的 f22 只读复查（不写宿主、不建图）：`--scan-f22 --marker <完整 marker>`。
 * 用途：脚本跑完（结构证据）→ 用户按 U-L2-01 试玩 → 再跑一次本命令升级 f22=verified。
 */
export function scanF22ReadOnly({ playerId, marker, limit = 50 } = {}) {
  const logInfo = deviceLogDir({ playerId });
  const result = {
    schemaVersion: L2_LOGIC_SCHEMA_VERSION,
    kind: "foundation-l2-f22-scan",
    generatedAt: new Date().toISOString(),
    marker: String(marker ?? ""),
    playerId: Number(playerId) || null,
    logDir: logInfo.found ? logInfo.dir : null,
    scans: [],
    hits: [],
    f22Total: 0,
    status: logInfo.found ? "missing" : "no-log-dir",
    warnings: logInfo.warnings ?? [],
  };
  if (!logInfo.found) return { exitCode: 2, result };
  const picks = listDeviceLogs({ dir: logInfo.dir, limit: Number.isFinite(Number(limit)) ? Number(limit) : 50 });
  const seenHits = new Set();
  for (const item of picks) {
    try {
      const channels = parseDeviceLogChannels(readFileSync(item.path));
      const levelNames = Array.from(new Set([...channels.f22, ...channels.f23].map((record) => record.levelName).filter((name) => typeof name === "string" && name)));
      result.scans.push({ name: item.name, mtimeMs: item.mtimeMs, ok: channels.ok, reason: channels.reason, f22: channels.f22.length, f23: channels.f23.length, levelNames });
      for (const record of channels.f22) {
        result.f22Total += 1;
        if (result.marker && String(record.text ?? "").includes(result.marker)) {
          const key = item.name + "|" + String(record.time ?? "") + "|" + String(record.frame ?? "") + "|" + String(record.text ?? "");
          if (!seenHits.has(key)) {
            seenHits.add(key);
            result.hits.push({ file: item.name, ...record });
          }
        }
      }
    } catch (error) {
      result.scans.push({ name: item.name, mtimeMs: item.mtimeMs, ok: false, reason: String(error && error.message ? error.message : error), f22: 0, f23: 0 });
    }
  }
  result.status = result.hits.length > 0 ? "verified" : "missing";
  return { exitCode: result.hits.length > 0 ? 0 : 1, result };
}

function scanF22Only(options) {
  if (!options.marker || options.marker === DEFAULT_MARKER_PREFIX) {
    process.stderr.write("l2-logic --scan-f22 需要 --marker <完整 marker>（证据 f22.marker，形如 qax-l2-logic-20261207-131740）\n");
    return 2;
  }
  const scanned = scanF22ReadOnly({ playerId: options.playerId, marker: options.marker });
  if (options.json) console.log(JSON.stringify(scanned.result, null, 2));
  else {
    const lines = [];
    lines.push("f22 只读扫描：" + (scanned.result.status === "verified" ? "verified（命中 " + scanned.result.hits.length + " 条）" : "missing"));
    lines.push("  marker：" + scanned.result.marker);
    lines.push("  日志目录：" + (scanned.result.logDir ?? "(不存在)") + " · 扫描 " + scanned.result.scans.length + " 份 · f22 记录 " + scanned.result.f22Total + " 条");
    for (const hit of scanned.result.hits.slice(0, 5)) lines.push("  命中：" + renderF22Line(hit) + "（" + hit.file + "）");
    if (scanned.result.hits.length === 0) lines.push("  期望：进图试玩后 f22 marker 含「" + scanned.result.marker + "」（字段 22）；没有就不是 verified");
    console.log(lines.join("\n"));
  }
  return scanned.exitCode;
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseL2LogicArgs(argv);
  if (options.help) {
    process.stdout.write(USAGE + "\n");
    return 0;
  }
  if (options.checklist) {
    process.stdout.write(checklistText() + "\n");
    return 0;
  }
  if (options.scanF22) return scanF22Only(options);
  if (options.deleteMapId !== null) {
    if (!options.confirmName) {
      process.stderr.write("l2-logic --delete-map-id 必须同时给 --confirm-name <实际图名>\n");
      return 2;
    }
    const deleted = deleteLogicMapOnly({ playerId: options.playerId, hostArg: options.host, deleteMapId: options.deleteMapId, confirmName: options.confirmName });
    if (options.json) console.log(JSON.stringify(deleted, null, 2));
    else if (deleted.exitCode === 0) {
      console.log("临时图已删除：" + options.deleteMapId + "「" + options.confirmName + "」（Save_Level 与 Temp 均不存在）");
    } else console.log("删除" + (deleted.error ? "被拒绝：" + deleted.error : "失败（仍有残留）"));
    return deleted.exitCode;
  }
  if (options.mapId !== null && !options.confirmName && !options.dryRun) {
    process.stderr.write("l2-logic: --map-id 复用必须同时给 --confirm-name <实际图名>（防止写错图）\n");
    return 2;
  }
  return options.dryRun ? runDryRun(options) : runReal(options);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      const message = error && error.message ? error.message : String(error);
      process.stderr.write("l2-logic: " + message + "\n");
      const envLike = error && (error.code === "HOST_ROOT_MISSING" || error.code === "ARGS_INVALID" || /找不到 Beyond_Local_Save_Level/.test(message));
      process.exit(envLike ? 2 : 1);
    },
  );
}

export { isLogicTempMapName as isLogicMapName };

#!/usr/bin/env node
// scripts/foundation/verify-resources.mjs — L1-F1 写入/回读底座（资源层：结构体/信号/变量，会写游戏存档目录）
//
// 契约：docs/foundation/L0-CONTRACT.md（写域与纪律 §6）+ 任务卡 T-20261207-07 验收 2
//   「结构体/信号/变量写后回读通过；缺 client-script 条负例红」
//
// 做什么（同一张 GF-F1- 临时图上，或 --map-id 复用已建临时图）：
//   1. assets:structs create  GF_Struct_<stamp>(hp:int/label:str/tags:dict<str,int>) --write
//      → assets:structs inspect --name ... --json + list --json 回读成员
//   2. assets:signals register gf_sig_<stamp>(msg:str/n:int) --write
//      → assets:signals inspect（纯文本，宿主不支持 --format json）回读 id/参数
//      → assets:node-graphs read --json 的 composites[] 断言四条内置复合定义齐全
//        （发送信号 / 监听信号 / 向服务器节点图发送信号 / 发送客户端脚本信号）
//   3. assets:level-variables create gf_int int=7 --write → list --format json 回读值
//   4. assets:custom-variables --entity 1094713345 --vars "..." --write → --list --format json 回读
//   5. maps:resync --map-id <id> → Save/Temp sha 同源（写命令的 Temp 自同步不一致，必须 resync 收口）
//
// fail-closed：任一步 exit != 0、stdout 解析失败、Save/Temp sha 缺失、resync 后 Save≠Temp → exit 1；
// 缺 client-script 内置定义 → exit 1（checker 有伪造 inspect JSON 少一条的负例单测）。
//
// 用法：
//   node scripts/foundation/verify-resources.mjs --dry-run
//   node scripts/foundation/verify-resources.mjs                 # 自建临时图→写→回读→resync→删图
//   node scripts/foundation/verify-resources.mjs --keep          # 保留（编辑器核验槽 U-L1-01）
//   node scripts/foundation/verify-resources.mjs --map-id <id>   # 复用已建 GF-F1- 临时图（不删）
//   node scripts/foundation/verify-resources.mjs --record experience/foundation/l1
//   选项：--host <dir> --save-level-dir <dir> --player-id <n> --entity <id> --out <dir> --stamp <stamp> --json
// 退出码：0 全过 / 1 验证失败 / 2 环境或参数错误
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CHECK_CODES,
  checkCompileContract,
  DEFAULT_OUT_ROOT,
  FIRST_MAP_ID,
  LEVEL_ENTITY_ID,
  TEMP_MAP_PREFIX,
  buildListArgv,
  buildMapPlan,
  buildResyncArgv,
  evaluateChecks,
  findMapEntry,
  buildHostInfo,
  HOST_BASELINE_COMMIT,
  hostCommitOf,
  isUnchangedExpected,
  makePortableEvidence,
  isTempMapName,
  makeCheck,
  mapPathCandidates,
  nextMapIdFromIds,
  parseMapsList,
  readMapShas,
  relPath,
  removeTempMap,
  resolveSaveLocations,
  runGsts,
  runVerifyMap,
  scanMapIds,
  stampNow,
  summarizeRun,
  summarizeText,
  tempMapName,
  tryResolveHost,
  writeJsonFile,
  writeProjectConfig,
} from "./verify-map.mjs";

export const RESOURCE_EVIDENCE_KIND = "foundation-l1-resources-evidence";
export const RESOURCE_PLAN_KIND = "foundation-l1-resources-plan";
export const CLI_NAME = "verify-resources.mjs";
export const L1_EVIDENCE_KIND = "foundation-l1-evidence";
export const USER_EVIDENCE_DIR = "experience/foundation/user-evidence/U-L1-01/";
/** 契约 §1 的真实只读负例：1073741827 的 kit_state/zaowu_probe 缺 client-script 内置定义。 */
export const DEFAULT_NEGATIVE_MAP_ID = 1073741827;
/** 契约 10 个失败 code（docs/foundation/L1-CONTRACT.md §2）。 */
export const CONTRACT_CODES = Object.freeze([
  "E_MAP_CREATE_FAILED",
  "E_MAP_READBACK_MISSING",
  "E_TEMP_SAVE_MISMATCH",
  "E_STRUCT_READBACK_MISSING",
  "E_SIGNAL_DEFINITION_MISSING",
  "E_SIGNAL_REGISTRY_MISSING",
  "E_VARIABLE_READBACK_MISSING",
  "E_WRITE_SHA_UNCHANGED",
  "E_COMPILE_FAKE_GREEN",
  "E_CLEANUP_FAILED",
]);

/** check id 前缀 → 契约 code（先匹配者优先；单测保证所有失败 code 落在 CONTRACT_CODES 内）。 */
export const CHECK_CODE_PREFIXES = Object.freeze([
  ["negative.", "E_SIGNAL_DEFINITION_MISSING"],
  ["map.phase.", "E_MAP_READBACK_MISSING"],
  ["reuse.", "E_MAP_READBACK_MISSING"],
  ["baseline.", "E_MAP_READBACK_MISSING"],
  ["resync.temp", "E_TEMP_SAVE_MISMATCH"],
  ["resync.", "E_MAP_READBACK_MISSING"],
  ["structs.", "E_STRUCT_READBACK_MISSING"],
  ["signals.definitions.", "E_SIGNAL_DEFINITION_MISSING"],
  ["signal.", "E_SIGNAL_DEFINITION_MISSING"],
  ["signals.", "E_SIGNAL_REGISTRY_MISSING"],
  ["level-variables.", "E_VARIABLE_READBACK_MISSING"],
  ["custom-variables.", "E_VARIABLE_READBACK_MISSING"],
  ["cleanup.", "E_CLEANUP_FAILED"],
]);

/** 把内部 check code 统一映射到契约 10 个 code；write-sha 未变优先映射 E_WRITE_SHA_UNCHANGED。 */
export function remapCheckCodes(checks) {
  const contract = new Set(CONTRACT_CODES);
  return (Array.isArray(checks) ? checks : []).map((item) => {
    if (!item) return item;
    const id = String(item.id ?? "");
    if (/\.(save-changed|changed)$/.test(id)) return { ...item, code: "E_WRITE_SHA_UNCHANGED" };
    const mapped = CHECK_CODE_PREFIXES.find(([prefix]) => id.startsWith(prefix));
    if (mapped) return { ...item, code: mapped[1] };
    if (item.code && !contract.has(item.code)) {
      return { ...item, rawCode: item.code, code: "E_MAP_READBACK_MISSING" };
    }
    return item;
  });
}

/** 契约 §3 证据包（kind=foundation-l1-evidence）：由本脚本详细证据归一化成入库口径。 */
export function buildContractEvidence({ generatedAt = null, hostCommit = null, evidence = {}, compile = null } = {}) {
  const map = evidence.map || {};
  const timeline = Array.isArray(evidence.timeline) ? evidence.timeline : [];
  const baseline = timeline[0] || {};
  const last = timeline[timeline.length - 1] || {};
  const readbacks = evidence.readbacks || {};
  const structsRead = readbacks.structs;
  const signalsRead = readbacks.signals;
  const levelRead = readbacks.levelVariables;
  const customRead = readbacks.customVariables;
  const passAll = (checks) => (Array.isArray(checks) ? checks.every((check) => check && check.status !== "fail") : false);
  const signal = (signalsRead && signalsRead.signal) || {};
  const saveLevelDir = map.saveLevelDir ? String(map.saveLevelDir) : null;
  const playerId = saveLevelDir ? path.basename(path.dirname(saveLevelDir)) : null;
  const mapIdForPath = map.mapId ?? null;
  const portableSaveGil = playerId && mapIdForPath
    ? "<BeyondLocal>/" + playerId + "/Beyond_Local_Save_Level/" + mapIdForPath + "/" + mapIdForPath + ".gil"
    : map.saveGil ?? null;
  const portableTempGil = playerId && mapIdForPath ? "<BeyondLocal>/" + playerId + "/Temp/" + mapIdForPath + ".gil" : map.tempGil ?? null;
  const host = evidence.host
    ? { root: "<hostRoot>", source: evidence.host.source, commit: evidence.host.commit, baseline: evidence.host.baseline, drift: evidence.host.drift, warning: evidence.host.warning }
    : null;
  return {
    schemaVersion: 1,
    kind: L1_EVIDENCE_KIND,
    generatedAt,
    ok: evidence.ok === true,
    host,
    hostCommit,
    map: {
      mapId: map.mapId ?? null,
      name: map.name ?? null,
      saveGil: portableSaveGil,
      tempGil: portableTempGil,
      saveShaBefore: map.saveShaBefore ?? (baseline.save ? baseline.save.sha256 : null),
      saveShaAfter: map.saveShaAfter ?? (last.save ? last.save.sha256 : null),
      tempShaAfterResync: map.tempShaAfterResync ?? (last.editorTemp ? last.editorTemp.sha256 : null),
      resyncOk: map.resyncOk ?? null,
      editorVisibleSlot: USER_EVIDENCE_DIR,
    },
    structs: {
      name: (structsRead && structsRead.name) || null,
      members: (evidence.map && Array.isArray(evidence.map.structMembers) ? evidence.map.structMembers : STRUCT_MEMBERS),
      readback: {
        ok: Boolean(structsRead) && passAll(structsRead && structsRead.checks),
        members: (structsRead && structsRead.inspect && structsRead.inspect.members) || [],
      },
      dictGap: evidence.dictGap ?? (structsRead && structsRead.dictGap) ?? null,
    },
    signals: {
      name: (signalsRead && signalsRead.name) || null,
      params: SIGNAL_PARAMS,
      definitions: {
        send: signal.sendId ?? null,
        monitor: signal.monitorId ?? null,
        server: signal.serverId ?? null,
        clientScript: signal.clientScriptId ?? null,
      },
      readback: {
        ok: Boolean(signalsRead) && passAll(signalsRead && signalsRead.checks),
        source: "node-graphs.read.composites",
      },
    },
    variables: {
      level: (levelRead && Array.isArray(levelRead.variables) ? levelRead.variables : []).map((item) => ({
        name: item.name,
        type: item.type,
        value: item.value,
        readback: item.value,
      })),
      custom: [
        {
          entity: (customRead && customRead.entityId) || CUSTOM_VARIABLES.entity,
          vars: CUSTOM_VARIABLES.spec,
          readbackOk: Boolean(customRead) && passAll(customRead && customRead.checks),
        },
      ],
    },
    compile: compile ?? evidence.compile ?? { requested: false, skipped: true, reason: "未提供 compile 证据（由 F1c + Lead l1.mjs 覆盖）" },
    negative: Array.isArray(evidence.negative) ? evidence.negative : [],
    cleanup: {
      status: (evidence.cleanup && evidence.cleanup.status) || null,
      removed: (evidence.cleanup && evidence.cleanup.removed) || [],
    },
    userEvidence: USER_EVIDENCE_DIR,
  };
}

// ============================ 纯函数：固定夹具 ============================

export const STRUCT_MEMBERS = ["hp:int", "label:str", "tags:dict<str,int>"];
export const SIGNAL_PARAMS = ["msg:str", "n:int"];
export const LEVEL_VARIABLE = { name: "gf_int", type: "int", value: 7 };
export const CUSTOM_VARIABLES = {
  entity: LEVEL_ENTITY_ID,
  spec: "gf_wave=1;gf_label=hello;gf_flag=true",
  expected: { gf_wave: 1, gf_label: "hello", gf_flag: true },
};

/**
 * L1 已证边界（Lead 2026-12-07 裁决 A）：宿主 dict 类型 id 只能从**本图已有 dict 成员**反查
 * （src/cli/gil_structs.ts:414 + scanDictRegistry），CLI 无注册入口 ⇒ 新建图上的
 * dict<str,int> 结构体成员不可写，必须编辑器 bootstrap。逐字错误来自宿主（k=6/v=3）；
 * scannedMaps/dictMembersFound 是 2026-12-07 只读扫描本机 14 张图结构体的结果。
 */
export const HOST_DICT_GAP = Object.freeze({
  code: "HOST_DICT_TYPE_ID_UNAVAILABLE",
  hostError:
    "[error] 地图里还没有 (键=6, 值=3) 组合的字典，无法确定其类型 id。\n" +
    "字典的类型 id 是「(键,值) 去重注册表」的条目号，新组合推算不出来（实测 C73）。\n" +
    "请先用编辑器在本图建一个该组合的字典（任意结构体里放一个即可），再重试。",
  scannedMaps: 14,
  dictMembersFound: 0,
  decision: "L1 verified with int+str; dict deferred to editor bootstrap",
});

/** 四条内置复合定义的「种类 → 宿主写进图里的名字」（signal_nodes.ts SIGNAL_DEF_NAME_TO_KIND）。 */
export const BUILTIN_DEFINITION_NAMES = {
  send: "发送信号",
  monitor: "监听信号",
  server: "向服务器节点图发送信号",
  clientScript: "发送客户端脚本信号",
};

export function structNameOf(stamp) {
  return "GF_Struct_" + String(stamp);
}

export function signalNameOf(stamp) {
  return "gf_sig_" + String(stamp);
}

/** "--member hp:int" 的只读侧期望：字典成员在读回 JSON 里的 type 是 "dict"（不是 "dict<str,int>"）。 */
export function expectedMemberSpecs(members) {
  return (Array.isArray(members) ? members : []).map((raw) => {
    const spec = String(raw);
    const at = spec.indexOf(":");
    if (at <= 0) return { name: spec, type: null };
    const name = spec.slice(0, at);
    const type = spec.slice(at + 1);
    return { name, type: type.startsWith("dict<") ? "dict" : type };
  });
}

// ============================ 纯函数：argv 构造 ============================
// --config 位置是硬约束：assets:* 的 action 读 commander 根 opts ⇒ --config 必须在子命令前；
// 唯一例外 assets:custom-variables（自己解析 argv）⇒ --config 必须在子命令后。

export function buildResourceCommands({ mapId, configPath, stamp, entityId = LEVEL_ENTITY_ID, members = STRUCT_MEMBERS }) {
  const struct = structNameOf(stamp);
  const signal = signalNameOf(stamp);
  return {
    structs: {
      create: {
        id: "structs.create",
        group: "structs",
        kind: "write",
        argv: [
          "--config", String(configPath), "assets:structs", "create",
          "--name", struct,
          ...members.flatMap((member) => ["--member", String(member)]),
          "--map-id", String(mapId),
          "--write",
        ],
      },
      inspect: {
        id: "structs.inspect",
        group: "structs",
        kind: "read",
        argv: ["--config", String(configPath), "assets:structs", "inspect", "--name", struct, "--map-id", String(mapId), "--json"],
      },
      list: {
        id: "structs.list",
        group: "structs",
        kind: "read",
        argv: ["--config", String(configPath), "assets:structs", "list", "--map-id", String(mapId), "--json"],
      },
    },
    signals: {
      register: {
        id: "signals.register",
        group: "signals",
        kind: "write",
        argv: [
          "--config", String(configPath), "assets:signals", "register",
          "--map-id", String(mapId),
          "--name", signal,
          "--param", "msg:str",
          "--param", "n:int",
          "--write",
        ],
      },
      inspect: {
        id: "signals.inspect",
        group: "signals",
        kind: "read",
        argv: ["--config", String(configPath), "assets:signals", "inspect", "--map-id", String(mapId)],
      },
      definitions: {
        id: "signals.definitions",
        group: "signals",
        kind: "read",
        argv: ["--config", String(configPath), "assets:node-graphs", "read", "--map-id", String(mapId), "--json"],
      },
    },
    levelVariables: {
      create: {
        id: "level-variables.create",
        group: "level-variables",
        kind: "write",
        argv: [
          "--config", String(configPath), "assets:level-variables", "create",
          "--map-id", String(mapId),
          "--name", LEVEL_VARIABLE.name,
          "--type", LEVEL_VARIABLE.type,
          "--value", String(LEVEL_VARIABLE.value),
          "--write",
        ],
      },
      list: {
        id: "level-variables.list",
        group: "level-variables",
        kind: "read",
        argv: ["--config", String(configPath), "assets:level-variables", "list", "--map-id", String(mapId), "--format", "json"],
      },
    },
    customVariables: {
      write: {
        id: "custom-variables.write",
        group: "custom-variables",
        kind: "write",
        argv: [
          "assets:custom-variables",
          "--config", String(configPath),
          "--map-id", String(mapId),
          "--entity", String(entityId),
          "--vars", CUSTOM_VARIABLES.spec,
          "--write",
          "--format", "json",
        ],
      },
      list: {
        id: "custom-variables.list",
        group: "custom-variables",
        kind: "read",
        argv: [
          "assets:custom-variables",
          "--config", String(configPath),
          "--map-id", String(mapId),
          "--entity", String(entityId),
          "--list",
          "--format", "json",
        ],
      },
    },
  };
}

export const RESOURCE_EXPECTED_READBACKS = [
  { id: "structs.create", expect: "exit 0；stdout 含 written=<Save gil> 与 sha256=<64hex>（== 写后落盘 sha）；inspect/list --json 里出现成员 hp:int、label:str、tags:dict" },
  { id: "signals.register", expect: "exit 0；inspect 文本出现 send/monitor/server/clientScript 四个 id 与 params=[msg:str n:int]" },
  { id: "signals.definitions", expect: "node-graphs read --json 的 composites[] 里，四个 id 分别对上 发送信号 / 监听信号 / 向服务器节点图发送信号 / 发送客户端脚本信号；缺 client-script 即红" },
  { id: "level-variables.create", expect: "exit 0 且 writePerformed=true；list --format json 里 gf_int 的 type=int、value=7" },
  { id: "custom-variables.write", expect: "exit 0；--list --format json 里含 gf_wave=1、gf_label=hello、gf_flag=true（entity=1094713345）" },
  { id: "maps.resync", expect: "exit 0；编辑器 Temp 的 sha256 == Save 的 sha256（写命令的 Temp 自同步不一致，只有 resync 收口才算同源）" },
];

export function buildResourcePlan({ mapId, configPath, stamp, entityId = LEVEL_ENTITY_ID, members = STRUCT_MEMBERS }) {
  const commands = buildResourceCommands({ mapId, configPath, stamp, entityId, members });
  // 顺序有语义：signals 必须先于 structs（宿主 assignSignalIds 取 occupied 最大值，
  // 结构体物化节点族的小 id 会把信号自动 id 推到 10/11/12，偏离编辑器 0x60000000 段）
  const order = [
    commands.signals.register, commands.signals.inspect, commands.signals.definitions,
    commands.structs.create, commands.structs.inspect, commands.structs.list,
    commands.levelVariables.create, commands.levelVariables.list,
    commands.customVariables.write, commands.customVariables.list,
  ];
  const steps = order.map((step) => ({ id: step.id, kind: step.kind, argv: step.argv, group: step.group }));
  steps.push({ id: "maps.resync", kind: "write", argv: buildResyncArgv({ mapId, configPath }), group: "map" });
  steps.push({ id: "cleanup.delete", kind: "fs", argv: null, group: "map", purpose: "--keep / 复用 --map-id 时跳过；否则逐项 unlink + rmdir" });
  return {
    schemaVersion: 1,
    kind: RESOURCE_PLAN_KIND,
    dryRun: true,
    writesPerformed: false,
    mapId,
    structName: structNameOf(stamp),
    signalName: signalNameOf(stamp),
    steps,
    commands,
    expected: RESOURCE_EXPECTED_READBACKS,
  };
}

// ============================ 纯函数：stdout 解析 ============================

export function parseStructsListJson(text) {
  let json;
  try {
    json = JSON.parse(String(text ?? ""));
  } catch {
    return { ok: false, error: "structs list 输出不是 JSON" };
  }
  if (!json || !Array.isArray(json.structs)) return { ok: false, error: "structs list 输出缺 structs 数组" };
  const structs = [];
  for (const item of json.structs) {
    if (!item || typeof item.name !== "string") return { ok: false, error: "structs 条目缺 name" };
    structs.push({
      id: Number(item.id),
      name: item.name,
      archived: item.archived === true,
      members: Array.isArray(item.members)
        ? item.members.map((member) => ({ order: Number(member.order), name: String(member.name ?? ""), type: String(member.type ?? "") }))
        : [],
    });
  }
  return { ok: true, structs };
}

export function parseStructInspectJson(text) {
  let json;
  try {
    json = JSON.parse(String(text ?? ""));
  } catch {
    return { ok: false, error: "structs inspect 输出不是 JSON" };
  }
  if (!json || typeof json.name !== "string") return { ok: false, error: "structs inspect 输出缺 name" };
  if (!Array.isArray(json.members)) return { ok: false, error: "structs inspect 输出缺 members 数组" };
  return {
    ok: true,
    struct: {
      id: Number(json.id),
      name: json.name,
      archived: json.archived === true,
      members: json.members.map((member) => ({ order: Number(member.order), name: String(member.name ?? ""), type: String(member.type ?? "") })),
    },
  };
}

/** 结构体成员回读断言：名字序列 + 类型序列（dict<str,int> 读回是 dict）。 */
export function checkStructMembers(struct, members = STRUCT_MEMBERS) {
  const expected = expectedMemberSpecs(members);
  const checks = [];
  checks.push(makeCheck("structs.exists", Boolean(struct && struct.name), struct ? "结构体存在：[" + struct.id + "] " + struct.name : "结构体 inspect 未返回目标结构体", { code: "E_STRUCT_READBACK_MISSING" }));
  const actual = struct && Array.isArray(struct.members) ? struct.members : [];
  const actualNames = actual.map((member) => member.name);
  const expectedNames = expected.map((member) => member.name);
  checks.push(makeCheck("structs.member-count", actual.length === expected.length, "成员数 " + actual.length + " vs 期望 " + expected.length, { code: "E_STRUCT_READBACK_MISSING" }));
  checks.push(makeCheck("structs.member-names", JSON.stringify(actualNames) === JSON.stringify(expectedNames), "成员名 [" + actualNames.join(",") + "] vs 期望 [" + expectedNames.join(",") + "]", { code: "E_STRUCT_READBACK_MISSING" }));
  const actualTypes = actual.map((member) => member.type);
  const expectedTypes = expected.map((member) => member.type);
  checks.push(makeCheck("structs.member-types", JSON.stringify(actualTypes) === JSON.stringify(expectedTypes), "成员类型 [" + actualTypes.join(",") + "] vs 期望 [" + expectedTypes.join(",") + "]", { code: "E_STRUCT_READBACK_MISSING" }));
  const gate = evaluateChecks(checks);
  return { ok: gate.ok, checks, failures: gate.failures };
}

function normalizeParamList(params) {
  if (Array.isArray(params)) {
    return params.map((param) => {
      if (param && typeof param === "object") return { name: String(param.name ?? ""), type: param.type == null ? null : String(param.type) };
      const piece = String(param);
      const at = piece.lastIndexOf(":");
      return at > 0 ? { name: piece.slice(0, at), type: piece.slice(at + 1) } : { name: piece, type: null };
    });
  }
  const text = String(params ?? "").trim();
  if (!text || text === "(none)") return [];
  return text.split(/\s+/).map((piece) => {
    const at = piece.lastIndexOf(":");
    return at > 0 ? { name: piece.slice(0, at), type: piece.slice(at + 1) } : { name: piece, type: null };
  });
}

function numOrNull(value) {
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

/**
 * assets:signals inspect 解析。宿主目前只打纯文本（不支持 --format json）：
 *   source=<gil>
 *   signals=<n>
 *     <name> send=<id> monitor=<id> server=<id> clientScript=<id>|(none) params=[a:str b:int]
 * 同时兼容未来/伪造的 JSON 形态（单测负例用）：{signals:[{name,sendId,monitorId,serverId,clientScriptId,params}]}。
 */
export function parseSignalsInspect(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return { ok: false, error: "signals inspect 输出为空" };
  if (raw.startsWith("{")) {
    let json;
    try {
      json = JSON.parse(raw);
    } catch {
      return { ok: false, error: "signals inspect JSON 解析失败" };
    }
    const list = Array.isArray(json) ? json : Array.isArray(json.signals) ? json.signals : null;
    if (!list) return { ok: false, error: "signals inspect JSON 缺 signals 数组" };
    const signals = list.map((item) => ({
      name: String((item && item.name) ?? ""),
      sendId: numOrNull(item && item.sendId),
      monitorId: numOrNull(item && item.monitorId),
      serverId: numOrNull(item && item.serverId),
      clientScriptId: numOrNull(item && item.clientScriptId),
      params: normalizeParamList(item && item.params),
    }));
    if (signals.some((signal) => !signal.name)) return { ok: false, error: "signals inspect JSON 有信号缺 name" };
    return { ok: true, format: "json", source: (json && json.source) ?? null, declared: signals.length, signals };
  }
  const lines = raw.split(/\r?\n/);
  const sourceLine = lines.find((line) => /^source=/.test(line.trim()));
  const countLine = lines.find((line) => /^signals=\d+/.test(line.trim()));
  if (!sourceLine) return { ok: false, error: "signals inspect 输出缺 source= 行" };
  if (!countLine) return { ok: false, error: "signals inspect 输出缺 signals= 行" };
  const declared = Number(/^signals=(\d+)/.exec(countLine.trim())[1]);
  const signals = [];
  for (const line of lines) {
    const match = /^\s{2}(.+?) send=(\d+) monitor=(\d+) server=(\d+) clientScript=(\d+|\(none\)) params=\[(.*)\]$/.exec(line);
    if (!match) continue;
    signals.push({
      name: match[1],
      sendId: Number(match[2]),
      monitorId: Number(match[3]),
      serverId: Number(match[4]),
      clientScriptId: match[5] === "(none)" ? null : Number(match[5]),
      params: normalizeParamList(match[6]),
    });
  }
  if (signals.length !== declared) {
    return { ok: false, error: "signals= 声明 " + declared + " 条，实际解析 " + signals.length + " 条" };
  }
  return { ok: true, format: "text", source: sourceLine.trim().slice("source=".length), declared, signals };
}

export function checkSignalsInspect(parsed, { name, params = SIGNAL_PARAMS } = {}) {
  const checks = [];
  if (!parsed || !parsed.ok) {
    checks.push(makeCheck("signals.inspect.parse", false, (parsed && parsed.error) || "inspect 解析失败", { code: "E_SIGNAL_REGISTRY_MISSING" }));
    return { ok: false, checks, failures: checks };
  }
  checks.push(makeCheck("signals.inspect.parse", true, "inspect 解析出 " + parsed.signals.length + " 条信号（" + parsed.format + "）"));
  const signal = parsed.signals.find((item) => item.name === name) ?? null;
  checks.push(makeCheck("signals.exists", Boolean(signal), signal ? "找到信号 " + name : "inspect 里没有信号 " + name, { code: "E_SIGNAL_REGISTRY_MISSING", signal: name }));
  if (signal) {
    for (const [field, label] of [["sendId", "send"], ["monitorId", "monitor"], ["serverId", "server"]]) {
      checks.push(makeCheck("signals.id." + label, Number.isSafeInteger(signal[field]) && signal[field] > 0, label + " id=" + (signal[field] ?? "缺失"), { code: "E_SIGNAL_REGISTRY_MISSING", signal: name }));
    }
    checks.push(makeCheck("signals.id.clientScript", Number.isSafeInteger(signal.clientScriptId) && signal.clientScriptId > 0, signal.clientScriptId ? "client-script id=" + signal.clientScriptId : "client-script id 缺失（(none)）：游戏会拒载该信号", { code: "E_SIGNAL_REGISTRY_MISSING", signal: name }));
    const actual = signal.params.map((param) => param.name + ":" + param.type).join(" ");
    const expected = params.join(" ");
    checks.push(makeCheck("signals.params", actual === expected, "params=[" + actual + "] vs 期望 [" + expected + "]", { code: "E_SIGNAL_REGISTRY_MISSING", signal: name }));
  }
  const gate = evaluateChecks(checks);
  return { ok: gate.ok, checks, failures: gate.failures, signal };
}

export function parseCompositesJson(text) {
  let json;
  try {
    json = JSON.parse(String(text ?? ""));
  } catch {
    return { ok: false, error: "node-graphs read 输出不是 JSON" };
  }
  if (!json || !Array.isArray(json.composites)) return { ok: false, error: "node-graphs read 输出缺 composites 数组" };
  const composites = [];
  for (const item of json.composites) {
    if (!item || !Number.isSafeInteger(Number(item.id))) return { ok: false, error: "composites 条目 id 非法" };
    composites.push({ id: Number(item.id), name: typeof item.name === "string" ? item.name : null, category: typeof item.category === "string" ? item.category : null });
  }
  return { ok: true, composites };
}

/**
 * 四条内置复合定义 checker（任务卡负例：伪造 inspect JSON 少一条 → exit 1）。
 * 判据不是「名字出现 4 次」，而是 inspect 里该信号的四个 id 必须各自在 composites 里
 * 且名字对上（send/monitor/server/clientScript）；client-script 缺 id 直接红。
 */
export function checkBuiltinDefinitions({ signals, composites } = {}) {
  const checks = [];
  const list = Array.isArray(signals) ? signals : [];
  const definitions = Array.isArray(composites) ? composites : [];
  const nameById = new Map();
  for (const definition of definitions) {
    const id = Number(definition && definition.id);
    if (Number.isSafeInteger(id)) nameById.set(id, definition.name ?? null);
  }
  if (list.length === 0) {
    checks.push(makeCheck("signals.definitions.nonempty", false, "inspect 里没有任何信号，无法断言四条内置定义", { code: "E_SIGNAL_DEFINITION_MISSING" }));
  }
  for (const signal of list) {
    const signalName = signal && signal.name ? String(signal.name) : "(无名)";
    const ids = {
      send: signal && signal.sendId,
      monitor: signal && signal.monitorId,
      server: signal && signal.serverId,
      clientScript: signal && signal.clientScriptId,
    };
    for (const [kind, expectedName] of Object.entries(BUILTIN_DEFINITION_NAMES)) {
      const id = ids[kind];
      const checkId = "signal." + signalName + ".def." + kind;
      if (!Number.isSafeInteger(id) || id <= 0) {
        checks.push(
          makeCheck(checkId, false,
            kind === "clientScript"
              ? "信号 " + signalName + " 缺 client-script 内置定义（inspect 的 clientScript=(none)）——游戏会拒载（「信号有问题」）"
              : "信号 " + signalName + " 缺「" + expectedName + "」内置定义 id",
            { code: "E_SIGNAL_DEFINITION_MISSING", missing: true, signal: signalName, kind }),
        );
        continue;
      }
      const actualName = nameById.get(id);
      if (actualName === undefined) {
        checks.push(makeCheck(checkId, false, "composites 里没有 id=" + id + "（期望「" + expectedName + "」）", { code: "E_SIGNAL_DEFINITION_MISSING", signal: signalName, kind, defId: id }));
      } else if (actualName !== expectedName) {
        checks.push(makeCheck(checkId, false, "id=" + id + " 的复合定义名是「" + String(actualName) + "」，期望「" + expectedName + "」", { code: "E_SIGNAL_DEFINITION_MISSING", signal: signalName, kind, defId: id }));
      } else {
        checks.push(makeCheck(checkId, true, expectedName + " id=" + id + " ✓", { kind, defId: id }));
      }
    }
  }
  const gate = evaluateChecks(checks);
  return { ok: gate.ok, checks, failures: gate.failures };
}

export function parseLevelVariablesJson(text) {
  let json;
  try {
    json = JSON.parse(String(text ?? ""));
  } catch {
    return { ok: false, error: "level-variables list 输出不是 JSON" };
  }
  if (!json || !Array.isArray(json.variables)) return { ok: false, error: "level-variables list 输出缺 variables 数组" };
  const variables = [];
  for (const item of json.variables) {
    if (!item || typeof item.name !== "string") return { ok: false, error: "level-variables 条目缺 name" };
    variables.push({ name: item.name, type: typeof item.type === "string" ? item.type : null, value: item.value ?? null });
  }
  return { ok: true, variables };
}

function sameValue(actual, expected) {
  if (actual === expected) return true;
  if (typeof actual === "number" || typeof expected === "number") return String(actual) === String(expected);
  return JSON.stringify(actual) === JSON.stringify(expected);
}

export function checkLevelVariable(variables, expected = LEVEL_VARIABLE) {
  const checks = [];
  const list = Array.isArray(variables) ? variables : [];
  const hit = list.find((item) => item && item.name === expected.name) ?? null;
  checks.push(makeCheck("level-variables.exists", Boolean(hit), hit ? "找到关卡变量 " + expected.name : "变量列表里没有 " + expected.name, { code: "E_VARIABLE_READBACK_MISSING" }));
  if (hit) {
    checks.push(makeCheck("level-variables.type", hit.type === expected.type, "type=" + hit.type + " vs 期望 " + expected.type, { code: "E_VARIABLE_READBACK_MISSING" }));
    checks.push(makeCheck("level-variables.value", sameValue(hit.value, expected.value), "value=" + JSON.stringify(hit.value) + " vs 期望 " + JSON.stringify(expected.value), { code: "E_VARIABLE_READBACK_MISSING" }));
  }
  const gate = evaluateChecks(checks);
  return { ok: gate.ok, checks, failures: gate.failures, variable: hit };
}

export function parseCustomVariablesJson(text) {
  let json;
  try {
    json = JSON.parse(String(text ?? ""));
  } catch {
    return { ok: false, error: "custom-variables list 输出不是 JSON" };
  }
  if (!json || !Array.isArray(json.variables)) return { ok: false, error: "custom-variables list 输出缺 variables 数组" };
  const variables = [];
  for (const item of json.variables) {
    if (!item || typeof item.name !== "string") return { ok: false, error: "custom-variables 条目缺 name" };
    variables.push({ name: item.name, type: typeof item.type === "string" ? item.type : null, value: item.value ?? null });
  }
  return { ok: true, entityId: Number.isSafeInteger(Number(json.entityId)) ? Number(json.entityId) : null, variables };
}

export function checkCustomVariables(variables, expected = CUSTOM_VARIABLES.expected, entityId = CUSTOM_VARIABLES.entity) {
  const checks = [];
  const list = Array.isArray(variables) ? variables : [];
  for (const [name, value] of Object.entries(expected)) {
    const hit = list.find((item) => item && item.name === name) ?? null;
    checks.push(makeCheck("custom-variables." + name, Boolean(hit), hit ? "找到变量 " + name : "实体变量列表里没有 " + name, { code: "E_VARIABLE_READBACK_MISSING", name }));
    if (hit) {
      checks.push(makeCheck("custom-variables." + name + ".value", sameValue(hit.value, value), "value=" + JSON.stringify(hit.value) + " vs 期望 " + JSON.stringify(value), { code: "E_VARIABLE_READBACK_MISSING", name }));
    }
  }
  checks.push(makeCheck("custom-variables.entity", entityId === LEVEL_ENTITY_ID, "目标实体=" + entityId + "（关卡实体）", { code: "E_VARIABLE_READBACK_MISSING" }));
  const gate = evaluateChecks(checks);
  return { ok: gate.ok, checks, failures: gate.failures };
}

export function parseStructCreateOutput(stdout) {
  const text = String(stdout ?? "");
  const written = /written=(.+)/.exec(text);
  const sha = /sha256=([0-9a-f]{64})/.exec(text);
  const readback = /回读核对/.test(text);
  if (!written) return { ok: false, error: "structs create 输出缺 written=" };
  return { ok: true, writtenPath: String(written[1]).trim(), sha256: sha ? sha[1] : null, readbackMentioned: readback };
}

export function parseSignalRegisterOutput(stdout) {
  const text = String(stdout ?? "");
  const summary = /signal=(\S+).*?params=(\d+).*?sendId=(\d+) monitorId=(\d+) serverId=(\d+) clientScriptId=(\d+|\(none\))/.exec(text);
  const written = /(?:^|\n)written=(.+)/.exec(text);
  const candidate = /candidateSha256=([0-9a-f]{64})/.exec(text);
  if (!summary) return { ok: false, error: "signals register 输出缺 signal=...sendId=... 摘要行" };
  if (!written) return { ok: false, error: "signals register 输出缺 written=" };
  return {
    ok: true,
    name: summary[1],
    paramCount: Number(summary[2]),
    sendId: Number(summary[3]),
    monitorId: Number(summary[4]),
    serverId: Number(summary[5]),
    clientScriptId: summary[6] === "(none)" ? null : Number(summary[6]),
    writtenPath: String(written[1]).trim(),
    candidateSha256: candidate ? candidate[1] : null,
  };
}

export function parseLevelVariableCreateOutput(stdout) {
  const text = String(stdout ?? "");
  const name = /(?:^|\n)name=(\S+)/.exec(text);
  const candidate = /candidateSha256=([0-9a-f]{64})/.exec(text);
  const performed = /writePerformed=(true|false)/.exec(text);
  if (!name) return { ok: false, error: "level-variables create 输出缺 name=" };
  if (!candidate) return { ok: false, error: "level-variables create 输出缺 candidateSha256=" };
  if (!performed) return { ok: false, error: "level-variables create 输出缺 writePerformed=" };
  return { ok: true, name: name[1], candidateSha256: candidate[1], writePerformed: performed[1] === "true" };
}

export function parseCustomVariablesWriteOutput(stdout) {
  const text = String(stdout ?? "");
  const written = /(?:^|\n)written=(.+)/.exec(text);
  const ops = /operations=(\d+) changed=(\d+) synchronizedInstances=(\d+)/.exec(text);
  if (!written) return { ok: false, error: "custom-variables write 输出缺 written=" };
  if (!ops) return { ok: false, error: "custom-variables write 输出缺 operations=...changed= 行" };
  return { ok: true, writtenPath: String(written[1]).trim(), operations: Number(ops[1]), changed: Number(ops[2]), synchronizedInstances: Number(ops[3]) };
}

// ============================ CLI ============================

const USAGE = [
  "L1-F1 资源写入/回读底座（结构体/信号/关卡变量/自定义变量；真机写盘）",
  "",
  "用法：",
  "  node scripts/foundation/verify-resources.mjs --dry-run",
  "  node scripts/foundation/verify-resources.mjs [--keep] [--record <dir>]",
  "  node scripts/foundation/verify-resources.mjs --map-id <id>     # 复用已建 GF-F1- 临时图（不删）",
  "",
  "选项：--host <dir> --save-level-dir <dir> --player-id <n> --entity <id> --out <dir> --stamp <stamp> --json --help",
  "      --expect-unchanged <structs|signals|level-variables|custom-variables|all>（幂等例外，显式声明才不判 E_WRITE_SHA_UNCHANGED 红）",
  "      --struct-members <a:int,b:str>（默认按任务卡三成员含 dict<str,int>；覆盖会记入证据 structMembersOverridden=true）",
  "      --negative-map-id <id|默认1073741827> --no-negative（真实只读负例：缺 client-script 内置定义必须红）",
  "      --compile-evidence <forge qianxing build --json 报告>（复跑 E_COMPILE_FAKE_GREEN 判据）",
  "退出码：0 通过 / 1 验证失败 / 2 环境或参数错误",
].join("\n");

export function parseResourceArgs(argv = []) {
  const out = {
    dryRun: false,
    keep: false,
    json: false,
    help: false,
    host: undefined,
    saveLevelDir: undefined,
    playerId: undefined,
    out: undefined,
    record: undefined,
    stamp: undefined,
    mapId: undefined,
    entity: LEVEL_ENTITY_ID,
    expectUnchanged: [],
    structMembers: undefined,
    negativeMapId: DEFAULT_NEGATIVE_MAP_ID,
    noNegative: false,
    compileEvidence: undefined,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined || String(value).startsWith("--")) throw Object.assign(new Error("参数缺值：" + arg), { code: "ARGS_INVALID" });
      return value;
    };
    if (arg === "--dry-run") out.dryRun = true;
    else if (arg === "--keep") out.keep = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--host") out.host = next();
    else if (arg === "--save-level-dir") out.saveLevelDir = next();
    else if (arg === "--player-id") out.playerId = Number(next());
    else if (arg === "--out") out.out = next();
    else if (arg === "--record") out.record = next();
    else if (arg === "--stamp") out.stamp = next();
    else if (arg === "--map-id") out.mapId = Number(next());
    else if (arg === "--entity") out.entity = Number(next());
    else if (arg === "--expect-unchanged") out.expectUnchanged = String(next()).split(",").map((item) => item.trim()).filter(Boolean);
    else if (arg === "--struct-members") out.structMembers = String(next()).split(",").map((item) => item.trim()).filter(Boolean);
    else if (arg === "--negative-map-id") out.negativeMapId = Number(next());
    else if (arg === "--no-negative") out.noNegative = true;
    else if (arg === "--compile-evidence") out.compileEvidence = next();
    else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  if (out.mapId !== undefined && (!Number.isSafeInteger(out.mapId) || out.mapId < 0)) {
    throw Object.assign(new Error("--map-id 非法"), { code: "ARGS_INVALID" });
  }
  if (!Number.isSafeInteger(out.entity) || out.entity <= 0) throw Object.assign(new Error("--entity 非法"), { code: "ARGS_INVALID" });
  return out;
}

function resourcePrintPlan(plan, args, ctx) {
  const lines = [];
  lines.push("L1-F1 资源写入/回读底座（--dry-run：不创建、不写盘、不跑宿主命令）");
  lines.push("  宿主=" + (ctx.host ? ctx.host.root + "（source=" + ctx.host.source + (ctx.host.commit ? ", commit=" + ctx.host.commit : "") + "）" : "未解析（" + (ctx.hostError || "未知") + "）"));
  lines.push("  存档目录=" + (ctx.locations ? ctx.locations.saveLevelDir : "未解析（" + (ctx.locationsError || "未知") + "）"));
  lines.push("  临时图=" + (args.mapId !== undefined ? "复用 mapId=" + args.mapId : plan.name + "（预测 mapId=" + plan.mapId + "）"));
  lines.push("  结构体=" + plan.structName + " 成员 [" + STRUCT_MEMBERS.join(", ") + "]");
  lines.push("  信号=" + plan.signalName + " 参数 [" + SIGNAL_PARAMS.join(", ") + "]");
  lines.push("  关卡变量=" + LEVEL_VARIABLE.name + ":" + LEVEL_VARIABLE.type + "=" + LEVEL_VARIABLE.value + "；自定义变量实体=" + CUSTOM_VARIABLES.entity);
  for (const step of plan.steps) {
    if (step.argv) lines.push("  · " + step.id + "：" + step.argv.join(" "));
    else lines.push("  · " + step.id + "：" + (step.purpose || "文件系统删除"));
  }
  lines.push("  预期回读：");
  for (const item of plan.expected) lines.push("    - " + item.id + "：" + item.expect);
  return lines;
}

function printResourceRun(result, args) {
  const { evidence } = result;
  const gate = evaluateChecks(evidence.checks);
  const lines = [];
  lines.push("L1-F1 资源写入/回读底座：" + (evidence.ok ? "通过" : "失败") + "（pass " + gate.counts.pass + " / fail " + gate.counts.fail + " / warn " + gate.counts.warn + "）");
  lines.push("  宿主=" + evidence.host.root + "（source=" + evidence.host.source + ", commit=" + (evidence.host.commit || "未知") + "）");
  if (evidence.host.drift) lines.push("  WARN 宿主漂移：" + evidence.host.warning);
  lines.push("  临时图=" + (evidence.map.mapId ?? "?") + " " + evidence.map.name + "（" + (evidence.cleanup ? evidence.cleanup.status : "?") + "）");
  const final = evidence.timeline[evidence.timeline.length - 1] || {};
  if (final.save) lines.push("  Save sha=" + (final.save.sha256 || "缺失") + "；编辑器Temp sha=" + (final.editorTemp ? final.editorTemp.sha256 || "缺失" : "?"));
  for (const item of evidence.readbacks.structs?.checks ?? []) if (item.status === "pass") lines.push("  OK   " + item.id + "：" + item.detail);
  for (const item of evidence.readbacks.signals?.definitionChecks ?? []) if (item.status === "pass") lines.push("  OK   " + item.id + "：" + item.detail);
  for (const failure of gate.failures) lines.push("  FAIL " + failure.id + "：" + failure.detail);
  for (const warning of gate.warnings) lines.push("  WARN " + warning.id + "：" + warning.detail);
  for (const skip of gate.skipped) lines.push("  SKIP " + skip.id + "：" + skip.detail);
  if (evidence.dictGap) lines.push("  BOUND " + evidence.dictGap.code + "：dict<str,int> 成员降级（" + evidence.dictGap.decision + "；宿主错误已逐字留证）");
  for (const item of evidence.negative ?? []) lines.push("  NEG  " + item.id + "：" + (item.pass ? "按 " + item.expected + " 红 ✓" : "未红 ✗") + "（" + item.detail + "）");
  if (evidence.cleanup && evidence.cleanup.status === "kept") lines.push("  编辑器核验槽 U-L1-01：" + evidence.cleanup.note);
  for (const step of evidence.steps) lines.push("  · " + step.id + " exit=" + step.exitCode + " " + step.durationMs + "ms");
  return lines;
}

async function runResourceFlow(args, ctx) {
  const { hostRoot, hostSource, locations, commit, outDir, workDir } = ctx;
  const stamp = args.stamp ?? stampNow();
  const checks = [];
  const evidence = {
    schemaVersion: 1,
    kind: RESOURCE_EVIDENCE_KIND,
    generatedAt: new Date().toISOString(),
    host: buildHostInfo({ root: hostRoot, source: hostSource, commit }),
    env: { node: process.version, platform: process.platform },
    map: {
      mode: args.mapId !== undefined ? "reused" : "created",
      mapId: args.mapId ?? null,
      name: null,
      keep: Boolean(args.keep),
      saveLevelDir: locations.saveLevelDir,
      tempDir: locations.tempDir,
      configPath: null,
    },
    stamp,
    steps: [],
    timeline: [],
    readbacks: { structs: null, signals: null, levelVariables: null, customVariables: null },
    checks,
    cleanup: null,
    mapPhase: null,
    ok: false,
  };
  let writable = true;

  // ---- 0. 取图：复用 --map-id，或先跑 verify-map（create+init+resync+--keep） ----
  let mapId = args.mapId ?? null;
  let mapName = null;
  let configPath;
  if (mapId !== null) {
    configPath = writeProjectConfig({ outDir, playerId: locations.playerId, region: locations.region });
    const list = runGsts({ hostRoot, argv: buildListArgv({ configPath }), cwd: workDir });
    evidence.steps.push({ id: "maps.list.reuse", ...summarizeRun(list) });
    const parsed = parseMapsList(list.stdout);
    const entry = parsed.ok ? findMapEntry(parsed.maps, mapId) : null;
    checks.push(makeCheck("reuse.list.exit", list.ok, list.ok ? "maps 列表可读" : "maps 列表 exit=" + list.exitCode, { code: "E_STEP_EXIT" }));
    checks.push(makeCheck("reuse.map.exists", Boolean(entry), entry ? "找到复用图 mapId=" + mapId + " name=" + entry.name : "maps 列表没有 mapId=" + mapId, { code: "E_MAP_NOT_FOUND" }));
    checks.push(makeCheck("reuse.name.prefix", Boolean(entry) && isTempMapName(entry.name), entry ? "名字前缀 " + TEMP_MAP_PREFIX + " ✓（只写自建临时图）" : "无法比对", { code: "E_TEMP_PREFIX" }));
    if (!evaluateChecks(checks).ok) {
      evidence.checks = remapCheckCodes(checks);
      evidence.ok = false;
      return { exitCode: 1, evidence, outDir };
    }
    mapName = entry.name;
  } else {
    const mapOut = path.join(outDir, "map");
    // 地图阶段必须复用同一账号/存档目录的解析结果（本机有两个账号，不转发会 exit 2）
    const mapArgs = ["--keep", "--stamp", stamp, "--out", mapOut, "--host", hostRoot];
    if (args.playerId !== undefined) mapArgs.push("--player-id", String(args.playerId));
    if (args.saveLevelDir) mapArgs.push("--save-level-dir", String(args.saveLevelDir));
    const mapResult = await runVerifyMap({
      argv: mapArgs,
      quiet: true,
      env: process.env,
      cwd: process.cwd(),
    });
    evidence.mapPhase = {
      exitCode: mapResult.exitCode,
      evidencePath: mapResult.evidence ? mapResult.evidence.evidencePath : null,
      tempMap: mapResult.evidence ? mapResult.evidence.tempMap : null,
    };
    const mapFailures = mapResult.evidence ? evaluateChecks(mapResult.evidence.checks).failures : [];
    evidence.mapPhase.failures = mapFailures.map((failure) => ({ id: failure.id, code: failure.code ?? null, detail: failure.detail }));
    checks.push(makeCheck("map.phase.exit", mapResult.exitCode === 0, mapResult.exitCode === 0 ? "地图阶段（create/init/resync）全过" : "地图阶段失败 exit=" + mapResult.exitCode + "：" + (mapFailures.map((failure) => (failure.code || "?") + " " + failure.detail).join("；") || "无明细"), { code: mapFailures[0] && mapFailures[0].code ? mapFailures[0].code : "E_MAP_READBACK_MISSING" }));
    if (!mapResult.evidence || mapResult.exitCode !== 0) {
      evidence.checks = remapCheckCodes(checks);
      evidence.ok = false;
      return { exitCode: mapResult.exitCode === 2 ? 2 : 1, evidence, outDir };
    }
    mapId = mapResult.evidence.tempMap.mapId;
    mapName = mapResult.evidence.tempMap.name;
    configPath = mapResult.evidence.paths.config;
    evidence.map.mapId = mapId;
    evidence.map.name = mapName;
    evidence.map.configPath = configPath;
    evidence.steps.push({ id: "map.phase", exitCode: mapResult.exitCode, argv: null, cwd: null, ok: true, durationMs: 0, timedOut: false, error: null, stdout: "verify-map --keep 完成：mapId=" + mapId, stderr: "" });
  }
  evidence.map.name = mapName;
  evidence.map.configPath = configPath;

  const structMembers = Array.isArray(args.structMembers) && args.structMembers.length > 0 ? args.structMembers : STRUCT_MEMBERS;
  const structMembersOverridden = structMembers !== STRUCT_MEMBERS;
  // 默认（严格）成员含 dict；显式降级为无 dict 时，把宿主能力边界逐字记进证据（Lead 裁决 A）
  const usesDictMember = structMembers.some((member) => String(member).startsWith("tags:dict<") || String(member).includes(":dict<"));
  const dictGap = usesDictMember ? null : { ...HOST_DICT_GAP, membersUsed: [...structMembers] };
  evidence.dictGap = dictGap;
  const commands = buildResourceCommands({ mapId, configPath, stamp, entityId: args.entity, members: structMembers });
  const pathCandidates = mapPathCandidates({ saveLevelDir: locations.saveLevelDir, mapId });
  const readTimeline = (phase) => {
    const shas = readMapShas(pathCandidates);
    evidence.timeline.push({ phase, save: shas.save, editorTemp: shas.editorTemp, saveLevelTempQuirk: shas.saveLevelTempQuirk });
    return shas;
  };
  const runStep = (step) => {
    const run = runGsts({ hostRoot, argv: step.argv, cwd: workDir });
    evidence.steps.push({ id: step.id, group: step.group, ...summarizeRun(run) });
    return run;
  };
  const writeGuard = (step, run, expectWritten) => {
    checks.push(makeCheck(step.id + ".exit", run.ok, run.ok ? "exit 0（" + run.durationMs + "ms）" : "exit=" + run.exitCode + " " + summarizeText(run.stderr, 300), { code: "E_STEP_EXIT" }));
    if (!run.ok) {
      // 组间隔离：单组写失败不阻断后续组（exit 仍由 checks 的 fail 决定），
      // 这样一次跑能拿到「哪组真通、哪组被宿主限制卡住」的完整读数。
      return false;
    }
    if (expectWritten === "sha") {
      checks.push(makeCheck(step.id + ".written", /(?:^|\n)(?:written|candidate)=|writePerformed=true/.test(run.stdout), "stdout 含写盘确认帧", { code: "E_WRITE_NOT_PERFORMED" }));
    }
    return true;
  };

  const baseline = readTimeline("baseline");
  checks.push(makeCheck("baseline.save-sha", typeof baseline.save.sha256 === "string", baseline.save.sha256 ? "基线 Save sha=" + baseline.save.sha256.slice(0, 12) : "基线 Save sha 缺失", { code: "E_SHA_MISSING" }));

  // ---- 1. 信号 + 四条内置定义（必须先于结构体：宿主 signal id 自动分配取 occupied 最大值） ----
  if (writable) {
    const register = runStep(commands.signals.register);
    const registerOk = writeGuard(commands.signals.register, register, "sha");
    const parsedRegister = registerOk ? parseSignalRegisterOutput(register.stdout) : { ok: false, error: "写失败，跳过解析" };
    checks.push(makeCheck("signals.register.parse", parsedRegister.ok, parsedRegister.ok ? "signal=" + parsedRegister.name + " send=" + parsedRegister.sendId : parsedRegister.error, { code: "E_STDOUT_UNPARSED" }));
    const after = readTimeline("after-signals");
    if (registerOk) {
      checks.push(makeCheck("signals.register.save-changed", after.save.sha256 !== baseline.save.sha256, after.save.sha256 !== baseline.save.sha256 ? "Save sha 已变化" : "写后 Save sha 未变化（写入未生效）", { code: "E_WRITE_SHA_UNCHANGED" }));
      if (parsedRegister.ok && parsedRegister.candidateSha256) {
        checks.push(makeCheck("signals.register.sha-matches", after.save.sha256 === parsedRegister.candidateSha256, after.save.sha256 === parsedRegister.candidateSha256 ? "落盘 sha == register candidateSha256" : "落盘 sha ≠ candidateSha256", { code: "E_SHA_MISMATCH" }));
      }
    }
    if (registerOk) {
      const inspectRun = runStep(commands.signals.inspect);
      const parsedInspect = parseSignalsInspect(inspectRun.stdout);
      const signalCheck = checkSignalsInspect(parsedInspect, { name: signalNameOf(stamp), params: SIGNAL_PARAMS });
      const defsRun = runStep(commands.signals.definitions);
      const parsedDefs = defsRun.ok ? parseCompositesJson(defsRun.stdout) : { ok: false, error: "node-graphs read exit=" + defsRun.exitCode };
      const defCheck = checkBuiltinDefinitions({
        signals: parsedInspect.ok ? parsedInspect.signals : [],
        composites: parsedDefs.ok ? parsedDefs.composites : [],
      });
      const defsParseCheck = makeCheck("signals.definitions.parse", parsedDefs.ok, parsedDefs.ok ? "composites=" + parsedDefs.composites.length : parsedDefs.error, { code: "E_STDOUT_UNPARSED" });
      checks.push(...signalCheck.checks, defsParseCheck, ...defCheck.checks);
      evidence.readbacks.signals = {
        name: signalNameOf(stamp),
        inspectSource: parsedInspect.ok ? parsedInspect.source : null,
        declared: parsedInspect.ok ? parsedInspect.declared : null,
        signal: signalCheck.signal ?? null,
        compositeCount: parsedDefs.ok ? parsedDefs.composites.length : null,
        compositeNames: parsedDefs.ok ? parsedDefs.composites.map((item) => item.name) : [],
        definitionChecks: defCheck.checks,
        checks: signalCheck.checks.concat([defsParseCheck], defCheck.checks),
        failures: defCheck.failures,
      };
    }
  }

  // ---- 2. 结构体（在信号之后：结构体物化的小 id 会污染 signal 自动 id 段） ----
  if (writable) {
    const create = runStep(commands.structs.create);
    const createOk = writeGuard(commands.structs.create, create, "sha");
    const parsedCreate = createOk ? parseStructCreateOutput(create.stdout) : { ok: false, error: "写失败，跳过解析" };
    checks.push(makeCheck("structs.create.parse", parsedCreate.ok, parsedCreate.ok ? "written=" + parsedCreate.writtenPath : parsedCreate.error, { code: "E_STDOUT_UNPARSED" }));
    const after = readTimeline("after-structs");
    if (createOk) {
      checks.push(makeCheck("structs.create.save-changed", after.save.sha256 !== baseline.save.sha256, after.save.sha256 !== baseline.save.sha256 ? "Save sha 已变化：" + String(baseline.save.sha256).slice(0, 12) + " → " + String(after.save.sha256).slice(0, 12) : "写后 Save sha 未变化（写入未生效）", { code: "E_WRITE_SHA_UNCHANGED" }));
      if (parsedCreate.ok && parsedCreate.sha256) {
        checks.push(makeCheck("structs.create.sha-matches", after.save.sha256 === parsedCreate.sha256, after.save.sha256 === parsedCreate.sha256 ? "落盘 sha == structs create 报的 sha256" : "落盘 sha ≠ stdout sha256", { code: "E_SHA_MISMATCH" }));
      }
    }
    if (createOk) {
      const inspectRun = runStep(commands.structs.inspect);
      const parsedInspect = inspectRun.ok ? parseStructInspectJson(inspectRun.stdout) : { ok: false, error: "inspect exit=" + inspectRun.exitCode };
      const memberCheck = checkStructMembers(parsedInspect.ok ? parsedInspect.struct : null, structMembers);
      const listRun = runStep(commands.structs.list);
      const parsedList = listRun.ok ? parseStructsListJson(listRun.stdout) : { ok: false, error: "list exit=" + listRun.exitCode };
      const listHit = parsedList.ok ? parsedList.structs.find((item) => item.name === structNameOf(stamp)) ?? null : null;
      const listCheck = makeCheck("structs.list.contains", Boolean(listHit), listHit ? "structs list 含 " + structNameOf(stamp) : "structs list 缺 " + structNameOf(stamp), { code: "E_STRUCT_READBACK_MISSING" });
      checks.push(...memberCheck.checks, listCheck);
      evidence.readbacks.structs = {
        name: structNameOf(stamp),
        members: structMembers,
        membersOverridden: structMembersOverridden,
        dictGap,
        inspect: parsedInspect.ok ? parsedInspect.struct : null,
        listCount: parsedList.ok ? parsedList.structs.length : null,
        checks: memberCheck.checks.concat([listCheck]),
      };
    }
  }

  // ---- 3. 关卡变量 ----
  if (writable) {
    const create = runStep(commands.levelVariables.create);
    const createOk = writeGuard(commands.levelVariables.create, create, "sha");
    const parsedCreate = createOk ? parseLevelVariableCreateOutput(create.stdout) : { ok: false, error: "写失败，跳过解析" };
    checks.push(makeCheck("level-variables.create.parse", parsedCreate.ok, parsedCreate.ok ? "name=" + parsedCreate.name + " writePerformed=" + parsedCreate.writePerformed : parsedCreate.error, { code: "E_STDOUT_UNPARSED" }));
    if (createOk && parsedCreate.ok) {
      checks.push(makeCheck("level-variables.create.write-performed", parsedCreate.writePerformed, parsedCreate.writePerformed ? "writePerformed=true" : "writePerformed=false", { code: "E_WRITE_NOT_PERFORMED" }));
    }
    const after = readTimeline("after-level-variables");
    if (createOk) {
      checks.push(makeCheck("level-variables.create.save-changed", after.save.sha256 !== baseline.save.sha256, after.save.sha256 !== baseline.save.sha256 ? "Save sha 已变化" : "写后 Save sha 未变化（写入未生效）", { code: "E_WRITE_SHA_UNCHANGED" }));
      if (parsedCreate.ok && parsedCreate.candidateSha256) {
        checks.push(makeCheck("level-variables.create.sha-matches", after.save.sha256 === parsedCreate.candidateSha256, after.save.sha256 === parsedCreate.candidateSha256 ? "落盘 sha == candidateSha256" : "落盘 sha ≠ candidateSha256", { code: "E_SHA_MISMATCH" }));
      }
      const listRun = runStep(commands.levelVariables.list);
      const parsedList = listRun.ok ? parseLevelVariablesJson(listRun.stdout) : { ok: false, error: "list exit=" + listRun.exitCode };
      const valueCheck = checkLevelVariable(parsedList.ok ? parsedList.variables : []);
      checks.push(...valueCheck.checks);
      evidence.readbacks.levelVariables = {
        name: LEVEL_VARIABLE.name,
        variables: parsedList.ok ? parsedList.variables : null,
        checks: valueCheck.checks,
      };
    }
  }

  // ---- 4. 自定义变量 ----
  if (writable) {
    const writeRun = runStep(commands.customVariables.write);
    const writeOk = writeGuard(commands.customVariables.write, writeRun, "sha");
    const parsedWrite = writeOk ? parseCustomVariablesWriteOutput(writeRun.stdout) : { ok: false, error: "写失败，跳过解析" };
    checks.push(makeCheck("custom-variables.write.parse", parsedWrite.ok, parsedWrite.ok ? "written=" + parsedWrite.writtenPath + " operations=" + parsedWrite.operations + " changed=" + parsedWrite.changed : parsedWrite.error, { code: "E_STDOUT_UNPARSED" }));
    const after = readTimeline("after-custom-variables");
    if (writeOk) {
      checks.push(makeCheck("custom-variables.write.save-changed", after.save.sha256 !== baseline.save.sha256, after.save.sha256 !== baseline.save.sha256 ? "Save sha 已变化" : "写后 Save sha 未变化（写入未生效）", { code: "E_WRITE_SHA_UNCHANGED" }));
      checks.push(makeCheck("custom-variables.write.changed", Boolean(parsedWrite.ok) && parsedWrite.changed > 0, parsedWrite.ok ? "changed=" + parsedWrite.changed : "无法解析 changed", { code: "E_WRITE_SHA_UNCHANGED" }));
      const listRun = runStep(commands.customVariables.list);
      const parsedList = listRun.ok ? parseCustomVariablesJson(listRun.stdout) : { ok: false, error: "list exit=" + listRun.exitCode };
      const valueCheck = checkCustomVariables(parsedList.ok ? parsedList.variables : []);
      checks.push(...valueCheck.checks);
      evidence.readbacks.customVariables = {
        entityId: parsedList.ok ? parsedList.entityId : null,
        variables: parsedList.ok ? parsedList.variables : null,
        checks: valueCheck.checks,
      };
    }
  }

  // ---- 4.5 真实负例（只读，不写该图）：1073741827 的 kit_state/zaowu_probe 缺 client-script 内置定义 ----
  if (!args.noNegative) {
    const negativeMapId = args.negativeMapId;
    evidence.negative = [];
    const negInspectRun = runGsts({ hostRoot, argv: ["--config", configPath, "assets:signals", "inspect", "--map-id", String(negativeMapId)], cwd: workDir });
    evidence.steps.push({ id: "negative.signals.inspect", ...summarizeRun(negInspectRun) });
    const negDefsRun = runGsts({ hostRoot, argv: ["--config", configPath, "assets:node-graphs", "read", "--map-id", String(negativeMapId), "--json"], cwd: workDir });
    evidence.steps.push({ id: "negative.signals.definitions", ...summarizeRun(negDefsRun) });
    const negInspect = parseSignalsInspect(negInspectRun.stdout);
    const negDefs = negDefsRun.ok ? parseCompositesJson(negDefsRun.stdout) : { ok: false, error: "node-graphs read exit=" + negDefsRun.exitCode };
    const negGate = checkBuiltinDefinitions({ signals: negInspect.ok ? negInspect.signals : [], composites: negDefs.ok ? negDefs.composites : [] });
    const missingClientScript = (negInspect.ok ? negInspect.signals : []).filter((item) => !item.clientScriptId).map((item) => item.name);
    const redForRightReason =
      negInspectRun.ok &&
      negDefsRun.ok &&
      negInspect.ok &&
      missingClientScript.length > 0 &&
      negGate.failures.some((failure) => failure.code === "E_SIGNAL_DEFINITION_MISSING" && String(failure.id).includes(".def.clientScript"));
    const detail = "mapId=" + negativeMapId + " clientScript=(none) 的信号=[" + missingClientScript.join(",") + "]；checker failures=" + negGate.failures.length;
    evidence.negative.push({ id: "signal-missing-client-script", kind: "real-readonly", mapId: negativeMapId, expected: "E_SIGNAL_DEFINITION_MISSING", pass: redForRightReason, detail });
    evidence.readbacks.negative = { negativeMapId, missingClientScript, checkerOk: negGate.ok, failures: negGate.failures };
    checks.push(makeCheck("negative.signal-missing-client-script", redForRightReason, redForRightReason ? "真实负例按指定 code 红：" + detail : "真实负例未按指定 code 红（checker 可能失明）：" + detail, { code: "E_SIGNAL_DEFINITION_MISSING" }));
  }

  // ---- 5. resync 收口 + Save/Temp 同源 ----
  const beforeResync = readTimeline("before-resync");
  const resyncStep = { id: "maps.resync", group: "map", argv: buildResyncArgv({ mapId, configPath }) };
  const resyncRun = runStep(resyncStep);
  checks.push(makeCheck("maps.resync.exit", resyncRun.ok, resyncRun.ok ? "maps:resync exit 0（" + resyncRun.durationMs + "ms）" : "maps:resync exit=" + resyncRun.exitCode + " " + summarizeText(resyncRun.stderr, 300), { code: "E_STEP_EXIT" }));
  const final = readTimeline("after-resync");
  checks.push(makeCheck("resync.save-sha", typeof final.save.sha256 === "string", final.save.sha256 ? "最终 Save sha=" + final.save.sha256 : "最终 Save sha 缺失", { code: "E_SHA_MISSING" }));
  checks.push(makeCheck("resync.temp-exists", final.editorTemp.exists, final.editorTemp.exists ? "编辑器 Temp 存在：" + final.editorTemp.bytes + "B" : "编辑器 Temp 缺失：" + final.editorTemp.path, { code: "E_TEMP_MISSING" }));
  checks.push(makeCheck("resync.temp-matches-save", Boolean(final.save.sha256) && final.editorTemp.sha256 === final.save.sha256, final.editorTemp.sha256 === final.save.sha256 ? "Save/Temp 同源 sha=" + final.save.sha256.slice(0, 12) : "Save/Temp sha 不同：" + String(final.editorTemp.sha256).slice(0, 12) + " vs " + String(final.save.sha256).slice(0, 12), { code: "E_TEMP_SAVE_MISMATCH" }));
  checks.push(makeCheck("resync.save-unchanged", Boolean(beforeResync.save.sha256) && final.save.sha256 === beforeResync.save.sha256, final.save.sha256 === beforeResync.save.sha256 ? "resync 不改写 Save" : "resync 改写了 Save sha（不应发生）", { code: "E_SHA_MISMATCH" }));

  // ---- 6. cleanup / keep ----
  const shouldCleanup = args.mapId === undefined && !args.keep;
  if (shouldCleanup) {
    let cleanup;
    try {
      cleanup = removeTempMap({ saveLevelDir: locations.saveLevelDir, mapId, name: mapName });
    } catch (error) {
      cleanup = { status: "failed", error: String(error && error.message ? error.message : error) };
    }
    evidence.cleanup = cleanup;
    checks.push(makeCheck("cleanup.removed", cleanup.status !== "failed", cleanup.status !== "failed" ? "删除完成：" + cleanup.status + "（" + cleanup.removed.length + " 项）" : "删除失败：" + cleanup.error, { code: "E_CLEANUP_FAILED" }));
    const list = runGsts({ hostRoot, argv: buildListArgv({ configPath }), cwd: workDir });
    evidence.steps.push({ id: "maps.list.after-cleanup", ...summarizeRun(list) });
    const parsed = parseMapsList(list.stdout);
    const lingering = parsed.ok ? Boolean(findMapEntry(parsed.maps, mapId)) : true;
    checks.push(makeCheck("cleanup.not-listed", parsed.ok && !lingering, lingering ? "maps 列表仍含已删 mapId" : "maps 列表已不含已删 mapId", { code: "E_CLEANUP_FAILED" }));
  } else {
    const reused = args.mapId !== undefined;
    evidence.cleanup = {
      status: reused ? "reused" : "kept",
      mapId,
      name: mapName,
      note: reused
        ? "复用 --map-id 传入的临时图，本脚本不删除（删除用 verify-map.mjs --delete-map-id <id> --confirm-name <name>）"
        : "临时图保留给编辑器核验（U-L1-01）；核验后跑 verify-map.mjs --delete-map-id " + mapId + " --confirm-name " + mapName,
      editorCheck: {
        step: "打开千星编辑器 → 地图列表应出现「" + mapName + "」→ 打开后查：结构体 " + structNameOf(stamp) + "（3 成员）、信号 " + signalNameOf(stamp) + "（2 参数 + 四条内置定义）、关卡变量 gf_int=7、关卡实体自定义变量 gf_wave/gf_label/gf_flag",
        expect: "列表可见 + 四类资产在编辑器各自面板可见且值一致；Save 与 Temp sha 相同（见 evidence.timeline after-resync）",
        failIf: "列表看不到（先查 Temp/<id>.gil）、结构体成员/字典类型不符、信号缺「发送客户端脚本信号」、变量值不符、编辑器打开报错",
      },
    };
    checks.push(makeCheck("cleanup." + (reused ? "reused" : "kept"), true, reused ? "复用图不删除" : "按 --keep 保留临时图 " + mapId));
  }

  // 契约 §2：失败 code 全部归一（单测 remapCheckCodes 保证落在 CONTRACT_CODES 内）
  let normalized = remapCheckCodes(checks);
  for (const item of normalized) {
    if (!item || item.code !== "E_WRITE_SHA_UNCHANGED" || item.status !== "fail") continue;
    const group = String(item.id).split(".")[0];
    if (isUnchangedExpected(args.expectUnchanged, group) || isUnchangedExpected(args.expectUnchanged, String(item.id))) {
      item.status = "skipped";
      item.detail = (item.detail || "") + "（--expect-unchanged 显式声明：幂等例外）";
    }
  }
  if (evidence.cleanup && (evidence.cleanup.status === "kept" || evidence.cleanup.status === "reused")) {
    for (const item of normalized) {
      if (item && String(item.id).startsWith("cleanup.")) {
        item.status = "skipped";
        item.detail = (item.detail || "") + "（" + (evidence.cleanup.status === "kept" ? "--keep" : "复用 --map-id") + "：契约允许 skipped 而非红）";
      }
    }
  }
  evidence.groupOrder = ["signals", "structs", "level-variables", "custom-variables"];
  evidence.groupOrderReason = "signals 先于 structs：宿主 assignSignalIds 取 occupied 最大值，结构体物化的小 id 会把信号自动 id 推到 10/11/12（非 0x60000000 段）；ADR 装配顺序 map→signals→world 同向";
  evidence.map.structMembers = structMembers;
  evidence.map.structMembersOverridden = structMembersOverridden;
  evidence.map.saveGil = pathCandidates.saveNested;
  evidence.map.tempGil = pathCandidates.editorTemp;
  evidence.map.saveShaBefore = baseline.save.sha256;
  evidence.map.saveShaAfter = final.save.sha256;
  evidence.map.tempShaAfterResync = final.editorTemp.sha256;
  evidence.map.resyncOk = Boolean(final.save.sha256) && final.save.sha256 === final.editorTemp.sha256;
  evidence.checks = normalized;
  evidence.ok = evaluateChecks(normalized).ok;
  return { exitCode: evidence.ok ? 0 : 1, evidence, outDir };
}

export async function runVerifyResources({ argv = [], env = process.env, cwd = process.cwd() } = {}) {
  let args;
  try {
    args = parseResourceArgs(argv);
  } catch (error) {
    const lines = ["参数错误：" + (error && error.message ? error.message : String(error))];
    console.error(lines[0]);
    return { exitCode: 2, lines, evidence: null };
  }
  if (args.help) {
    console.log(USAGE);
    return { exitCode: 0, lines: [USAGE], evidence: null };
  }
  let compileReport = null;
  if (args.compileEvidence) {
    try {
      compileReport = JSON.parse(readFileSync(path.resolve(args.compileEvidence), "utf8"));
    } catch (error) {
      const lines = ["环境错误：--compile-evidence 读取失败：" + (error && error.message ? error.message : String(error))];
      console.error(lines[0]);
      return { exitCode: 2, lines, evidence: null };
    }
  }
  const stamp = args.stamp ?? stampNow();
  const outDir = path.resolve(args.out || path.join(DEFAULT_OUT_ROOT, stamp));
  const hostTry = tryResolveHost({ hostArg: args.host, env, projectRoot: cwd });
  let locations = null;
  let locationsError = null;
  try {
    locations = resolveSaveLocations({ saveLevelDirArg: args.saveLevelDir, playerIdArg: args.playerId, env });
  } catch (error) {
    locationsError = String(error && error.message ? error.message : error);
  }
  const ctx = {
    host: hostTry.ok ? { root: hostTry.root, source: hostTry.source, commit: hostCommitOf(hostTry.root) } : null,
    hostError: hostTry.ok ? null : hostTry.message,
    locations,
    locationsError,
    outDir,
  };

  if (args.dryRun) {
    const predicted = args.mapId !== undefined ? args.mapId : locations ? nextMapIdFromIds(scanMapIds(locations.saveLevelDir) || []) : FIRST_MAP_ID;
    const configPath = path.join(outDir, "gsts.l1.config.mjs");
    const resourcePlan = buildResourcePlan({ mapId: predicted, configPath, stamp, entityId: args.entity, members: args.structMembers && args.structMembers.length ? args.structMembers : STRUCT_MEMBERS });
    let plan = { ...resourcePlan, name: tempMapName(stamp), mapId: predicted };
    const steps = [];
    if (args.mapId === undefined) {
      const mapPlan = buildMapPlan({ name: tempMapName(stamp), predictedMapId: predicted, configPath, saveLevelDir: locations ? locations.saveLevelDir : path.join(cwd, "Beyond_Local_Save_Level") });
      for (const mapStep of mapPlan.steps) {
        if (mapStep.id === "cleanup.delete") continue;
        steps.push({ id: mapStep.id, kind: mapStep.kind, argv: mapStep.argv, purpose: mapStep.purpose, phase: "map" });
      }
    }
    for (const step of resourcePlan.steps) steps.push({ ...step, phase: "resources" });
    plan = { ...plan, steps };
    if (args.json) {
      console.log(JSON.stringify({ ...plan, host: ctx.host, hostError: ctx.hostError, saveLevelDir: locations ? locations.saveLevelDir : null, locationsError }, null, 2));
    } else {
      console.log(resourcePrintPlan(plan, args, ctx).join("\n"));
    }
    return { exitCode: 0, plan, evidence: null };
  }

  if (!hostTry.ok) {
    const lines = ["环境错误：宿主未解析。" + hostTry.message];
    console.error(lines[0]);
    return { exitCode: 2, lines, evidence: null };
  }
  if (!locations) {
    const lines = ["环境错误：" + locationsError];
    console.error(lines[0]);
    return { exitCode: 2, lines, evidence: null };
  }
  const hostRoot = hostTry.root;
  const workDir = path.join(outDir, "work");
  mkdirSync(workDir, { recursive: true });
  const baseCtx = { hostRoot, hostSource: hostTry.source, locations, commit: hostCommitOf(hostRoot), outDir, workDir };
  const result = await runResourceFlow(args, baseCtx);
  let compilePayload = {
    requested: false,
    skipped: true,
    reason: "E_COMPILE_FAKE_GREEN 由 F1c（build --compile exit 1）覆盖；可传 --compile-evidence <build-report.json> 复跑判据",
  };
  if (compileReport) {
    const compileCheck = checkCompileContract(compileReport);
    result.evidence.checks.push(...compileCheck.checks);
    compilePayload = {
      source: relPath(cwd, path.resolve(args.compileEvidence)),
      requested: Boolean(compileReport.compile && compileReport.compile.requested === true),
      exitCode: Number.isInteger(compileReport.exitCode) ? compileReport.exitCode : null,
      validated: (compileReport.compile && compileReport.compile.validated) || null,
      ok: compileCheck.ok,
    };
  }
  result.evidence.compile = compilePayload;
  result.evidence.ok = evaluateChecks(result.evidence.checks).ok;
  result.exitCode = result.evidence.ok ? 0 : 1;
  const contract = buildContractEvidence({
    generatedAt: result.evidence.generatedAt,
    hostCommit: result.evidence.host.commit,
    evidence: result.evidence,
    compile: compilePayload,
  });
  result.evidence.contract = contract;
  const evidenceFile = writeJsonFile(path.join(outDir, "resources-evidence.json"), result.evidence);
  result.evidence.evidencePath = relPath(cwd, evidenceFile);
  const contractFile = writeJsonFile(path.join(outDir, "L1-EVIDENCE.json"), contract);
  contract.evidencePath = relPath(cwd, contractFile);
  result.evidence.contractEvidencePath = contract.evidencePath;
  if (args.record) {
    const recordDir = path.resolve(args.record);
    const recordFile = path.join(recordDir, "L1-RESOURCES-EVIDENCE.json");
    result.evidence.recordPath = relPath(cwd, recordFile);
    const portableRules = { hostRoot, cwd, saveLevelDir: locations.saveLevelDir };
    writeJsonFile(recordFile, makePortableEvidence(result.evidence, portableRules));
    writeJsonFile(path.join(recordDir, "L1-EVIDENCE.json"), makePortableEvidence(contract, portableRules));
  }
  const lines = printResourceRun(result, args);
  lines.push("  证据=" + relPath(cwd, evidenceFile) + "；契约证据=" + contract.evidencePath + (args.record ? "；入库=" + relPath(cwd, path.resolve(args.record)) : ""));
  if (args.json) console.log(JSON.stringify(result.evidence, null, 2));
  else console.log(lines.join("\n"));
  return { exitCode: result.exitCode, evidence: result.evidence, lines };
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  runVerifyResources({ argv: process.argv.slice(2) }).then(
    (result) => process.exit(result.exitCode),
    (error) => {
      process.stderr.write("verify-resources: " + (error && error.message ? error.message : String(error)) + "\n");
      process.exit(1);
    },
  );
}

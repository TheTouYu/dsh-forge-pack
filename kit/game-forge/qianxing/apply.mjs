// qianxing/apply.mjs — 千星装配执行器（fail-closed、逐步回读、备份回滚、证据落盘）
//
// 输入：plan.mjs 产出的 plan（纯数据）+ 蓝图（只读）+ 显式执行参数。
// 输出：qianxing/out/apply-<ts>/ 证据目录 + 结果对象；不修改 plan/蓝图/宿主源码。
//
// 执行规则（与 docs/QIANXING-ASSEMBLY.md 第 4 节一致）：
// 1) 只执行 supported:true 的步骤；supported:false 且 blocking:true 在动手前拒绝；
// 2) 每个写步骤前做前置断言（宿主已构建、地图存在、游戏未运行可选、源 sha 锁定、备份目录可写）；
// 3) 每步执行后跑 step.readback 的 command + expect，回读不符即停手；
// 4) 第一个 blocking 失败即停，证据保留，可 --resume <planHash>；
// 5) --dry-run 只列步骤表，不写盘、不调宿主。

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { ensureHostLink } from "./host/bootstrap.mjs";
import { PLAN_KIND, STAGE_ORDER } from "./plan.mjs";
import {
  detectHostConfig,
  extractCreatedMapId,
  probeGameRunning,
  resolveHostTarget,
  resolvePlaceholders,
  runCommand,
  sha256File,
  truncateText,
} from "./adapters/host.mjs";

export const APPLY_SCHEMA_VERSION = 1;
export const APPLY_KIND = "qianxing-assembly-apply";
export const APPLY_DIR_PREFIX = "apply-";
export const DEFAULT_STEP_TIMEOUT_MS = 180000;

const NL = String.fromCharCode(10);
const SIGNAL_PREFIX = "resources.signal.";
const VARIABLE_PREFIX = "resources.levelVariable.";

function usageError(message, exitCode = 2) {
  return Object.assign(new Error(message), { exitCode: exitCode });
}

function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch (error) {
    return false;
  }
}

function isDir(dir) {
  try {
    return statSync(dir).isDirectory();
  } catch (error) {
    return false;
  }
}

function pad(number) {
  return String(number).padStart(2, "0");
}

export function nowStamp(date = new Date()) {
  return (
    String(date.getFullYear()) +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    "-" +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + NL);
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return null;
  }
}

function safeId(id) {
  let out = "";
  for (const ch of String(id)) out += /[A-Za-z0-9._-]/.test(ch) ? ch : "_";
  return out || "step";
}

export function normalizeStages(value) {
  if (value === undefined || value === null || value === "") return null;
  const list = (Array.isArray(value) ? value : String(value).split(","))
    .map((item) => item.trim())
    .filter(Boolean);
  const unknown = list.filter((stage) => !STAGE_ORDER.includes(stage));
  if (unknown.length > 0) {
    throw usageError("未知阶段：" + unknown.join(", ") + "（可选：" + STAGE_ORDER.join(", ") + "）");
  }
  return new Set(list);
}

function valuesOf(ctx) {
  return {
    hostBin: ctx.host.bin,
    hostConfig: ctx.hostConfig,
    outDir: ctx.outDir,
    hostProject: ctx.hostProject,
    gil: ctx.gil,
    mapId: ctx.mapId,
    createdMapId: ctx.createdMapId,
  };
}

function createEvidenceDir(outDir, requestedTs) {
  mkdirSync(outDir, { recursive: true });
  const base = requestedTs ? String(requestedTs) : nowStamp();
  let ts = base;
  let suffix = 1;
  let dir = path.join(outDir, APPLY_DIR_PREFIX + ts);
  while (existsSync(dir)) {
    suffix += 1;
    ts = base + "-" + suffix;
    dir = path.join(outDir, APPLY_DIR_PREFIX + ts);
  }
  const stepsDir = path.join(dir, "steps");
  mkdirSync(stepsDir, { recursive: true });
  return { ts: ts, dir: dir, stepsDir: stepsDir };
}

function findArrayForKey(value, keys, depth = 0) {
  if (!value || typeof value !== "object" || depth > 6) return null;
  if (!Array.isArray(value)) {
    for (const key of keys) {
      if (Array.isArray(value[key])) return value[key];
    }
    for (const item of Object.values(value)) {
      const found = findArrayForKey(item, keys, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

export function parseMountSurvey(text) {
  const survey = { graphs: new Set(), entity: new Map(), def: new Map(), unmounted: new Set() };
  let section = null;
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("== node graphs")) { section = "graphs"; continue; }
    if (line.startsWith("== definitions")) { section = "defs"; continue; }
    if (line.startsWith("== entities")) { section = "entities"; continue; }
    if (line.startsWith("== graphs not mounted")) { section = "unmounted"; continue; }
    if (section === "unmounted") {
      const m = /^graph=(\d+)/.exec(line);
      if (m) survey.unmounted.add(Number(m[1]));
      continue;
    }
    if (section === "graphs") {
      const g = /^graph=(\d+)/.exec(line);
      if (g) survey.graphs.add(Number(g[1]));
      continue;
    }
    const m = /^target=(\d+) kind=(entity|def) graphs=(.*)$/.exec(line);
    if (!m) continue;
    const ids = m[3] === "(none)" ? [] : m[3].split(",").map((value) => Number(value.trim())).filter((value) => Number.isSafeInteger(value) && value > 0);
    if (m[2] === "entity") survey.entity.set(Number(m[1]), ids);
    else survey.def.set(Number(m[1]), ids);
  }
  return survey;
}

/**
 * 挂载覆盖判定（纯函数，L2-F3 与 verify.mountCoverage 共用同一口径）。
 * 口径来源：ADR-0005 / F-20261204-03 —— 执行层只有 kind=entity；
 * def 层只写组件定义模板，场景不执行（只 def 命中必须判红，不能算通过）。
 * @param {{mounts: Array<{graphRef:string, graphId:number, targetId:number, layer:string}>, survey: ReturnType<typeof parseMountSurvey>}} input
 * @returns {{ok: boolean, okList: string[], problems: string[]}}
 */
export function mountCoverageOf({ mounts, survey }) {
  const list = Array.isArray(mounts) ? mounts : [];
  const entityGraphs = (id) => (survey && survey.entity ? survey.entity.get(Number(id)) : null) ?? [];
  const defGraphs = (id) => (survey && survey.def ? survey.def.get(Number(id)) : null) ?? [];
  const problems = [];
  const ok = [];
  for (const item of list) {
    const gid = Number(item.graphId);
    const tid = Number(item.targetId);
    if (item.layer === "def") {
      if (defGraphs(tid).includes(gid)) ok.push(item.graphRef + "@def:" + tid);
      else if (survey && survey.unmounted && survey.unmounted.has(gid)) problems.push(item.graphRef + "@def:" + tid + "（图未挂载任何对象）");
      else problems.push(item.graphRef + "@def:" + tid + "（def 行缺该图）");
      continue;
    }
    if (entityGraphs(tid).includes(gid)) {
      ok.push(item.graphRef + "@" + tid);
      continue;
    }
    if (defGraphs(tid).includes(gid)) problems.push(item.graphRef + "@" + tid + "（仅 def 层，场景不执行）");
    else if (survey && survey.unmounted && survey.unmounted.has(gid)) problems.push(item.graphRef + "@" + tid + "（图未挂载任何对象）");
    else problems.push(item.graphRef + "@" + tid + "（entity 行缺该图）");
  }
  return { ok: problems.length === 0, okList: ok, problems };
}

function resolveStepBindings(step, ctx) {
  const values = {};
  for (const [placeholder, key] of Object.entries(step.bind ?? {})) {
    const value = ctx.symbols.get(key);
    if (value !== undefined && value !== null) values[placeholder] = String(value);
  }
  return values;
}

function numberAfterToken(text, token) {
  const source = String(text ?? "");
  const index = source.indexOf(token);
  if (index < 0) return null;
  let cursor = index + token.length;
  let digits = "";
  while (cursor < source.length && /[0-9]/.test(source[cursor])) {
    digits += source[cursor];
    cursor += 1;
  }
  return digits ? Number(digits) : null;
}

/** 从 create/register 的 JSON（或文本）里取宿主分配的 id，回填后续步骤的 bind 占位符。 */
function captureProduced(step, run) {
  const produces = step.produces;
  if (!produces || !produces.from) return null;
  const json = run.parsed?.json ?? {};
  let id = null;
  if (produces.from === "container") id = Number(json.childId ?? json.containerId);
  else if (produces.from === "control") id = Number(json.newId);
  else if (produces.from === "script") id = Number(json.entry?.guid ?? json.guid);
  if (!Number.isSafeInteger(id) || id <= 0) {
    const token = produces.from === "container" ? "childId=" : produces.from === "control" ? "newId=" : "guid:";
    id = numberAfterToken(run.stdout, token);
  }
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return {
    id: id,
    from: produces.from,
    containerId: json.containerId !== undefined ? Number(json.containerId) : null,
  };
}

function findResumeDir(outDir, planHash) {
  if (!existsSync(outDir)) return null;
  const names = readdirSync(outDir)
    .filter((name) => name.startsWith(APPLY_DIR_PREFIX) && isDir(path.join(outDir, name)))
    .sort()
    .reverse();
  for (const name of names) {
    const dir = path.join(outDir, name);
    const evidence = readJson(path.join(dir, "evidence.json"));
    if (evidence && evidence.planHash === planHash) return { dir: dir, evidence: evidence };
  }
  return null;
}

function resolveApplyDir(outDir, ts) {
  if (!existsSync(outDir)) return null;
  if (ts) {
    if (ts.includes("/") || ts.includes("..") || ts.split(path.sep).length > 1) return null;
    const name = ts.startsWith(APPLY_DIR_PREFIX) ? ts : APPLY_DIR_PREFIX + ts;
    const dir = path.join(outDir, name);
    return isDir(dir) ? dir : null;
  }
  const names = readdirSync(outDir)
    .filter((name) => name.startsWith(APPLY_DIR_PREFIX) && isDir(path.join(outDir, name)))
    .sort();
  if (names.length === 0) return null;
  return path.join(outDir, names[names.length - 1]);
}

/** gsts 全局 -c 必须在子命令之前；命令已带 -c/--config 时不重复注入。 */
export function withGstsConfigArg(argv, configPath) {
  const list = Array.isArray(argv) ? argv.map(String) : [];
  if (list.length === 0 || list[0] !== "gsts") return list;
  const hasConfig = list.some((arg) => arg === "-c" || arg === "--config" || String(arg).startsWith("--config="));
  if (hasConfig) return list;
  return ["gsts", "-c", String(configPath), ...list.slice(1)];
}

/**
 * 信号注册（assets:signals register --write）会把信号源码抽取到 <configDir>/src/resources/signals.ts。
 * 必须钉到产物工程自己的 gsts.config.ts：否则 toSpawn 会注入宿主根的 gsts.config.ts，
 * 抽出物落到**宿主仓库 src/resources/signals.ts**（2026-12-07 实测，覆盖了宿主本地生成文件）。
 */
export function projectConfigForStep(step, ctx) {
  if (!step || typeof step.id !== "string" || !step.id.startsWith("resources.signal.")) return null;
  if (!ctx || !ctx.hostProject) return null;
  const configPath = path.join(ctx.hostProject, "gsts.config.ts");
  return isFile(configPath) ? configPath : null;
}

export function cwdFor(step, ctx) {
  // 编译/注入依赖外部工程三件套（package.json/tsconfig/node_modules），以产物根目录为 cwd
  if (step.stage === "compile" || step.stage === "inject") return ctx.outDir;
  // assets:signals register 会把信号定义抽取（extract）到 <cwd>/src/resources/signals.ts。
  // 以仓库根为 cwd 会在仓库里留下 src/（实测 2026-12-04）；指向产物工程则写进
  // host-project/src/resources/signals.ts——宿主对已存在且带 @gsts:signals 头的文件是
  // 幂等更新，不带头的文件明确 skipped-existing，不会覆盖别人的源码。
  if (step.stage === "resources" && typeof step.id === "string" && step.id.startsWith("resources.signal.")) {
    const projectDir = path.join(ctx.outDir, "host-project");
    if (existsSync(projectDir)) return projectDir;
  }
  return ctx.gameDir;
}

function readbackKind(argv) {
  if (argv[0] === "sha256sum") return "sha256";
  if (argv[0] === "node") return "node-eval";
  if (argv[1] === "maps") return "maps";
  if (argv[1] === "maps:resync") return "resync-text";
  if (argv[1] === "assets:ui" && argv[2] === "container" && argv[3] === "discover") return "ui-roots";
  if (argv[1] === "assets:signals" && argv[2] === "inspect") return "signals";
  if (argv[1] === "assets:level-variables" && argv[2] === "list") return "level-variables";
  if (argv[1] === "assets:node-graphs" && argv[2] === "read") return "node-graphs";
  if (argv[1] === "assets:ui" && argv[2] === "list") return "ui-list";
  if (argv[1] === "assets:scripts" && argv[2] === "list") return "scripts-list";
  if (argv[1] === "assets:scripts" && argv[2] === "mounts") return "scripts-mounts";
  if (argv[1] === "assets:mounts") return "mounts";
  // M8 三批接入（world / resources / bindings）：按命令头 + 子命令判 kind
  if (argv[1] === "assets:entities") return "entities";
  if (argv[1] === "assets:resources" && argv[2] === "list") return "resources-list";
  if (argv[1] === "assets:terrain" && argv[2] === "list") return "terrain";
  if (argv[1] === "assets:achievements" && argv[2] === "list") return "achievements-text";
  if (argv[1] === "assets:factions" && argv[2] === "get") return "faction-get";
  if (argv[1] === "assets:structs" && argv[2] === "list") return "structs";
  if (argv[1] === "assets:global-timers" && argv[2] === "list") return "global-timers";
  if (argv[1] === "assets:custom-variables") return "custom-variables";
  if (argv[1] === "assets:skill-config" && argv[2] === "list") return "skill-configs";
  if (argv[1] === "assets:unit-status" && argv[2] === "list") return "unit-statuses";
  if (argv[1] === "assets:skill-variables" && argv[2] === "list") return "skill-variables";
  return "unknown";
}

function blueprintSignal(ctx, name) {
  const list = Array.isArray(ctx.blueprint?.resources?.signals) ? ctx.blueprint.resources.signals : [];
  return list.find((item) => item && item.name === name) ?? null;
}

function splitCriteria(expect) {
  return String(expect ?? "")
    .split("且")
    .map((item) => item.trim())
    .filter(Boolean);
}

function evaluateReadback(command, item, run, step, ctx, preStepSha, bindings, produced) {
  const kind = readbackKind(command);
  const meta = step.meta ?? {};
  const criteria = splitCriteria(item.expect);
  const base = {
    statement: item.expect ?? "(无 expect 文本)",
    criteria: criteria,
    status: "unverified",
    verified: [],
    unverified: [String(item.expect ?? "(无 expect 文本)")],
    detail: "无自动断言（读回命令退出码 0），expect 仅作记录",
  };
  const fail = (detail, verified = []) => ({ ...base, status: "fail", detail: detail, verified: verified, unverified: [] });
  const pass = (detail, verified, unverified = []) => ({ ...base, status: "pass", detail: detail, verified: verified, unverified: unverified });
  const partial = (detail, verified, unverified) => ({ ...base, status: "partial", detail: detail, verified: verified, unverified: unverified });
  const stdout = String(run.stdout ?? "");

  if (kind === "maps") {
    if (step.id === "map.reuse") {
      if (ctx.mapId === null || ctx.mapId === undefined) return fail("plan 未给出 mapId");
      if (!stdout.includes(String(ctx.mapId))) return fail("地图列表未包含 mapId=" + ctx.mapId);
      return partial("列表包含 mapId=" + ctx.mapId, ["列表包含 mapId=" + ctx.mapId], ["Temp 已同步（需编辑器/真机核验）"]);
    }
    if (step.id === "map.create") {
      if (ctx.plan.map?.name && !stdout.includes(String(ctx.plan.map.name))) return fail("地图列表未包含新地图名：" + ctx.plan.map.name);
      if (ctx.createdMapId && !stdout.includes(String(ctx.createdMapId))) return fail("地图列表未包含新建 mapId=" + ctx.createdMapId);
      return partial("列表包含新地图", ["名称/ID 已在列表"], ["Temp 已同步（需编辑器/真机核验）"]);
    }
    return { ...base, detail: "该步骤没有地图列表断言" };
  }

  if (kind === "ui-roots" || (kind === "ui-list" && (step.id === "map.roots" || step.id === "map.init"))) {
    const missing = ["ClientUIRootHierarchyRoot", "ClientUIPrototypeHierarchyRoot"].filter((name) => !stdout.includes(name));
    if (missing.length > 0) return fail("缺少根记录：" + missing.join(", "));
    if (step.id === "map.init") {
      return partial("两个 ClientUI 根存在", ["ClientUIRootHierarchyRoot 存在", "ClientUIPrototypeHierarchyRoot 存在"], [
        "maps:init 二次 dry-run netChange=false（需再跑一次宿主确认）",
      ]);
    }
    return pass("两个 ClientUI 根存在", ["ClientUIRootHierarchyRoot 存在", "ClientUIPrototypeHierarchyRoot 存在"]);
  }

  if (kind === "resync-text") {
    // 编辑器地图列表 = Temp/<id>.gil + .gip 注册；resync 输出必须点名这张图并给出 temp 路径。
    const meta = step.meta ?? {};
    const mapId = Number(meta.mapId) || ctx.createdMapId || ctx.mapId;
    const hasId = mapId ? stdout.includes("resynced map " + mapId) : /resynced map \d+/.test(stdout);
    const hasTemp = /temp=/.test(stdout);
    if (!hasId) return fail("输出不含 resynced map " + (mapId || "<id>") + "：" + stdout.slice(0, 120));
    if (!hasTemp) return fail("输出不含 temp=（Temp 未刷新）：" + stdout.slice(0, 120));
    return pass("resync 成功（resynced map + temp 路径）", ["resynced map " + (mapId || ""), "temp= 已刷新"]);
  }

  if (kind === "signals") {
    const name = step.id.startsWith(SIGNAL_PREFIX) ? step.id.slice(SIGNAL_PREFIX.length) : null;
    if (!name) return { ...base, detail: "步骤 id 不含信号名" };
    const list = findArrayForKey(run.parsed?.json, ["signals"]);
    let entry = Array.isArray(list) ? list.find((row) => row && row.name === name) : null;
    if (Array.isArray(list) && !entry) return fail("信号列表中不存在：" + name);
    if (!entry) {
      // 宿主 assets:signals inspect 是纯文本：`  <name> send=.. monitor=.. server=.. params=[a:str b:int]`
      const line = stdout
        .split("\n")
        .map((row) => row.replace("\r", ""))
        .find((row) => row.trim().startsWith(name + " "));
      if (!line) return fail("未找到信号：" + name);
      const start = line.indexOf("params=[");
      const end = line.indexOf("]", start);
      const params = start >= 0 && end > start ? line.slice(start + 8, end).trim() : "";
      entry = { name, params: params ? params.split(" ").filter(Boolean) : [] };
    }
    const verified = ["信号存在：" + name];
    const unverified = [];
    const spec = blueprintSignal(ctx, name);
    const expected = (spec?.params ?? []).map((param) => (param.name ?? "value") + ":" + (param.type ?? "int"));
    const actual = Array.isArray(entry.params)
      ? entry.params.map((param) => (typeof param === "string" ? param : (param?.name ?? "value") + ":" + (param?.type ?? "int")))
      : null;
    if (actual && expected.length > 0) {
      const missing = expected.filter((param) => !actual.includes(param));
      if (missing.length > 0) return fail("信号参数不一致，缺：" + missing.join(", "), verified);
      verified.push("参数一致：" + expected.join(", "));
    } else {
      unverified.push("参数/序号未自动核验");
    }
    if (unverified.length > 0) return partial("信号存在，参数未完全核验", verified, unverified);
    return pass("信号存在且参数一致", verified);
  }

  if (kind === "level-variables") {
    const name = step.id.startsWith(VARIABLE_PREFIX) ? step.id.slice(VARIABLE_PREFIX.length) : null;
    if (!name) return { ...base, detail: "步骤 id 不含变量名" };
    const list = findArrayForKey(run.parsed?.json, ["levelVariables", "variables"]);
    const entry = Array.isArray(list) ? list.find((row) => row && row.name === name) : null;
    if (Array.isArray(list) && !entry) return fail("关卡变量列表中不存在：" + name);
    if (!entry) {
      if (stdout.includes(name)) return partial("stdout 包含变量名 " + name, ["stdout 包含 " + name], ["变量结构未解析（需 --format json）"]);
      return fail("未找到关卡变量：" + name);
    }
    const verified = ["变量存在：" + name];
    if (entry.type !== undefined) verified.push("类型=" + String(entry.type));
    return pass("变量存在", verified);
  }

  if (kind === "node-graphs") {
    const list = findArrayForKey(run.parsed?.json, ["nodeGraphs", "graphs"]);
    // 占位步骤只断言自己那一张图；整体注入校验仍按全部图 id
    if (meta.kind === "graph-placeholder") {
      if (stdout.includes(String(meta.graphId))) return pass("节点图占位 " + meta.graphId + " 已存在", ["graph " + meta.graphId]);
      return fail("回读缺节点图占位 " + meta.graphId);
    }
    const expected = [];
    const injectId = Number(ctx.blueprint?.host?.inject?.nodeGraphId);
    (ctx.blueprint?.nodeGraphs ?? []).forEach((graph, index) => {
      if (!graph) return;
      const explicit = Number(graph.graphId ?? graph.numericId);
      const id = Number.isSafeInteger(explicit) && explicit > 0 ? explicit : Number.isSafeInteger(injectId) && injectId > 0 ? injectId + index : null;
      if (Number.isSafeInteger(id) && id > 0) expected.push(String(id));
    });
    const hit = expected.filter((id) => stdout.includes(id));
    const missing = expected.filter((id) => !stdout.includes(id));
    if (missing.length > 0) {
      return fail("回读缺图 id：" + missing.join(", ") + "（多图注入只到部分图？）", hit.map((id) => "命中 " + id));
    }
    if (Array.isArray(list) && list.length > 0) {
      return partial("回读到 " + list.length + " 张节点图", ["节点图列表非空" + (hit.length > 0 ? "，命中 " + hit.join(", ") : "")], [
        "节点/连线与编译产物逐项一致（需编译产物 diff）",
      ]);
    }
    if (hit.length > 0) return partial("stdout 命中节点图 id：" + hit.join(", "), ["stdout 命中 " + hit.join(", ")], ["节点图结构未解析"]);
    return fail("未回读到节点图（期望 id：" + expected.join(", ") + "）");
  }

  if (kind === "ui-list") {
    const flat = Array.isArray(run.parsed?.json?.flat) ? run.parsed.json.flat : null;
    if (!flat) return fail("assets:ui list 没有可用 JSON：需要 --flat --format json");
    if (!produced || !produced.id) return fail("步骤没有捕获到创建 id，无法核对");
    const node = flat.find((item) => Number(item?.id) === produced.id);
    if (!node) return fail("assets:ui list 缺新建 id=" + produced.id);
    const detail = "ui list 命中 id=" + produced.id + (node.kind ? " kind=" + String(node.kind) : "");
    return pass(detail, [detail]);
  }

  if (kind === "scripts-list") {
    const entries = Array.isArray(run.parsed?.json?.entries) ? run.parsed.json.entries : null;
    if (!entries) return fail("assets:scripts list 没有可用 JSON entries");
    const name = step.scriptName;
    if (!name) return fail("步骤没有 scriptName，无法核对登记条目");
    const entry = entries.find((item) => item && item.name === name);
    if (!entry) return fail("scripts list 缺登记条目：" + name);
    if (!entry.external || entry.external.exists !== true) return fail("external_lua_file 缺失：" + name);
    let expectedSize = null;
    if (step.sourceFile) {
      const source = resolvePlaceholders([step.sourceFile], valuesOf(ctx)).argv[0];
      if (isFile(source)) expectedSize = statSync(source).size;
    }
    const actualSize = Number(entry.external.size);
    // 宿主 external_lua_file = UTF8_BOM(3B) + source；兼容未来无 BOM 的版本。
    const allowed = expectedSize === null ? null : [expectedSize, expectedSize + 3];
    if (allowed !== null && !allowed.includes(actualSize)) {
      return fail("external 字节数不符：" + actualSize + " 不在 [" + allowed.join(", ") + "]（" + name + "，BOM 允许 +3）");
    }
    const sizeText =
      allowed === null
        ? "external 字节数=" + actualSize
        : actualSize === expectedSize + 3
          ? "external 字节数=" + actualSize + "（源文件 " + expectedSize + " + 3B BOM）"
          : "external 字节数=" + actualSize + " 与源文件一致";
    return pass(sizeText, ["登记条目存在：" + name, sizeText]);
  }

  if (kind === "scripts-mounts") {
    const mounts = Array.isArray(run.parsed?.json?.mounts) ? run.parsed.json.mounts : null;
    if (!mounts) return fail("assets:scripts mounts 没有可用 JSON mounts");
    const hostGuid = Number(bindings ? bindings.hostGuid : NaN);
    const scriptGuid = Number(bindings ? bindings.scriptGuid : NaN);
    if (!Number.isSafeInteger(hostGuid) || !Number.isSafeInteger(scriptGuid)) {
      return fail("步骤没有解析出 hostGuid/scriptGuid，无法核对挂载");
    }
    const mount = mounts.find(
      (item) => Number(item?.hostGuid) === hostGuid && Number(item?.scriptGuid) === scriptGuid,
    );
    if (!mount) return fail("mounts 未包含 host=" + hostGuid + " script=" + scriptGuid);
    return pass("mounts 命中 host=" + hostGuid + " script=" + scriptGuid, ["挂载配对存在"]);
  }

  if (kind === "mounts") {
    const survey = parseMountSurvey(stdout);
    const entityGraphs = (id) => survey.entity.get(Number(id)) ?? [];
    const defGraphs = (id) => survey.def.get(Number(id)) ?? [];
    if (step.id === "verify.mountCoverage") {
      const list = Array.isArray(ctx.plan?.mounts) ? ctx.plan.mounts : [];
      if (list.length === 0) return fail("plan 没有 mounts 记录，无法断言挂载覆盖");
      const coverage = mountCoverageOf({ mounts: list, survey });
      if (!coverage.ok) return fail("挂载覆盖不足：" + coverage.problems.join("；"), coverage.okList);
      return pass("全部 " + list.length + " 个挂载点命中（entity 层执行 / player 模板 def）", coverage.okList.map((item) => "命中 " + item));
    }
    const mount = step.mount;
    if (!mount) return fail("步骤没有 mount 元数据（plan 版本过旧？）");
    const gid = Number(mount.graphId);
    const tid = Number(mount.targetId);
    if (entityGraphs(tid).includes(gid)) {
      return pass("kind=entity target=" + tid + " 含图 " + gid, ["entity 层命中 " + gid]);
    }
    if (mount.layer === "def") {
      if (defGraphs(tid).includes(gid)) return pass("def 层 target=" + tid + " 含图 " + gid + "（玩家模板）", ["def 层命中 " + gid]);
      return fail("def 层 target=" + tid + " 缺图 " + gid);
    }
    if (defGraphs(tid).includes(gid)) return fail("图 " + gid + " 只挂在 def 层 target=" + tid + "：场景不执行");
    if (survey.unmounted.has(gid)) return fail("图 " + gid + " 未挂载任何对象（not-mounted 段）");
    return fail("entity 行 target=" + tid + " 未包含图 " + gid);
  }

  // —— M8 三批接入的回读断言：按 step.meta 的机器可读期望断言 ——
  const json = run.parsed?.json;
  const idOf = (item) => Number(item?.id ?? item?.guid ?? item?.recordId ?? item?.configId ?? NaN);

  if (kind === "entities" && meta.kind === "aux") {
    // aux 挂到 root5 实体时：导出 auxIds 能直接证明；挂到元件定义（root4）时宿主没有独立读命令，
    // 只能拿到 attach 自己回显的 auxIds —— 显式 partial，不冒充 pass。
    if (json && Array.isArray(json.entities)) {
      const host = json.entities.find((entity) => Number(entity.id) === Number(meta.host));
      if (host) {
        const auxIds = Array.isArray(host.auxIds) ? host.auxIds : [];
        if (auxIds.length > 0) return pass("实体 " + meta.host + " auxIds=" + auxIds.join(","), ["auxIds " + auxIds.join(",")]);
        return fail("实体 " + meta.host + " 导出 auxIds 为空");
      }
    }
    const echo = /auxIds[^0-9]*((?:\d+(?:,\s*)?)+)/.exec(String(run.stdout ?? "") + String(run.stderr ?? ""));
    if (echo) return partial("宿主回显 auxIds=" + echo[1].trim() + "（root4 元件定义层无独立读命令）", ["attach stdout 回显"], ["元件定义 auxIds 需编辑器/二进制核验"]);
    return fail("既不在 entities 导出里，也没有 auxIds 回显");
  }

  if (kind === "entities" && meta.kind === "timer-attach") {
    if (!json || !Array.isArray(json.entities)) return fail("entities 导出不是 {entities:[...]}");
    const entity = json.entities.find((item) => Number(item.id) === Number(meta.entity));
    if (!entity) return fail("实体 " + meta.entity + " 不在 root5 导出里");
    return partial("实体 " + meta.entity + " 存在；GlobalTimer(type16) 不在宿主导出白名单（decodeComponent 只认固定类型）", ["实体存在"], [
      "组件槽 f7 type=16 需二进制回读或编辑器核验",
    ]);
  }

  if (kind === "entities") {
    if (!json || !Array.isArray(json.entities)) return fail("entities 导出不是 {entities:[...]}");
    const wanted = Array.isArray(meta.entities) ? meta.entities : [];
    const ok = [];
    const problems = [];
    for (const want of wanted) {
      const hit = json.entities.find((entity) => (want.id ? Number(entity.id) === Number(want.id) : want.name ? entity.name === want.name : false));
      if (!hit) problems.push("缺实体 " + (want.name || want.id));
      else if (want.definitionId && Number(hit.definitionId) !== Number(want.definitionId)) problems.push("实体 " + (want.name || hit.id) + " definitionId=" + hit.definitionId + " ≠ " + want.definitionId);
      else ok.push("实体 " + (want.name || hit.id) + " id=" + hit.id);
    }
    if (problems.length > 0) return fail(problems.join("；"), ok);
    return pass("导出含 " + wanted.length + " 个目标实体", ok);
  }

  if (kind === "resources-list") {
    if (!json) return fail("resources list 输出不是 JSON");
    const wanted = Array.isArray(meta.prefabs) ? meta.prefabs : [];
    const pool = Array.isArray(json.prefabs) ? json.prefabs : Array.isArray(json.definitions) ? json.definitions : [];
    const ok = [];
    const problems = [];
    for (const want of wanted) {
      const hit = pool.find((item) => Number(item?.id ?? item?.definitionId) === Number(want.id));
      if (!hit) problems.push("元件定义缺 id=" + want.id + "（prefabs " + pool.length + " 条）");
      else ok.push("元件 " + want.id);
    }
    if (problems.length > 0) return fail(problems.join("；"), ok);
    return pass("元件定义已出现", ok);
  }

  if (kind === "terrain") {
    if (!json || !Array.isArray(json.tiles)) return fail("terrain list 输出不是 {tiles:[...]}");
    // 真机事实：terrain list 的 tile 是 [row, col]（assets_terrain.ts 的 for (const [r,c] of tiles)）
    const rect = meta.rect ?? {};
    const has = (row, col) => json.tiles.some((tile) => Array.isArray(tile) && Number(tile[0]) === Number(row) && Number(tile[1]) === Number(col));
    const corners = [[rect.rowMin, rect.colMin], [rect.rowMax, rect.colMax]];
    const missing = corners.filter(([row, col]) => !has(row, col));
    if (missing.length > 0) return fail("tiles 缺角 [row,col]=" + JSON.stringify(missing) + "（共 " + json.tiles.length + " 格）");
    const expected = (Number(rect.colMax) - Number(rect.colMin) + 1) * (Number(rect.rowMax) - Number(rect.rowMin) + 1);
    if (expected > 0 && json.tiles.length !== expected) return fail("tiles 数量 " + json.tiles.length + " ≠ 期望 " + expected);
    return pass("矩形四角命中且数量=" + expected, corners.map((corner) => "tile " + corner.join(",")));
  }

  if (kind === "achievements-text") {
    const names = Array.isArray(meta.names) ? meta.names : [];
    const missing = names.filter((name) => !stdout.includes(String(name)));
    if (missing.length > 0) return fail("成就表缺 " + missing.join("、"));
    return pass("成就表含 " + names.length + " 条目标成就", names.map((name) => "成就 " + name));
  }

  if (kind === "faction-get") {
    // 真机事实：--format json 时文本行走 stderr、JSON 在 stdout；先认 JSON 再退回文本
    if (json && Number.isFinite(Number(json.faction))) {
      if (Number(json.faction) !== Number(meta.faction)) return fail("target " + meta.target + " faction=" + json.faction + " ≠ " + meta.faction);
      return pass("target " + meta.target + " faction=" + json.faction + "（" + (json.factionName ?? "无名字") + "）", ["faction " + json.faction]);
    }
    const match = /faction=(\d+)/.exec(String(run.stdout ?? "") + String(run.stderr ?? ""));
    if (!match) return fail("faction get 文本不可解析：缺 faction=<n>");
    if (Number(match[1]) !== Number(meta.faction)) return fail("target " + meta.target + " faction=" + match[1] + " ≠ " + meta.faction);
    return pass("target " + meta.target + " faction=" + match[1], ["faction " + match[1]]);
  }

  if (kind === "structs") {
    if (!json || !Array.isArray(json.structs)) return fail("structs list 输出不是 {structs:[...]}");
    const hit = json.structs.find((item) => (item && (item.name === meta.name || Number(item.id) === Number(meta.id))));
    if (!hit) return fail("结构体列表缺 " + meta.name + "（共 " + json.structs.length + " 条）");
    return pass("结构体 " + meta.name + " 存在", ["struct " + meta.name]);
  }

  if (kind === "global-timers") {
    if (!json || !Array.isArray(json.timers)) return fail("global-timers list 输出不是 {timers:[...]}");
    const hit = json.timers.find((item) => item && (item.name === meta.name || String(item.name) === String(meta.name)));
    if (!hit) return fail("计时器列表缺 " + meta.name + "（共 " + json.timers.length + " 条）");
    return pass("计时器 " + meta.name + " 存在", ["timer " + meta.name]);
  }

  if (kind === "custom-variables") {
    if (!json || !Array.isArray(json.variables)) return fail("custom-variables list 输出不是 {variables:[...]}");
    const vars = meta.vars || {};
    const ser = JSON.stringify(json.variables);
    const missing = Object.keys(vars).filter((key) => !ser.includes(String(key)));
    if (missing.length > 0) return fail("实体 " + meta.entity + " 缺变量 " + missing.join("、") + "（现有 " + json.variables.length + " 个）");
    return pass("实体 " + meta.entity + " 变量命中 " + Object.keys(vars).length + " 个", Object.keys(vars).map((key) => "var " + key));
  }

  if (kind === "skill-configs") {
    if (!json || !Array.isArray(json.skillConfigs)) return fail("skill-config list 输出不是 {skillConfigs:[...]}");
    const hit = json.skillConfigs.find((item) => Number(item?.id ?? item?.configId) === Number(meta.id));
    if (!hit) return fail("技能配置缺 id=" + meta.id + "（共 " + json.skillConfigs.length + " 条）");
    const graphs = Array.isArray(meta.graphIds) ? meta.graphIds : [];
    const missing = graphs.filter((graphId) => !JSON.stringify(hit).includes(String(graphId)));
    if (missing.length > 0) return fail("技能配置 " + meta.id + " 未绑定图 " + missing.join(","));
    return pass("技能配置 " + meta.id + (graphs.length ? " 且绑定 " + graphs.join(",") : ""), ["skill-config " + meta.id]);
  }

  if (kind === "unit-statuses") {
    if (!json || !Array.isArray(json.unitStatuses)) return fail("unit-status list 输出不是 {unitStatuses:[...]}");
    const hit = json.unitStatuses.find((item) => idOf(item) === Number(meta.id));
    if (!hit) return fail("单位状态缺 id=" + meta.id + "（共 " + json.unitStatuses.length + " 条）");
    return pass("单位状态 " + meta.id + " 存在", ["unit-status " + meta.id]);
  }

  if (kind === "skill-variables") {
    if (!json || !Array.isArray(json.skillVariables)) return fail("skill-variables list 输出不是 {skillVariables:[...]}");
    const hit = json.skillVariables.find((item) => idOf(item) === Number(meta.id) || JSON.stringify(item).includes(String(meta.id)));
    if (!hit) return fail("技能变量缺 id=" + meta.id + "（共 " + json.skillVariables.length + " 条）");
    return pass("技能变量 " + meta.id + " 存在", ["skill-variable " + meta.id]);
  }

  if (kind === "node-eval") {
    const value = stdout.trim();
    if (value === "true") return pass("命令返回 true", ["dist 目录存在"]);
    // 数组形态：用于"产物至少 1 个"这类回读（多图编译产出 game_<n>.gia）
    if (value.startsWith("[")) {
      try {
        const list = JSON.parse(value);
        if (Array.isArray(list) && list.length > 0) return pass("产物 " + list.length + " 个：" + list.slice(0, 4).join(", "), ["gia " + list.length + " 个"]);
        return fail("产物列表为空");
      } catch {
        return fail("node-eval 输出不是合法 JSON 数组：" + value.slice(0, 80));
      }
    }
    return fail("命令返回 " + (value || "(空)") + "，期望 true");
  }

  if (kind === "sha256") {
    const current = stdout.trim().split(" ")[0];
    if (!/^[0-9a-f]{64}$/.test(current)) return fail("sha256 输出不可解析：" + stdout.slice(0, 80));
    if (!preStepSha) return partial("当前 sha=" + current.slice(0, 12), ["读取到 sha"], ["缺少步骤前 sha，无法判断变化"]);
    if (current === preStepSha) return partial("步骤前后 SHA 未变化（幂等或空图）：" + current.slice(0, 12), ["读回 SHA=" + current.slice(0, 12)], ["注入是否真正生效需读图/真机确认"]);
    return partial("SHA 已变化：" + preStepSha.slice(0, 12) + " -> " + current.slice(0, 12), ["SHA 已变化"], [
      "Temp 与 Save_Level 同步（需编辑器/真机核验）",
    ]);
  }

  return base;
}

async function runReadbacks(step, ctx, preStepSha, bindings, produced) {
  const results = [];
  const values = { ...valuesOf(ctx), ...(bindings ?? {}) };
  for (const item of step.readback ?? []) {
    const command = Array.isArray(item.command) ? item.command : [];
    const run = await runCommand(command, values, { cwd: cwdFor(step, ctx), timeoutMs: ctx.timeoutMs });
    const check = run.ok
      ? evaluateReadback(command, item, run, step, ctx, preStepSha, bindings ?? {}, produced)
      : {
          statement: item.expect ?? "回读命令",
          criteria: splitCriteria(item.expect),
          status: "fail",
          verified: [],
          unverified: [],
          detail: "回读命令失败：" + (run.error ?? (run.timedOut ? "超时" : "exit " + String(run.exitCode))),
        };
    results.push({
      command: command,
      argv: run.argv ?? command,
      kind: readbackKind(command),
      exitCode: run.exitCode,
      timedOut: Boolean(run.timedOut),
      durationMs: run.durationMs,
      expect: item.expect ?? null,
      status: run.ok ? check.status : "fail",
      checks: [check],
      stdout: truncateText(run.stdout),
      stderr: truncateText(run.stderr),
      parsedJson: Boolean(run.parsed?.json),
    });
  }
  const status = results.some((item) => item.status === "fail")
    ? "fail"
    : results.some((item) => item.status === "partial")
      ? "partial"
      : results.length > 0
        ? "pass"
        : "none";
  return { status: status, results: results };
}

function ensureBackupDir(ctx) {
  if (ctx.backupDirReady) return;
  mkdirSync(ctx.backupDir, { recursive: true });
  const probe = path.join(ctx.backupDir, "_write-probe.txt");
  writeFileSync(probe, "ok" + NL);
  ctx.backupDirReady = true;
}

function writesGil(step) {
  const command = Array.isArray(step.command) ? step.command : [];
  return command.includes("--write") || step.stage === "inject";
}

async function backUpGil(step, ctx) {
  if (!writesGil(step)) return null;
  if (!ctx.gil || !isFile(ctx.gil)) return null;
  ensureBackupDir(ctx);
  const sha = await sha256File(ctx.gil);
  const name = String(ctx.backupSeq).padStart(2, "0") + "-" + safeId(step.id) + ".gil.bak";
  ctx.backupSeq += 1;
  const file = path.join(ctx.backupDir, name);
  copyFileSync(ctx.gil, file);
  return {
    path: path.relative(ctx.evidenceDir, file).split(path.sep).join("/"),
    absolutePath: file,
    target: ctx.gil,
    sha256: sha,
    bytes: statSync(file).size,
  };
}

async function lockSourceBeforeWrite(step, ctx) {
  if (!writesGil(step) || !ctx.gil || !isFile(ctx.gil)) return null;
  const current = await sha256File(ctx.gil);
  if (ctx.shaCurrent === null) {
    ctx.shaCurrent = current;
    return null;
  }
  if (current !== ctx.shaCurrent) {
    return "源 .gil 在步骤之间被外部修改：" + ctx.shaCurrent.slice(0, 12) + " -> " + current.slice(0, 12);
  }
  return null;
}

function preconditionPass(detail) {
  return { status: "pass", detail: detail };
}
function preconditionFail(detail) {
  return { status: "fail", detail: detail };
}
function preconditionSkip(detail) {
  return { status: "skipped", detail: detail };
}

function signalNamesFromRun(run) {
  const jsonList = findArrayForKey(run.parsed?.json, ["signals"]);
  if (Array.isArray(jsonList)) {
    return jsonList.map((item) => (item && typeof item.name === "string" ? item.name : null)).filter(Boolean);
  }
  return String(run.stdout ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.includes(" send="))
    .map((line) => line.split(" ")[0]);
}
async function probeNames(ctx, argv, keys) {
  const run = await runCommand(argv, valuesOf(ctx), { cwd: ctx.gameDir, timeoutMs: ctx.timeoutMs });
  if (!run.ok) return { ok: false, error: run.error ?? (run.timedOut ? "超时" : "exit " + String(run.exitCode)) };
  const list = findArrayForKey(run.parsed?.json, keys);
  if (!Array.isArray(list)) return { ok: false, error: "输出不可解析为 JSON 列表（需要 --format json）" };
  return { ok: true, list: list, names: list.map((item) => (item && typeof item.name === "string" ? item.name : null)).filter(Boolean) };
}

async function checkPrecondition(code, step, ctx) {
  if (code === "host.built") {
    if (ctx.host.built) return preconditionPass("宿主已构建：" + ctx.host.root);
    return preconditionFail(
      "宿主未构建或不可执行：bin=" + ctx.host.bin + "（存在=" + String(ctx.host.binExists) + "）dist=" + ctx.host.distEntry + "（存在=" + String(ctx.host.distExists) + "）",
    );
  }
  if (code === "game.not_running") {
    ctx.gameProbe = ctx.gameProbe ?? (await probeGameRunning({ enabled: Boolean(ctx.options.checkGame) }));
    return { status: ctx.gameProbe.status, detail: ctx.gameProbe.detail };
  }
  if (code === "map.created") {
    if (ctx.createdMapId) return preconditionPass("新建 mapId=" + ctx.createdMapId);
    return preconditionFail("还没有拿到 map.created 的 mapId（maps:create 失败或输出不可解析）");
  }
  if (code === "map.exists") {
    if (ctx.gil && isFile(ctx.gil)) return preconditionPass("目标 .gil 存在：" + ctx.gil);
    if (!ctx.gil) return preconditionFail("缺少 .gil：apply 需要显式 --gil <file>，执行器不猜存档路径");
    return preconditionFail("目标 .gil 不存在：" + ctx.gil);
  }
  if (code === "map.ready") {
    if (ctx.mapReady) return preconditionPass("地图阶段已确认");
    return preconditionFail("地图阶段尚未完成（map.reuse/map.create/map.init）");
  }
  if (code === "signal.absent") {
    const name = step.id.startsWith(SIGNAL_PREFIX) ? step.id.slice(SIGNAL_PREFIX.length) : null;
    if (!name) return preconditionSkip("步骤 id 不含信号名，跳过同名检查");
    if (!ctx.gil) return preconditionFail("缺少 .gil（--gil）");
    const probe = await runCommand(["gsts", "assets:signals", "inspect", "--gil", "{gil}"], valuesOf(ctx), {
      cwd: ctx.gameDir,
      timeoutMs: ctx.timeoutMs,
    });
    if (!probe.ok) return preconditionFail("信号探测失败：" + (probe.error ?? "exit " + String(probe.exitCode)));
    const names = signalNamesFromRun(probe);
    if (names.includes(name)) return preconditionFail("同名信号已存在：" + name + "（应先走 update/repair，不重复 register）");
    return preconditionPass("同名信号不存在：" + name);
  }
  if (code === "variable.absent") {
    const name = step.id.startsWith(VARIABLE_PREFIX) ? step.id.slice(VARIABLE_PREFIX.length) : null;
    if (!name) return preconditionSkip("步骤 id 不含变量名，跳过同名检查");
    if (!ctx.gil) return preconditionFail("缺少 .gil（--gil）");
    const probe = await probeNames(ctx, ["gsts", "assets:level-variables", "list", "--gil", "{gil}", "--format", "json"], ["levelVariables", "variables"]);
    if (!probe.ok) return preconditionFail("关卡变量探测失败：" + probe.error);
    if (probe.names.includes(name)) return preconditionFail("同名关卡变量已存在：" + name);
    return preconditionPass("同名关卡变量不存在：" + name);
  }
  if (code === "script.source_exists") {
    const raw = step.sourceFile ?? "";
    if (!raw) return preconditionSkip("步骤未声明 sourceFile");
    const resolved = resolvePlaceholders([raw], valuesOf(ctx)).argv[0];
    if (isFile(resolved)) return preconditionPass("Lua 源文件存在：" + resolved);
    return preconditionFail("Lua 源文件不存在：" + resolved + "（先 forge qianxing build）");
  }
  if (code === "hostProject.exists") {
    const config = path.join(ctx.hostProject, "gsts.compile.config.ts");
    if (isFile(config)) return preconditionPass("编译配置存在：" + config);
    return preconditionFail("缺少编译配置：" + config + "（先 forge qianxing build）");
  }
  if (code === "signals.registered") {
    const declared = (Array.isArray(ctx.blueprint?.resources?.signals) ? ctx.blueprint.resources.signals : [])
      .filter((item) => item && typeof item.name === "string" && item.name.trim())
      .map((item) => item.name);
    const missing = declared.filter((name) => !ctx.done.has(SIGNAL_PREFIX + name));
    if (missing.length > 0 && ctx.gil) {
      const probe = await runCommand(["gsts", "assets:signals", "inspect", "--gil", "{gil}"], valuesOf(ctx), {
        cwd: ctx.gameDir,
        timeoutMs: ctx.timeoutMs,
      });
      if (probe.ok) {
        const present = new Set(signalNamesFromRun(probe));
        const still = missing.filter((name) => !present.has(name));
        if (still.length === 0) return preconditionPass("地图里已存在 " + missing.length + " 个信号（探测确认，跳过重复注册）");
        return preconditionFail("尚未注册的信号：" + still.join(", "));
      }
    }
    if (missing.length > 0) return preconditionFail("尚未注册的信号：" + missing.join(", "));
    return preconditionPass(declared.length > 0 ? "已注册 " + declared.length + " 个信号" : "蓝图未声明信号（空集）");
  }
  if (code === "compile.ok") {
    if (ctx.compileOk) return preconditionPass("编译步骤已成功");
    return preconditionFail("编译尚未成功");
  }
  if (code === "map.sha_locked") {
    if (!ctx.gil || !isFile(ctx.gil)) return preconditionFail("缺少 .gil 或文件不存在");
    const current = await sha256File(ctx.gil);
    if (ctx.shaCurrent === null) {
      ctx.shaCurrent = current;
      return preconditionPass("已锁定源 sha=" + current.slice(0, 12));
    }
    if (current !== ctx.shaCurrent) return preconditionFail("源 .gil 已变化：" + ctx.shaCurrent.slice(0, 12) + " -> " + current.slice(0, 12));
    return preconditionPass("源 sha 未变：" + current.slice(0, 12));
  }
  if (code === "backup.available") {
    try {
      ensureBackupDir(ctx);
      return preconditionPass("备份目录可写：" + ctx.backupDir);
    } catch (error) {
      return preconditionFail("备份目录不可写：" + (error && error.message ? error.message : String(error)));
    }
  }
  if (code === "graph.injected") {
    const graphId = Number(step.mount?.graphId);
    if (!graphId) return preconditionSkip("步骤没有 mount.graphId，跳过");
    if (!ctx.gil) return preconditionFail("缺少 .gil（--gil）");
    const probe = await runCommand(["gsts", "assets:node-graphs", "read", "--gil", "{gil}", "--json"], valuesOf(ctx), {
      cwd: ctx.gameDir,
      timeoutMs: ctx.timeoutMs,
    });
    if (!probe.ok) return preconditionFail("读图失败：" + (probe.error ?? "exit " + String(probe.exitCode)));
    if (String(probe.stdout ?? "").includes(String(graphId))) return preconditionPass("图 " + graphId + " 已在地图 root10");
    return preconditionFail("图 " + graphId + " 尚未注入（先完成 logic.inject）");
  }
  if (code === "entity.exists") {
    const targetId = Number(step.mount?.targetId);
    if (!targetId) return preconditionSkip("步骤没有 mount.targetId，跳过");
    if (!ctx.gil) return preconditionFail("缺少 .gil（--gil）");
    if (!ctx.mountSurvey) {
      const probe = await runCommand(["gsts", "assets:mounts", "list", "--gil", "{gil}"], valuesOf(ctx), {
        cwd: ctx.gameDir,
        timeoutMs: ctx.timeoutMs,
      });
      if (!probe.ok) return preconditionFail("挂载表探测失败：" + (probe.error ?? "exit " + String(probe.exitCode)));
      ctx.mountSurvey = parseMountSurvey(probe.stdout);
    }
    const survey = ctx.mountSurvey;
    if (survey.entity.has(targetId) || survey.def.has(targetId)) return preconditionPass("目标存在于挂载表：target=" + targetId);
    return preconditionFail("挂载表里没有 target=" + targetId + "（实体 id 错，或该地图未加载此实体）");
  }
  return preconditionFail("未实现的前置断言：" + code + "（执行器不静默跳过声明过的前置条件）");
}

function checkRequires(step, ctx) {
  const warnings = [];
  for (const id of step.requires ?? []) {
    if (!ctx.plan.steps.some((item) => item.id === id)) continue;
    if (!ctx.done.has(id)) {
      warnings.push(step.id + " 依赖的步骤未在本轮完成：" + id + "（--stage 过滤或 resume 跳过；继续但需人工确认）");
    }
  }
  return warnings;
}

function stepSummary(record, file) {
  return {
    id: record.id,
    stage: record.stage,
    title: record.title,
    status: record.status,
    durationMs: record.durationMs,
    exitCode: record.exitCode,
    timedOut: record.timedOut,
    readbackStatus: record.readback ? record.readback.status : "none",
    producedId: record.produced ? record.produced.id : null,
    backupPath: record.backup ? record.backup.path : null,
    reason: record.reason ?? null,
    error: record.error ?? null,
    file: file ?? null,
  };
}

function writeStepFile(ctx, step, record) {
  const base = safeId(step.id);
  let name = base + ".json";
  let counter = 1;
  while (ctx.stepFileNames.has(name)) {
    counter += 1;
    name = base + "-" + counter + ".json";
  }
  ctx.stepFileNames.add(name);
  writeJson(path.join(ctx.stepsDir, name), { schemaVersion: APPLY_SCHEMA_VERSION, ...record });
  return "steps/" + name;
}

async function executeStep(step, ctx) {
  const started = Date.now();
  const record = {
    id: step.id,
    stage: step.stage,
    title: step.title ?? "",
    status: "ok",
    command: step.command ?? null,
    argv: null,
    exitCode: null,
    signal: null,
    timedOut: false,
    stdout: null,
    stderr: null,
    parsedJson: false,
    preconditions: [],
    bindings: null,
    produced: null,
    readback: { status: "none", results: [] },
    backup: null,
    rollback: step.rollback ?? null,
    reason: null,
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    durationMs: 0,
  };
  const finished = () => {
    record.durationMs = Date.now() - started;
    record.finishedAt = new Date().toISOString();
  };

  for (const item of step.preconditions ?? []) {
    const result = await checkPrecondition(item.code, step, ctx);
    record.preconditions.push({
      code: item.code,
      message: item.message ?? "",
      status: result.status,
      detail: result.detail ?? null,
    });
  }
  const failed = record.preconditions.find((item) => item.status === "fail");
  if (failed) {
    record.status = "blocked";
    record.reason = "PRECONDITION_FAILED:" + failed.code;
    record.error = failed.detail ?? failed.message;
    finished();
    return record;
  }

  if (!step.command || step.command.length === 0) {
    record.status = "failed";
    record.reason = "COMMAND_MISSING";
    record.error = "supported 步骤没有命令";
    finished();
    return record;
  }
  const bindings = resolveStepBindings(step, ctx);
  record.bindings = bindings;
  const values = { ...valuesOf(ctx), ...bindings };
  const resolution = resolvePlaceholders(step.command, values);
  record.argv = resolution.argv;
  if (resolution.missing.length > 0) {
    record.status = "failed";
    record.reason = "PLACEHOLDER_UNRESOLVED";
    record.error = "占位符缺值：" + resolution.missing.join(", ") + "（显式给 --gil/--host-project 或先完成前置步骤）";
    finished();
    return record;
  }

  // M8：规格文件落盘（world/entities.json、resources/achievements-spec.json）
  // 让 plan 保持纯函数：蓝图里的结构化规格随 step.payload 下发，执行器在跑命令前幂等写入。
  if (step.payload && typeof step.payload.path === "string" && step.payload.json !== undefined) {
    const payloadPath = resolvePlaceholders([step.payload.path], values).argv[0];
    try {
      mkdirSync(path.dirname(payloadPath), { recursive: true });
      const text = JSON.stringify(step.payload.json, null, 2) + NL;
      writeFileSync(payloadPath, text);
      record.payload = { path: payloadPath, bytes: Buffer.byteLength(text) };
    } catch (error) {
      record.status = "failed";
      record.reason = "PAYLOAD_WRITE_FAILED";
      record.error = "规格文件写入失败：" + (error && error.message ? error.message : String(error));
      finished();
      return record;
    }
  }

  const lockError = await lockSourceBeforeWrite(step, ctx);
  if (lockError) {
    record.status = "failed";
    record.reason = "SOURCE_SHA_CHANGED";
    record.error = lockError;
    finished();
    return record;
  }
  const backup = await backUpGil(step, ctx);
  if (backup) record.backup = { path: backup.path, target: backup.target, sha256: backup.sha256, bytes: backup.bytes };
  const preStepSha = backup ? backup.sha256 : ctx.gil && isFile(ctx.gil) ? await sha256File(ctx.gil) : null;

  const stepConfig = projectConfigForStep(step, ctx);
  const stepCommand = stepConfig ? withGstsConfigArg(step.command, stepConfig) : step.command;
  const run = await runCommand(stepCommand, values, { cwd: cwdFor(step, ctx), timeoutMs: ctx.timeoutMs });
  record.argv = run.argv;
  record.exitCode = run.exitCode;
  record.signal = run.signal;
  record.timedOut = Boolean(run.timedOut);
  record.stdout = truncateText(run.stdout);
  record.stderr = truncateText(run.stderr);
  record.parsedJson = Boolean(run.parsed?.json);
  record.durationMs = run.durationMs ?? Date.now() - started;

  if (!run.ok) {
    record.status = "failed";
    record.reason = run.error ?? (run.timedOut ? "COMMAND_TIMEOUT" : "COMMAND_FAILED");
    record.error = run.error ?? (run.timedOut ? "命令超时" : "退出码 " + String(run.exitCode));
    finished();
    return record;
  }

  if (step.id === "map.create") {
    const created = extractCreatedMapId(run.parsed, run.stdout);
    if (created.mapId === null) {
      record.status = "failed";
      record.reason = "MAP_ID_NOT_FOUND";
      record.error = "maps:create 输出里找不到 mapId，不能继续（候选：" + (created.candidates ?? []).join(", ") + "）";
      finished();
      return record;
    }
    ctx.createdMapId = created.mapId;
  }

  const produced = captureProduced(step, run);
  if (step.produces && !produced) {
    record.status = "failed";
    record.reason = "PRODUCED_ID_NOT_FOUND";
    record.error = "命令成功但输出里找不到宿主分配 id（" + String(step.produces.from) + "），后续步骤无法绑定";
    finished();
    return record;
  }
  if (produced) {
    record.produced = produced;
    if (step.produces && step.produces.key) ctx.symbols.set(step.produces.key, produced.id);
    for (const alias of (step.produces && step.produces.aliases) || []) ctx.symbols.set(alias, produced.id);
  }

  if (ctx.gil && isFile(ctx.gil) && writesGil(step)) {
    try {
      ctx.shaCurrent = await sha256File(ctx.gil);
    } catch (error) {
      // 记录在证据里即可，后续 map.sha_locked 会再次校验
    }
  }

  const readback = await runReadbacks(step, ctx, preStepSha, bindings, produced);
  record.readback = readback;
  if (readback.status === "fail") {
    record.status = "readback-failed";
    record.reason = "READBACK_FAILED";
    const bad = readback.results.find((item) => item.status === "fail");
    const check = bad && bad.checks ? bad.checks.find((item) => item.status === "fail") : null;
    record.error = check ? check.detail : "回读断言不符";
    finished();
    return record;
  }
  if (readback.status === "partial") {
    const notes = [];
    for (const item of readback.results) for (const note of item.checks?.[0]?.unverified ?? []) notes.push(note);
    ctx.warnings.push(step.id + " 回读部分未自动核验：" + notes.join("；"));
  }

  if (ctx.gil && isFile(ctx.gil)) {
    try {
      ctx.shaCurrent = await sha256File(ctx.gil);
    } catch (error) {
      // 保持旧值
    }
  }

  // 注入后自动 resync：宿主注入只写 Save_Level，Temp 可能滞后（2026-12-04 实测）
  if (step.id === "logic.inject" && ctx.mapId) {
    const resync = await runCommand(["gsts", "maps:resync", "--map-id", String(ctx.mapId)], valuesOf(ctx), {
      cwd: ctx.gameDir,
      timeoutMs: ctx.timeoutMs,
    });
    if (resync.ok) ctx.warnings.push("注入后已 maps:resync 同步 Temp");
    else ctx.warnings.push("注入后 maps:resync 失败：" + (resync.error ?? resync.exitCode));
  }

  ctx.done.add(step.id);
  if (step.id === "map.create" || step.id === "map.reuse" || step.id === "map.init") ctx.mapReady = true;
  if (step.id === "logic.compile") ctx.compileOk = true;
  finished();
  return record;
}

function summarizeStages(ctx) {
  return STAGE_ORDER.filter((stage) => ctx.plan.steps.some((step) => step.stage === stage)).map((stage) => {
    const total = ctx.plan.steps.filter((step) => step.stage === stage).length;
    const executed = ctx.stepSummaries.filter((item) => item.stage === stage);
    return {
      stage: stage,
      total: total,
      ok: executed.filter((item) => item.status === "ok").length,
      resumed: executed.filter((item) => item.status === "resumed").length,
      skipped: executed.filter((item) => item.status === "skipped").length,
      failed: executed.filter((item) => item.status !== "ok" && item.status !== "resumed" && item.status !== "skipped").length,
    };
  });
}

async function writeEvidence(ctx, status, reason, finished) {
  if (ctx.gil && isFile(ctx.gil)) {
    try {
      ctx.shaCurrent = await sha256File(ctx.gil);
    } catch (error) {
      // 保持旧值
    }
  }
  const evidence = {
    schemaVersion: APPLY_SCHEMA_VERSION,
    kind: APPLY_KIND,
    ts: ctx.ts,
    planHash: ctx.plan.planHash,
    planStatus: ctx.plan.status,
    status: status,
    reason: reason ?? null,
    startedAt: ctx.startedAt,
    finishedAt: finished ? new Date().toISOString() : null,
    gameDir: ctx.gameDir,
    outDir: ctx.outDir,
    evidenceDir: ctx.evidenceDir,
    host: {
      root: ctx.host.root,
      bin: ctx.host.bin,
      built: ctx.host.built,
      binExists: ctx.host.binExists,
      distExists: ctx.host.distExists,
    },
    map: { mode: ctx.plan.map?.mode ?? null, mapId: ctx.mapId, createdMapId: ctx.createdMapId, gil: ctx.gil },
    options: {
      stages: ctx.options.stages ?? null,
      resume: ctx.options.resume ?? null,
      checkGame: Boolean(ctx.options.checkGame),
      timeoutMs: ctx.timeoutMs,
    },
    context: {
      mapId: ctx.mapId,
      createdMapId: ctx.createdMapId,
      gil: ctx.gil,
      shaInitial: ctx.shaInitial,
      shaCurrent: ctx.shaCurrent,
      symbols: Object.fromEntries(ctx.symbols),
    },
    sourceSha: { before: ctx.shaInitial, after: ctx.shaCurrent, locked: ctx.shaCurrent },
    stages: summarizeStages(ctx),
    steps: ctx.stepSummaries,
    skipped: ctx.skipped,
    filtered: ctx.filtered,
    blockers: ctx.blockers,
    warnings: ctx.warnings,
    resumedFrom: ctx.resumedFrom ?? null,
    failClosed: status !== "ok",
  };
  writeJson(path.join(ctx.evidenceDir, "evidence.json"), evidence);
  return evidence;
}

function resultOf(ctx, evidence, ok, status, reason) {
  return {
    schemaVersion: APPLY_SCHEMA_VERSION,
    kind: APPLY_KIND,
    dryRun: false,
    ok: ok,
    status: status,
    reason: reason ?? null,
    planHash: ctx.plan.planHash,
    ts: ctx.ts,
    evidenceDir: ctx.evidenceDir,
    outDir: ctx.outDir,
    host: { root: ctx.host.root, bin: ctx.host.bin, built: ctx.host.built },
    map: { mode: ctx.plan.map?.mode ?? null, mapId: ctx.mapId, createdMapId: ctx.createdMapId, gil: ctx.gil },
    steps: ctx.stepSummaries,
    skipped: ctx.skipped,
    filtered: ctx.filtered,
    blockers: ctx.blockers,
    warnings: ctx.warnings,
    sourceSha: { before: ctx.shaInitial, after: ctx.shaCurrent },
    resumedFrom: ctx.resumedFrom ?? null,
  };
}

function dryRunRows(ctx, steps) {
  return steps.map((step) => {
    const stepConfig = projectConfigForStep(step, ctx);
    const command = step.command ? (stepConfig ? withGstsConfigArg(step.command, stepConfig) : step.command) : null;
    const resolution = command ? resolvePlaceholders(command, valuesOf(ctx)) : { argv: [], missing: [] };
    return {
      id: step.id,
      stage: step.stage,
      title: step.title ?? "",
      supported: Boolean(step.supported),
      blocking: Boolean(step.blocking),
      status: !step.supported ? (step.blocking ? "reject" : "skip") : "run",
      reason: step.reason ?? null,
      command: resolution.argv,
      missing: resolution.missing,
      preconditions: (step.preconditions ?? []).map((item) => item.code),
      readbackCount: (step.readback ?? []).length,
      rollback: step.rollback ?? null,
    };
  });
}

/**
 * 执行装配计划。
 * @param {{gameDir: string, blueprint: object, plan: object, options?: object}} input
 */
export async function applyPlan(input) {
  const gameDir = path.resolve(input.gameDir ?? ".");
  const blueprint = input.blueprint ?? null;
  const plan = input.plan;
  const options = input.options ?? {};
  if (!plan || typeof plan !== "object" || plan.kind !== PLAN_KIND) {
    throw usageError("apply 需要 plan.mjs 产出的装配计划（kind=" + PLAN_KIND + "）");
  }
  const stages = normalizeStages(options.stages);
  const outDir = path.resolve(options.outDir ?? path.join(gameDir, "qianxing", "out"));
  const host = resolveHostTarget({ host: options.host, hostBin: options.hostBin });
  const hostProject = path.resolve(options.hostProject ?? path.join(outDir, "host-project"));
  // D-011：多账号机器上 maps/maps:resync 不带 -c 会报 playerId is required，执行前先解析一份可用配置。
  const hostConfig = detectHostConfig(host.root, options.hostConfig);
  const gil = options.gil ? path.resolve(options.gil) : null;
  const timeoutMs = Number(options.timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw usageError("--timeout 必须是正数（毫秒）");
  const ctx = {
    plan: plan,
    blueprint: blueprint,
    gameDir: gameDir,
    outDir: outDir,
    host: host,
    hostProject: hostProject,
    hostConfig: hostConfig,
    gil: gil,
    mapId: plan.map && Number.isSafeInteger(plan.map.mapId) ? plan.map.mapId : null,
    createdMapId: null,
    options: options,
    timeoutMs: timeoutMs,
    ts: null,
    evidenceDir: null,
    stepsDir: null,
    backupDir: null,
    backupDirReady: false,
    backupSeq: 0,
    done: new Set(),
    stepSummaries: [],
    skipped: [],
    filtered: [],
    blockers: [],
    warnings: [],
    stepFileNames: new Set(),
    shaInitial: null,
    shaCurrent: null,
    mapReady: false,
    compileOk: false,
    gameProbe: null,
    resumedFrom: null,
    priorSteps: new Map(),
    symbols: new Map(),
    startedAt: new Date().toISOString(),
  };

  // 运行期三件套之一：产物根目录需要 node_modules/genshin-ts 链接（不写进仓库，apply 时建；dry-run 不建）
  if (!options.dryRun) {
    const link = ensureHostLink({ outDir: outDir, hostRoot: host && host.root });
    ctx.warnings = ctx.warnings ?? [];
    for (const warning of link.warnings) ctx.warnings.push(warning);
  }

  const scopeSteps = plan.steps.filter((step) => !stages || stages.has(step.stage));
  const blockers = scopeSteps
    .filter((step) => !step.supported && step.blocking)
    .map((step) => ({ code: step.reason ?? "BLOCKED", stage: step.stage, stepId: step.id, message: step.title ?? "", blocking: true }));

  if (options.dryRun) {
    return {
      schemaVersion: APPLY_SCHEMA_VERSION,
      kind: APPLY_KIND,
      dryRun: true,
      ok: blockers.length === 0,
      status: blockers.length > 0 ? "rejected" : "dry-run",
      planHash: plan.planHash,
      planStatus: plan.status,
      outDir: outDir,
      host: { root: host.root, bin: host.bin, built: host.built },
      map: { mode: plan.map?.mode ?? null, mapId: ctx.mapId, name: plan.map?.name ?? null },
      rows: dryRunRows(ctx, scopeSteps),
      blockers: blockers,
      filteredSteps: plan.steps.filter((step) => stages && !stages.has(step.stage)).map((step) => step.id),
      warnings: [],
      evidenceDir: null,
    };
  }

  let resumed = null;
  if (options.resume) {
    resumed = findResumeDir(outDir, String(options.resume));
    if (!resumed) {
      throw usageError("未找到 planHash=" + options.resume + " 的历史证据目录（" + outDir + "），无法 resume", 1);
    }
  }

  const evidenceDir = createEvidenceDir(outDir, options.ts);
  ctx.ts = evidenceDir.ts;
  ctx.evidenceDir = evidenceDir.dir;
  ctx.stepsDir = evidenceDir.stepsDir;
  ctx.backupDir = path.join(evidenceDir.dir, "backups");
  writeJson(path.join(evidenceDir.dir, "plan.json"), plan);

  ctx.blockers = blockers;
  if (blockers.length > 0) {
    const evidence = await writeEvidence(ctx, "rejected", blockers[0].code, true);
    return resultOf(ctx, evidence, false, "rejected", blockers[0].code);
  }

  if (resumed) {
    ctx.resumedFrom = resumed.dir;
    const prior = resumed.evidence && typeof resumed.evidence === "object" ? resumed.evidence : {};
    for (const item of prior.steps ?? []) {
      if (!item || !item.id) continue;
      ctx.priorSteps.set(item.id, item);
      if (item.status === "ok" || item.status === "resumed") ctx.done.add(item.id);
    }
    ctx.createdMapId = prior.context && prior.context.createdMapId ? prior.context.createdMapId : null;
    for (const [key, value] of Object.entries((prior.context && prior.context.symbols) || {})) {
      if (value !== undefined && value !== null) ctx.symbols.set(key, value);
    }
    const priorSha = prior.context && prior.context.shaCurrent ? prior.context.shaCurrent : null;
    if (priorSha !== null) ctx.shaCurrent = priorSha;
    ctx.mapReady = ctx.done.has("map.reuse") || ctx.done.has("map.create") || ctx.done.has("map.init");
    ctx.compileOk = ctx.done.has("logic.compile");
    ctx.warnings.push("resume 自 " + resumed.dir + "：已跳过 status=ok/resumed 的步骤");
  }

  if (gil && isFile(gil)) {
    const currentSha = await sha256File(gil);
    if (ctx.shaCurrent === null) {
      ctx.shaInitial = currentSha;
      ctx.shaCurrent = currentSha;
    } else if (currentSha !== ctx.shaCurrent) {
      ctx.warnings.push("resume 时源 .gil 与上次证据记录不一致：" + ctx.shaCurrent.slice(0, 12) + " -> " + currentSha.slice(0, 12));
      const evidence = await writeEvidence(ctx, "failed", "SOURCE_SHA_CHANGED_ON_RESUME", true);
      return resultOf(ctx, evidence, false, "failed", "SOURCE_SHA_CHANGED_ON_RESUME");
    } else {
      ctx.shaInitial = currentSha;
    }
  }

  ctx.status = "ok";
  for (let index = 0; index < plan.steps.length; index += 1) {
    const step = plan.steps[index];
    if (stages && !stages.has(step.stage)) {
      ctx.filtered.push({ id: step.id, stage: step.stage, reason: "STAGE_FILTER" });
      continue;
    }
    if (!step.supported) {
      const record = {
        schemaVersion: APPLY_SCHEMA_VERSION,
        id: step.id,
        stage: step.stage,
        title: step.title ?? "",
        status: "skipped",
        supported: false,
        blocking: Boolean(step.blocking),
        reason: step.reason ?? "UNSUPPORTED",
        note: step.note ?? null,
        command: null,
        readback: { status: "none", results: [] },
        rollback: step.rollback ?? null,
      };
      const file = writeStepFile(ctx, step, record);
      const summary = { ...stepSummary(record, file), blocking: Boolean(step.blocking) };
      ctx.stepSummaries.push(summary);
      ctx.skipped.push({ id: step.id, stage: step.stage, reason: summary.reason, blocking: summary.blocking });
      await writeEvidence(ctx, "running", null, false);
      continue;
    }
    if (ctx.done.has(step.id)) {
      const prior = ctx.priorSteps.get(step.id);
      const record = {
        schemaVersion: APPLY_SCHEMA_VERSION,
        id: step.id,
        stage: step.stage,
        title: step.title ?? "",
        status: "resumed",
        resumedFrom: ctx.resumedFrom,
        priorStatus: prior ? prior.status : "ok",
        command: step.command ?? null,
        readback: { status: "resumed", results: [] },
      };
      const file = writeStepFile(ctx, step, record);
      ctx.stepSummaries.push(stepSummary(record, file));
      await writeEvidence(ctx, "running", null, false);
      continue;
    }

    const requires = checkRequires(step, ctx);
    if (requires.length > 0) ctx.warnings.push(...requires);

    const record = await executeStep(step, ctx);
    const file = writeStepFile(ctx, step, record);
    const summary = stepSummary(record, file);
    ctx.stepSummaries.push(summary);
    if (record.status !== "ok") {
      if (step.blocking === false) {
        ctx.warnings.push(step.id + " 非阻断失败（继续）：" + (record.reason ?? record.status));
        await writeEvidence(ctx, "running", null, false);
        continue;
      }
      ctx.status = "failed";
      ctx.reason = record.reason ?? "STEP_FAILED";
      await writeEvidence(ctx, "failed", ctx.reason, true);
      return resultOf(ctx, null, false, "failed", ctx.reason);
    }
    await writeEvidence(ctx, "running", null, false);
  }

  const evidence = await writeEvidence(ctx, "ok", null, true);
  return resultOf(ctx, evidence, true, "ok", null);
}

/** 逆序恢复执行器自己记录的备份；无备份步骤只记录 plan 的 rollback 文本（不假装执行）。 */
export async function rollbackApply(input = {}) {
  const outDir = path.resolve(input.outDir ?? ".");
  const ts = input.ts ? String(input.ts) : null;
  const dir = resolveApplyDir(outDir, ts);
  if (!dir) {
    return {
      schemaVersion: APPLY_SCHEMA_VERSION,
      kind: "qianxing-assembly-rollback",
      ok: false,
      status: "not-found",
      reason: "未找到 apply-" + (ts ?? "*") + " 证据目录（" + outDir + "）",
      entries: [],
    };
  }
  const evidence = readJson(path.join(dir, "evidence.json"));
  if (!evidence) {
    return {
      schemaVersion: APPLY_SCHEMA_VERSION,
      kind: "qianxing-assembly-rollback",
      ok: false,
      status: "evidence-missing",
      reason: "证据目录缺少 evidence.json：" + dir,
      entries: [],
    };
  }
  const entries = [];
  const steps = Array.isArray(evidence.steps) ? evidence.steps : [];
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const summary = steps[index];
    const stepFile = summary && summary.file ? readJson(path.join(dir, summary.file)) : null;
    const backup = stepFile && stepFile.backup ? stepFile.backup : null;
    if (!backup) {
      if (stepFile && stepFile.rollback) {
        entries.push({
          stepId: summary.id,
          action: "manual",
          status: "not-executed",
          text: stepFile.rollback,
          note: "无执行器备份：按 rollback 文本人工处理",
        });
      }
      continue;
    }
    const backupPath = path.join(dir, backup.path);
    const target = backup.target ?? (evidence.context ? evidence.context.gil : null);
    if (!isFile(backupPath) || !target) {
      entries.push({ stepId: summary.id, action: "restore", status: "failed", reason: "BACKUP_MISSING", target: target, backupPath: backup.path });
      continue;
    }
    try {
      copyFileSync(backupPath, target);
      const sha = await sha256File(target);
      entries.push({
        stepId: summary.id,
        action: "restore",
        status: sha === backup.sha256 ? "restored" : "failed",
        target: target,
        backupPath: backup.path,
        sha256: sha,
        expectedSha256: backup.sha256,
      });
    } catch (error) {
      entries.push({
        stepId: summary.id,
        action: "restore",
        status: "failed",
        reason: error && error.message ? error.message : String(error),
        target: target,
        backupPath: backup.path,
      });
    }
  }
  const failed = entries.some((entry) => entry.status === "failed");
  const result = {
    schemaVersion: APPLY_SCHEMA_VERSION,
    kind: "qianxing-assembly-rollback",
    ok: !failed,
    status: failed ? "failed" : "ok",
    ts: evidence.ts ?? ts,
    dir: dir,
    entries: entries,
    restoredAt: new Date().toISOString(),
    note: "最小实现：只逆序恢复执行器自己记录的备份；无备份步骤标 manual，不执行中文 rollback 描述",
  };
  writeJson(path.join(dir, "rollback.json"), result);
  return result;
}

export function summarizeDryRun(result) {
  const lines = [];
  lines.push("装配执行（dry-run）· plan " + String(result.planHash).slice(0, 12) + " · " + (result.status === "rejected" ? "将被拒绝" : "可执行"));
  lines.push("  地图：" + (result.map.mode === "create" ? "新建「" + result.map.name + "」" : "复用 " + (result.map.mapId ?? "?")));
  lines.push("  宿主：" + result.host.root + (result.host.built ? "（已构建）" : "（未构建：执行时 host.built 前置断言会失败）"));
  lines.push("  证据：未写盘（--dry-run 不创建 apply-<ts>）");
  for (const row of result.rows) {
    const mark = row.status === "run" ? "✓" : row.status === "skip" ? "-" : "✗";
    const command = row.command.length > 0 ? row.command.join(" ") : "(无命令)";
    const missing = row.missing.length > 0 ? "  [缺 {" + row.missing.join("}, {") + "}]" : "";
    lines.push("  " + mark + " " + String(row.stage).padEnd(10) + " " + String(row.id).padEnd(30) + " " + command + missing);
    if (row.status !== "run") lines.push("      ↳ " + (row.status === "skip" ? "跳过" : "拒绝") + "：" + (row.reason ?? "UNSUPPORTED"));
  }
  lines.push("  共 " + result.rows.length + " 步：执行 " + result.rows.filter((row) => row.status === "run").length + " · 跳过 " + result.rows.filter((row) => row.status === "skip").length + " · 拒绝 " + result.rows.filter((row) => row.status === "reject").length);
  return lines.join(NL);
}

export function summarizeApply(result) {
  const lines = [];
  const statusText = result.status === "ok" ? "成功" : result.status === "failed" ? "失败（已停手）" : result.status === "rejected" ? "拒绝执行" : result.status;
  lines.push("装配执行 apply-" + (result.ts ?? "?") + " · " + statusText + " · plan " + String(result.planHash).slice(0, 12));
  if (result.evidenceDir) lines.push("  证据：" + result.evidenceDir);
  if (result.reason) lines.push("  原因：" + result.reason);
  const steps = result.steps ?? [];
  const count = (status) => steps.filter((item) => item.status === status).length;
  lines.push(
    "  步骤：成功 " + count("ok") + " · 复用 " + count("resumed") + " · 跳过 " + count("skipped") + " · 失败 " + (steps.length - count("ok") - count("resumed") - count("skipped")),
  );
  for (const item of steps) {
    const mark = item.status === "ok" ? "✓" : item.status === "resumed" ? "=" : item.status === "skipped" ? "-" : "✗";
    const tail = item.status === "ok" || item.status === "resumed" ? "" : "  " + (item.reason ?? "") + (item.error ? "：" + item.error : "");
    lines.push("  " + mark + " " + String(item.stage).padEnd(10) + " " + String(item.id).padEnd(30) + " " + item.status + tail);
  }
  if (result.sourceSha && result.sourceSha.before) {
    lines.push("  .gil sha：" + result.sourceSha.before.slice(0, 12) + " -> " + (result.sourceSha.after ? result.sourceSha.after.slice(0, 12) : "?"));
  }
  return lines.join(NL);
}

export function summarizeRollback(result) {
  const lines = [];
  lines.push("回滚 apply-" + (result.ts ?? "?") + " · " + (result.ok ? "成功" : "失败") + (result.reason ? " · " + result.reason : ""));
  for (const entry of result.entries ?? []) {
    const action = entry.action === "restore" ? "恢复" : "人工";
    lines.push("  " + entry.status + " " + action + " " + entry.stepId + (entry.backupPath ? " <- " + entry.backupPath : "") + (entry.text ? "（" + entry.text + "）" : ""));
  }
  if ((result.entries ?? []).length === 0) lines.push("  （没有需要恢复的备份）");
  return lines.join(NL);
}

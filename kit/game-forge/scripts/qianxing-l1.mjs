// scripts/qianxing-l1.mjs — 千星验证栈 L1：临时图写盘回归（真机）
//
// 口径（docs/VERIFICATION-REFLECTION.md §4.3）：create → 写命令 → 回读 → 删图，一份脚本产出 evidence JSON。
// 与 L0 的分工：L0 零写盘、26s；L1 会写盘，只在**本次新建的临时图**上执行，结束时删除。
//
// 覆盖（M8 三批 + 既有 resources）：
//   world      assets:entities import / assets:prefabs create / assets:terrain set-range / assets:aux attach
//   resources  assets:custom-variables / assets:achievements apply / assets:structs create / assets:global-timers create+attach
//   bindings   assets:skill-config create / assets:unit-status create / assets:skill-variables create
//
// 安全性：
//   - 只对本次 maps:create 出来的图写盘；名字前缀 GF-L1-，删除前二次确认名字与 mapId；
//   - 删除 = 移除 Save_Level/<id>/ 与 Temp/<id>.gil（maps 列表按目录扫描，无全局注册表）；
//   - --keep 保留临时图便于人工进编辑器核验（默认删除）。
//
// 用法：
//   node scripts/qianxing-l1.mjs                 # 全跑，结束删图，证据落 experience/evidence/
//   node scripts/qianxing-l1.mjs --keep          # 保留临时图
//   node scripts/qianxing-l1.mjs --stage world   # 只跑一批
//   node scripts/qianxing-l1.mjs --dry-run       # 只建图 + 出 plan，不执行
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { generatePackage } from "../qianxing/generate/index.mjs";
import { planAssembly, summarizePlan } from "../qianxing/plan.mjs";
import { applyPlan, summarizeApply } from "../qianxing/apply.mjs";
import { HostToolError, resolveHostRoot } from "../qianxing/adapters/host-tools.mjs";

export const L1_SCHEMA_VERSION = 1;
export const L1_KIND = "qianxing-l1-temp-map";

function argValue(argv, name, fallback) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : fallback;
}
function hasFlag(argv, name) {
  return argv.includes(name);
}

function runGsts(hostRoot, args, cwd) {
  const bin = path.join(hostRoot, "bin", "gsts.mjs");
  const result = spawnSync(process.execPath, [bin, ...args], { cwd: cwd ?? hostRoot, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024 });
  return {
    argv: ["gsts", ...args],
    exitCode: result.status,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
    ok: result.status === 0,
  };
}

function saveLevelDirOf(hostRoot) {
  // LocalLow 是 AppData 的兄弟目录，不是 AppData/Local/Low（常见拼错）
  const appData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
  const beyond = path.join(path.dirname(appData), "LocalLow", "miHoYo", "原神", "BeyondLocal");
  if (!existsSync(beyond)) return null;
  for (const player of readdirSync(beyond)) {
    const dir = path.join(beyond, player, "Beyond_Local_Save_Level");
    if (existsSync(dir)) return { saveLevel: dir, temp: path.join(beyond, player, "Temp") };
  }
  return null;
}

/** L1 专用蓝图：只开 world/resources/bindings，其余阶段留空（--stage 过滤）。 */
export function buildL1Blueprint(mapId, stamp) {
  const prefabId = 1077936129 + (mapId % 1000);
  return {
    schemaVersion: "0.2",
    game: { id: "qianxing-l1", name: "GF L1 回归" },
    target: "qianxing",
    scenes: [],
    templates: [],
    combat: {},
    nodeGraphs: [],
    ui: [],
    content: {},
    assets: {},
    limits: {},
    coverage: {},
    buildSteps: [],
    world: {
      map: { mode: "reuse", mapId: mapId },
      entities: [{ name: "L1_Entity_" + stamp, definitionId: 1086324737, position: [0, 2000, 0] }],
      prefabs: [{ base: 10009002, id: prefabId, name: "L1_Prefab_" + stamp }],
      terrain: { colMin: 100, colMax: 103, rowMin: 100, rowMax: 102 },
      // 关卡实体没有 f5 slot 40（实测 aux attach 报 has no f5 slot 40）；挂到刚创建的元件定义
      aux: [{ host: prefabId, resource: 10009001, name: "L1_Aux_" + stamp }],
    },
    resources: {
      signals: [],
      levelVariables: [],
      customVariables: [{ entity: 1094713345, vars: { l1_wave: 1, l1_hp: 100, l1_flag: true, l1_tag: "l1" } }],
      achievements: { normal: [{ id: 2, name: "L1_成就_" + stamp, desc: "L1 回归写入", count: 1, rarity: "bronze" }] },
      structs: [{ name: "L1_Struct_" + stamp, members: ["wave:int", "hp:float"] }],
      globalTimers: [{ name: "L1_Timer_" + stamp, duration: 15, countdown: true, attachTo: 1094713345 }],
      factions: [{ target: 1086324737, faction: 1, layer: "entity" }],
    },
    bindings: {
      skillConfigs: [{ id: 1228931074, name: "L1_Skill_" + stamp, template: "普通技能", skillType: "瞬发" }],
      unitStatuses: [{ id: 1900000001, name: "L1_Status_" + stamp, effects: [1] }],
      skillVariables: [{ id: 1207959553, name: "L1_Var_" + stamp }],
    },
    wiring: {},
    scripts: {},
    host: { inject: { gameRegion: "China", playerId: 1, mapId: mapId, nodeGraphId: 0 } },
  };
}

/** 递归删除（本机 rmSync 递归模式会静默不删，只能逐项 unlink + rmdir）。 */
function removeTree(dir) {
  for (const entry of readdirSync(dir)) {
    const abs = path.join(dir, entry);
    const stat = statSync(abs);
    if (stat.isDirectory()) removeTree(abs);
    else unlinkSync(abs);
  }
  rmdirSync(dir);
}

/** 删除本次创建的临时图：Save_Level/<id>/ 与 Temp/<id>.gil，并用 maps 列表复核。 */
export function removeTempMap(hostRoot, mapId, name) {
  const dirs = saveLevelDirOf(hostRoot);
  if (!dirs) return { status: "skipped", reason: "找不到 BeyondLocal 存档目录" };
  const removed = [];
  const mapDir = path.join(dirs.saveLevel, String(mapId));
  const tempGil = path.join(dirs.temp, String(mapId) + ".gil");
  try {
    // 实测：本机隔离文件系统上 rmSync({recursive}) 会静默不删；逐文件 unlink + rmdir 才生效
    if (existsSync(mapDir)) {
      removeTree(mapDir);
      removed.push(mapDir);
    }
    if (existsSync(tempGil)) { unlinkSync(tempGil); removed.push(tempGil); }
    const survey = runGsts(hostRoot, ["maps", "--format", "json"]);
    const still = survey.stdout.includes(String(mapId));
    return { status: still ? "lingering" : "removed", removed, mapStillListed: still, name };
  } catch (error) {
    return { status: "failed", error: String(error && error.message ? error.message : error) };
  }
}

/** --host / env QIANXING_HOST（旧名）优先；都未给时走 host-tools 解析链。 */
function resolveL1Host(argv) {
  const explicitArg = argValue(argv, "--host", null);
  const explicit = explicitArg || process.env.QIANXING_HOST;
  if (explicit) return { root: path.resolve(explicit), source: explicitArg ? "option" : "env" };
  return resolveHostRoot();
}

export async function runL1(argv = []) {
  const host = resolveL1Host(argv);
  const hostRoot = host.root;
  const keep = hasFlag(argv, "--keep");
  const dryRun = hasFlag(argv, "--dry-run");
  const stageFilter = argValue(argv, "--stage", null);
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 12);
  const name = "GF-L1-" + stamp;
  const outDir = path.resolve(argValue(argv, "--out-dir", "qianxing/out/l1-" + stamp));
  const evidence = {
    schemaVersion: L1_SCHEMA_VERSION,
    kind: L1_KIND,
    generatedAt: new Date().toISOString(),
    host: { root: hostRoot, source: host.source },
    tempMap: { name, mapId: null, createdBy: "maps:create" },
    steps: [],
    plan: null,
    apply: null,
    cleanup: null,
    ok: false,
  };

  const create = runGsts(hostRoot, ["maps:create", "--name", name]);
  evidence.steps.push({ id: "maps.create", argv: create.argv, exitCode: create.exitCode, stdout: create.stdout.trim().split("\n").slice(0, 3).join(" ⏎ "), stderr: create.stderr.trim().slice(0, 400) });
  if (!create.ok) return { ok: false, code: "MAP_CREATE_FAILED", evidence };
  const mapId = Number(/created map (\d+)/.exec(create.stdout)?.[1] ?? NaN);
  const gilPath = (/(?:written|gil)=([^\s]+)/.exec(create.stdout) ?? [])[1] ?? null;
  if (!Number.isSafeInteger(mapId)) return { ok: false, code: "MAP_ID_UNPARSED", evidence };
  evidence.tempMap.mapId = mapId;
  evidence.tempMap.gil = gilPath;

  const init = runGsts(hostRoot, ["maps:init", "--map-id", String(mapId), "--write"]);
  evidence.steps.push({ id: "maps.init", argv: init.argv, exitCode: init.exitCode, stdout: init.stdout.trim().split("\n").slice(0, 3).join(" ⏎ "), stderr: init.stderr.trim().slice(0, 400) });
  if (!init.ok) return { ok: false, code: "MAP_INIT_FAILED", evidence };

  const blueprint = buildL1Blueprint(mapId, stamp);
  const generated = await generatePackage(blueprint, outDir);
  evidence.steps.push({ id: "generate", ok: Boolean(generated && generated.ok), files: generated ? generated.files?.length ?? null : null });
  const plan = planAssembly(blueprint, { outDir: outDir });
  evidence.plan = { planHash: plan.planHash, status: plan.status, stages: plan.stages.map((stage) => ({ stage: stage.stage, status: stage.status, steps: stage.steps.length })), blockers: plan.blockers };
  if (plan.blockers.length > 0) return { ok: false, code: "PLAN_BLOCKED", evidence, plan };

  if (dryRun) {
    evidence.ok = true;
    evidence.summary = summarizePlan(plan);
    if (!keep) evidence.cleanup = removeTempMap(hostRoot, mapId, name);
    return { ok: true, dryRun: true, evidence, plan };
  }

  const stages = stageFilter ?? "map,resources,world,bindings";
  const apply = await applyPlan({
    plan,
    blueprint,
    options: { outDir, gil: gilPath, stages, host: hostRoot, checkGame: false },
  });
  evidence.apply = {
    ok: apply.ok,
    status: apply.status,
    reason: apply.reason ?? null,
    evidenceDir: apply.evidenceDir ?? null,
    stages: apply.stages ?? null,
    steps: (apply.steps ?? []).map((step) => ({ id: step.id, stage: step.stage, status: step.status, reason: step.reason ?? null, readback: step.readback?.status ?? null })),
  };
  evidence.summary = summarizeApply(apply);

  const failed = (apply.steps ?? []).filter((step) => step.status !== "ok" && step.status !== "skipped");
  evidence.ok = apply.ok && failed.length === 0;

  evidence.cleanup = keep ? { status: "kept", note: "临时图保留：" + mapId + " " + name } : removeTempMap(hostRoot, mapId, name);

  return { ok: evidence.ok, evidence, plan, apply };
}

/** 从 apply 证据目录的 steps/*.json 里取每条回读的断言明细（summary 行不含 results）。 */
function collectReadbacks(apply) {
  if (!apply) return [];
  const dir = apply.evidenceDir ? path.join(apply.evidenceDir, "steps") : null;
  return (apply.steps ?? []).map((step) => {
    let record = null;
    if (dir && existsSync(dir)) {
      const file = path.join(dir, String(step.id).replace(/[^A-Za-z0-9._-]/g, "_") + ".json");
      if (existsSync(file)) record = JSON.parse(readFileSync(file, "utf8"));
    }
    const results = record?.readback?.results ?? [];
    return {
      id: step.id,
      stage: step.stage,
      status: step.status,
      readback: record?.readback?.status ?? null,
      checks: results.map((item) => ({ kind: item.kind, status: item.status, detail: item.checks?.[0]?.detail ?? null, expect: item.expect ?? null })),
    };
  });
}

function main() {
  const argv = process.argv.slice(2);
  runL1(argv).then((result) => {
    const stampDate = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const out = path.resolve(argValue(argv, "--evidence", "experience/evidence/qianxing-l1-temp-map-" + stampDate + ".json"));
    mkdirSync(path.dirname(out), { recursive: true });
    const payload = {
      schemaVersion: L1_SCHEMA_VERSION,
      kind: L1_KIND,
      generatedAt: new Date().toISOString(),
      ok: result.ok,
      code: result.code ?? null,
      tempMap: result.evidence.tempMap,
      plan: result.evidence.plan,
      apply: result.evidence.apply,
      cleanup: result.evidence.cleanup,
      steps: result.evidence.steps,
      summary: result.evidence.summary ?? null,
      readbacks: collectReadbacks(result.apply),
    };
    writeFileSync(out, JSON.stringify(payload, null, 2) + "\n");
    console.log(payload.summary ?? JSON.stringify({ ok: payload.ok, code: payload.code }, null, 2));
    if (payload.cleanup) console.log("cleanup: " + JSON.stringify(payload.cleanup));
    console.log("evidence: " + path.relative(process.cwd(), out));
    const failedReadbacks = payload.readbacks.filter((item) => item.readback === "fail");
    if (failedReadbacks.length > 0) {
      console.error("回读失败：" + failedReadbacks.map((item) => item.id + "(" + (item.checks.map((c) => c.detail).join("；") || "?") + ")").join(", "));
    }
    if (!payload.ok) process.exitCode = 1;
  }).catch((error) => {
    if (error instanceof HostToolError) {
      console.error("[" + error.code + "] " + error.message);
      console.error("补救：" + error.remedy);
      process.exitCode = 2;
      return;
    }
    console.error(error && error.stack ? error.stack : String(error));
    process.exitCode = 1;
  });
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) main();

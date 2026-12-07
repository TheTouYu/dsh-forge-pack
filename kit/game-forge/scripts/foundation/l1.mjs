#!/usr/bin/env node
// scripts/foundation/l1.mjs — L1 写入/回读底座一条命令（契约：docs/foundation/L1-CONTRACT.md §4）
//
// 编排：verify-map --keep（建图/init/resync/回读，保留临时图）→ verify-resources --map-id（结构体/信号/变量
//      写后回读 + 真实负例 + resync 收口）→ 合并 L1-EVIDENCE.json →（默认）verify-map --delete 删临时图。
//
// 用法：
//   node scripts/foundation/l1.mjs                            # 建图→资源→合并→删图
//   node scripts/foundation/l1.mjs --keep-user                # 保留临时图（U-L1-01 编辑器核验用）
//   node scripts/foundation/l1.mjs --out qianxing/out/foundation-l1/<ts> --record experience/foundation/l1
//   node scripts/foundation/l1.mjs --json
// 退出码：0 全过；1 有断言不过；2 环境错误（宿主/存档目录不可用）。
//
// 纪律：只写自建 GF-F1- 临时图；默认删图（--keep-user 保留）；产物默认 gitignored，--record 才入库。
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const DEFAULT_PLAYER_ID = 110170759;
const DEFAULT_STRUCT_MEMBERS = "hp:int,label:str";

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function parseArgs(argv) {
  const out = {
    playerId: DEFAULT_PLAYER_ID,
    out: null,
    record: null,
    keepUser: false,
    json: false,
    structMembers: DEFAULT_STRUCT_MEMBERS,
    host: null,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--player-id") out.playerId = Number(next());
    else if (arg === "--out") out.out = next();
    else if (arg === "--record") out.record = next();
    else if (arg === "--keep-user") out.keepUser = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--struct-members") out.structMembers = String(next() || DEFAULT_STRUCT_MEMBERS);
    else if (arg === "--host") out.host = next();
    else if (arg === "--dry-run") out.dryRun = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  return out;
}

function runStep(label, script, args) {
  const scriptPath = path.join(HERE, script);
  const result = spawnSync(process.execPath, [scriptPath, ...args], { cwd: ROOT, encoding: "utf8", timeout: 600000, maxBuffer: 64 * 1024 * 1024 });
  return {
    label,
    argv: [script, ...args],
    exitCode: result.status,
    ok: result.status === 0,
    stdoutTail: String(result.stdout || "").split("\n").slice(-6).join("\n"),
    stderrTail: String(result.stderr || "").split("\n").slice(-6).join("\n"),
  };
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

function rel(from, to) {
  return path.relative(from, to).replaceAll("\\", "/");
}

/** 合并 map + resources 两份证据为契约 §3 口径（map 段取 map-evidence 的 tempMap/paths/readback，资源段取 resources 的 L1-EVIDENCE）。 */
export function mergeL1Evidence({ mapEvidence, resourcesContract, steps, outDir, keepUser }) {
  const tempMap = (mapEvidence && mapEvidence.tempMap) || {};
  const paths = (mapEvidence && mapEvidence.paths) || {};
  const readback = (mapEvidence && mapEvidence.readback) || {};
  const entryOf = (phase) => (readback[phase] && readback[phase].entry) || {};
  const resources = resourcesContract || {};
  const mapOk = Boolean(mapEvidence && mapEvidence.ok === true);
  const resourcesOk = Boolean(resources.ok === true);
  const saveShaBefore = entryOf("create").sha256 ?? null;
  const saveShaAfter = entryOf("init").sha256 ?? null;
  const tempShaAfterResync = entryOf("resync").sha256 ?? null;
  const resyncOk = Boolean(saveShaAfter && tempShaAfterResync && saveShaAfter === tempShaAfterResync);
  // 证据自洽：resources 段若声明 mapId，必须与 map 段同一张图。
  const resourceMapId = resources.map && resources.map.mapId != null ? resources.map.mapId : null;
  const consistent = resourceMapId === null ? false : resourceMapId === tempMap.mapId;
  const problems = [];
  if (!mapOk) problems.push("map 证据 ok=false");
  if (!resourcesOk) problems.push("resources 证据 ok=false");
  if (!resyncOk) problems.push("resync 后 Save/Temp sha 不同源");
  if (!consistent) problems.push("resources 段 mapId(" + resourceMapId + ") 与 map 段(" + (tempMap.mapId ?? "null") + ") 不一致");
  const merged = {
    schemaVersion: 1,
    kind: "foundation-l1-evidence",
    generatedAt: new Date().toISOString(),
    ok: mapOk && resourcesOk && resyncOk && consistent,
    problems,
    host: (mapEvidence && mapEvidence.host) || resources.host || resources.hostCommit || null,
    hostCommit: (mapEvidence && mapEvidence.host && mapEvidence.host.commit) || resources.hostCommit || null,
    env: (mapEvidence && mapEvidence.env) || resources.env || {},
    map: {
      mapId: tempMap.mapId ?? null,
      name: tempMap.name ?? null,
      saveGil: paths.saveGil ?? (resources.map && resources.map.saveGil) ?? null,
      tempGil: paths.editorTempGil ?? (resources.map && resources.map.tempGil) ?? null,
      saveShaBefore,
      saveShaAfter,
      tempShaAfterResync,
      resyncOk,
      editorVisibleSlot: "experience/foundation/user-evidence/U-L1-01/",
      kept: Boolean(keepUser),
    },
    structs: resources.structs ?? null,
    signals: resources.signals ?? null,
    variables: resources.variables ?? null,
    compile: resources.compile ?? null,
    negative: Array.isArray(resources.negative) ? resources.negative : [],
    cleanup: (mapEvidence && mapEvidence.cleanup) || { status: keepUser ? "kept" : "unknown" },
    userEvidence: "experience/foundation/user-evidence/U-L1-01/",
    mapEvidencePath: rel(outDir, path.join(outDir, "map", "map-evidence.json")),
    resourcesEvidencePath: rel(outDir, path.join(outDir, "resources", "resources-evidence.json")),
    steps: steps.map((step) => ({ label: step.label, exitCode: step.exitCode, ok: step.ok })),
  };
  return merged;
}

function usage() {
  return [
    "L1 写入/回读一条命令：node scripts/foundation/l1.mjs [--player-id 110170759] [--out <dir>] [--record <dir>] [--keep-user] [--json]",
    "默认：建图(--keep)→资源写后回读→合并证据→删图。--keep-user 保留图给 U-L1-01。退出码 0/1/2。",
  ].join("\n");
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(usage() + "\n");
    return 0;
  }
  const outDir = path.resolve(options.out || path.join("qianxing", "out", "foundation-l1", stamp()));
  mkdirSync(outDir, { recursive: true });
  const commonArgs = ["--player-id", String(options.playerId), "--out", path.join(outDir, "map")];
  if (options.host) commonArgs.push("--host", options.host);
  const steps = [];

  // 1) 建图 + init + resync + 回读（保留图，供 2) 复用与 U 证据）
  const mapStepArgs = [...commonArgs, "--keep"];
  if (options.dryRun) mapStepArgs.push("--dry-run");
  steps.push(runStep("verify-map", "verify-map.mjs", mapStepArgs));
  if (!steps[0].ok) {
    return finish({ options, outDir, steps, merged: null, code: options.dryRun ? 0 : 1 });
  }
  if (options.dryRun) {
    return finish({ options, outDir, steps, merged: null, code: 0 });
  }
  const mapEvidence = readJson(path.join(outDir, "map", "map-evidence.json"));
  const tempMap = (mapEvidence && mapEvidence.tempMap) || {};
  if (!mapEvidence || tempMap.mapId == null) {
    process.stderr.write("foundation-l1: 解析 map-evidence.json 失败（缺 tempMap.mapId）\n");
    // 安全兜底：已经建了图就尽量删掉，别在用户存档里留垃圾。
    if (tempMap.mapId != null && tempMap.name) {
      const cleanupArgs = ["--delete-map-id", String(tempMap.mapId), "--confirm-name", String(tempMap.name), "--player-id", String(options.playerId), "--out", path.join(outDir, "cleanup")];
      runStep("verify-map-delete", "verify-map.mjs", cleanupArgs);
    }
    return 2;
  }
  const mapId = tempMap.mapId;
  const mapName = tempMap.name;

  // 2) 资源层写后回读（复用同一张临时图，不删）
  const resourceArgs = ["--map-id", String(mapId), "--player-id", String(options.playerId), "--out", path.join(outDir, "resources"), "--struct-members", options.structMembers];
  if (options.host) resourceArgs.push("--host", options.host);
  steps.push(runStep("verify-resources", "verify-resources.mjs", resourceArgs));

  // 3) 合并证据
  const resourcesContract = readJson(path.join(outDir, "resources", "L1-EVIDENCE.json"));
  const merged = mergeL1Evidence({ mapEvidence, resourcesContract, steps, outDir, keepUser: options.keepUser });
  merged.ok = merged.ok && steps[1].ok;
  writeJson(path.join(outDir, "L1-EVIDENCE.json"), merged);

  // 4) 默认删图（--keep-user 保留给用户核验）
  if (!options.keepUser) {
    const cleanupArgs = ["--delete-map-id", String(mapId), "--confirm-name", String(mapName || ""), "--player-id", String(options.playerId), "--out", path.join(outDir, "cleanup")];
    if (options.host) cleanupArgs.push("--host", options.host);
    const cleanupStep = runStep("verify-map-delete", "verify-map.mjs", cleanupArgs);
    steps.push(cleanupStep);
    const deleteEvidence = readJson(path.join(outDir, "cleanup", "map-delete-evidence.json"));
    merged.cleanup = (deleteEvidence && deleteEvidence.cleanup) || { status: cleanupStep.ok ? "removed" : "failed" };
    merged.ok = merged.ok && cleanupStep.ok;
    writeJson(path.join(outDir, "L1-EVIDENCE.json"), merged);
  }

  return finish({ options, outDir, steps, merged, code: merged.ok ? 0 : 1 });
}

function finish({ options, outDir, steps, merged, code }) {
  if (options.record) {
    const recordDir = path.resolve(options.record);
    mkdirSync(recordDir, { recursive: true });
    if (merged) {
      writeJson(path.join(recordDir, "L1-EVIDENCE.json"), merged);
      const mapEv = path.join(outDir, "map", "map-evidence.json");
      if (existsSync(mapEv)) copyFileSync(mapEv, path.join(recordDir, "L1-MAP-EVIDENCE.json"));
      const resEv = path.join(outDir, "resources", "resources-evidence.json");
      if (existsSync(resEv)) copyFileSync(resEv, path.join(recordDir, "L1-RESOURCES-EVIDENCE.json"));
    }
    writeJson(path.join(recordDir, "L1-RUN.json"), {
      schemaVersion: 1,
      kind: "foundation-l1-run",
      generatedAt: new Date().toISOString(),
      command: "node scripts/foundation/l1.mjs" + (options.keepUser ? " --keep-user" : ""),
      outDir: rel(process.cwd(), outDir),
      summary: { ok: Boolean(merged && merged.ok), steps: steps.map((step) => ({ label: step.label, exitCode: step.exitCode, ok: step.ok })) },
      map: merged ? merged.map : null,
      cleanup: merged ? merged.cleanup : null,
    });
  }
  const summary = {
    ok: Boolean(merged && merged.ok),
    outDir: rel(process.cwd(), outDir),
    steps: steps.map((step) => ({ label: step.label, ok: step.ok, exitCode: step.exitCode })),
    map: merged ? { mapId: merged.map.mapId, name: merged.map.name, saveShaAfter: merged.map.saveShaAfter, tempShaAfterResync: merged.map.tempShaAfterResync, kept: merged.map.kept } : null,
    signals: merged ? merged.signals && merged.signals.name : null,
    structs: merged ? merged.structs && merged.structs.name : null,
    negative: merged ? (merged.negative || []).map((item) => item.id + ":" + item.pass) : [],
    cleanup: merged ? merged.cleanup : null,
  };
  if (options.json) process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
  else {
    const lines = [];
    lines.push("L1 写入/回读：" + (summary.ok ? "通过" : "失败"));
    lines.push("  输出：" + summary.outDir);
    for (const step of summary.steps) lines.push("  " + (step.ok ? "PASS" : "FAIL") + " " + step.label + "（exit " + step.exitCode + "）");
    if (summary.map) lines.push("  地图：" + summary.map.mapId + " " + summary.map.name + (summary.map.kept ? "（保留 U-L1-01）" : "") + " · Save==Temp " + (summary.map.saveShaAfter === summary.map.tempShaAfterResync ? "✓ " + String(summary.map.saveShaAfter).slice(0, 12) + "…" : "✗"));
    if (summary.signals) lines.push("  信号：" + summary.signals + " · 结构体：" + (summary.structs || "-"));
    if (summary.negative.length) lines.push("  负例：" + summary.negative.join(", "));
    process.stdout.write(lines.join("\n") + "\n");
  }
  return code;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write("foundation-l1: " + (error && error.message ? error.message : String(error)) + "\n");
      process.exit(error && error.code === "ARGS_INVALID" ? 2 : 1);
    }
  );
}

export { main, mergeL1Evidence as mergeEvidence };

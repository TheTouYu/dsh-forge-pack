#!/usr/bin/env node
// scripts/foundation/l0.mjs — L0 感知底座一条命令（契约：docs/foundation/L0-CONTRACT.md §4.7）
//
// 做什么：blueprint → generatePackage → 模拟器 save → loadArchive → playStart → PNG/日志/场景快照
//        → 布局审计 → 感知门禁；负例矩阵逐条断言「按指定 code/check id 红」。
//
// 用法：
//   node scripts/foundation/l0.mjs --case base --out qianxing/out/foundation-l0/<ts>
//   node scripts/foundation/l0.mjs --case all  --out qianxing/out/foundation-l0/<ts>
//   node scripts/foundation/l0.mjs --case all  --record experience/foundation/l0
//   node scripts/foundation/l0.mjs --case base --game qianxing/adapt/fixtures/test-game   # 走 buildGame 真实工程链
//   node scripts/foundation/l0.mjs --case all --json
//
// 退出码：0 断言全过（base 绿 + 每个负例按指定 code/id 红）；1 有断言不过；2 环境错误（模拟器/构建不可用）。
//
// 红线：默认 out 落 gitignored 的 qianxing/out/；tracked 证据必须显式 --record（P0 教训：默认写 evidence 会覆盖证据）。
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildGame, detectHost } from "../../qianxing/pipeline.mjs";
import { generatePackage } from "../../qianxing/generate/index.mjs";
import {
  disposeSimulator,
  loadSave,
  openSimulator,
  playGet,
  playScreenshot,
  resolveSimulator,
  startPlay,
} from "../../qianxing/sim/session.mjs";
import { buildSimulatorSave } from "../../qianxing/sim/save.mjs";
import { auditScene } from "../../qianxing/verify/audit.mjs";
import { evaluatePerceptionGate } from "../../qianxing/verify/perception-gate.mjs";
import { L0_CASES, applyCase, loadBaseBlueprint } from "./l0-cases.mjs";

const SCHEMA_VERSION = 1;
// QAX diag 日志格式：[qax] module=<m> op=<op> ok=<0|1> <tail>；module=bind 证明生成的 Lua 真在模拟器 OnStart 跑过并做了控件绑定。
// 注：生成 Lua 目前不调 QAX.boot.enter（boot 插桩缺口记 L2 债），所以不用 boot marker。
const DEFAULT_REQUIRED_MARKERS = ["[qax] module=bind"];
const LOG_TEXT_LIMIT = 20000;
const LOG_TAIL_LIMIT = 30;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function usage() {
  return [
    "L0 感知底座：node scripts/foundation/l0.mjs [--case base|<id>|all] [--out <dir>] [--record <dir>]",
    "  [--game <dir>] [--canvas pc-16-9] [--sim-root <dir>] [--host <dir>] [--markers a,b] [--json]",
    "退出码：0 全过 / 1 断言不过 / 2 环境错误",
  ].join("\n");
}

function parseArgs(argv) {
  const out = {
    cases: "base",
    out: null,
    record: null,
    game: null,
    canvas: "pc-16-9",
    simRoot: null,
    host: null,
    json: false,
    markers: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--case") out.cases = String(next() || "base");
    else if (arg === "--out") out.out = next();
    else if (arg === "--record") out.record = next();
    else if (arg === "--game") out.game = next();
    else if (arg === "--canvas") out.canvas = String(next() || "pc-16-9");
    else if (arg === "--sim-root") out.simRoot = next();
    else if (arg === "--host") out.host = next();
    else if (arg === "--json") out.json = true;
    else if (arg === "--markers") out.markers = String(next() || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  return out;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function sha256Buffer(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function sha256File(file) {
  try {
    return sha256Buffer(readFileSync(file));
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

function latestMtimeMs(dir) {
  let latest = 0;
  if (!existsSync(dir)) return latest;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".lua")) continue;
    try {
      latest = Math.max(latest, statSync(path.join(dir, name)).mtimeMs);
    } catch {
      // ignore
    }
  }
  return latest;
}

function asLogList(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  for (const key of ["entries", "rows", "lines", "tail"]) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

function normalizeLogs(value) {
  const list = asLogList(value);
  const text = list
    .map((entry) => (typeof entry === "string" ? entry : JSON.stringify(entry)))
    .join("\n")
    .slice(0, LOG_TEXT_LIMIT);
  return { total: list.length, tail: list.slice(-LOG_TAIL_LIMIT), text };
}

function luaMtimes(dir) {
  const times = [];
  if (!existsSync(dir)) return times;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".lua")) continue;
    try {
      times.push(statSync(path.join(dir, name)).mtimeMs);
    } catch {
      // ignore
    }
  }
  return times.sort((a, b) => a - b);
}

function countTextNodes(scene) {
  const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];
  return nodes.filter((n) => n.kind === "textbox" || n.kind === "textwindow").length;
}

async function detectHostSafe(hostRoot) {
  try {
    // 宿主根解析走套件统一口径（--host → QIANXING_HOST_ROOT → QIANXING_HOST → qianxing.config.json → 记录值）；
    // pipeline.detectHost 不传 root 时不会自己找宿主，所以先 resolveHostRoot 再 detect。
    const { resolveHostRoot } = await import("../../qianxing/adapters/host-tools.mjs");
    const resolved = resolveHostRoot({ hostRoot: hostRoot ?? undefined });
    const host = await detectHost({ root: resolved.root ?? resolved });
    return { ok: Boolean(host && host.found), commit: host?.commit ?? null, root: host?.root ?? null, built: Boolean(host?.built) };
  } catch {
    return { ok: false, commit: null, root: null, built: false };
  }
}

/** 跑一个真实 case：构建 → save → 模拟器 → 审计 → 证据。失败抛错（environment=true 表示环境不可用）。 */
async function runCase({ caseDef, outDir, canvasId, simRoot, hostRoot, gameDir, markers = DEFAULT_REQUIRED_MARKERS }) {
  const caseId = caseDef.id;
  const caseDir = path.join(outDir, "cases", caseId);
  const buildDir = path.join(caseDir, "build");
  mkdirSync(caseDir, { recursive: true });

  let blueprint;
  let buildFiles = 0;
  const buildWarnings = [];
  if (gameDir) {
    const built = await buildGame(gameDir, { outDir: buildDir, host: hostRoot ?? undefined, compile: false });
    blueprint = built.blueprint;
    buildFiles = (built.files || []).length;
    buildWarnings.push(...(built.warnings || []));
  } else {
    const base = loadBaseBlueprint();
    blueprint = caseDef.kind === "real" ? caseDef.mutateBlueprint(base) : base;
    const generated = await generatePackage(blueprint, buildDir, {});
    buildFiles = (generated.files || []).length;
    buildWarnings.push(...(generated.warnings || []));
  }

  const savePath = path.join(caseDir, "save.json");
  const save = buildSimulatorSave({ buildDir, blueprint, outPath: savePath, canvasId });
  const saveStat = existsSync(savePath) ? statSync(savePath) : null;

  const open = await openSimulator({ root: simRoot ?? undefined, workspacePath: caseDir });
  if (!open || open.ok !== true) {
    const error = new Error("模拟器不可用：" + ((open && open.reason) || "unknown"));
    error.environment = true;
    throw error;
  }
  const controller = open.controller;
  let play = null;
  let get = null;
  let shot = null;
  try {
    const loaded = await loadSave(controller, savePath);
    if (!loaded || loaded.ok !== true) throw new Error("save 加载失败：" + ((loaded && loaded.reason) || "unknown"));
    play = await startPlay(controller, { canvasId });
    if (!play || play.ok !== true) throw new Error("playStart 失败：" + ((play && play.reason) || "unknown"));
    get = await playGet(controller, { view: true, inspect: true });
    shot = await playScreenshot(controller);
  } finally {
    await disposeSimulator(controller);
  }
  if (!get || get.ok !== true) throw new Error("playGet 失败：" + ((get && get.reason) || "unknown"));
  if (!shot || shot.ok !== true) throw new Error("playScreenshot 失败：" + ((shot && shot.reason) || "unknown"));

  const png = Buffer.isBuffer(shot.png) ? shot.png : Buffer.from(shot.png || []);
  const shotsDir = path.join(caseDir, "shots");
  mkdirSync(shotsDir, { recursive: true });
  const shotPath = path.join(shotsDir, caseId + ".png");
  writeFileSync(shotPath, png);
  const sceneDir = path.join(caseDir, "scene");
  mkdirSync(sceneDir, { recursive: true });
  const scene = get.snapshot?.scene ?? null;
  const scenePath = path.join(sceneDir, caseId + ".json");
  writeJson(scenePath, scene);
  const logsDir = path.join(caseDir, "logs");
  mkdirSync(logsDir, { recursive: true });
  const clientLogs = normalizeLogs(get.logs);
  const serverLogs = normalizeLogs(get.serverLogs);
  writeJson(path.join(logsDir, caseId + ".json"), { logs: clientLogs, serverLogs });

  const canvasWidth = Number(get.width ?? get.snapshot?.canvasWidth ?? play.width ?? 0);
  const canvasHeight = Number(get.height ?? get.snapshot?.canvasHeight ?? play.height ?? 0);
  const audit = auditScene({ scene, canvasWidth, canvasHeight, screenshot: { png, width: canvasWidth, height: canvasHeight } });
  if (!audit || typeof audit !== "object" || !Array.isArray(audit.checks) || audit.checks.length === 0) {
    throw new Error("auditScene 返回值非法（应含 checks[]）：" + JSON.stringify(audit).slice(0, 200));
  }
  const auditPath = path.join(caseDir, "audit", caseId + ".json");
  writeJson(auditPath, audit);

  const host = await detectHostSafe(hostRoot);
  const evidence = {
    schemaVersion: SCHEMA_VERSION,
    kind: "foundation-l0-evidence",
    generatedAt: new Date().toISOString(),
    case: caseId,
    hostCommit: host.commit,
    env: {
      node: process.version,
      simRoot: open.root ?? simRoot ?? null,
      simVersion: open.version ?? null,
      canvasId,
    },
    source: {
      gameDir: gameDir ? rel(outDir, path.resolve(gameDir)) : null,
      blueprintPath: rel(outDir, path.join(buildDir, "blueprint.json")),
      buildDir: rel(outDir, buildDir),
      luaLatestMtimeMs: latestMtimeMs(path.join(buildDir, "lua")),
      luaMtimes: luaMtimes(path.join(buildDir, "lua")),
    },
    build: { ok: buildFiles > 0, files: buildFiles, warnings: buildWarnings.slice(0, 50) },
    save: {
      path: rel(outDir, savePath),
      bytes: save.bytes ?? (saveStat ? saveStat.size : 0),
      sha256: save.sha256 ?? sha256File(savePath),
      mtimeMs: saveStat ? saveStat.mtimeMs : 0,
      panels: save.panels ?? 0,
      controls: save.controls ?? 0,
      scripts: save.scripts ?? 0,
      warnings: save.warnings ?? [],
      unsupported: save.unsupported ?? [],
    },
    play: {
      started: true,
      running: play.running === true,
      canvasId: play.canvasId ?? canvasId,
      width: canvasWidth,
      height: canvasHeight,
      frame: Number(get.frame ?? shot.frame ?? 0),
      logs: clientLogs,
      serverLogs,
    },
    screenshot: {
      path: rel(outDir, shotPath),
      width: Number(shot.width ?? canvasWidth),
      height: Number(shot.height ?? canvasHeight),
      bytes: png.length,
      sha256: sha256Buffer(png),
      magic: png.subarray(0, 8).equals(PNG_MAGIC) ? "image/png" : "unknown",
    },
    scene: { path: rel(outDir, scenePath), nodes: Array.isArray(scene?.nodes) ? scene.nodes.length : 0, textNodes: countTextNodes(scene) },
    audit: { path: rel(outDir, auditPath), ok: audit.ok === true, checks: audit.checks, counts: audit.counts ?? {} },
    gate: null,
  };
  evidence.gate = evaluatePerceptionGate(evidence, { requireMarkers: markers });
  writeJson(path.join(caseDir, "evidence.json"), evidence);
  return evidence;
}

function auditFailIds(evidence) {
  const checks = evidence?.audit?.checks ?? [];
  return checks.filter((check) => check && check.status === "fail").map((check) => check.id);
}

function gateCodesFrom(evidence) {
  const gate = evidence?.gate ?? {};
  return (gate.failures ?? []).map((failure) => failure && failure.code).filter(Boolean);
}

function assertBase(evidence) {
  const problems = [];
  if (!evidence || evidence.kind !== "foundation-l0-evidence") problems.push("evidence 缺失或 kind 不符");
  if (evidence?.gate?.ok !== true) problems.push("gate 应为绿，实际 failures=" + JSON.stringify(gateCodesFrom(evidence)));
  if (evidence?.audit?.ok !== true) problems.push("audit 应为绿，实际 fail=" + JSON.stringify(auditFailIds(evidence)));
  if (evidence?.screenshot?.magic !== "image/png") problems.push("截图不是 PNG");
  if (!(evidence?.screenshot?.width > 0) || !(evidence?.screenshot?.height > 0)) problems.push("截图宽高非法");
  if (!(evidence?.play?.logs?.total > 0)) problems.push("客户端日志为 0 条");
  if (!(evidence?.scene?.nodes > 0)) problems.push("场景节点为 0");
  if (!evidence?.hostCommit) problems.push("缺 hostCommit");
  return problems;
}

function assertRealCase(caseDef, evidence) {
  const problems = [];
  const expectedAudit = (caseDef.expect && caseDef.expect.audit) || [];
  const failIds = auditFailIds(evidence);
  for (const id of expectedAudit) {
    if (!failIds.includes(id)) problems.push("audit 未命中指定失败 check：" + id + "（实际 " + JSON.stringify(failIds) + "）");
  }
  if (evidence?.gate?.ok !== false) problems.push("gate 应为红但为绿");
  if (expectedAudit.length > 0 && !gateCodesFrom(evidence).includes("E_AUDIT_FAILED")) {
    problems.push("gate failures 未含 E_AUDIT_FAILED（实际 " + JSON.stringify(gateCodesFrom(evidence)) + "）");
  }
  return problems;
}

function assertEvidenceCase(caseDef, evidence) {
  const problems = [];
  const expectedCodes = (caseDef.expect && caseDef.expect.gate) || [];
  const codes = gateCodesFrom(evidence);
  for (const code of expectedCodes) {
    if (!codes.includes(code)) problems.push("gate 未命中指定 code：" + code + "（实际 " + JSON.stringify(codes) + "）");
  }
  if (evidence?.gate?.ok !== false) problems.push("gate 应为红但为绿");
  return problems;
}

async function safelyRunCase(args) {
  try {
    return { evidence: await runCase(args), error: null };
  } catch (error) {
    if (error && error.environment) throw error;
    return { evidence: null, error };
  }
}

async function runAll(options) {
  const outDir = path.resolve(options.out || path.join("qianxing", "out", "foundation-l0", stamp()));
  mkdirSync(outDir, { recursive: true });
  const sim = resolveSimulator({ root: options.simRoot ?? undefined });
  if (!sim || sim.found !== true) {
    throw Object.assign(new Error("模拟器不可用：" + JSON.stringify((sim && sim.warnings) || [])), { environment: true });
  }
  const selectedIds = options.cases === "all" ? L0_CASES.map((c) => c.id) : options.cases === "base" ? [] : [options.cases];
  const caseDefs = selectedIds.map((id) => {
    const found = L0_CASES.find((c) => c.id === id);
    if (!found) {
      throw Object.assign(new Error("未知 case：" + id + "（可用：" + L0_CASES.map((c) => c.id).join(", ") + "）"), { code: "ARGS_INVALID" });
    }
    return found;
  });
  const baseDef = { id: "base", kind: "base", description: "正例：base blueprint → 构建 → save → 模拟器渲染" };
  const matrix = {
    schemaVersion: SCHEMA_VERSION,
    kind: "foundation-l0-matrix",
    generatedAt: new Date().toISOString(),
    hostCommit: null,
    env: { node: process.version, simRoot: sim.root, canvasId: options.canvas, outDir: rel(process.cwd(), outDir) },
    cases: [],
    summary: { total: 0, pass: 0, fail: 0 },
  };

  const markers = options.markers ?? DEFAULT_REQUIRED_MARKERS;
  const baseRun = await safelyRunCase({ caseDef: baseDef, outDir, canvasId: options.canvas, simRoot: sim.root, hostRoot: options.host, gameDir: options.game ? path.resolve(options.game) : null, markers });
  const baseEvidence = baseRun.evidence;
  if (baseEvidence) matrix.hostCommit = baseEvidence.hostCommit;
  const baseProblems = baseRun.error ? ["执行异常：" + (baseRun.error.message || String(baseRun.error))] : assertBase(baseEvidence);
  matrix.cases.push({
    id: "base",
    kind: "base",
    expect: {},
    actual: baseEvidence
      ? { gateOk: baseEvidence.gate?.ok ?? null, gateCodes: gateCodesFrom(baseEvidence), auditOk: baseEvidence.audit?.ok ?? null, auditFails: auditFailIds(baseEvidence), logs: baseEvidence.play?.logs?.total ?? 0, nodes: baseEvidence.scene?.nodes ?? 0, screenshot: baseEvidence.screenshot }
      : null,
    problems: baseProblems,
    pass: baseProblems.length === 0,
  });

  for (const def of caseDefs) {
    let evidence = null;
    let problems;
    if (def.kind === "evidence") {
      if (!baseEvidence) {
        problems = ["依赖 base 证据但 base 失败"];
      } else {
        try {
          const clone = JSON.parse(JSON.stringify(baseEvidence));
          const applied = applyCase(def.id, { evidence: clone });
          evidence = applied && applied.evidence ? applied.evidence : clone;
          evidence.gate = evaluatePerceptionGate(evidence, { requireMarkers: markers });
          writeJson(path.join(outDir, "cases", def.id, "evidence.json"), evidence);
          problems = assertEvidenceCase(def, evidence);
        } catch (error) {
          problems = ["执行异常：" + (error && error.message ? error.message : String(error))];
        }
      }
    } else {
      const run = await safelyRunCase({ caseDef: def, outDir, canvasId: options.canvas, simRoot: sim.root, hostRoot: options.host, gameDir: null, markers });
      evidence = run.evidence;
      problems = run.error ? ["执行异常：" + (run.error.message || String(run.error))] : assertRealCase(def, evidence);
    }
    matrix.cases.push({
      id: def.id,
      kind: def.kind,
      description: def.description ?? "",
      expect: def.expect ?? {},
      actual: evidence
        ? { gateOk: evidence.gate?.ok ?? null, gateCodes: gateCodesFrom(evidence), auditOk: evidence.audit?.ok ?? null, auditFails: auditFailIds(evidence) }
        : null,
      problems,
      pass: problems.length === 0,
    });
  }

  for (const row of matrix.cases) {
    matrix.summary.total += 1;
    if (row.pass) matrix.summary.pass += 1;
    else matrix.summary.fail += 1;
  }
  matrix.ok = matrix.summary.fail === 0;
  writeJson(path.join(outDir, "matrix.json"), matrix);

  if (options.record) {
    const recordDir = path.resolve(options.record);
    mkdirSync(recordDir, { recursive: true });
    copyFileSync(path.join(outDir, "matrix.json"), path.join(recordDir, "L0-EVIDENCE.json"));
    const baseCaseDir = path.join(outDir, "cases", "base");
    for (const sub of ["shots", "scene", "audit", "logs", "evidence"]) {
      const src = path.join(baseCaseDir, sub);
      if (!existsSync(src)) continue;
      const dest = path.join(recordDir, sub);
      mkdirSync(dest, { recursive: true });
      for (const name of readdirSync(src)) copyFileSync(path.join(src, name), path.join(dest, name));
    }
    writeJson(path.join(recordDir, "L0-RUN.json"), {
      schemaVersion: SCHEMA_VERSION,
      kind: "foundation-l0-run",
      generatedAt: new Date().toISOString(),
      command: "node scripts/foundation/l0.mjs --case " + options.cases + " --record " + rel(process.cwd(), recordDir),
      outDir: rel(process.cwd(), outDir),
      matrix: rel(process.cwd(), path.join(outDir, "matrix.json")),
      hostCommit: matrix.hostCommit,
      summary: matrix.summary,
      cases: matrix.cases.map((c) => ({ id: c.id, kind: c.kind, pass: c.pass, problems: c.problems })),
    });
  }
  return { outDir, matrix };
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(usage() + "\n");
    return 0;
  }
  const { outDir, matrix } = await runAll(options);
  if (options.json) {
    process.stdout.write(JSON.stringify(matrix, null, 2) + "\n");
  } else {
    const lines = [];
    lines.push("L0 感知底座：" + (matrix.ok ? "通过" : "失败") + "（" + matrix.summary.pass + "/" + matrix.summary.total + " case）");
    lines.push("  输出：" + rel(process.cwd(), outDir));
    lines.push("  宿主：" + (matrix.hostCommit || "未探测到") + " · 模拟器：" + (matrix.env.simRoot || "未解析") + " · 画布：" + matrix.env.canvasId);
    for (const row of matrix.cases) {
      lines.push("  " + (row.pass ? "PASS" : "FAIL") + " " + row.id + "（" + row.kind + "）" + (row.problems.length ? "：" + row.problems.join("；") : ""));
    }
    if (options.record) lines.push("  证据：" + rel(process.cwd(), path.resolve(options.record)));
    process.stdout.write(lines.join("\n") + "\n");
  }
  return matrix.ok ? 0 : 1;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      const environment = Boolean(error && error.environment);
      process.stderr.write("foundation-l0: " + (error && error.message ? error.message : String(error)) + "\n");
      process.exit(environment ? 2 : 1);
    }
  );
}

export { main, runAll };

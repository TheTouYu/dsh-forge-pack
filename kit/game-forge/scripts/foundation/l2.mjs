#!/usr/bin/env node
// scripts/foundation/l2.mjs — L2 运行时底座一条命令（契约：docs/foundation/L2-CONTRACT.md §5）
//
// 编排（同一张临时图，宿主写盘串行）：
//   l2-ui.mjs（P2/P3/P5 装配 + 控件树回读 + Lua 三同步/mount）→ 保留图
//   → l2-logic.mjs（图占位→编译→注入→挂载→回读，同一张图）→
//   → l2-ref.mjs（模拟器渲染 + 参考差分三档 + 与 .gil 回读交叉判据）→ 合并证据 →（默认）删临时图。
//
// 用法：
//   node scripts/foundation/l2.mjs                     # 全链（含宿主写盘）
//   node scripts/foundation/l2.mjs --keep              # 保留临时图给 U-L2-01 核验
//   node scripts/foundation/l2.mjs --skip-host         # 只跑模拟器侧（离线；exit 2 表示宿主缺失而非失败）
//   node scripts/foundation/l2.mjs --record experience/foundation/l2
//   node scripts/foundation/l2.mjs --json
// 退出码：0 全过；1 有闸门红；2 环境错误（宿主/模拟器不可用）。
//
// 纪律：只写自建 GF-F2- 临时图；默认删图（--keep 保留）；产物默认 gitignored，--record 才入库（脱敏）。
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { mapPathCandidates, removeTree, resolveSaveLocations } from "./verify-map.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const DEFAULT_OUT_ROOT = path.join("qianxing", "out", "foundation-l2");
const STEP_TIMEOUT_MS = 900000;
// 本机存在多账号（110170759 / 301462706）时子脚本必须显式给 playerId，否则 exit 2「存档目录不可用」。
// 参考图/历史证据都在 110170759；用 --player-id 可覆盖。
export const DEFAULT_PLAYER_ID = 110170759;

export const L2_EVIDENCE_KIND = "foundation-l2-evidence";
export const L2_SCHEMA_VERSION = 1;
export const L2_GATE_CODES = Object.freeze([
  "E_L2_UI_FAILED",
  "E_L2_WRITE_CHAIN_FAILED",
  "E_L2_LOGIC_FAILED",
  "E_L2_REF_FAILED",
  "E_L2_CROSS_PRODUCT_MISMATCH",
  "E_L2_CLIENT_RUN_MISSING",
  "E_L2_CLEANUP_FAILED",
  "E_L2_HOST_UNAVAILABLE",
]);
/** 客户端走查锚点（qianxing/lua/CONTRACT.md §1）：f23 里必须出现这一行才算真机脚本跑了。 */
export const L2_CLIENT_MARKER = "[qax] module=l2-subject";

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function parseArgs(argv) {
  const out = {
    keep: false,
    skipHost: false,
    json: false,
    mapId: null,
    name: null,
    stamp: null,
    out: null,
    record: null,
    host: null,
    playerId: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--keep") out.keep = true;
    else if (arg === "--skip-host") out.skipHost = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--map-id") out.mapId = Number(next());
    else if (arg === "--name") out.name = next();
    else if (arg === "--stamp") out.stamp = next();
    else if (arg === "--out") out.out = next();
    else if (arg === "--record") out.record = next();
    else if (arg === "--host") out.host = next();
    else if (arg === "--player-id") out.playerId = Number(next());
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  return out;
}

/** 子脚本统一跑法：node <script> <args...>；stdout/stderr 全量捕获（证据里只留摘要）。 */
function runStep(label, script, args, { cwd = ROOT, timeout = STEP_TIMEOUT_MS } = {}) {
  const started = Date.now();
  const run = spawnSync(process.execPath, [path.join(HERE, script), ...args], {
    cwd,
    encoding: "utf8",
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: "0" },
  });
  const stdout = String(run.stdout ?? "");
  const stderr = String(run.stderr ?? "");
  return {
    label,
    script,
    args,
    exitCode: run.status,
    signal: run.signal ?? null,
    ok: run.status === 0,
    ms: Date.now() - started,
    stdout,
    stderr,
    summary: summarize(stdout, 1600),
    errorSummary: summarize(stderr, 800),
  };
}

function summarize(text, limit) {
  const lines = String(text).split(/\r?\n/).filter((line) => line.trim().length > 0);
  const picked = lines.slice(-24).join("\n");
  return picked.length > limit ? picked.slice(-limit) : picked;
}

/** 子脚本证据发现：先看固定文件名，再退回 stdout 里的 JSON 块。 */
const EVIDENCE_CANDIDATES = [
  "evidence.json",
  "L2-UI-EVIDENCE.json",
  "L2-FIXMAP-EVIDENCE.json",
  "L2-LOGIC-EVIDENCE.json",
  "L2-REF-EVIDENCE.json",
  "run.json",
  "L2-RUN.json",
];

function findEvidence(dir, step) {
  if (dir && existsSync(dir)) {
    for (const name of EVIDENCE_CANDIDATES) {
      const file = path.join(dir, name);
      if (existsSync(file)) {
        try {
          return { path: file, value: JSON.parse(readFileSync(file, "utf8")) };
        } catch {
          /* 换下一个候选 */
        }
      }
    }
  }
  const text = step.stdout || "";
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return { path: null, value: JSON.parse(text.slice(start, end + 1)) };
    } catch {
      /* 没有可解析 JSON */
    }
  }
  return { path: null, value: null };
}

/** 从子证据里取闸门布尔：子脚本各写各的，这里只做「有没有红」的统一判读。 */
function gatesOf(evidence) {
  if (!evidence || typeof evidence !== "object") return null;
  const candidates = [evidence.gates, evidence.checks, evidence.gate];
  for (const raw of candidates) {
    if (Array.isArray(raw)) {
      const failed = raw.filter((g) => g && (g.ok === false || g.status === "fail" || g.status === "red"));
      return { total: raw.length, failed: failed.map((g) => g.id ?? g.code ?? "?") };
    }
  }
  return null;
}

function negativeOf(evidence) {
  if (!evidence || typeof evidence !== "object") return null;
  const raw = evidence.negative ?? evidence.negatives ?? null;
  // 子脚本两种形状都收：数组 [{id,pass}] 或对象 { a:{...}, b:{...} }
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? Object.entries(raw).map(([key, value]) => ({ id: key, ...(value && typeof value === "object" ? value : { pass: value }) }))
      : null;
  if (!list) return null;
  // 子脚本三种「过」的写法都收：pass:true / ok:true / status:"pass"（logic 用 status 口径）。
  const passed = list.filter((n) => n && (n.pass === true || n.ok === true || n.status === "pass"));
  return {
    total: list.length,
    passed: passed.length,
    ids: list.map((n) => n && (n.id ?? n.code ?? "?")),
  };
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(USAGE() + "\n");
    return 0;
  }
  const stampValue = options.stamp || stamp();
  const runDir = path.resolve(options.out || path.join(DEFAULT_OUT_ROOT, stampValue));
  mkdirSync(runDir, { recursive: true });
  const mapName = options.name || "GF-F2-" + stampValue;

  const steps = [];
  const evidence = {
    schemaVersion: L2_SCHEMA_VERSION,
    kind: L2_EVIDENCE_KIND,
    generatedAt: new Date().toISOString(),
    command: ["node", "scripts/foundation/l2.mjs", ...argv],
    env: { node: process.version, mapName, runDir: rel(runDir), playerId: options.playerId ?? DEFAULT_PLAYER_ID },
    map: options.mapId ? { mapId: options.mapId, name: options.name ?? null, created: false } : null,
    paths: {},
    subject: null,
    steps: [],
    gates: [],
    negative: [],
    cleanup: null,
  };

  // ---- 1) UI 侧（含建图）：只有它建图，后续复用同一张 -------------------------
  if (!options.skipHost) {
    // 几何不交给 l2-ui 写：宿主的 --position 吃编辑器绝对坐标（1600×900，中心 800,450），
    // 我们在 l2-ui 里传的是中心系设计坐标 ⇒ wire 存 (x−800,y−450)，整屏左下塌陷；
    // 而 l2-ui 的几何回读加回 (800,450)，所以「201/201 position 一致」是同坐标系自证的假绿（D-032）。
    // 唯一正确写者是 l2-gilfix（设计坐标 +800,450）+ gilpatch，所以编排链里 l2-ui 一律 --no-geometry。
    const uiArgs = ["--json", "--no-geometry", "--out", path.join(runDir, "ui")];
    if (options.mapId) uiArgs.push("--map-id", String(options.mapId));
    else {
      // 建图名字由 l2-ui 自己按 GF-F2-UI-<ts> 分配（它有自己的临时图前缀闸）；
      // 编排器不指定 --name，避免撞名闸；--keep 让图留给 logic 用，收尾由本脚本删。
      uiArgs.push("--keep");
      if (options.name) uiArgs.push("--name", options.name);
    }
    if (options.host) uiArgs.push("--host", options.host);
    uiArgs.push("--player-id", String(options.playerId ?? DEFAULT_PLAYER_ID));
    const ui = runStep("ui", "l2-ui.mjs", uiArgs);
    steps.push(ui);
    const uiEvidence = findEvidence(path.join(runDir, "ui"), ui);
    evidence.paths.ui = uiEvidence.value ? (uiEvidence.path ?? rel(path.join(runDir, "ui"))) : null;
    if (uiEvidence.value) {
      evidence.subject = uiEvidence.value.subject ?? evidence.subject;
      evidence.paths.p2 = uiEvidence.value.paths?.p2 ?? null;
      evidence.paths.p3 = uiEvidence.value.paths?.p3 ?? null;
      evidence.paths.p5 = uiEvidence.value.paths?.p5 ?? null;
      evidence.paths.tree = uiEvidence.value.tree ?? null;
      evidence.paths.lua = uiEvidence.value.lua ?? null;
      evidence.paths.simulatorOnly = uiEvidence.value.simulatorOnly ?? null;
      if (uiEvidence.value.map) evidence.map = { ...uiEvidence.value.map, created: !options.mapId };
      const neg = negativeOf(uiEvidence.value);
      if (neg) evidence.negative.push({ step: "ui", ...neg });
    }
    if (!ui.ok) {
      evidence.gates.push({ id: "E_L2_UI_FAILED", ok: false, detail: "l2-ui 退出码 " + ui.exitCode });
      return finish(evidence, steps, options, runDir, 1);
    }
    evidence.map = evidence.map ?? {};
    evidence.map.saveGil = String(uiEvidence.value?.map?.saveGil ?? "");

    // ---- 1b) 写盘链（同一张图）：gilfix spec → gilpatch → scripts update → resync → 写后自读 ----
    // 宿主 CLI 对 client-* 的文本/颜色/素材字段逐字拒绝（契约 §1.2b-2/3），几何坐标也只有直写 wire 才对，
    // 所以这一段不能省：省了就是"控件数量对、位置错、文本白、图元黑星"的假绿。
    const uiEvidenceFile = path.join(runDir, "ui", "evidence.json");
    if (evidence.map.mapId && existsSync(uiEvidenceFile)) {
      const fixmap = runStep("fixmap", "l2-fixmap.mjs", [
        "--json",
        "--map-id", String(evidence.map.mapId),
        "--ui-evidence", uiEvidenceFile,
        "--out", path.join(runDir, "fixmap"),
        "--player-id", String(options.playerId ?? DEFAULT_PLAYER_ID),
        // 本进程刚建出来的图：静置窗口没有意义（l2-ui 写完不到 2s），传 0 免假红；
        // 复用别人的图（--map-id）时保留默认 2000ms，防止和编辑器保存撞车。
        "--min-age-ms", evidence.map.created ? "0" : "2000",
        "--write",
      ]);
      steps.push(fixmap);
      const fixmapEvidence = findEvidence(path.join(runDir, "fixmap"), fixmap);
      const doc = fixmapEvidence.value ?? {};
      evidence.paths.writeChain = fixmapEvidence.value ? rel(path.join(runDir, "fixmap")) : null;
      evidence.writeChain = {
        ok: Boolean(fixmap.ok && doc.ok !== false),
        mode: doc.mode ?? null,
        gil: doc.gil ? { sha256Before: doc.gil.sha256Before ?? null, sha256After: doc.gil.sha256After ?? null, bytesAfter: doc.gil.bytesAfter ?? null, tempShaAfter: doc.gil.tempShaAfter ?? null } : null,
        images: doc.images ?? null,
        texts: doc.texts ?? null,
        lua: doc.lua ?? null,
        checks: Array.isArray(doc.checks) ? doc.checks.map((item) => ({ id: item.id, ok: item.ok, detail: item.detail })) : [],
      };
      if (!fixmap.ok) {
        evidence.gates.push({ id: "E_L2_WRITE_CHAIN_FAILED", ok: false, detail: "l2-fixmap 退出码 " + fixmap.exitCode + (doc.failReason ? "：" + doc.failReason : "") });
        return finish(evidence, steps, options, runDir, 1);
      }
    } else {
      evidence.gates.push({ id: "E_L2_WRITE_CHAIN_FAILED", ok: false, detail: "缺 l2-ui 证据或 saveGil，无法在同一张图上跑写盘链" });
      return finish(evidence, steps, options, runDir, 1);
    }

    // ---- 2) 逻辑侧（同一张图）：图占位→编译→注入→挂载 ------------------------
    if (evidence.map && evidence.map.mapId) {
      const logicArgs = ["--json", "--map-id", String(evidence.map.mapId), "--out", path.join(runDir, "logic")];
      if (evidence.map.name) logicArgs.push("--confirm-name", String(evidence.map.name));
      if (options.host) logicArgs.push("--host", options.host);
      logicArgs.push("--player-id", String(options.playerId ?? DEFAULT_PLAYER_ID));
      const logic = runStep("logic", "l2-logic.mjs", logicArgs);
      steps.push(logic);
      const logicEvidence = findEvidence(path.join(runDir, "logic"), logic);
      evidence.paths.logic = logicEvidence.value ? (logicEvidence.path ?? rel(path.join(runDir, "logic"))) : null;
      if (logicEvidence.value) {
        evidence.paths.graph = logicEvidence.value.graph ?? logicEvidence.value.paths?.graph ?? null;
        evidence.paths.mount = logicEvidence.value.mount ?? logicEvidence.value.paths?.mount ?? null;
        evidence.paths.f22 = logicEvidence.value.f22 ?? logicEvidence.value.paths?.f22 ?? null;
        const neg = negativeOf(logicEvidence.value);
        if (neg) evidence.negative.push({ step: "logic", ...neg });
      }
      if (!logic.ok) {
        evidence.gates.push({ id: "E_L2_LOGIC_FAILED", ok: false, detail: "l2-logic 退出码 " + logic.exitCode });
        return finish(evidence, steps, options, runDir, 1);
      }
    } else {
      evidence.gates.push({ id: "E_L2_LOGIC_FAILED", ok: false, detail: "l2-ui 没回读到 mapId，无法在同一张图上做逻辑侧" });
      return finish(evidence, steps, options, runDir, 1);
    }
  }

  // ---- 3) 参考差分（含与 .gil 回读的交叉判据） --------------------------------
  const refArgs = ["--json", "--out", path.join(runDir, "ref")];
  if (evidence.paths.ui && !options.skipHost) {
    refArgs.push("--l2-evidence", path.resolve(ROOT, evidence.paths.ui));
    // 契约 §3：渲染证据必须来自由 .gil 派生的存档（否则又是"从蓝图另写一份"的自己验证自己）。
    if (evidence.map && evidence.map.saveGil) {
      refArgs.push("--from-gil", String(evidence.map.saveGil), "--player-id", String(options.playerId ?? DEFAULT_PLAYER_ID));
    }
  }
  const ref = runStep("ref", "l2-ref.mjs", refArgs);
  steps.push(ref);
  const refEvidence = findEvidence(path.join(runDir, "ref"), ref);
  evidence.paths.ref = refEvidence.value ? (refEvidence.path ?? rel(path.join(runDir, "ref"))) : null;
  if (refEvidence.value) {
    evidence.render = refEvidence.value.render ?? null;
    evidence.reference = refEvidence.value.reference ?? null;
    evidence.crossProduct = refEvidence.value.crossProduct ?? refEvidence.value.structure ?? null;
    const neg = negativeOf(refEvidence.value);
    if (neg) evidence.negative.push({ step: "ref", ...neg });
  }
  if (!ref.ok) {
    evidence.gates.push({ id: "E_L2_REF_FAILED", ok: false, detail: "l2-ref 退出码 " + ref.exitCode, stdout: summarize(ref.stdout, 4000) });
  }

  // ---- 4) 真机客户端走查（f23）：日志必须证明客户端 Lua 真跑了 ---------------------------------
  // 三态（l2-client-run.mjs）：verified(0) / red(1) / pending-user(2，用户还没试玩，不算失败)。
  // 只有 red 进闸门；pending 记进证据，让下一轮/用户试玩后复跑。
  let clientRunExit = 0;
  if (!options.skipHost && evidence.map && evidence.map.mapId) {
    const clientArgs = [
      "--json",
      "--map-id", String(evidence.map.mapId),
      "--marker", L2_CLIENT_MARKER,
    ];
    if (evidence.map.saveGil) clientArgs.push("--since", String(evidence.map.saveGil));
    if (options.playerId) clientArgs.push("--player-id", String(options.playerId));
    const clientRun = runStep("client-run", "l2-client-run.mjs", clientArgs);
    steps.push(clientRun);
    const parsed = (() => {
      const text = clientRun.stdout || "";
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      if (start < 0 || end <= start) return null;
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        return null;
      }
    })();
    const status = parsed?.gate ?? (clientRun.exitCode === 0 ? "verified" : clientRun.exitCode === 1 ? "red" : "pending-user");
    evidence.clientRun = {
      status,
      ok: status === "verified",
      marker: L2_CLIENT_MARKER,
      since: evidence.map.saveGil || null,
      logsScanned: parsed?.logsScanned ?? parsed?.scanned ?? null,
      f22: parsed?.f22 ?? null,
      f23: parsed?.f23 ?? null,
      detail: parsed?.detail ?? null,
    };
    if (status === "red") {
      evidence.gates.push({ id: "E_L2_CLIENT_RUN_MISSING", ok: false, detail: parsed?.detail ?? "f23 里没有客户端脚本自证行" });
    } else if (status === "error") {
      evidence.gates.push({ id: "E_L2_CLIENT_RUN_MISSING", ok: false, detail: "l2-client-run 参数/环境错：" + String(parsed?.detail ?? clientRun.stderr.slice(-200)) });
      clientRunExit = 2;
    }
  } else {
    evidence.clientRun = { status: "skipped", ok: false, detail: options.skipHost ? "--skip-host：不读真机日志" : "没有 mapId" };
  }

  return finish(evidence, steps, options, runDir, ref.ok ? clientRunExit === 2 ? 2 : 0 : 1);
}

/** 收尾：删临时图（--keep 保留）→ 写证据 → 打印摘要 → exit code。 */
function finish(evidence, steps, options, runDir, code) {
  evidence.steps = steps.map((step) => ({
    label: step.label,
    exitCode: step.exitCode,
    ok: step.ok,
    ms: step.ms,
    stdout: step.summary,
    stderr: step.errorSummary,
  }));

  if (!options.keep && !options.skipHost && evidence.map && evidence.map.mapId && evidence.map.created) {
    // 删图必须显式给 playerId：本机多账号（110170759 / 301462706）时 resolveSaveLocations 会拒绝猜。
    const cleanup = removeTempMap({ ...evidence.map, playerId: options.playerId ?? DEFAULT_PLAYER_ID });
    evidence.cleanup = cleanup;
    if (cleanup && cleanup.status === "error") {
      evidence.gates.push({ id: "E_L2_CLEANUP_FAILED", ok: false, detail: cleanup.detail ?? "删图失败" });
      code = code === 0 ? 1 : code;
    }
  } else if (evidence.map && evidence.map.mapId) {
    evidence.cleanup = { status: options.keep ? "kept" : "skipped", mapId: evidence.map.mapId, name: evidence.map.name ?? null };
  }

  // 闸门汇总：子脚本各档红 = 本 Run 红
  const hardFailures = evidence.gates.filter((g) => g.ok === false);
  evidence.ok = code === 0 && hardFailures.length === 0;
  evidence.negativeSummary = evidence.negative.reduce(
    (acc, item) => ({ total: acc.total + (item.total ?? 0), passed: acc.passed + (item.passed ?? 0) }),
    { total: 0, passed: 0 },
  );

  const evidencePath = path.join(runDir, "L2-EVIDENCE.json");
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + "\n");
  evidence.artifact = rel(evidencePath);

  if (options.record) {
    const recordDir = path.resolve(options.record);
    mkdirSync(recordDir, { recursive: true });
    writeFileSync(path.join(recordDir, "L2-EVIDENCE.json"), JSON.stringify(redact(evidence, options), null, 2) + "\n");
  }

  if (options.json) process.stdout.write(JSON.stringify(evidence, null, 2) + "\n");
  else process.stdout.write(renderSummary(evidence) + "\n");
  return evidence.ok ? 0 : code === 0 ? 1 : code;
}

/** 删图：复用 l2-ui 的 removeUiTempMap（逐项 unlink + rmdir，rmSync 递归会静默不删）。 */
/**
 * 删图：Save_Level/<id>/ 递归 + 平铺 .gil + Temp 兄弟目录 + quirk 目录。
 * 逐项 unlink + rmdir —— 本机 rmSync({recursive:true}) 会静默不删（见 verify-map.mjs removeTree）。
 * 名字前缀不符一律拒绝删除（临时图纪律）。
 */
function removeTempMap(map) {
  try {
    if (typeof map.name !== "string" || !map.name.startsWith("GF-F2-")) {
      return { status: "error", detail: "拒绝删除非 GF-F2- 临时图：" + JSON.stringify(map.name ?? null) };
    }
    const { saveLevelDir } = resolveSaveLocations({ playerIdArg: map.playerId ?? null });
    const candidates = mapPathCandidates({ saveLevelDir, mapId: map.mapId });
    const removed = [];
    if (existsSync(candidates.mapDir)) {
      removeTree(candidates.mapDir);
      removed.push(candidates.mapDir);
    }
    for (const file of [candidates.saveFlat, candidates.editorTemp, candidates.saveLevelTempQuirk]) {
      if (existsSync(file) && !removed.includes(file)) {
        unlinkSafe(file);
        removed.push(file);
      }
    }
    return { status: removed.length > 0 ? "removed" : "absent", mapId: map.mapId, name: map.name, removed };
  } catch (error) {
    return { status: "error", detail: error && error.message ? error.message : String(error) };
  }
}

function unlinkSafe(file) {
  // 单独文件删除：目录要先删空再 rmdir（本机 rmSync recursive 静默失败，所以逐项处理）
  if (statSync(file).isDirectory()) removeTree(file);
  else unlinkSync(file);
}
function renderSummary(evidence) {
  const lines = [];
  lines.push("L2 运行时底座：" + (evidence.ok ? "通过" : "未通过"));
  if (evidence.map) lines.push("  临时图：" + (evidence.map.name ?? "?") + " · mapId " + evidence.map.mapId + "（" + (evidence.cleanup?.status ?? "?") + "）");
  if (evidence.render) {
    const nodes = evidence.render.sceneNodes ?? "?";
    const kinds = evidence.render.kinds ? Object.entries(evidence.render.kinds).map(([k, v]) => k + " " + v).join(" / ") : null;
    lines.push("  渲染：" + nodes + " nodes" + (kinds ? "（" + kinds + "）" : "") + " · " + (evidence.render.distinctColors ?? "?") + " 色 · 纯白 " + (evidence.render.whiteRatio ?? "?") + (evidence.render.textFits === true ? " · 文字 fits" : ""));
  }
  if (evidence.writeChain) {
    const wc = evidence.writeChain;
    const img = wc.images;
    const txt = wc.texts;
    lines.push(
      "  写盘链：" + (wc.ok ? "通过" : "未通过") +
        (img ? " · 图片三字段 " + String(img.withColor ?? "?") + "/" + String(img.expected ?? "?") + "（mismatch " + String(Array.isArray(img.mismatch) ? img.mismatch.length : "?") + "）" : "") +
        (txt ? " · 文本 textColor " + String(txt.withColor ?? "?") + "/" + String(txt.expected ?? "?") + "（mismatch " + String(Array.isArray(txt.mismatch) ? txt.mismatch.length : "?") + "）" : "")
    );
  }
  if (evidence.negativeSummary) lines.push("  负例：" + evidence.negativeSummary.passed + " / " + evidence.negativeSummary.total + " 命中");
  for (const step of evidence.steps) lines.push("  · " + step.label + " exit=" + step.exitCode + " " + (step.ms / 1000).toFixed(1) + "s");
  if (evidence.clientRun) lines.push("  真机 f23：" + String(evidence.clientRun.status) + (evidence.clientRun.status === "pending-user" ? "（用户试玩后才会有证据，按契约不算失败）" : ""));
  for (const gate of evidence.gates) lines.push("  ✗ " + gate.id + " —— " + (gate.detail ?? ""));
  if (evidence.artifact) lines.push("  证据：" + evidence.artifact);
  return lines.join("\n");
}

/** 证据脱敏（--record）：把本机绝对路径换成占位符。 */
function redact(value) {
  const text = JSON.stringify(value, null, 2);
  const replaced = text
    .split(ROOT.replace(/\\/g, "/")).join("")
    .split(ROOT).join("");
  try {
    return JSON.parse(replaced);
  } catch {
    return value;
  }
}

function rel(p) {
  return path.relative(ROOT, p).split(path.sep).join("/");
}

function USAGE() {
  return [
    "L2 运行时底座一条命令（契约 docs/foundation/L2-CONTRACT.md §5）",
    "",
    "用法：node scripts/foundation/l2.mjs [--keep] [--skip-host] [--record <dir>] [--json] [--map-id <id>] [--name <n>] [--host <dir>] [--player-id <id>]",
    "",
    "链：l2-ui --no-geometry（装配）→ l2-fixmap --write（几何/文本/图片三件套 + Lua 三同步 + resync）",
    "    → l2-logic（服务端图）→ l2-ref --from-gil（.gil 派生渲染 + 参考差分三档）→ l2-client-run（f23 真机走查，pending 不算失败）",
    "",
    "  --keep       保留临时图（U-L2-01 用户核验用）",
    "  --skip-host  只跑模拟器侧（无宿主/离线；宿主缺失时 exit 2）",
    "  --record     evidence 落入指定目录（脱敏）",
  ].join("\n");
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    if (error && error.code === "ARGS_INVALID") {
      process.stderr.write("foundation-l2: " + error.message + "\n");
      process.exit(2);
    }
    process.stderr.write("foundation-l2: " + (error && error.message ? error.message : String(error)) + "\n");
    process.exit(1);
  }
}

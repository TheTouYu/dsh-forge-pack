// qianxing/sim/session.mjs — L0 模拟器适配器 · 会话层（契约 docs/foundation/L0-CONTRACT.md §4.1 / §1）
//
// 职责：解析模拟器根、打开 SimulatorController、loadArchive、play(start/get)、playScreenshot、stop、dispose。
// 约束：
// - 模拟器仓库只读（H:/@home/h/miliastra-beyond-simulator），本文件只 import 不写。
// - Windows 上动态 import 必须走 pathToFileURL（裸 H:/ 字符串会失败，契约 §1.1-1）。
// - play worker 是 worker_threads：调用方必须 await disposeSimulator()，否则进程不退出。
// - 控制器 play() 的超时是模块级常量（env QXQY_PLAY_TIMEOUT_MS，默认 8000）；openSimulator 在
//   首次 import controller 前把它抬到 >= 30s，并额外用 AbortController 做逐调用超时。
import { existsSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const SIM_KIND = "qianxing-simulator";
/** 记录值：Lead 已核实的本机模拟器仓库路径（只读参考）。 */
export const RECORDED_SIM_ROOT = "H:/@home/h/miliastra-beyond-simulator";
export const DEFAULT_PLAY_TIMEOUT_MS = 30000;

const CONTROLLER_REL = "studio/host/controller.js";
const STUDIO_REL = "studio/index.js";
const MIN_CONTROLLER_TIMEOUT_MS = 60000;
const LOG_TEXT_LIMIT = 20000;
const LOG_TAIL_LIMIT = 10;

const controllerModuleCache = new Map();

function trimRoot(value) {
  return String(value || "").trim().replace(/[\\/]+$/, "");
}

function controllerPaths(root) {
  return {
    controllerPath: join(root, ...CONTROLLER_REL.split("/")),
    studioPath: join(root, ...STUDIO_REL.split("/")),
  };
}

/**
 * 解析模拟器根：参数 root → env QXQY_SIM_ROOT → 记录值 RECORDED_SIM_ROOT。
 * @returns {{ found:boolean, root:string, controllerPath:string, studioPath:string, source:"param"|"env"|"recorded"|"none", warnings:string[] }}
 */
export function resolveSimulator({ root } = {}) {
  const warnings = [];
  const candidates = [];
  const explicit = trimRoot(root);
  if (explicit) candidates.push({ root: explicit, source: "param" });
  const fromEnv = trimRoot(process.env.QXQY_SIM_ROOT);
  if (fromEnv) candidates.push({ root: fromEnv, source: "env" });
  candidates.push({ root: RECORDED_SIM_ROOT, source: "recorded" });
  for (const candidate of candidates) {
    const paths = controllerPaths(candidate.root);
    if (existsSync(paths.controllerPath) && existsSync(paths.studioPath)) {
      return { found: true, root: candidate.root, ...paths, source: candidate.source, warnings };
    }
    warnings.push("模拟器根不存在或不完整（" + candidate.source + "）：" + candidate.root);
  }
  return { found: false, root: "", controllerPath: "", studioPath: "", source: "none", warnings };
}

function toPosix(value) {
  return String(value).replaceAll("\\", "/");
}

function isInside(parent, child) {
  const rel = relative(parent, child);
  return Boolean(rel) && !rel.startsWith("..") && !isAbsolute(rel);
}

function failResult(reason, extra = {}) {
  return { ok: false, reason: String(reason || "unknown error"), ...extra };
}

async function importControllerModule(sim) {
  const key = sim.controllerPath;
  if (!controllerModuleCache.has(key)) {
    controllerModuleCache.set(key, import(pathToFileURL(sim.controllerPath).href));
  }
  return controllerModuleCache.get(key);
}

/**
 * 打开模拟器控制器。workspacePath 必须是已存在的目录（默认 process.cwd()）；
 * loadSave 只接受 workspace 内的相对路径（controller.loadArchive 的硬约束）。
 * @returns {Promise<{ok:boolean, root?:string, workspacePath?:string, controllerPath?:string, studioPath?:string, controller?:object, reason?:string, warnings:string[]}>}
 */
export async function openSimulator({ root, workspacePath } = {}) {
  const sim = resolveSimulator({ root });
  const warnings = [...sim.warnings];
  if (!sim.found) {
    return failResult("未找到模拟器（顺序：参数 root → QXQY_SIM_ROOT → " + RECORDED_SIM_ROOT + "）", {
      root: "",
      controller: null,
      warnings,
    });
  }
  const workspace = resolve(workspacePath || process.cwd());
  if (!existsSync(workspace)) {
    return failResult("workspace 不存在：" + workspace, { root: sim.root, controller: null, warnings });
  }
  // 控制器在模块加载时读取 phase 超时；先抬高再 import（契约 §1：超时 >= 30s）。
  if (!process.env.QXQY_PLAY_TIMEOUT_MS) process.env.QXQY_PLAY_TIMEOUT_MS = String(MIN_CONTROLLER_TIMEOUT_MS);
  try {
    const mod = await importControllerModule(sim);
    if (typeof mod.SimulatorController !== "function") {
      return failResult("controller 模块缺少 SimulatorController 导出", { root: sim.root, controller: null, warnings });
    }
    const controller = new mod.SimulatorController(workspace);
    return {
      ok: true,
      root: sim.root,
      controllerPath: sim.controllerPath,
      studioPath: sim.studioPath,
      workspacePath: controller.workspacePath || workspace,
      controller,
      warnings,
    };
  } catch (error) {
    return failResult("打开模拟器失败：" + (error?.message || error), { root: sim.root, controller: null, warnings });
  }
}

/** 读取存档并加载进控制器；savePath 必须位于 workspace 内（绝对路径会自动转相对）。 */
export async function loadSave(controller, savePath) {
  const warnings = [];
  if (!controller) return failResult("controller 缺失（先 openSimulator）", { revision: null, warnings });
  if (!savePath) return failResult("savePath 缺失", { revision: null, warnings });
  const workspace = controller.workspacePath || "";
  if (!workspace) return failResult("controller 未绑定 workspace（openSimulator({workspacePath}) 必须指向已存在目录）", { revision: null, warnings });
  const absolute = resolve(savePath);
  if (!existsSync(absolute)) return failResult("save 不存在：" + absolute, { revision: null, warnings });
  if (!isInside(workspace, absolute)) {
    return failResult(
      "save 必须位于 controller workspace 内（workspace=" + workspace + "；save=" + absolute + "）",
      { revision: null, warnings }
    );
  }
  const archivePath = toPosix(relative(workspace, absolute));
  try {
    const result = controller.loadArchive(archivePath);
    const snapshot = result?.snapshot || null;
    return {
      ok: true,
      archivePath,
      revision: snapshot?.version ?? null,
      name: snapshot?.save?.name ?? snapshot?.meta?.name ?? null,
      format: snapshot?.save?.format ?? null,
      warnings: [...warnings, ...(Array.isArray(result?.warnings) ? result.warnings : [])],
    };
  } catch (error) {
    return failResult("loadArchive 失败：" + (error?.message || error), { revision: null, warnings });
  }
}

function entryToLine(entry) {
  if (typeof entry === "string") return entry;
  if (entry == null) return "";
  if (typeof entry === "object") {
    if (typeof entry.text === "string") return entry.text;
    if (typeof entry.message === "string") return entry.message;
    try {
      return JSON.stringify(entry);
    } catch {
      return String(entry);
    }
  }
  return String(entry);
}

/**
 * 归一化客户端/服务端日志：{ total, tail, text }（text 供证据包 marker 检索，<=20000 字符）。
 */
export function normalizeLogs(rawLogs) {
  const list = Array.isArray(rawLogs) ? rawLogs : [];
  const lines = [];
  for (const entry of list) {
    const line = entryToLine(entry);
    if (line) lines.push(line);
  }
  return {
    total: list.length,
    tail: lines.slice(-LOG_TAIL_LIMIT),
    text: lines.join("\n").slice(0, LOG_TEXT_LIMIT),
  };
}

function normalizeTimeout(timeoutMs, fallback = DEFAULT_PLAY_TIMEOUT_MS) {
  const n = Number(timeoutMs);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** 逐调用超时包装：到点 abort（controller 会 terminate worker），并给出可读原因。 */
async function callWithTimeout(label, timeoutMs, fn) {
  const ms = normalizeTimeout(timeoutMs);
  const abort = new AbortController();
  let timer = null;
  const timedOut = new Promise((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new Error(label + " 超时（" + ms + "ms）"));
    }, ms);
  });
  try {
    return await Promise.race([fn(abort.signal), timedOut]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function startSummary(snapshot, requestedCanvasId, warnings) {
  const logs = normalizeLogs(snapshot?.logs);
  if (logs.total === 0) warnings.push("play start 返回 0 条客户端日志（脚本可能未执行，检查 controlId/controlAsset/clockMode）");
  return {
    ok: true,
    started: true,
    running: snapshot?.running !== false,
    canvasId: String(snapshot?.canvasId || requestedCanvasId || ""),
    width: Number.isFinite(Number(snapshot?.canvasWidth)) ? Number(snapshot.canvasWidth) : null,
    height: Number.isFinite(Number(snapshot?.canvasHeight)) ? Number(snapshot.canvasHeight) : null,
    frame: Number.isFinite(Number(snapshot?.frame)) ? Number(snapshot.frame) : 0,
    clockMode: snapshot?.clockMode || "manual",
    playerCount: snapshot?.playerCount ?? null,
    logs,
    warnings,
  };
}

/** playStart：重建运行时并返回首帧快照摘要（logs 可直接用于 marker/日志断言）。 */
export async function startPlay(controller, { canvasId = "pc-16-9", playerCount = 1, timeoutMs = DEFAULT_PLAY_TIMEOUT_MS, clockMode = "manual" } = {}) {
  if (!controller) return failResult("controller 缺失（先 openSimulator）", { started: false, warnings: [] });
  const warnings = [];
  const startedAt = Date.now();
  try {
    const snapshot = await callWithTimeout("play start", timeoutMs, (signal) =>
      controller.play("start", { canvasId, playerCount, clockMode }, signal)
    );
    return { ...startSummary(snapshot, canvasId, warnings), elapsedMs: Date.now() - startedAt };
  } catch (error) {
    return failResult("play start 失败：" + (error?.message || error), { started: false, canvasId, warnings });
  }
}

/** playGet：取 {view:true,inspect:true} 快照（scene/logs/serverLogs）。 */
export async function playGet(controller, { view = true, inspect = true, timeoutMs = DEFAULT_PLAY_TIMEOUT_MS } = {}) {
  if (!controller) return failResult("controller 缺失（先 openSimulator）", { snapshot: null, warnings: [] });
  const warnings = [];
  try {
    const snapshot = await callWithTimeout("play get", timeoutMs, (signal) => controller.play("get", { view, inspect }, signal));
    if (!snapshot || typeof snapshot !== "object") return failResult("play get 返回空快照", { snapshot: null, warnings });
    return {
      ok: true,
      snapshot,
      frame: Number.isFinite(Number(snapshot.frame)) ? Number(snapshot.frame) : 0,
      canvasId: String(snapshot.canvasId || ""),
      width: Number.isFinite(Number(snapshot.canvasWidth)) ? Number(snapshot.canvasWidth) : null,
      height: Number.isFinite(Number(snapshot.canvasHeight)) ? Number(snapshot.canvasHeight) : null,
      logs: normalizeLogs(snapshot.logs),
      serverLogs: normalizeLogs(snapshot.serverLogs),
      warnings,
    };
  } catch (error) {
    return failResult("play get 失败：" + (error?.message || error), { snapshot: null, warnings });
  }
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function toPngBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data));
  if (typeof data === "string") {
    const base64 = data.startsWith("data:") ? data.replace(/^data:[^,]*,/, "") : data;
    return Buffer.from(base64, "base64");
  }
  if (data && data.type === "Buffer" && Array.isArray(data.data)) return Buffer.from(data.data);
  return Buffer.alloc(0);
}

/** playScreenshot：返回 PNG Buffer + 画布尺寸/帧号；PNG magic 在这里就校验（fail-closed）。 */
export async function playScreenshot(controller, { timeoutMs = DEFAULT_PLAY_TIMEOUT_MS } = {}) {
  if (!controller) return failResult("controller 缺失（先 openSimulator）", { png: null, warnings: [] });
  const warnings = [];
  try {
    const shot = await callWithTimeout("playScreenshot", timeoutMs, (signal) => controller.playScreenshot(signal));
    const png = toPngBuffer(shot?.data);
    if (png.length < PNG_MAGIC.length || !png.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
      return failResult("playScreenshot 返回内容不是 PNG（magic 不匹配）", {
        png,
        width: shot?.width ?? null,
        height: shot?.height ?? null,
        canvasId: String(shot?.canvasId || ""),
        frame: Number(shot?.frame) || 0,
        warnings,
      });
    }
    for (const warning of Array.isArray(shot?.assetWarnings) ? shot.assetWarnings : []) {
      warnings.push(typeof warning === "string" ? warning : JSON.stringify(warning));
    }
    return {
      ok: true,
      png,
      width: shot.width,
      height: shot.height,
      pixelWidth: shot.pixelWidth ?? shot.width,
      pixelHeight: shot.pixelHeight ?? shot.height,
      canvasId: String(shot.canvasId || ""),
      frame: Number.isFinite(Number(shot.frame)) ? Number(shot.frame) : 0,
      warnings,
    };
  } catch (error) {
    return failResult("playScreenshot 失败：" + (error?.message || error), { png: null, warnings });
  }
}

/** stopPlay：停止当前 play 会话（不释放 worker；用 disposeSimulator 收尾）。 */
export async function stopPlay(controller) {
  if (!controller) return { ok: false, reason: "controller 缺失（先 openSimulator）" };
  try {
    const result = await callWithTimeout("play stop", DEFAULT_PLAY_TIMEOUT_MS, (signal) => controller.play("stop", {}, signal));
    return { ok: true, running: result?.running === true };
  } catch (error) {
    return { ok: false, reason: "play stop 失败：" + (error?.message || error) };
  }
}

/** disposeSimulator：terminate play worker（否则 node 进程不退出）。 */
export async function disposeSimulator(controller) {
  if (!controller) return { ok: false, reason: "controller 缺失" };
  try {
    await controller.dispose();
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: "dispose 失败：" + (error?.message || error) };
  }
}

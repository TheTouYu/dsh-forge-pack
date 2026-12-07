#!/usr/bin/env node
// scripts/foundation/l2-ref.mjs — L2 参考差分三档（结构 / 渲染 / 交互）+ 并排差分 + 证据
//
// 契约：docs/foundation/L2-CONTRACT.md §3（参考差分三档）/ §4（证据 schema）
//       docs/foundation/TETRIS-REFERENCE.md §2（参考读数）/ §6（出口三档）/ §7（复跑）
// 基线：experience/foundation/reference/REFERENCE-RENDER.json（参考 329 nodes / 4,737 色）
//
// 一条命令做四件事：
//   1) 读参考基线 → **从读数算阈值**（minSceneNodes=ceil(nodes×0.5)、minDistinctColors=ceil(colors×0.5)），
//      基线缺失 fail-closed（E_L2_REF_BASELINE_MISSING），不手抄常量；
//   2) 生成物渲染：buildL2Subject() → generatePackage → buildSimulatorSave → 模拟器 play
//      → subject.png / scene.json / logs.json / audit.json；
//   3) 三档断言（结构 E_L2_REF_NODES_LOW / 渲染 E_L2_REF_COLORS_LOW·E_L2_PLACEHOLDER_WHITE·E_L2_TEXT_FIT_FAILED
//      / 交互 E_L2_INPUT_LOG_MISSING）+ 负例矩阵（内存变异 blueprint，真跑真红）；
//   4) 并排差分：参考 PNG vs 主体 PNG 并排图 + PSNR / 像素差 / 差异清单（给 U3 用户判断）。
//
// 用法：
//   node scripts/foundation/l2-ref.mjs                          # 主体 + 4 负例 + 交互正控（默认 all）
//   node scripts/foundation/l2-ref.mjs --case base              # 只跑主体（快）
//   node scripts/foundation/l2-ref.mjs --record experience/foundation/l2
//   node scripts/foundation/l2-ref.mjs --l2-evidence <l2-ui evidence.json>   # 并上 .gil 产物交叉判据
//   node scripts/foundation/l2-ref.mjs --baseline <json> --reference-png <png> --canvas pc-16-9 --json
// 退出码：0 三档全绿 + 负例全按指定 code 红 + 正控绿；1 有断言不过；2 环境错误（模拟器不可用/产物目录不可写）。
//
// 交互档口径（本轮核实，不许假装点了）：
//   模拟器 play worker 支持输入注入（studio/host/worker.js 的 run()：'pointer' / 'key' / 'click'；
//   play/session.js 的 injectPlayPointer / injectPlayKey / injectPlayClick），我们的适配器只有
//   get/patch/playStart/playRun/playStop 包装，但 controller.play(action,args) 会原样转给 worker
//   ⇒ 真注入可达。本脚本先注入再读日志：注入成功但客户端日志无对应事件行 = E_L2_INPUT_LOG_MISSING（红），
//   并把注入证据（引擎 history 记录）与限制写进 evidence.interaction，绝不编造点击。
//
// 纪律：参考作品只读（只读 tracked 基线 JSON/PNG，不写宿主、不碰 .gil）；默认产物落 gitignored 的
//       qianxing/out/，tracked 证据必须显式 --record（P0 教训：默认写 evidence 会覆盖证据）。
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { decodePng, encodePng } from "../../qianxing/shapefit/png.mjs";
import { composeSideBySide, pngMetrics, sceneMetrics } from "./reference.mjs";

const SCHEMA_VERSION = 1;
const EVIDENCE_KIND = "foundation-l2-ref-evidence";
/** 阈值比例：L2 契约 §3「参考的 50%」（降阈值需用户批准 + 记 debt，实现方不得自行放宽）。 */
export const REF_RATIO = 0.5;
/** 纯白占位阈值：出图纯白像素占比 ≤ 0.2%（契约 §2 E_L2_PLACEHOLDER_WHITE）。 */
export const WHITE_RATIO_LIMIT = 0.002;
/** 客户端模板下限（契约 §3 结构档）。 */
export const MIN_CLIENT_TEMPLATES = 3;
/** 像素差判定容差（单通道差 > 8 记为差异像素；抗锯齿噪声不计）。 */
export const PIXEL_DIFF_TOLERANCE = 8;

export const L2_REF_CODES = Object.freeze({
  BASELINE_MISSING: "E_L2_REF_BASELINE_MISSING",
  NODES_LOW: "E_L2_REF_NODES_LOW",
  COLORS_LOW: "E_L2_REF_COLORS_LOW",
  PLACEHOLDER_WHITE: "E_L2_PLACEHOLDER_WHITE",
  TEXT_FIT_FAILED: "E_L2_TEXT_FIT_FAILED",
  INPUT_LOG_MISSING: "E_L2_INPUT_LOG_MISSING",
  CROSS_PRODUCT_MISMATCH: "E_L2_CROSS_PRODUCT_MISMATCH",
  /** 派生档（契约 §2）：由 .gil 派生的存档与 .gil 字段不一致，或派生时被迫补默认值。 */
  DERIVE_DRIFT: "E_L2_DERIVE_DRIFT",
});

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const LOG_TEXT_LIMIT = 20000;
const TEXT_KINDS = new Set(["textbox", "textwindow"]);
const IMAGE_TYPES = new Set(["ClientUIImageControl", "client-image", "image"]);

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/** .gil 路径形如 <mapId>.gil：派生档需要 mapId 时兜底（优先 --l2-evidence 里的 map.mapId）。 */
function finiteFromGilPath(file) {
  const match = String(file ?? "").match(/(\d+)\.gil$/i);
  return match ? Number(match[1]) : null;
}

function finite(value, fallback = null) {
  // 注意：Number(null)===0 / Number("")===0 / Number(true)===1 —— 这些都不是「有读数」，
  // 一律走 fallback，否则嵌套调用会把「缺失」静默变成 0（假绿）。
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function remap(number, digits = 4) {
  if (!Number.isFinite(number)) return null;
  const factor = 10 ** digits;
  return Math.round(number * factor) / factor;
}

function toPosix(value) {
  return String(value).replaceAll("\\", "/");
}

// ---------------------------------------------------------------------------
// 纯函数 1：阈值（从参考读数算，不手抄）
// ---------------------------------------------------------------------------
/**
 * 从参考读数算 L2 阈值。缺读数 → ok:false（调用方 fail-closed）。
 * @param {{nodes?:number, colors?:number}} reference 参考读数（REFERENCE-RENDER.json 的 reference.scene.nodes / reference.distinctColors）
 * @param {{ratio?:number}} [options]
 * @returns {{ok:boolean, ratio:number, minSceneNodes:number|null, minDistinctColors:number|null, source:{nodes:number|null, colors:number|null}, errors:string[]}}
 */
export function computeThresholds(reference, { ratio = REF_RATIO } = {}) {
  const nodes = finite(asObject(reference).nodes);
  const colors = finite(asObject(reference).colors);
  const errors = [];
  if (nodes === null || nodes <= 0) errors.push("reference.nodes 缺失/非正数");
  if (colors === null || colors <= 0) errors.push("reference.colors 缺失/非正数");
  const safeRatio = Number.isFinite(ratio) && ratio > 0 && ratio <= 1 ? ratio : REF_RATIO;
  if (errors.length) {
    return { ok: false, ratio: safeRatio, minSceneNodes: null, minDistinctColors: null, source: { nodes, colors }, errors };
  }
  return {
    ok: true,
    ratio: safeRatio,
    minSceneNodes: Math.ceil(nodes * safeRatio),
    minDistinctColors: Math.ceil(colors * safeRatio),
    source: { nodes, colors },
    errors,
  };
}

// ---------------------------------------------------------------------------
// 纯函数 2：像素指标（色彩密度 / 纯白占比 / PSNR / 像素差）
// ---------------------------------------------------------------------------
/**
 * PNG 像素统计：distinctColors（RGB 三元组去重）+ 纯白占比（r/g/b/a 均 ≥250）。
 * @param {Buffer|Uint8Array} buffer
 */
export function pngPixelStats(buffer) {
  const img = decodePng(Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []));
  const colors = new Set();
  let white = 0;
  const pixels = img.width * img.height;
  for (let i = 0; i < img.data.length; i += 4) {
    const r = img.data[i];
    const g = img.data[i + 1];
    const b = img.data[i + 2];
    const a = img.data[i + 3];
    colors.add((r << 16) | (g << 8) | b);
    if (r >= 250 && g >= 250 && b >= 250 && a >= 250) white += 1;
  }
  return {
    width: img.width,
    height: img.height,
    bytes: Buffer.isBuffer(buffer) ? buffer.length : Buffer.from(buffer || []).length,
    pixels,
    distinctColors: colors.size,
    whitePixels: white,
    whiteRatio: pixels ? white / pixels : null,
  };
}

/**
 * 两张同画布 PNG 的像素差与 PSNR（双边峰值信噪比，单位 dB）。
 * 尺寸不一致：只比较重叠区域并置 sizeMatch=false、psnr=null（不拿不同画布硬比）。
 * @param {Buffer} left
 * @param {Buffer} right
 * @param {{tolerance?:number}} [options] tolerance=单通道差阈值（默认 8）
 */
export function compareImages(left, right, { tolerance = PIXEL_DIFF_TOLERANCE } = {}) {
  const a = decodePng(Buffer.isBuffer(left) ? left : Buffer.from(left || []));
  const b = decodePng(Buffer.isBuffer(right) ? right : Buffer.from(right || []));
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height);
  const sizeMatch = a.width === b.width && a.height === b.height;
  let sumSquares = 0;
  let diffPixels = 0;
  let compared = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const ai = (y * a.width + x) * 4;
      const bi = (y * b.width + x) * 4;
      const dr = a.data[ai] - b.data[bi];
      const dg = a.data[ai + 1] - b.data[bi + 1];
      const db = a.data[ai + 2] - b.data[bi + 2];
      sumSquares += dr * dr + dg * dg + db * db;
      if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) > tolerance) diffPixels += 1;
      compared += 1;
    }
  }
  const mse = compared ? sumSquares / (compared * 3) : null;
  const psnr = mse === null ? null : mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
  return {
    sizeMatch,
    width,
    height,
    comparedPixels: compared,
    diffPixels,
    diffRatio: compared ? diffPixels / compared : null,
    tolerance,
    mse,
    psnr: Number.isFinite(psnr) ? psnr : null,
    psnrInfinite: mse === 0,
  };
}

// ---------------------------------------------------------------------------
// 纯函数 3：场景结构统计（playGet 的 snapshot.scene.nodes 是**数组**）
// ---------------------------------------------------------------------------
/**
 * 场景节点统计：kinds 计数 / 文本与图形节点数 / textLayout.fits 汇总。
 * FN-001 判据：文本节点 textLayout.fits===false → 失败；textLayout 缺失 → 也无法证明 fits（fail-closed）。
 * @param {object|null} scene
 */
export function sceneNodeStats(scene) {
  const nodes = asArray(asObject(scene).nodes);
  const kinds = {};
  const textFails = [];
  const textMissing = [];
  const textEmpty = [];
  let textNodes = 0;
  let imageNodes = 0;
  let containers = 0;
  let fits = 0;
  for (const node of nodes) {
    const kind = String(asObject(node).kind || "unknown");
    kinds[kind] = (kinds[kind] || 0) + 1;
    if (kind === "image") imageNodes += 1;
    if (kind === "container") containers += 1;
    if (!TEXT_KINDS.has(kind)) continue;
    textNodes += 1;
    const text = typeof node.text === "string" ? node.text.trim() : "";
    if (!text) {
      textEmpty.push({ id: node.id ?? null, name: node.name ?? null });
      continue;
    }
    const layout = asObject(node.textLayout);
    if (typeof layout.fits !== "boolean") {
      textMissing.push({ id: node.id ?? null, name: node.name ?? null, text: text.slice(0, 40) });
      continue;
    }
    if (layout.fits === false) {
      textFails.push({
        id: node.id ?? null,
        name: node.name ?? null,
        text: text.slice(0, 40),
        sourceHeight: finite(layout.sourceHeight),
        requiredHeight: finite(layout.requiredHeight),
      });
      continue;
    }
    fits += 1;
  }
  const declaredText = textNodes - textEmpty.length;
  return {
    nodes: nodes.length,
    kinds,
    textNodes,
    imageNodes,
    containers,
    // 布局根与面板根都是 container：控件树回读口径 = 非容器节点数（跨产物交叉判据用）。
    controlNodes: nodes.length - containers,
    // .gil「可创建子集」口径（2026-12-07 Lead 实测）：scene 里只有 textbox/image 是宿主可创建、
    // 且会进 .gil 回读的子集；container 是脚手架；cursor（ClientUICursorEventAreaControl）等
    // sim-only 控件不进 scene.nodes（也不会被 paint：studio/play/session.js 的 PAINT_KINDS 不含 cursor），
    // 它们的证据是交互日志，不是节点数。
    gilEligibleControlNodes: textNodes + imageNodes,
    otherControlNodes: nodes.length - containers - textNodes - imageNodes,
    declaredText,
    textFit: {
      total: textNodes,
      declaredText,
      fits,
      failed: textFails,
      missing: textMissing,
      empty: textEmpty.length,
      ok: textFails.length === 0 && textMissing.length === 0,
    },
  };
}

// ---------------------------------------------------------------------------
// 纯函数 4：占位白块（结构判据 + 像素判据，两个都要过）
// ---------------------------------------------------------------------------
/**
 * 规格侧占位判据：image 控件必须显式 imageColor（+ imageId）。
 * @param {Array} controls blueprint 控件数组（递归 children）
 */
export function findPlaceholderImages(controls) {
  const out = [];
  const walk = (list, parentPath) => {
    for (const control of asArray(list)) {
      const node = asObject(control);
      const type = String(node.type || node.kind || "");
      const props = asObject(node.props);
      const id = String(node.id || node.name || "control");
      const here = parentPath ? parentPath + "/" + id : id;
      if (IMAGE_TYPES.has(type)) {
        const color = props.imageColor !== undefined ? props.imageColor : node.imageColor;
        const imageId = props.imageId !== undefined ? props.imageId : node.imageId;
        if (color === undefined || color === null || color === "") {
          out.push({ id, name: node.name ?? null, path: here, reason: "image 控件缺少显式 imageColor（默认白块）" });
        } else if (imageId === undefined || imageId === null) {
          out.push({ id, name: node.name ?? null, path: here, reason: "image 控件缺少 imageId（静态图形资产）" });
        }
      }
      walk(node.children, here);
    }
  };
  walk(controls, "");
  return out;
}

/**
 * 场景侧占位判据（只在 scene 真的暴露 imageColor 时才判，避免拿不到字段就瞎判）。
 * @param {Array} nodes playGet 的 scene.nodes
 */
export function findScenePlaceholderImages(nodes) {
  const images = asArray(nodes).filter((node) => String(asObject(node).kind) === "image");
  const exposed = images.filter((node) => node.imageColor !== undefined);
  if (images.length === 0) return { checked: 0, flagged: [], skipped: true, reason: "场景没有 image 节点" };
  if (exposed.length === 0) return { checked: 0, flagged: [], skipped: true, reason: "scene 未暴露 imageColor（结构判据以规格为准）" };
  const flagged = exposed
    .filter((node) => node.imageColor === null || node.imageColor === "")
    .map((node) => ({ id: node.id ?? null, name: node.name ?? null, reason: "scene imageColor 为空" }));
  return { checked: exposed.length, flagged, skipped: false, reason: "" };
}

// ---------------------------------------------------------------------------
// 纯函数 5：三档门禁（结构 / 渲染 / 交互）
// ---------------------------------------------------------------------------
function check(id, ok, detail, status) {
  return { id, ok: ok === true, status: status || (ok === true ? "pass" : "fail"), detail };
}

/**
 * 结构档：scene nodes ≥ minSceneNodes；给了 .gil 产物证据时再并上交叉判据。
 * @param {{sceneStats:object, thresholds:object, cross?:object, spec?:object}} input
 */
export function evaluateStructure({ sceneStats, thresholds, cross = null, spec = null, derive = null } = {}) {
  const stats = asObject(sceneStats);
  const min = finite(asObject(thresholds).minSceneNodes, 0);
  const checks = [];
  const codes = [];
  const nodesOk = stats.nodes >= min;
  checks.push(check("scene-nodes", nodesOk, "scene nodes " + stats.nodes + " vs 阈值 " + min + "（ceil(参考×0.5)）"));
  if (!nodesOk) codes.push(L2_REF_CODES.NODES_LOW);

  const crossEvidence = asObject(cross);
  const specDoc = asObject(spec);
  const simulatorOnly = asArray(crossEvidence.simulatorOnly !== undefined ? crossEvidence.simulatorOnly : specDoc.simulatorOnlyControls).map(String);
  const specGilControls = finite(crossEvidence.specControls, finite(specDoc.gilControls, finite(specDoc.controls)));
  const sceneGilEligible = finite(crossEvidence.sceneControls, finite(stats.gilEligibleControlNodes, finite(stats.controlNodes)));
  const sceneOnlyNodes = finite(crossEvidence.sceneOnlyNodes, finite(stats.otherControlNodes, 0));

  // 1) 规格自洽：可创建子集 + 声明的 sim-only = 全部控件（sim-only 不是静默忽略，是显式声明）。
  if (specGilControls !== null && finite(specDoc.controls) !== null) {
    const declaredControls = finite(specDoc.controls);
    const accountingOk = declaredControls === specGilControls + simulatorOnly.length;
    checks.push(check(
      "sim-only-declared",
      accountingOk,
      "规格 " + declaredControls + " 控件 = .gil 可创建子集 " + specGilControls + " + 声明的 sim-only " + simulatorOnly.length +
        (simulatorOnly.length ? "（" + simulatorOnly.join("、") + "；宿主 CLI 无创建入口，靠编辑器手工加/GIA 导入）" : "")
    ));
    if (!accountingOk) codes.push(L2_REF_CODES.CROSS_PRODUCT_MISMATCH);
  }

  // 2) 模拟器侧 vs 规格：scene 的 textbox+image 节点数 == 规格可创建子集（container 是脚手架，cursor 不进 scene）。
  if (specGilControls !== null) {
    const sceneOk = sceneGilEligible === specGilControls;
    checks.push(check(
      "scene-vs-spec",
      sceneOk,
      "模拟器 textbox+image " + sceneGilEligible + " vs 规格可创建子集 " + specGilControls +
        "（scene 共 " + finite(stats.nodes, 0) + " 节点 = 可创建 " + sceneGilEligible + " + container " + finite(stats.containers, 0) + " + 其它 " + sceneOnlyNodes + "）"
    ));
    if (!sceneOk) codes.push(L2_REF_CODES.CROSS_PRODUCT_MISMATCH);
  }

  // 3) sim-only 控件不得静默混进 scene 节点统计：出现即说明口径变了，必须显式更新（不自动放行）。
  if (simulatorOnly.length > 0) {
    checks.push(check(
      "sim-only-not-in-scene",
      sceneOnlyNodes === 0,
      sceneOnlyNodes === 0
        ? "声明的 sim-only 控件（" + simulatorOnly.join("、") + "）未进入 scene 节点统计（cursor 不在 paint 集）"
        : "scene 里多出 " + sceneOnlyNodes + " 个非 textbox/image/container 节点：sim-only 控件开始进 scene，统计口径需更新"
    ));
    if (sceneOnlyNodes !== 0) codes.push(L2_REF_CODES.CROSS_PRODUCT_MISMATCH);
  }

  // 4) 两份产物交叉（--l2-evidence）：.gil 回读 == 规格可创建子集 == 模拟器可创建子集，模板 ≥3、register/mount 成对。
  if (crossEvidence.provided === true) {
    const controlsOk = crossEvidence.controls === specGilControls;
    const templatesOk = finite(crossEvidence.templates, 0) >= MIN_CLIENT_TEMPLATES;
    const mountsOk = crossEvidence.mountsPaired === true;
    const sceneOk = crossEvidence.sceneControls === crossEvidence.controls;
    const crossOk = controlsOk && templatesOk && mountsOk && sceneOk;
    checks.push(check(
      "cross-product",
      crossOk,
      ".gil 可创建控件 " + crossEvidence.controls + " vs 规格可创建子集 " + specGilControls +
        " · 模板 " + crossEvidence.templates + "（≥" + MIN_CLIENT_TEMPLATES + "）· register/mount 成对 " + String(crossEvidence.mountsPaired) +
        " · 模拟器可创建子集 " + crossEvidence.sceneControls
    ));
    if (!crossOk) codes.push(L2_REF_CODES.CROSS_PRODUCT_MISMATCH);
  } else {
    checks.push(check("cross-product", true, "未提供 --l2-evidence：两份产物交叉判据跳过（" + (crossEvidence.reason || "无 .gil 产物证据") + "）", "skipped"));
  }
  // 5) 派生档（--from-gil）：渲染产物必须由 .gil 现场派生，任何 error 级派生 issue = 与 .gil 字段不一致。
  const deriveDoc = asObject(derive);
  if (deriveDoc.provided === true) {
    const gates = asObject(deriveDoc.gates);
    const counts = asObject(gates.counts);
    const deriveOk = gates.ok === true;
    checks.push(check(
      "derive-drift",
      deriveOk,
      deriveOk
        ? "派生档：" + String(asObject(deriveDoc.derived).nodes ?? "?") + " nodes 逐字段取自 .gil（error issue 0 / warn " + String(counts.warn ?? 0) + "，warn 见证据 derive.issues）"
        : "派生档有 error 级 issue（" + JSON.stringify(counts.byCode ?? {}) + "）：.gil 缺字段或数量对不上，派生产物不可作为证据"
    ));
    if (!deriveOk) codes.push(L2_REF_CODES.DERIVE_DRIFT);
  }
  if (spec) {
    checks.push(check(
      "spec-declared",
      true,
      "规格声明：控件 " + (spec.controls ?? "?") + "（.gil 可创建 " + (spec.gilControls ?? "?") + " + sim-only " + asArray(spec.simulatorOnlyControls).length + "）" +
        " / 文本 " + (spec.textNodes ?? "?") + " / 图形（含 sim-only）" + (spec.imageNodes ?? "?") + " / 绑定 " + (spec.bindings ?? "?") + " / 模板 " + (spec.templates ?? "?")
    ));
  }
  return { tier: "structure", ok: checks.every((entry) => entry.ok), checks, codes };
}

/**
 * 渲染档：distinctColors ≥ minDistinctColors；0 占位白块（结构 + 像素两个判据）；textLayout.fits 全绿。
 */
export function evaluateRender({ pixels, thresholds, placeholders = [], textFit = null } = {}) {
  const p = asObject(pixels);
  const min = finite(asObject(thresholds).minDistinctColors, 0);
  const checks = [];
  const codes = [];
  const colorsOk = p.distinctColors >= min;
  checks.push(check("distinct-colors", colorsOk, "distinctColors " + p.distinctColors + " vs 阈值 " + min + "（ceil(参考×0.5)）"));
  if (!colorsOk) codes.push(L2_REF_CODES.COLORS_LOW);

  const placeholderList = asArray(placeholders);
  checks.push(check(
    "placeholder-structural",
    placeholderList.length === 0,
    placeholderList.length === 0 ? "规格内 image 控件均有显式 imageColor/imageId" : "占位白块 " + placeholderList.length + " 个：" + placeholderList.slice(0, 3).map((item) => asObject(item).path || asObject(item).id || "?").join("、")
  ));

  const whiteRatio = finite(p.whiteRatio, null);
  const whiteOk = whiteRatio !== null && whiteRatio <= WHITE_RATIO_LIMIT;
  checks.push(check(
    "placeholder-pixel",
    whiteOk,
    "纯白像素占比 " + (whiteRatio === null ? "未知" : (whiteRatio * 100).toFixed(4) + "%") + " vs 上限 " + (WHITE_RATIO_LIMIT * 100).toFixed(2) + "%"
  ));
  if (placeholderList.length > 0 || !whiteOk) codes.push(L2_REF_CODES.PLACEHOLDER_WHITE);

  const fit = asObject(textFit);
  const fitsOk = fit.ok === true;
  const fitDetail = fitsOk
    ? "可见文本 " + (fit.fits || 0) + "/" + (fit.declaredText || 0) + " 全部 fits=true"
    : "fits 失败 " + asArray(fit.failed).length + " / textLayout 缺失 " + asArray(fit.missing).length;
  checks.push(check("text-fits", fitsOk, fitDetail));
  if (!fitsOk) codes.push(L2_REF_CODES.TEXT_FIT_FAILED);

  return { tier: "render", ok: checks.every((entry) => entry.ok), checks, codes };
}

/** 输入事件日志判据（客户端日志行 → 命中的规则）。 */
export const INPUT_LOG_RULES = Object.freeze([
  { id: "input-bind", pattern: /module=input\s+op=(on_cursor|on_key)/, label: "Lua 输入监听注册行" },
  { id: "input-event", pattern: /module=(signal|input)\s+op=(send|on_)/, label: "输入回调触发的信号/事件行" },
  { id: "key-event", pattern: /Keyboard[A-Za-z]+Key(Down|Up)/, label: "按键事件行" },
  { id: "cursor-event", pattern: /Cursor(Click|Down|Up|Enter|Exit|Drag)/, label: "光标事件行" },
]);

/**
 * 在日志行里找输入证据（不做"看起来像"的猜测：只认 [qax] 输入/信号行与键鼠枚举名）。
 * @param {string[]} lines
 */
export function matchInputLogs(lines) {
  const rows = asArray(lines).filter((line) => typeof line === "string" && line.length > 0);
  const hits = [];
  for (const rule of INPUT_LOG_RULES) {
    const matched = rows.filter((line) => rule.pattern.test(line)).slice(0, 5);
    if (matched.length) hits.push({ id: rule.id, label: rule.label, lines: matched });
  }
  return { matched: hits, count: hits.reduce((sum, hit) => sum + hit.lines.length, 0) };
}

/**
 * 交互档：真注入（pointer/key/click）→ 客户端日志必须有对应事件行。
 * 注入不可用 = 能力缺口（同 code，detail 写清限制）；注入可用但日志静默 = 主体没绑输入（红）。
 * @param {{injection:object, before:string[], after:string[], historyEvents?:any[]}} input
 */
export function evaluateInteraction({ injection, before = [], after = [], historyEvents = [] } = {}) {
  const inj = asObject(injection);
  const checks = [];
  const codes = [];
  const attempts = asArray(inj.attempts);
  const supported = attempts.some((attempt) => asObject(attempt).ok === true);
  checks.push(check(
    "injection-supported",
    supported,
    supported
      ? "模拟器接受注入：" + attempts.filter((attempt) => asObject(attempt).ok).map((attempt) => attempt.action).join("、")
      : "模拟器不接受注入（" + (asObject(inj).reason || "未知") + "）"
  ));
  const historyKinds = asArray(historyEvents)
    .map((event) => String(asObject(event).kind || ""))
    .filter((kind) => kind === "pointer" || kind === "key" || kind === "click");
  checks.push(check("injection-recorded", !supported || historyKinds.length > 0, "引擎 history 记录输入事件 " + historyKinds.length + " 条"));
  const beforeSet = new Set(asArray(before));
  const added = asArray(after).filter((line) => typeof line === "string" && !beforeSet.has(line));
  const matched = matchInputLogs(added);
  const emptyBefore = asArray(before).length === 0;
  checks.push(check(
    "client-log-event",
    matched.count > 0,
    matched.count > 0
      ? "注入后新增日志命中：" + matched.matched.map((hit) => hit.id + "(" + hit.lines.length + ")").join("、")
      : "注入后客户端日志没有对应事件行（新增 " + added.length + " 行；注入前 " + asArray(before).length + " 行" + (emptyBefore ? "，主体脚本全程静默" : "") + "）"
  ));
  if (matched.count === 0) codes.push(L2_REF_CODES.INPUT_LOG_MISSING);
  return { tier: "interaction", ok: checks.every((entry) => entry.ok), checks, codes };
}

/** 三档聚合：任一红即整链红（负例断言由调用方另算）。 */
export function evaluateTiers({ sceneStats, pixels, thresholds, placeholders, cross, spec, textFit, interaction, derive } = {}) {
  const structure = evaluateStructure({ sceneStats, thresholds, cross, spec, derive });
  const render = evaluateRender({ pixels, thresholds, placeholders, textFit: textFit || asObject(sceneStats).textFit });
  const interacted = interaction ? evaluateInteraction(interaction) : null;
  const codes = [...structure.codes, ...render.codes, ...(interacted ? interacted.codes : [])];
  return {
    structure,
    render,
    interaction: interacted,
    ok: structure.ok && render.ok && (!interacted || interacted.ok),
    codes,
  };
}

/**
 * 负例判定：给定复跑得到的 gate codes，检查是否命中该负例指定的 code。
 * @param {{id:string, expect:string}} negative
 * @param {{codes:string[], gatesOk?:boolean}} actual
 */
export function negativeVerdict(negative, actual) {
  const id = String(asObject(negative).id || "?");
  const expect = String(asObject(negative).expect || "?");
  const codes = asArray(asObject(actual).codes).map(String);
  const hit = codes.includes(expect);
  return {
    id,
    expected: expect,
    pass: hit && asObject(actual).gatesOk !== true,
    codes,
    detail: hit ? "命中指定 code" : "未命中 " + expect + "（实际 " + JSON.stringify(codes) + "）",
  };
}

// ---------------------------------------------------------------------------
// 纯函数 6：并排差分清单（给 U3 用户判断用）
// ---------------------------------------------------------------------------
/**
 * 参考 vs 生成物的差异清单（事实 + 阈值判定，不含主观"好不好看"）。
 * @param {{reference:object, subject:object, thresholds:object, pixels?:object}} input
 */
export function diffSummary({ reference, subject, thresholds, pixels } = {}) {
  const ref = asObject(reference);
  const sub = asObject(subject);
  const min = asObject(thresholds);
  const rows = [];
  const add = (id, dimension, left, right, verdict, note) => rows.push({ id, dimension, reference: left, subject: right, verdict, note: note || "" });
  add("scene-nodes", "场景节点", finite(ref.nodes), finite(sub.nodes), finite(sub.nodes) >= finite(min.minSceneNodes, 0) ? "ok" : "below-threshold", "阈值 " + (min.minSceneNodes ?? "?"));
  add("distinct-colors", "色彩数", finite(ref.distinctColors), finite(sub.distinctColors), finite(sub.distinctColors) >= finite(min.minDistinctColors, 0) ? "ok" : "below-threshold", "阈值 " + (min.minDistinctColors ?? "?"));
  add("text-nodes", "文本框", finite(ref.textNodes), finite(sub.textNodes), "info", "参考的色密度也来自文字抗锯齿（契约 §1.1）");
  add("image-nodes", "图片控件", finite(ref.imageNodes), finite(sub.imageNodes), "info", "");
  add("png-bytes", "PNG 字节", finite(ref.pngBytes), finite(sub.pngBytes), "info", "");
  add("white-ratio", "纯白占比", finite(ref.whiteRatio), finite(sub.whiteRatio), finite(sub.whiteRatio, 0) <= WHITE_RATIO_LIMIT ? "ok" : "above-threshold", "上限 " + (WHITE_RATIO_LIMIT * 100).toFixed(2) + "%");
  const diff = asObject(pixels);
  add("pixel-diff", "像素差", null, finite(diff.diffRatio), "info", "PSNR " + (diff.psnr === null || diff.psnr === undefined ? "∞（完全相同）" : remap(diff.psnr, 2) + " dB") + "，容差 ±" + (diff.tolerance ?? PIXEL_DIFF_TOLERANCE));
  return rows;
}

/**
 * 差距清单：红了给实现方「差多少 + 从哪来 + 怎么补」，绝不改阈值（契约 §3：降阈值需用户批准 + 记 debt）。
 * @param {{codes?:string[], thresholds?:object, sceneStats?:object, pixels?:object, placeholders?:Array, textFit?:object, interaction?:object, inputBindings?:number}} input
 */
export function gapList({ codes = [], thresholds = {}, sceneStats = null, pixels = null, placeholders = [], textFit = null, interaction = null, inputBindings = null } = {}) {
  const gaps = [];
  const min = asObject(thresholds);
  const stats = asObject(sceneStats);
  const p = asObject(pixels);
  const codeSet = new Set(asArray(codes).map(String));
  const minNodes = finite(min.minSceneNodes, 0);
  const minColors = finite(min.minDistinctColors, 0);
  if (codeSet.has(L2_REF_CODES.NODES_LOW)) {
    gaps.push({
      id: "scene-nodes",
      detail: "scene nodes " + finite(stats.nodes, 0) + " < " + minNodes + "（还差 " + Math.max(0, minNodes - finite(stats.nodes, 0)) + " 个节点）：参考 329 的 50%，补控件/运行时实例化而不是调阈值",
    });
  }
  if (codeSet.has(L2_REF_CODES.COLORS_LOW)) {
    gaps.push({
      id: "distinct-colors",
      detail: "distinctColors " + finite(p.distinctColors, 0) + " < " + minColors + "（还差 " + Math.max(0, minColors - finite(p.distinctColors, 0)) + " 色）：色彩密度来自文字抗锯齿（每个 CJK 文本框 ≈50–80 色），加文案/数值/状态行，不要叠半透明（模拟器不做 alpha 混合）",
    });
  }
  const placeholderList = asArray(placeholders);
  if (placeholderList.length) {
    gaps.push({ id: "placeholder-structural", detail: "占位白块 " + placeholderList.length + " 个：" + placeholderList.slice(0, 3).map((item) => asObject(item).path || asObject(item).id || "?").join("、") + " 缺显式 imageColor/imageId" });
  }
  if (codeSet.has(L2_REF_CODES.PLACEHOLDER_WHITE) && finite(p.whiteRatio, 0) > WHITE_RATIO_LIMIT) {
    gaps.push({ id: "placeholder-pixel", detail: "纯白占比 " + (finite(p.whiteRatio, 0) * 100).toFixed(4) + "% > " + (WHITE_RATIO_LIMIT * 100).toFixed(2) + "%：面积 " + finite(p.whitePixels, 0) + " px 无显式 imageColor" });
  }
  const fit = asObject(textFit);
  if (codeSet.has(L2_REF_CODES.TEXT_FIT_FAILED)) {
    const failed = asArray(fit.failed);
    const missing = asArray(fit.missing);
    gaps.push({
      id: "text-fits",
      detail: "fits 失败 " + failed.length + " / textLayout 缺失 " + missing.length + (failed.length ? "：" + failed.slice(0, 3).map((item) => (asObject(item).name || asObject(item).id) + "(sourceHeight " + finite(asObject(item).sourceHeight, 0) + " < requiredHeight " + finite(asObject(item).requiredHeight, 0) + ")").join("、") : "") + "（FN-001：框高需 ≥ ceil(fontSize×1.45+4)）",
    });
  }
  if (codeSet.has(L2_REF_CODES.INPUT_LOG_MISSING)) {
    const inj = asObject(interaction);
    const attempts = asArray(inj.attempts);
    const delivered = asArray(inj.historyEvents).filter((event) => ["pointer", "key", "click"].includes(String(asObject(event).kind))).length;
    gaps.push({
      id: "interaction-input-log",
      detail: "注入" + (attempts.some((attempt) => asObject(attempt).ok) ? "已送达（引擎 history 记录 " + delivered + " 条）" : "不可用") +
        "，但客户端日志无输入事件行；主体 clientScript bindings=" + (inputBindings === null ? "?" : inputBindings) +
        " → 生成 Lua 无输入监听。补法：在主体规格里加 1 个 ClientUICursorEventAreaControl + 1 条 cursor-click 绑定（action=send-signal）+ 1 条 key 绑定；正控（interaction-probe）已实证此路径转绿",
    });
  }
  if (codeSet.has(L2_REF_CODES.CROSS_PRODUCT_MISMATCH)) {
    gaps.push({ id: "cross-product", detail: "两份产物对不上：.gil 回读控件数 / 模板数 / register·mount 成对 / 模拟器控件节点数，见 structure.checks" });
  }
  if (codeSet.has(L2_REF_CODES.BASELINE_MISSING)) {
    gaps.push({ id: "reference-baseline", detail: "参考基线缺失或读数不完整：先跑 node scripts/foundation/reference.mjs --record experience/foundation/reference" });
  }
  return gaps;
}

// ---------------------------------------------------------------------------
// 纯函数 7：证据脱敏（绝对路径 → <BeyondLocal> / <hostRoot> / 仓库相对）
// ---------------------------------------------------------------------------
function normalizeRoots(roots) {
  const out = {};
  for (const [key, value] of Object.entries(asObject(roots))) {
    const text = toPosix(String(value || "")).replace(/\/+$/, "");
    if (text) out[key] = text;
  }
  return out;
}

/**
 * 把已知根的绝对路径前缀换成脱敏标记；剩余的盘符绝对路径只留文件名（不泄露目录结构）。
 * @param {string} text
 * @param {{repoRoot?:string, hostRoot?:string, simRoot?:string}} roots
 */
export function sanitizeText(text, roots = {}) {
  const normalized = normalizeRoots(roots);
  let output = String(text ?? "").replaceAll("\\", "/");
  const replacePrefix = (root, token) => {
    if (!root) return;
    let index = 0;
    let result = "";
    for (;;) {
      const at = output.toLowerCase().indexOf(root.toLowerCase(), index);
      if (at < 0) { result += output.slice(index); break; }
      const before = at === 0 ? "" : output[at - 1];
      const stopRaw = at + root.length;
      const after = output[stopRaw] ?? "";
      const okBefore = before === "" || /[\s"'([{=:,（]/.test(before);
      const okAfter = after === "" || after === "/" || /[\s"',;)\]}）]/.test(after);
      result += output.slice(index, at);
      if (okBefore && okAfter) {
        result += token;
        if (token) result += "/";
        index = stopRaw + (after === "/" ? 1 : 0);
      } else {
        result += output.slice(at, stopRaw);
        index = stopRaw;
      }
    }
    output = result;
  };
  replacePrefix(normalized.repoRoot, "");
  replacePrefix(normalized.simRoot, "<BeyondLocal>/simulator");
  replacePrefix(normalized.hostRoot, "<hostRoot>");
  // 剩余盘符绝对路径：<BeyondLocal>/<文件名>（不泄露目录结构）
  output = output.replace(/[A-Za-z]:\/[^\s"',;)\]]+/g, (match) => "<BeyondLocal>/" + match.split("/").filter(Boolean).pop());
  return output;
}

/** 深度脱敏（对象/数组/字符串），非字符串原样保留。 */
export function sanitizeDeep(value, roots = {}) {
  if (typeof value === "string") return sanitizeText(value, roots);
  if (Array.isArray(value)) return value.map((item) => sanitizeDeep(item, roots));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = sanitizeDeep(item, roots);
    return out;
  }
  return value;
}

// ---------------------------------------------------------------------------
// 负例矩阵（内存变异 blueprint，不碰 l2-subject.mjs 本体）
// ---------------------------------------------------------------------------
function panelOf(blueprint) {
  return asObject(asArray(asObject(blueprint).ui)[0]);
}

function rootControls(blueprint) {
  const controls = asArray(panelOf(blueprint).controls);
  return asArray(asObject(controls[0]).children);
}

function setRootControls(blueprint, next) {
  const panel = panelOf(blueprint);
  const controls = asArray(panel.controls);
  if (!controls[0]) controls.push({ id: "l2-root", name: "验收台根容器", type: "ClientUIContainerControl", props: {}, children: [] });
  controls[0].children = next;
  return blueprint;
}

export const L2_REF_NEGATIVES = Object.freeze([
  {
    id: "sparse-blueprint",
    expect: L2_REF_CODES.NODES_LOW,
    description: "只留前 20 个控件：场景节点应 < minSceneNodes（165）",
    mutate(blueprint) {
      return setRootControls(blueprint, rootControls(blueprint).slice(0, 20));
    },
  },
  {
    id: "no-text",
    expect: L2_REF_CODES.COLORS_LOW,
    description: "去掉全部文本框（同几何换成纯色块，节点数不变）：色彩密度掉到纯色块量级（< 2,369）",
    mutate(blueprint) {
      const next = rootControls(blueprint).map((control) => {
        const node = asObject(control);
        if (String(node.type) !== "ClientUITextBoxControl") return control;
        const props = asObject(node.props);
        return {
          id: node.id,
          name: node.name,
          type: "ClientUIImageControl",
          props: { position: props.position, size: props.size, imageId: 100001, imageType: 1, imageColor: "#FF1B2836" },
        };
      });
      return setRootControls(blueprint, next);
    },
  },
  {
    id: "white-placeholder",
    expect: L2_REF_CODES.PLACEHOLDER_WHITE,
    description: "塞一个无 imageColor 的 image 控件（默认白块）",
    mutate(blueprint) {
      const next = rootControls(blueprint).concat([
        {
          id: "l2-negative-white",
          name: "负例白块",
          type: "ClientUIImageControl",
          props: { position: { x: 0, y: -300 }, size: { x: 200, y: 200 }, imageId: 100001 },
        },
      ]);
      return setRootControls(blueprint, next);
    },
  },
  {
    id: "text-fit-short",
    expect: L2_REF_CODES.TEXT_FIT_FAILED,
    description: "把一个文本框框高压到字号×1.45+4 以下（FN-001 回归）",
    mutate(blueprint) {
      const next = rootControls(blueprint).map((control) => {
        const node = asObject(control);
        if (node.id !== "l2-status-0") return control;
        const copy = JSON.parse(JSON.stringify(node));
        copy.props = { ...asObject(copy.props), size: { x: finite(asObject(asObject(copy.props).size).x, 520), y: 18 } };
        return copy;
      });
      return setRootControls(blueprint, next);
    },
  },
]);

// ---------------------------------------------------------------------------
// 交互正控（证明注入链路真实可用；不改 l2-subject.mjs 本体，只在内存里加输入面）
// ---------------------------------------------------------------------------
export const INTERACTION_PROBE_ID = "interaction-probe";

/**
 * 是否需要内存正控：只有主体规格**自己**没有输入绑定时才用（有绑定就用主体自己的日志判定，
 * 避免重复注入面 / id 冲突）。口径来自 buildL2Subject().expect.bindings，不硬编码。
 * @param {{bindings?:number}} expect
 */
export function needsInteractionProbe(expect) {
  return finite(asObject(expect).bindings, 0) === 0;
}

/** 正控变异（仅当主体无绑定）：1 个光标检测区域 + 2 条绑定（id 前缀 l2-ref- 以免与主体控件撞名）。 */
export function mutateInteractionProbe(blueprint) {
  const panel = panelOf(blueprint);
  const controls = asArray(panel.controls);
  const root = asObject(controls[0]);
  const children = asArray(root.children);
  const id = "l2-ref-probe-cursor";
  children.unshift({
    id,
    name: "光标探针（ref 正控）",
    type: "ClientUICursorEventAreaControl",
    props: { position: { x: 0, y: 0 }, size: { x: 400, y: 200 }, raycastTarget: true },
  });
  root.children = children;
  panel.bindings = asArray(panel.bindings).concat([
    { event: "cursor-click", control: id, action: "send-signal", signal: "l2_ref_probe_click" },
    { event: "key", control: id, key: "InteractKey", phase: "down", action: "send-signal", signal: "l2_ref_probe_key" },
  ]);
  return blueprint;
}

// ---------------------------------------------------------------------------
// 工具：时间戳 / 哈希 / 写盘 / 日志行
// ---------------------------------------------------------------------------
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

function rel(from, to) {
  return path.relative(from, to).replaceAll("\\", "/");
}

function logLinesOf(normalizedLogs) {
  return String(asObject(normalizedLogs).text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function firstNamedControl(scene) {
  const nodes = asArray(asObject(scene).nodes);
  for (const node of nodes) {
    const kind = String(asObject(node).kind || "");
    const name = typeof asObject(node).name === "string" ? node.name : "";
    if (!name) continue;
    if (kind === "textbox" || kind === "image" || kind === "button" || kind === "cursor") return name;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 输入注入（真注入；注入不可用时如实记 limitation，不假装点了）
// ---------------------------------------------------------------------------
/**
 * 通过 controller.play 直连模拟器 play worker 注入输入（worker 支持 pointer/key/click）。
 * @returns {Promise<{strategy:string, attempts:Array, point:object|null, clickName:string|null}>}
 */
export async function injectInput(controller, { scene = null, width = 0, height = 0, point = null, key = "KeyboardInteractKeyDown" } = {}) {
  const attempts = [];
  const push = async (action, args) => {
    try {
      await controller.play(action, args);
      attempts.push({ action, args, ok: true });
    } catch (error) {
      attempts.push({ action, args, ok: false, error: String((error && error.message) || error) });
    }
  };
  const canvasPoint = point || { x: Math.round((finite(width, 0) || 0) / 2), y: Math.round((finite(height, 0) || 0) / 2) };
  // 1) 真指针点击（引擎 hitPlayControl → CursorDown/Up/Click）
  await push("pointer", { type: "click", x: canvasPoint.x, y: canvasPoint.y });
  // 2) 真按键（引擎 injectKey → Keyboard<X>KeyDown）
  await push("key", { key });
  // 3) 按控件名点击（引擎 playClick，等价 Unity Button.onClick 派发）
  const clickName = firstNamedControl(scene);
  if (clickName) await push("click", { name: clickName });
  return { strategy: "inject", attempts, point: canvasPoint, clickName };
}

// ---------------------------------------------------------------------------
// 生成物渲染（生成 → 存档 → 模拟器 → PNG/场景/日志/审计）
// ---------------------------------------------------------------------------
async function renderProduct({ blueprint, dir, canvasId, simRoot, requireInject = false, fromGil = null }) {
  const session = await import("../../qianxing/sim/session.mjs");
  const { auditScene } = await import("../../qianxing/verify/audit.mjs");

  mkdirSync(dir, { recursive: true });
  let generated = null;
  let save = null;
  let derive = null;
  let savePath = null;
  let buildDir = null;
  if (fromGil) {
    // 派生档（契约 §3）：存档由 .gil 现场派生，不再从蓝图另写一份（否则是"自己验证自己"）。
    const { deriveSimulatorSave, DERIVE_HOST_CODE } = await import("./l2-derive.mjs");
    derive = await deriveSimulatorSave({
      gilPath: fromGil.gilPath,
      hostRoot: fromGil.hostRoot ?? null,
      playerId: fromGil.playerId ?? null,
      mapId: fromGil.mapId ?? null,
      outDir: dir,
      canvasId,
      rootId: fromGil.rootId ?? null,
      instanceNodeId: fromGil.instanceNodeId ?? null,
      missingPolicy: fromGil.missingPolicy ?? "error",
    });
    if (!derive.ok) {
      const hostDown = derive.code === DERIVE_HOST_CODE;
      throw Object.assign(
        new Error(
          "派生档失败（" + (derive.code || (derive.gates && derive.gates.codes.join(",")) || "?") + "）：" +
            String(derive.detail || derive.derived?.reason || "见 L2-DERIVE-EVIDENCE.json")
        ),
        { environment: hostDown, derive }
      );
    }
    savePath = derive.savePath;
  } else {
    const { generatePackage } = await import("../../qianxing/generate/index.mjs");
    const { buildSimulatorSave } = await import("../../qianxing/sim/save.mjs");
    buildDir = path.join(dir, "build");
    generated = await generatePackage(blueprint, buildDir);
    savePath = path.join(dir, "subject.save.json");
    save = buildSimulatorSave({ buildDir, blueprint, outPath: savePath, canvasId });
    if (!save || save.ok !== true) {
      throw Object.assign(new Error("buildSimulatorSave 失败：" + ((save && save.reason) || "unknown")), { environment: true });
    }
  }
  const open = await session.openSimulator({ root: simRoot ?? undefined, workspacePath: dir });
  if (!open || open.ok !== true) {
    throw Object.assign(new Error("模拟器不可用：" + ((open && open.reason) || "unknown")), { environment: true });
  }
  const controller = open.controller;
  let started = null;
  let got = null;
  let shot = null;
  let injection = null;
  let beforeLines = [];
  let afterLines = [];
  let historyEvents = [];
  try {
    const loaded = await session.loadSave(controller, savePath);
    if (!loaded || loaded.ok !== true) throw new Error("save 加载失败：" + ((loaded && loaded.reason) || "unknown"));
    started = await session.startPlay(controller, { canvasId });
    if (!started || started.ok !== true) throw new Error("playStart 失败：" + ((started && started.reason) || "unknown"));
    got = await session.playGet(controller, { view: true, inspect: true });
    if (!got || got.ok !== true) throw new Error("playGet 失败：" + ((got && got.reason) || "unknown"));
    shot = await session.playScreenshot(controller);
    if (!shot || shot.ok !== true) throw new Error("playScreenshot 失败：" + ((shot && shot.reason) || "unknown"));
    beforeLines = logLinesOf(got.logs);
    if (requireInject) {
      injection = await injectInput(controller, {
        scene: got.snapshot && got.snapshot.scene,
        width: got.width,
        height: got.height,
      });
      const after = await session.playGet(controller, { view: true, inspect: true });
      afterLines = after && after.ok === true ? logLinesOf(after.logs) : beforeLines;
      try {
        const history = await controller.play("history", {});
        historyEvents = asArray(asObject(history).events);
      } catch {
        historyEvents = [];
      }
    }
  } finally {
    await session.disposeSimulator(controller);
  }

  const png = Buffer.isBuffer(shot.png) ? shot.png : Buffer.from(shot.png || []);
  if (png.length < 8 || !png.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new Error("playScreenshot 返回内容不是 PNG（magic 不匹配）");
  }
  const scene = (got.snapshot && got.snapshot.scene) || null;
  const canvasWidth = finite(got.width, finite(started.width, 0)) || 0;
  const canvasHeight = finite(got.height, finite(started.height, 0)) || 0;

  const pngPath = path.join(dir, "subject.png");
  writeFileSync(pngPath, png);
  const scenePath = path.join(dir, "scene.json");
  writeJson(scenePath, scene);
  const logsPath = path.join(dir, "logs.json");
  writeJson(logsPath, { total: got.logs.total, lines: logLinesOf(got.logs), serverTotal: got.serverLogs.total, serverLines: logLinesOf(got.serverLogs) });
  const audit = auditScene({ scene, canvasWidth, canvasHeight, screenshot: { png, width: canvasWidth, height: canvasHeight } });
  const auditPath = path.join(dir, "audit.json");
  writeJson(auditPath, audit);

  const pixels = pngPixelStats(png);
  const stats = sceneNodeStats(scene);
  // 占位白块：派生档看派生模型（.gil 真实字段），蓝图档看蓝图（离线预演）。
  const placeholders = derive
    ? asArray(derive.placeholders)
    : findPlaceholderImages(asArray(asArray(asObject(blueprint).ui)[0] ? asObject(asObject(blueprint).ui[0]).controls : []));
  const scenePlaceholders = findScenePlaceholderImages(asArray(asObject(scene).nodes));
  return {
    ok: true,
    dir,
    png,
    pngPath,
    scenePath,
    logsPath,
    auditPath,
    savePath,
    save,
    buildDir,
    buildFiles: derive ? asArray(derive.scriptInfo?.attached).length : asArray(generated.files).length,
    buildWarnings: derive ? [] : asArray(generated.warnings).slice(0, 20),
    derive,
    source: derive ? "derived-from-gil" : "blueprint",
    canvas: { width: canvasWidth, height: canvasHeight, canvasId: started.canvasId || canvasId },
    pixels,
    stats,
    placeholders,
    scenePlaceholders,
    audit: { ok: audit.ok === true, checks: asArray(audit.checks), counts: asObject(audit.counts), warnings: asArray(audit.warnings).slice(0, 10) },
    logs: { total: got.logs.total, lines: logLinesOf(got.logs), beforeLines, afterLines, serverTotal: got.serverLogs.total },
    injection,
    historyEvents,
  };
}

// ---------------------------------------------------------------------------
// 交叉产物（.gil 证据）：可选；给了就并上「控件数 == 规格数 / 模板 ≥3 / register·mount 成对」
// ---------------------------------------------------------------------------
/**
 * 从 .gil 产物证据（契约 §4 schema）抽交叉判据字段。
 * 字段缺失 → null（调用方按「对不上」红，fail-closed）。
 * @param {object} evidence foundation-l2-evidence（l2-ui.mjs 产物）
 * @param {{controls?:number}} spec 规格声明
 * @param {{controlNodes?:number}} sceneStats 模拟器侧控件节点数
 */
export function crossProductFrom(evidence, spec, sceneStats) {
  const doc = asObject(evidence);
  const specDoc = asObject(spec);
  const stats = asObject(sceneStats);
  const readback = asObject(doc.tree);
  const p5 = asObject(asObject(doc.paths).p5);
  const controls = finite(readback.count, finite(readback.controls, finite(asObject(doc.subject).controls)));
  const templates = finite(asArray(p5.templates).length > 0 ? asArray(p5.templates).length : finite(asObject(doc.subject).templates));
  const mountsPaired = asObject(doc.lua).mountsPaired === true ? true : asObject(doc.lua).mountsPaired === false ? false : null;
  // 规格侧：.gil 可创建子集（gilControls）+ 声明的 sim-only 控件（宿主 CLI 无创建入口）。
  // 口径来自 buildL2Subject().expect，不在这里硬编码 201/202。
  const simulatorOnly = asArray(specDoc.simulatorOnlyControls).map(String);
  const specGilControls = finite(specDoc.gilControls, finite(specDoc.controls));
  const sceneGilEligible = finite(stats.gilEligibleControlNodes, finite(stats.controlNodes));
  const missing = [];
  if (controls === null) missing.push("tree.count / subject.controls");
  if (templates === null) missing.push("paths.p5.templates / subject.templates");
  if (mountsPaired === null) missing.push("lua.mountsPaired");
  if (specGilControls === null) missing.push("spec.gilControls");
  return {
    provided: true,
    ok: missing.length === 0,
    missing,
    controls,
    templates,
    mountsPaired,
    // 口径：.gil 回读控件数 == 规格可创建子集 == 模拟器 textbox+image 节点数（container 不算）。
    specControls: specGilControls,
    specControlsAll: finite(specDoc.controls),
    simulatorOnly,
    sceneControls: sceneGilEligible,
    sceneNodes: finite(stats.nodes),
    sceneContainers: finite(stats.containers),
    sceneOnlyNodes: finite(stats.otherControlNodes),
    mapId: asObject(doc.map).mapId ?? null,
    name: asObject(doc.map).name ?? null,
    source: "foundation-l2-evidence",
  };
}

// ---------------------------------------------------------------------------
// 参考基线（fail-closed）
// ---------------------------------------------------------------------------
/**
 * 读参考基线 JSON + 参考渲染 PNG，算出阈值。
 * @returns {{ok:boolean, code?:string, detail?:string, reference:object, thresholds:object, png:Buffer|null, pngPath:string}}
 */
export function loadBaseline({ baselinePath, referencePngPath, repoRoot = process.cwd() }) {
  const jsonPath = path.resolve(baselinePath);
  if (!existsSync(jsonPath)) {
    return {
      ok: false,
      code: L2_REF_CODES.BASELINE_MISSING,
      detail: "参考基线缺失：" + rel(repoRoot, jsonPath) + "（先跑 node scripts/foundation/reference.mjs --record experience/foundation/reference）",
      reference: {},
      thresholds: { ok: false, minSceneNodes: null, minDistinctColors: null },
      png: null,
      pngPath: "",
    };
  }
  let doc = null;
  try {
    doc = JSON.parse(readFileSync(jsonPath, "utf8"));
  } catch (error) {
    return {
      ok: false,
      code: L2_REF_CODES.BASELINE_MISSING,
      detail: "参考基线 JSON 解析失败：" + String((error && error.message) || error),
      reference: {},
      thresholds: { ok: false, minSceneNodes: null, minDistinctColors: null },
      png: null,
      pngPath: "",
    };
  }
  const ref = asObject(doc.reference);
  const scene = asObject(ref.scene);
  const metadata = {
    nodes: finite(scene.nodes),
    colors: finite(ref.distinctColors),
    textNodes: finite(scene.textNodes),
    imageNodes: finite(scene.imageNodes),
    pngBytes: finite(ref.pngBytes),
    logs: finite(ref.logs),
    name: ref.name ?? null,
    save: ref.save ?? null,
    scripts: finite(ref.scripts),
    generatedAt: doc.generatedAt ?? null,
    kinds: asObject(scene.kinds),
  };
  const thresholds = computeThresholds(metadata);
  if (thresholds.ok !== true) {
    return {
      ok: false,
      code: L2_REF_CODES.BASELINE_MISSING,
      detail: "参考读数不完整：" + thresholds.errors.join("；"),
      reference: metadata,
      thresholds,
      png: null,
      pngPath: "",
    };
  }
  const pngPath = path.resolve(referencePngPath || path.join(path.dirname(jsonPath), "tetris-ref-render-pc.png"));
  if (!existsSync(pngPath)) {
    return {
      ok: false,
      code: L2_REF_CODES.BASELINE_MISSING,
      detail: "参考渲染 PNG 缺失：" + rel(repoRoot, pngPath),
      reference: metadata,
      thresholds,
      png: null,
      pngPath: "",
    };
  }
  const png = readFileSync(pngPath);
  const pixels = pngPixelStats(png);
  return {
    ok: true,
    reference: { ...metadata, pngWidth: pixels.width, pngHeight: pixels.height, pngBytesActual: pixels.bytes, whiteRatio: pixels.whiteRatio, distinctColorsActual: pixels.distinctColors },
    thresholds,
    png,
    pngPath,
    pixels,
  };
}

// ---------------------------------------------------------------------------
// 宿主 commit（只读探测；不写宿主）
// ---------------------------------------------------------------------------
async function detectHostCommit(hostRoot) {
  try {
    const { resolveHostRoot } = await import("../../qianxing/adapters/host-tools.mjs");
    const { detectHost } = await import("../../qianxing/pipeline.mjs");
    const resolved = resolveHostRoot({ hostRoot: hostRoot ?? undefined });
    const root = resolved && resolved.root ? resolved.root : resolved;
    const host = await detectHost({ root });
    return { ok: Boolean(host && host.found), commit: (host && host.commit) || null, root: root || null };
  } catch {
    return { ok: false, commit: null, root: null };
  }
}

// ---------------------------------------------------------------------------
// 负例 / 正控 / 主体
// ---------------------------------------------------------------------------
async function runNegative(def, context) {
  const { buildL2Subject } = await import("./l2-subject.mjs");
  const { blueprint } = buildL2Subject();
  const mutated = def.mutate(blueprint);
  const dir = path.join(context.outDir, "negatives", def.id);
  try {
    const product = await renderProduct({ blueprint: mutated, dir, canvasId: context.canvasId, simRoot: context.simRoot });
    const tiers = evaluateTiers({
      sceneStats: product.stats,
      pixels: product.pixels,
      thresholds: context.thresholds,
      placeholders: product.placeholders.concat(product.scenePlaceholders.flagged || []),
      textFit: product.stats.textFit,
    });
    const verdict = negativeVerdict(def, { codes: tiers.codes, gatesOk: tiers.ok });
    return {
      id: def.id,
      description: def.description,
      expected: def.expect,
      pass: verdict.pass,
      codes: tiers.codes,
      detail: verdict.detail,
      readings: {
        sceneNodes: product.stats.nodes,
        distinctColors: product.pixels.distinctColors,
        whiteRatio: remap(product.pixels.whiteRatio, 6),
        textFits: product.stats.textFit.fits + "/" + product.stats.textFit.declaredText,
        textFitFailed: product.stats.textFit.failed.length,
        placeholders: product.placeholders.length,
      },
      artifacts: { png: rel(context.outDir, product.pngPath), scene: rel(context.outDir, product.scenePath) },
    };
  } catch (error) {
    return {
      id: def.id,
      description: def.description,
      expected: def.expect,
      pass: false,
      codes: [],
      detail: "执行异常：" + String((error && error.message) || error),
      readings: null,
      artifacts: null,
    };
  }
}

async function runProbe(context) {
  const { buildL2Subject } = await import("./l2-subject.mjs");
  const { blueprint } = buildL2Subject();
  const mutated = mutateInteractionProbe(blueprint);
  const dir = path.join(context.outDir, "probe");
  try {
    const product = await renderProduct({ blueprint: mutated, dir, canvasId: context.canvasId, simRoot: context.simRoot, requireInject: true });
    const interaction = evaluateInteraction({
      injection: product.injection,
      before: product.logs.beforeLines,
      after: product.logs.afterLines,
      historyEvents: product.historyEvents,
    });
    return {
      id: INTERACTION_PROBE_ID,
      description: "交互正控：内存加 1 个光标检测区域 + 2 条绑定（cursor-click / key），真注入后日志应命中",
      ok: interaction.ok,
      codes: interaction.codes,
      interaction,
      readings: {
        sceneNodes: product.stats.nodes,
        logsBefore: product.logs.beforeLines.length,
        logsAfter: product.logs.afterLines.length,
        historyEvents: product.historyEvents.length,
        injected: asArray(asObject(product.injection).attempts).filter((attempt) => attempt.ok).map((attempt) => attempt.action),
      },
      artifacts: { png: rel(context.outDir, product.pngPath), logs: rel(context.outDir, product.logsPath) },
    };
  } catch (error) {
    return {
      id: INTERACTION_PROBE_ID,
      description: "交互正控",
      ok: false,
      codes: [],
      interaction: null,
      detail: "执行异常：" + String((error && error.message) || error),
      readings: null,
      artifacts: null,
    };
  }
}

async function runBase(context) {
  const { buildL2Subject } = await import("./l2-subject.mjs");
  const { blueprint, expect } = buildL2Subject();
  const dir = path.join(context.outDir, "base");
  const product = await renderProduct({ blueprint, dir, canvasId: context.canvasId, simRoot: context.simRoot, requireInject: true, fromGil: context.fromGil ?? null });
  // 交互档的适用边界（D-037，2026-12-07）：
  //   蓝图路径的 Lua 由 blueprint.bindings 生成（QAX.input.on_cursor/on_key + send-signal），模拟器注入可达 ⇒ 判据成立；
  //   派生路径挂的是 .gil 里登记的手写 Lua（qianxing/lua/l2-subject.lua），它不做输入注册 ⇒ 注入证明不了输入路径。
  // 派生档不判这一档（显式声明，不静默放行），真机输入证据由 f23（E_L2_CLIENT_RUN_MISSING）+ f22 证据槽覆盖。
  const derivedSource = product.source === "derived-from-gil";
  const interactionDeferred = derivedSource
    ? {
        skipped: true,
        reason:
          "派生档（.gil）挂的是手写 qianxing/lua/l2-subject.lua：无输入注册 ⇒ 模拟器注入证明不了真机输入路径；" +
          "交互证据由 f23（l2-client-run 的 E_L2_CLIENT_RUN_MISSING）与 f22 真机日志证据槽覆盖（D-037）",
      }
    : null;
  const interaction = interactionDeferred
    ? interactionDeferred
    : evaluateInteraction({
        injection: product.injection,
        before: product.logs.beforeLines,
        after: product.logs.afterLines,
        historyEvents: product.historyEvents,
      });
  const tiers = evaluateTiers({
    sceneStats: product.stats,
    pixels: product.pixels,
    thresholds: context.thresholds,
    placeholders: product.placeholders.concat(product.scenePlaceholders.flagged || []),
    cross: context.cross,
    spec: expect,
    textFit: product.stats.textFit,
    derive: product.derive ? { provided: true, gates: product.derive.gates, derived: product.derive.derived, root: product.derive.root, scriptInfo: product.derive.scriptInfo } : null,
    interaction: interactionDeferred
      ? null
      : {
          injection: product.injection,
          before: product.logs.beforeLines,
          after: product.logs.afterLines,
          historyEvents: product.historyEvents,
        },
  });
  const inputBindings = asArray(asObject(asArray(asObject(blueprint).ui)[0]).bindings).length;
  return { product, expect, blueprint, tiers, interaction, interactionDeferred, injection: product.injection, inputBindings };
}

// ---------------------------------------------------------------------------
// 证据打包
// ---------------------------------------------------------------------------
function buildEvidence({ options, baseline, base, negatives, probe, host, sideBySide, pixels, diffRows, outDir, repoRoot }) {
  const product = base.product;
  const tiers = base.tiers;
  const thresholds = baseline.thresholds;
  const referenceSection = {
    nodes: baseline.reference.nodes,
    colors: baseline.reference.colors,
    textNodes: baseline.reference.textNodes,
    imageNodes: baseline.reference.imageNodes,
    pngBytes: baseline.reference.pngBytes,
    png: rel(repoRoot, baseline.pngPath),
    pngSha256: sha256(baseline.png),
    name: baseline.reference.name,
    generatedAt: baseline.reference.generatedAt,
    thresholds: { minSceneNodes: thresholds.minSceneNodes, minDistinctColors: thresholds.minDistinctColors, ratio: thresholds.ratio },
    source: rel(repoRoot, path.resolve(options.baseline)),
  };
  const renderSection = {
    png: rel(outDir, product.pngPath),
    scene: rel(outDir, product.scenePath),
    logs: rel(outDir, product.logsPath),
    audit: rel(outDir, product.auditPath),
    sceneNodes: product.stats.nodes,
    kinds: product.stats.kinds,
    controlNodes: product.stats.controlNodes,
    textNodes: product.stats.textNodes,
    imageNodes: product.stats.imageNodes,
    // 可创建子集（textbox+image）与 scene 里其它节点：container 是脚手架，sim-only 控件不进 scene。
    gilEligibleControlNodes: product.stats.gilEligibleControlNodes,
    containers: product.stats.containers,
    otherControlNodes: product.stats.otherControlNodes,
    distinctColors: product.pixels.distinctColors,
    whiteRatio: remap(product.pixels.whiteRatio, 6),
    whitePixels: product.pixels.whitePixels,
    pngBytes: product.png.length,
    pngSha256: sha256(product.png),
    canvas: product.canvas,
    textFits: product.stats.textFit.ok,
    textFitDetail: { declared: product.stats.textFit.declaredText, fits: product.stats.textFit.fits, failed: product.stats.textFit.failed.length, missing: product.stats.textFit.missing.length },
    placeholders: product.placeholders,
    scenePlaceholders: product.scenePlaceholders,
    auditOk: product.audit.ok,
    auditChecks: product.audit.checks.map((entry) => ({ id: entry.id, status: entry.status, detail: entry.detail })),
    logsTotal: product.logs.total,
    saveBytes: asObject(product.save).bytes ?? null,
    saveControls: asObject(product.save).controls ?? null,
    saveWarnings: asArray(asObject(product.save).warnings).slice(0, 10),
    buildFiles: product.buildFiles,
    // 产物来源（契约 §3）：derived-from-gil = 渲染证据来自 .gil 派生；blueprint = 离线预演（不能当出口证据）。
    source: product.source ?? "blueprint",
  };
  const injection = asObject(base.injection);
  const interactionSection = {
    // 派生档不判交互档（D-037）：显式声明，不是"没测"。
    deferred: Boolean(base.interactionDeferred),
    deferReason: base.interactionDeferred ? base.interactionDeferred.reason : null,
    mode: asArray(injection.attempts).length > 0 ? "injected" : "none",
    supported: asArray(injection.attempts).some((attempt) => attempt.ok === true),
    subjectInputBindings: finite(base.inputBindings, 0),
    attempts: asArray(injection.attempts),
    point: injection.point || null,
    clickName: injection.clickName || null,
    historyEvents: base.product.historyEvents.slice(0, 20),
    histogram: {
      pointer: base.product.historyEvents.filter((event) => event.kind === "pointer").length,
      key: base.product.historyEvents.filter((event) => event.kind === "key").length,
      click: base.product.historyEvents.filter((event) => event.kind === "click").length,
    },
    logsBefore: base.product.logs.beforeLines,
    logsAfter: base.product.logs.afterLines,
    matched: matchInputLogs(base.product.logs.afterLines.filter((line) => !base.product.logs.beforeLines.includes(line))),
    limitation: asArray(base.product.logs.afterLines).length === 0
      ? "主体 clientScript 无 bindings → 生成 Lua 无输入监听，注入后客户端日志全程静默（注入本身由引擎 history 记录证明已送达）"
      : null,
    probe: probe
      ? probe.skipped === true
        ? { id: probe.id, skipped: true, detail: probe.detail || null }
        : { id: probe.id, ok: probe.ok, codes: probe.codes, readings: probe.readings, artifacts: probe.artifacts, detail: probe.detail || null }
      : { skipped: true },
    gates: tiers.interaction ? tiers.interaction.checks : [],
  };
  return {
    schemaVersion: SCHEMA_VERSION,
    kind: EVIDENCE_KIND,
    generatedAt: new Date().toISOString(),
    hostCommit: host.commit,
    env: { node: process.version, simRoot: host.simRoot || null, canvasId: options.canvas },
    command: "node scripts/foundation/l2-ref.mjs --case " + options.cases + (options.record ? " --record " + rel(repoRoot, path.resolve(options.record)) : ""),
    subject: {
      spec: "scripts/foundation/l2-subject.mjs",
      controls: base.expect.controls,
      // .gil 可创建子集（宿主 CLI 有入口的 textbox/image 类）：交叉判据按这个数比，不硬编码。
      gilControls: base.expect.gilControls,
      // 声明的 sim-only 控件（宿主 assets:ui create 无该类型入口）：交互由日志断言，节点统计里不出现。
      simulatorOnlyControls: asArray(base.expect.simulatorOnlyControls),
      bindings: base.expect.bindings,
      textNodes: base.expect.textNodes,
      imageNodes: base.expect.imageNodes,
      templates: base.expect.templates,
      scripts: base.expect.scripts,
      minSceneNodesDeclared: base.expect.minSceneNodes,
    },
    reference: referenceSection,
    thresholds: { minSceneNodes: thresholds.minSceneNodes, minDistinctColors: thresholds.minDistinctColors, ratio: thresholds.ratio, source: "ceil(参考 × 0.5)", whiteRatioLimit: WHITE_RATIO_LIMIT, minClientTemplates: MIN_CLIENT_TEMPLATES },
    render: renderSection,
    // 派生档：与 .gil 一一对应的读数（.gil 唯一真源；error issue 0 才算绿）
    derive: product.derive
      ? {
          provided: true,
          source: "qianxing/sim/from-gil.mjs",
          gil: product.derive.gil,
          root: product.derive.root,
          save: rel(outDir, product.derive.savePath ?? ""),
          nodes: finite(asObject(product.derive.derived).nodes),
          gates: product.derive.gates,
          issueCounts: asObject(asObject(product.derive.derived).issueCounts),
          issues: asArray(asObject(product.derive.derived).issues).map((issue) => ({
            code: issue.code,
            severity: issue.severity,
            id: issue.id ?? null,
            kind: issue.kind ?? null,
            field: issue.field ?? null,
            detail: String(issue.detail ?? "").slice(0, 400),
          })),
          modelStats: asObject(asObject(product.derive.derived).modelStats),
          fillSatisfied: asObject(product.derive.derived).fillSatisfied ?? null,
          placeholders: asArray(product.derive.placeholders),
          scripts: {
            mounts: finite(asObject(product.derive.scriptInfo).mounts, 0),
            attached: asArray(asObject(product.derive.scriptInfo).attached).map((item) => ({ hostId: item.hostId, name: item.name, sourceFrom: item.sourceFrom, bytes: item.bytes, sha256: item.sha256 })),
            missing: asArray(asObject(product.derive.scriptInfo).missing),
          },
        }
      : { provided: false, note: "未给 --from-gil：渲染产物来自蓝图（离线预演，不能作为出口证据）" },
    structure: {
      ok: tiers.structure.ok,
      codes: tiers.structure.codes,
      checks: tiers.structure.checks,
      simulatorOnly: {
        declared: asArray(base.expect.simulatorOnlyControls),
        createdByHostCli: false,
        hostSidePath: "编辑器手工添加光标事件区域，或 GIA 导入（宿主 assets:ui create 只支持 textbox|image|custom-button|input-box|message-queue）",
        assertedBy: "interaction（注入后客户端日志命中）",
        inSceneNodes: finite(product.stats.otherControlNodes, 0),
      },
      sceneAccounting: {
        nodes: product.stats.nodes,
        gilEligible: product.stats.gilEligibleControlNodes,
        containers: product.stats.containers,
        other: product.stats.otherControlNodes,
      },
      cross: contextCrossSummary(base.tiers, options),
    },
    interaction: interactionSection,
    sideBySide: sideBySide,
    pixels,
    diff: diffRows,
    negative: negatives,
    gates: {
      ok: tiers.ok,
      codes: tiers.codes,
      structure: tiers.structure.ok,
      render: tiers.render.ok,
      interaction: tiers.interaction ? tiers.interaction.ok : null,
    },
    gaps: gapList({
      codes: tiers.codes,
      thresholds,
      sceneStats: product.stats,
      pixels: product.pixels,
      placeholders: product.placeholders.concat(product.scenePlaceholders.flagged || []),
      textFit: product.stats.textFit,
      interaction: { attempts: injection.attempts, historyEvents: product.historyEvents },
      inputBindings: base.inputBindings,
    }),
    negativeOk: negatives.every((row) => row.pass === true),
    probeOk: probe && probe.skipped !== true ? probe.ok === true : null,
    probeSkipped: Boolean(probe && probe.skipped === true),
    ok: tiers.ok && negatives.every((row) => row.pass === true) && (!probe || probe.skipped === true || probe.ok === true),
    cleanup: { status: "kept", note: "只写本仓 qianxing/out/ 与 --record 目录；未写宿主地图、未碰 .gil" },
    artifacts: { outDir: rel(repoRoot, outDir) },
  };
}

function contextCrossSummary(tiers, options) {
  const crossCheck = asArray(tiers.structure.checks).find((entry) => entry.id === "cross-product");
  const sceneCheck = asArray(tiers.structure.checks).find((entry) => entry.id === "scene-vs-spec");
  return {
    provided: options.l2Evidence ? true : false,
    evidence: options.l2Evidence ? options.l2Evidence : null,
    // 口径：.gil 回读控件数 == 规格可创建子集（gilControls）== 模拟器 textbox+image 节点数；
    // container 是脚手架不计；sim-only 控件（光标热区）由交互日志断言，不进节点统计。
    comparison: ".gilControls == spec.gilControls == scene.textbox+image（container/sim-only 不计）",
    status: crossCheck ? crossCheck.status : "missing",
    detail: crossCheck ? crossCheck.detail : "",
    sceneVsSpec: sceneCheck ? { status: sceneCheck.status, detail: sceneCheck.detail } : null,
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function usage() {
  return [
    "L2 参考差分（结构 / 渲染 / 交互 + 并排差分 + 证据）：node scripts/foundation/l2-ref.mjs",
    "  [--case all|base] [--out <dir>] [--record <dir>] [--baseline <json>] [--reference-png <png>]",
    "  [--l2-evidence <evidence.json>] [--canvas pc-16-9] [--sim-root <dir>] [--host <dir>] [--no-negatives] [--no-probe] [--json]",
    "  [--from-gil <map.gil>] [--gil-root <id>]  渲染产物改由 .gil 派生（契约 §3；不给则仍从蓝图另写一份，只用于离线预演）",
    "退出码：0 三档全绿 + 负例按指定 code 红 + 正控绿；1 有断言不过；2 环境错误（模拟器不可用）",
  ].join("\n");
}

function parseArgs(argv) {
  const out = {
    cases: "all",
    out: null,
    record: null,
    baseline: "experience/foundation/reference/REFERENCE-RENDER.json",
    referencePng: "experience/foundation/reference/tetris-ref-render-pc.png",
    l2Evidence: null,
    canvas: "pc-16-9",
    simRoot: null,
    host: null,
    negatives: true,
    probe: true,
    json: false,
    fromGil: null,
    gilRoot: null,
    playerId: 110170759,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--case") out.cases = String(next() || "all");
    else if (arg === "--out") out.out = next();
    else if (arg === "--record") out.record = next();
    else if (arg === "--baseline") out.baseline = next();
    else if (arg === "--reference-png") out.referencePng = next();
    else if (arg === "--l2-evidence") out.l2Evidence = next();
    else if (arg === "--canvas") out.canvas = String(next() || "pc-16-9");
    else if (arg === "--sim-root") out.simRoot = next();
    else if (arg === "--host") out.host = next();
    else if (arg === "--no-negatives") out.negatives = false;
    else if (arg === "--no-probe") out.probe = false;
    else if (arg === "--from-gil") out.fromGil = next();
    else if (arg === "--gil-root") out.gilRoot = Number(next());
    else if (arg === "--player-id") out.playerId = Number(next());
    else if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  if (out.cases !== "all" && out.cases !== "base") throw Object.assign(new Error("未知 --case：" + out.cases + "（all|base）"), { code: "ARGS_INVALID" });
  return out;
}

export async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(usage() + "\n");
    return 0;
  }
  const repoRoot = process.cwd();
  const outDir = path.resolve(options.out || path.join("qianxing", "out", "foundation-l2-ref", stamp()));
  mkdirSync(outDir, { recursive: true });

  const sim = (await import("../../qianxing/sim/session.mjs")).resolveSimulator({ root: options.simRoot ?? undefined });
  if (!sim || sim.found !== true) {
    process.stderr.write("foundation-l2-ref: 模拟器不可用（resolveSimulator.found=false；warnings=" + JSON.stringify((sim && sim.warnings) || []) + "）\n");
    return 2;
  }

  const baseline = loadBaseline({ baselinePath: options.baseline, referencePngPath: options.referencePng, repoRoot });
  const host = await detectHostCommit(options.host);
  host.simRoot = sim.root;

  if (baseline.ok !== true) {
    const evidence = {
      schemaVersion: SCHEMA_VERSION,
      kind: EVIDENCE_KIND,
      generatedAt: new Date().toISOString(),
      hostCommit: host.commit,
      env: { node: process.version, simRoot: sim.root, canvasId: options.canvas },
      reference: { ...baseline.reference, source: rel(repoRoot, path.resolve(options.baseline)) },
      thresholds: { minSceneNodes: null, minDistinctColors: null, ratio: REF_RATIO },
      render: null,
      structure: { ok: false, codes: [], checks: [] },
      interaction: { skipped: true },
      negative: [],
      gates: { ok: false, codes: [L2_REF_CODES.BASELINE_MISSING], structure: false, render: false, interaction: null },
      ok: false,
      failure: { code: baseline.code, detail: baseline.detail },
      artifacts: { outDir: rel(repoRoot, outDir) },
    };
    writeJson(path.join(outDir, "evidence.json"), sanitizeDeep(evidence, { repoRoot, hostRoot: host.root, simRoot: sim.root }));
    if (options.json) process.stdout.write(JSON.stringify(evidence, null, 2) + "\n");
    else process.stderr.write("foundation-l2-ref: " + baseline.detail + "（" + baseline.code + "）\n");
    return 1;
  }

  const context = { outDir, canvasId: options.canvas, simRoot: sim.root, thresholds: baseline.thresholds };

  // 交叉判据（可选）：--l2-evidence <foundation-l2-evidence.json>（.gil 产物证据）
  // 先只读解析文档；规格/场景读数要等主体渲染出来才齐全（不在这里硬编码控件数）。
  if (options.l2Evidence) {
    const evidencePath = path.resolve(options.l2Evidence);
    if (!existsSync(evidencePath)) {
      context.crossDoc = null;
      context.crossError = "--l2-evidence 不存在：" + rel(repoRoot, evidencePath);
    } else {
      try {
        context.crossDoc = JSON.parse(readFileSync(evidencePath, "utf8"));
        context.crossEvidencePath = rel(repoRoot, evidencePath);
      } catch (error) {
        context.crossDoc = null;
        context.crossError = "解析失败：" + String((error && error.message) || error);
      }
    }
  }

  // 派生档（--from-gil）：渲染产物改由 .gil 现场派生（契约 §3）。
  // 不给 --l2-evidence 也能跑：那时没有实例节点提示，l2-derive 退化为「全部客户端根」。
  if (options.fromGil) {
    const gilPath = path.resolve(options.fromGil);
    if (!existsSync(gilPath)) {
      process.stderr.write("foundation-l2-ref: --from-gil 不存在：" + gilPath + "\n");
      return 2;
    }
    const mapId = finite(asObject(asObject(context.crossDoc).map).mapId, finiteFromGilPath(gilPath));
    const instanceNodeId = finite(asObject(asObject(asObject(context.crossDoc).paths).p3).instanceNode, null);
    context.fromGil = {
      gilPath,
      hostRoot: host.root ?? null,
      playerId: Number.isSafeInteger(Number(options.playerId)) ? Number(options.playerId) : null,
      mapId,
      instanceNodeId,
      rootId: Number.isSafeInteger(Number(options.gilRoot)) ? Number(options.gilRoot) : null,
      missingPolicy: "error",
    };
  }

  const base = await runBase(context);
  // 交叉判据用「主体规格的可创建子集 + 模拟器可创建子集」补齐（spec 来自 buildL2Subject，scene 来自渲染）。
  if (options.l2Evidence) {
    context.cross = context.crossDoc
      ? { ...crossProductFrom(context.crossDoc, base.expect, base.product.stats), evidencePath: context.crossEvidencePath || null }
      : { provided: true, ok: false, reason: context.crossError || "无法读取 .gil 证据", controls: null, templates: null, mountsPaired: null, specControls: finite(base.expect.gilControls), simulatorOnly: asArray(base.expect.simulatorOnlyControls), sceneControls: finite(base.product.stats.gilEligibleControlNodes) };
    base.cross = context.cross;
    base.tiers = evaluateTiers({
      sceneStats: base.product.stats,
      pixels: base.product.pixels,
      thresholds: baseline.thresholds,
      placeholders: base.product.placeholders.concat(base.product.scenePlaceholders.flagged || []),
      cross: context.cross,
      spec: base.expect,
      textFit: base.product.stats.textFit,
      derive: base.product.derive ? { provided: true, gates: base.product.derive.gates, derived: base.product.derive.derived, root: base.product.derive.root, scriptInfo: base.product.derive.scriptInfo } : null,
      interaction: base.interactionDeferred
        ? null
        : {
            injection: base.product.injection,
            before: base.product.logs.beforeLines,
            after: base.product.logs.afterLines,
            historyEvents: base.product.historyEvents,
          },
    });
  }

  const negatives = [];
  if (options.cases === "all" && options.negatives) {
    for (const def of L2_REF_NEGATIVES) {
      negatives.push(await runNegative(def, { ...context, spec: base.expect }));
    }
  }
  let probe = null;
  if (options.cases === "all" && options.probe) {
    probe = needsInteractionProbe(base.expect)
      ? await runProbe(context)
      : {
          id: INTERACTION_PROBE_ID,
          skipped: true,
          ok: null,
          detail: "主体已原生含 bindings=" + finite(base.expect.bindings, 0) + "（sim-only 光标热区 + 光标/按键绑定），交互档由主体自身日志判定；内存正控不再需要",
        };
  }

  // 并排差分
  const sidePng = composeSideBySide(baseline.png, base.product.png);
  const sidePath = path.join(outDir, "side-by-side.png");
  writeFileSync(sidePath, sidePng);
  const pixels = compareImages(baseline.png, base.product.png);
  const diffRows = diffSummary({
    reference: {
      nodes: baseline.reference.nodes,
      distinctColors: baseline.reference.colors,
      textNodes: baseline.reference.textNodes,
      imageNodes: baseline.reference.imageNodes,
      pngBytes: baseline.reference.pngBytes,
      whiteRatio: baseline.reference.whiteRatio,
    },
    subject: {
      nodes: base.product.stats.nodes,
      distinctColors: base.product.pixels.distinctColors,
      textNodes: base.product.stats.textNodes,
      imageNodes: base.product.stats.imageNodes,
      pngBytes: base.product.png.length,
      whiteRatio: base.product.pixels.whiteRatio,
    },
    thresholds: baseline.thresholds,
    pixels,
  });
  const sideBySide = {
    png: rel(outDir, sidePath),
    width: decodePng(sidePng).width,
    height: decodePng(sidePng).height,
    bytes: sidePng.length,
    layout: "left=reference(tetris-win11) · right=subject(L2)",
    psnr: pixels.psnr,
    psnrInfinite: pixels.psnrInfinite,
    diffPixels: pixels.diffPixels,
    diffRatio: remap(pixels.diffRatio, 6),
    sizeMatch: pixels.sizeMatch,
    referencePng: rel(repoRoot, baseline.pngPath),
    subjectPng: rel(outDir, base.product.pngPath),
  };

  const evidence = buildEvidence({
    options,
    baseline,
    base,
    negatives,
    probe,
    host,
    sideBySide,
    pixels: {
      psnr: pixels.psnr,
      psnrInfinite: pixels.psnrInfinite,
      diffPixels: pixels.diffPixels,
      diffRatio: remap(pixels.diffRatio, 6),
      tolerance: pixels.tolerance,
      sizeMatch: pixels.sizeMatch,
    },
    diffRows,
    outDir,
    repoRoot,
  });
  const sanitized = sanitizeDeep(evidence, { repoRoot, hostRoot: host.root, simRoot: sim.root });
  const evidencePath = path.join(outDir, "evidence.json");
  writeJson(evidencePath, sanitized);

  if (options.record) {
    const recordDir = path.resolve(options.record);
    mkdirSync(recordDir, { recursive: true });
    writeJson(path.join(recordDir, "L2-REF-EVIDENCE.json"), sanitized);
    writeFileSync(path.join(recordDir, "subject.png"), base.product.png);
    writeFileSync(path.join(recordDir, "side-by-side.png"), sidePng);
    writeJson(path.join(recordDir, "L2-REF-RUN.json"), {
      schemaVersion: SCHEMA_VERSION,
      kind: "foundation-l2-ref-run",
      generatedAt: new Date().toISOString(),
      command: evidence.command,
      outDir: rel(repoRoot, outDir),
      evidence: rel(repoRoot, path.join(recordDir, "L2-REF-EVIDENCE.json")),
      hostCommit: host.commit,
      readings: {
        sceneNodes: base.product.stats.nodes,
        distinctColors: base.product.pixels.distinctColors,
        whiteRatio: remap(base.product.pixels.whiteRatio, 6),
        textFits: base.product.stats.textFit.ok,
        thresholds: baseline.thresholds,
        psnr: pixels.psnr,
        diffRatio: remap(pixels.diffRatio, 6),
      },
      gates: evidence.gates,
      negative: negatives.map((row) => ({ id: row.id, expected: row.expected, pass: row.pass, codes: row.codes })),
      probe: probe ? { id: probe.id, ok: probe.ok } : null,
    });
  }

  if (options.json) {
    process.stdout.write(JSON.stringify(sanitized, null, 2) + "\n");
  } else {
    const lines = [];
    lines.push("L2 参考差分：" + (evidence.ok ? "通过" : "失败"));
    lines.push("  参考基线：" + baseline.reference.nodes + " nodes / " + baseline.reference.colors + " 色（" + (baseline.reference.name || "?") + "）");
    lines.push("  阈值（脚本从读数算）：nodes ≥ " + baseline.thresholds.minSceneNodes + " · 色 ≥ " + baseline.thresholds.minDistinctColors + " · 纯白 ≤ " + (WHITE_RATIO_LIMIT * 100).toFixed(2) + "%");
    lines.push("  主体渲染：" + base.product.stats.nodes + " nodes（textbox " + base.product.stats.textNodes + " / image " + base.product.stats.imageNodes + " / container " + base.product.stats.containers + "）· " + base.product.pixels.distinctColors + " 色 · 纯白 " + (remap(base.product.pixels.whiteRatio, 6) * 100).toFixed(4) + "% · PNG " + base.product.png.length + "B");
    lines.push("  文本 fits：" + base.product.stats.textFit.fits + "/" + base.product.stats.textFit.declaredText + (base.product.stats.textFit.ok ? " 全绿" : " 有失败"));
    for (const tier of ["structure", "render", "interaction"]) {
      const value = base.tiers[tier];
      if (!value) continue;
      lines.push("  " + (value.ok ? "PASS" : "FAIL") + " " + tier + "档" + (value.codes.length ? "：" + value.codes.join("、") : "") + " — " + asArray(value.checks).map((entry) => entry.id + "=" + entry.status).join(" "));
    }
    for (const gap of asArray(evidence.gaps)) lines.push("    差距 " + gap.id + "：" + gap.detail);
    lines.push("  并排差分：" + sideBySide.png + "（PSNR " + (pixels.psnr === null ? "∞（完全相同）" : remap(pixels.psnr, 2) + " dB") + " · 像素差 " + (remap(pixels.diffRatio, 4) * 100).toFixed(2) + "% · " + pixels.diffPixels + " px）");
    if (negatives.length) {
      lines.push("  负例：" + negatives.filter((row) => row.pass).length + "/" + negatives.length + " 命中指定 code");
      for (const row of negatives) lines.push("    " + (row.pass ? "PASS" : "FAIL") + " " + row.id + " → " + row.expected + (row.pass ? "" : "：" + row.detail));
    }
    if (probe) {
      if (probe.skipped === true) lines.push("  交互正控：跳过（" + probe.detail + "）");
      else lines.push("  交互正控：" + (probe.ok ? "PASS（真注入 → 日志命中 " + (probe.readings ? probe.readings.logsAfter + " 行" : "?") + "）" : "FAIL（" + (probe.detail || "见 evidence.interaction.probe") + "）"));
    }
    lines.push("  产物：" + rel(repoRoot, outDir));
    if (options.record) lines.push("  证据：" + rel(repoRoot, path.resolve(options.record)));
    process.stdout.write(lines.join("\n") + "\n");
  }
  return evidence.ok ? 0 : 1;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write("foundation-l2-ref: " + (error && error.message ? error.message : String(error)) + "\n");
      process.exit(error && error.environment ? 2 : 1);
    }
  );
}

export { usage, parseArgs, renderProduct, L2_REF_NEGATIVES as NEGATIVES };

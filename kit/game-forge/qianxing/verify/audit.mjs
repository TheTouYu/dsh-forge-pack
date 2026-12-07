// qianxing/verify/audit.mjs — L0 布局审计（契约 docs/foundation/L0-CONTRACT.md §2.2 / §4.3）
//
// 纯函数：只读传入的 scene / screenshot，不读文件系统、不取时钟、不写盘。
// 输出 { ok, checks:[{id,category,status:"pass"|"fail"|"warn",nodeId?,detail}], counts:{pass,fail,warn}, warnings[] }。
// fail-closed：scene 缺失 / nodes 非数组 / 画布尺寸缺失 / 一个可审计节点都没有 → ok=false，绝不默认通过。
//
// ── 坐标系（2026-12-07 用模拟器真实渲染校准） ─────────────────────────────────────────
// scene node 的 matrix 是「中心化场景位姿」：
//   - 本地坐标原点在节点矩形中心，本地矩形 = (-sourceWidth/2,-sourceHeight/2)..(+w/2,+h/2)；
//   - 矩阵把本地坐标映射到「父节点中心」为原点的坐标系；根节点的位姿已是画布坐标
//     （根容器铺满画布，tx/ty = 画布中心）。
// 所以画布 AABB = 从根到该节点的矩阵连乘后，再变换本地四角取 min/max。
// 校准证据（真实模拟器 1600×900 截图）：默认文本框 posX=-300/posY=250 的 scene matrix
// tx=-300,ty=250（根 tx=800,ty=450），算得 AABB x=450..550 / y=680..720，PNG 里字形/
// 背景正好落在该矩形内；title-image 与「守住水晶！」的半遮挡关系也按此规则复现。
// 注意：契约 §1 概述写的是「(0,0)-(sourceWidth,sourceHeight) 四角」，按字面把 (0,0)
// 当本地原点会整体偏移 +w/2,+h/2（根容器会算成 800..2400），与真实渲染不符；实现以
// 中心化语义为准，并在交付报告里列出该表述差异。
//
// ── z 语义 ────────────────────────────────────────────────────────────────────────
// z 是存储的树位置（front-to-back）：同一父节点下 z 更小的兄弟在渲染时更晚绘制（盖在上层）。
// 遮挡判定：text 被「z 更小（更晚绘制）的兄弟及其子树」里的不透明 image/fullscreen ≥95%
// 覆盖 → fail；透明度无法从快照判定时只记 warning，不瞎判。
//
// ── 判据常量（可复现的数字，不写成魔法值） ────────────────────────────────────────
// text.fits：非空文本且 textLayout.fits===false → fail（textLayout 缺失只 warning，不猜）。
// text.ink ：有 screenshot 才做；取样区 = AABB∩画布（不内缩，避免切掉靠边对齐的文字）；
//            背景色 = 不透明 bgColor，否则取矩形内像素中位色；
//            与背景色通道差 >24 记为差异像素，差异像素 < max(4, 取样像素*0.05%) 且文本非空 → fail。
// layout.bounds：AABB∩画布面积 = 0 → fail；部分出界 → warn（detail 带越界像素数）。
// layout.occlusion：见上，覆盖阈值 95%。
// layout.overlap：两个可见文本节点 AABB 相交 → warn（不影响 ok）。
// scene.nonempty：nodes=0 → fail；声明了文本（scene.textDeclared / declaredText / scene.tree）
//                 但场景里 0 个 textbox/textwindow → fail。

import { decodePng } from "../shapefit/png.mjs";

/** 契约 §2.2 六个 audit check id（顺序即输出顺序）。 */
export const L0_AUDIT_KINDS = Object.freeze([
  "text.fits",
  "text.ink",
  "layout.bounds",
  "layout.occlusion",
  "scene.nonempty",
  "layout.overlap",
]);

/** 判据常量：测试与证据 JSON 引用这些数字，避免实现漂移。 */
export const AUDIT_CONSTANTS = Object.freeze({
  TEXT_KINDS: Object.freeze(["textbox", "textwindow"]),
  OCCLUSION_COVERAGE: 0.95,
  INK_CHANNEL_TOLERANCE: 24,
  INK_PIXEL_DIFF_MIN: 4,
  // 契约 §2.2 的触发条件是「差异像素数 == 0」；0.05% 只用来吸收抗锯齿/渐变背景噪声。
  // 2026-12-07 真实 base 校准：640×120 文本框里 5 个字（fontSize 24）可见，
  // 取样 76800px 时阈值 = ceil(76800*0.0005) = 39；实测 pixelCount 远大于它。
  // 早前 0.2% 会让「宽框小字」系统性假红（base 误判 87 < 99）。
  INK_AREA_RATIO: 0.0005,
  EPSILON: 1e-6,
});

const CHECK_CATEGORY = Object.freeze({
  "text.fits": "text",
  "text.ink": "text",
  "layout.bounds": "layout",
  "layout.occlusion": "layout",
  "scene.nonempty": "scene",
  "layout.overlap": "layout",
});

const TEXT_KIND_SET = new Set(AUDIT_CONSTANTS.TEXT_KINDS);

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finiteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function textOf(node) {
  return typeof node.text === "string" ? node.text : "";
}

function hasVisibleText(node) {
  return textOf(node).trim().length > 0;
}

function isTextNode(node) {
  return isObject(node) && TEXT_KIND_SET.has(node.kind);
}

function identityMatrix() {
  return { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
}

function matrixOf(node) {
  const m = node.matrix;
  if (!isObject(m)) return null;
  const values = [m.a, m.b, m.c, m.d, m.tx, m.ty].map(Number);
  if (!values.every(Number.isFinite)) return null;
  const [a, b, c, d, tx, ty] = values;
  return { a, b, c, d, tx, ty };
}

function multiplyMatrix(outer, inner) {
  return {
    a: outer.a * inner.a + outer.c * inner.b,
    b: outer.b * inner.a + outer.d * inner.b,
    c: outer.a * inner.c + outer.c * inner.d,
    d: outer.b * inner.c + outer.d * inner.d,
    tx: outer.a * inner.tx + outer.c * inner.ty + outer.tx,
    ty: outer.b * inner.tx + outer.d * inner.ty + outer.ty,
  };
}

function applyMatrix(matrix, x, y) {
  return { x: matrix.a * x + matrix.c * y + matrix.tx, y: matrix.b * x + matrix.d * y + matrix.ty };
}

function sizeOf(node) {
  const width = finiteNumber(node.sourceWidth);
  const height = finiteNumber(node.sourceHeight);
  if (width === null || height === null) return null;
  if (width < 0 || height < 0) return null;
  return { width, height };
}

/** 节点本地矩形四角（中心化局部坐标）→ 画布 AABB。 */
export function aabbFromMatrix(matrix, width, height) {
  const halfW = width / 2;
  const halfH = height / 2;
  const corners = [
    [-halfW, -halfH],
    [halfW, -halfH],
    [halfW, halfH],
    [-halfW, halfH],
  ].map(([x, y]) => applyMatrix(matrix, x, y));
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const bottom = Math.min(...ys);
  const top = Math.max(...ys);
  return { left, bottom, right, top, width: right - left, height: top - bottom, corners };
}

function rectArea(rect) {
  return Math.max(0, rect.width) * Math.max(0, rect.height);
}

function rectIntersectionArea(a, b) {
  const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const height = Math.max(0, Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom));
  return width * height;
}

/**
 * 收集节点画布 AABB。返回 { entries, warnings }：
 * - entries: Map<nodeId, { node, aabb }>（只含 matrix/size 都合法的节点）
 * - warnings: 结构问题（重复 id / 缺 matrix 等）
 * 导出给测试/其它 verify 工具复用，不改变 §4.3 的 auditScene 签名。
 */
export function sceneAabbs(scene) {
  const warnings = [];
  const entries = new Map();
  const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];
  const byId = new Map();
  for (const node of nodes) {
    if (!isObject(node)) {
      warnings.push("scene.nodes 含非对象节点，已跳过");
      continue;
    }
    if (node.id === undefined || node.id === null) {
      warnings.push("scene.nodes 含 id 为空的节点，已跳过");
      continue;
    }
    if (byId.has(node.id)) warnings.push("scene.nodes 重复 id=" + node.id + "，仅保留首个");
    else byId.set(node.id, node);
  }
  for (const [id, node] of byId) {
    const matrix = canvasMatrixOf(byId, node);
    const size = sizeOf(node);
    if (!matrix || !size) {
      warnings.push("节点 " + id + " 缺少合法 matrix/sourceWidth/sourceHeight（或父链断裂），跳过几何审计");
      continue;
    }
    entries.set(id, { node, aabb: aabbFromMatrix(matrix, size.width, size.height) });
  }
  return { entries, warnings, byId, nodes };
}

/** 从根到该节点连乘矩阵；父链断/成环时返回 null。 */
function canvasMatrixOf(byId, node) {
  const chain = [];
  const seen = new Set();
  let current = node;
  while (current) {
    const id = current.id;
    if (seen.has(id)) return null;
    seen.add(id);
    const matrix = matrixOf(current);
    if (!matrix) return null;
    chain.push(matrix);
    if (current.parent === null || current.parent === undefined) break;
    current = byId.get(current.parent);
    if (!current) return null;
  }
  chain.reverse();
  return chain.reduce((acc, matrix) => multiplyMatrix(acc, matrix), identityMatrix());
}

/** 节点画布 AABB（父链断/缺 matrix 返回 null）。 */
export function nodeCanvasBounds(scene, nodeOrId) {
  const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];
  const byId = new Map();
  for (const node of nodes) {
    if (isObject(node) && node.id !== undefined && node.id !== null && !byId.has(node.id)) byId.set(node.id, node);
  }
  const node = typeof nodeOrId === "object" && nodeOrId ? nodeOrId : byId.get(nodeOrId);
  if (!isObject(node)) return null;
  const matrix = canvasMatrixOf(byId, node);
  const size = sizeOf(node);
  if (!matrix || !size) return null;
  return aabbFromMatrix(matrix, size.width, size.height);
}

function parseArgb(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const raw = value >>> 0;
    return { a: (raw >>> 24) & 0xff, r: (raw >>> 16) & 0xff, g: (raw >>> 8) & 0xff, b: raw & 0xff, raw };
  }
  if (typeof value === "string") {
    const text = value.trim();
    const match = /^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(text);
    if (!match) return null;
    const hex = match[1];
    if (hex.length === 6) {
      const raw = (0xff000000 | parseInt(hex, 16)) >>> 0;
      return { a: 255, r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16), raw };
    }
    const raw = parseInt(hex, 16) >>> 0;
    return { a: (raw >>> 24) & 0xff, r: (raw >>> 16) & 0xff, g: (raw >>> 8) & 0xff, b: raw & 0xff, raw };
  }
  return null;
}

function sameColor(a, b) {
  return Boolean(a && b && a.raw === b.raw);
}

function formatNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

function clipRange(start, end, limit) {
  const from = Math.max(0, Math.min(limit, start));
  const to = Math.max(0, Math.min(limit, end));
  return { from, to: Math.max(from, to) };
}

/** 区域 RGB 中位色（256 桶直方图，O(区域像素)，不排序、不建大数组）。 */
function medianColorOfRegion(data, width, x0, x1, y0, y1) {
  const histograms = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let count = 0;
  for (let row = y0; row < y1; row += 1) {
    for (let col = x0; col < x1; col += 1) {
      const offset = (row * width + col) * 4;
      histograms[0][data[offset]] += 1;
      histograms[1][data[offset + 1]] += 1;
      histograms[2][data[offset + 2]] += 1;
      count += 1;
    }
  }
  if (count === 0) return null;
  const target = count >> 1;
  const medianOf = (histogram) => {
    let acc = 0;
    for (let value = 0; value < 256; value += 1) {
      acc += histogram[value];
      if (acc > target) return value;
    }
    return 255;
  };
  return { count, r: medianOf(histograms[0]), g: medianOf(histograms[1]), b: medianOf(histograms[2]) };
}

function snapshotOfPng(png, canvasWidth, canvasHeight) {
  let decoded;
  try {
    decoded = decodePng(png);
  } catch (error) {
    return { ok: false, reason: "PNG 解码失败：" + (error && error.message ? error.message : String(error)) };
  }
  if (!decoded || !decoded.data) return { ok: false, reason: "PNG 解码结果缺少像素数据" };
  if (decoded.width !== canvasWidth || decoded.height !== canvasHeight) {
    return {
      ok: false,
      reason: "截图尺寸 " + decoded.width + "×" + decoded.height + " 与画布 " + canvasWidth + "×" + canvasHeight + " 不一致",
    };
  }
  return { ok: true, width: decoded.width, height: decoded.height, data: decoded.data };
}

/** 解析 auditScene 的 screenshot 入参：Buffer/Uint8Array 或 { png|data, width, height }。 */
function extractScreenshot(screenshot, canvasWidth, canvasHeight) {
  if (!screenshot) return { provided: false };
  let bytes = null;
  if (screenshot instanceof Uint8Array) bytes = screenshot;
  else if (screenshot instanceof ArrayBuffer) bytes = new Uint8Array(screenshot);
  else if (isObject(screenshot)) {
    if (screenshot.png instanceof Uint8Array) bytes = screenshot.png;
    else if (screenshot.png instanceof ArrayBuffer) bytes = new Uint8Array(screenshot.png);
    else if (screenshot.data instanceof Uint8Array) bytes = screenshot.data;
    else if (screenshot.data instanceof ArrayBuffer) bytes = new Uint8Array(screenshot.data);
  }
  if (!bytes) {
    return { provided: true, ok: false, reason: "screenshot 未携带 PNG bytes（需要 { png } 或 Buffer；纯路径由调用方读入）" };
  }
  if (bytes.length === 0) return { provided: true, ok: false, reason: "screenshot bytes 为 0 字节" };
  const decoded = snapshotOfPng(bytes, canvasWidth, canvasHeight);
  if (!decoded.ok) return { provided: true, ok: false, reason: decoded.reason };
  if (isObject(screenshot)) {
    const declaredWidth = finiteNumber(screenshot.width);
    const declaredHeight = finiteNumber(screenshot.height);
    if (declaredWidth !== null && declaredWidth !== decoded.width) {
      return {
        provided: true,
        ok: false,
        reason: "screenshot 声明 width=" + declaredWidth + " 与 PNG 实际 " + decoded.width + " 不一致",
      };
    }
    if (declaredHeight !== null && declaredHeight !== decoded.height) {
      return {
        provided: true,
        ok: false,
        reason: "screenshot 声明 height=" + declaredHeight + " 与 PNG 实际 " + decoded.height + " 不一致",
      };
    }
  }
  return { provided: true, ok: true, snapshot: decoded };
}

/** 取节点声明的文本数量：scene.textDeclared / declaredText / scene.tree（防御式）。 */
function declaredTextInfo(scene, options) {
  const declared = options.declaredText ?? options.textDeclared;
  if (typeof declared === "number" && Number.isFinite(declared) && declared > 0) return { declared: true, source: "options.declaredText", count: declared };
  if (declared === true) return { declared: true, source: "options.declaredText", count: null };
  if (isObject(scene)) {
    if (scene.textDeclared === true) return { declared: true, source: "scene.textDeclared", count: null };
    const count = finiteNumber(scene.declaredText ?? scene.textCount);
    if (count !== null && count > 0) return { declared: true, source: "scene.declaredText", count };
    const uiTexts = Array.isArray(scene.uiTexts) ? scene.uiTexts : null;
    if (uiTexts && uiTexts.length > 0) return { declared: true, source: "scene.uiTexts", count: uiTexts.length };
    const tree = Array.isArray(scene.tree) ? scene.tree : null;
    if (tree) {
      let textControls = 0;
      const walk = (node) => {
        if (!isObject(node)) return;
        if (isTextNode(node) && hasVisibleText(node)) textControls += 1;
        for (const child of Array.isArray(node.children) ? node.children : []) walk(child);
      };
      for (const node of tree) walk(node);
      if (textControls > 0) return { declared: true, source: "scene.tree", count: textControls };
    }
  }
  return { declared: false, source: null, count: null };
}

function classifyOpaqueCover(node) {
  if (!isObject(node)) return { opaque: false, unknown: false, reason: "节点非对象" };
  if (node.kind === "fullscreen") {
    // fullscreen 动效在场景快照里没有透明度字段（animationId 也不下发），无法证明不透明。
    return { opaque: false, unknown: true, reason: "fullscreen 动效透明度无法从快照判定" };
  }
  if (node.kind !== "image") return { opaque: false, unknown: false, reason: "kind=" + String(node.kind) };
  const color = parseArgb(node.imageColor);
  if (!color) return { opaque: false, unknown: true, reason: "imageColor 缺失/非法，无法判定不透明度" };
  if (color.a < 255) return { opaque: false, unknown: false, reason: "imageColor alpha=" + color.a };
  if (node.enableSoftEdge === true) return { opaque: false, unknown: true, reason: "enableSoftEdge 会让边缘半透明，无法证明整块不透明" };
  if (node.enableMask === true) return { opaque: false, unknown: true, reason: "enableMask 的遮罩形状无法从快照判定" };
  if (node.primitive !== "rect") {
    return { opaque: false, unknown: true, reason: "primitive=" + String(node.primitive) + " 不是实心矩形" };
  }
  const fillType = node.fillType;
  if (fillType && fillType !== "Unused") {
    const amount = finiteNumber(node.fillAmount);
    if (amount === null || amount < 0.999) {
      return { opaque: false, unknown: true, reason: "fillType=" + fillType + " fillAmount=" + formatNumber(amount) + " 不是满覆盖" };
    }
  }
  return { opaque: true, unknown: false, reason: "不透明 rect image" };
}

function childrenByParent(nodes) {
  const map = new Map();
  for (const node of nodes) {
    if (!isObject(node) || node.id === undefined || node.id === null) continue;
    const key = node.parent === undefined || node.parent === null ? null : String(node.parent);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(node);
  }
  return map;
}

function subtreeNodes(rootNode, children) {
  const out = [];
  const stack = [rootNode];
  const seen = new Set();
  while (stack.length > 0) {
    const node = stack.pop();
    if (!isObject(node) || node.id === undefined || node.id === null) continue;
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    out.push(node);
    const kids = children.get(String(node.id)) || [];
    for (let i = kids.length - 1; i >= 0; i -= 1) stack.push(kids[i]);
  }
  return out;
}

function checkDetailList(items, limit = 3) {
  const shown = items.slice(0, limit).join("; ");
  return items.length > limit ? shown + "; ...(+" + (items.length - limit) + ")" : shown;
}

/**
 * L0 scene 布局审计（契约 §4.3）。
 *
 * @param {object} [input]
 * @param {object} [input.scene] playGet() 快照里的 scene（snapshot.scene，tree-v1：{ format,count,nodes }）
 * @param {number} [input.canvasWidth]
 * @param {number} [input.canvasHeight]
 * @param {Buffer|Uint8Array|object} [input.screenshot] 可选：{ png:Buffer,width,height }（有才做 text.ink）
 * @param {boolean|number} [input.declaredText] 可选补充：UI 声明了文本（scene 里没有声明字段时由调用方传入）
 * @returns {{ok:boolean, checks:Array, counts:{pass:number,fail:number,warn:number}, warnings:string[]}}
 */
export function auditScene({ scene, canvasWidth, canvasHeight, screenshot, declaredText } = {}) {
  const warnings = [];
  const width = finiteNumber(canvasWidth);
  const height = finiteNumber(canvasHeight);

  // ── fail-closed 1：scene 结构 ────────────────────────────────────────────────
  if (!isObject(scene)) {
    const detail = "scene 缺失或不是对象：无法审计（fail-closed，不允许默认通过）";
    return {
      ok: false,
      checks: [{ id: "scene.nonempty", category: CHECK_CATEGORY["scene.nonempty"], status: "fail", detail }],
      counts: { pass: 0, fail: 1, warn: 0 },
      warnings: [detail],
    };
  }
  if (!Array.isArray(scene.nodes)) {
    const detail = "scene.nodes 不是数组（实际 " + typeof scene.nodes + "）：场景结构非法，fail-closed";
    return {
      ok: false,
      checks: [{ id: "scene.nonempty", category: CHECK_CATEGORY["scene.nonempty"], status: "fail", detail }],
      counts: { pass: 0, fail: 1, warn: 0 },
      warnings: [detail],
    };
  }
  // ── fail-closed 2：画布尺寸 ─────────────────────────────────────────────────
  if (width === null || height === null || width <= 0 || height <= 0) {
    const detail =
      "canvasWidth/canvasHeight 缺失或非法（" + String(canvasWidth) + "×" + String(canvasHeight) + "）：无法做 AABB 审计，fail-closed";
    return {
      ok: false,
      checks: [{ id: "layout.bounds", category: CHECK_CATEGORY["layout.bounds"], status: "fail", detail }],
      counts: { pass: 0, fail: 1, warn: 0 },
      warnings: [detail],
    };
  }

  const geometry = sceneAabbs(scene);
  warnings.push(...geometry.warnings);
  const { entries, byId, nodes } = geometry;
  const canvas = { left: 0, bottom: 0, right: width, top: height, width, height };

  const textNodes = [];
  for (const node of nodes) {
    if (!isObject(node) || !isTextNode(node)) continue;
    textNodes.push(node);
  }
  const visibleTextNodes = textNodes.filter((node) => hasVisibleText(node));

  const results = {
    "text.fits": null,
    "text.ink": null,
    "layout.bounds": null,
    "layout.occlusion": null,
    "scene.nonempty": null,
    "layout.overlap": null,
  };

  // ── scene.nonempty ─────────────────────────────────────────────────────────
  {
    if (nodes.length === 0) {
      results["scene.nonempty"] = { status: "fail", detail: "scene.nodes.length=0：空场景（FN-001 像素底座没有内容）" };
    } else if (entries.size === 0) {
      results["scene.nonempty"] = {
        status: "fail",
        detail: "scene.nodes=" + nodes.length + " 但没有一个节点具备合法 matrix/sourceWidth/sourceHeight：场景结构非法（fail-closed）",
      };
    } else {
      const declared = declaredTextInfo(scene, { declaredText });
      if (declared.declared && textNodes.length === 0) {
        results["scene.nonempty"] = {
          status: "fail",
          detail: "UI 声明了文本（" + declared.source + (declared.count ? " count=" + declared.count : "") + "）但场景里 0 个 textbox/textwindow：文本控件没有出现在渲染树里",
        };
      } else if (declared.declared && visibleTextNodes.length === 0) {
        results["scene.nonempty"] = {
          status: "fail",
          detail: "UI 声明了文本（" + declared.source + "）但场景里可见文本为 0（text 全为空）：文本没有进入可见渲染",
        };
      } else {
        results["scene.nonempty"] = {
          status: "pass",
          detail: "scene.nodes=" + nodes.length + "，textNodes=" + textNodes.length + "（可见文本 " + visibleTextNodes.length + "）",
        };
      }
    }
  }

  // ── text.fits（FN-001 机器判据；只用 textLayout，不重新排版） ────────────────
  {
    const failures = [];
    for (const node of visibleTextNodes) {
      const layout = node.textLayout;
      if (!isObject(layout)) {
        warnings.push("文本节点 " + node.id + " 缺少 textLayout，text.fits 无法判定（不猜）");
        continue;
      }
      if (typeof layout.fits !== "boolean") {
        warnings.push("文本节点 " + node.id + " 的 textLayout.fits 不是布尔值，text.fits 无法判定");
        continue;
      }
      if (layout.fits === false) {
        failures.push({
          nodeId: node.id,
          detail:
            "node " +
            node.id +
            (node.name ? "「" + node.name + "」" : "") +
            ": textLayout.fits=false requiredHeight=" +
            formatNumber(layout.requiredHeight) +
            " height=" +
            formatNumber(node.sourceHeight) +
            " fontSize=" +
            formatNumber(layout.fontSize) +
            " (FN-001 低框高/超宽)",
        });
      }
    }
    if (failures.length > 0) {
      results["text.fits"] = {
        status: "fail",
        nodeId: failures[0].nodeId,
        detail: checkDetailList(failures.map((failure) => failure.detail)),
        failures,
      };
    } else {
      results["text.fits"] = { status: "pass", detail: "可见文本节点 " + visibleTextNodes.length + " 个，textLayout.fits 均为 true" };
    }
  }

  // ── text.ink（像素级：文本 AABB 内缩 10% 取样，与其背景色几乎无差异 → fail） ──
  {
    const shot = extractScreenshot(screenshot, width, height);
    if (!shot.provided) {
      results["text.ink"] = { status: "pass", detail: "未提供 screenshot：text.ink 只做像素判定，按契约跳过" };
    } else if (!shot.ok) {
      warnings.push(shot.reason);
      results["text.ink"] = { status: "warn", detail: shot.reason };
    } else if (visibleTextNodes.length === 0) {
      results["text.ink"] = { status: "pass", detail: "没有可见文本节点，无需像素判定" };
    } else {
      const failures = [];
      let judged = 0;
      let skipped = 0;
      const judgedDetails = [];
      const snapshot = shot.snapshot;
      for (const node of visibleTextNodes) {
        const entry = entries.get(node.id);
        if (!entry) {
          skipped += 1;
          warnings.push("文本节点 " + node.id + " 缺少合法几何，text.ink 跳过");
          continue;
        }
        const aabb = entry.aabb;
        const fontColor = parseArgb(node.fontColor);
        const bgColor = parseArgb(node.bgColor);
        // 确定性不可见 1：fontColor 全透明 → 任何像素都不可能是文本色。
        if (fontColor && fontColor.a === 0) {
          failures.push({
            nodeId: node.id,
            detail: "node " + node.id + (node.name ? "「" + node.name + "」" : "") + ": text.ink 不可见 pixelCount=0（fontColor alpha=0，文本全透明）",
          });
          continue;
        }
        // 确定性不可见 2：fontColor == bgColor 且背景不透明 → 文本与自身背景同色。
        if (sameColor(fontColor, bgColor) && bgColor.a === 255) {
          failures.push({
            nodeId: node.id,
            detail:
              "node " + node.id + (node.name ? "「" + node.name + "」" : "") + ": text.ink 不可见 pixelCount=0（fontColor==bgColor=#" + bgColor.raw.toString(16).padStart(8, "0") + "）",
          });
          continue;
        }
        const xStart = Math.floor(aabb.left);
        const xEnd = Math.ceil(aabb.right);
        const rowStart = Math.floor(height - aabb.top);
        const rowEnd = Math.ceil(-aabb.bottom + height);
        const clipped = {
          x: clipRange(xStart, xEnd, snapshot.width),
          row: clipRange(rowStart, rowEnd, snapshot.height),
        };
        const boxWidth = clipped.x.to - clipped.x.from;
        const boxHeight = clipped.row.to - clipped.row.from;
        if (boxWidth <= 0 || boxHeight <= 0) {
          skipped += 1;
          warnings.push("文本节点 " + node.id + " 的 AABB 完全在画布外，text.ink 跳过（越界由 layout.bounds 判定）");
          continue;
        }
        // 取样区 = AABB∩画布，不做内缩：文本默认 Left/Top 对齐，10% 内缩会把
        // 「640 宽框里的小字」几乎全部切掉（2026-12-07 真实 base 误判根因）。
        let reference = null;
        if (bgColor && bgColor.a === 255) {
          reference = { r: bgColor.r, g: bgColor.g, b: bgColor.b, source: "bgColor" };
        } else {
          // 透明/半透明底色：背景色来自矩形内像素。中位色即背景主色（墨迹是少数像素）；
          // 若字形占多数，差异像素只会偏多 → 漏判方向，不会误判 base。
          const median = medianColorOfRegion(
            snapshot.data,
            snapshot.width,
            clipped.x.from,
            clipped.x.to,
            clipped.row.from,
            clipped.row.to
          );
          if (!median || median.count < 8) {
            skipped += 1;
            warnings.push("文本节点 " + node.id + " 的取样像素不足，text.ink 跳过");
            continue;
          }
          reference = { r: median.r, g: median.g, b: median.b, source: "interiorMedian" };
        }
        let different = 0;
        let sampled = 0;
        for (let row = clipped.row.from; row < clipped.row.to; row += 1) {
          for (let col = clipped.x.from; col < clipped.x.to; col += 1) {
            const offset = (row * snapshot.width + col) * 4;
            const diff = Math.max(
              Math.abs(snapshot.data[offset] - reference.r),
              Math.abs(snapshot.data[offset + 1] - reference.g),
              Math.abs(snapshot.data[offset + 2] - reference.b)
            );
            if (diff > AUDIT_CONSTANTS.INK_CHANNEL_TOLERANCE) different += 1;
            sampled += 1;
          }
        }
        const threshold = Math.max(AUDIT_CONSTANTS.INK_PIXEL_DIFF_MIN, Math.ceil(sampled * AUDIT_CONSTANTS.INK_AREA_RATIO));
        judged += 1;
        judgedDetails.push("node " + node.id + ": pixelCount=" + different + " / threshold=" + threshold + " / sampled=" + sampled + " / bg=" + reference.source);
        if (different < threshold) {
          failures.push({
            nodeId: node.id,
            detail:
              "node " +
              node.id +
              (node.name ? "「" + node.name + "」" : "") +
              ": text.ink 不可见 pixelCount=" +
              different +
              " < 阈值 " +
              threshold +
              "（取样 " +
              sampled +
              "px，背景 " +
              reference.source +
              "=rgb(" +
              reference.r +
              "," +
              reference.g +
              "," +
              reference.b +
              ")）",
          });
        }
      }
      if (failures.length > 0) {
        results["text.ink"] = {
          status: "fail",
          nodeId: failures[0].nodeId,
          detail: checkDetailList(failures.map((failure) => failure.detail)),
          failures,
        };
      } else if (judged === 0) {
        results["text.ink"] = { status: "warn", detail: "所有可见文本节点的背景都无法判定（跳过 " + skipped + " 个），text.ink 未形成判定" };
      } else {
        results["text.ink"] = {
          status: "pass",
          detail: "可见文本节点 " + judged + " 个有文本像素（跳过 " + skipped + " 个无法判定）：" + judgedDetails.join("；"),
        };
      }
    }
  }

  // ── layout.bounds（AABB∩画布面积=0 → fail；部分出界 → warn） ────────────────
  {
    const failures = [];
    const partials = [];
    for (const [id, entry] of entries) {
      const aabb = entry.aabb;
      const area = rectArea(aabb);
      if (area <= AUDIT_CONSTANTS.EPSILON) {
        warnings.push("节点 " + id + " 的 AABB 面积为 0（sourceWidth/Height 退化），layout.bounds 跳过");
        continue;
      }
      const intersection = rectIntersectionArea(aabb, canvas);
      if (intersection <= AUDIT_CONSTANTS.EPSILON) {
        failures.push({
          nodeId: id,
          detail:
            "node " +
            id +
            (entry.node.name ? "「" + entry.node.name + "」" : "") +
            ": AABB=[" +
            [aabb.left, aabb.bottom, aabb.right, aabb.top].map(formatNumber).join(",") +
            "] 与画布 0.." +
            width +
            "×0.." +
            height +
            " 相交面积为 0（完全在画布外）",
        });
      } else {
        const outside = area - intersection;
        if (outside > AUDIT_CONSTANTS.EPSILON) {
          partials.push({
            nodeId: id,
            detail:
              "node " +
              id +
              (entry.node.name ? "「" + entry.node.name + "」" : "") +
              ": 越界 Area=" +
              formatNumber(area) +
              "px² outOfBounds=" +
              Math.round(outside) +
              "px²",
            outside,
          });
        }
      }
    }
    if (failures.length > 0) {
      results["layout.bounds"] = {
        status: "fail",
        nodeId: failures[0].nodeId,
        detail: checkDetailList(failures.map((failure) => failure.detail)),
        failures,
      };
    } else if (partials.length > 0) {
      results["layout.bounds"] = {
        status: "warn",
        nodeId: partials[0].nodeId,
        detail: "部分出界节点 " + partials.length + " 个：" + checkDetailList(partials.map((partial) => partial.detail)),
        partials: partials.map((partial) => ({ nodeId: partial.nodeId, outOfBoundsPixels: Math.round(partial.outside) })),
      };
    } else {
      results["layout.bounds"] = { status: "pass", detail: "全部 " + entries.size + " 个可审计节点 AABB 与画布有交集且无越界" };
    }
  }

  // ── layout.occlusion（z 更小的兄弟/其子树用不透明 image/fullscreen ≥95% 覆盖） ──
  {
    const children = childrenByParent(nodes);
    const failures = [];
    const undecided = [];
    for (const node of visibleTextNodes) {
      const entry = entries.get(node.id);
      if (!entry) continue;
      const textArea = rectArea(entry.aabb);
      if (textArea <= AUDIT_CONSTANTS.EPSILON) continue;
      let current = node;
      const visited = new Set();
      while (current && !visited.has(current.id)) {
        visited.add(current.id);
        const parentId = current.parent;
        if (parentId === null || parentId === undefined) break;
        const siblings = children.get(String(parentId));
        if (!Array.isArray(siblings)) break;
        const currentZ = finiteNumber(current.z);
        if (currentZ === null) {
          warnings.push("节点 " + current.id + " 的 z 非数值，layout.occlusion 无法判定同级前后");
          break;
        }
        for (const sibling of siblings) {
          if (!isObject(sibling) || sibling.id === current.id) continue;
          const siblingZ = finiteNumber(sibling.z);
          if (siblingZ === null) {
            warnings.push("兄弟节点 " + sibling.id + " 的 z 非数值，layout.occlusion 跳过该兄弟");
            continue;
          }
          if (siblingZ >= currentZ) continue; // z 更大 = 更早绘制 = 在下层
          for (const painter of subtreeNodes(sibling, children)) {
            if (!isObject(painter) || (painter.kind !== "image" && painter.kind !== "fullscreen")) continue;
            const painterEntry = entries.get(painter.id);
            if (!painterEntry) continue;
            const coverage = rectIntersectionArea(entry.aabb, painterEntry.aabb) / textArea;
            if (coverage < AUDIT_CONSTANTS.OCCLUSION_COVERAGE) continue;
            const verdict = classifyOpaqueCover(painter);
            if (verdict.opaque) {
              failures.push({
                nodeId: node.id,
                painterId: painter.id,
                detail:
                  "node " +
                  node.id +
                  (node.name ? "「" + node.name + "」" : "") +
                  " 被 z 更小的兄弟（或其子树）node " +
                  painter.id +
                  (painter.name ? "「" + painter.name + "」" : "") +
                  "（" +
                  String(painter.kind) +
                  "/" +
                  verdict.reason +
                  "）覆盖 coverage=" +
                  Math.round(coverage * 1000) / 10 +
                  "% ≥ " +
                  AUDIT_CONSTANTS.OCCLUSION_COVERAGE * 100 +
                  "%",
              });
              break;
            }
            if (verdict.unknown) {
              undecided.push(
                "node " +
                  node.id +
                  " 可能被 node " +
                  painter.id +
                  "（" +
                  String(painter.kind) +
                  "）覆盖 " +
                  Math.round(coverage * 1000) / 10 +
                  "%，但" +
                  verdict.reason +
                  "：跳过"
              );
            }
          }
        }
        current = byId.get(parentId);
      }
    }
    if (failures.length > 0) {
      results["layout.occlusion"] = {
        status: "fail",
        nodeId: failures[0].nodeId,
        detail: checkDetailList(failures.map((failure) => failure.detail)),
        failures,
      };
    } else if (undecided.length > 0) {
      results["layout.occlusion"] = { status: "warn", detail: checkDetailList(undecided) };
      warnings.push(...undecided);
    } else {
      results["layout.occlusion"] = { status: "pass", detail: "无文本节点被不透明兄弟覆盖 ≥" + AUDIT_CONSTANTS.OCCLUSION_COVERAGE * 100 + "%" };
    }
  }

  // ── layout.overlap（两个可见文本节点互相重叠 → warn，不影响 ok） ─────────────
  {
    const pairs = [];
    for (let i = 0; i < visibleTextNodes.length; i += 1) {
      for (let j = i + 1; j < visibleTextNodes.length; j += 1) {
        const a = entries.get(visibleTextNodes[i].id);
        const b = entries.get(visibleTextNodes[j].id);
        if (!a || !b) continue;
        const overlap = rectIntersectionArea(a.aabb, b.aabb);
        if (overlap <= AUDIT_CONSTANTS.EPSILON) continue;
        pairs.push({
          a: visibleTextNodes[i].id,
          b: visibleTextNodes[j].id,
          detail:
            "node " +
            visibleTextNodes[i].id +
            " 与 node " +
            visibleTextNodes[j].id +
            " 文本 AABB 重叠 " +
            Math.round(overlap) +
            "px²",
        });
      }
    }
    if (pairs.length > 0) {
      results["layout.overlap"] = { status: "warn", nodeId: pairs[0].a, detail: checkDetailList(pairs.map((pair) => pair.detail)), pairs };
    } else {
      results["layout.overlap"] = { status: "pass", detail: "可见文本节点 " + visibleTextNodes.length + " 个，无互相重叠" };
    }
  }

  const checks = L0_AUDIT_KINDS.map((id) => {
    const result = results[id];
    return {
      id,
      category: CHECK_CATEGORY[id],
      status: result.status,
      ...(result.nodeId === undefined ? {} : { nodeId: result.nodeId }),
      detail: result.detail,
      ...(result.failures ? { failures: result.failures } : {}),
      ...(result.partials ? { partials: result.partials } : {}),
      ...(result.pairs ? { pairs: result.pairs } : {}),
    };
  });
  const counts = { pass: 0, fail: 0, warn: 0 };
  for (const check of checks) counts[check.status] += 1;
  return { ok: counts.fail === 0, checks, counts, warnings };
}

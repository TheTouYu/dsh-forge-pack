// qianxing/sim/save.mjs — L0 模拟器适配器 · 存档构造层（契约 docs/foundation/L0-CONTRACT.md §4.2 / §1.2）
//
// 目标：把 forge qianxing build 产物（client-ui/controls.json + lua/*.lua，可选 blueprint props）
// 变成模拟器能重开的 qxqy-simulator-save v4。
//
// 两条输入路线（同一个 buildSimulatorSave 内核）：
//   1) 只给 buildDir：结构来自 client-ui/controls.json（11 类控件 kind），Lua 来自 buildDir/lua/*.lua。
//   2) 给 blueprint（对象或路径）：blueprint 是 props/几何唯一真源（负例夹具只改 blueprint props，
//      必须生效）；buildDir 仍提供 lua 源；controls.json 只补齐 panel luaPath/template 等元数据。
//
// 契约 §1.2 映射（实现口径，勿静默扩大）：
//   - kind：client-*（controls.json）或 ClientUI*Control（blueprint）→ 模拟器 11 类 node kind；
//     其它一切进 unsupported[] + warning。
//   - props 白名单 → createNode extras（不做类型猜测，非法值警告后忽略；表外 props 汇总进 warnings）。
//   - 几何：placement.position/size 是 1280×720 布局基准画布中心系偏移；offset=position、size=size
//     （null → 该 kind engine 默认尺寸）、anchorMin=anchorMax=pivot=(0.5,0.5)，四平台槽写同一套值。
//     L0 不做真机等比缩放，warnings 固定记 "layout-scale-not-implemented（L2 补）"。
//   - children 顺序 = 原 sibling 顺序（遮挡判据：同级先出现的兄弟盖住后面的兄弟），禁止重排。
//   - 文本保留原值，空文本不伪造（E2E 的 text 来自 blueprint props.text）。
//   - 面板 surface：缺省/'layout' 首帧可见；其它（如 floating-page）节点树照建、脚本照挂，
//     但面板根节点 active=false（首帧隐藏），warnings 记 "panel <id> surface=<x> 首帧隐藏
//     （L0 不模拟浮层实例化，L2 补）"。真机浮动页靠 Lua 实例化/切换，不是首帧布局。
//
// 布局根：模拟器 playStart 只编译 server-container 的第一个 container 子节点
// （studio/index.js playStart → play/session.js startPlay → play/compile.js compileProject →
//  ui/authoring.js selectedTemplateRoot → clientRoot()）。多面板必须合成一个布局根容器
//  （id=L0_LAYOUT_ROOT_ID，stretch），面板 root 挂其下；脚本按面板挂到面板 root 容器
//  （controlId=原 controls.json 控件 id，controlAsset='server-control-template'）。
// 多面板时 warnings 记 "layout-root-synthesized（多面板合成单布局根）"。
//
// 确定性：固定 id（不使用随机/时间戳/绝对路径）；createNode 的 nextId 序列在每次构建开头 reset；
// Lua 源码内联进 save，因此 save 不含 lua 源文件路径。同一输入两次构建 byte-identical。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveSimulator } from "./session.mjs";

export const SIM_SAVE_FORMAT = "qxqy-simulator-save";
export const SIM_SAVE_VERSION = 4;
export const DESIGN_CANVAS = Object.freeze({ width: 1280, height: 720 });
export const LAYOUT_SCALE_WARNING = "layout-scale-not-implemented（L2 补）";
export const L0_LAYOUT_ROOT_ID = "l0-layout-root";
export const L0_LAYOUT_ROOT_NAME = "模拟器布局根（L0 适配器）";

/** controls.json kind 或 blueprint type → 模拟器 node kind（契约 §1.2 11 类，双向都收）。 */
export const KIND_BY_CONTROL = Object.freeze({
  "client-container-node": "container",
  "ClientUIContainerControl": "container",
  "client-textbox": "textbox",
  "ClientUITextBoxControl": "textbox",
  "client-textwindow": "textwindow",
  "ClientUITextWindowControl": "textwindow",
  "client-image": "image",
  "ClientUIImageControl": "image",
  "client-animation": "animation",
  "ClientUIAnimationControl": "animation",
  "client-fullscreen-animation": "fullscreen",
  "ClientUIFullscreenAnimationControl": "fullscreen",
  "client-button": "button",
  "ClientUIPresetButtonControl": "button",
  "client-keyhint": "keyhint",
  "ClientUIKeyHintControl": "keyhint",
  "client-cursor-area": "cursor",
  "ClientUICursorEventAreaControl": "cursor",
  "client-grid": "grid",
  "ClientUIGridScrollerControl": "grid",
  "client-reference": "reference",
  "ClientUIReferenceControl": "reference",
});

/** 契约 §1.2 白名单：只映射这些 props；其余一律汇总进 warnings。 */
export const PROPS_BY_KIND = Object.freeze({
  container: ["showCursor", "isolateNavigation", "disableKeyEventPassthrough", "disableCursorEventPassthrough"],
  textbox: ["text", "fontSize", "adaptiveFontSize", "minimumFontSize", "fontColor", "bgColor", "enableOutline", "outlineColor", "horizontalAlignment", "verticalAlignment"],
  textwindow: ["text", "fontSize", "adaptiveFontSize", "minimumFontSize", "fontColor", "bgColor", "enableOutline", "outlineColor", "horizontalAlignment", "verticalAlignment", "showScrollBar", "interactable"],
  image: ["imageId", "imageColor", "imageType", "fillType", "fillAmount", "fillHorizontalType", "fillVerticalType", "fillRadial90Type", "fillRadialType", "enableMask", "enableSoftEdge", "softEdgeMode", "softEdgeWidthX", "softEdgeWidthY", "horizontalSoftRange", "verticalSoftRange", "reverseMaskArea"],
  animation: ["animationId"],
  fullscreen: ["animationId", "layer"],
  button: [],
  keyhint: ["keyboardKeyCode", "controllerKeyCode"],
  cursor: ["raycastTarget"],
  grid: ["scrollDirection", "layoutConstraint", "itemPrefabId", "previewCount"],
  reference: ["referencedPrefabId"],
});

const COLOR_PROP_KEYS = new Set(["fontColor", "bgColor", "outlineColor", "imageColor"]);
const BOOLEAN_PROP_KEYS = new Set([
  "adaptiveFontSize", "enableOutline", "enableMask", "enableSoftEdge", "reverseMaskArea",
  "interactable", "showScrollBar", "raycastTarget", "showCursor", "isolateNavigation",
  "disableKeyEventPassthrough", "disableCursorEventPassthrough",
]);
const NUMBER_PROP_KEYS = new Set([
  "fontSize", "minimumFontSize", "fillAmount", "softEdgeWidthX", "softEdgeWidthY",
  "horizontalSoftRange", "verticalSoftRange", "previewCount",
]);
const INTEGER_PROP_KEYS = new Set(["imageId", "itemPrefabId", "referencedPrefabId"]);
const GEOMETRY_PROP_KEYS = new Set(["position", "size", "anchor", "pivot", "anchoredPosition", "sizeDelta"]);

// ---------------------------------------------------------------------------
// 模拟器 studio 模块预载（动态 import 必须等；顶层 await 让 buildSimulatorSave 保持同步签名）
// ---------------------------------------------------------------------------
let studioApi = null;
let studioApiError = null;
let preloadedSim = resolveSimulator();

async function importStudioModules(sim) {
  const controllerDir = join(sim.root, "studio");
  const [studioModule, authoringModule, constantsModule] = await Promise.all([
    import(pathToFileURL(sim.studioPath).href),
    import(pathToFileURL(join(controllerDir, "ui", "authoring.js")).href),
    import(pathToFileURL(join(controllerDir, "constants.js")).href),
  ]);
  if (typeof studioModule.createStudio !== "function") throw new Error("studio/index.js 缺少 createStudio");
  if (typeof authoringModule.createNode !== "function") throw new Error("studio/ui/authoring.js 缺少 createNode");
  const platforms = Array.isArray(constantsModule.PLATFORMS) && constantsModule.PLATFORMS.length
    ? [...constantsModule.PLATFORMS]
    : ["KEYBOARD", "TOUCHSCREEN", "CONTROLLER_CONSOLE", "CONTROLLER_MOBILE"];
  return {
    root: sim.root,
    createStudio: studioModule.createStudio,
    createNode: authoringModule.createNode,
    resetIdSeq: typeof authoringModule.resetIdSeq === "function" ? authoringModule.resetIdSeq : () => {},
    PLATFORMS: platforms,
    DEFAULT_SIZE: constantsModule.DEFAULT_SIZE || {},
    LAYOUT_SCHEMA_VERSION: constantsModule.LAYOUT_SCHEMA_VERSION ?? 2,
  };
}

if (preloadedSim.found) {
  try {
    studioApi = await importStudioModules(preloadedSim);
  } catch (error) {
    studioApiError = error;
  }
}

/** 在 env/root 变更后显式预载 studio 模块（buildSimulatorSave 是同步函数，需要提前 await 这一步）。 */
export async function preloadSimulatorStudio({ root } = {}) {
  const sim = resolveSimulator({ root });
  if (!sim.found) {
    return { ok: false, reason: "未找到模拟器", root: "", warnings: sim.warnings };
  }
  try {
    studioApi = await importStudioModules(sim);
    preloadedSim = sim;
    studioApiError = null;
    return { ok: true, root: sim.root, warnings: sim.warnings };
  } catch (error) {
    studioApiError = error;
    return { ok: false, reason: "预载 studio 模块失败：" + (error?.message || error), root: sim.root, warnings: sim.warnings };
  }
}

// ---------------------------------------------------------------------------
// 纯工具（可单测，不依赖模拟器）
// ---------------------------------------------------------------------------
function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function toPosix(value) {
  return String(value).replaceAll("\\", "/");
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function readVector(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const x = Number(value.x);
  const y = Number(value.y);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** 颜色：'#RRGGBB'→0xFFRRGGBB、'#AARRGGBB'→uint32、整数>>>0（契约 §1.2，与 studio parseColor 同规则）。 */
export function parseSimulatorColor(value, warnings = []) {
  if (value == null) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      warnings.push("颜色数值非法：" + String(value));
      return null;
    }
    return value >>> 0;
  }
  if (typeof value !== "string") {
    warnings.push("颜色类型非法：" + typeof value);
    return null;
  }
  const text = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(text)) return (0xff000000 | Number.parseInt(text.slice(1), 16)) >>> 0;
  if (/^#[0-9a-fA-F]{8}$/.test(text)) return Number.parseInt(text.slice(1), 16) >>> 0;
  if (/^0x[0-9a-fA-F]{1,8}$/.test(text)) return Number.parseInt(text.slice(2), 16) >>> 0;
  if (/^\d+$/.test(text)) return Number(text) >>> 0;
  warnings.push("颜色字符串无法解析：" + JSON.stringify(value));
  return null;
}

// ---------------------------------------------------------------------------
// 输入模型：controls.json / blueprint → { panels:[{id,name,luaPath,controls:[...]}], counts }
// ---------------------------------------------------------------------------
function countControlNodes(controls) {
  let total = 0;
  const walk = (list) => {
    for (const control of list) {
      if (!control || typeof control !== "object") continue;
      total += 1;
      walk(asArray(control.children));
    }
  };
  walk(controls);
  return total;
}

function isContainerControl(control) {
  const rawType = String(asObject(control).kind || asObject(control).type || "");
  return KIND_BY_CONTROL[rawType] === "container";
}

function normalizePanelRoots(rawPanel, matchedPanel, warnings) {
  const panelId = String(rawPanel.id ?? matchedPanel?.id ?? "panel");
  const rawControls = asArray(rawPanel.controls);
  if (rawControls.length && isContainerControl(rawControls[0])) return rawControls;
  const rootId = String(rawPanel.containerId ?? matchedPanel?.containerId ?? panelId + "-container");
  const rootName = String(rawPanel.containerName ?? matchedPanel?.containerName ?? String(rawPanel.name ?? panelId) + "容器");
  warnings.push("面板 " + panelId + " 未显式声明容器节点控件，已生成隐式根容器 " + rootId + "（对齐 clientui 生成器）");
  return [{
    id: rootId,
    name: rootName,
    kind: "client-container-node",
    type: "ClientUIContainerControl",
    props: asObject(rawPanel.containerProps),
    children: rawControls,
  }];
}

function modelFromControlsJson(controlsJson, warnings) {
  const panels = asArray(controlsJson.panels).map((panel, index) => {
    const id = String(panel.id ?? "panel-" + (index + 1));
    return {
      id,
      name: String(panel.name ?? id),
      surface: typeof panel.surface === "string" && panel.surface ? panel.surface : "",
      luaPath: typeof panel.luaPath === "string" ? panel.luaPath : "",
      luaModule: String(panel.luaModule ?? ""),
      controls: normalizePanelRoots(panel, null, warnings),
      source: "controls.json",
    };
  });
  const declared = Number(controlsJson.counts?.controls);
  return {
    panels,
    controlsCount: Number.isFinite(declared) ? declared : countControlNodes(panels.flatMap((panel) => panel.controls)),
    panelsCount: Number(controlsJson.counts?.panels ?? panels.length),
    declaredControls: Number.isFinite(declared) ? declared : null,
  };
}

function modelFromBlueprint(blueprint, controlsJson, warnings) {
  const bluePanels = asArray(blueprint.ui);
  const buildPanels = asArray(controlsJson?.panels);
  const byId = new Map(buildPanels.map((panel) => [String(panel.id), panel]));
  const panels = bluePanels.map((rawPanel, index) => {
    const panel = asObject(rawPanel);
    const id = String(panel.id ?? "panel-" + (index + 1));
    const matched = byId.get(id) || buildPanels[index] || null;
    const clientScript = asObject(panel.clientScript);
    const luaPath = typeof clientScript.path === "string" && clientScript.path
      ? clientScript.path
      : typeof panel.luaPath === "string" && panel.luaPath
        ? panel.luaPath
        : typeof matched?.luaPath === "string" ? matched.luaPath : "";
    return {
      id,
      name: String(panel.name ?? matched?.name ?? id),
      surface: typeof panel.surface === "string" && panel.surface
        ? panel.surface
        : typeof matched?.surface === "string" ? matched.surface : "",
      luaPath,
      luaModule: String(panel.luaModule ?? matched?.luaModule ?? ""),
      controls: normalizePanelRoots(panel, matched, warnings),
      source: buildPanels.length ? "blueprint+controls.json" : "blueprint",
    };
  });
  return {
    panels,
    controlsCount: countControlNodes(panels.flatMap((panel) => panel.controls)),
    panelsCount: panels.length,
    declaredControls: Number.isFinite(Number(controlsJson?.counts?.controls)) ? Number(controlsJson.counts.controls) : null,
  };
}

function loadBuildModel({ buildDir, blueprint }, warnings) {
  let controlsJson = null;
  if (buildDir) {
    const controlsPath = join(resolve(buildDir), "client-ui", "controls.json");
    if (existsSync(controlsPath)) {
      try {
        controlsJson = JSON.parse(readFileSync(controlsPath, "utf8"));
      } catch (error) {
        throw new Error("controls.json 解析失败：" + controlsPath + "：" + (error?.message || error));
      }
    } else {
      warnings.push("controls.json 不存在：" + toPosix(controlsPath));
    }
  }
  if (blueprint && asArray(blueprint.ui).length) {
    return modelFromBlueprint(blueprint, controlsJson, warnings);
  }
  if (controlsJson) return modelFromControlsJson(controlsJson, warnings);
  return null;
}

// ---------------------------------------------------------------------------
// 几何 → transformByPlatform（契约 §1.2：1280×720 中心系，四平台同值，L0 不缩放）
// ---------------------------------------------------------------------------
function readAnchor(value) {
  if (value == null) return { ok: true, value: null };
  if (typeof value !== "object" || Array.isArray(value)) return { ok: false, value: null };
  const min = readVector(value.min);
  const max = readVector(value.max);
  if (min && max) return { ok: true, value: { min, max } };
  const pair = (a, b) => (Number.isFinite(Number(a)) && Number.isFinite(Number(b)) ? { x: Number(a), y: Number(b) } : null);
  const flatMin = pair(value.minX, value.minY);
  const flatMax = pair(value.maxX, value.maxY);
  if (flatMin && flatMax) return { ok: true, value: { min: flatMin, max: flatMax } };
  const point = readVector(value);
  if (point) return { ok: true, value: { min: point, max: point } };
  return { ok: false, value: null };
}

function readGeometry(props, placement, ctx, controlId) {
  const pick = (placementValue, propsValue, altValue, label) => {
    if (placementValue != null) {
      const vector = readVector(placementValue);
      if (vector) return vector;
      ctx.warnings.push("控件 " + controlId + " 的 placement." + label + " 非法（已忽略）");
    }
    if (propsValue != null) {
      const vector = readVector(propsValue);
      if (vector) return vector;
      ctx.warnings.push("控件 " + controlId + " 的 props." + label + " 非法（已忽略）");
    }
    if (altValue != null) {
      const vector = readVector(altValue);
      if (vector) return vector;
      ctx.warnings.push("控件 " + controlId + " 的 props 几何别名非法（已忽略）");
    }
    return null;
  };
  const position = pick(placement.position, props.position, props.anchoredPosition, "position");
  const size = pick(placement.size, props.size, props.sizeDelta, "size");
  const anchorRaw = placement.anchor ?? props.anchor ?? null;
  const pivotRaw = placement.pivot ?? props.pivot ?? null;
  const anchorRead = readAnchor(anchorRaw);
  if (!anchorRead.ok) ctx.warnings.push("控件 " + controlId + " 的 anchor 非法（按 0.5 处理）");
  let pivot = readVector(pivotRaw);
  if (pivotRaw != null && !pivot) ctx.warnings.push("控件 " + controlId + " 的 pivot 非法（按 0.5 处理）");
  const hasPlacement = Boolean(position || size || anchorRead.value || pivot || placement.explicit);
  if (!hasPlacement) ctx.defaultedLayout += 1;
  return { position, size, anchor: anchorRead.value, pivot, hasPlacement };
}

function stretchSlots(api) {
  const map = {};
  for (const platform of api.PLATFORMS) {
    map[platform] = {
      scale: { x: 1, y: 1, z: 1 },
      rotation: { x: 0, y: 0, z: 0 },
      anchorMin: { x: 0, y: 0 },
      anchorMax: { x: 1, y: 1 },
      offset: { x: 0, y: 0 },
      size: { x: 0, y: 0 },
      pivot: { x: 0.5, y: 0.5 },
    };
  }
  return map;
}

function buildTransforms(api, kind, geometry, ctx, controlId) {
  const defaultSize = api.DEFAULT_SIZE[kind];
  const finalSize = geometry.size ?? (Array.isArray(defaultSize) ? { x: defaultSize[0], y: defaultSize[1] } : null);
  if (!finalSize) {
    // fullscreen 的 engine 默认是 stretch（layout.js#defaultLayoutForKind）；四平台同值。
    return stretchSlots(api);
  }
  const offset = geometry.position ?? { x: 0, y: 0 };
  const anchor = geometry.anchor ?? { min: { x: 0.5, y: 0.5 }, max: { x: 0.5, y: 0.5 } };
  const pivot = geometry.pivot ?? { x: 0.5, y: 0.5 };
  const map = {};
  for (const platform of api.PLATFORMS) {
    map[platform] = {
      scale: { x: 1, y: 1, z: 1 },
      rotation: { x: 0, y: 0, z: 0 },
      anchorMin: { x: anchor.min.x, y: anchor.min.y },
      anchorMax: { x: anchor.max.x, y: anchor.max.y },
      offset: { x: offset.x, y: offset.y },
      size: { x: finalSize.x, y: finalSize.y },
      pivot: { x: pivot.x, y: pivot.y },
    };
  }
  return map;
}

// ---------------------------------------------------------------------------
// props 白名单 → createNode extras（非法值警告后忽略，不做类型猜测）
// ---------------------------------------------------------------------------
function coerceProp(kind, key, value, ctx, controlId) {
  if (value === undefined || value === null) return undefined;
  if (COLOR_PROP_KEYS.has(key)) {
    const colorWarnings = [];
    const color = parseSimulatorColor(value, colorWarnings);
    for (const warning of colorWarnings) ctx.warnings.push("控件 " + controlId + "：" + warning);
    return color === null ? undefined : color;
  }
  if (BOOLEAN_PROP_KEYS.has(key)) {
    if (typeof value === "boolean") return value;
    ctx.warnings.push("控件 " + controlId + " 的 props." + key + " 不是布尔值（已忽略）");
    return undefined;
  }
  if (NUMBER_PROP_KEYS.has(key)) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
    ctx.warnings.push("控件 " + controlId + " 的 props." + key + " 不是有限数字（已忽略）");
    return undefined;
  }
  if (INTEGER_PROP_KEYS.has(key)) {
    if (value === null) return null;
    const number = Number(value);
    if (Number.isInteger(number)) return number;
    ctx.warnings.push("控件 " + controlId + " 的 props." + key + " 不是整数（已忽略）");
    return undefined;
  }
  if (key === "text") {
    if (typeof value === "string") return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    ctx.warnings.push("控件 " + controlId + " 的 props.text 不是字符串（已忽略）");
    return undefined;
  }
  if (key === "animationId") {
    if (value === "" || value === null) return null;
    const number = Number(value);
    if (Number.isInteger(number)) return number;
    if (typeof value === "string") return value;
    ctx.warnings.push("控件 " + controlId + " 的 props.animationId 非法（已忽略）");
    return undefined;
  }
  if (key === "keyboardKeyCode" || key === "controllerKeyCode") {
    if (typeof value === "number" && Number.isInteger(value)) return value;
    if (typeof value === "string" && (value === "" || /^-?\d+$/.test(value))) return value === "" ? null : Number(value);
    if (typeof value === "string") return value; // 键名（如 InteractKey）交给 createNode 的 normalizeKeyHintCode 校验
    ctx.warnings.push("控件 " + controlId + " 的 props." + key + " 非法（已忽略）");
    return undefined;
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  ctx.warnings.push("控件 " + controlId + " 的 props." + key + " 类型不受支持（已忽略）");
  return undefined;
}

function buildControlNode(rawControl, ctx) {
  const control = asObject(rawControl);
  const rawType = String(control.kind || control.type || control.className || "");
  const kind = KIND_BY_CONTROL[rawType];
  const requestedId = String(control.id ?? control.controlId ?? "").trim();
  if (!kind) {
    const label = requestedId || "(无 id)";
    ctx.unsupported.push({ kind: rawType || "(空)", id: label, reason: "未知客户端控件类型，未映射到模拟器节点（子树已跳过）" });
    ctx.warnings.push("控件 " + label + " 类型 " + (rawType || "(空)") + " 不在 11 类客户端控件内，已跳过（子树丢弃）");
    return null;
  }
  if (!requestedId) {
    ctx.unsupported.push({ kind: rawType, id: "(无 id)", reason: "控件缺少 id，无法在存档中稳定引用" });
    ctx.warnings.push("控件类型 " + rawType + " 缺少 id，已跳过");
    return null;
  }
  let controlId = requestedId;
  if (ctx.usedIds.has(controlId)) {
    let suffix = 2;
    while (ctx.usedIds.has(controlId + "-" + suffix)) suffix += 1;
    ctx.warnings.push("控件 id 重复：" + controlId + "（已重命名为 " + controlId + "-" + suffix + "）");
    controlId = controlId + "-" + suffix;
  }
  ctx.usedIds.add(controlId);
  const props = asObject(control.props);
  const placement = asObject(control.placement);
  const geometry = readGeometry(props, placement, ctx, controlId);
  const extras = { id: controlId, name: String(control.name || controlId) };
  extras.transformByPlatform = buildTransforms(ctx.api, kind, geometry, ctx, controlId);
  const whitelist = PROPS_BY_KIND[kind] || [];
  for (const key of whitelist) {
    if (props[key] === undefined) continue;
    const value = coerceProp(kind, key, props[key], ctx, controlId);
    if (value !== undefined) extras[key] = value;
  }
  const known = new Set([...whitelist, ...GEOMETRY_PROP_KEYS]);
  for (const key of Object.keys(props)) {
    if (known.has(key)) continue;
    ctx.unknownProps.set(key, (ctx.unknownProps.get(key) || 0) + 1);
  }
  let node = null;
  try {
    node = ctx.api.createNode(kind, extras);
  } catch (error) {
    const firstError = String(error?.message || error);
    ctx.warnings.push("控件 " + controlId + " 属性非法（" + firstError + "），已回退 engine 默认值");
    try {
      node = ctx.api.createNode(kind, { id: controlId, name: extras.name, transformByPlatform: extras.transformByPlatform });
    } catch (fallbackError) {
      ctx.unsupported.push({ kind: kind, id: controlId, reason: "createNode 失败：" + String(fallbackError?.message || fallbackError) });
      ctx.warnings.push("控件 " + controlId + " 无法创建（" + String(fallbackError?.message || fallbackError) + "），已跳过");
      return null;
    }
  }
  for (const child of asArray(control.children)) {
    const childNode = buildControlNode(child, ctx);
    if (childNode) node.children.push(childNode);
  }
  return node;
}

function buildPanel(panel, ctx) {
  const controls = asArray(panel.controls);
  if (!controls.length) {
    ctx.warnings.push("面板 " + panel.id + " 没有控件，已跳过");
    return null;
  }
  let rootNode = null;
  if (controls.length === 1 && isContainerControl(controls[0])) {
    rootNode = buildControlNode(controls[0], ctx);
  } else {
    // 防御：面板有多个顶层控件或首控件不是容器 → 合成面板容器根（stretch），保留原 sibling 顺序。
    ctx.warnings.push("面板 " + panel.id + " 的顶层控件不是单一容器，已合成面板根容器（stretch）包裹");
    const transforms = stretchSlots(ctx.api);
    const rootId = "l0-panel-" + panel.id;
    rootNode = ctx.api.createNode("container", { id: rootId, name: panel.name, transformByPlatform: transforms });
    ctx.usedIds.add(rootId);
    for (const control of controls) {
      const child = buildControlNode(control, ctx);
      if (child) rootNode.children.push(child);
    }
  }
  return rootNode;
}

// ---------------------------------------------------------------------------
// 主构建
// ---------------------------------------------------------------------------
function dedupeMessages(list) {
  const seen = new Set();
  const out = [];
  for (const message of list) {
    if (!message || seen.has(message)) continue;
    seen.add(message);
    out.push(message);
  }
  return out;
}

/**
 * 构造 qxqy-simulator-save v4 并落盘（同步；模拟器 studio 模块在模块加载时预载）。
 * @param {{buildDir?:string, blueprint?:object|string, outPath:string, canvasId?:string, name?:string, root?:string}} options
 * @returns {{ok:boolean, path?:string, resolvedPath?:string, bytes?:number, sha256?:string, format?:string, version?:number, panels?:number, controls?:number, scripts?:number, warnings:string[], unsupported:Array, reason?:string}}
 */
export function buildSimulatorSave({ buildDir, blueprint, outPath, canvasId = "pc-16-9", name, root } = {}) {
  const warnings = [];
  const unsupported = [];
  if (!outPath) return { ok: false, reason: "outPath 缺失", warnings, unsupported };
  if (root && preloadedSim.root && resolve(root) !== resolve(preloadedSim.root)) {
    return {
      ok: false,
      reason: "studio 模块只为 " + preloadedSim.root + " 预载；root=" + root + " 需先 await preloadSimulatorStudio({root})",
      warnings,
      unsupported,
    };
  }
  if (!studioApi) {
    return {
      ok: false,
      reason: studioApiError
        ? "模拟器 studio 模块加载失败：" + (studioApiError?.message || studioApiError)
        : "未找到模拟器（顺序：参数 root → QXQY_SIM_ROOT → " + preloadedSim.root + "）；无法构造 save",
      warnings,
      unsupported,
    };
  }
  const api = studioApi;
  const ctx = {
    api,
    warnings,
    unsupported,
    usedIds: new Set(),
    unknownProps: new Map(),
    defaultedLayout: 0,
  };
  try {
    let blueprintObject = null;
    if (typeof blueprint === "string") {
      if (!existsSync(blueprint)) return { ok: false, reason: "blueprint 不存在：" + blueprint, warnings, unsupported };
      blueprintObject = JSON.parse(readFileSync(blueprint, "utf8"));
    } else if (blueprint && typeof blueprint === "object") {
      blueprintObject = blueprint;
    }
    const model = loadBuildModel({ buildDir: buildDir ? resolve(buildDir) : null, blueprint: blueprintObject }, warnings);
    if (!model || !model.panels.length) {
      return {
        ok: false,
        reason: "没有可构造的面板：需要 buildDir/client-ui/controls.json 或 blueprint.ui[]（panels=0）",
        warnings,
        unsupported,
      };
    }
    if (!asArray(blueprintObject?.ui).length && buildDir && !existsSync(join(resolve(buildDir), "lua"))) {
      warnings.push("buildDir 下没有 lua/ 目录：所有脚本都不会挂载");
    }
    // 1) 确定性：重置 createNode 的进程内 id 序列（固定 id 仍显式给）。
    api.resetIdSeq(1);
    // 2) 布局根：server-container 的唯一 container 子节点（模拟器只编译第一个 container 根）。
    const serverRoot = api.createNode("server-container", { id: "sc1", name: "客户端控件容器" });
    const layoutRoot = api.createNode("container", { id: L0_LAYOUT_ROOT_ID, name: L0_LAYOUT_ROOT_NAME, transformByPlatform: stretchSlots(api) });
    ctx.usedIds.add(L0_LAYOUT_ROOT_ID);
    serverRoot.children.push(layoutRoot);
    const panelRootIds = [];
    for (const panel of model.panels) {
      const node = buildPanel(panel, ctx);
      if (!node) {
        panelRootIds.push(null);
        continue;
      }
      // 面板 surface：只有 layout（或缺省）首帧进布局根可见；floating-page 等真机靠 Lua 实例化/切换，
      // 首帧隐藏但节点树与脚本照常存在（active=false 只影响渲染/命中，不影响存档与挂载）。
      const surface = panel.surface || "layout";
      if (surface !== "layout") {
        node.active = false;
        warnings.push("panel " + panel.id + " surface=" + surface + " 首帧隐藏（L0 不模拟浮层实例化，L2 补）");
      }
      layoutRoot.children.push(node);
      panelRootIds.push(node.id);
    }
    if (!layoutRoot.children.length) {
      return { ok: false, reason: "所有面板都没有可用控件，无法构造 save", warnings, unsupported };
    }
    if (model.panels.length > 1) {
      warnings.push("layout-root-synthesized（多面板合成单布局根：" + model.panels.map((panel) => panel.id).join("、") + "）");
    }
    // 3) createStudio(seedProject) → 脚本挂载 → archiveData（不手写 save schema）。
    const saveName = String(name || blueprintObject?.game?.name || (buildDir ? basename(resolve(buildDir)) : "") || "qianxing 模拟器存档");
    const seed = {
      layoutSchemaVersion: api.LAYOUT_SCHEMA_VERSION,
      version: 1,
      meta: { name: saveName, assetType: "server-control-template", sourceFormat: "authoring", sourceFile: "" },
      canvasId,
      selectedId: layoutRoot.children[0].id,
      root: serverRoot,
    };
    const studio = api.createStudio(seed);
    const scriptPaths = [];
    let scripts = 0;
    model.panels.forEach((panel, index) => {
      if (!panel.luaPath) {
        warnings.push("面板 " + panel.id + " 没有 luaPath，未挂载脚本");
        return;
      }
      const controlId = panelRootIds[index];
      if (!controlId) {
        warnings.push("面板 " + panel.id + " 没有布局根节点，跳过脚本 " + panel.luaPath);
        return;
      }
      const luaAbs = buildDir ? resolve(buildDir, panel.luaPath) : null;
      if (!luaAbs || !existsSync(luaAbs)) {
        warnings.push("面板 " + panel.id + " 的 Lua 源不存在：" + panel.luaPath + "（未挂载脚本）");
        return;
      }
      try {
        studio.patch({
          op: "addScript",
          path: toPosix(panel.luaPath),
          source: readFileSync(luaAbs, "utf8"),
          controlId,
          controlAsset: "server-control-template",
        });
        scripts += 1;
        scriptPaths.push(toPosix(panel.luaPath));
      } catch (error) {
        warnings.push("面板 " + panel.id + " 挂载脚本失败（" + panel.luaPath + "）：" + String(error?.message || error));
      }
    });
    const archive = studio.archiveData();
    if (archive?.format !== SIM_SAVE_FORMAT || archive?.version !== SIM_SAVE_VERSION) {
      return {
        ok: false,
        reason: "archiveData 格式不符合预期：format=" + archive?.format + " version=" + archive?.version,
        warnings,
        unsupported,
      };
    }
    // 4) 确定性写盘：固定 2 空格 + 末尾换行；不含时间戳/绝对路径。
    const text = JSON.stringify(archive, null, 2) + "\n";
    const resolvedPath = resolve(outPath);
    mkdirSync(dirname(resolvedPath), { recursive: true });
    writeFileSync(resolvedPath, text, "utf8");
    const fileBytes = Buffer.from(text, "utf8");
    // 5) 汇总 warnings（去重；固定顺序，保持确定性）。
    const unknownPropKeys = [...ctx.unknownProps.keys()].sort();
    if (unknownPropKeys.length) {
      warnings.push("props 未映射（" + unknownPropKeys.length + " 类，见 §1.2 白名单之外）：" + unknownPropKeys.join("、"));
    }
    if (ctx.defaultedLayout > 0) {
      warnings.push(ctx.defaultedLayout + " 个控件没有 placement（position/size 均缺省）：按 §1.2 用 engine 默认尺寸/中心偏移");
    }
    if (unsupported.length) warnings.push(unsupported.length + " 个控件无法映射到模拟器节点，详见 unsupported[]");
    warnings.push(LAYOUT_SCALE_WARNING);
    const finalWarnings = dedupeMessages(warnings);
    const controls = countControlNodes(layoutRoot.children);
    if (model.declaredControls !== null && model.declaredControls !== controls) {
      finalWarnings.push("控件数与 controls.json counts.controls 不一致（build 产物与 blueprint 不同步？declared=" + model.declaredControls + " actual=" + controls + "）");
    }
    return {
      ok: true,
      path: String(outPath),
      resolvedPath,
      bytes: fileBytes.length,
      sha256: createHash("sha256").update(fileBytes).digest("hex"),
      format: archive.format,
      version: archive.version,
      panels: model.panels.length,
      controls,
      scripts,
      scriptPaths,
      warnings: finalWarnings,
      unsupported,
    };
  } catch (error) {
    return {
      ok: false,
      reason: "buildSimulatorSave 失败：" + (error?.message || error),
      warnings: dedupeMessages(warnings),
      unsupported,
    };
  }
}

/** blueprint 路径版入口（读 JSON 后走同一个内核；也接受内存 blueprint 对象）。 */
export function buildSimulatorSaveFromBlueprint({ blueprintPath, buildDir, outPath, canvasId = "pc-16-9", name } = {}) {
  if (!blueprintPath) return { ok: false, reason: "blueprintPath 缺失", warnings: [], unsupported: [] };
  if (typeof blueprintPath === "string" && !existsSync(blueprintPath)) {
    return { ok: false, reason: "blueprint 不存在：" + blueprintPath, warnings: [], unsupported: [] };
  }
  return buildSimulatorSave({ buildDir, blueprint: blueprintPath, outPath, canvasId, name });
}

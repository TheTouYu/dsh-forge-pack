/**
 * qianxing/shapefit · export/scene.mjs
 *
 * 两种 JSON 导出：
 *   buildPrimitivesJson  — 本模块自有的图元结果 JSON（CLI 的 gia/lua 命令吃它）：
 *                          { version, name, image:{width,height}, backend, metrics, primitives }
 *   buildEditorSceneJson — 千星图片编辑器（editor-webui）可直接导入的场景文档：
 *                          { canvas, elements, meta, shaper }
 *
 * 坐标约定：模型 = 图像像素、原点左上、Y 向下、角度屏幕顺时针为正（CONTRACT §1）。
 *   - primitives JSON 原样保留模型坐标（唯一规范形状）；
 *   - 编辑器场景 elements 的 x/y = 包围盒中心（图像像素，Y 向下，与模型同向）；
 *     rotation = -angle_model（编辑器逆时针为正，与模型相反）；zIndex 按底→顶递增。
 */

/** primitives JSON 的 schema 版本。 */
export const PRIMITIVES_JSON_VERSION = 1;

const EDITOR_TYPE_BY_MODEL = Object.freeze({
  rect: "rectangle",
  ellipse: "ellipse",
  triangle: "triangle",
});
const MODEL_TYPES = new Set(Object.keys(EDITOR_TYPE_BY_MODEL));

function assertFinite(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(label + " 必须是有限数值，实际 " + String(value));
  }
  return value;
}

function assertPositive(value, label) {
  assertFinite(value, label);
  if (value <= 0) throw new RangeError(label + " 必须大于 0，实际 " + value);
  return value;
}

function normalizeAngle(deg) {
  let value = assertFinite(deg, "angle") % 360;
  if (value > 180) value -= 360;
  else if (value <= -180) value += 360;
  return value === 0 ? 0 : value;
}

function normalizePrimitive(primitive, index) {
  const label = "primitives[" + index + "]";
  if (!primitive || typeof primitive !== "object") throw new TypeError(label + " 必须是对象");
  if (!MODEL_TYPES.has(primitive.type)) {
    throw new TypeError(label + ".type 必须是 ellipse/rect/triangle，实际 " + String(primitive.type));
  }
  const color = primitive.color;
  if (!Array.isArray(color) || color.length !== 3) throw new TypeError(label + ".color 必须是 [r,g,b]");
  const channels = color.map((value, channel) => {
    if (!Number.isSafeInteger(value) || value < 0 || value > 255) {
      throw new RangeError(label + ".color[" + channel + "] 必须在 0..255");
    }
    return value;
  });
  const alpha = assertFinite(primitive.alpha, label + ".alpha");
  if (alpha < 0 || alpha > 1) throw new RangeError(label + ".alpha 必须在 0..1");
  return {
    type: primitive.type,
    cx: assertFinite(primitive.cx, label + ".cx"),
    cy: assertFinite(primitive.cy, label + ".cy"),
    w: assertPositive(primitive.w, label + ".w"),
    h: assertPositive(primitive.h, label + ".h"),
    angle: normalizeAngle(primitive.angle ?? 0),
    color: channels,
    alpha,
  };
}

function round2(value) {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function round4(value) {
  const rounded = Math.round(value * 10000) / 10000;
  return rounded === 0 ? 0 : rounded;
}

function cssRgb(color) {
  return "rgb(" + color[0] + "," + color[1] + "," + color[2] + ")";
}

function hexChannel(value) {
  return value.toString(16).padStart(2, "0");
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function normalizeBackground(background, fallback = "#ffffff") {
  if (background == null) return fallback;
  if (background === "transparent") return "transparent";
  if (typeof background === "string") {
    const text = background.trim();
    if (/^#[0-9a-f]{6}$/iu.test(text) || /^#[0-9a-f]{3}$/iu.test(text)) return text;
    throw new TypeError("background 字符串必须是 #rrggbb/#rgb 或 \"transparent\"，实际 " + text);
  }
  if (Array.isArray(background) && background.length >= 3) {
    const channels = background.slice(0, 3).map((value, channel) => {
      if (!Number.isSafeInteger(value) || value < 0 || value > 255) {
        throw new RangeError("background[" + channel + "] 必须在 0..255");
      }
      return value;
    });
    return "#" + channels.map(hexChannel).join("");
  }
  throw new TypeError("background 只支持 #rrggbb / [r,g,b] / \"transparent\"");
}

function fitName(fitResult, options) {
  const candidates = [options.name, fitResult.name, fitResult.templateName, fitResult.meta?.name];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return "shapefit";
}

function acceptFitResult(fitResult) {
  if (!fitResult || typeof fitResult !== "object") throw new TypeError("fitResult 必须是对象");
  const width = assertPositive(fitResult.width, "fitResult.width");
  const height = assertPositive(fitResult.height, "fitResult.height");
  if (!Array.isArray(fitResult.primitives)) throw new TypeError("fitResult.primitives 必须是数组");
  const primitives = fitResult.primitives.map((primitive, index) => normalizePrimitive(primitive, index));
  return { width, height, primitives };
}

/**
 * 图元结果 JSON（自有 schema，CLI 的 gia/lua 命令的输入格式）。
 *
 * @param {object} fitResult fit.mjs fitImage() 的返回值（至少含 width/height/primitives）
 * @param {object} [options] { name?: string }
 * @returns {{version:number, name:string, image:{width:number,height:number},
 *   backend:object|null, metrics:object|null, primitives:object[]}}
 */
export function buildPrimitivesJson(fitResult, options = {}) {
  const { width, height, primitives } = acceptFitResult(fitResult);
  return {
    version: PRIMITIVES_JSON_VERSION,
    name: fitName(fitResult, options),
    image: { width, height },
    backend: fitResult.backend ?? null,
    metrics: fitResult.metrics ?? null,
    primitives,
  };
}

/**
 * 千星图片编辑器可直接导入的场景 JSON。
 * elements 按底→顶排列（zIndex 同增），三角形用包围盒中心（我们的模型已是包围盒中心，不做质心偏移）。
 *
 * @param {object} fitResult fit.mjs fitImage() 的返回值
 * @param {object} [options] { name?: string, background?: "#rrggbb"|[r,g,b]|"transparent" }
 * @returns {{canvas:object, elements:object[], meta:object, shaper:object}}
 */
export function buildEditorSceneJson(fitResult, options = {}) {
  const { width, height, primitives } = acceptFitResult(fitResult);
  const name = fitName(fitResult, options);
  const background = normalizeBackground(
    hasOwn(options, "background") ? options.background : fitResult.background,
    "#ffffff",
  );
  const elements = primitives.map((primitive, index) => ({
    id: String(index),
    name: typeof fitResult.primitives[index].name === "string" ? fitResult.primitives[index].name : "",
    type: EDITOR_TYPE_BY_MODEL[primitive.type],
    x: round2(primitive.cx),
    y: round2(primitive.cy),
    width: round2(primitive.w),
    height: round2(primitive.h),
    // 编辑器场景 rotation 逆时针为正；模型 angle 是屏幕顺时针为正，故取负。
    rotation: round2(-primitive.angle),
    color: cssRgb(primitive.color),
    opacity: round4(primitive.alpha),
    zIndex: index,
    isBackground: false,
  }));
  return {
    canvas: { width, height, background },
    elements,
    meta: {
      sourceType: "json",
      sourceName: name,
      warnings: Array.isArray(fitResult.warnings) ? [...fitResult.warnings] : [],
    },
    shaper: {
      image_name: name,
      group_name: name,
      // 模型原点（图像像素坐标，Y 向下）；编辑器忽略本块，仅用于回读/再拟合。
      origin: { x: round2(width / 2), y: round2(height / 2) },
      image_size: { width, height },
      coordinate_system: "image-px-origin-top-left-y-down",
      config: fitResult.backend ?? null,
      metrics: fitResult.metrics ?? null,
      mask: null,
    },
  };
}

/**
 * qianxing/shapefit · export/lua.mjs
 *
 * 图元拟合结果 -> 千星奇域客户端 Lua 绘制脚本（零依赖，纯字符串生成）。
 * 语义参照 client_ui_export 的 Lua 导出（MIT）：每个图元 InstantiateClientUIControl 一个图片子控件，
 * 静态图片按类型取 100001(矩形)/100002(椭圆)/100003(三角形)，设置 image/颜色/透明度/尺寸/旋转/位置；
 * OnStart 创建、OnDestroy 清理；IMAGE_PREFAB_ID 是必填占位（模板索引 ID，不是图片资产 ID）。
 *
 * 坐标（与 GIA 导出同一套换算，原点 = 图像中心）：
 *   x = cx - width/2;  y = height/2 - cy;  rot = -angle_model
 *   x 向右、y 向上，rot 逆时针为正（Unity 风格 UI）；单位 = 原图像素。
 */

export const LUA_STATIC_IMAGE = Object.freeze({
  rect: 100001,
  ellipse: 100002,
  triangle: 100003,
});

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
  if (!Object.hasOwn(LUA_STATIC_IMAGE, primitive.type)) {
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

function packedArgb(color, alpha) {
  const a = Math.round(alpha * 255);
  return (((a << 24) | (color[0] << 16) | (color[1] << 8) | color[2]) >>> 0);
}

function formatNumber(value) {
  assertFinite(value, "数值");
  if (Number.isInteger(value)) return String(value);
  const rounded = Math.round(value * 1e6) / 1e6;
  return String(rounded);
}

function hex32(value) {
  return "0x" + (value >>> 0).toString(16).padStart(8, "0");
}

function commentSafe(text) {
  return String(text).replace(/[\r\n]+/gu, " ");
}

/**
 * 生成客户端 Lua 绘制脚本。
 *
 * @param {object} params
 * @param {string} [params.name] 模板/来源名（写进头部注释）
 * @param {number} params.width 原图宽（像素）
 * @param {number} params.height 原图高（像素）
 * @param {object[]} params.primitives 图元（底→顶）
 * @param {number} [params.imagePrefabId=0] 客户端图片控件模板索引 ID；0 = 占位待填
 * @param {number} [params.baseScale=1] 整体缩放
 * @returns {string}
 */
export function buildLuaScript({
  name,
  width,
  height,
  primitives,
  imagePrefabId = 0,
  baseScale = 1,
} = {}) {
  const imageWidth = assertPositive(width, "width");
  const imageHeight = assertPositive(height, "height");
  if (!Array.isArray(primitives)) throw new TypeError("primitives 必须是数组");
  const prefabId = imagePrefabId == null ? 0 : imagePrefabId;
  if (!Number.isSafeInteger(prefabId) || prefabId < 0) {
    throw new TypeError("imagePrefabId 必须是非负整数（0 = 占位待填）");
  }
  const scale = assertPositive(baseScale, "baseScale");
  const title = typeof name === "string" && name.trim() ? name.trim() : "shapefit";
  const normalized = primitives.map((primitive, index) => normalizePrimitive(primitive, index));

  const elementLines = normalized.map((primitive) => {
    const x = primitive.cx - imageWidth / 2;
    const y = imageHeight / 2 - primitive.cy;
    const rotation = normalizeAngle(-primitive.angle);
    const argb = packedArgb(primitive.color, primitive.alpha);
    const fields = [
      '"' + primitive.type + '"',
      formatNumber(x),
      formatNumber(y),
      formatNumber(primitive.w),
      formatNumber(primitive.h),
      formatNumber(rotation),
      hex32(argb),
    ];
    return "    { " + fields.join(", ") + " },";
  });

  const lines = [];
  lines.push("-- =========================================================");
  lines.push("-- " + commentSafe(title) + " — 千星奇域图元拟合拼图");
  lines.push("-- 由 game-forge qianxing/shapefit 导出 · 图元数: " + normalized.length +
    " · 原图: " + formatNumber(imageWidth) + "x" + formatNumber(imageHeight));
  lines.push("-- =========================================================");
  lines.push("--");
  lines.push("-- 使用说明");
  lines.push("-- 1. 准备一个客户端图片控件，设为「仅存为模板」；关闭遮罩/羽化/九宫格。");
  lines.push("-- 2. 必填：把 IMAGE_PREFAB_ID 改为该模板的「控件模板索引 ID」（不是图片资产 ID）。");
  lines.push("--    三个静态图片 100001(矩形)/100002(椭圆)/100003(三角形) 由脚本自动切换。");
  lines.push("-- 3. 把本文件作为客户端脚本挂到专用空客户端容器节点，进入运行预览后在 OnStart 绘制。");
  lines.push("-- 4. 可选：BASE_SCALE 整体缩放；OFFSET_X / OFFSET_Y 整体平移（Y 向上）。");
  lines.push("-- 注意：每个图元创建一个图片子控件；控件数量上限未验证，请真机确认模板可用。");
  lines.push("-- =========================================================");
  lines.push("");
  lines.push("-- ====================== 可调参数 ==========================");
  lines.push("");
  lines.push("-- 必填：客户端图片控件模板索引 ID。0 = 未填写（运行时会报错并跳过绘制）。");
  lines.push("local IMAGE_PREFAB_ID = " + prefabId);
  lines.push("local BASE_SCALE = " + formatNumber(scale) + " -- 整体缩放倍率");
  lines.push("local OFFSET_X = 0 -- 图案整体水平偏移（像素）");
  lines.push("local OFFSET_Y = 0 -- 图案整体竖直偏移（像素，Y 向上）");
  lines.push("local ROTATION_BIAS = 0 -- 全局附加旋转角（度），一般保持 0");
  lines.push("");
  lines.push("-- 静态图片资产（无需修改）：矩形 / 椭圆 / 三角形");
  lines.push("local IMAGE_ID_BY_KIND = {");
  lines.push("    rect = " + LUA_STATIC_IMAGE.rect + ",");
  lines.push("    ellipse = " + LUA_STATIC_IMAGE.ellipse + ",");
  lines.push("    triangle = " + LUA_STATIC_IMAGE.triangle + ",");
  lines.push("}");
  lines.push("");
  lines.push("-- ==================== 数据（勿手改） ======================");
  lines.push("local IMG_WIDTH = " + formatNumber(imageWidth));
  lines.push("local IMG_HEIGHT = " + formatNumber(imageHeight));
  lines.push("");
  lines.push("-- 图元记录: { kind, x, y, w, h, rotZ, argb }");
  lines.push("--   kind: \"rect\" | \"ellipse\" | \"triangle\"");
  lines.push("--   x,y : 图元包围盒中心，容器空间像素；原点 = 图案中心，X 向右、Y 向上");
  lines.push("--   w,h : 包围盒宽高（像素）；椭圆按包围盒拉伸");
  lines.push("--   rotZ: 绕 Z 轴旋转角（度，逆时针为正）");
  lines.push("--   argb: 0xAARRGGBB 颜色（alpha 在最高字节）");
  lines.push("local ELEMENTS = {");
  if (elementLines.length === 0) lines.push("    -- 空");
  else lines.push(...elementLines);
  lines.push("}");
  lines.push("");
  lines.push("-- ===================== 运行时逻辑 =========================");
  lines.push("local createdControls = {}");
  lines.push("local warnedMissingPrefab = false");
  lines.push("");
  lines.push("local function GetPrefabId()");
  lines.push("    local id = IMAGE_PREFAB_ID");
  lines.push("    if type(id) == \"number\" and id > 0 and id % 1 == 0 then");
  lines.push("        return id");
  lines.push("    end");
  lines.push("    if not warnedMissingPrefab then");
  lines.push("        warnedMissingPrefab = true");
  lines.push("        printerr(\"[shapefit] 请填写 IMAGE_PREFAB_ID：客户端图片控件模板索引 ID\")");
  lines.push("    end");
  lines.push("    return nil");
  lines.push("end");
  lines.push("");
  lines.push("local function DestroyAll()");
  lines.push("    for _, control in ipairs(createdControls) do");
  lines.push("        pcall(function()");
  lines.push("            game.DestroyClientUIControl(control)");
  lines.push("        end)");
  lines.push("    end");
  lines.push("    createdControls = {}");
  lines.push("end");
  lines.push("");
  lines.push("local function UnpackARGB(value)");
  lines.push("    local a = math.floor(value / 0x1000000) % 256");
  lines.push("    local r = math.floor(value / 0x10000) % 256");
  lines.push("    local g = math.floor(value / 0x100) % 256");
  lines.push("    local b = value % 256");
  lines.push("    return r, g, b, a");
  lines.push("end");
  lines.push("");
  lines.push("local function DrawElement(parent, item, scale)");
  lines.push("    local prefabId = GetPrefabId()");
  lines.push("    if prefabId == nil then");
  lines.push("        return");
  lines.push("    end");
  lines.push("    local image = game.InstantiateClientUIControl(prefabId, parent)");
  lines.push("    if image == nil then");
  lines.push("        return");
  lines.push("    end");
  lines.push("    image:SetAnchorMin(0.5, 0.5)");
  lines.push("    image:SetAnchorMax(0.5, 0.5)");
  lines.push("    image:SetPivot(0.5, 0.5)");
  lines.push("    image:SetImage(Enum.ImageSource.StaticReference, IMAGE_ID_BY_KIND[item[1]])");
  lines.push("    pcall(function()");
  lines.push("        image.imageType = Enum.ImageType.Stretch");
  lines.push("    end)");
  lines.push("    local r, g, b, a = UnpackARGB(item[7])");
  lines.push("    image.imageColor = Color.FromRGBA(r, g, b, a)");
  lines.push("    image:SetSizeDelta(item[4] * scale, item[5] * scale)");
  lines.push("    local rotZ = item[6] + ROTATION_BIAS");
  lines.push("    if rotZ ~= 0 then");
  lines.push("        image:SetLocalRotation(0, 0, rotZ)");
  lines.push("    end");
  lines.push("    image:SetAnchoredPosition(item[2] * scale + OFFSET_X, item[3] * scale + OFFSET_Y)");
  lines.push("    image:SetAsLastSibling()");
  lines.push("    table.insert(createdControls, image)");
  lines.push("end");
  lines.push("");
  lines.push("function OnStart()");
  lines.push("    DestroyAll()");
  lines.push("    local parent = script.object");
  lines.push("    if parent == nil then");
  lines.push("        printerr(\"[shapefit] 取不到脚本宿主控件（script.object），图元未创建\")");
  lines.push("        return");
  lines.push("    end");
  lines.push("    local scale = BASE_SCALE");
  lines.push("    parent:SetAnchorMin(0.5, 0.5)");
  lines.push("    parent:SetAnchorMax(0.5, 0.5)");
  lines.push("    parent:SetPivot(0.5, 0.5)");
  lines.push("    parent:SetSizeDelta(IMG_WIDTH * scale, IMG_HEIGHT * scale)");
  lines.push("    for index = 1, #ELEMENTS do");
  lines.push("        DrawElement(parent, ELEMENTS[index], scale)");
  lines.push("    end");
  lines.push("end");
  lines.push("");
  lines.push("function OnDestroy()");
  lines.push("    DestroyAll()");
  lines.push("end");
  lines.push("");
  return lines.join("\n");
}

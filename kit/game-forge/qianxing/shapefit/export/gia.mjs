/**
 * qianxing/shapefit · export/gia.mjs
 *
 * 图元拟合结果 -> 千星「客户端控件·容器节点」控件模板 GIA（零依赖手写 protobuf wire）。
 * wire 形状逐字段按 CONTRACT §4 / fixtures/gia/container-node-oracle.gia 定谳：
 *   文件 = 20B 头（totalLen-4, 1, 0x326, 3, payloadLen 大端 u32）+ payload + 4B 尾 0x679
 *   Root{ graph=[模板单元], accessories=[图片子控件], filePath, gameVersion="7.1.0" }
 *   （filePath 默认按官方模板列表形态生成；containerOptions.filePathOmit=true 时不写）
 *   模板根 GraphUnit: which=70、info=[guid,index,related]、children=relatedIds=图片 GUID（底→顶）
 *   图片 GraphUnit: which=15、info=[guid,index]、parent=模板 GUID、无 children/relatedIds
 *   data 顺序：name → type → transform → genericSlot → [containerNodeSlot | imageSlot+imageConfig] → footerSlot
 *
 * buildContainerNodeGia 的输入模型（CONTRACT §1）：
 *   图像像素坐标、Y 向下、屏幕顺时针为正；导出换算到容器空间（原点 origin，Y 向上、CCW 正）：
 *   cx_g = cx - origin.x; cy_g = origin.y - cy; angle_g = -angle_model;
 *
 * 解码形状（decoded-shape）与 export/gia-read.mjs 的输出一致：buildContainerRootObject
 * 直接产出与 decodeGia() 同构的树，encodeRootObject() 把该树编码成字节；测试可以
 * 把树改坏再 encode + validate 验证结构闸门。二者属于 test seam，正常调用只用
 * buildContainerNodeGia / validateContainerNodeGia。
 */

import {
  GIA_HEAD_TAG,
  GIA_TAIL_TAG,
  decodeGia,
  readGiaEnvelope,
} from "./gia-read.mjs";

export const SHAPEFIT_GIA_GAME_VERSION = "7.1.0";
export const DEFAULT_GUID_BASE = 1073741850;
export const DEFAULT_ASSET_INDEX_BASE = 2;
export const GUID_MIN = 0x40000000;
export const GUID_MAX = 0x403fffff;
export const MAX_SAFE_CONTROL_COUNT = 256;

/** 图元类型 -> 静态图片资产 ID（100001 矩形 / 100002 椭圆 / 100003 三角形）。 */
export const STATIC_IMAGE_ASSET = Object.freeze({
  rect: 100001,
  ellipse: 100002,
  triangle: 100003,
});

const PRESET_INDEX = Object.freeze({ container: 25, image: 23 });
const WHICH_CONTAINER_TEMPLATE = 70;
const WHICH_IMAGE = 15;
const NODE_REF_CLASS = 1;
const NODE_REF_TYPE = 8;
const EMPTY = new Uint8Array(0);

// data 槽位：data 空串 oneof 字段号 / data.field501 / data.field502 / details 内层字段号 / details.field501
const SLOT = Object.freeze({
  generic: { dataTag: 73, field501: 63, field502: 83, detailsTag: 74, detailsFirst: 65 },
  container: { dataTag: 78, field501: 68, field502: 91, detailsTag: 79, detailsFirst: 70 },
  imageSlot: { dataTag: 83, field501: 73, field502: 96, detailsTag: 84, detailsFirst: 75 },
  imageConfig: { dataTag: 84, field501: 74, field502: 97, detailsTag: 85, detailsFirst: 76 },
  footer: { dataTag: 77, field501: 67, field502: 90, detailsTag: 78, detailsFirst: 69 },
  name: { dataTag: 12, field501: 2, field502: 15 },
  type: { dataTag: 14, field501: 4, field502: 86, detailsTag: 14, detailsFirst: 5 },
  transform: { dataTag: 11, field501: 1, field502: 12, detailsTag: 13, detailsFirst: 4 },
});

/** imageConfig 默认值（与 oracle 一致，不含 softEdgePixel/f510 与 enableMask/f501）。 */
const DEFAULT_IMAGE_CONFIG = Object.freeze({
  field502: 1,
  field504: 1,
  field505: 1,
  field507: 2,
  field508: 100,
  border: Object.freeze({ field501: 8, field502: 8 }),
  field512: 85,
  field513: 85,
  fillType: 1,
});

const CONTAINER_DATA_ORDER = Object.freeze(["name", "type", "transform", "generic", "container", "footer"]);
const IMAGE_DATA_ORDER = Object.freeze(["name", "type", "transform", "generic", "imageSlot", "imageConfig", "footer"]);

const PLATFORM_TYPES = Object.freeze([0, 1, 2, 3]);

// ---------------------------------------------------------------------------
// 基础校验（导出模块自持，不跨模块 import）
// ---------------------------------------------------------------------------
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

function assertInteger(value, label) {
  if (!Number.isSafeInteger(value)) {
    throw new TypeError(label + " 必须是安全整数，实际 " + String(value));
  }
  return value;
}

function normalizeAngle(deg) {
  assertFinite(deg, "angle");
  let value = deg % 360;
  if (value > 180) value -= 360;
  else if (value <= -180) value += 360;
  return value === 0 ? 0 : value;
}

const GIA_FILE_PATH_PATTERN = /^\d+-\d+-\d+-\\[^\\]+\.gia$/u;
const DEFAULT_GIA_OWNER_UID = 114514;
const DEFAULT_GIA_FILE_ID = 1073741829;

/** 文件名去掉 GIA 不允许的字符（与第三方 canonicalFilePath 同规则）。 */
function sanitizeGiaFileName(name) {
  const base = String(name).replace(/[\\/:*?"<>|]/gu, "-").replace(/\.gia$/iu, "").trim();
  return base || "shapefit";
}

/** 默认 filePath = ownerUid-unix秒-fileId-\\文件名.gia（官方模板列表 GIA 形态）。 */
function makeDefaultGiaFilePath({ name, ownerUid, fileId, timestamp }) {
  return ownerUid + "-" + timestamp + "-" + fileId + "-\\" + sanitizeGiaFileName(name) + ".gia";
}

function normalizeColorChannel(value, label) {
  const number = assertInteger(value, label);
  if (number < 0 || number > 255) throw new RangeError(label + " 必须在 0..255，实际 " + number);
  return number;
}

/** 校验并规范化一个 Primitive（CONTRACT §1），返回新的纯数字对象（模块内部，不对外导出避免与 model.mjs 撞名）。 */
function normalizePrimitive(primitive, index = 0) {
  const label = "primitives[" + index + "]";
  if (!primitive || typeof primitive !== "object") throw new TypeError(label + " 必须是对象");
  const type = primitive.type;
  if (!Object.hasOwn(STATIC_IMAGE_ASSET, type)) {
    throw new TypeError(label + ".type 必须是 ellipse/rect/triangle，实际 " + String(type));
  }
  const color = primitive.color;
  if (!Array.isArray(color) || color.length !== 3) {
    throw new TypeError(label + ".color 必须是 [r,g,b]");
  }
  const alpha = assertFinite(primitive.alpha, label + ".alpha");
  if (alpha < 0 || alpha > 1) throw new RangeError(label + ".alpha 必须在 0..1，实际 " + alpha);
  return {
    type,
    cx: assertFinite(primitive.cx, label + ".cx"),
    cy: assertFinite(primitive.cy, label + ".cy"),
    w: assertPositive(primitive.w, label + ".w"),
    h: assertPositive(primitive.h, label + ".h"),
    angle: normalizeAngle(primitive.angle ?? 0),
    color: [
      normalizeColorChannel(color[0], label + ".color[0]"),
      normalizeColorChannel(color[1], label + ".color[1]"),
      normalizeColorChannel(color[2], label + ".color[2]"),
    ],
    alpha,
  };
}

function packedArgb(color, alpha) {
  const a = Math.round(alpha * 255);
  return (((a << 24) | (color[0] << 16) | (color[1] << 8) | color[2]) >>> 0);
}

// ---------------------------------------------------------------------------
// protobuf wire 写入
// ---------------------------------------------------------------------------
/** 编码无符号 varint（0 .. 2^53-1）。 */
function encodeVarint(value) {
  assertInteger(value, "varint");
  if (value < 0) throw new RangeError("varint 不能为负数，实际 " + value);
  const bytes = [];
  while (value >= 0x80) {
    bytes.push((value % 0x80) | 0x80);
    value = Math.floor(value / 0x80);
  }
  bytes.push(value);
  return Uint8Array.from(bytes);
}

/** 把若干 Uint8Array 拼成一个。 */
function concatBytes(chunks) {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function tagVarint(field, value) {
  return concatBytes([encodeVarint(field * 8), encodeVarint(value)]);
}

function tagBytes(field, bytes) {
  return concatBytes([encodeVarint(field * 8 + 2), encodeVarint(bytes.length), bytes]);
}

function tagString(field, value) {
  return tagBytes(field, new TextEncoder().encode(String(value)));
}

function tagFloat(field, value) {
  assertFinite(value, "float 字段 " + field);
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setFloat32(0, value, true);
  return concatBytes([encodeVarint(field * 8 + 5), bytes]);
}

function vector2(x, y) {
  const parts = [];
  if (x !== 0) parts.push(tagFloat(501, x));
  if (y !== 0) parts.push(tagFloat(502, y));
  return concatBytes(parts);
}

function vector3(x, y, z) {
  const parts = [];
  if (x !== 0) parts.push(tagFloat(1, x));
  if (y !== 0) parts.push(tagFloat(2, y));
  if (z !== 0) parts.push(tagFloat(3, z));
  return concatBytes(parts);
}

function nodeRef(guid) {
  return concatBytes([tagVarint(2, NODE_REF_CLASS), tagVarint(3, NODE_REF_TYPE), tagVarint(4, guid)]);
}

function rectTransformBytes(rect) {
  // 声明序 = field 号升序：scale(501) anchorMin(502) anchorMax(503) offset(504)
  // size(505) pivot(506) rotation(508)。空 vector 也保留 message 头（oracle 同形）。
  return concatBytes([
    tagBytes(501, vector3(rect.scale.x, rect.scale.y, rect.scale.z)),
    tagBytes(502, vector2(rect.anchorMin.x, rect.anchorMin.y)),
    tagBytes(503, vector2(rect.anchorMax.x, rect.anchorMax.y)),
    tagBytes(504, vector2(rect.offset.x, rect.offset.y)),
    tagBytes(505, vector2(rect.size.x, rect.size.y)),
    tagBytes(506, vector2(rect.pivot.x, rect.pivot.y)),
    tagBytes(508, vector3(rect.rotation.x, rect.rotation.y, rect.rotation.z)),
  ]);
}

function platformBytes(platform) {
  const parts = [];
  if (platform.platformType !== 0) parts.push(tagVarint(501, platform.platformType));
  parts.push(tagBytes(502, rectTransformBytes(platform.transform)));
  return concatBytes(parts);
}

/** 全量 Transform（details 里那份，带四平台布局）。 */
function transformBytes(transform) {
  const platforms = (transform.platforms ?? []).map((platform) => tagBytes(501, platformBytes(platform)));
  const multiPlatform = concatBytes([
    ...platforms,
    tagVarint(502, transform.preset),
    tagVarint(504, transform.syncAllDevices),
  ]);
  return concatBytes([tagBytes(12, multiPlatform), tagVarint(501, transform.type ?? 2)]);
}

/** data 里的 Transform stub：只留 multiPlatform 空 message + type=2。 */
function transformStubBytes() {
  return concatBytes([tagBytes(12, EMPTY), tagVarint(501, 2)]);
}

function field14Bytes(value) {
  const parts = [];
  if (value.empty15 != null && value.empty15 !== "") parts.push(tagString(15, value.empty15));
  if (value.field17) {
    const state = [];
    if (value.field17.initiallyHidden) state.push(tagVarint(503, 1));
    parts.push(tagBytes(17, concatBytes(state)));
  }
  if (value.field501 != null && value.field501 !== 0) parts.push(tagVarint(501, value.field501));
  if (value.initiallyInactive) parts.push(tagVarint(502, 1));
  return concatBytes(parts);
}

function genericSlotBytes(value) {
  const parts = [];
  if (value.field501 != null && value.field501 !== 0) parts.push(tagVarint(501, value.field501));
  for (const id of value.refs ?? []) {
    parts.push(tagBytes(502, tagBytes(1, tagVarint(1, id))));
  }
  return concatBytes(parts);
}

function containerNodeSlotBytes(value) {
  const parts = [];
  if (value.isolateNavigation) parts.push(tagVarint(501, 1));
  if (value.disableKeyEventPassthrough) parts.push(tagVarint(502, 1));
  if (value.disableCursorEventPassthrough) parts.push(tagVarint(503, 1));
  if (value.showCursor) parts.push(tagVarint(504, 1));
  return concatBytes(parts);
}

function footerSlotBytes(value) {
  if (value.field505 == null || value.field505 === 0) return EMPTY;
  return tagVarint(505, value.field505);
}

function imageSlotBytes(value) {
  return concatBytes([
    tagVarint(502, value.field502),
    tagVarint(503, value.assetId),
    tagVarint(504, value.imageType),
  ]);
}

function sliceVectorBytes(value) {
  const parts = [];
  if (value.field501 != null && value.field501 !== 0) parts.push(tagFloat(501, value.field501));
  if (value.field502 != null && value.field502 !== 0) parts.push(tagFloat(502, value.field502));
  return concatBytes(parts);
}

const INT_SCALARS = [
  [501, "enableMask"],
  [502, "field502"],
  [504, "field504"],
  [505, "field505"],
  [507, "field507"],
  [508, "field508"],
  [509, "enableSoftEdge"],
  [510, "softEdgePixel"],
  [514, "enableFill"],
  [515, "fillType"],
  [516, "reverseMask"],
];
const FLOAT_SCALARS = [
  [512, "field512"],
  [513, "field513"],
];

function imageConfigBytes(value) {
  const byTag = [];
  for (const [tag, key] of INT_SCALARS) {
    const scalar = value[key];
    if (scalar != null && scalar !== 0) byTag.push([tag, () => tagVarint(tag, scalar)]);
  }
  for (const [tag, key] of FLOAT_SCALARS) {
    const scalar = value[key];
    if (scalar != null && scalar !== 0) byTag.push([tag, () => tagFloat(tag, scalar)]);
  }
  if (value.border) byTag.push([511, () => tagBytes(511, sliceVectorBytes(value.border))]);
  byTag.sort((a, b) => a[0] - b[0]);
  return concatBytes(byTag.map(([, build]) => build()));
}

function detailsBytes(details, innerTag, innerBytes) {
  const parts = [tagBytes(innerTag, innerBytes)];
  if (details.field501 != null) parts.push(tagVarint(501, details.field501));
  if (details.field502 != null) parts.push(tagVarint(502, details.field502));
  if (details.field503 != null) parts.push(tagVarint(503, details.field503));
  if (details.nodeRef) parts.push(tagBytes(504, nodeRef(details.nodeRef.id)));
  return concatBytes(parts);
}

function slotDataBytes(slot, details, innerBytes) {
  const parts = [tagBytes(slot.dataTag, EMPTY), tagVarint(501, slot.field501), tagVarint(502, slot.field502)];
  parts.push(tagBytes(503, detailsBytes(
    { ...details, field501: slot.detailsFirst, field502: slot.field502 },
    slot.detailsTag,
    innerBytes,
  )));
  return concatBytes(parts);
}

function dataBytes(entry) {
  const slot = SLOT[entry.slot];
  if (!slot) throw new TypeError("不支持的 data 槽位 " + String(entry.slot));
  if (entry.slot === "name") {
    const value = entry.value ?? "";
    return concatBytes([
      tagBytes(12, tagString(501, value)),
      tagVarint(501, slot.field501),
      tagVarint(502, slot.field502),
    ]);
  }
  if (entry.slot === "type") {
    const inner = field14Bytes(entry.value ?? {});
    return concatBytes([
      tagBytes(14, inner),
      tagVarint(501, slot.field501),
      tagVarint(502, slot.field502),
      tagBytes(503, detailsBytes(
        { ...entry.details, field501: slot.detailsFirst, field502: slot.field502 },
        slot.detailsTag,
        inner,
      )),
    ]);
  }
  if (entry.slot === "transform") {
    const inner = transformBytes(entry.details?.value ?? {});
    return concatBytes([
      tagBytes(11, transformStubBytes()),
      tagVarint(501, slot.field501),
      tagVarint(502, slot.field502),
      tagBytes(503, detailsBytes(
        { ...entry.details, field501: slot.detailsFirst, field502: slot.field502 },
        slot.detailsTag,
        inner,
      )),
    ]);
  }
  const value = entry.details?.value ?? {};
  let inner;
  if (entry.slot === "generic") inner = genericSlotBytes(value);
  else if (entry.slot === "container") inner = containerNodeSlotBytes(value);
  else if (entry.slot === "footer") inner = footerSlotBytes(value);
  else if (entry.slot === "imageSlot") inner = imageSlotBytes(value);
  else if (entry.slot === "imageConfig") inner = imageConfigBytes(value);
  else throw new TypeError("不支持的 data 槽位 " + entry.slot);
  return slotDataBytes(slot, entry.details ?? {}, inner);
}

function infoBytes(info) {
  const parts = [];
  if (info.kind === "guid") {
    parts.push(tagBytes(11, tagVarint(501, info.value)));
  } else if (info.kind === "index") {
    parts.push(tagBytes(12, tagVarint(501, info.value)));
  } else if (info.kind === "related") {
    const list = (info.value ?? []).map((guid) => encodeVarint(guid));
    parts.push(tagBytes(14, concatBytes(list)));
  } else {
    throw new TypeError("不支持的 Info.kind " + String(info.kind));
  }
  if (info.field501 != null) parts.push(tagVarint(501, info.field501));
  if (info.field502 != null) parts.push(tagVarint(502, info.field502));
  return concatBytes(parts);
}

function contentBytes(content) {
  const parts = [];
  if (content.guid != null) parts.push(tagVarint(501, content.guid));
  for (const info of content.info ?? []) parts.push(tagBytes(502, infoBytes(info)));
  const children = content.children ?? [];
  if (children.length > 0) parts.push(tagBytes(503, concatBytes(children.map((guid) => encodeVarint(guid)))));
  if (content.parent != null && content.parent !== 0) parts.push(tagVarint(504, content.parent));
  for (const entry of content.data ?? []) parts.push(tagBytes(505, dataBytes(entry)));
  return concatBytes(parts);
}

function graphUnitBytes(unit) {
  const parts = [];
  if (unit.id) parts.push(tagBytes(1, nodeRef(unit.id.id)));
  for (const related of unit.relatedIds ?? []) parts.push(tagBytes(2, nodeRef(related.id)));
  if (unit.name != null) parts.push(tagString(3, unit.name));
  if (unit.which != null) parts.push(tagVarint(5, unit.which));
  if (unit.ui?.content) parts.push(tagBytes(19, tagBytes(1, contentBytes(unit.ui.content))));
  return concatBytes(parts);
}

/**
 * 把 decoded-shape 的 Root 树编码成完整 GIA 文件（20B 头 + payload + 4B 尾）。
 * 供测试构造变体；正常路径用 buildContainerNodeGia。
 */
export function encodeRootObject(root) {
  if (!root || typeof root !== "object") throw new TypeError("root 必须是对象");
  const parts = [];
  for (const unit of root.graph ?? []) parts.push(tagBytes(1, graphUnitBytes(unit)));
  for (const unit of root.accessories ?? []) parts.push(tagBytes(2, graphUnitBytes(unit)));
  if (root.filePath) parts.push(tagString(3, root.filePath));
  if (root.modeFlag != null) parts.push(tagVarint(4, root.modeFlag));
  if (root.gameVersion) parts.push(tagString(5, root.gameVersion));
  const payload = concatBytes(parts);
  const out = new Uint8Array(24 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length - 4, false);
  view.setUint32(4, 1, false);
  view.setUint32(8, GIA_HEAD_TAG, false);
  view.setUint32(12, 3, false);
  view.setUint32(16, payload.length, false);
  out.set(payload, 20);
  view.setUint32(20 + payload.length, GIA_TAIL_TAG, false);
  return out;
}

// ---------------------------------------------------------------------------
// 语义树构造（decoded-shape，和 gia-read.decodeGia 的输出同构）
// ---------------------------------------------------------------------------
function makeInfo(kind, value, field501, field502) {
  return { kind, value, field501, field502, details: null };
}

function makeUnit({ guid, index, name, which, children, parent, data, relatedIds }) {
  const nodeRefObject = { class: NODE_REF_CLASS, type: NODE_REF_TYPE, id: guid };
  return {
    id: nodeRefObject,
    relatedIds: (relatedIds ?? []).map((id) => ({ class: NODE_REF_CLASS, type: NODE_REF_TYPE, id })),
    name,
    which,
    ui: {
      content: {
        guid,
        info: [
          makeInfo("guid", guid, 1, 5),
          makeInfo("index", index, 2, 6),
          ...(which === WHICH_CONTAINER_TEMPLATE ? [makeInfo("related", [], 4, 4)] : []),
        ],
        children: [...(children ?? [])],
        parent: parent ?? null,
        data,
      },
    },
  };
}

function makeRect(offset, size, rotationZ = 0) {
  return {
    scale: { x: 1, y: 1, z: 1 },
    anchorMin: { x: 0.5, y: 0.5 },
    anchorMax: { x: 0.5, y: 0.5 },
    offset: { x: offset.x, y: offset.y },
    size: { x: size.x, y: size.y },
    pivot: { x: 0.5, y: 0.5 },
    rotation: { x: 0, y: 0, z: rotationZ },
  };
}

function makeTransformData({ guid, preset, offset, size, rotationZ }) {
  const platforms = PLATFORM_TYPES.map((platformType) => ({
    platformType,
    transform: makeRect(offset, size, rotationZ),
  }));
  return {
    slot: "transform",
    oneof: "transform",
    field501: SLOT.transform.field501,
    field502: SLOT.transform.field502,
    value: { type: 2, platforms: [], preset: null, syncAllDevices: null },
    details: {
      field501: SLOT.transform.detailsFirst,
      field502: SLOT.transform.field502,
      field503: 1,
      nodeRef: { class: NODE_REF_CLASS, type: NODE_REF_TYPE, id: guid },
      innerTag: SLOT.transform.detailsTag,
      innerSlot: "transform",
      value: { type: 2, platforms, preset, syncAllDevices: 1 },
    },
    unknown: [],
  };
}

function commonData({ guid, name }) {
  return [
    {
      slot: "name",
      oneof: "name",
      field501: SLOT.name.field501,
      field502: SLOT.name.field502,
      value: name,
      details: null,
      unknown: [],
    },
    {
      slot: "type",
      oneof: "type",
      field501: SLOT.type.field501,
      field502: SLOT.type.field502,
      value: { field501: 7, field17: { initiallyHidden: false }, initiallyInactive: false, empty15: null },
      details: {
        field501: SLOT.type.detailsFirst,
        field502: SLOT.type.field502,
        field503: 1,
        nodeRef: { class: NODE_REF_CLASS, type: NODE_REF_TYPE, id: guid },
        innerTag: SLOT.type.detailsTag,
        innerSlot: "type",
        value: { field501: 7, field17: { initiallyHidden: false }, initiallyInactive: false, empty15: null },
      },
      unknown: [],
    },
  ];
}

function genericData(guid) {
  return {
    slot: "generic",
    oneof: "empty73",
    field501: SLOT.generic.field501,
    field502: SLOT.generic.field502,
    value: { bytes: 0 },
    details: {
      field501: SLOT.generic.detailsFirst,
      field502: SLOT.generic.field502,
      field503: 1,
      nodeRef: { class: NODE_REF_CLASS, type: NODE_REF_TYPE, id: guid },
      innerTag: SLOT.generic.detailsTag,
      innerSlot: "generic",
      value: { field501: null, refs: [] },
    },
    unknown: [],
  };
}

function footerData(guid) {
  return {
    slot: "footer",
    oneof: "empty77",
    field501: SLOT.footer.field501,
    field502: SLOT.footer.field502,
    value: { bytes: 0 },
    details: {
      field501: SLOT.footer.detailsFirst,
      field502: SLOT.footer.field502,
      field503: 1,
      nodeRef: { class: NODE_REF_CLASS, type: NODE_REF_TYPE, id: guid },
      innerTag: SLOT.footer.detailsTag,
      innerSlot: "footer",
      value: { field505: null },
    },
    unknown: [],
  };
}

function containerData(guid, showCursor) {
  return {
    slot: "container",
    oneof: "empty78",
    field501: SLOT.container.field501,
    field502: SLOT.container.field502,
    value: { bytes: 0 },
    details: {
      field501: SLOT.container.detailsFirst,
      field502: SLOT.container.field502,
      field503: 1,
      nodeRef: { class: NODE_REF_CLASS, type: NODE_REF_TYPE, id: guid },
      innerTag: SLOT.container.detailsTag,
      innerSlot: "container",
      value: {
        isolateNavigation: false,
        disableKeyEventPassthrough: false,
        disableCursorEventPassthrough: false,
        showCursor: Boolean(showCursor),
      },
    },
    unknown: [],
  };
}

function imageSlotData(guid, assetId, argb) {
  return {
    slot: "imageSlot",
    oneof: "empty83",
    field501: SLOT.imageSlot.field501,
    field502: SLOT.imageSlot.field502,
    value: { bytes: 0 },
    details: {
      field501: SLOT.imageSlot.detailsFirst,
      field502: SLOT.imageSlot.field502,
      field503: 1,
      nodeRef: { class: NODE_REF_CLASS, type: NODE_REF_TYPE, id: guid },
      innerTag: SLOT.imageSlot.detailsTag,
      innerSlot: "imageSlot",
      value: { field502: argb, assetId, imageType: 1 },
    },
    unknown: [],
  };
}

function imageConfigData(guid) {
  return {
    slot: "imageConfig",
    oneof: "empty84",
    field501: SLOT.imageConfig.field501,
    field502: SLOT.imageConfig.field502,
    value: { bytes: 0 },
    details: {
      field501: SLOT.imageConfig.detailsFirst,
      field502: SLOT.imageConfig.field502,
      field503: 1,
      nodeRef: { class: NODE_REF_CLASS, type: NODE_REF_TYPE, id: guid },
      innerTag: SLOT.imageConfig.detailsTag,
      innerSlot: "imageConfig",
      value: {
        field502: DEFAULT_IMAGE_CONFIG.field502,
        field504: DEFAULT_IMAGE_CONFIG.field504,
        field505: DEFAULT_IMAGE_CONFIG.field505,
        field507: DEFAULT_IMAGE_CONFIG.field507,
        field508: DEFAULT_IMAGE_CONFIG.field508,
        border: { field501: DEFAULT_IMAGE_CONFIG.border.field501, field502: DEFAULT_IMAGE_CONFIG.border.field502 },
        field512: DEFAULT_IMAGE_CONFIG.field512,
        field513: DEFAULT_IMAGE_CONFIG.field513,
        fillType: DEFAULT_IMAGE_CONFIG.fillType,
      },
    },
    unknown: [],
  };
}

/**
 * 构造与 decodeGia() 同构的容器节点模板树（test seam）。
 *
 * @param {object} params 与 buildContainerNodeGia 相同
 * @returns {{gameVersion:string, filePath:string|null, modeFlag:null, graph:object[], accessories:object[]}}
 */
export function buildContainerRootObject({
  name,
  width,
  height,
  primitives,
  origin,
  gameVersion = SHAPEFIT_GIA_GAME_VERSION,
  guidBase = DEFAULT_GUID_BASE,
  assetIndexBase = DEFAULT_ASSET_INDEX_BASE,
  containerOptions = {},
} = {}) {
  const imageWidth = assertPositive(width, "width");
  const imageHeight = assertPositive(height, "height");
  if (!Array.isArray(primitives)) throw new TypeError("primitives 必须是数组");
  if (typeof gameVersion !== "string" || gameVersion.length === 0) {
    throw new TypeError("gameVersion 必须是非空字符串");
  }
  const base = assertInteger(guidBase, "guidBase");
  if (base < GUID_MIN || base > GUID_MAX) {
    throw new RangeError("guidBase 必须在合法 GUID 区 0x40000000..0x403fffff，实际 " + base);
  }
  const assetBase = assertInteger(assetIndexBase, "assetIndexBase");
  if (assetBase < 2) throw new RangeError("assetIndexBase 必须 >= 2（Info.index 须 > 1）");
  const count = primitives.length;
  if (assetBase + count > 0x7fffffff) {
    throw new RangeError("Info.index 溢出 int32（assetIndexBase=" + assetBase + "，图元数 " + count + "）");
  }
  if (base + count > GUID_MAX) {
    throw new RangeError("图元数 " + count + " 超出 GUID 合法区（起 " + base + "）");
  }
  const originX = origin?.x == null ? imageWidth / 2 : assertFinite(origin.x, "origin.x");
  const originY = origin?.y == null ? imageHeight / 2 : assertFinite(origin.y, "origin.y");

  const templateName = typeof name === "string" && name.trim() ? name.trim() : "shapefit";
  const normalized = primitives.map((primitive, index) => normalizePrimitive(primitive, index));
  const childNames = Array.isArray(containerOptions.childNames) ? containerOptions.childNames : null;
  const showCursor = containerOptions.showCursor !== false;
  const warnings = Array.isArray(containerOptions.warnings) ? containerOptions.warnings : null;
  // filePath：默认按官方模板列表形态生成 ownerUid-unix秒-fileId-\\文件名.gia。
  // 显式 containerOptions.filePath 优先；filePathOmit=true 则不写该字段（合同 §4 旧行为）。
  const filePathOmit = containerOptions.filePathOmit === true;
  const explicitFilePath = containerOptions.filePath == null ? null : containerOptions.filePath;
  if (explicitFilePath !== null &&
      (typeof explicitFilePath !== "string" || !GIA_FILE_PATH_PATTERN.test(explicitFilePath))) {
    throw new TypeError("containerOptions.filePath 格式期望 UID-TIME-ID-\\文件名.gia，实际 " +
      JSON.stringify(explicitFilePath));
  }
  const ownerUid = assertInteger(containerOptions.ownerUid ?? DEFAULT_GIA_OWNER_UID, "containerOptions.ownerUid");
  const fileId = assertInteger(containerOptions.fileId ?? DEFAULT_GIA_FILE_ID, "containerOptions.fileId");
  const timestamp = assertInteger(
    containerOptions.timestamp ?? Math.floor(Date.now() / 1000),
    "containerOptions.timestamp",
  );
  if (ownerUid <= 0) throw new RangeError("containerOptions.ownerUid 必须为正整数");
  if (fileId <= 0) throw new RangeError("containerOptions.fileId 必须为正整数");
  if (timestamp < 0) throw new RangeError("containerOptions.timestamp 必须为非负整数");
  const filePath = filePathOmit
    ? null
    : (explicitFilePath ?? makeDefaultGiaFilePath({ name: templateName, ownerUid, fileId, timestamp }));
  if (warnings && count > MAX_SAFE_CONTROL_COUNT) {
    warnings.push("图元数 " + count + " 超过 " + MAX_SAFE_CONTROL_COUNT +
      "：控件数量上限未验证，请真机确认模板可用后再批量使用。");
  }

  const templateGuid = base;
  const imageGuids = normalized.map((_, index) => base + 1 + index);
  const imageIndexes = normalized.map((_, index) => assetBase + 1 + index);
  const nameOf = (index) => {
    const custom = childNames?.[index];
    return typeof custom === "string" && custom.trim() ? custom : String(index + 1);
  };

  const rootData = [
    ...commonData({ guid: templateGuid, name: templateName }),
    makeTransformData({
      guid: templateGuid,
      preset: PRESET_INDEX.container,
      offset: { x: 0, y: 0 },
      size: { x: imageWidth, y: imageHeight },
      rotationZ: 0,
    }),
    genericData(templateGuid),
    containerData(templateGuid, showCursor),
    footerData(templateGuid),
  ];

  const root = makeUnit({
    guid: templateGuid,
    index: assetBase,
    name: templateName,
    which: WHICH_CONTAINER_TEMPLATE,
    children: imageGuids,
    parent: null,
    data: rootData,
    relatedIds: imageGuids,
  });

  const accessories = normalized.map((primitive, index) => {
    const guid = imageGuids[index];
    const cx = primitive.cx - originX;
    const cy = originY - primitive.cy;
    const angle = normalizeAngle(-primitive.angle);
    const argb = packedArgb(primitive.color, primitive.alpha);
    return makeUnit({
      guid,
      index: imageIndexes[index],
      name: nameOf(index),
      which: WHICH_IMAGE,
      children: [],
      parent: templateGuid,
      data: [
        ...commonData({ guid, name: nameOf(index) }),
        makeTransformData({
          guid,
          preset: PRESET_INDEX.image,
          offset: { x: cx, y: cy },
          size: { x: primitive.w, y: primitive.h },
          rotationZ: angle,
        }),
        genericData(guid),
        imageSlotData(guid, STATIC_IMAGE_ASSET[primitive.type], argb),
        imageConfigData(guid),
        footerData(guid),
      ],
    });
  });

  return {
    gameVersion,
    filePath,
    modeFlag: null,
    graph: [root],
    accessories,
  };
}

/**
 * 构造客户端控件「容器节点」模板 GIA（CONTRACT §3 §4）。
 *
 * @param {object} params
 * @param {string} [params.name] 模板名（默认 "shapefit"）
 * @param {number} params.width 原图像素宽
 * @param {number} params.height 原图像素高
 * @param {object[]} params.primitives CONTRACT §1 图元，数组顺序 = 底→顶（先画到底层）
 * @param {{x:number,y:number}} [params.origin] 图案原点（图像像素坐标，默认图片中心）
 * @param {string} [params.gameVersion="7.1.0"]
 * @param {number} [params.guidBase=1073741850] 模板根 GUID；图片依次 +1
 * @param {number} [params.assetIndexBase=2] 模板 Info.index；图片依次 +1
 * @param {object} [params.containerOptions]
 *   { showCursor=true, childNames?, warnings?, filePath?, filePathOmit?, ownerUid?, fileId?, timestamp? }
 *   默认写 Root.filePath = "<ownerUid>-<unix秒>-<fileId>-\\<name>.gia"（官方模板列表 GIA 形态）；
 *   filePath 显式值优先于自动生成；filePathOmit=true 时不写该字段；
 *   ownerUid/fileId/timestamp 只影响 filePath，测试/回归请固定它们或直接传 filePath 保证字节确定。
 * @returns {Uint8Array}
 */
export function buildContainerNodeGia(params = {}) {
  return encodeRootObject(buildContainerRootObject(params));
}

// ---------------------------------------------------------------------------
// 结构校验
// ---------------------------------------------------------------------------
const IMAGE_ASSET_IDS = new Set(Object.values(STATIC_IMAGE_ASSET));
const DETAILS_SLOT_INNER = Object.freeze({
  name: null,
  type: "type",
  transform: "transform",
  generic: "generic",
  container: "container",
  imageSlot: "imageSlot",
  imageConfig: "imageConfig",
  footer: "footer",
});
const SLOT_DETAILS_FIRST = Object.freeze({
  type: SLOT.type.detailsFirst,
  transform: SLOT.transform.detailsFirst,
  generic: SLOT.generic.detailsFirst,
  container: SLOT.container.detailsFirst,
  imageSlot: SLOT.imageSlot.detailsFirst,
  imageConfig: SLOT.imageConfig.detailsFirst,
  footer: SLOT.footer.detailsFirst,
});

function sameNumberArray(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

function rectSignature(rect) {
  return JSON.stringify({
    scale: [rect.scale.x, rect.scale.y, rect.scale.z],
    anchorMin: [rect.anchorMin.x, rect.anchorMin.y],
    anchorMax: [rect.anchorMax.x, rect.anchorMax.y],
    offset: [rect.offset.x, rect.offset.y],
    size: [rect.size.x, rect.size.y],
    pivot: [rect.pivot.x, rect.pivot.y],
    rotation: [rect.rotation.x, rect.rotation.y, rect.rotation.z],
  });
}

function checkPlatforms(errors, prefix, transform, expectedPreset) {
  if (!transform || !Array.isArray(transform.platforms)) {
    errors.push(prefix + ": 缺少四平台 transform");
    return null;
  }
  if (transform.type !== 2) errors.push(prefix + ": Transform.type 期望 2，实际 " + transform.type);
  if (transform.platforms.length !== 4) {
    errors.push(prefix + ": 平台数期望 4，实际 " + transform.platforms.length);
  }
  const types = transform.platforms.map((platform) => platform.platformType);
  if (!sameNumberArray(types, PLATFORM_TYPES)) {
    errors.push(prefix + ": platformType 期望 [0,1,2,3]，实际 [" + types.join(",") + "]");
  }
  if (transform.preset !== expectedPreset) {
    errors.push(prefix + ": preset 期望 " + expectedPreset + "，实际 " + transform.preset);
  }
  if (transform.syncAllDevices !== 1) {
    errors.push(prefix + ": multiPlatform.field504 期望 1，实际 " + transform.syncAllDevices);
  }
  const signatures = transform.platforms.map((platform) =>
    platform.transform ? rectSignature(platform.transform) : "null");
  if (new Set(signatures).size > 1) errors.push(prefix + ": 四平台布局不一致");
  for (const platform of transform.platforms) {
    const rect = platform.transform;
    if (!rect) continue;
    const scale = [rect.scale.x, rect.scale.y, rect.scale.z];
    if (!sameNumberArray(scale, [1, 1, 1])) errors.push(prefix + ": scale 期望 1,1,1，实际 " + scale.join(","));
    for (const [label, vector] of [["anchorMin", rect.anchorMin], ["anchorMax", rect.anchorMax], ["pivot", rect.pivot]]) {
      if (vector.x !== 0.5 || vector.y !== 0.5) {
        errors.push(prefix + ": " + label + " 期望 .5,.5，实际 " + vector.x + "," + vector.y);
      }
    }
    if (!Number.isFinite(rect.size.x) || !Number.isFinite(rect.size.y) || rect.size.x <= 0 || rect.size.y <= 0) {
      errors.push(prefix + ": size 必须为正，实际 " + rect.size.x + "x" + rect.size.y);
    }
    for (const key of ["offset", "size", "rotation"]) {
      if (!rect[key] || !Number.isFinite(rect[key].x) || !Number.isFinite(rect[key].y)) {
        errors.push(prefix + ": " + key + " 非法");
      }
    }
  }
  return transform.platforms[0]?.transform ?? null;
}

function checkInfoList(errors, prefix, content, guid, expectRelated) {
  const info = content.info ?? [];
  const expected = expectRelated
    ? [["guid", 1, 5], ["index", 2, 6], ["related", 4, 4]]
    : [["guid", 1, 5], ["index", 2, 6]];
  if (info.length !== expected.length) {
    errors.push(prefix + ": info 条数期望 " + expected.length + "，实际 " + info.length);
    return;
  }
  for (let i = 0; i < expected.length; i += 1) {
    const [kind, field501, field502] = expected[i];
    const entry = info[i];
    if (entry.kind !== kind) errors.push(prefix + ": info[" + i + "] 期望 " + kind + "，实际 " + entry.kind);
    if (entry.field501 !== field501 || entry.field502 !== field502) {
      errors.push(prefix + ": info[" + i + "] 前缀期望 " + field501 + "/" + field502 +
        "，实际 " + entry.field501 + "/" + entry.field502);
    }
    if (kind === "guid" && entry.value !== guid) {
      errors.push(prefix + ": info.guid 期望 " + guid + "，实际 " + entry.value);
    }
    if (kind === "index" && !(Number.isSafeInteger(entry.value) && entry.value > 1)) {
      errors.push(prefix + ": info.index 期望 >1 的整数，实际 " + entry.value);
    }
    if (kind === "related" && (!Array.isArray(entry.value) || entry.value.length !== 0)) {
      errors.push(prefix + ": info.related 期望显式空列表，实际 " + JSON.stringify(entry.value));
    }
  }
}

function checkDataSlots(errors, warnings, prefix, content, guid, expectedOrder) {
  const data = content.data ?? [];
  const slots = data.map((entry) => entry.slot);
  if (!sameNumberArray(slots, expectedOrder)) {
    errors.push(prefix + ": data 顺序期望 [" + expectedOrder.join(",") + "]，实际 [" + slots.join(",") + "]");
  }
  const bySlot = new Map();
  for (const entry of data) {
    if (bySlot.has(entry.slot)) errors.push(prefix + ": data 槽位 " + entry.slot + " 重复");
    bySlot.set(entry.slot, entry);
    if (entry.unknown && entry.unknown.length > 0) {
      warnings.push(prefix + ": data 槽位 " + entry.slot + " 含未识别字段 " + entry.unknown.join(","));
    }
  }
  for (const slot of expectedOrder) {
    const entry = bySlot.get(slot);
    if (!entry) {
      errors.push(prefix + ": 缺少 data 槽位 " + slot);
      continue;
    }
    const spec = SLOT[slot];
    if (entry.field501 !== spec.field501 || entry.field502 !== spec.field502) {
      errors.push(prefix + ": " + slot + " 前缀期望 " + spec.field501 + "/" + spec.field502 +
        "，实际 " + entry.field501 + "/" + entry.field502);
    }
    if (slot === "name") {
      if (typeof entry.value !== "string" || entry.value.length === 0) {
        errors.push(prefix + ": name 槽位必须是非空字符串");
      }
      if (entry.details) errors.push(prefix + ": name 槽位不应带 details");
      continue;
    }
    const details = entry.details;
    if (!details) {
      errors.push(prefix + ": " + slot + " 缺少 details");
      continue;
    }
    const expectedFirst = SLOT_DETAILS_FIRST[slot];
    if (details.field501 !== expectedFirst) {
      errors.push(prefix + ": " + slot + " details.field501 期望 " + expectedFirst + "，实际 " + details.field501);
    }
    if (details.field502 !== spec.field502) {
      errors.push(prefix + ": " + slot + " details.field502 期望 " + spec.field502 + "，实际 " + details.field502);
    }
    if (details.field503 !== 1) {
      errors.push(prefix + ": " + slot + " details.field503 期望 1，实际 " + details.field503);
    }
    if (!details.nodeRef || details.nodeRef.id !== guid) {
      errors.push(prefix + ": " + slot + " details.nodeRef 期望 " + guid +
        "，实际 " + (details.nodeRef ? details.nodeRef.id : "缺失"));
    }
    const expectedInner = DETAILS_SLOT_INNER[slot];
    if (expectedInner && details.innerSlot !== expectedInner) {
      errors.push(prefix + ": " + slot + " details 内层期望 " + expectedInner + "，实际 " + details.innerSlot);
    }
    if (slot === "type") {
      const value = details.value ?? {};
      if (value.field501 !== 7) errors.push(prefix + ": type 标记期望 field501=7，实际 " + value.field501);
      if (!value.field17) errors.push(prefix + ": type 标记缺少 field17 初始状态");
    }
  }
  return bySlot;
}

function checkImageData(errors, warnings, prefix, content, guid) {
  const bySlot = checkDataSlots(errors, warnings, prefix, content, guid, IMAGE_DATA_ORDER);
  const slotData = bySlot.get("imageSlot");
  if (slotData?.details) {
    const value = slotData.details.value ?? {};
    if (!Number.isSafeInteger(value.field502) || value.field502 < 0 || value.field502 > 0xffffffff) {
      errors.push(prefix + ": imageSlot 颜色越界 " + value.field502);
    }
    if (!IMAGE_ASSET_IDS.has(value.assetId)) {
      errors.push(prefix + ": imageSlot.assetId 越界 " + value.assetId + "（只允许 100001/100002/100003）");
    }
    if (value.imageType !== 1) {
      errors.push(prefix + ": imageSlot.imageType 期望 1(Stretch)，实际 " + value.imageType);
    }
  }
  const configData = bySlot.get("imageConfig");
  if (configData?.details) {
    const value = configData.details.value ?? {};
    for (const [key, expected] of Object.entries(DEFAULT_IMAGE_CONFIG)) {
      if (key === "border") {
        const border = value.border ?? {};
        if (border.field501 !== expected.field501 || border.field502 !== expected.field502) {
          errors.push(prefix + ": imageConfig.border 期望 8/8，实际 " +
            border.field501 + "/" + border.field502);
        }
      } else if (value[key] !== expected) {
        errors.push(prefix + ": imageConfig." + key + " 期望 " + expected + "，实际 " + value[key]);
      }
    }
  }
  return bySlot;
}

function checkGuidValue(errors, prefix, guid) {
  if (!Number.isSafeInteger(guid)) {
    errors.push(prefix + ": GUID 缺失/非法 " + String(guid));
    return;
  }
  if (guid < GUID_MIN || guid > GUID_MAX) {
    errors.push(prefix + ": GUID " + guid + " 超出合法区 0x40000000..0x403fffff");
  }
}

/**
 * 校验容器节点 GIA 的结构（不依赖编辑器）。
 * 检查项：外壳长度/头尾标记、which、info 顺序、data 顺序与槽位、details 前缀/nodeRef、
 * children 顺序与 relatedIds/accessories 一致性、parent、四平台布局/preset、颜色/asset/imageConfig、
 * GUID 合法区与唯一性。返回 errors 为带稳定前缀的字符串数组。
 *
 * @param {Uint8Array} bytes
 * @returns {{ok:boolean, errors:string[], summary:object}}
 */
export function validateContainerNodeGia(bytes) {
  const errors = [];
  const warnings = [];
  const summary = {
    bytes: bytes?.length ?? 0,
    payloadBytes: null,
    gameVersion: null,
    filePath: null,
    templateCount: 0,
    template: null,
    children: [],
    accessories: [],
    platforms: 0,
    primitives: 0,
    warnings,
  };
  let envelope;
  try {
    envelope = readGiaEnvelope(bytes);
  } catch (error) {
    errors.push("wire: " + error.message);
    return { ok: false, errors, summary };
  }
  if (!envelope.ok) {
    errors.push(...envelope.errors);
    return { ok: false, errors, summary };
  }
  summary.payloadBytes = envelope.header.payloadLength;
  let decoded;
  try {
    decoded = decodeGia(bytes);
  } catch (error) {
    errors.push("wire: " + error.message);
    return { ok: false, errors, summary };
  }
  const root = decoded.root;
  summary.gameVersion = root.gameVersion;
  summary.filePath = root.filePath;
  summary.templateCount = root.graph.length;
  if (root.filePath != null) {
    if (typeof root.filePath !== "string" || !/^\d+-\d+-\d+-\\[^\\]+\.gia$/u.test(root.filePath)) {
      warnings.push("filePath: 可选字段；格式期望 UID-TIME-ID-\\文件名.gia，实际 " + JSON.stringify(root.filePath));
    }
  }
  if (typeof root.gameVersion !== "string" || root.gameVersion.length === 0) {
    errors.push("gameVersion: 缺失或不是字符串");
  } else if (root.gameVersion !== SHAPEFIT_GIA_GAME_VERSION) {
    warnings.push("gameVersion: 期望 " + SHAPEFIT_GIA_GAME_VERSION + "，实际 " + root.gameVersion);
  }
  if (root.modeFlag != null && root.modeFlag !== 0) {
    warnings.push("modeFlag: 容器节点模板不应带 modeFlag，实际 " + root.modeFlag);
  }
  if (root.graph.length !== 1) {
    errors.push("root.graph: 模板单元应恰好 1 个，实际 " + root.graph.length);
  }
  if (root.graph.length === 0) return { ok: false, errors, summary };

  const template = root.graph[0];
  const content = template.ui?.content;
  if (!content) {
    errors.push("graph: 模板单元缺少 ui.content");
    return { ok: false, errors, summary };
  }
  summary.template = { guid: content.guid, name: template.name, which: template.which };
  checkGuidValue(errors, "template", content.guid);
  if (template.which !== WHICH_CONTAINER_TEMPLATE) {
    errors.push("which: 模板根 which 期望 " + WHICH_CONTAINER_TEMPLATE + "，实际 " + template.which);
  }
  if (!template.id || template.id.id !== content.guid) {
    errors.push("guid: GraphUnit.id 与 content.guid 不一致");
  }
  if (typeof template.name !== "string" || template.name.length === 0) {
    errors.push("name: 模板名缺失");
  }
  checkInfoList(errors, "template", content, content.guid, true);
  const children = content.children ?? [];
  summary.children = [...children];
  summary.primitives = children.length;
  const relatedGuids = (template.relatedIds ?? []).map((ref) => ref.id);
  if (!sameNumberArray(relatedGuids, children)) {
    errors.push("relatedIds: 模板根 relatedIds 期望与 children 完全一致（底→顶），实际 [" +
      relatedGuids.join(",") + "] vs [" + children.join(",") + "]");
  }
  if (content.parent != null && content.parent !== 0) {
    errors.push("parent: 模板根不应有 parent，实际 " + content.parent);
  }
  const templateData = checkDataSlots(errors, warnings, "template", content, content.guid, CONTAINER_DATA_ORDER);
  const transformEntry = templateData.get("transform");
  const rootRect = transformEntry?.details
    ? checkPlatforms(errors, "layout.template", transformEntry.details.value, PRESET_INDEX.container)
    : null;
  if (rootRect) {
    if (rootRect.offset.x !== 0 || rootRect.offset.y !== 0) {
      errors.push("layout.template: 模板根 offset 期望 0,0，实际 " + rootRect.offset.x + "," + rootRect.offset.y);
    }
    if (rootRect.rotation.x !== 0 || rootRect.rotation.y !== 0 || rootRect.rotation.z !== 0) {
      errors.push("layout.template: 模板根 rotation 期望 0，实际 " + JSON.stringify(rootRect.rotation));
    }
  }
  const containerEntry = templateData.get("container");
  if (containerEntry?.details && containerEntry.details.innerSlot !== "container") {
    errors.push("container: containerNodeSlot details 内层错误 " + containerEntry.details.innerSlot);
  }

  const accessories = root.accessories ?? [];
  if (accessories.length !== children.length) {
    errors.push("accessories: 附件数期望 " + children.length + "，实际 " + accessories.length);
  }
  const accessoryGuids = accessories.map((unit) => unit.ui?.content?.guid);
  if (!sameNumberArray(accessoryGuids, children)) {
    errors.push("children.order: accessories 顺序期望与 children 一致（底→顶），实际 [" +
      accessoryGuids.join(",") + "] vs [" + children.join(",") + "]");
  }
  const allGuids = [content.guid, ...accessoryGuids];
  if (new Set(allGuids).size !== allGuids.length) errors.push("guid: 模板内 GUID 重复");
  const allIndexes = [];
  for (const [i, unit] of accessories.entries()) {
    const prefix = "accessory[" + i + "]";
    const imageContent = unit.ui?.content;
    if (!imageContent) {
      errors.push(prefix + ": 缺少 ui.content");
      continue;
    }
    const guid = imageContent.guid;
    checkGuidValue(errors, prefix, guid);
    if (unit.which !== WHICH_IMAGE) {
      errors.push(prefix + ": which 期望 " + WHICH_IMAGE + "，实际 " + unit.which);
    }
    if (!unit.id || unit.id.id !== guid) errors.push(prefix + ": GraphUnit.id 与 content.guid 不一致");
    if (typeof unit.name !== "string" || unit.name.length === 0) errors.push(prefix + ": name 缺失");
    checkInfoList(errors, prefix, imageContent, guid, false);
    if (imageContent.info?.[1]?.value != null) allIndexes.push(imageContent.info[1].value);
    if ((imageContent.children ?? []).length > 0) errors.push(prefix + ": 图片单元不应有 children");
    if ((unit.relatedIds ?? []).length > 0) errors.push(prefix + ": 图片单元不应有 relatedIds");
    if (imageContent.parent !== content.guid) {
      errors.push(prefix + ": parent 期望模板 GUID " + content.guid + "，实际 " + imageContent.parent);
    }
    const imageData = checkImageData(errors, warnings, prefix, imageContent, guid);
    const imageTransform = imageData.get("transform");
    const rect = imageTransform?.details
      ? checkPlatforms(errors, prefix + ".layout", imageTransform.details.value, PRESET_INDEX.image)
      : null;
    summary.accessories.push({
      guid,
      index: imageContent.info?.[1]?.value ?? null,
      name: unit.name,
      assetId: imageData.get("imageSlot")?.details?.value?.assetId ?? null,
      color: imageData.get("imageSlot")?.details?.value?.field502 ?? null,
      offset: rect ? { x: rect.offset.x, y: rect.offset.y } : null,
      size: rect ? { x: rect.size.x, y: rect.size.y } : null,
      rotation: rect ? rect.rotation.z : null,
    });
  }
  if (new Set(allIndexes).size !== allIndexes.length) {
    errors.push("index: 图片 Info.index 重复");
  }
  if (allIndexes.includes(content.info?.[1]?.value)) {
    errors.push("index: 模板 Info.index 与图片重复");
  }
  summary.platforms = rootRect ? 4 : 0;
  if (children.length === 0) warnings.push("primitives: 模板没有图片子控件（空模板）");
  if (children.length > MAX_SAFE_CONTROL_COUNT) {
    warnings.push("primitives: 图元数 " + children.length + " 超过 " + MAX_SAFE_CONTROL_COUNT + "，控件数量上限未验证");
  }
  return { ok: errors.length === 0, errors, summary };
}

// qianxing/sim/from-gil.mjs — L2 派生器：.gil（唯一真源）→ 模拟器存档（ADR-0016 核心）
//
// 为什么有这条文件（ADR-0016 / docs/foundation/L2-REDO-PLAN.md §2 第三件）
// -----------------------------------------------------------------------------
// 旧管线是两个写者：蓝图 →（适配器补 anchor 0.5/0.5、合成 stretch 布局根）→ 模拟器存档；
// 蓝图 →（宿主 CLI 只写点名字段）→ .gil。适配器补的字段 .gil 一个都没写，于是模拟器永远好看、
// 真机永远缺字段，差异只在用户看图时才暴露（连续三次）。本文件把模拟器存档改成 **.gil 的派生品**：
//   读 .gil 的 f50x wire 字段 → 派生模型（纯函数、可单测）→ 用模拟器自己的 studio API 序列化存档。
//
// 铁律（违反其一即本文件失效）
// -----------------------------------------------------------------------------
// 1. anchorMin/anchorMax/pivot/sizeDelta/anchoredPosition **逐字段取自 .gil**，不做"看起来合理"的补全。
//    .gil 里"缺字段"的物理形态是 wire 那一段长度 0（不是"没写就默认 0.5"）⇒ 记进 missing；
//    默认 missingPolicy='error' 直接拒绝派生；要出图才用 'wire-default'（空字段解成 protobuf 默认 0，
//    **不是** 0.5、**不是** stretch），并在结果里标 fillSatisfied=false。
// 2. **禁止合成 stretch 布局根**。旧适配器 qianxing/sim/save.mjs 的 L0_LAYOUT_ROOT_ID 就是这么
//    把「父容器没铺满」藏起来的。这里 .gil 的控件根原样成为 server-container 的子节点。
//    （server-container 是模拟器存档必需的宿主根，不是给 .gil 控件补的布局根。）
// 3. 控件集、顺序、父子关系**只来自** assets:ui list --tree 的回读（tree[]），不来自蓝图；
//    sibling 顺序原样保留（模拟器遮挡判据：先出现的兄弟盖住后面的兄弟）。
// 4. 未知/缺内容同样不编：没有 TextConfig 就不写 text，没有 ImageSlotConfig 就不写
//    imageColor/imageId/imageType，两者都进 issues（code=E_L2_DERIVE_CONTENT_MISSING）。
//
// .gil wire 字段位（2026-12-07 实测：宿主 src/cli/client_ui/gia_proto.proto + 图 1073741883）
// -----------------------------------------------------------------------------
// root9(f9) → f502 记录[*] → f501=guid / f503=children(packed) / f504=parent / f505=Data[*]
//   Data 里 f502=12 的那条 → f503(Details) → f13(Transform) → f12(MultiPlatform) → f501[]=平台槽
//     每槽 f501=platformType(缺省 0) / f502=RectTransform：
//       f501 scale(Vector3) · f502 anchorMin · f503 anchorMax · f504 offset(anchoredPosition)
//       f505 size(sizeDelta) · f506 pivot · f508 未解释(Vector3；本文件不应用，只计数上报)
//     Vector2 的内部字段是 wire 5（fixed32 float）的 f501=x / f502=y。
//   Data 层另有一个 f11(Transform)，但它是空壳（f12 长度 0）——读它只会读到空，别走那条。
//   TextConfig = Details.f75：text=f510.501 / fontColor=f504 / fontSize=f512 / align=f508 / verticalAlign=f509
//   ImageSlotConfig = Details.f84：imageColor=f502 / assetId=f503 / imageType=f504
//     （f504 wire 枚举：1=Basic / 2=Stretch；模拟器 studio 的 node.imageType 只认这两个字符串
//      'Basic'/'Stretch'，派生时翻译；未知枚举只报 warn，不猜。assetId → 模拟器 node.imageId 直通。）
//   注意 Data[] 是"一条组件一条"：f502=12 RectTransform / 84 TextConfig / 96 ImageSlotConfig，
//   三者都要按 f502 分派处理（只认 12 会让 textConfigs/imageSlots 恒 0）。
// 平台序（宿主 PLATFORM_INDEX）：KEYBOARD=0 / TOUCHSCREEN=1 / CONTROLLER_CONSOLE=2 / CONTROLLER_MOBILE=3
//
// 边界
// -----------------------------------------------------------------------------
// 只读 .gil、只写 outPath 指定的模拟器存档；不写宿主 .gil、不建图、不 resync。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { parseFields } from "../tools/vendor/qax-diff.mjs";

/** 派生模型结构版本（存档 schema 由模拟器 studio 决定，本常量只标本模块输出）。 */
export const DERIVE_VERSION = 1;

/** 平台序：数组下标 == .gil 平台槽里的 platformType。 */
export const GIL_PLATFORM_ORDER = Object.freeze([
  "KEYBOARD",
  "TOUCHSCREEN",
  "CONTROLLER_CONSOLE",
  "CONTROLLER_MOBILE",
]);

/** assets:ui list --tree 的 kind → 模拟器存档 node kind（11 类客户端控件）。 */
export const SIM_KIND_BY_GIL_KIND = Object.freeze({
  "client-container": "container",
  "client-container-node": "container",
  "client-textbox": "textbox",
  "client-textwindow": "textwindow",
  "client-image": "image",
  "client-animation": "animation",
  "client-fullscreen-animation": "fullscreen",
  "client-button": "button",
  "client-keyhint": "keyhint",
  "client-cursor-area": "cursor",
  "client-grid": "grid",
  "client-reference": "reference",
});

/** .gil f84.f504 imageType（wire 枚举）→ 模拟器 studio image 节点 imageType（字符串枚举）。
 *  依据：宿主 src/image-editor/gia/image_mode.ts 的 1=Basic/2=Stretch；模拟器
 *  H:/@home/h/miliastra-beyond-simulator/studio/ui/authoring.js 的 node.imageType 只收这两个字符串。 */
export const SAVE_IMAGE_TYPE_BY_WIRE = Object.freeze({ 1: "Basic", 2: "Stretch" });

/** 派生判据 code（L2-REDO-PLAN §3 新闸门 E_L2_DERIVE_* + 本模块细分）。 */
export const DERIVE_CODES = Object.freeze({
  /** .gil 缺 anchor/size/offset/pivot 字段（ADR-0016：缺一即红）。 */
  FIELD_MISSING: "E_L2_DERIVE_FIELD_MISSING",
  /** 父容器无法证明铺满（anchorMin(0,0)+anchorMax(1,1)+sizeDelta(0,0) 不成立或字段缺失）。 */
  FILL_UNSATISFIED: "E_L2_DERIVE_FILL_UNSATISFIED",
  /** 派生产物节点数 ≠ .gil 回读控件数。 */
  COUNT_MISMATCH: "E_L2_DERIVE_COUNT_MISMATCH",
  /** .gil 回读里出现本模块不映射的 kind（如 official 预制、library）。 */
  KIND_UNSUPPORTED: "E_L2_DERIVE_KIND_UNSUPPORTED",
  /** 文本/图片槽在 .gil 里没有内容字段（引擎侧将显示默认值）。 */
  CONTENT_MISSING: "E_L2_DERIVE_CONTENT_MISSING",
  /** .gil imageType 枚举值没有模拟器对应值（studio 只认 Basic/Stretch）；不猜，只报 warn。 */
  IMAGE_TYPE_UNKNOWN: "E_L2_DERIVE_IMAGE_TYPE_UNKNOWN",
  /** 多个客户端控件根：模拟器 playStart 只编译第一个 container 子节点。 */
  MULTI_ROOT: "E_L2_DERIVE_MULTI_ROOT",
  /** 没有可派生的客户端控件根。 */
  NO_ROOT: "E_L2_DERIVE_NO_ROOT",
  /** 参数/输入不成立（不是产物判据，是用法错误）。 */
  BAD_INPUT: "E_L2_DERIVE_BAD_INPUT",
});

export const ISSUE_SEVERITY = Object.freeze({ ERROR: "error", WARN: "warn" });

/** RectTransform 里参与派生的字段（f508 不在内：未解释，绝不应用）。 */
export const RECT_FIELDS = Object.freeze(["anchorMin", "anchorMax", "offset", "size", "pivot"]);

const CONTROL_KINDS = new Set(Object.keys(SIM_KIND_BY_GIL_KIND));
const CONTAINER_KINDS = new Set(["client-container", "client-container-node"]);
const FILL_RULE = "anchorMin=(0,0) && anchorMax=(1,1) && sizeDelta=(0,0)";

// ---------------------------------------------------------------------------
// 纯工具
// ---------------------------------------------------------------------------
function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function vec(x, y) {
  return { x, y };
}

function sameVec(a, b, epsilon = 1e-6) {
  return Boolean(a && b) && Math.abs(a.x - b.x) <= epsilon && Math.abs(a.y - b.y) <= epsilon;
}

function fieldsOf(buffer) {
  const fields = parseFields(buffer && buffer.length ? buffer : Buffer.alloc(0));
  return fields === null ? null : fields;
}

function pickField(fields, no, wire) {
  if (!fields) return null;
  for (const field of fields) if (field.no === no && (wire === undefined || field.wire === wire)) return field;
  return null;
}

function readPackedVarints(buffer) {
  const out = [];
  const view = Buffer.from(buffer ?? []);
  let offset = 0;
  while (offset < view.length) {
    let value = 0;
    let shift = 0;
    let byte;
    do {
      if (offset >= view.length) return out;
      byte = view[offset++];
      value += (byte & 0x7f) * 2 ** shift;
      shift += 7;
    } while (byte & 0x80);
    out.push(value);
  }
  return out;
}

/**
 * 读一个 Vector2 子消息的**一个分量**：wire 5 的 float，缺席分量 = protobuf 默认 0。
 *
 * 为什么"分量缺席 = 0"而不是"未知"：实测 1073741883 的 960 个平台槽里，
 * 没有任何一个 RectTransform 字段是**标签缺席**的；零值一律是"标签在、payload 长度 0"
 * （canonical protobuf 对 0 的写法，例如 (0,0) 写成定长 0）。同理，向量里
 * 某个分量是 0 时该分量不写（如 (0,40) 只写 f502=40）。两者都是"写了 0"，
 * 不是"没写"。真正表示"没写"的只有——父消息里连这个字段标签都没有。
 */
function readVectorComponent(fields, no) {
  const field = pickField(fields, no, 5);
  if (!field) return { value: 0, present: false };
  const bytes = Buffer.from(field.value);
  if (bytes.length < 4) return { value: 0, present: false };
  return { value: bytes.readFloatLE(0), present: true };
}

/**
 * 读 RectTransform 的一个 Vector2 字段（f502/f503/f504/f505/f506）。
 * @returns {{value:object|null, state:"present"|"empty"|"absent"}}
 *   present = 字段在且带值；empty = 字段在但 payload 0 字节（= (0,0) 的 canonical 写法）；
 *   absent  = 字段标签根本没有（**只有这一种**才算"缺字段"）。
 */
function readVector2Field(parentFields, no) {
  const field = pickField(parentFields, no, 2);
  if (!field) return { value: null, state: "absent" };
  const inner = fieldsOf(field.value);
  const x = readVectorComponent(inner, 501);
  const y = readVectorComponent(inner, 502);
  return {
    value: vec(x.value, y.value),
    state: field.value.length === 0 ? "empty" : "present",
    componentPresent: { x: x.present, y: y.present },
  };
}

function readVec3(fields) {
  const out = { x: 0, y: 0, z: 0 };
  for (const [key, no] of [["x", 1], ["y", 2], ["z", 3]]) {
    const field = pickField(fields, no, 5);
    if (field) out[key] = Buffer.from(field.value).readFloatLE(0);
  }
  return out;
}

/**
 * 解一个平台槽的 RectTransform。
 *
 * **"缺字段"的判据只有一条：字段标签不在。** 字段在但 payload 0 字节 = 写了 0（保留值）。
 * 这条区分是本次派生的全部要害：把"0 字节"当缺失，会把 .gil 里写好的
 * anchorMin=(0,0)+anchorMax=(1,1)+sizeDelta=(0,0) 判成"父容器没铺满"（假红）；
 * 把"标签不在"当 0，又会把真缺失洗成铺满（假绿）。二者必须分开记。
 * @returns {{rect:object|null, missing:string[], empty:string[], field508:object|null, parseable:boolean}}
 */
export function decodeRectTransform(buffer) {
  const fields = fieldsOf(buffer);
  if (!fields) return { rect: null, missing: [...RECT_FIELDS], empty: [], field508: null, parseable: false };
  const scaleField = pickField(fields, 501, 2);
  const scale = scaleField && scaleField.value.length ? readVec3(fieldsOf(scaleField.value)) : null;
  const read = {
    anchorMin: readVector2Field(fields, 502),
    anchorMax: readVector2Field(fields, 503),
    offset: readVector2Field(fields, 504),
    size: readVector2Field(fields, 505),
    pivot: readVector2Field(fields, 506),
  };
  const missing = [];
  const empty = [];
  for (const key of RECT_FIELDS) {
    if (read[key].state === "absent") missing.push(key);
    else if (read[key].state === "empty") empty.push(key);
  }
  const field508Field = pickField(fields, 508, 2);
  const field508 = field508Field && field508Field.value.length ? readVec3(fieldsOf(field508Field.value)) : null;
  const rect = {
    scale: scale ?? null,
    anchorMin: read.anchorMin.value,
    anchorMax: read.anchorMax.value,
    offset: read.offset.value,
    size: read.size.value,
    pivot: read.pivot.value,
  };
  return { rect, missing, empty, field508, parseable: true };
}

/** .gil 信封：20B 头 + payload + 4B 尾（head=0x326 / tail=0x679）。 */
export function readGilEnvelope(bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
  if (buffer.length < 24) throw new Error(".gil 太小（" + buffer.length + "B，最少 24B）");
  const head = buffer.readUInt32BE(8);
  const tail = buffer.readUInt32BE(buffer.length - 4);
  if (head !== 0x326 || tail !== 0x679) {
    throw new Error(".gil 头尾标记不符：head=0x" + head.toString(16) + " tail=0x" + tail.toString(16) + "（应为 0x326 / 0x679）");
  }
  return { payload: buffer.subarray(20, buffer.length - 4), bytes: buffer };
}

function unwrapGilInput(input) {
  if (input == null) return { bytes: null, path: null };
  if (Buffer.isBuffer(input)) return { bytes: input, path: null };
  if (input instanceof Uint8Array) return { bytes: Buffer.from(input), path: null };
  if (typeof input === "string") return { bytes: null, path: input };
  if (input.bytes) return { bytes: Buffer.isBuffer(input.bytes) ? input.bytes : Buffer.from(input.bytes), path: input.gilPath ?? null };
  if (input.gilPath) return { bytes: null, path: input.gilPath };
  return { bytes: null, path: null };
}

// ---------------------------------------------------------------------------
// 读 .gil → 控件字段表（输入 B）
// ---------------------------------------------------------------------------
function decodeTextConfig(buffer) {
  const fields = fieldsOf(buffer);
  if (!fields || !fields.length) return null;
  const textField = pickField(fields, 510, 2);
  const textInner = textField ? fieldsOf(textField.value) : null;
  const textBytes = textInner ? pickField(textInner, 501, 2) : null;
  const text = textBytes ? Buffer.from(textBytes.value).toString("utf8") : null;
  const color = pickField(fields, 504, 0);
  const fontSize = pickField(fields, 512, 0);
  const align = pickField(fields, 508, 0);
  const verticalAlign = pickField(fields, 509, 0);
  if (text === null && color === null && fontSize === null && align === null) return null;
  return {
    text,
    fontColor: color ? color.value >>> 0 : null,
    fontSize: fontSize ? fontSize.value : null,
    horizontalAlignment: align ? align.value : null,
    verticalAlignment: verticalAlign ? verticalAlign.value : null,
  };
}

function decodeImageSlot(buffer) {
  const fields = fieldsOf(buffer);
  if (!fields || !fields.length) return null;
  const color = pickField(fields, 502, 0);
  const assetId = pickField(fields, 503, 0);
  const imageType = pickField(fields, 504, 0);
  if (!color && !assetId && !imageType) return null;
  return {
    imageColor: color ? color.value >>> 0 : null,
    assetId: assetId ? assetId.value : null,
    imageType: imageType ? imageType.value : null,
  };
}

/**
 * 读 .gil 的控件字段表（**只读**，不改字节）。
 * @param {{gilPath?:string, bytes?:Buffer|Uint8Array}|string|Buffer} input
 * @returns {{ok:boolean, reason?:string, source:object|null, records:Map<number,object>, stats:object, warnings:string[]}}
 */
export function readGilControlFields(input) {
  const warnings = [];
  const records = new Map();
  const stats = {
    records: 0,
    recordsWithSlots: 0,
    recordsWithoutSlots: 0,
    duplicateIds: 0,
    slots: 0,
    slotsComplete: 0,
    slotsMissingField: 0,
    missingFieldCounts: { anchorMin: 0, anchorMax: 0, offset: 0, size: 0, pivot: 0 },
    /** 字段在但 payload 0 字节（= 写了 0）的槽数——不是缺陷，是 canonical 写法。 */
    slotsWithZeroVector: 0,
    zeroVectorFieldCounts: { anchorMin: 0, anchorMax: 0, offset: 0, size: 0, pivot: 0 },
    field508Records: 0,
    textConfigs: 0,
    imageSlots: 0,
  };
  const fail = (reason) => ({ ok: false, reason, source: null, records, stats, warnings });
  const unwrapped = unwrapGilInput(input);
  let bytes = unwrapped.bytes;
  let path = unwrapped.path;
  if (!bytes) {
    if (!path) return fail("需要 gilPath 或 bytes");
    if (!existsSync(path)) return fail(".gil 不存在：" + path);
    path = resolve(path);
    bytes = readFileSync(path);
  }
  let envelope;
  try {
    envelope = readGilEnvelope(bytes);
  } catch (error) {
    return fail(String(error?.message || error));
  }
  const top = parseFields(envelope.payload);
  if (!top) return fail("root 不是可解析的 wire message");
  const root9 = pickField(top, 9, 2);
  if (!root9) return fail("root 缺少 f9（root9 记录表）");
  const section = parseFields(root9.value);
  if (!section) return fail("root9 不是可解析的 wire message");

  for (const field of section) {
    if (field.no !== 502 || field.wire !== 2) continue;
    const content = parseFields(field.value);
    if (!content) continue;
    const guidField = pickField(content, 501, 0);
    if (!guidField) continue;
    const id = Number(guidField.value);
    stats.records += 1;
    if (records.has(id)) {
      stats.duplicateIds += 1;
      warnings.push("root9 里 guid " + id + " 重复出现（后一条覆盖前一条）");
    }
    const parentField = pickField(content, 504, 0);
    const childrenField = pickField(content, 503, 2);
    let name = null;
    const platforms = {};
    const missingByPlatform = {};
    const zeroVectorByPlatform = {};
    const field508Slots = [];
    let slotCount = 0;
    let text = null;
    let image = null;
    for (const data of content.filter((item) => item.no === 505 && item.wire === 2)) {
      const dataFields = parseFields(data.value);
      if (!dataFields) continue;
      const nameField = pickField(dataFields, 12, 2);
      if (nameField) {
        const nameInner = fieldsOf(nameField.value);
        const valueBytes = nameInner ? pickField(nameInner, 501, 2) : null;
        if (valueBytes) name = Buffer.from(valueBytes.value).toString("utf8");
      }
      const marker = pickField(dataFields, 502, 0);
      const componentType = marker ? Number(marker.value) : null;
      const detailsField = pickField(dataFields, 503, 2);
      const details = detailsField ? parseFields(detailsField.value) : null;
      if (!details) continue;
      // Data[] 是"一条组件一条"，必须按 f502 分派（宿主 ui/src/client-kinds.ts 的类型码）：
      //   84 = TextConfig（载荷在 Details.f75） · 96 = ImageSlotConfig（Details.f84）
      // 旧实现只认 f502=12，把 84/96 整条 continue ⇒ textConfigs/imageSlots 恒 0、
      // 派生全报 E_L2_DERIVE_CONTENT_MISSING（D-031 的读侧根因）。
      if (componentType === 84) {
        const textField = pickField(details, 75, 2) ?? pickField(details, 19, 2);
        if (textField) {
          const decoded = decodeTextConfig(textField.value);
          if (decoded) text = decoded;
        }
        continue;
      }
      if (componentType === 96) {
        const imageField = pickField(details, 84, 2) ?? pickField(details, 85, 2);
        if (imageField) {
          const decoded = decodeImageSlot(imageField.value);
          if (decoded) image = decoded;
        }
        continue;
      }
      // 其余 Data（名字 f502=15、未知组件）不参与派生；只有 f502=12 才是 RectTransform
      // （与宿主 ui/src/record.ts extractGeometry 同判据）。
      if (componentType !== 12) continue;
      const transformField = pickField(details, 13, 2);
      if (transformField) {
        const transformFields = parseFields(transformField.value);
        const multiField = transformFields ? pickField(transformFields, 12, 2) : null;
        const multiFields = multiField ? parseFields(multiField.value) : null;
        const slots = multiFields ? multiFields.filter((item) => item.no === 501 && item.wire === 2) : [];
        slotCount = Math.max(slotCount, slots.length);
        slots.forEach((slot, index) => {
          const slotFields = parseFields(slot.value);
          const platformField = slotFields ? pickField(slotFields, 501, 0) : null;
          const platformType = platformField ? Number(platformField.value) : index;
          const platformName = GIL_PLATFORM_ORDER[platformType] ?? "PLATFORM_" + platformType;
          const rectField = slotFields ? pickField(slotFields, 502, 2) : null;
          const decoded = decodeRectTransform(rectField?.value);
          platforms[platformName] = decoded.rect;
          missingByPlatform[platformName] = decoded.missing;
          zeroVectorByPlatform[platformName] = decoded.empty;
          if (decoded.field508) field508Slots.push({ platform: platformName, value: decoded.field508 });
          stats.slots += 1;
          if (decoded.empty.length) stats.slotsWithZeroVector += 1;
          for (const key of decoded.empty) stats.zeroVectorFieldCounts[key] = (stats.zeroVectorFieldCounts[key] || 0) + 1;
          if (decoded.missing.length === 0) stats.slotsComplete += 1;
          else {
            stats.slotsMissingField += 1;
            for (const key of decoded.missing) stats.missingFieldCounts[key] = (stats.missingFieldCounts[key] || 0) + 1;
          }
        });
      }
    }
    if (text) stats.textConfigs += 1;
    if (image) stats.imageSlots += 1;
    if (field508Slots.some((slot) => Math.abs(slot.value.x) + Math.abs(slot.value.y) + Math.abs(slot.value.z) > 1e-6)) {
      stats.field508Records += 1;
    }
    if (slotCount > 0) stats.recordsWithSlots += 1;
    else {
      stats.recordsWithoutSlots += 1;
      for (const platform of GIL_PLATFORM_ORDER) missingByPlatform[platform] = [...RECT_FIELDS];
    }
    const missingAll = RECT_FIELDS.filter((key) => GIL_PLATFORM_ORDER.every((platform) => (missingByPlatform[platform] ?? []).includes(key)));
    const missingAny = RECT_FIELDS.filter((key) => GIL_PLATFORM_ORDER.some((platform) => (missingByPlatform[platform] ?? []).includes(key)));
    records.set(id, {
      id,
      parent: parentField ? Number(parentField.value) : null,
      children: childrenField ? readPackedVarints(childrenField.value) : [],
      name,
      slotCount,
      platforms,
      missingByPlatform,
      zeroVectorByPlatform,
      field508: field508Slots.length ? field508Slots : null,
      text,
      image,
      missingAll,
      missingAny,
    });
  }
  const sha256 = createHash("sha256").update(envelope.bytes).digest("hex");
  return { ok: true, source: { path: path ? path : null, bytes: envelope.bytes.length, sha256 }, records, stats, warnings };
}

// ---------------------------------------------------------------------------
// 负例夹具用：wire 最小编码器 + 定点删字段（**只给测试/取证**，不是写库路径）
// ---------------------------------------------------------------------------
function encodeVarint(value) {
  const out = [];
  let n = Math.max(0, Math.floor(value));
  do {
    let byte = n & 0x7f;
    n = Math.floor(n / 128);
    if (n > 0) byte |= 0x80;
    out.push(byte);
  } while (n > 0);
  return Buffer.from(out);
}

function encodeTag(no, wire) {
  return encodeVarint((no << 3) | wire);
}

/** 把 [{no, wire, value}] 编回 message 字节（只支持 0/2/5 三种 wire，够本模块用）。 */
export function encodeWireMessage(fields) {
  const parts = [];
  for (const field of fields) {
    if (field.wire === 0) {
      parts.push(encodeTag(field.no, 0), encodeVarint(Number(field.value) || 0));
    } else if (field.wire === 2) {
      const value = Buffer.isBuffer(field.value) ? field.value : Buffer.from(field.value ?? []);
      parts.push(encodeTag(field.no, 2), encodeVarint(value.length), value);
    } else if (field.wire === 5) {
      const value = Buffer.isBuffer(field.value) ? field.value : Buffer.from(field.value ?? []);
      parts.push(encodeTag(field.no, 5), value);
    } else {
      throw new Error("encodeWireMessage 不支持的 wire：" + field.wire);
    }
  }
  return Buffer.concat(parts);
}

function rebuildGil(envelopeBytes, payload) {
  const head = Buffer.from(envelopeBytes.subarray(0, 20));
  head.writeUInt32BE(24 + payload.length - 4, 0);
  head.writeUInt32BE(payload.length, 16);
  const tail = Buffer.from(envelopeBytes.subarray(envelopeBytes.length - 4));
  return Buffer.concat([head, payload, tail]);
}

const RECT_FIELD_NO = Object.freeze({ anchorMin: 502, anchorMax: 503, offset: 504, size: 505, pivot: 506 });

/**
 * 从 .gil 副本里删掉某个记录某个平台槽的 RectTransform 字段**标签**（= 真正的"缺字段"）。
 * 用来构造负例：wire 里"写了 0"是长度 0 的字段，"没写"是标签不存在——只有后者才该被判红。
 * @param {{bytes:Buffer, recordId:number, field:string, slot?:number}} options
 * @returns {{ok:boolean, bytes?:Buffer, reason?:string, removed?:number}}
 */
export function stripRectField({ bytes, recordId, field, slot = 0 }) {
  const no = RECT_FIELD_NO[field];
  if (!no) return { ok: false, reason: "field 只能是 " + Object.keys(RECT_FIELD_NO).join("/") };
  const envelope = readGilEnvelope(bytes);
  const top = parseFields(envelope.payload);
  if (!top) return { ok: false, reason: "root 不可解析" };
  const root9 = pickField(top, 9, 2);
  if (!root9) return { ok: false, reason: "缺 f9" };
  const section = parseFields(root9.value);
  if (!section) return { ok: false, reason: "root9 不可解析" };
  let removed = 0;
  let touched = false;
  const nextSection = section.map((entry) => {
    if (entry.no !== 502 || entry.wire !== 2) return entry;
    const content = parseFields(entry.value);
    if (!content) return entry;
    const guid = pickField(content, 501, 0);
    if (!guid || Number(guid.value) !== Number(recordId)) return entry;
    touched = true;
    const nextContent = content.map((field505) => {
      if (field505.no !== 505 || field505.wire !== 2) return field505;
      const dataFields = parseFields(field505.value);
      if (!dataFields) return field505;
      const marker = pickField(dataFields, 502, 0);
      if (!marker || marker.value !== 12) return field505;
      const detailsField = pickField(dataFields, 503, 2);
      const details = detailsField ? parseFields(detailsField.value) : null;
      if (!details) return field505;
      const transformField = pickField(details, 13, 2);
      const transform = transformField ? parseFields(transformField.value) : null;
      if (!transform) return field505;
      const multiField = pickField(transform, 12, 2);
      const multi = multiField ? parseFields(multiField.value) : null;
      if (!multi) return field505;
      const slots = multi.filter((item) => item.no === 501 && item.wire === 2);
      if (!slots.length) return field505;
      const slotsNext = multi.map((item) => {
        if (item.no !== 501 || item.wire !== 2) return item;
        if (slots.indexOf(item) !== slot) return item;
        const slotFields = parseFields(item.value);
        if (!slotFields) return item;
        const nextSlot = slotFields.map((rectFieldEntry) => {
          if (rectFieldEntry.no !== 502 || rectFieldEntry.wire !== 2) return rectFieldEntry;
          const rectFields = parseFields(rectFieldEntry.value);
          if (!rectFields) return rectFieldEntry;
          const kept = rectFields.filter((inner) => {
            if (inner.no === no) {
              removed += 1;
              return false;
            }
            return true;
          });
          return { no: 502, wire: 2, value: encodeWireMessage(kept) };
        });
        return { no: 501, wire: 2, value: encodeWireMessage(nextSlot) };
      });
      const nextTransform = transform.map((item) =>
        item.no === 12 && item.wire === 2 ? { no: 12, wire: 2, value: encodeWireMessage(slotsNext) } : item,
      );
      const nextDetails = details.map((item) =>
        item.no === 13 && item.wire === 2 ? { no: 13, wire: 2, value: encodeWireMessage(nextTransform) } : item,
      );
      const nextData = dataFields.map((item) =>
        item.no === 503 && item.wire === 2 ? { no: 503, wire: 2, value: encodeWireMessage(nextDetails) } : item,
      );
      return { no: 505, wire: 2, value: encodeWireMessage(nextData) };
    });
    return { no: 502, wire: 2, value: encodeWireMessage(nextContent) };
  });
  if (!touched) return { ok: false, reason: "记录 " + recordId + " 不在 root9 里" };
  if (!removed) return { ok: false, reason: "记录 " + recordId + " 槽 " + slot + " 里没有字段 " + field + "（标签本来就不在）" };
  const nextTop = top.map((item) => (item.no === 9 && item.wire === 2 ? { no: 9, wire: 2, value: encodeWireMessage(nextSection) } : item));
  const payload = encodeWireMessage(nextTop);
  return { ok: true, bytes: rebuildGil(envelope.bytes, payload), removed, reason: null };
}

// ---------------------------------------------------------------------------
// tree JSON → 控件树（输入 A）
// ---------------------------------------------------------------------------
/** 把 assets:ui list --tree 的 JSON 拍平（前序；children 保持原顺序）。 */
export function flattenGilTree(gilTreeJson) {
  const roots = asArray(gilTreeJson?.tree).filter((node) => node && typeof node === "object");
  const flat = [];
  const walk = (node, parentId, depth) => {
    if (!node || typeof node !== "object") return;
    const id = Number(node.id);
    const childIds = [];
    const entry = {
      id,
      kind: String(node.kind ?? ""),
      name: String(node.name ?? ""),
      path: String(node.path ?? ""),
      role: node.role ?? null,
      geometry: node.geometry && typeof node.geometry === "object" ? node.geometry : null,
      props: node.props && typeof node.props === "object" ? node.props : {},
      parentId: parentId ?? null,
      depth,
      childIds,
    };
    flat.push(entry);
    for (const child of asArray(node.children)) {
      if (!child || typeof child !== "object") continue;
      childIds.push(Number(child.id));
      walk(child, id, depth + 1);
    }
  };
  for (const root of roots) walk(root, null, 0);
  return flat;
}

/** 客户端控件根：自身是客户端控件、但父不是客户端控件的节点（或显式 rootIds）。 */
export function selectControlRoots(flatNodes, { rootIds = null } = {}) {
  const byId = new Map(flatNodes.map((node) => [node.id, node]));
  if (Array.isArray(rootIds) && rootIds.length) {
    return rootIds.map((id) => byId.get(Number(id))).filter(Boolean);
  }
  const isControl = (node) => Boolean(node) && CONTROL_KINDS.has(node.kind);
  return flatNodes.filter((node) => isControl(node) && !isControl(byId.get(node.parentId)));
}

// ---------------------------------------------------------------------------
// 派生模型（纯函数：不碰模拟器、不碰磁盘）
// ---------------------------------------------------------------------------
function wireDefault() {
  // 'wire-default'：空 wire 字段解成 protobuf 默认 0。
  // **不是** 0.5（旧适配器行为）、**不是** stretch——因此缺字段的容器不会被伪造铺满。
  return vec(0, 0);
}

function derivePlatformTransform(record, platform, missingPolicy, issues, context) {
  const rect = record?.platforms?.[platform] ?? null;
  const missing = (record?.missingByPlatform?.[platform] ?? [...RECT_FIELDS]).slice();
  if (missing.length) {
    issues.push({
      code: DERIVE_CODES.FIELD_MISSING,
      severity: missingPolicy === "wire-default" ? ISSUE_SEVERITY.WARN : ISSUE_SEVERITY.ERROR,
      id: context.id,
      kind: context.kind,
      field: missing.join(","),
      platform,
      detail:
        "控件 " + context.id + "（" + context.kind + "）的 " + platform + " 槽缺 " + missing.join("/") +
        "（.gil 里这些 wire 段长度为 0）；" +
        (missingPolicy === "wire-default" ? "按 wire 默认 0 派生（并标记未铺满/未定位）" : "拒绝派生（missingPolicy=error）"),
    });
  }
  const rejected = missing.length > 0 && missingPolicy !== "wire-default";
  if (rejected) return { slot: null, missing };
  const pick = (key, fallback) => {
    const value = rect?.[key];
    if (value && isFiniteNumber(value.x) && isFiniteNumber(value.y)) return vec(value.x, value.y);
    return fallback();
  };
  const slot = {
    scale: rect?.scale ?? { x: 1, y: 1, z: 1 },
    // rotation 不从 .gil 派：f508 未解释（可能是 rotationZ），应用它等于编造。
    rotation: { x: 0, y: 0, z: 0 },
    anchorMin: pick("anchorMin", wireDefault),
    anchorMax: pick("anchorMax", wireDefault),
    offset: pick("offset", wireDefault),
    size: pick("size", wireDefault),
    pivot: pick("pivot", () => vec(0, 0)),
  };
  return { slot, missing };
}

function deriveTransformMap(record, missingPolicy, issues, context) {
  const filled = {};
  const missingByPlatform = {};
  for (const platform of GIL_PLATFORM_ORDER) {
    const derived = derivePlatformTransform(record, platform, missingPolicy, issues, context);
    // 缺字段的平台**也要**记进 missingByPlatform：铺满判据要靠它区分
    // "读到了 0" 与 "没读到（wire 里标签不在）"，漏记会让缺字段的槽被当成合法值。
    missingByPlatform[platform] = derived.missing;
    if (!derived.slot) continue;
    filled[platform] = derived.slot;
  }
  if (!Object.keys(filled).length) return { transformByPlatform: null, missingByPlatform };
  return { transformByPlatform: filled, missingByPlatform };
}

/**
 * 容器是否"已证明铺满"：每平台 anchorMin=(0,0)、anchorMax=(1,1)、sizeDelta=(0,0)。
 *
 * **proven 与 matches 必须分开**（这是本判据的要害）：missingPolicy='wire-default' 时
 * 缺失字段会解成 0，而 anchorMin=0 恰好让"铺满"公式成立 —— 如果只看值，缺字段的容器
 * 就会被 wire 默认值伪造成"已铺满"，正是 ADR-0016 要杀掉的那种假绿。
 * 所以：某平台只要有任一字段是 missing（不是从 .gil 读出来的），该平台 proven=false ⇒ 整容器 fill.ok=false。
 */
export function evaluateFill(transformByPlatform, missingByPlatform = null) {
  const perPlatform = {};
  for (const platform of GIL_PLATFORM_ORDER) {
    const slot = transformByPlatform?.[platform];
    const missing = Array.isArray(missingByPlatform?.[platform]) ? missingByPlatform[platform] : [];
    const matches = Boolean(
      slot && sameVec(slot.anchorMin, { x: 0, y: 0 }) && sameVec(slot.anchorMax, { x: 1, y: 1 }) && sameVec(slot.size, { x: 0, y: 0 }),
    );
    perPlatform[platform] = { ok: Boolean(slot) && missing.length === 0 && matches, proven: missing.length === 0, matches, missing };
  }
  const values = Object.values(perPlatform);
  const ok = values.length > 0 && values.every((entry) => entry.ok);
  return {
    ok,
    perPlatform,
    rule: FILL_RULE,
    unprovenFields: [...new Set(values.flatMap((entry) => entry.missing))].sort(),
  };
}

/**
 * 派生模型（纯函数）。输入 A = assets:ui list --tree JSON；输入 B = readGilControlFields 结果。
 * @param {{gilTreeJson:object, controlFields:object|Map<number,object>, rootIds?:number[],
 *          missingPolicy?:"error"|"wire-default", maxDepth?:number, warnOnContentMissing?:boolean}} options
 * @returns {{ok:boolean, issues:Array<{code:string,severity:string,id:number|null,detail:string}>,
 *            nodes:Array, roots:number[], stats:object, fillSatisfied:boolean}}
 */
export function deriveLayoutModel({
  gilTreeJson,
  controlFields,
  rootIds = null,
  missingPolicy = "error",
  maxDepth = 64,
  warnOnContentMissing = false,
} = {}) {
  const issues = [];
  const badInput = (detail) => ({ ok: false, issues: [{ code: DERIVE_CODES.BAD_INPUT, severity: ISSUE_SEVERITY.ERROR, id: null, detail }], nodes: [], roots: [], stats: {}, fillSatisfied: false });
  if (missingPolicy !== "error" && missingPolicy !== "wire-default") return badInput("missingPolicy 非法：" + missingPolicy);
  const records = controlFields instanceof Map ? controlFields : controlFields?.records instanceof Map ? controlFields.records : new Map();
  const flatNodes = flattenGilTree(gilTreeJson);
  if (!flatNodes.length) return badInput("tree JSON 里没有可派生节点（tree[] 为空）");
  const byId = new Map(flatNodes.map((node) => [node.id, node]));
  const treeControls = flatNodes.filter((node) => CONTROL_KINDS.has(node.kind));
  const unsupported = flatNodes.filter((node) => !CONTROL_KINDS.has(node.kind));
  const controlRoots = selectControlRoots(flatNodes, { rootIds });
  if (!controlRoots.length) {
    return {
      ok: false,
      issues: [{ code: DERIVE_CODES.NO_ROOT, severity: ISSUE_SEVERITY.ERROR, id: null, detail: "没有客户端控件根（rootIds 未命中，或 tree 里没有 client-* 节点）" }],
      nodes: [],
      roots: [],
      stats: { treeNodes: flatNodes.length, treeControls: treeControls.length, derived: 0 },
      fillSatisfied: false,
    };
  }
  if (controlRoots.length > 1) {
    issues.push({
      code: DERIVE_CODES.MULTI_ROOT,
      severity: ISSUE_SEVERITY.WARN,
      id: null,
      detail:
        "有 " + controlRoots.length + " 个客户端控件根（" + controlRoots.map((node) => node.id).join("、") +
        "）；模拟器 playStart 只编译 server-container 的第一个 container 子节点，其余不会上屏（模拟器限制，不是 .gil 的问题）",
    });
  }
  for (const node of unsupported) {
    issues.push({
      code: DERIVE_CODES.KIND_UNSUPPORTED,
      severity: ISSUE_SEVERITY.WARN,
      id: node.id,
      kind: node.kind,
      detail: "kind=" + node.kind + "（" + node.name + "）不在 11 类客户端控件内，未派生",
    });
  }

  const nodes = [];
  const skipped = [];
  const fill = { containers: 0, satisfied: 0, unsatisfied: [], unsatisfiedRoots: [] };
  const walk = (treeNode, parentDerivedId, depth) => {
    if (depth > maxDepth) {
      issues.push({ code: DERIVE_CODES.BAD_INPUT, severity: ISSUE_SEVERITY.ERROR, id: treeNode.id, detail: "派生深度超过 " + maxDepth + "，已截断" });
      return null;
    }
    const simKind = SIM_KIND_BY_GIL_KIND[treeNode.kind];
    if (!simKind) return null;
    const record = records.get(treeNode.id) ?? null;
    if (!record) {
      issues.push({
        code: DERIVE_CODES.FIELD_MISSING,
        severity: ISSUE_SEVERITY.ERROR,
        id: treeNode.id,
        kind: treeNode.kind,
        field: "record",
        detail: "控件 " + treeNode.id + "（" + treeNode.kind + "）在 .gil 字段表里没有记录：几何/内容全缺，无法派生",
      });
      skipped.push({ id: treeNode.id, kind: treeNode.kind, reason: "no-record" });
      return null;
    }
    const derived = deriveTransformMap(record, missingPolicy, issues, { id: treeNode.id, kind: treeNode.kind });
    if (!derived.transformByPlatform) {
      skipped.push({ id: treeNode.id, kind: treeNode.kind, reason: "missing-fields" });
      return null;
    }
    const isContainer = CONTAINER_KINDS.has(treeNode.kind);
    const fillResult = isContainer ? evaluateFill(derived.transformByPlatform, derived.missingByPlatform) : null;
    if (isContainer) {
      const isRootContainer = parentDerivedId === null;
      fill.containers += 1;
      if (fillResult.ok) fill.satisfied += 1;
      else {
        fill.unsatisfied.push(treeNode.id);
        if (isRootContainer) fill.unsatisfiedRoots.push(treeNode.id);
        // 只有"布局根容器"必须铺满（父容器未铺满 ⇒ 子控件整片跑出画布）；
        // 嵌套的固定尺寸容器（如 shapefit 800×600 面板）不铺满是正常形态，
        // 但字段真缺（标签不在）时仍然是 error——那才是"无法证明"。
        const hard = isRootContainer || fillResult.unprovenFields.length > 0;
        issues.push({
          code: DERIVE_CODES.FILL_UNSATISFIED,
          severity: hard ? ISSUE_SEVERITY.ERROR : ISSUE_SEVERITY.WARN,
          id: treeNode.id,
          kind: treeNode.kind,
          root: isRootContainer,
          field: fillResult.unprovenFields.join(",") || null,
          detail:
            (isRootContainer ? "布局根容器 " : "容器 ") + treeNode.id + "（" + treeNode.name + "）" +
            (fillResult.unprovenFields.length ? "无法证明铺满" : "不是铺满形态") + "：规则 " + FILL_RULE +
            "；缺字段[" + (fillResult.unprovenFields.join(",") || "无") + "]，逐平台 " +
            JSON.stringify(fillResult.perPlatform) +
            (fillResult.unprovenFields.length ? "（.gil 缺字段 ⇒ 引擎侧用 C++ 默认值，子控件相对非铺满父容器铺开）" : ""),
        });
      }
    }
    const props = {};
    let contentAbsent = null;
    if (simKind === "textbox" || simKind === "textwindow") {
      if (record.text?.text != null) props.text = record.text.text;
      else if (record.text == null) contentAbsent = ["text", "fontColor"];
      if (record.text?.fontColor != null) props.fontColor = record.text.fontColor;
      if (record.text?.fontSize != null) props.fontSize = record.text.fontSize;
    }
    if (simKind === "image") {
      if (record.image?.imageColor != null) props.imageColor = record.image.imageColor;
      if (record.image?.assetId != null) props.imageId = record.image.assetId;
      if (record.image?.imageType != null) {
        const saveImageType = SAVE_IMAGE_TYPE_BY_WIRE[record.image.imageType];
        if (saveImageType) props.imageType = saveImageType;
        else {
          // 模拟器 image 节点只收 'Basic'/'Stretch'（studio/ui/authoring.js：其它值置 null）。
          // 未知枚举不猜也不静默：报 warn，wire 原值仍保留在 node.image 里供取证。
          issues.push({
            code: DERIVE_CODES.IMAGE_TYPE_UNKNOWN,
            severity: ISSUE_SEVERITY.WARN,
            id: treeNode.id,
            kind: treeNode.kind,
            field: "imageType",
            detail:
              "控件 " + treeNode.id + "（" + treeNode.name + "）的 .gil imageType=" + record.image.imageType +
              " 没有模拟器对应值（studio 只认 Basic/Stretch），派生产物不写 imageType（保存后为 null）",
          });
        }
      }
      if (record.image == null) contentAbsent = ["imageColor", "imageId", "imageType"];
    }
    if (contentAbsent) {
      issues.push({
        code: DERIVE_CODES.CONTENT_MISSING,
        severity: warnOnContentMissing ? ISSUE_SEVERITY.WARN : ISSUE_SEVERITY.ERROR,
        id: treeNode.id,
        kind: treeNode.kind,
        field: contentAbsent.join(","),
        detail:
          "控件 " + treeNode.id + "（" + treeNode.name + "/" + treeNode.kind + "）在 .gil 里没有 " +
          contentAbsent.join("/") + " 字段 ⇒ 派生产物不写这些属性（引擎侧显示默认值/白图）",
      });
    }
    const node = {
      id: String(treeNode.id),
      gilId: treeNode.id,
      name: treeNode.name || String(treeNode.id),
      kind: simKind,
      gilKind: treeNode.kind,
      parentId: parentDerivedId,
      transformByPlatform: derived.transformByPlatform,
      props,
      fill: fillResult,
      missing: record.missingAny.slice(),
      missingByPlatform: derived.missingByPlatform,
      text: record.text,
      image: record.image,
      children: [],
    };
    nodes.push(node);
    for (const childId of treeNode.childIds) {
      const childTreeNode = byId.get(childId);
      if (!childTreeNode) continue;
      const childNode = walk(childTreeNode, node.id, depth + 1);
      if (childNode) node.children.push(childNode.id);
    }
    return node;
  };
  for (const controlRoot of controlRoots) walk(controlRoot, null, 0);

  // 派生作用域内的客户端控件数（rootIds 收窄时只数该子树）——判据"派生节点数 == .gil 回读控件数"用它。
  const scopedIds = new Set();
  const collectScope = (node) => {
    if (!node) return;
    if (CONTROL_KINDS.has(node.kind)) scopedIds.add(node.id);
    for (const childId of node.childIds) collectScope(byId.get(childId));
  };
  for (const controlRoot of controlRoots) collectScope(controlRoot);
  const stats = {
    treeNodes: flatNodes.length,
    treeControls: treeControls.length,
    scopedControls: scopedIds.size,
    treeUnsupported: unsupported.length,
    derived: nodes.length,
    skipped: skipped.length,
    controlRoots: controlRoots.length,
    byKind: nodes.reduce((acc, node) => {
      acc[node.kind] = (acc[node.kind] || 0) + 1;
      return acc;
    }, {}),
    missingFieldNodes: nodes.filter((node) => node.missing.length > 0).length,
    missingFieldByKey: Object.fromEntries(RECT_FIELDS.map((key) => [key, nodes.filter((node) => node.missing.includes(key)).length])),
    containers: fill.containers,
    containersFilled: fill.satisfied,
    containersUnfilled: fill.unsatisfied,
    rootContainersUnfilled: fill.unsatisfiedRoots,
    contentMissingNodes: issues.filter((issue) => issue.code === DERIVE_CODES.CONTENT_MISSING).length,
    field508UnusedRecords: [...records.values()].filter((record) =>
      record.field508?.some((slot) => Math.abs(slot.value.x) + Math.abs(slot.value.y) + Math.abs(slot.value.z) > 1e-6),
    ).length,
  };
  if (scopedIds.size !== nodes.length) {
    issues.push({
      code: DERIVE_CODES.COUNT_MISMATCH,
      severity: ISSUE_SEVERITY.ERROR,
      id: null,
      detail:
        "派生节点数 " + nodes.length + " ≠ 派生作用域内控件数 " + scopedIds.size +
        "（差 " + (scopedIds.size - nodes.length) + " 个；skipped=" + skipped.length + "）。" +
        "数量必须一一对应，否则就是" + "少画/多画" + "在静默发生",
    });
  }
  const errors = issues.filter((issue) => issue.severity === ISSUE_SEVERITY.ERROR);
  return {
    ok: nodes.length > 0 && errors.length === 0,
    issues,
    nodes,
    roots: controlRoots.map((node) => node.id),
    rootNodeIds: nodes.filter((node) => node.parentId === null).map((node) => node.id),
    stats,
    // 判据只对"布局根容器"下结论：嵌套固定尺寸容器不铺满是合法形态。
    fillSatisfied: fill.unsatisfiedRoots.length === 0 && stats.containers > 0,
    missingPolicy,
    skipped,
  };
}

// ---------------------------------------------------------------------------
// 派生模型 → 模拟器存档（复用模拟器自己的 studio API，不手写 save schema）
// ---------------------------------------------------------------------------
async function loadStudioApi({ root } = {}) {
  const session = await import("./session.mjs");
  const sim = session.resolveSimulator({ root });
  if (!sim.found) return { ok: false, reason: "未找到模拟器（顺序：参数 root → QXQY_SIM_ROOT → " + session.RECORDED_SIM_ROOT + "）" };
  const { pathToFileURL } = await import("node:url");
  const { join } = await import("node:path");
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
    : [...GIL_PLATFORM_ORDER];
  return {
    ok: true,
    root: sim.root,
    createStudio: studioModule.createStudio,
    createNode: authoringModule.createNode,
    resetIdSeq: typeof authoringModule.resetIdSeq === "function" ? authoringModule.resetIdSeq : () => {},
    PLATFORMS: platforms,
    LAYOUT_SCHEMA_VERSION: constantsModule.LAYOUT_SCHEMA_VERSION ?? 2,
  };
}

/**
 * 派生模型的 transformByPlatform → 落进模拟器存档的 transformByPlatform（save 每个平台槽的形状）。
 * 这个函数是"字段 → save 节点"映射的唯一出口：导出它，单测才能在不启模拟器的情况下断言 save 槽。
 */
export function toSaveTransformSlots(transformByPlatform, platforms = GIL_PLATFORM_ORDER) {
  const out = {};
  const fallbackPlatform = GIL_PLATFORM_ORDER.find((platform) => transformByPlatform[platform]) ?? null;
  for (const platform of platforms) {
    const slot = transformByPlatform[platform] ?? (fallbackPlatform ? transformByPlatform[fallbackPlatform] : null);
    if (!slot) continue;
    out[platform] = {
      scale: slot.scale ?? { x: 1, y: 1, z: 1 },
      rotation: slot.rotation ?? { x: 0, y: 0, z: 0 },
      anchorMin: slot.anchorMin,
      anchorMax: slot.anchorMax,
      offset: slot.offset,
      size: slot.size,
      pivot: slot.pivot,
    };
  }
  return out;
}

/**
 * .gil → 模拟器存档。**异步**（要动态 import 模拟器 studio 模块）；纯派生部分见 deriveLayoutModel。
 *
 * @param {{gilTreeJson:object, controlFields:object|Map, outPath:string, canvasId?:string,
 *          rootIds?:number[], missingPolicy?:"error"|"wire-default", name?:string,
 *          scripts?:Array<{controlId:string,path:string,source:string}>, root?:string,
 *          allowDeriveErrors?:boolean}} options
 *   allowDeriveErrors=true 时：即使派生有 error 级 issues 也照实体化落盘（用于取证"看它会画成什么样"），
 *   返回值里 ok 仍反映派生判据（deriveOk），不把"落盘成功"说成"派生通过"。
 */
export async function buildSimulatorSaveFromGil({
  gilTreeJson,
  controlFields,
  outPath,
  canvasId = "pc-16-9",
  rootIds = null,
  missingPolicy = "error",
  name,
  scripts = [],
  root,
  allowDeriveErrors = false,
} = {}) {
  const warnings = [];
  if (!outPath) return { ok: false, reason: "outPath 缺失", warnings };
  const model = deriveLayoutModel({ gilTreeJson, controlFields, rootIds, missingPolicy });
  if (!model.nodes.length) {
    return { ok: false, reason: "派生模型为空（没有可派生的客户端控件）", warnings, issues: model.issues, model, deriveOk: false };
  }
  if (!model.ok && !allowDeriveErrors) {
    return { ok: false, reason: "派生拒绝：派生判据为红（" + model.issues.filter((issue) => issue.severity === "error").length + " 条 error issue）", warnings, issues: model.issues, model, deriveOk: false };
  }
  let api;
  try {
    api = await loadStudioApi({ root });
  } catch (error) {
    return { ok: false, reason: "加载模拟器 studio 模块失败：" + String(error?.message || error), warnings, issues: model.issues, model, deriveOk: model.ok };
  }
  if (!api.ok) return { ok: false, reason: api.reason, warnings, issues: model.issues, model, deriveOk: model.ok };
  const platforms = api.PLATFORMS;
  const failed = [];
  const createOne = (item) => {
    const extras = { id: item.id, name: item.name, transformByPlatform: toSaveTransformSlots(item.transformByPlatform, platforms), ...item.props };
    try {
      return api.createNode(item.kind, extras);
    } catch (error) {
      failed.push({ id: item.id, kind: item.kind, reason: String(error?.message || error) });
      warnings.push("控件 " + item.id + "（" + item.kind + "）createNode 失败：" + String(error?.message || error));
      return null;
    }
  };
  const nodeIndex = new Map(model.nodes.map((item) => [item.id, item]));
  const build = (item) => {
    const node = createOne(item);
    if (!node) return null;
    for (const childId of item.children) {
      const child = nodeIndex.get(childId);
      if (!child) continue;
      const childNode = build(child);
      if (childNode) node.children.push(childNode);
    }
    return node;
  };
  try {
    api.resetIdSeq(1);
    // 模拟器存档的宿主根（studio 必需）；**不是**给 .gil 控件补的 stretch 布局根。
    const serverRoot = api.createNode("server-container", { id: "sc1", name: "客户端控件容器" });
    const rootItems = model.nodes.filter((item) => item.parentId === null);
    for (const rootItem of rootItems) {
      const node = build(rootItem);
      if (node) serverRoot.children.push(node);
    }
    if (!serverRoot.children.length) {
      return { ok: false, reason: "没有任何根控件能建成模拟器节点", warnings, issues: model.issues, model, deriveOk: model.ok };
    }
    const saveName = String(name || "从 .gil 派生（" + String(controlFields?.source?.sha256 ?? "inline").slice(0, 12) + "）");
    const seed = {
      layoutSchemaVersion: api.LAYOUT_SCHEMA_VERSION,
      version: 1,
      meta: { name: saveName, assetType: "server-control-template", sourceFormat: "derived-from-gil", sourceFile: "" },
      canvasId,
      selectedId: serverRoot.children[0].id,
      root: serverRoot,
    };
    const studio = api.createStudio(seed);
    let attached = 0;
    for (const script of asArray(scripts)) {
      try {
        studio.patch({
          op: "addScript",
          path: String(script.path ?? "derived.lua"),
          source: String(script.source ?? ""),
          controlId: String(script.controlId),
          controlAsset: "server-control-template",
        });
        attached += 1;
      } catch (error) {
        warnings.push("挂载脚本失败（controlId=" + script.controlId + "）：" + String(error?.message || error));
      }
    }
    const archive = studio.archiveData();
    if (archive?.format !== "qxqy-simulator-save" || archive?.version !== 4) {
      return { ok: false, reason: "archiveData 格式不符合预期：format=" + archive?.format + " version=" + archive?.version, warnings, issues: model.issues, model, deriveOk: model.ok };
    }
    const text = JSON.stringify(archive, null, 2) + "\n";
    const resolvedPath = resolve(outPath);
    mkdirSync(dirname(resolvedPath), { recursive: true });
    writeFileSync(resolvedPath, text, "utf8");
    const bytes = Buffer.from(text, "utf8");
    return {
      ok: true,
      deriveOk: model.ok,
      path: String(outPath),
      resolvedPath,
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      format: archive.format,
      version: archive.version,
      canvasId,
      simulatedRoot: "server-container(sc1)",
      layoutRoots: rootItems.map((item) => item.id),
      nodes: model.nodes.length,
      scripts: attached,
      buildFailures: failed,
      warnings,
      issues: model.issues,
      stats: model.stats,
      fillSatisfied: model.fillSatisfied,
      model,
    };
  } catch (error) {
    return { ok: false, reason: "buildSimulatorSaveFromGil 失败：" + String(error?.message || error), warnings, issues: model.issues, model, deriveOk: model.ok };
  }
}

/** 一句话读数（只说数，不自称通过）。 */
export function summarizeDerive(result) {
  if (!result?.nodes) return "派生失败：" + (result?.reason ?? "unknown");
  const stats = result.stats ?? {};
  return (
    "派生 " + result.nodes + " 节点 / 容器 " + (stats.containers ?? 0) + "（可证明铺满 " + (stats.containersFilled ?? 0) + "）" +
    " / 缺字段节点 " + (stats.missingFieldNodes ?? 0) + " / error issues " +
    (result.issues ?? []).filter((issue) => issue.severity === "error").length +
    " / fillSatisfied=" + result.fillSatisfied
  );
}

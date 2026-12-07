/**
 * qianxing/ui/gilfields.mjs — .gil 客户端控件字段读写层（ADR-0016：.gil 唯一真源）
 *
 * 为什么要有这一层：宿主 CLI 的 assets:ui update 只有 --name/--text/--content/--position/
 * --size/--color/--font-size/--align/--asset，**没有 anchor/sizeDelta/anchoredPosition 的读写面**
 * （L2-REDO-PLAN §4.1）。容器默认不铺满、文本/素材默认值也改不了 ⇒ 引擎侧字段只能直写。
 *
 * 字段位置（与 D68 / 宿主 ui/src/record.ts extractGeometry 逐字对齐，2026-12-07 实测）：
 *   root9 → f502 记录 → f501=guid / f504=parent / f503=packed children / f505=Data[]
 *   其中 f502=12 的 Data 是 RectTransform：
 *     Data.f503(Details) → f13(Transform) → f12(MultiPlatform) → f501[] = 4 个平台槽
 *       （platformType 缺省=0；宿主 PLATFORM_INDEX: KEYBOARD=0/TOUCHSCREEN=1/CONSOLE=2/MOBILE=3）
 *     每槽 f502 = RectTransform 数值：f501 scale(3×f32) · f502 anchorMin · f503 anchorMax ·
 *       f504 offset/anchoredPosition · f505 size/sizeDelta · f506 pivot · f508 rotation
 *   注意 Data 层还有个 f11(Transform) 是空壳（f12 长度 0、f501=2），真数据只在 Data.f503.f13。
 *   pair = {501: f32 x, 502: f32 y}；空消息 = (0,0)（编辑器把 0 编码成空消息，见参照容器 1073742503）。
 *
 * 客户端控件（宿主 ui/src/client-kinds.ts 判别表）：
 *   f505.f502 = 15 名字 · 86 客户端标记 · 12 RectTransform · 83 通用槽（f74 脚本挂载）
 *   84 client-textbox · 96 client-image(+97 imageConfig) · 91 client-container-node
 *   23+82 = client-container（容器组）
 *   client-textbox 文本/字号/颜色在 Data(502=84).f503 → 75：510{501:文本} / 512 字号 / 504 颜色
 *     （512 的依据：tetris 参照图 1073741834 里同一控件 512=64/34/22 与设计字号、框高判据
 *       h≥1.45×fs+4 逐条对得上；donor 默认 20。见 test 与 evidence 里的实测表。）
 *   client-image 颜色/素材在 Data(502=96).f503 → 84：502 ARGB / 503 assetId / 504 imageType
 *
 * 写入为什么要 roundtrip 断言：qax-diff 的 parseFields 不保留字段偏移，本模块用 parse→emit 重建。
 * 实测 1073741834/1852/1883 三张图 96/1087/260 条记录逐条 emit(parseFields(x)) === x（规范编码）。
 * 每条要改的记录在改前先断言一次，不相等就 fail-closed（E_GIL_ROUNDTRIP）——「没点名的字段
 * 一个字节都不动」靠断言保证，不靠信念。
 *
 * 纯函数 + IO 分离：readControlFields / writeControlFields 只吃 Buffer；文件读写与宿主调用在
 * gilpatch.mjs。零依赖：只用 node:builtin + 套件 vendor 的 qax-diff（解析器只有一套）。
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { parseFields, readVarint } from "../tools/vendor/qax-diff.mjs";

export const GILFIELDS_VERSION = 1;

/** 20B 头 + payload + 4B 尾（与 shapefit/import.mjs、qax-diff readGil 同口径） */
export const GIL_HEADER_BYTES = 20;
export const GIL_TAIL_BYTES = 4;
const GIL_HEAD_MAGIC = 0x0326;
const GIL_HEAD_KIND = 2;
const GIL_TAIL_MAGIC = 0x0679;

/** 编辑器布局基准画布（L2 契约：pc-16-9 = 1600×900，不是 1280×720） */
export const CANVAS = Object.freeze({ width: 1600, height: 900 });

/** 宿主 ui/src/client-kinds.ts 的类型码（客户端控件判别表） */
export const CLIENT_KIND_BY_CODE = Object.freeze({
  84: "client-textbox",
  85: "client-cursor-area",
  89: "client-reference",
  91: "client-container-node",
  92: "client-grid",
  93: "client-button",
  94: "client-textwindow",
  95: "client-keyhint",
  96: "client-image",
  98: "client-animation",
  99: "client-fullscreen-animation",
});
const CLIENT_KIND_ORDER = Object.freeze([84, 85, 89, 91, 92, 93, 94, 95, 96, 98, 99]);
const CLIENT_MARKER = 86;
const SERVER_SIGNATURES = new Set([11, 25, 38, 44, 45, 46, 47, 48, 49, 50, 52, 54, 58, 76, 77, 78, 79]);

/** 服务端控件签名（只用于 kind 报告，不参与客户端字段读写） */
const SERVER_KIND_BY_CODE = Object.freeze({
  25: "textbox",
  38: "image",
  45: "input-box",
  44: "custom-button",
  50: "custom-button",
  52: "custom-button",
  54: "custom-button",
  76: "queue",
  77: "queue",
});

/** Data.f502 组件类型码（本模块要处理的那几种） */
const COMP = Object.freeze({
  name: 15,
  transform: 12,
  generic: 83,
  clientMarker: 86,
  text: 84,
  containerNode: 91,
  image: 96,
  imageConfig: 97,
  footer: 90,
});
const COMPONENT_META_FIELDS = new Set([501, 502, 503, 504]);

/** placeholder 安全 ID 段（宿主 CONTAINER_SAFE_ID_FLOOR） */
export const SAFE_ID_FLOOR = 1073742500;

export class GilFieldError extends Error {
  constructor(code, message, details = {}) {
    super("[" + code + "] " + message);
    this.name = "GilFieldError";
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details = {}) {
  throw new GilFieldError(code, message, details);
}

// ============================ wire 编解码 ============================
// 与 qianxing/shapefit/import.mjs 的 emit/tag/fVarint/fBytes 同构（import.mjs 自带 CLI main、
// 不导出任何符号，无法作为模块 import；这里只保留这 6 个纯函数并在测试里做往返断言）。

function wvar(n) {
  if (!Number.isSafeInteger(n) || n < 0) fail("E_GIL_WIRE", "varint 只接受非负安全整数，收到 " + String(n));
  const out = [];
  do {
    let b = n & 0x7f;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return Buffer.from(out);
}

function tag(no, wire) {
  return wvar((no << 3) | wire);
}

export function fVarint(no, value) {
  return Buffer.concat([tag(no, 0), wvar(value)]);
}

export function fBytes(no, bytes) {
  const b = Buffer.from(bytes);
  return Buffer.concat([tag(no, 2), wvar(b.length), b]);
}

export function emit(fields) {
  const parts = [];
  for (const f of fields) {
    if (f.wire === 0) parts.push(fVarint(f.no, f.value));
    else if (f.wire === 2) parts.push(fBytes(f.no, f.value));
    else if (f.wire === 5) parts.push(Buffer.concat([tag(f.no, 5), Buffer.from(f.value)]));
    else if (f.wire === 1) parts.push(Buffer.concat([tag(f.no, 1), Buffer.from(f.value)]));
    else fail("E_GIL_WIRE", "不支持的 wire 类型 " + f.wire + "（字段 f" + f.no + "）");
  }
  return Buffer.concat(parts);
}

function packed(ids) {
  return Buffer.concat(ids.map((id) => wvar(id)));
}

function unpackVarints(buf, label) {
  const out = [];
  let off = 0;
  while (off < buf.length) {
    const v = readVarint(Buffer.from(buf), off);
    if (!v) fail("E_GIL_WIRE", label + " 不是合法的 packed varint（首个坏位置 " + off + "）");
    out.push(v.value);
    off = v.next;
  }
  return out;
}

function parseMessage(bytes, label, code = "E_GIL_PARSE") {
  const fields = parseFields(Buffer.from(bytes));
  if (!fields) fail(code, label + " 不是可解析的 protobuf wire 消息");
  return fields;
}

function assertRoundtrip(bytes, label) {
  const original = Buffer.from(bytes);
  const again = emit(parseMessage(original, label));
  if (!again.equals(original)) {
    fail("E_GIL_ROUNDTRIP", label + " 的 wire 不是规范编码（emit(parse(x)) !== x）；为保证未点名字节不变，拒绝写入", {
      bytes: original.length,
      reencoded: again.length,
    });
  }
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function varintOf(fields, no) {
  const f = fields.find((x) => x.no === no && x.wire === 0);
  return f ? f.value : undefined;
}

function bytesField(fields, no) {
  return fields.find((x) => x.no === no && x.wire === 2);
}

function subMessage(fields, no, label, code) {
  const field = bytesField(fields, no);
  if (!field) fail(code, label + " 缺字段 f" + no);
  return { field, fields: parseMessage(field.value, label + " > f" + no, code) };
}

/** details 里的载荷壳（f75/f84/f13…）：唯一一个不在 {501,502,503,504} 里的 wire=2 字段 */
function payloadWrapper(details) {
  return details.find((f) => f.wire === 2 && !COMPONENT_META_FIELDS.has(f.no)) ?? null;
}

// ============================ 头部与 root9 ============================

function parseHeader(bytes) {
  if (bytes.length < GIL_HEADER_BYTES + GIL_TAIL_BYTES) {
    fail("E_GIL_HEADER", "文件太短（" + bytes.length + "B < 24B），不是 .gil");
  }
  const header = {
    declaredLength: bytes.readUInt32BE(0),
    version: bytes.readUInt32BE(4),
    magic: bytes.readUInt32BE(8),
    kind: bytes.readUInt32BE(12),
    payloadLength: bytes.readUInt32BE(16),
    tail: bytes.readUInt32BE(bytes.length - GIL_TAIL_BYTES),
    bytes: bytes.length,
  };
  if (header.magic !== GIL_HEAD_MAGIC) {
    fail("E_GIL_HEADER", "头部魔数 0x" + header.magic.toString(16) + " ≠ 0x" + GIL_HEAD_MAGIC.toString(16) + "（不是千星 .gil）");
  }
  if (header.tail !== GIL_TAIL_MAGIC) {
    fail("E_GIL_HEADER", "尾部标记 0x" + header.tail.toString(16) + " ≠ 0x" + GIL_TAIL_MAGIC.toString(16) + "（文件被截断或不是 .gil）");
  }
  if (header.declaredLength !== bytes.length - 4) {
    fail("E_GIL_HEADER", "头部声明长度 " + header.declaredLength + " ≠ 实际 " + (bytes.length - 4) + "（编辑器正在写？）");
  }
  if (header.payloadLength !== bytes.length - GIL_HEADER_BYTES - GIL_TAIL_BYTES) {
    fail("E_GIL_HEADER", "头部 payload 长度 " + header.payloadLength + " ≠ 实际 " + (bytes.length - 24));
  }
  return header;
}

/**
 * 解析 .gil 骨架：header + top fields + root9 section + 记录索引。
 * @param {Buffer|Uint8Array} buffer
 */
export function readGilBuffer(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const header = parseHeader(bytes);
  const payload = bytes.subarray(GIL_HEADER_BYTES, bytes.length - GIL_TAIL_BYTES);
  const top = parseMessage(payload, "top-level payload", "E_GIL_PAYLOAD");
  const root9s = top.filter((f) => f.no === 9 && f.wire === 2);
  if (root9s.length !== 1) {
    fail("E_GIL_ROOT9", "top-level 应有且只有一个 f9(root9) 消息，实际 " + root9s.length + " 个");
  }
  const root9Field = root9s[0];
  const section = parseMessage(root9Field.value, "root9 section", "E_GIL_ROOT9");
  const records = new Map();
  let index = 0;
  for (const f of section) {
    if (f.no !== 502 || f.wire !== 2) continue;
    const content = parseMessage(f.value, "root9[" + index + "] record", "E_GIL_RECORD");
    const idField = content.find((x) => x.no === 501 && x.wire === 0);
    if (!idField) fail("E_GIL_RECORD", "root9[" + index + "] 记录缺 f501(guid)");
    const id = idField.value;
    if (records.has(id)) fail("E_GIL_DUPLICATE_ID", "记录 id " + id + " 在 root9 里出现两次");
    records.set(id, { id, index, field: f, content: Buffer.from(f.value) });
    index += 1;
  }
  return { bytes, header, top, root9Field, section, records };
}

export function readGilFile(file) {
  return readGilBuffer(readFileSync(file));
}

// ============================ 控件解析 ============================

function decodeVec2(field, label) {
  if (!field) return [0, 0];
  const raw = Buffer.from(field.value);
  if (raw.length === 0) return [0, 0];
  const msg = parseFields(raw);
  if (msg) {
    const x = msg.find((f) => f.no === 501 && f.wire === 5);
    const y = msg.find((f) => f.no === 502 && f.wire === 5);
    // 编辑器保存会做 protobuf canonical 折叠：0 分量整条省略（实测 1073741884 的 offset 只有
    // f502=326 → 6B；1073741852 同形）。缺一维 = 该维 0，不是"缺字段"，不能判红。
    if (x || y) {
      return [x ? Buffer.from(x.value).readFloatLE(0) : 0, y ? Buffer.from(y.value).readFloatLE(0) : 0];
    }
  }
  // 宿主 record.ts 的兜底：整段 8B 直接当两个 LE f32（兼容非 tagged 写法）
  if (raw.length === 8) return [raw.readFloatLE(0), raw.readFloatLE(4)];
  fail("E_GIL_TRANSFORM", label + " 的向量字段不是 {501,502} f32（可省零分量）、也不是 8B f32 对（" + raw.length + "B）");
}

function decodeScale(field, label) {
  if (!field) return [1, 1, 1];
  const raw = Buffer.from(field.value);
  if (raw.length === 0) return [1, 1, 1];
  const msg = parseFields(raw);
  if (!msg) fail("E_GIL_TRANSFORM", label + " 的 scale 不是可解析消息");
  return [1, 2, 3].map((no) => {
    const f = msg.find((x) => x.no === no && x.wire === 5);
    return f ? Buffer.from(f.value).readFloatLE(0) : 1;
  });
}

function decodeRotation(field) {
  if (!field) return { x: 0, y: 0, z: 0 };
  const msg = parseFields(Buffer.from(field.value));
  if (!msg) return { x: 0, y: 0, z: 0 };
  return [1, 2, 3].reduce(
    (acc, no, i) => {
      const f = msg.find((x) => x.no === no && x.wire === 5);
      const key = ["x", "y", "z"][i];
      acc[key] = f ? Buffer.from(f.value).readFloatLE(0) : 0;
      return acc;
    },
    { x: 0, y: 0, z: 0 }
  );
}

function readTransform(id, comp) {
  const details = subMessage(comp, 503, "记录 " + id + " 的 RectTransform 组件", "E_GIL_TRANSFORM");
  const transform = subMessage(details.fields, 13, "记录 " + id + " 的 RectTransform details", "E_GIL_TRANSFORM");
  const mp = subMessage(transform.fields, 12, "记录 " + id + " 的 MultiPlatform", "E_GIL_TRANSFORM");
  const slotFields = mp.fields.filter((f) => f.no === 501 && f.wire === 2);
  if (slotFields.length === 0) fail("E_GIL_TRANSFORM", "记录 " + id + " 的 MultiPlatform 没有任何平台槽（f501）");
  const slots = slotFields.map((slotField, i) => {
    const slot = parseMessage(slotField.value, "记录 " + id + " 平台槽 " + i, "E_GIL_TRANSFORM");
    const platform = varintOf(slot, 501) ?? 0;
    const rectField = slot.find((f) => f.no === 502 && f.wire === 2);
    if (!rectField) fail("E_GIL_TRANSFORM", "记录 " + id + " 平台槽 " + i + " 缺 f502(RectTransform)");
    const rect = parseMessage(rectField.value, "记录 " + id + " 平台槽 " + i + " RectTransform", "E_GIL_TRANSFORM");
    const label = "记录 " + id + " 平台槽 " + i;
    return {
      platform,
      scale: decodeScale(rect.find((f) => f.no === 501 && f.wire === 2), label),
      anchorMin: decodeVec2(rect.find((f) => f.no === 502 && f.wire === 2), label + " anchorMin"),
      anchorMax: decodeVec2(rect.find((f) => f.no === 503 && f.wire === 2), label + " anchorMax"),
      anchoredPosition: decodeVec2(rect.find((f) => f.no === 504 && f.wire === 2), label + " offset"),
      sizeDelta: decodeVec2(rect.find((f) => f.no === 505 && f.wire === 2), label + " size"),
      pivot: decodeVec2(rect.find((f) => f.no === 506 && f.wire === 2), label + " pivot"),
      rotation: decodeRotation(rect.find((f) => f.no === 508 && f.wire === 2)),
    };
  });
  const first = slots[0];
  const slotsConsistent = slots.every(
    (slot) =>
      JSON.stringify(slot.anchorMin) === JSON.stringify(first.anchorMin) &&
      JSON.stringify(slot.anchorMax) === JSON.stringify(first.anchorMax) &&
      JSON.stringify(slot.anchoredPosition) === JSON.stringify(first.anchoredPosition) &&
      JSON.stringify(slot.sizeDelta) === JSON.stringify(first.sizeDelta)
  );
  return {
    slotCount: slots.length,
    platformSlots: slots.map((s) => s.platform),
    slotsConsistent,
    preset: varintOf(mp.fields, 502) ?? null, // 25 容器 / 23 图片 / 31 文本框
    anchorMin: first.anchorMin,
    anchorMax: first.anchorMax,
    anchoredPosition: first.anchoredPosition,
    sizeDelta: first.sizeDelta,
    pivot: first.pivot,
    scale: first.scale,
    rotationZ: first.rotation.z,
    slots,
  };
}

function readName(comp) {
  // 名字组件有两种形态（实测）：
  //   ① 记录直挂：Data(502=15) → f12{501:名字}（容器节点/控件样本都是这条）；
  //   ② GIA 导入的 details 形态：Data(502=15) → f503 → f12{501:名字}。
  const detailsField = comp.find((f) => f.no === 503 && f.wire === 2);
  const scope = detailsField ? parseMessage(detailsField.value, "name details") : comp;
  const wrap = scope.find((f) => f.no === 12 && f.wire === 2);
  if (!wrap) return null;
  const inner = parseMessage(wrap.value, "name wrapper");
  const s = inner.find((f) => f.no === 501 && f.wire === 2);
  return s ? Buffer.from(s.value).toString("utf8") : null;
}

function readText(id, comp) {
  const details = subMessage(comp, 503, "记录 " + id + " 的文本组件", "E_GIL_TEXT");
  const wrap = payloadWrapper(details.fields);
  if (!wrap) return { value: null, fontSize: null, color: null, payloadField: null };
  const payload = parseMessage(wrap.value, "记录 " + id + " 文本载荷", "E_GIL_TEXT");
  const textField = payload.find((f) => f.no === 510 && f.wire === 2);
  let value = null;
  if (textField) {
    const inner = parseMessage(textField.value, "记录 " + id + " 文本内容", "E_GIL_TEXT");
    const s = inner.find((f) => f.no === 501 && f.wire === 2);
    if (s) value = Buffer.from(s.value).toString("utf8");
  }
  return {
    value,
    fontSize: varintOf(payload, 512) ?? null,
    color: varintOf(payload, 504) ?? null,
    payloadField: wrap.no,
  };
}

function readImage(id, comp) {
  const details = subMessage(comp, 503, "记录 " + id + " 的图片组件", "E_GIL_IMAGE");
  const wrap = payloadWrapper(details.fields);
  if (!wrap) return { color: null, assetId: null, imageType: null, payloadField: null };
  const payload = parseMessage(wrap.value, "记录 " + id + " 图片载荷", "E_GIL_IMAGE");
  return {
    color: varintOf(payload, 502) ?? null,
    assetId: varintOf(payload, 503) ?? null,
    imageType: varintOf(payload, 504) ?? null,
    payloadField: wrap.no,
  };
}

function readScripts(id, comp) {
  const details = subMessage(comp, 503, "记录 " + id + " 的通用槽", "E_GIL_SCRIPTS");
  const wrap = payloadWrapper(details.fields);
  if (!wrap) return [];
  const payload = parseMessage(wrap.value, "记录 " + id + " 脚本挂载", "E_GIL_SCRIPTS");
  const out = [];
  for (const entryField of payload.filter((f) => f.no === 502 && f.wire === 2)) {
    const entry = parseMessage(entryField.value, "记录 " + id + " 脚本条目", "E_GIL_SCRIPTS");
    const guid = findScriptGuid(entry);
    if (guid !== null) out.push(guid);
  }
  return out;
}

function findScriptGuid(fields) {
  for (const f of fields) {
    if (f.no === 1 && f.wire === 0) return f.value;
    if (f.no === 1 && f.wire === 2) {
      const inner = parseFields(Buffer.from(f.value));
      if (!inner) continue;
      const g = inner.find((x) => x.no === 1 && x.wire === 0);
      if (g) return g.value;
      const deep = findScriptGuid(inner);
      if (deep !== null) return deep;
    }
  }
  return null;
}

export function kindOf(typeCodes) {
  const codes = Array.isArray(typeCodes) ? typeCodes : [];
  const has = (code) => codes.includes(code);
  if (has(CLIENT_MARKER)) {
    for (const code of CLIENT_KIND_ORDER) if (has(code)) return CLIENT_KIND_BY_CODE[code];
    return "client-control";
  }
  if (has(23) && has(82) && !codes.some((code) => SERVER_SIGNATURES.has(code))) return "client-container";
  for (const code of [25, 45, 38, 50, 76, 11]) if (has(code)) return SERVER_KIND_BY_CODE[code] ?? "server-control";
  if (has(23)) return "group";
  if (has(15)) return "record";
  return "unknown";
}

function parseControl(id, contentBytes) {
  const fields = parseMessage(contentBytes, "记录 " + id, "E_GIL_RECORD");
  const parentField = fields.find((f) => f.no === 504 && f.wire === 0);
  const childField = fields.find((f) => f.no === 503 && f.wire === 2);
  const parentId = parentField ? parentField.value : null;
  const childIds = childField ? unpackVarints(childField.value, "记录 " + id + " 的子控件表") : [];
  let name = null;
  let geometry = null;
  let text = null;
  let image = null;
  const scripts = [];
  const typeCodes = [];
  for (const f of fields) {
    if (f.no !== 505 || f.wire !== 2) continue;
    const comp = parseMessage(f.value, "记录 " + id + " 组件", "E_GIL_RECORD");
    const type = varintOf(comp, 502);
    if (type === undefined) continue;
    typeCodes.push(type);
    if (type === COMP.name && name === null) name = readName(comp);
    else if (type === COMP.transform && geometry === null) geometry = readTransform(id, comp);
    else if (type === COMP.text && text === null) text = readText(id, comp);
    else if (type === COMP.image && image === null) image = readImage(id, comp);
    else if (type === COMP.generic) scripts.push(...readScripts(id, comp));
  }
  return {
    id,
    name,
    kind: kindOf(typeCodes),
    typeCodes,
    parentId,
    childIds,
    geometry,
    text,
    image,
    scripts: [...new Set(scripts)],
  };
}

/**
 * 读整张图里的 root9 控件记录。
 * @param {Buffer|Uint8Array} buffer
 * @returns {{schemaVersion:number, sha256:string, header:object, records:Map<number,object>, controls:object[], counts:object}}
 */
export function readControlFields(buffer) {
  const base = readGilBuffer(buffer);
  const records = new Map();
  for (const [id, rec] of base.records) records.set(id, parseControl(id, rec.content));
  const controls = [...records.values()].sort((a, b) => a.id - b.id);
  const counts = {};
  for (const c of controls) counts[c.kind] = (counts[c.kind] ?? 0) + 1;
  return {
    schemaVersion: GILFIELDS_VERSION,
    sha256: sha256(base.bytes),
    header: base.header,
    records,
    controls,
    counts,
  };
}

// ============================ 几何换算 ============================

function controlRect(control, parentRect) {
  const g = control.geometry;
  const [ax, ay] = g.anchorMin;
  const [bx, by] = g.anchorMax;
  const [px, py] = g.pivot;
  const [ox, oy] = g.anchoredPosition;
  const [sx, sy] = g.sizeDelta;
  const width = (bx - ax) * parentRect.width + sx;
  const height = (by - ay) * parentRect.height + sy;
  const centerX = parentRect.left + ((ax + bx) / 2) * parentRect.width + ox + (px - 0.5) * width;
  const centerY = parentRect.bottom + ((ay + by) / 2) * parentRect.height + oy + (py - 0.5) * height;
  return {
    left: centerX - width / 2,
    bottom: centerY - height / 2,
    right: centerX + width / 2,
    top: centerY + height / 2,
    width,
    height,
    centerX,
    centerY,
    parentId: control.parentId,
    anchors: { anchorMin: g.anchorMin, anchorMax: g.anchorMax, pivot: g.pivot, sizeDelta: g.sizeDelta, anchoredPosition: g.anchoredPosition },
  };
}

/**
 * 逐控件算画布矩形（y 向上，原点左下；与宿主 create --position 语义一致）。
 * 父记录不存在 ⇒ 以画布为父（root-level 记录）；父存在但没几何 ⇒ fail-closed。
 * @param {Map<number,object>|{records:Map<number,object>}} records
 * @param {{width?:number,height?:number,ids?:number[]}} [options]
 */
export function computeRects(records, options = {}) {
  const map = records instanceof Map ? records : records?.records;
  if (!(map instanceof Map)) fail("E_GIL_BAD_INPUT", "computeRects 需要 Map<id,control> 或 readControlFields 结果");
  const width = options.width ?? CANVAS.width;
  const height = options.height ?? CANVAS.height;
  const canvasRect = { left: 0, bottom: 0, right: width, top: height, width, height, centerX: width / 2, centerY: height / 2, parentId: null, canvas: true };
  const memo = new Map();
  const stack = new Set();
  const ids = Array.isArray(options.ids) ? options.ids : [...map.keys()];
  const rectOf = (id) => {
    if (memo.has(id)) return memo.get(id);
    const control = map.get(id);
    if (!control) fail("E_GIL_UNKNOWN_ID", "computeRects：图里没有记录 " + id);
    if (stack.has(id)) fail("E_GIL_CYCLE", "父链成环：从 " + id + " 出发又回到自己");
    if (!control.geometry) {
      fail("E_GIL_NO_TRANSFORM", "记录 " + id + "（" + (control.name ?? "未命名") + "）没有 RectTransform 组件，算不出矩形");
    }
    stack.add(id);
    let parentRect = canvasRect;
    if (control.parentId !== null && map.has(control.parentId)) {
      const parent = map.get(control.parentId);
      if (!parent.geometry) {
        fail("E_GIL_PARENT_NO_GEOMETRY", "记录 " + id + " 的父记录 " + control.parentId + "（" + (parent.name ?? "未命名") + "）没有几何，子控件矩形无解");
      }
      parentRect = rectOf(control.parentId);
    }
    stack.delete(id);
    const rect = controlRect(control, parentRect);
    memo.set(id, rect);
    return rect;
  };
  for (const id of ids) rectOf(id);
  return memo;
}

/** 矩形是否完全落在画布内（epsilon 容忍 f32 误差） */
export function rectsWithinCanvas(rects, options = {}) {
  const width = options.width ?? CANVAS.width;
  const height = options.height ?? CANVAS.height;
  const eps = options.epsilon ?? 0.01;
  const outside = [];
  let inside = 0;
  for (const [id, rect] of rects) {
    const ok = rect.left >= -eps && rect.bottom >= -eps && rect.right <= width + eps && rect.top <= height + eps;
    if (ok) inside += 1;
    else outside.push({ id, rect: { left: rect.left, bottom: rect.bottom, right: rect.right, top: rect.top, width: rect.width, height: rect.height } });
  }
  const total = rects.size;
  return {
    total,
    inside,
    outside,
    pct: total === 0 ? 0 : Math.round((inside / total) * 10000) / 100,
  };
}

/** 容器子树 id（含自身） */
export function subtreeIds(records, rootId) {
  const map = records instanceof Map ? records : records?.records;
  const out = [];
  const stack = [rootId];
  const seen = new Set();
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    const control = map.get(id);
    if (control) for (const child of control.childIds) stack.push(child);
  }
  return out;
}

/**
 * 与宿主 assets:ui list --tree 的 geometry.position/size 交叉校验。
 * 宿主读数是 wire offset + (画布中心)、size = sizeDelta（见 ui/src/record.ts extractGeometry），
 * 因此只对「宿主暴露的两个字段」比对，anchor/pivot 不在宿主命令面里。
 */
export function crossCheckHostTree(read, treeJson, options = {}) {
  const flat = Array.isArray(treeJson) ? treeJson : treeJson?.flat;
  if (!Array.isArray(flat)) fail("E_GIL_BAD_INPUT", "crossCheckHostTree 需要宿主 list --tree 的 {flat:[...]} 或节点数组");
  const byId = new Map(flat.filter((n) => n && Number.isSafeInteger(Number(n.id))).map((n) => [Number(n.id), n]));
  const eps = options.epsilon ?? 0.01;
  const mismatches = [];
  let comparable = 0;
  let matched = 0;
  const source = read instanceof Map ? read : read?.records;
  const map = source instanceof Map ? source : fail("E_GIL_BAD_INPUT", "crossCheckHostTree 需要 readControlFields 结果");
  for (const control of map.values()) {
    if (!control.geometry) continue;
    const node = byId.get(control.id);
    if (!node) {
      mismatches.push({ id: control.id, field: "node", expected: "存在于 --tree", actual: "缺失" });
      continue;
    }
    const g = control.geometry;
    const hasPos = g.anchoredPosition[0] !== 0 || g.anchoredPosition[1] !== 0;
    const hasSize = g.sizeDelta[0] !== 0 || g.sizeDelta[1] !== 0;
    const hostGeometry = node.geometry ?? {};
    if (hasPos) {
      const expected = [g.anchoredPosition[0] + CANVAS.width / 2, g.anchoredPosition[1] + CANVAS.height / 2];
      const actual = hostGeometry.position ?? null;
      comparable += 1;
      if (actual && Math.abs(actual[0] - expected[0]) <= eps && Math.abs(actual[1] - expected[1]) <= eps) matched += 1;
      else mismatches.push({ id: control.id, field: "position", expected, actual });
    }
    if (hasSize) {
      const expected = g.sizeDelta;
      const actual = hostGeometry.size ?? null;
      comparable += 1;
      if (actual && Math.abs(actual[0] - expected[0]) <= eps && Math.abs(actual[1] - expected[1]) <= eps) matched += 1;
      else mismatches.push({ id: control.id, field: "size", expected, actual });
    }
  }
  return { total: map.size, comparable, matched, mismatches };
}

// ============================ 写入 ============================

const PATCH_FIELDS = new Set([
  "id",
  "anchorMin",
  "anchorMax",
  "pivot",
  "sizeDelta",
  "anchoredPosition",
  "size",
  "position",
  "text",
  "fontSize",
  "textColor",
  "imageColor",
  "assetId",
  "imageType",
]);

const PHASES = [
  { id: "anchors", fields: ["anchorMin", "anchorMax", "pivot"] },
  { id: "raw-geometry", fields: ["sizeDelta", "anchoredPosition"] },
  { id: "size", fields: ["size"] },
  { id: "position", fields: ["position"] },
  { id: "content", fields: ["text", "fontSize", "textColor", "imageColor", "assetId", "imageType"] },
];

function isVec2(value) {
  return Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === "number" && Number.isFinite(n));
}

function vec2(value, field, code = "E_GIL_BAD_PATCH") {
  if (!isVec2(value)) fail(code, field + " 必须是 [x, y] 两个有限数字，收到 " + JSON.stringify(value));
  return [value[0], value[1]];
}

function normalizedColor(value, field) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff) return value >>> 0;
  if (typeof value === "string") {
    const text = value.trim();
    const m = /^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(text);
    if (m) {
      const hex = m[1];
      if (hex.length === 6) return (0xff000000 | parseInt(hex, 16)) >>> 0;
      return parseInt(hex, 16) >>> 0;
    }
    const n = /^0x([0-9a-fA-F]{1,8})$/.exec(text);
    if (n) return parseInt(n[1], 16) >>> 0;
  }
  fail("E_GIL_BAD_PATCH", field + " 需要 '#RRGGBB'/'#AARRGGBB'/0xRRGGBBAA 数字，收到 " + JSON.stringify(value));
}

function validatePatch(raw, index) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("E_GIL_BAD_PATCH", "patch[" + index + "] 必须是对象");
  for (const key of Object.keys(raw)) {
    if (!PATCH_FIELDS.has(key)) fail("E_GIL_BAD_PATCH", "patch[" + index + "] 有未支持字段 '" + key + "'（支持：" + [...PATCH_FIELDS].join("/") + "）");
  }
  if (!Number.isSafeInteger(raw.id) || raw.id <= 0) fail("E_GIL_BAD_PATCH", "patch[" + index + "] 缺合法的 id");
  const out = { id: raw.id };
  if (raw.anchorMin !== undefined) {
    out.anchorMin = vec2(raw.anchorMin, "anchorMin");
    if (out.anchorMin.some((n) => n < 0 || n > 1)) fail("E_GIL_RANGE", "控件 " + raw.id + " 的 anchorMin 必须在 [0,1]，收到 " + JSON.stringify(out.anchorMin));
  }
  if (raw.anchorMax !== undefined) {
    out.anchorMax = vec2(raw.anchorMax, "anchorMax");
    if (out.anchorMax.some((n) => n < 0 || n > 1)) fail("E_GIL_RANGE", "控件 " + raw.id + " 的 anchorMax 必须在 [0,1]，收到 " + JSON.stringify(out.anchorMax));
  }
  if (out.anchorMin && out.anchorMax && (out.anchorMax[0] < out.anchorMin[0] || out.anchorMax[1] < out.anchorMin[1])) {
    fail("E_GIL_RANGE", "控件 " + raw.id + " 的 anchorMax 小于 anchorMin（" + JSON.stringify(out.anchorMin) + " → " + JSON.stringify(out.anchorMax) + "）");
  }
  if (raw.pivot !== undefined) {
    out.pivot = vec2(raw.pivot, "pivot");
    if (out.pivot.some((n) => n < 0 || n > 1)) fail("E_GIL_RANGE", "控件 " + raw.id + " 的 pivot 必须在 [0,1]，收到 " + JSON.stringify(out.pivot));
  }
  if (raw.sizeDelta !== undefined) {
    out.sizeDelta = vec2(raw.sizeDelta, "sizeDelta");
    if (out.sizeDelta.some((n) => Math.abs(n) > 100000)) fail("E_GIL_RANGE", "控件 " + raw.id + " 的 sizeDelta 超出 ±100000");
  }
  if (raw.anchoredPosition !== undefined) {
    out.anchoredPosition = vec2(raw.anchoredPosition, "anchoredPosition");
    if (out.anchoredPosition.some((n) => Math.abs(n) > 100000)) fail("E_GIL_RANGE", "控件 " + raw.id + " 的 anchoredPosition 超出 ±100000");
  }
  if (raw.size !== undefined) {
    out.size = vec2(raw.size, "size");
    if (out.size.some((n) => n <= 0 || n > 100000)) fail("E_GIL_RANGE", "控件 " + raw.id + " 的 size 必须 > 0 且 ≤ 100000");
  }
  if (raw.position !== undefined) out.position = vec2(raw.position, "position");
  if (out.sizeDelta && out.size) fail("E_GIL_BAD_PATCH", "控件 " + raw.id + " 同时给了 sizeDelta 与 size（二选一：sizeDelta=wire 原值，size=绝对尺寸）");
  if (out.anchoredPosition && out.position) fail("E_GIL_BAD_PATCH", "控件 " + raw.id + " 同时给了 anchoredPosition 与 position（二选一）");
  if (raw.text !== undefined) {
    if (typeof raw.text !== "string") fail("E_GIL_BAD_PATCH", "控件 " + raw.id + " 的 text 必须是字符串");
    if (Buffer.byteLength(raw.text, "utf8") > 4096) fail("E_GIL_RANGE", "控件 " + raw.id + " 的 text 超过 4096 字节");
    out.text = raw.text;
  }
  if (raw.fontSize !== undefined) {
    if (!Number.isSafeInteger(raw.fontSize) || raw.fontSize <= 0 || raw.fontSize > 512) {
      fail("E_GIL_RANGE", "控件 " + raw.id + " 的 fontSize 必须是 1..512 的整数（编辑器上限 512），收到 " + JSON.stringify(raw.fontSize));
    }
    out.fontSize = raw.fontSize;
  }
  if (raw.textColor !== undefined) out.textColor = normalizedColor(raw.textColor, "textColor");
  if (raw.imageColor !== undefined) out.imageColor = normalizedColor(raw.imageColor, "imageColor");
  if (raw.assetId !== undefined) {
    if (!Number.isSafeInteger(raw.assetId) || raw.assetId <= 0 || raw.assetId > 0x7fffffff) {
      fail("E_GIL_RANGE", "控件 " + raw.id + " 的 assetId 必须是 1..2^31-1 的整数");
    }
    out.assetId = raw.assetId;
  }
  if (raw.imageType !== undefined) {
    // 宿主 image_mode.ts 的枚举：1=Basic / 2=Stretch（wire f84.f504，varint）。
    // 0 是 protobuf 默认值（编辑器不会写出来），负值/浮点/越界一律 fail-closed，不替调用方猜。
    if (!Number.isSafeInteger(raw.imageType) || raw.imageType < 1 || raw.imageType > 2) {
      fail("E_GIL_RANGE", "控件 " + raw.id + " 的 imageType 必须是 1..2 的整数（1=Basic / 2=Stretch），收到 " + JSON.stringify(raw.imageType));
    }
    out.imageType = raw.imageType;
  }
  const substantive = Object.keys(out).filter((key) => key !== "id");
  if (substantive.length === 0) fail("E_GIL_BAD_PATCH", "控件 " + raw.id + " 的 patch 没有任何可写字段");
  return out;
}

function normalizeWriteInput(input) {
  if (Array.isArray(input)) {
    const patches = input.map(validatePatch);
    checkDuplicateIds(patches);
    return { patches, placeholders: [] };
  }
  if (!input || typeof input !== "object") fail("E_GIL_BAD_INPUT", "writeControlFields 需要 patch 数组或 {container, controls, placeholders} 对象");
  const allowed = new Set(["container", "controls", "placeholders"]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) fail("E_GIL_BAD_PATCH", "spec 顶层有未支持字段 '" + key + "'（支持：container/controls/placeholders）");
  }
  const patches = [];
  if (input.container !== undefined) {
    if (!input.container || typeof input.container !== "object") fail("E_GIL_BAD_PATCH", "spec.container 必须是对象");
    patches.push(validatePatch(input.container, 0));
  }
  if (input.controls !== undefined) {
    if (!Array.isArray(input.controls)) fail("E_GIL_BAD_PATCH", "spec.controls 必须是数组");
    input.controls.forEach((item, i) => patches.push(validatePatch(item, i + 1)));
  }
  if (patches.length === 0 && !(Array.isArray(input.placeholders) && input.placeholders.length)) {
    fail("E_GIL_BAD_PATCH", "spec 里没有任何 container/controls/placeholders");
  }
  checkDuplicateIds(patches);
  const placeholders = input.placeholders === undefined ? [] : input.placeholders;
  if (!Array.isArray(placeholders)) fail("E_GIL_BAD_PATCH", "spec.placeholders 必须是数组");
  return { patches, placeholders: placeholders.map(validatePlaceholder) };
}

function checkDuplicateIds(patches) {
  const seen = new Set();
  for (const patch of patches) {
    if (seen.has(patch.id)) fail("E_GIL_BAD_PATCH", "同一控件 id " + patch.id + " 在 spec 里出现多次（合并成一条再提交）");
    seen.add(patch.id);
  }
}

function validatePlaceholder(raw, index) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("E_GIL_BAD_PATCH", "placeholders[" + index + "] 必须是对象");
  const allowed = new Set(["parentId", "name", "sourceId", "position", "size", "anchorMin", "anchorMax", "pivot", "imageColor", "text"]);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) fail("E_GIL_BAD_PATCH", "placeholders[" + index + "] 有未支持字段 '" + key + "'");
  }
  if (!Number.isSafeInteger(raw.parentId) || raw.parentId <= 0) fail("E_GIL_BAD_PATCH", "placeholders[" + index + "] 缺 parentId");
  const out = {
    parentId: raw.parentId,
    name: raw.name === undefined ? "gsts_anchor" : String(raw.name),
    position: raw.position === undefined ? [-2000, -2000] : vec2(raw.position, "placeholders[" + index + "].position"),
    size: raw.size === undefined ? [1, 1] : vec2(raw.size, "placeholders[" + index + "].size"),
  };
  if (out.name.length === 0 || Buffer.byteLength(out.name, "utf8") > 256) fail("E_GIL_RANGE", "placeholders[" + index + "] 的 name 长度非法");
  if (out.size.some((n) => n <= 0)) fail("E_GIL_RANGE", "placeholders[" + index + "] 的 size 必须 > 0");
  if (raw.sourceId !== undefined) {
    if (!Number.isSafeInteger(raw.sourceId) || raw.sourceId <= 0) fail("E_GIL_BAD_PATCH", "placeholders[" + index + "].sourceId 非法");
    out.sourceId = raw.sourceId;
  }
  if (raw.anchorMin !== undefined) out.anchorMin = vec2(raw.anchorMin, "placeholders[" + index + "].anchorMin");
  if (raw.anchorMax !== undefined) out.anchorMax = vec2(raw.anchorMax, "placeholders[" + index + "].anchorMax");
  if (raw.pivot !== undefined) out.pivot = vec2(raw.pivot, "placeholders[" + index + "].pivot");
  if (raw.imageColor !== undefined) out.imageColor = normalizedColor(raw.imageColor, "placeholders[" + index + "].imageColor");
  if (raw.text !== undefined) out.text = String(raw.text);
  return out;
}

// ---- 字段写入（每条记录内部） ----

function float4(value) {
  const b = Buffer.alloc(4);
  b.writeFloatLE(value, 0);
  return b;
}

function encodeVec2Field(x, y) {
  // 零值也显式写 wire-5 f32（tag + 4B 0），不写空 payload：
  // 编辑器参照容器 1073742503 把 (0,0) 写成 0 字节消息，语义一样，但宿主 tree / 派生器
  // 对「标签在、payload 0」会判成"未知几何"（Lead 2026-12-07 口径：零值必须可判定）。
  // 读取端两种形态都接受（decodeVec2 对空消息返回 (0,0)）。
  return emit([
    { no: 501, wire: 5, value: float4(x) },
    { no: 502, wire: 5, value: float4(y) },
  ]);
}

function insertSorted(fields, field) {
  const at = fields.findIndex((f) => f.no > field.no);
  fields.splice(at < 0 ? fields.length : at, 0, field);
}

function setVec2(fields, no, value, label) {
  const [x, y] = value;
  if (!Number.isFinite(x) || !Number.isFinite(y)) fail("E_GIL_BAD_PATCH", label + " 含非有限数");
  const encoded = encodeVec2Field(x, y);
  const existing = fields.find((f) => f.no === no && f.wire === 2);
  if (existing) existing.value = encoded;
  else insertSorted(fields, { no, wire: 2, value: encoded });
}

function setVarint(fields, no, value) {
  const existing = fields.find((f) => f.no === no && f.wire === 0);
  if (existing) existing.value = value;
  else insertSorted(fields, { no, wire: 0, value });
}

function setBytesMessage(fields, no, bytes) {
  const existing = fields.find((f) => f.no === no && f.wire === 2);
  if (existing) existing.value = bytes;
  else insertSorted(fields, { no, wire: 2, value: bytes });
}

function forEachComponent(fields, type, fn, label, code) {
  let matched = 0;
  for (const f of fields) {
    if (f.no !== 505 || f.wire !== 2) continue;
    const comp = parseMessage(f.value, label + " 组件", code);
    if (varintOf(comp, 502) !== type) continue;
    matched += 1;
    fn(comp);
    f.value = emit(comp);
  }
  if (matched === 0) fail(code, label + " 没有 type=" + type + " 的组件");
}

function mutateTransform(contentFields, id, patch) {
  forEachComponent(
    contentFields,
    COMP.transform,
    (comp) => {
      const details = subMessage(comp, 503, "记录 " + id + " 的 RectTransform", "E_GIL_NO_TRANSFORM");
      const transform = subMessage(details.fields, 13, "记录 " + id + " 的 RectTransform details", "E_GIL_NO_TRANSFORM");
      const mp = subMessage(transform.fields, 12, "记录 " + id + " 的 MultiPlatform", "E_GIL_NO_TRANSFORM");
      const slotFields = mp.fields.filter((f) => f.no === 501 && f.wire === 2);
      if (slotFields.length === 0) fail("E_GIL_NO_TRANSFORM", "记录 " + id + " 的 MultiPlatform 没有平台槽");
      for (const slotField of slotFields) {
        const slot = parseMessage(slotField.value, "记录 " + id + " 平台槽", "E_GIL_NO_TRANSFORM");
        const rectField = slot.find((f) => f.no === 502 && f.wire === 2);
        if (!rectField) fail("E_GIL_NO_TRANSFORM", "记录 " + id + " 的平台槽缺 f502(RectTransform)");
        const rect = parseMessage(rectField.value, "记录 " + id + " RectTransform", "E_GIL_NO_TRANSFORM");
        if (patch.anchorMin !== undefined) setVec2(rect, 502, patch.anchorMin, "记录 " + id + " anchorMin");
        if (patch.anchorMax !== undefined) setVec2(rect, 503, patch.anchorMax, "记录 " + id + " anchorMax");
        if (patch.pivot !== undefined) setVec2(rect, 506, patch.pivot, "记录 " + id + " pivot");
        if (patch.sizeDelta !== undefined) setVec2(rect, 505, patch.sizeDelta, "记录 " + id + " sizeDelta");
        if (patch.anchoredPosition !== undefined) setVec2(rect, 504, patch.anchoredPosition, "记录 " + id + " anchoredPosition");
        rectField.value = emit(rect);
        slotField.value = emit(slot);
      }
      mp.field.value = emit(mp.fields);
      transform.field.value = emit(transform.fields);
      details.field.value = emit(details.fields);
    },
    "记录 " + id,
    "E_GIL_NO_TRANSFORM"
  );
}

function mutateText(contentFields, id, patch) {
  forEachComponent(
    contentFields,
    COMP.text,
    (comp) => {
      const details = subMessage(comp, 503, "记录 " + id + " 的文本组件", "E_GIL_NO_TEXT");
      const wrap = payloadWrapper(details.fields);
      if (!wrap) fail("E_GIL_NO_TEXT", "记录 " + id + " 的文本组件没有载荷壳（f503 下除元数据外无 wire=2 字段）");
      const payload = parseMessage(wrap.value, "记录 " + id + " 文本载荷", "E_GIL_NO_TEXT");
      if (patch.text !== undefined) {
        const textMessage = emit([{ no: 501, wire: 2, value: Buffer.from(patch.text, "utf8") }]);
        setBytesMessage(payload, 510, textMessage);
      }
      if (patch.fontSize !== undefined) setVarint(payload, 512, patch.fontSize);
      if (patch.textColor !== undefined) setVarint(payload, 504, patch.textColor);
      wrap.value = emit(payload);
      details.field.value = emit(details.fields);
    },
    "记录 " + id,
    "E_GIL_NO_TEXT"
  );
}

function mutateImage(contentFields, id, patch) {
  forEachComponent(
    contentFields,
    COMP.image,
    (comp) => {
      const details = subMessage(comp, 503, "记录 " + id + " 的图片组件", "E_GIL_NO_IMAGE");
      const wrap = payloadWrapper(details.fields);
      if (!wrap) fail("E_GIL_NO_IMAGE", "记录 " + id + " 的图片组件没有载荷壳");
      const payload = parseMessage(wrap.value, "记录 " + id + " 图片载荷", "E_GIL_NO_IMAGE");
      if (patch.imageColor !== undefined) setVarint(payload, 502, patch.imageColor);
      if (patch.assetId !== undefined) setVarint(payload, 503, patch.assetId);
      if (patch.imageType !== undefined) setVarint(payload, 504, patch.imageType);
      wrap.value = emit(payload);
      details.field.value = emit(details.fields);
    },
    "记录 " + id,
    "E_GIL_NO_IMAGE"
  );
}

function applyPatchToContent(contentBytes, control, patch) {
  assertRoundtrip(contentBytes, "记录 " + control.id);
  const fields = parseMessage(contentBytes, "记录 " + control.id, "E_GIL_RECORD");
  const needsTransform = ["anchorMin", "anchorMax", "pivot", "sizeDelta", "anchoredPosition"].some((key) => patch[key] !== undefined);
  if (needsTransform) {
    if (!control.geometry) fail("E_GIL_NO_TRANSFORM", "控件 " + control.id + "（" + (control.name ?? "未命名") + "）没有 RectTransform，锚点/几何写不进去");
    mutateTransform(fields, control.id, patch);
  }
  const needsText = ["text", "fontSize", "textColor"].some((key) => patch[key] !== undefined);
  if (needsText) {
    if (!control.text) fail("E_GIL_NO_TEXT", "控件 " + control.id + "（" + (control.name ?? "未命名") + "，kind=" + control.kind + "）不是文本框，写不了 text/fontSize/textColor");
    mutateText(fields, control.id, patch);
  }
  const needsImage = ["imageColor", "assetId", "imageType"].some((key) => patch[key] !== undefined);
  if (needsImage) {
    if (!control.image) fail("E_GIL_NO_IMAGE", "控件 " + control.id + "（" + (control.name ?? "未命名") + "，kind=" + control.kind + "）不是图片控件，写不了 imageColor/assetId/imageType");
    mutateImage(fields, control.id, patch);
  }
  return emit(fields);
}

// ---- 尺寸/位置的绝对坐标换算 ----

function parentRectFor(read, control) {
  const rects = computeRects(read.records, { ids: [control.id] });
  const rect = rects.get(control.id);
  return rect;
}

/** size → sizeDelta：stretch 锚点多出的部分要扣掉 */
function sizeDeltaFor(read, control, size) {
  const g = control.geometry;
  if (!g) fail("E_GIL_NO_TRANSFORM", "控件 " + control.id + " 没有 RectTransform，无法把 size 换算成 sizeDelta");
  const parent = control.parentId !== null && read.records.has(control.parentId) ? computeRects(read.records, { ids: [control.parentId] }).get(control.parentId) : { width: CANVAS.width, height: CANVAS.height };
  const spanX = g.anchorMax[0] - g.anchorMin[0];
  const spanY = g.anchorMax[1] - g.anchorMin[1];
  return [size[0] - spanX * parent.width, size[1] - spanY * parent.height];
}

/** position → anchoredPosition（编辑器绝对坐标：y 向上、原点左下、单位像素） */
function anchoredPositionFor(read, control, position, options = {}) {
  const g = control.geometry;
  if (!g) fail("E_GIL_NO_TRANSFORM", "控件 " + control.id + " 没有 RectTransform，无法把 position 换算成 anchoredPosition");
  const anchorMin = options.anchorMin ?? g.anchorMin;
  const anchorMax = options.anchorMax ?? g.anchorMax;
  const pivot = options.pivot ?? g.pivot;
  const sizeDelta = options.sizeDelta ?? g.sizeDelta;
  let parentRect;
  if (control.parentId === null || !read.records.has(control.parentId)) {
    parentRect = { left: 0, bottom: 0, width: CANVAS.width, height: CANVAS.height };
  } else {
    const parent = read.records.get(control.parentId);
    if (!parent.geometry) {
      fail("E_GIL_PARENT_NO_GEOMETRY", "控件 " + control.id + " 的父记录 " + control.parentId + " 没有几何，position 换算无解");
    }
    parentRect = computeRects(read.records, { ids: [control.parentId] }).get(control.parentId);
  }
  const width = (anchorMax[0] - anchorMin[0]) * parentRect.width + sizeDelta[0];
  const height = (anchorMax[1] - anchorMin[1]) * parentRect.height + sizeDelta[1];
  const anchorX = parentRect.left + ((anchorMin[0] + anchorMax[0]) / 2) * parentRect.width;
  const anchorY = parentRect.bottom + ((anchorMin[1] + anchorMax[1]) / 2) * parentRect.height;
  return [position[0] - anchorX - (pivot[0] - 0.5) * width, position[1] - anchorY - (pivot[1] - 0.5) * height];
}

function readControlValue(read, id, field) {
  const control = read.records.get(id);
  if (!control) return null;
  switch (field) {
    case "anchorMin":
    case "anchorMax":
    case "pivot":
    case "sizeDelta":
    case "anchoredPosition":
      return control.geometry ? control.geometry[field] : null;
    case "text":
      return control.text ? control.text.value : null;
    case "fontSize":
      return control.text ? control.text.fontSize : null;
    case "textColor":
      return control.text ? control.text.color : null;
    case "imageColor":
      return control.image ? control.image.color : null;
    case "assetId":
      return control.image ? control.image.assetId : null;
    case "imageType":
      return control.image ? control.image.imageType : null;
    default:
      return null;
  }
}

function sameValue(a, b, field) {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((n, i) => Math.abs(n - b[i]) <= 0.001);
  }
  if (typeof a === "number" && typeof b === "number") {
    if ((field === "textColor" || field === "imageColor") && a >>> 0 === b >>> 0) return true;
    return Math.abs(a - b) <= 0.001;
  }
  return a === b;
}

function buildBytes(template, top) {
  const payload = emit(top);
  const head = Buffer.alloc(GIL_HEADER_BYTES);
  head.writeUInt32BE(payload.length + 20, 0); // 总长 - 4（与 import.mjs buildGil 同口径）
  head.writeUInt32BE(template.header.version, 4);
  head.writeUInt32BE(GIL_HEAD_MAGIC, 8);
  head.writeUInt32BE(GIL_HEAD_KIND, 12);
  head.writeUInt32BE(payload.length, 16);
  const tail = Buffer.alloc(GIL_TAIL_BYTES);
  tail.writeUInt32BE(GIL_TAIL_MAGIC, 0);
  return Buffer.concat([head, payload, tail]);
}

function applyPhase(bytes, patches, phase, originalRead) {
  const base = readGilBuffer(bytes);
  const currentRead = readControlFields(bytes);
  const byId = new Map(patches.map((p) => [p.id, p]));
  for (const [id, rec] of base.records) {
    const patch = byId.get(id);
    if (!patch) continue;
    const control = currentRead.records.get(id);
    if (!control) fail("E_GIL_UNKNOWN_ID", "图里找不到控件 id " + id);
    const effective = { ...patch };
    if (phase.id === "size") {
      const g = control.geometry;
      const anchorMin = patch.anchorMin ?? g?.anchorMin;
      const anchorMax = patch.anchorMax ?? g?.anchorMax;
      effective.sizeDelta = sizeDeltaFor(currentRead, { ...control, geometry: { ...g, anchorMin, anchorMax } }, patch.size);
    }
    if (phase.id === "position") {
      const g = control.geometry;
      effective.anchoredPosition = anchoredPositionFor(currentRead, control, patch.position, {
        anchorMin: patch.anchorMin ?? g?.anchorMin,
        anchorMax: patch.anchorMax ?? g?.anchorMax,
        pivot: patch.pivot ?? g?.pivot,
        sizeDelta: patch.sizeDelta ?? g?.sizeDelta,
      });
    }
    const content = applyPatchToContent(rec.content, control, effective);
    rec.field.value = content;
    rec.content = content;
  }
  base.root9Field.value = emit(base.section);
  return buildBytes(base, base.top);
}

/**
 * 直写控件字段。
 * @param {Buffer|Uint8Array} gilBuffer
 * @param {Array<object>|{container?:object, controls?:object[], placeholders?:object[]}} input
 * @returns {{bytes:Buffer, changes:object[], added:object[], readback:object}}
 */
export function writeControlFields(gilBuffer, input) {
  const plan = normalizeWriteInput(input);
  let bytes = Buffer.from(gilBuffer);
  const added = [];
  if (plan.placeholders.length > 0) {
    const ph = addPlaceholders(bytes, plan.placeholders);
    bytes = ph.bytes;
    added.push(...ph.added);
  }
  const before = readControlFields(bytes);
  for (const patch of plan.patches) {
    if (!before.records.has(patch.id)) fail("E_GIL_UNKNOWN_ID", "图里找不到控件 id " + patch.id + "（先 assets:ui list --flat 确认 id）");
  }
  for (const phase of PHASES) {
    const subset = plan.patches.filter((patch) => phase.fields.some((key) => patch[key] !== undefined));
    if (subset.length === 0) continue;
    bytes = applyPhase(bytes, subset, phase, before);
  }
  const after = readControlFields(bytes);
  const changes = [];
  const mismatches = [];
  for (const patch of plan.patches) {
    for (const field of PHASES.flatMap((p) => p.fields)) {
      if (patch[field] === undefined) continue;
      const beforeValue = readControlValue(before, patch.id, field === "size" ? "sizeDelta" : field === "position" ? "anchoredPosition" : field);
      const afterValue = readControlValue(after, patch.id, field === "size" ? "sizeDelta" : field === "position" ? "anchoredPosition" : field);
      const expected = field === "size" ? afterValue : field === "position" ? afterValue : patch[field];
      changes.push({
        id: patch.id,
        field: field === "size" ? "sizeDelta" : field === "position" ? "anchoredPosition" : field,
        requested: field === "size" || field === "position" ? undefined : patch[field],
        before: beforeValue,
        after: afterValue,
      });
      // 回读断言：请求的字段必须真的落到 wire 上（size/position 是换算，断言换算后的字段非空）
      if (field === "size") {
        if (!Array.isArray(afterValue) || afterValue.some((n) => !Number.isFinite(n))) mismatches.push({ id: patch.id, field: "sizeDelta", expected: patch.size, actual: afterValue });
      } else if (field === "position") {
        if (!Array.isArray(afterValue) || afterValue.some((n) => !Number.isFinite(n))) mismatches.push({ id: patch.id, field: "anchoredPosition", expected: patch.position, actual: afterValue });
      } else if (!sameValue(afterValue, patch[field], field)) {
        mismatches.push({ id: patch.id, field, expected: patch[field], actual: afterValue });
      }
    }
  }
  if (mismatches.length > 0) {
    fail("E_GIL_READBACK", "写入后回读与请求不一致（" + mismatches.length + " 处），拒绝落盘", { mismatches });
  }
  return { bytes, changes, added, readback: after };
}

// ============================ 占位子控件（空节点会被编辑器保存时剪掉） ============================

function allocateRecordId(records) {
  let max = 0;
  for (const id of records.keys()) if (id > max) max = id;
  return Math.max(max + 1, SAFE_ID_FLOOR);
}

function pickPlaceholderSource(records) {
  const leaves = [...records.values()].filter((c) => c.childIds.length === 0 && (c.kind === "client-image" || c.kind === "client-textbox"));
  const image = leaves.find((c) => c.kind === "client-image");
  if (image) return image;
  const textbox = leaves.find((c) => c.kind === "client-textbox");
  if (textbox) return textbox;
  fail("E_GIL_PLACEHOLDER", "图里没有可克隆的叶子 client-image/client-textbox（占位件需要一个控件榕本）");
}

function rewriteGuidRefs(fields, oldId, newId, depth = 0) {
  if (depth > 8) return;
  for (const f of fields) {
    if (f.wire === 0) {
      if (f.value === oldId) f.value = newId;
    } else if (f.wire === 2) {
      const inner = parseFields(Buffer.from(f.value));
      if (inner) rewriteGuidRefs(inner, oldId, newId, depth + 1), (f.value = emit(inner));
    }
  }
}

function cloneRecordContent(sourceContent, sourceId, newId, parentId, name) {
  const fields = parseMessage(sourceContent, "记录 " + sourceId, "E_GIL_RECORD");
  assertRoundtrip(sourceContent, "记录 " + sourceId);
  for (const f of fields) {
    if (f.no === 501 && f.wire === 0) f.value = newId;
    else if (f.no === 504 && f.wire === 0) f.value = parentId;
    else if (f.no === 503 && f.wire === 2) f.value = packed([]); // 占位件必须是叶子
    else if (f.no === 502 && f.wire === 2) rewriteGuidRefs([f], sourceId, newId);
    else if (f.no === 505 && f.wire === 2) rewriteGuidRefs([f], sourceId, newId);
  }
  const renamed = fields.map((f) => {
    if (f.no !== 505 || f.wire !== 2) return f;
    const comp = parseMessage(f.value, "克隆记录组件", "E_GIL_RECORD");
    if (varintOf(comp, 502) !== COMP.name) return f;
    const detailsField = comp.find((x) => x.no === 503 && x.wire === 2);
    const scope = detailsField ? parseMessage(detailsField.value, "克隆记录名字 details", "E_GIL_PLACEHOLDER") : comp;
    const wrap = scope.find((x) => x.no === 12 && x.wire === 2);
    if (!wrap) return f;
    wrap.value = emit([{ no: 501, wire: 2, value: Buffer.from(name, "utf8") }]);
    if (detailsField) detailsField.value = emit(scope);
    f.value = emit(comp);
    return f;
  });
  return emit(renamed);
}

/**
 * 给空容器节点补占位子控件（克隆图内一个叶子控件，重写 guid/parent/name/几何）。
 * 幂等：父节点已有子控件时跳过（added=false）。
 * @param {Buffer|Uint8Array} gilBuffer
 * @param {object[]} placeholders
 */
export function addPlaceholders(gilBuffer, placeholders) {
  let bytes = Buffer.from(gilBuffer);
  const added = [];
  const list = (placeholders ?? []).map(validatePlaceholder);
  if (list.length === 0) return { bytes, added };
  for (const item of list) {
    const base = readGilBuffer(bytes);
    const read = readControlFields(bytes);
    const parent = read.records.get(item.parentId);
    if (!parent) fail("E_GIL_UNKNOWN_ID", "占位件的父节点 " + item.parentId + " 不存在");
    if (parent.kind !== "client-container-node") fail("E_GIL_PLACEHOLDER", "占位件的父节点 " + item.parentId + " 不是 client-container-node（kind=" + parent.kind + "）");
    if (parent.childIds.length > 0) {
      added.push({ parentId: item.parentId, id: parent.childIds[0], added: false, reason: "父节点已有子控件（幂等跳过）" });
      continue;
    }
    const source = item.sourceId ? read.records.get(item.sourceId) : pickPlaceholderSource(read.records);
    if (!source) fail("E_GIL_UNKNOWN_ID", "占位件源控件 " + item.sourceId + " 不存在");
    if (source.childIds.length > 0) fail("E_GIL_PLACEHOLDER", "占位件源控件 " + source.id + " 有子控件，不能当叶子榕本");
    const newId = allocateRecordId(read.records);
    if (newId <= source.id && newId < SAFE_ID_FLOOR) fail("E_GIL_PLACEHOLDER", "分配出的占位件 id " + newId + " 落在编辑器动态段");
    const sourceRaw = base.records.get(source.id);
    if (!sourceRaw) fail("E_GIL_UNKNOWN_ID", "占位件源控件 " + source.id + " 在 root9 里没有原始记录");
    let content = cloneRecordContent(sourceRaw.content, source.id, newId, item.parentId, item.name);
    // 几何：默认 1×1 @ (-2000,-2000)，锚点 (0.5,0.5)（编辑器默认）
    const anchorMin = item.anchorMin ?? [0.5, 0.5];
    const anchorMax = item.anchorMax ?? [0.5, 0.5];
    const pivot = item.pivot ?? [0.5, 0.5];
    const fakeControl = {
      id: newId,
      parentId: item.parentId,
      name: item.name,
      kind: source.kind,
      geometry: { anchorMin, anchorMax, pivot, sizeDelta: [0, 0], anchoredPosition: [0, 0] },
      // 克隆源是图片/文本框时，副本具备同样的组件能力（applyPatchToContent 用它做类型闸门）
      text: source.text,
      image: source.image,
    };
    const synthetic = { records: new Map(read.records).set(newId, fakeControl) };
    const sizeDelta = sizeDeltaFor(synthetic, fakeControl, item.size);
    const anchoredPosition = anchoredPositionFor(synthetic, fakeControl, item.position, { anchorMin, anchorMax, pivot, sizeDelta });
    const patch = { anchorMin, anchorMax, pivot, sizeDelta, anchoredPosition };
    if (item.imageColor !== undefined) patch.imageColor = item.imageColor;
    if (item.text !== undefined) patch.text = item.text;
    content = applyPatchToContent(content, fakeControl, patch);
    // 1) 父节点成员表补 id
    const parentRec = base.records.get(item.parentId);
    assertRoundtrip(parentRec.content, "父节点 " + item.parentId);
    const parentFields = parseMessage(parentRec.content, "父节点 " + item.parentId, "E_GIL_RECORD");
    const childField = parentFields.find((f) => f.no === 503 && f.wire === 2);
    if (childField) childField.value = packed([...unpackVarints(childField.value, "父节点成员表"), newId]);
    else insertSorted(parentFields, { no: 503, wire: 2, value: packed([newId]) });
    parentRec.field.value = emit(parentFields);
    // 2) 追加记录
    base.section.push({ no: 502, wire: 2, value: content });
    base.root9Field.value = emit(base.section);
    bytes = buildBytes(base, base.top);
    added.push({ parentId: item.parentId, id: newId, added: true, sourceId: source.id, name: item.name, position: item.position, size: item.size });
  }
  return { bytes, added };
}

export default {
  GILFIELDS_VERSION,
  CANVAS,
  CLIENT_KIND_BY_CODE,
  SAFE_ID_FLOOR,
  GilFieldError,
  fVarint,
  fBytes,
  emit,
  readGilBuffer,
  readGilFile,
  readControlFields,
  writeControlFields,
  addPlaceholders,
  computeRects,
  rectsWithinCanvas,
  subtreeIds,
  crossCheckHostTree,
  kindOf,
};

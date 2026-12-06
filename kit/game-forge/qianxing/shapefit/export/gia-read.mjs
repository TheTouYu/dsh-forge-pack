/**
 * qianxing/shapefit · export/gia-read.mjs
 *
 * 最小 GIA protobuf wire 读取器（零依赖，只用自身手写 varint/定长读取）。
 * 只解 Root / GraphUnit / UiControlGroup.ContentWrapper 及其直接子消息，
 * 供 export/gia.mjs 的结构校验与 test/shapefit-export.test.js 使用；
 * 不做语义推断，也不依赖 protobufjs。
 *
 * wire 形状（CONTRACT §4，与 fixtures/gia/container-node-oracle.gia 一致）：
 *   Root{ 1 graph, 2 accessories, 3 filePath, 4 modeFlag, 5 gameVersion }
 *   GraphUnit{ 1 id, 2 relatedIds, 3 name, 5 which, 19 ui }
 *   UiControlGroup{ 1 content }
 *   ContentWrapper{ 501 guid, 502 info[], 503 children(packed u32), 504 parent, 505 data[] }
 *   Info{ 11 guid, 12 index, 14 related, 501 field501, 502 field502, 503 details }
 *   Data{ 11 transform, 12 name, 14 field14, 72..86 空串标记；501 field501, 502 field502, 503 details }
 *   Details{ 13 transform, 14 field14, 74 genericSlot, 78 footerSlot, 79 containerNodeSlot,
 *            84 imageSlot, 85 image, ..., 501 field501, 502 field502, 503 field503, 504 nodeRef }
 *
 * 返回对象用「字段缺失 = null」表达 wire 未写；数字字段保留原始数值，浮点已按 float32 解出。
 */

export class GiaReadError extends Error {
  constructor(message) {
    super(message);
    this.name = "GiaReadError";
  }
}

export const GIA_HEADER_BYTES = 20;
export const GIA_TAIL_BYTES = 4;
export const GIA_HEAD_TAG = 0x0326;
export const GIA_TAIL_TAG = 0x0679;
export const GIA_ENVELOPE_BYTES = GIA_HEADER_BYTES + GIA_TAIL_BYTES;

const FLOAT_BUFFER = new DataView(new ArrayBuffer(4));

function float32(value) {
  FLOAT_BUFFER.setUint32(0, value >>> 0, true);
  return FLOAT_BUFFER.getFloat32(0, true);
}

/** 读一个 protobuf varint；超出 2^53 或截断都抛 GiaReadError。 */
export function readVarint(bytes, offset = 0) {
  let result = 0;
  let shift = 0;
  let position = offset;
  for (;;) {
    if (position >= bytes.length) throw new GiaReadError("varint 截断");
    const byte = bytes[position];
    position += 1;
    if (shift > 49) throw new GiaReadError("varint 超出 2^53 安全整数范围");
    result += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return { value: result, offset: position };
    shift += 7;
  }
}

function readUint32(bytes, offset) {
  return ((bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0);
}

/**
 * 把一段 protobuf message 读成扁平字段列表。
 * @returns {{field:number, wireType:number, value:number|Uint8Array}[]}
 */
export function readFields(bytes) {
  const fields = [];
  let offset = 0;
  while (offset < bytes.length) {
    const tag = readVarint(bytes, offset);
    offset = tag.offset;
    const field = Math.floor(tag.value / 8);
    const wireType = tag.value % 8;
    if (field === 0) throw new GiaReadError("字段号为 0，不是合法 protobuf");
    if (wireType === 0) {
      const value = readVarint(bytes, offset);
      offset = value.offset;
      fields.push({ field, wireType, value: value.value });
    } else if (wireType === 1) {
      if (offset + 8 > bytes.length) throw new GiaReadError("fixed64 截断");
      fields.push({ field, wireType, value: bytes.subarray(offset, offset + 8) });
      offset += 8;
    } else if (wireType === 2) {
      const length = readVarint(bytes, offset);
      offset = length.offset;
      const end = offset + length.value;
      if (end > bytes.length) throw new GiaReadError("length-delimited 截断");
      fields.push({ field, wireType, value: bytes.subarray(offset, end) });
      offset = end;
    } else if (wireType === 5) {
      if (offset + 4 > bytes.length) throw new GiaReadError("fixed32 截断");
      fields.push({ field, wireType, value: readUint32(bytes, offset) });
      offset += 4;
    } else {
      throw new GiaReadError("不支持的 wire type " + wireType);
    }
  }
  return fields;
}

// ---------------------------------------------------------------------------
// 字段取值（同 tag 多次出现时取第一个；children 另行按 repeated 处理）
// ---------------------------------------------------------------------------
function firstField(fields, tag) {
  for (const field of fields) if (field.field === tag) return field;
  return null;
}

function firstVarint(fields, tag) {
  const field = firstField(fields, tag);
  if (!field) return null;
  if (field.wireType !== 0) throw new GiaReadError("字段 " + tag + " 期望 varint");
  return Number(field.value);
}

function firstString(fields, tag) {
  const field = firstField(fields, tag);
  if (!field) return null;
  if (field.wireType !== 2) throw new GiaReadError("字段 " + tag + " 期望 string");
  return new TextDecoder("utf-8", { fatal: true }).decode(field.value);
}

function firstFloat(fields, tag) {
  const field = firstField(fields, tag);
  if (!field) return null;
  if (field.wireType !== 5) throw new GiaReadError("字段 " + tag + " 期望 fixed32 float");
  return float32(field.value);
}

function messageFields(bytes) {
  return readFields(bytes);
}

function subMessages(fields, tag) {
  return subMessageBytes(fields, tag).map(messageFields);
}

function subMessageBytes(fields, tag) {
  const list = [];
  for (const field of fields) {
    if (field.field !== tag) continue;
    if (field.wireType !== 2) throw new GiaReadError("字段 " + tag + " 期望 message");
    list.push(field.value);
  }
  return list;
}

/** repeated uint32：兼容 packed（wire type 2）与逐项（wire type 0）两种写法。 */
function repeatedVarints(fields, tag) {
  const values = [];
  for (const field of fields) {
    if (field.field !== tag) continue;
    if (field.wireType === 0) {
      values.push(Number(field.value));
    } else if (field.wireType === 2) {
      const packed = field.value;
      let offset = 0;
      while (offset < packed.length) {
        const item = readVarint(packed, offset);
        values.push(item.value);
        offset = item.offset;
      }
    } else {
      throw new GiaReadError("字段 " + tag + " 期望 packed varint");
    }
  }
  return values;
}

// ---------------------------------------------------------------------------
// 叶子消息
// ---------------------------------------------------------------------------
function decodeNodeRef(fields) {
  return {
    class: firstVarint(fields, 2),
    type: firstVarint(fields, 3),
    id: firstVarint(fields, 4),
  };
}

function decodeVector2(fields) {
  return { x: firstFloat(fields, 501) ?? 0, y: firstFloat(fields, 502) ?? 0 };
}

function decodeVector3(fields, tags = [1, 2, 3]) {
  return {
    x: firstFloat(fields, tags[0]) ?? 0,
    y: firstFloat(fields, tags[1]) ?? 0,
    z: firstFloat(fields, tags[2]) ?? 0,
  };
}

function decodeRectTransform(bytes) {
  const fields = messageFields(bytes);
  const scale = firstField(fields, 501);
  const anchorMin = firstField(fields, 502);
  const anchorMax = firstField(fields, 503);
  const offset = firstField(fields, 504);
  const size = firstField(fields, 505);
  const pivot = firstField(fields, 506);
  const rotation = firstField(fields, 508);
  return {
    scale: scale ? decodeVector3(messageFields(scale.value)) : { x: 0, y: 0, z: 0 },
    anchorMin: anchorMin ? decodeVector2(messageFields(anchorMin.value)) : { x: 0, y: 0 },
    anchorMax: anchorMax ? decodeVector2(messageFields(anchorMax.value)) : { x: 0, y: 0 },
    offset: offset ? decodeVector2(messageFields(offset.value)) : { x: 0, y: 0 },
    size: size ? decodeVector2(messageFields(size.value)) : { x: 0, y: 0 },
    pivot: pivot ? decodeVector2(messageFields(pivot.value)) : { x: 0, y: 0 },
    rotation: rotation ? decodeVector3(messageFields(rotation.value)) : { x: 0, y: 0, z: 0 },
  };
}

function decodePlatform(bytes) {
  const fields = messageFields(bytes);
  const transform = firstField(fields, 502);
  return {
    platformType: firstVarint(fields, 501) ?? 0,
    transform: transform ? decodeRectTransform(transform.value) : null,
  };
}

/** Transform 消息（data 里的是 stub，details 里的是全量布局，两者都走这里）。 */
function decodeTransform(bytes) {
  const fields = messageFields(bytes);
  const result = {
    type: firstVarint(fields, 501),
    platforms: [],
    preset: null,
    syncAllDevices: null,
  };
  const multi = firstField(fields, 12);
  if (multi) {
    if (multi.wireType !== 2) throw new GiaReadError("Transform.multiPlatform 期望 message");
    const multiFields = messageFields(multi.value);
    result.platforms = subMessageBytes(multiFields, 501).map(decodePlatform);
    result.preset = firstVarint(multiFields, 502);
    result.syncAllDevices = firstVarint(multiFields, 504);
  }
  return result;
}

function decodeClientInitialState(bytes) {
  const fields = messageFields(bytes);
  return { initiallyHidden: firstVarint(fields, 503) === 1 };
}

function decodeField14(bytes) {
  const fields = messageFields(bytes);
  const state = firstField(fields, 17);
  return {
    field501: firstVarint(fields, 501),
    field17: state ? decodeClientInitialState(state.value) : null,
    initiallyInactive: firstVarint(fields, 502) === 1,
    empty15: firstString(fields, 15),
  };
}

function decodeGenericRef(bytes) {
  const refFields = messageFields(bytes);
  const item = firstField(refFields, 1);
  if (!item) return null;
  return firstVarint(messageFields(item.value), 1);
}

function decodeGenericSlot(bytes) {
  const fields = messageFields(bytes);
  const refs = [];
  for (const field of fields) {
    if (field.field !== 502) continue;
    if (field.wireType !== 2) throw new GiaReadError("GenericSlot.field502 期望 message");
    const id = decodeGenericRef(field.value);
    if (id !== null) refs.push(id);
  }
  return { field501: firstVarint(fields, 501), refs };
}

function decodeContainerNodeSlot(bytes) {
  const fields = messageFields(bytes);
  return {
    isolateNavigation: firstVarint(fields, 501) === 1,
    disableKeyEventPassthrough: firstVarint(fields, 502) === 1,
    disableCursorEventPassthrough: firstVarint(fields, 503) === 1,
    showCursor: firstVarint(fields, 504) === 1,
  };
}

function decodeFooterSlot(bytes) {
  const fields = messageFields(bytes);
  return { field505: firstVarint(fields, 505) };
}

function decodeImageSlot(bytes) {
  const fields = messageFields(bytes);
  return {
    field502: firstVarint(fields, 502),
    assetId: firstVarint(fields, 503),
    imageType: firstVarint(fields, 504),
  };
}

function decodeSliceVector(bytes) {
  const fields = messageFields(bytes);
  return { field501: firstFloat(fields, 501), field502: firstFloat(fields, 502) };
}

function decodeImageConfig(bytes) {
  const fields = messageFields(bytes);
  const result = {};
  const scalars = [
    [501, "enableMask"],
    [502, "field502"],
    [504, "field504"],
    [505, "field505"],
    [507, "field507"],
    [508, "field508"],
    [509, "enableSoftEdge"],
    [510, "softEdgePixel"],
    [512, "field512"],
    [513, "field513"],
    [514, "enableFill"],
    [515, "fillType"],
    [516, "reverseMask"],
  ];
  for (const [tag, name] of scalars) {
    const value = tag === 512 || tag === 513 ? firstFloat(fields, tag) : firstVarint(fields, tag);
    if (value !== null) result[name] = value;
  }
  const border = firstField(fields, 511);
  if (border) result.border = decodeSliceVector(border.value);
  return result;
}

const DETAILS_INNER = new Map([
  [13, { slot: "transform", decode: (bytes) => decodeTransform(bytes) }],
  [14, { slot: "type", decode: (bytes) => decodeField14(bytes) }],
  [73, { slot: "rootChildRef", decode: null }],
  [74, { slot: "generic", decode: (bytes) => decodeGenericSlot(bytes) }],
  [75, { slot: "textConfig", decode: null }],
  [76, { slot: "cursorConfig", decode: null }],
  [77, { slot: "templateRef", decode: null }],
  [78, { slot: "footer", decode: (bytes) => decodeFooterSlot(bytes) }],
  [79, { slot: "container", decode: (bytes) => decodeContainerNodeSlot(bytes) }],
  [80, { slot: "gridView", decode: null }],
  [81, { slot: "buttonPreset", decode: null }],
  [83, { slot: "keyHint", decode: null }],
  [84, { slot: "imageSlot", decode: (bytes) => decodeImageSlot(bytes) }],
  [85, { slot: "imageConfig", decode: (bytes) => decodeImageConfig(bytes) }],
  [86, { slot: "effectSlot", decode: null }],
  [87, { slot: "fullscreenEffectSlot", decode: null }],
]);

function decodeDetails(bytes, outerSlot) {
  const fields = messageFields(bytes);
  const result = {
    field501: firstVarint(fields, 501),
    field502: firstVarint(fields, 502),
    field503: firstVarint(fields, 503),
    nodeRef: null,
    innerTag: null,
    innerSlot: null,
    value: null,
  };
  const nodeRef = firstField(fields, 504);
  if (nodeRef) result.nodeRef = decodeNodeRef(messageFields(nodeRef.value));
  for (const [tag, item] of DETAILS_INNER) {
    const field = firstField(fields, tag);
    if (!field) continue;
    if (field.wireType !== 2) throw new GiaReadError("details 内层字段 " + tag + " 期望 message");
    result.innerTag = tag;
    result.innerSlot = item.slot;
    result.value = item.decode ? item.decode(field.value) : { bytes: field.value.length };
    break;
  }
  return result;
}

const DATA_ONEOF = new Map([
  [11, "transform"],
  [12, "name"],
  [14, "type"],
  [72, "empty72"],
  [73, "empty73"],
  [74, "empty74"],
  [75, "empty75"],
  [76, "empty76"],
  [77, "empty77"],
  [78, "empty78"],
  [79, "empty79"],
  [80, "empty80"],
  [81, "empty81"],
  [82, "empty82"],
  [83, "empty83"],
  [84, "empty84"],
  [85, "empty85"],
  [86, "empty86"],
]);

// data oneof 空串标记 → 槽位语义名（与 CONTRACT §4 / CLIENT_DATA_SCHEMA 对齐）
const DATA_SLOT_BY_ONEOF = new Map([
  ["transform", "transform"],
  ["name", "name"],
  ["type", "type"],
  ["empty73", "generic"],
  ["empty74", "textConfig"],
  ["empty75", "cursorConfig"],
  ["empty76", "templateRef"],
  ["empty77", "footer"],
  ["empty78", "container"],
  ["empty79", "gridView"],
  ["empty80", "buttonPreset"],
  ["empty81", "textConfig2"],
  ["empty82", "keyHint"],
  ["empty83", "imageSlot"],
  ["empty84", "imageConfig"],
  ["empty85", "effectSlot"],
  ["empty86", "fullscreenEffectSlot"],
]);

function decodeWrapperVarint(bytes) {
  if (!bytes || bytes.length === 0) return null;
  return firstVarint(messageFields(bytes), 501);
}

function decodeWrapperString(bytes) {
  if (!bytes || bytes.length === 0) return null;
  return firstString(messageFields(bytes), 501);
}

function decodeWrapperGuidList(bytes) {
  if (!bytes || bytes.length === 0) return [];
  return repeatedVarints(messageFields(bytes), 501);
}

function decodeData(bytes) {
  const fields = messageFields(bytes);
  const entry = {
    slot: null,
    oneof: null,
    field501: firstVarint(fields, 501),
    field502: firstVarint(fields, 502),
    value: null,
    details: null,
    unknown: [],
  };
  for (const [tag, kind] of DATA_ONEOF) {
    const field = firstField(fields, tag);
    if (!field) continue;
    entry.oneof = kind;
    entry.slot = DATA_SLOT_BY_ONEOF.get(kind) ?? kind;
    if (kind === "transform") entry.value = decodeTransform(field.value);
    else if (kind === "name") entry.value = decodeWrapperString(field.value);
    else if (kind === "type") entry.value = decodeField14(field.value);
    else entry.value = field.wireType === 2 ? { bytes: field.value.length } : { varint: field.value };
    break;
  }
  const details = firstField(fields, 503);
  if (details) {
    if (details.wireType !== 2) throw new GiaReadError("Data.details 期望 message");
    entry.details = decodeDetails(details.value, entry.slot);
  }
  for (const field of fields) {
    if (field.field === 501 || field.field === 502 || field.field === 503) continue;
    if (DATA_ONEOF.has(field.field)) {
      const kind = DATA_ONEOF.get(field.field);
      if (kind !== entry.oneof) entry.unknown.push(field.field);
    } else {
      entry.unknown.push(field.field);
    }
  }
  return entry;
}

const INFO_ONEOF = new Map([
  [11, "guid"],
  [12, "index"],
  [14, "related"],
  [15, "empty15"],
  [16, "empty16"],
]);

function decodeInfoDetails(bytes) {
  const fields = messageFields(bytes);
  return {
    field501: firstVarint(fields, 501),
    field502: firstVarint(fields, 502),
    field503: firstVarint(fields, 503),
    empty15: firstString(fields, 15),
    empty17: firstString(fields, 17),
  };
}

function decodeInfo(bytes) {
  const fields = messageFields(bytes);
  const entry = {
    kind: null,
    value: null,
    field501: firstVarint(fields, 501),
    field502: firstVarint(fields, 502),
    details: null,
  };
  for (const [tag, kind] of INFO_ONEOF) {
    const field = firstField(fields, tag);
    if (!field) continue;
    entry.kind = kind;
    if (kind === "guid" || kind === "index") entry.value = decodeWrapperVarint(field.value);
    else if (kind === "related") entry.value = decodeWrapperGuidList(field.value);
    else entry.value = field.wireType === 2 && field.value.length ? new TextDecoder().decode(field.value) : "";
    break;
  }
  const details = firstField(fields, 503);
  if (details) {
    if (details.wireType !== 2) throw new GiaReadError("Info.details 期望 message");
    entry.details = decodeInfoDetails(details.value);
  }
  return entry;
}

/** 解 UiControlGroup.ContentWrapper。 */
export function decodeContentWrapper(bytes) {
  const fields = messageFields(bytes);
  return {
    guid: firstVarint(fields, 501),
    info: subMessageBytes(fields, 502).map(decodeInfo),
    children: repeatedVarints(fields, 503),
    parent: firstVarint(fields, 504),
    data: subMessageBytes(fields, 505).map(decodeData),
  };
}

/** 解一个 GraphUnit。 */
export function decodeGraphUnit(bytes) {
  const fields = messageFields(bytes);
  const ui = firstField(fields, 19);
  let content = null;
  if (ui) {
    if (ui.wireType !== 2) throw new GiaReadError("GraphUnit.ui 期望 message");
    const contentField = firstField(messageFields(ui.value), 1);
    if (contentField) {
      if (contentField.wireType !== 2) throw new GiaReadError("UiControlGroup.content 期望 message");
      content = decodeContentWrapper(contentField.value);
    }
  }
  return {
    id: firstField(fields, 1) ? decodeNodeRef(messageFields(firstField(fields, 1).value)) : null,
    relatedIds: subMessages(fields, 2).map(decodeNodeRef),
    name: firstString(fields, 3),
    which: firstVarint(fields, 5),
    ui: { content },
  };
}

/**
 * 解 Root payload（不含 20B 文件头/4B 尾）。
 * @returns {{gameVersion:string|null, filePath:string|null, modeFlag:number|null, graph:object[], accessories:object[]}}
 */
export function decodeGiaPayload(payload) {
  const fields = messageFields(payload);
  return {
    graph: subMessageBytes(fields, 1).map(decodeGraphUnit),
    accessories: subMessageBytes(fields, 2).map(decodeGraphUnit),
    filePath: firstString(fields, 3),
    modeFlag: firstVarint(fields, 4),
    gameVersion: firstString(fields, 5),
  };
}

function readU32(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

/**
 * 读 GIA 文件外壳：20B 头 + payload + 4B 尾。
 * @returns {{ok:boolean, errors:string[], header:object|null, payload:Uint8Array|null}}
 */
export function readGiaEnvelope(bytes) {
  const errors = [];
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const header = {
    totalLength: null,
    version: null,
    headTag: null,
    kind: null,
    payloadLength: null,
  };
  if (input.length < GIA_ENVELOPE_BYTES) {
    errors.push("envelope.length: 文件短于 24B（20B 头 + 4B 尾）");
    return { ok: false, errors, header, payload: null };
  }
  header.totalLength = readU32(input, 0);
  header.version = readU32(input, 4);
  header.headTag = readU32(input, 8);
  header.kind = readU32(input, 12);
  header.payloadLength = readU32(input, 16);
  if (header.totalLength !== input.length - 4) {
    errors.push("envelope.totalLength: 头字段 " + header.totalLength + " ≠ 文件长度 " + input.length + " - 4");
  }
  if (header.version !== 1) errors.push("envelope.version: 期望 1，实际 " + header.version);
  if (header.headTag !== GIA_HEAD_TAG) {
    errors.push("envelope.headTag: 期望 0x" + GIA_HEAD_TAG.toString(16) + "，实际 0x" + header.headTag.toString(16));
  }
  if (header.kind !== 3) errors.push("envelope.kind: 期望 3，实际 " + header.kind);
  if (header.payloadLength !== input.length - GIA_ENVELOPE_BYTES) {
    errors.push("envelope.payloadLength: 头字段 " + header.payloadLength + " ≠ 文件长度 - 24");
    return { ok: false, errors, header, payload: null };
  }
  const tail = readU32(input, GIA_HEADER_BYTES + header.payloadLength);
  if (tail !== GIA_TAIL_TAG) {
    errors.push("envelope.tailTag: 期望 0x" + GIA_TAIL_TAG.toString(16) + "，实际 0x" + tail.toString(16));
  }
  return {
    ok: errors.length === 0,
    errors,
    header,
    payload: input.subarray(GIA_HEADER_BYTES, GIA_HEADER_BYTES + header.payloadLength),
  };
}

/**
 * 解一个 GIA 文件的 payload。
 * @returns {{root:{gameVersion:string|null, filePath:string|null, modeFlag:number|null, graph:object[], accessories:object[]}, graph:object[], accessories:object[]}}
 */
export function decodeGia(bytes) {
  const envelope = readGiaEnvelope(bytes);
  if (!envelope.ok) {
    throw new GiaReadError("GIA 外壳不合法：\n" + envelope.errors.join("\n"));
  }
  const payload = decodeGiaPayload(envelope.payload);
  return {
    root: payload,
    graph: payload.graph,
    accessories: payload.accessories,
  };
}

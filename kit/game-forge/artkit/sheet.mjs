// artkit/sheet.mjs — 一图多素材：按 sheetSpec 固定网格切图 + 品红去背（零依赖）。
//
// 设计取舍：生成阶段把「网格 / 单元格尺寸 / 背景色 / 命名顺序」写进 prompt（generate.mjs），
// 切图阶段只做确定性几何切分。同一份 sheetSpec 同时被模型、人工、脚本消费：
//   sheetSpec = { image?, cols, rows, cell:{w,h}, margin?, gap?, keyColor?, keyTolerance?,
//                 keyFeather?, trim?, alphaThreshold?, cells?:[{name?, kind?, skip?}] }
// 输出帧 { name, kind, w, h, rgba, x, y, sourceRect, trim }，越界/空单元格跳过并记 warnings。
import { decodePNG } from './ingest.mjs';
import { ArtkitError, fail } from './errors.mjs';
import { hexToRgb } from './palette.mjs';

export const SHEET_SCHEMA_VERSION = 1;

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toInt(value, where, fallback, minimum) {
  if (value == null) {
    if (fallback != null) return fallback;
    fail(where + ' 缺失，需要整数');
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum) {
    fail(where + ' 必须是 >= ' + minimum + ' 的整数，收到 ' + JSON.stringify(value));
  }
  return number;
}

/* ------------------------------ sheetSpec ------------------------------ */
/**
 * 规范化 sheetSpec：补默认值、校验几何、归一化 cells 与 keyColor。
 * 返回对象带不可枚举的 __sheet 标记，重复规范化时直接复用。
 */
export function normalizeSheetSpec(spec) {
  if (!isRecord(spec)) fail('sheetSpec 必须是对象');
  const cols = toInt(spec.cols, 'sheetSpec.cols', null, 1);
  const rows = toInt(spec.rows, 'sheetSpec.rows', null, 1);
  if (cols * rows > 4096) fail('sheetSpec: 网格过大（' + cols + 'x' + rows + '），最多 4096 格');
  if (!isRecord(spec.cell)) fail('sheetSpec.cell 必须是 { w, h } 对象');
  const cell = {
    w: toInt(spec.cell.w, 'sheetSpec.cell.w', null, 1),
    h: toInt(spec.cell.h, 'sheetSpec.cell.h', null, 1),
  };
  const margin = toInt(spec.margin, 'sheetSpec.margin', 0, 0);
  const gap = toInt(spec.gap, 'sheetSpec.gap', 0, 0);
  const alphaThreshold = toInt(spec.alphaThreshold, 'sheetSpec.alphaThreshold', 8, 0);
  const keyTolerance = toInt(spec.keyTolerance, 'sheetSpec.keyTolerance', 20, 0);
  const keyFeather = toInt(spec.keyFeather, 'sheetSpec.keyFeather', keyTolerance, 0);
  let keyColor = null;
  if (spec.keyColor != null) {
    if (typeof spec.keyColor !== 'string') fail('sheetSpec.keyColor 必须是 #rrggbb 字符串或 null');
    keyColor = spec.keyColor;
    hexToRgb(keyColor);
  }
  let trim = null;
  if (spec.trim === true) {
    trim = { padding: 0, alphaThreshold };
  } else if (isRecord(spec.trim)) {
    trim = {
      padding: toInt(spec.trim.padding, 'sheetSpec.trim.padding', 0, 0),
      alphaThreshold: toInt(spec.trim.alphaThreshold, 'sheetSpec.trim.alphaThreshold', alphaThreshold, 0),
    };
  } else if (spec.trim != null && spec.trim !== false) {
    fail('sheetSpec.trim 必须是 true / false / { padding?, alphaThreshold? }');
  }
  const cellCount = cols * rows;
  const rawCells = spec.cells == null ? [] : spec.cells;
  if (!Array.isArray(rawCells)) fail('sheetSpec.cells 必须是数组');
  if (rawCells.length > cellCount) {
    fail('sheetSpec.cells 有 ' + rawCells.length + ' 项，超过网格容量 ' + cellCount);
  }
  const cells = rawCells.map((entry, index) => {
    const where = 'sheetSpec.cells[' + index + ']';
    if (typeof entry === 'string') return { name: entry, kind: null, skip: false };
    if (!isRecord(entry)) fail(where + ' 必须是字符串或 { name?, kind?, skip? } 对象');
    const name = entry.name == null ? null : String(entry.name).trim();
    if (entry.name != null && !name) fail(where + '.name 不能为空字符串');
    return {
      name: name || null,
      kind: entry.kind == null ? null : String(entry.kind),
      skip: entry.skip === true,
    };
  });
  const result = {
    schemaVersion: SHEET_SCHEMA_VERSION,
    image: typeof spec.image === 'string' ? spec.image : null,
    cols,
    rows,
    cell,
    margin,
    gap,
    keyColor,
    keyTolerance,
    keyFeather,
    alphaThreshold,
    trim,
    cells,
  };
  Object.defineProperty(result, '__sheet', { value: true, enumerable: false });
  return result;
}

function ensureSpec(spec) {
  return isRecord(spec) && spec.__sheet === true ? spec : normalizeSheetSpec(spec);
}

/** 网格总尺寸（不含外部留白外的像素；用于校验生成图尺寸）。 */
export function sheetGeometry(specInput) {
  const spec = ensureSpec(specInput);
  return {
    width: spec.margin * 2 + spec.cols * spec.cell.w + (spec.cols - 1) * spec.gap,
    height: spec.margin * 2 + spec.rows * spec.cell.h + (spec.rows - 1) * spec.gap,
    cols: spec.cols,
    rows: spec.rows,
    cell: { w: spec.cell.w, h: spec.cell.h },
    margin: spec.margin,
    gap: spec.gap,
  };
}

/** 第 index 格（阅读序：从左到右、从上到下）在整图中的像素矩形。 */
export function cellRect(specInput, index) {
  const spec = ensureSpec(specInput);
  if (!Number.isInteger(index) || index < 0 || index >= spec.cols * spec.rows) {
    fail('cellRect: index 超出范围（0..' + (spec.cols * spec.rows - 1) + '），收到 ' + index);
  }
  const col = index % spec.cols;
  const row = Math.floor(index / spec.cols);
  return {
    index,
    col,
    row,
    x: spec.margin + col * (spec.cell.w + spec.gap),
    y: spec.margin + row * (spec.cell.h + spec.gap),
    w: spec.cell.w,
    h: spec.cell.h,
  };
}

/* ------------------------------ 图像输入 ------------------------------ */
/** PNG Buffer / Uint8Array / 已解码 { width, height, rgba } → 统一图像对象。 */
export function resolveSheetImage(input) {
  if (Buffer.isBuffer(input)) return decodePNG(input);
  if (input instanceof Uint8Array) return decodePNG(Buffer.from(input));
  if (isRecord(input)) {
    const { width, height, rgba } = input;
    if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
      fail('resolveSheetImage: { width, height, rgba } 的 width/height 必须是正整数');
    }
    if (!rgba || typeof rgba.length !== 'number' || rgba.length < width * height * 4) {
      fail('resolveSheetImage: rgba 长度不足（需要 ' + width * height * 4 + '）');
    }
    return {
      width,
      height,
      rgba: rgba instanceof Uint8Array ? rgba : Uint8Array.from(rgba),
    };
  }
  fail('resolveSheetImage: 需要 PNG Buffer 或 { width, height, rgba } 图像对象，收到 ' + typeof input);
}

function distance(r, g, b, key) {
  const dr = r - key.r;
  const dg = g - key.g;
  const db = b - key.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * keyColor 去背：容差内全透明；容差..容差+羽化 之间做 alpha 羽化（边缘半透明），
 * 完全透明的像素把 RGB 清零，避免引擎混出紫边。返回新图像，不修改输入。
 */
export function removeKeyColor(imageInput, specInput) {
  const image = resolveSheetImage(imageInput);
  const spec = ensureSpec(specInput);
  const src = image.rgba;
  const out = Uint8Array.from(src);
  const stats = { removed: 0, feathered: 0 };
  if (!spec.keyColor) return { width: image.width, height: image.height, rgba: out, stats };
  const key = hexToRgb(spec.keyColor);
  const tolerance = spec.keyTolerance;
  const feather = spec.keyFeather;
  for (let offset = 0; offset < out.length; offset += 4) {
    const alpha = src[offset + 3];
    if (alpha === 0) {
      out[offset] = 0;
      out[offset + 1] = 0;
      out[offset + 2] = 0;
      continue;
    }
    const d = distance(src[offset], src[offset + 1], src[offset + 2], key);
    if (d <= tolerance) {
      out[offset] = 0;
      out[offset + 1] = 0;
      out[offset + 2] = 0;
      out[offset + 3] = 0;
      stats.removed += 1;
    } else if (feather > 0 && d < tolerance + feather) {
      const t = (d - tolerance) / feather;
      const next = Math.round(alpha * t);
      if (next <= 0) {
        out[offset] = 0;
        out[offset + 1] = 0;
        out[offset + 2] = 0;
        out[offset + 3] = 0;
      } else {
        out[offset + 3] = next;
        stats.feathered += 1;
      }
    }
  }
  return { width: image.width, height: image.height, rgba: out, stats };
}

/* ------------------------------ 区域工具 ------------------------------ */
function extractRegion(rgba, width, rect, alphaThreshold) {
  const region = new Uint8Array(rect.w * rect.h * 4);
  let opaque = 0;
  let minX = rect.w;
  let minY = rect.h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < rect.h; y += 1) {
    const srcRow = ((rect.y + y) * width + rect.x) * 4;
    const dstRow = y * rect.w * 4;
    for (let x = 0; x < rect.w; x += 1) {
      const src = srcRow + x * 4;
      const dst = dstRow + x * 4;
      region[dst] = rgba[src];
      region[dst + 1] = rgba[src + 1];
      region[dst + 2] = rgba[src + 2];
      region[dst + 3] = rgba[src + 3];
      if (rgba[src + 3] > alphaThreshold) {
        opaque += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  return {
    rgba: region,
    opaque,
    bbox: maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
  };
}

function cropRegion(region, regionW, bbox) {
  const out = new Uint8Array(bbox.w * bbox.h * 4);
  for (let y = 0; y < bbox.h; y += 1) {
    const srcRow = (y * regionW + bbox.x) * 4;
    out.set(region.subarray(srcRow, srcRow + bbox.w * 4), y * bbox.w * 4);
  }
  return out;
}

/**
 * 按 sheetSpec 切图。
 * @param input PNG Buffer 或 { width, height, rgba }
 * @param spec sheetSpec（或已规范化对象）
 * @param options { strict?:boolean } strict=true 时越界直接抛错，否则跳过并记 warning
 * @returns {{spec, frames: Array, warnings: string[], source: {width,height}, stats}}
 */
export function sliceSheet(input, spec, options = {}) {
  const normalized = ensureSpec(spec);
  const image = resolveSheetImage(input);
  const strict = options.strict === true;
  const warnings = [];
  const keyed = removeKeyColor(image, normalized);
  const grid = normalized.cols * normalized.rows;
  if (normalized.cells.length > 0 && normalized.cells.length < grid) {
    warnings.push('sheetSpec.cells 只有 ' + normalized.cells.length + ' 项，剩余 ' + (grid - normalized.cells.length) + ' 格使用自动命名 cell-r#c#');
  }
  const frames = [];
  let skipped = 0;
  for (let index = 0; index < grid; index += 1) {
    const provided = normalized.cells[index] || null;
    const rect = cellRect(normalized, index);
    const autoName = 'cell-r' + (rect.row + 1) + 'c' + (rect.col + 1);
    const name = provided && provided.name ? provided.name : autoName;
    if (provided && provided.skip) {
      skipped += 1;
      continue;
    }
    if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > image.width || rect.y + rect.h > image.height) {
      const message = '单元格 "' + name + '" 越界：需要 (' + rect.x + ',' + rect.y + ') ' + rect.w + 'x' + rect.h +
        '，图像只有 ' + image.width + 'x' + image.height + '；已跳过';
      if (strict) fail(message);
      warnings.push(message);
      skipped += 1;
      continue;
    }
    const content = extractRegion(keyed.rgba, keyed.width, rect, normalized.alphaThreshold);
    const where = '单元格 "' + name + '"（col ' + (rect.col + 1) + ' row ' + (rect.row + 1) + '）';
    if (content.opaque === 0) {
      warnings.push(where + ' 去背后为空（整格背景色/透明），已跳过');
      skipped += 1;
      continue;
    }
    const frame = {
      name,
      kind: provided && provided.kind ? provided.kind : null,
      w: rect.w,
      h: rect.h,
      rgba: content.rgba,
      x: rect.x,
      y: rect.y,
      sourceRect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
      trim: null,
      opaque: content.opaque,
    };
    if (normalized.trim) {
      const padding = normalized.trim.padding;
      const left = Math.max(0, content.bbox.x - padding);
      const top = Math.max(0, content.bbox.y - padding);
      const right = Math.min(rect.w, content.bbox.x + content.bbox.w + padding);
      const bottom = Math.min(rect.h, content.bbox.y + content.bbox.h + padding);
      const bbox = { x: left, y: top, w: right - left, h: bottom - top };
      frame.rgba = cropRegion(content.rgba, rect.w, bbox);
      frame.w = bbox.w;
      frame.h = bbox.h;
      frame.x = rect.x + bbox.x;
      frame.y = rect.y + bbox.y;
      frame.trim = { left: bbox.x, top: bbox.y };
    }
    frames.push(frame);
  }
  return {
    spec: normalized,
    frames,
    warnings,
    source: { width: image.width, height: image.height },
    stats: {
      cells: grid,
      frames: frames.length,
      skipped,
      keyed: keyed.stats,
      trim: normalized.trim != null,
    },
  };
}

export { ArtkitError };

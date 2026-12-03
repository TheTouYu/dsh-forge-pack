// artkit/ingest.mjs — 参考图/美术来源登记（零依赖，纯 Node）。
// 输入：参考图清单 [{ path, sourceType, license, model?, prompt?, seed?, note?, createdAt? }]
// 输出：统一条目（含解码后的 RGBA），不可读图像明确报错，绝不静默跳过。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { ArtkitError, fail } from './errors.mjs';

export const SOURCE_TYPES = ['original-work', 'ai-generated', 'commissioned', 'procedural-placeholder'];

export const SOURCE_TYPE_LABELS = {
  'original-work': '原著/原作参考图',
  'ai-generated': 'AI 生成（GPT 图片模型等）',
  commissioned: '委托画师/外包',
  'procedural-placeholder': '程序化占位（不得作为交付美术）',
};

/* ---------------------------- PNG 解码 ---------------------------- *
 * 只实现最小子集：8-bit、colorType 6(RGBA)/2(RGB)、非隔行。
 * 出口是 { width, height, rgba: Uint8Array }，与 assetkit 像素数据同构。
 * ------------------------------------------------------------------ */
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function decodePNG(buffer) {
  if (!Buffer.isBuffer(buffer)) fail('decodePNG: 需要 Buffer，收到 ' + typeof buffer);
  if (buffer.length < 8 || PNG_SIGNATURE.some((byte, i) => buffer[i] !== byte)) {
    fail('PNG 解码失败：不是合法 PNG（缺少 8 字节签名）');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) fail('PNG 解码失败：' + type + ' 块越界（文件被截断？）');
    if (type === 'IHDR') {
      if (length < 13) fail('PNG 解码失败：IHDR 长度异常');
      width = buffer.readUInt32BE(dataStart);
      height = buffer.readUInt32BE(dataStart + 4);
      bitDepth = buffer[dataStart + 8];
      colorType = buffer[dataStart + 9];
      interlace = buffer[dataStart + 12];
    } else if (type === 'IDAT') {
      idat.push(buffer.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }
  if (!width || !height) fail('PNG 解码失败：缺少 IHDR 或宽高为 0');
  if (width * height > 16 * 1024 * 1024) fail('PNG 解码失败：图像过大（' + width + 'x' + height + '），请先缩小参考图');
  if (bitDepth !== 8) fail('PNG 解码失败：只支持 8-bit 位深（当前 ' + bitDepth + '-bit）');
  if (colorType !== 6 && colorType !== 2) fail('PNG 解码失败：只支持 RGBA(6)/RGB(2) 颜色类型（当前 ' + colorType + '）');
  if (interlace !== 0) fail('PNG 解码失败：不支持隔行扫描 PNG，请先转成普通 PNG');
  if (idat.length === 0) fail('PNG 解码失败：缺少 IDAT 数据');
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const expected = (stride + 1) * height;
  const raw = inflateSync(Buffer.concat(idat));
  if (raw.length < expected) fail('PNG 解码失败：解压数据不足（' + raw.length + ' < ' + expected + '）');
  const out = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const row = raw.subarray(rowStart + 1, rowStart + 1 + stride);
    const current = new Uint8Array(stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? current[x - channels] : 0;
      const b = previous[x];
      const c = x >= channels ? previous[x - channels] : 0;
      let value = row[x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) {
        fail('PNG 解码失败：未知行过滤器类型 ' + filter);
      }
      current[x] = value & 0xff;
    }
    for (let x = 0; x < width; x += 1) {
      const src = x * channels;
      const dst = (y * width + x) * 4;
      out[dst] = current[src];
      out[dst + 1] = current[src + 1];
      out[dst + 2] = current[src + 2];
      out[dst + 3] = channels === 4 ? current[src + 3] : 255;
    }
    previous = current;
  }
  return { width, height, rgba: out };
}

/* ------------------------- 清单与条目规范化 ------------------------- */
function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function slugify(value) {
  const base = String(value).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'source';
}

function normalizePixels(raw, where) {
  if (!isRecord(raw)) fail(where + ' 必须是 { width, height, rgba } 对象');
  const width = raw.width;
  const height = raw.height;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    fail(where + ' 的 width/height 必须是正整数');
  }
  if (!raw.rgba || typeof raw.rgba.length !== 'number') fail(where + ' 缺少 rgba 像素数组');
  if (raw.rgba.length < width * height * 4) {
    fail(where + ' 的 rgba 长度不足：' + raw.rgba.length + ' < ' + width * height * 4);
  }
  const rgba = raw.rgba instanceof Uint8Array ? raw.rgba.subarray(0, width * height * 4) : Uint8Array.from(raw.rgba.slice(0, width * height * 4));
  return { width, height, rgba };
}

export function normalizeSource(raw, index = 0) {
  const where = 'sources[' + index + ']';
  if (!isRecord(raw)) fail(where + ' 必须是对象');
  const path = typeof raw.path === 'string' && raw.path.trim() ? raw.path.trim() : null;
  if (!path) fail(where + ' 缺少 path（参考图相对清单文件的路径）');
  if (!raw.sourceType) fail(where + '（' + path + '）缺少 sourceType，可选：' + SOURCE_TYPES.join(' / '));
  if (!SOURCE_TYPES.includes(raw.sourceType)) {
    fail(where + '（' + path + '）的 sourceType 非法："' + raw.sourceType + '"，可选：' + SOURCE_TYPES.join(' / '));
  }
  const optionalString = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);
  let pixels = null;
  if (raw.pixels && typeof raw.pixels === 'object') pixels = normalizePixels(raw.pixels, where + '.pixels');
  else if (raw.rgba != null && raw.width != null && raw.height != null) {
    pixels = normalizePixels({ width: raw.width, height: raw.height, rgba: raw.rgba }, where);
  }
  const seed = raw.seed == null ? null : raw.seed;
  if (seed != null && typeof seed !== 'number' && typeof seed !== 'string') fail(where + ' 的 seed 必须是数字或字符串');
  const delivered = raw.delivered === true;
  return {
    id: optionalString(raw.id) || slugify(path),
    path,
    sourceType: raw.sourceType,
    license: optionalString(raw.license),
    model: optionalString(raw.model),
    prompt: optionalString(raw.prompt),
    seed,
    note: optionalString(raw.note),
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    delivered,
    pixels,
    resolvedPath: null,
    image: null,
    text: null,
    error: null,
  };
}

/* --------------------------- 清单加载 --------------------------- */
export function loadSourceManifest(filePath) {
  const absolute = resolve(filePath);
  if (!existsSync(absolute)) fail('找不到来源清单：' + absolute);
  const text = readFileSync(absolute, 'utf8');
  if (!text.trim()) fail('来源清单是空文件：' + absolute);
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    fail('来源清单不是合法 JSON：' + absolute + '（' + error.message + '）');
  }
  const sources = Array.isArray(data) ? data : isRecord(data) && Array.isArray(data.sources) ? data.sources : null;
  if (!sources) fail('来源清单必须是数组，或包含 sources 数组的对象：' + absolute);
  return {
    file: absolute,
    baseDir: dirname(absolute),
    schemaVersion: isRecord(data) && data.schemaVersion != null ? data.schemaVersion : 1,
    note: isRecord(data) && typeof data.note === 'string' ? data.note : null,
    sources,
  };
}

/* --------------------------- 像素加载 --------------------------- */
function loadEntryPixels(entry) {
  if (entry.pixels) {
    entry.image = { width: entry.pixels.width, height: entry.pixels.height, rgba: entry.pixels.rgba };
    return;
  }
  const absolute = entry.resolvedPath;
  if (!existsSync(absolute)) fail('参考图不存在：' + absolute + '（清单声明的 path 是 "' + entry.path + '"，README 建议先放图再登记）');
  const ext = extname(entry.path).toLowerCase();
  if (ext === '.png') {
    entry.image = decodePNG(readFileSync(absolute));
    return;
  }
  if (ext === '.json') {
    const text = readFileSync(absolute, 'utf8');
    try {
      entry.text = JSON.parse(text);
    } catch (error) {
      fail('参考 JSON 不是合法 JSON：' + absolute + '（' + error.message + '）');
    }
    return;
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    fail('JPEG 无法零依赖解码："' + absolute + '"；请先转成 PNG（画图工具/导出），或在清单条目里直接提供 pixels:{width,height,rgba}');
  }
  if (ext === '.rgba') {
    const width = entry.pixels ? entry.pixels.width : null;
    fail('裸 .rgba 需要清单条目提供 width/height；建议直接使用 pixels:{width,height,rgba}："' + entry.path + '"');
  }
  fail('不支持的参考图格式 "' + (ext || '(无后缀)') + '": ' + entry.path + '；支持 .png / .json / .rgba，或提供 pixels:{width,height,rgba}');
}

export function ingestSources(sources, options = {}) {
  const { strict = true, baseDir = process.cwd() } = options;
  if (!Array.isArray(sources)) fail('ingestSources: sources 必须是数组');
  if (sources.length === 0) fail('ingestSources: 来源清单为空，至少登记 1 条参考图/AI 生图来源');
  const entries = [];
  const issues = [];
  const usedIds = new Set();
  for (let index = 0; index < sources.length; index += 1) {
    const entry = normalizeSource(sources[index], index);
    let id = entry.id;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = entry.id + '-' + suffix;
      suffix += 1;
    }
    entry.id = id;
    usedIds.add(id);
    entry.resolvedPath = isAbsolute(entry.path) ? entry.path : resolve(baseDir, entry.path);
    try {
      loadEntryPixels(entry);
    } catch (error) {
      entry.error = error instanceof Error ? error.message : String(error);
      issues.push({ id: entry.id, path: entry.path, resolvedPath: entry.resolvedPath, message: entry.error });
    }
    entries.push(entry);
  }
  if (strict && issues.length > 0) {
    fail('参考图登记失败 ' + issues.length + ' 项：\n' + issues.map((issue) => ' - ' + issue.path + '：' + issue.message).join('\n'));
  }
  return { entries, issues, ok: issues.length === 0 };
}

export function ingestFromFile(filePath, options = {}) {
  const manifest = loadSourceManifest(filePath);
  const result = ingestSources(manifest.sources, Object.assign({ baseDir: manifest.baseDir }, options));
  return { manifestPath: manifest.file, baseDir: manifest.baseDir, entries: result.entries, issues: result.issues, ok: result.ok };
}

export { ArtkitError };

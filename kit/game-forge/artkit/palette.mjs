// artkit/palette.mjs — 参考图 → 主色板（频率量化 + 中位切割，零依赖）。
// 输出 [{ hex, count }]，并给出可直接写 assetkit palette 的键值对象；返回结果附 sourcePath。
import { ArtkitError, fail } from './errors.mjs';

const HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

export function normalizeHex(hex) {
  if (typeof hex !== 'string') fail('颜色必须是字符串，收到 ' + typeof hex);
  const match = hex.trim().match(HEX_RE);
  if (!match) fail('非法颜色 "' + hex + '"：需要 #rrggbb 或 #rgb');
  let value = match[1].toLowerCase();
  if (value.length === 3) value = value.split('').map((ch) => ch + ch).join('');
  return '#' + value;
}

export function hexToRgb(hex) {
  const value = normalizeHex(hex).slice(1);
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
  };
}

export function rgbToHex(r, g, b) {
  const clamp = (value) => Math.max(0, Math.min(255, Math.round(Number(value) || 0)));
  return '#' + [clamp(r), clamp(g), clamp(b)].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function assertImage(image, where) {
  if (!image || typeof image !== 'object') fail(where + ': 需要 { width, height, rgba } 图像对象');
  const { width, height, rgba } = image;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) fail(where + ': width/height 必须是正整数');
  if (!rgba || typeof rgba.length !== 'number') fail(where + ': 缺少 rgba 像素数组');
  if (rgba.length < width * height * 4) fail(where + ': rgba 长度不足（' + rgba.length + ' < ' + width * height * 4 + '）');
  return { width, height, rgba };
}

/** 统计不透明像素的精确颜色频率（用于色板提取/测试断言）。 */
export function collectColors(image, options = {}) {
  const { width, height, rgba } = assertImage(image, 'collectColors');
  const alphaThreshold = Number.isInteger(options.alphaThreshold) ? options.alphaThreshold : 8;
  const sample = Number.isInteger(options.sample) && options.sample > 0 ? options.sample : 1;
  const counts = new Map();
  for (let y = 0; y < height; y += sample) {
    for (let x = 0; x < width; x += sample) {
      const offset = (y * width + x) * 4;
      if (rgba[offset + 3] <= alphaThreshold) continue;
      const key = (rgba[offset] << 16) | (rgba[offset + 1] << 8) | rgba[offset + 2];
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  const colors = [];
  for (const [key, count] of counts) {
    colors.push({ r: (key >> 16) & 0xff, g: (key >> 8) & 0xff, b: key & 0xff, count });
  }
  colors.sort((a, b) => b.count - a.count || a.r - b.r || a.g - b.g || a.b - b.b);
  return colors;
}

function boxStats(box) {
  let total = 0;
  let minR = 255;
  let maxR = 0;
  let minG = 255;
  let maxG = 0;
  let minB = 255;
  let maxB = 0;
  for (const color of box) {
    total += color.count;
    if (color.r < minR) minR = color.r;
    if (color.r > maxR) maxR = color.r;
    if (color.g < minG) minG = color.g;
    if (color.g > maxG) maxG = color.g;
    if (color.b < minB) minB = color.b;
    if (color.b > maxB) maxB = color.b;
  }
  const rangeR = maxR - minR;
  const rangeG = maxG - minG;
  const rangeB = maxB - minB;
  const widest = rangeR >= rangeG && rangeR >= rangeB ? 'r' : rangeG >= rangeB ? 'g' : 'b';
  return { total, widest, maxRange: Math.max(rangeR, rangeG, rangeB) };
}

/** 中位切割（median cut）：按加权中位数把颜色盒递归劈开，取盒内加权平均色。 */
export function medianCutPalette(colors, target = 8) {
  if (!Array.isArray(colors) || colors.length === 0) fail('medianCutPalette: 颜色列表为空');
  if (!Number.isInteger(target) || target < 1 || target > 256) fail('medianCutPalette: target 必须是 1..256 的整数');
  let boxes = [colors.slice()];
  while (boxes.length < target) {
    let bestIndex = -1;
    let bestScore = 0;
    for (let index = 0; index < boxes.length; index += 1) {
      const box = boxes[index];
      if (box.length < 2) continue;
      const stats = boxStats(box);
      const score = stats.total * (stats.maxRange + 1);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }
    if (bestIndex < 0) break;
    const box = boxes[bestIndex];
    const stats = boxStats(box);
    const channel = stats.widest;
    const sorted = box.slice().sort((a, b) => a[channel] - b[channel] || a.count - b.count);
    const half = stats.total / 2;
    let accumulated = 0;
    let split = 1;
    for (let index = 0; index < sorted.length - 1; index += 1) {
      accumulated += sorted[index].count;
      if (accumulated >= half) {
        split = index + 1;
        break;
      }
    }
    boxes.splice(bestIndex, 1, sorted.slice(0, split), sorted.slice(split));
  }
  const merged = boxes.map((box) => {
    const stats = boxStats(box);
    const total = stats.total;
    const average = { r: 0, g: 0, b: 0 };
    for (const color of box) {
      average.r += color.r * color.count;
      average.g += color.g * color.count;
      average.b += color.b * color.count;
    }
    return {
      r: Math.round(average.r / total),
      g: Math.round(average.g / total),
      b: Math.round(average.b / total),
      count: total,
    };
  });
  merged.sort((a, b) => b.count - a.count || a.r - b.r || a.g - b.g || a.b - b.b);
  return merged;
}

/**
 * 从参考图提取主色板。
 * @returns {{colors: {hex:string,count:number}[], hexes: string[], assetkitPalette: Record<string,string>,
 *            distinctColors: number, alphaThreshold: number, sourcePath: string|null}}
 */
export function extractPalette(image, options = {}) {
  const count = Number.isInteger(options.count) ? options.count : 8;
  if (count < 1 || count > 256) fail('extractPalette: count 必须是 1..256 的整数');
  const alphaThreshold = Number.isInteger(options.alphaThreshold) ? options.alphaThreshold : 8;
  const sample = Number.isInteger(options.sample) && options.sample > 0 ? options.sample : 1;
  const colors = collectColors(image, { alphaThreshold, sample });
  if (colors.length === 0) {
    fail('extractPalette: 参考图没有可提取的不透明像素（alphaThreshold=' + alphaThreshold + '，整张图透明或采样过疏）');
  }
  const reduced = colors.length <= count ? colors : medianCutPalette(colors, count);
  const palette = reduced.map((color) => ({ hex: rgbToHex(color.r, color.g, color.b), count: color.count }));
  return {
    colors: palette,
    hexes: palette.map((entry) => entry.hex),
    assetkitPalette: toAssetkitPalette(palette),
    distinctColors: colors.length,
    alphaThreshold,
    sourcePath: typeof options.sourcePath === 'string' ? options.sourcePath : null,
  };
}

export function extractPaletteColors(image, options = {}) {
  return extractPalette(image, options).colors;
}

/** 可直接并入 assetkit/palette.js 的 { color1: '#rrggbb', ... } 形式。 */
export function toAssetkitPalette(palette, options = {}) {
  if (!Array.isArray(palette) || palette.length === 0) fail('toAssetkitPalette: 色板为空');
  const prefix = typeof options.prefix === 'string' && options.prefix ? options.prefix : 'color';
  const names = Array.isArray(options.names) ? options.names : null;
  const result = Object.create(null);
  palette.forEach((entry, index) => {
    const hex = normalizeHex(typeof entry === 'string' ? entry : entry.hex);
    const key = names && names[index] ? names[index] : prefix + (index + 1);
    result[key] = hex;
  });
  return Object.assign({}, result);
}

/** 最近色索引（RGB 欧氏距离，平局取较小索引，保证确定性）。 */
export function nearestPaletteIndex(r, g, b, paletteRgb) {
  let bestIndex = 0;
  let bestDistance = Infinity;
  for (let index = 0; index < paletteRgb.length; index += 1) {
    const color = paletteRgb[index];
    const dr = r - color.r;
    const dg = g - color.g;
    const db = b - color.b;
    const distance = dr * dr + dg * dg + db * db;
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  }
  return bestIndex;
}

export { ArtkitError };

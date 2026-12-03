// artkit/pixelize.mjs — 参考图 → 逻辑像素网格（区域平均降采样 + 最近色量化 + alpha 阈值）。
// 只返回数据/预览，不写 assets/dist；真正写盘由调用方（art-pipeline CLI）决定。
import { ArtkitError, fail } from './errors.mjs';
import { extractPalette, hexToRgb, normalizeHex, nearestPaletteIndex } from './palette.mjs';

const ASCII_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';

function assertImage(image) {
  if (!image || typeof image !== 'object') fail('pixelize: 需要 { width, height, rgba } 图像对象');
  const { width, height, rgba } = image;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) fail('pixelize: width/height 必须是正整数');
  if (!rgba || typeof rgba.length !== 'number' || rgba.length < width * height * 4) fail('pixelize: rgba 长度不足');
  return { width, height, rgba };
}

function normalizePaletteInput(palette, image, options) {
  if (palette == null) return extractPalette(image, { count: options.colors || 8 }).colors;
  if (!Array.isArray(palette) || palette.length === 0) fail('pixelize: palette 必须是非空数组（[{hex}] 或 ["#rrggbb"]）');
  return palette.map((entry, index) => {
    const hex = normalizeHex(typeof entry === 'string' ? entry : entry.hex);
    return { hex, count: typeof entry === 'object' && Number.isFinite(entry.count) ? entry.count : 0, index };
  });
}

function charForIndex(index, paletteLength) {
  if (index < 0) return '.';
  if (index < ASCII_CHARS.length) return ASCII_CHARS[index];
  return '+' + (index - ASCII_CHARS.length);
}

function previewRows(indices, cols, rows, paletteLength) {
  const lines = [];
  for (let y = 0; y < rows; y += 1) {
    let line = '';
    for (let x = 0; x < cols; x += 1) line += charForIndex(indices[y * cols + x], paletteLength);
    lines.push(line);
  }
  return lines;
}

/**
 * 参考图 → 像素网格。
 * @param image {width,height,rgba}
 * @param options {cols?, rows?, scale?, size?, palette?, colors?, alphaThreshold?, name?}
 *   scale 默认按长边压到 size（默认 32）逻辑像素；显式 cols/rows 优先。
 * @returns 帧数据 + 调色板索引 + ASCII 预览（不写文件）
 */
export function pixelize(image, options = {}) {
  const { width, height, rgba } = assertImage(image);
  const size = Number.isInteger(options.size) && options.size > 0 ? options.size : 32;
  const explicitScale = Number.isInteger(options.scale) && options.scale > 0 ? options.scale : null;
  const scale = explicitScale || Math.max(1, Math.round(Math.max(width, height) / size));
  let cols = Number.isInteger(options.cols) && options.cols > 0 ? options.cols : Math.max(1, Math.round(width / scale));
  let rows = Number.isInteger(options.rows) && options.rows > 0 ? options.rows : Math.max(1, Math.round(height / scale));
  if (options.cols && !options.rows) rows = Math.max(1, Math.round((height * cols) / width));
  if (options.rows && !options.cols) cols = Math.max(1, Math.round((width * rows) / height));
  if (cols * rows > 256 * 256) fail('pixelize: 逻辑网格过大（' + cols + 'x' + rows + '），请减小 cols/rows');
  const palette = normalizePaletteInput(options.palette, image, options);
  const paletteRgb = palette.map((entry) => hexToRgb(entry.hex));
  const alphaThreshold = Number.isInteger(options.alphaThreshold) ? options.alphaThreshold : 8;
  const frameW = cols;
  const frameH = rows;
  const frameRGBA = new Uint8Array(frameW * frameH * 4);
  const indices = new Int16Array(frameW * frameH).fill(-1);
  for (let ry = 0; ry < frameH; ry += 1) {
    const y0 = Math.floor((ry * height) / frameH);
    const y1 = Math.max(y0 + 1, Math.floor(((ry + 1) * height) / frameH));
    for (let rx = 0; rx < frameW; rx += 1) {
      const x0 = Math.floor((rx * width) / frameW);
      const x1 = Math.max(x0 + 1, Math.floor(((rx + 1) * width) / frameW));
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumAlpha = 0;
      let count = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const offset = (y * width + x) * 4;
          const alpha = rgba[offset + 3];
          sumAlpha += alpha;
          if (alpha <= alphaThreshold) continue;
          sumR += rgba[offset] * alpha;
          sumG += rgba[offset + 1] * alpha;
          sumB += rgba[offset + 2] * alpha;
          count += 1;
        }
      }
      const total = (x1 - x0) * (y1 - y0);
      const averageAlpha = sumAlpha / total;
      if (averageAlpha <= alphaThreshold || count === 0) continue;
      const r = Math.round(sumR / (count * 255));
      const g = Math.round(sumG / (count * 255));
      const b = Math.round(sumB / (count * 255));
      const paletteIndex = nearestPaletteIndex(r, g, b, paletteRgb);
      const color = paletteRgb[paletteIndex];
      const cell = ry * frameW + rx;
      indices[cell] = paletteIndex;
      frameRGBA[cell * 4] = color.r;
      frameRGBA[cell * 4 + 1] = color.g;
      frameRGBA[cell * 4 + 2] = color.b;
      frameRGBA[cell * 4 + 3] = 255;
    }
  }
  const lines = previewRows(indices, frameW, frameH, palette.length);
  return {
    w: frameW,
    h: frameH,
    source: { width, height },
    scale,
    palette: palette.map((entry) => entry.hex),
    alphaThreshold,
    frames: [
      {
        name: typeof options.name === 'string' && options.name ? options.name : 'frame_0',
        w: frameW,
        h: frameH,
        rgba: frameRGBA,
        indices,
      },
    ],
    preview: {
      kind: 'palette-index-ascii',
      cols: frameW,
      rows: frameH,
      palette: palette.map((entry) => entry.hex),
      indices: Array.from(indices),
      ascii: lines.join('\n'),
      lines,
    },
  };
}

/** 单帧便捷函数：返回可直接喂给 assetkit sheet/编码器的 { w, h, rgba }。 */
export function pixelizeFrame(image, options = {}) {
  const result = pixelize(image, options);
  const frame = result.frames[0];
  return { name: frame.name, w: frame.w, h: frame.h, data: frame.rgba, preview: result.preview };
}

export { ArtkitError };

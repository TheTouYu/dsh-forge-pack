// artkit/review.mjs — 生成图审核：尺寸 / 单元格非空 / 去背残色 / 格线残留 / 色板一致性 / 最小可辨识尺寸。
//
// 审核结果只用于「生成 → 人工筛选」这一步：errors 会阻塞进入切图/交付，
// warnings 必须由人看过再决定（例如调色板偏了 5% 也许可以接受）。
// 调色板一致性只 WARN 不阻塞：像素风允许少量高光/阴影越出色板，硬拦会误杀好图。
import { ArtkitError, fail } from './errors.mjs';
import { hexToRgb, normalizeHex } from './palette.mjs';
import {
  cellRect,
  normalizeSheetSpec,
  removeKeyColor,
  resolveSheetImage,
  sheetGeometry,
} from './sheet.mjs';

export const REVIEW_SCHEMA_VERSION = 1;

const DEFAULTS = {
  maxImagePixels: 16 * 1024 * 1024,
  minCellSize: 16,
  verySmallCellSize: 8,
  minOpaquePixels: 64,
  residuePixels: 8,
  outsidePixels: 0,
  paletteTolerance: 32,
  minPaletteCoverage: 0.9,
};

function toPaletteHexes(palette) {
  if (palette == null) return null;
  const list = Array.isArray(palette)
    ? palette
    : Array.isArray(palette.colors)
      ? palette.colors
      : Array.isArray(palette.hexes)
        ? palette.hexes
        : typeof palette === 'object' && !Array.isArray(palette) && !palette.colors
          ? Object.values(palette)
          : null;
  if (!list) fail('reviewSheet: palette 需要 ["#rrggbb"] / [{hex}] / assetkit palette 对象');
  if (list.length === 0) return null;
  return list.map((entry) => normalizeHex(typeof entry === 'string' ? entry : entry.hex));
}

function nearestDistance(color, paletteRgb) {
  let best = Infinity;
  for (const target of paletteRgb) {
    const dr = color.r - target.r;
    const dg = color.g - target.g;
    const db = color.b - target.b;
    const distance = dr * dr + dg * dg + db * db;
    if (distance < best) best = distance;
  }
  return Math.sqrt(best);
}

function countOpaque(rgba, alphaThreshold) {
  let count = 0;
  for (let offset = 3; offset < rgba.length; offset += 4) {
    if (rgba[offset] > alphaThreshold) count += 1;
  }
  return count;
}

/**
 * 审核一张生成 sheet。
 * @param input PNG Buffer 或 { width, height, rgba }
 * @param spec sheetSpec（可传预置对象/原始 JSON）
 * @param options {{ palette?, paletteTolerance?, minPaletteCoverage?, minCellSize?,
 *                   minOpaquePixels?, residuePixels?, outsidePixels?, allowSizeMismatch? }}
 * @returns {{ ok:boolean, errors:string[], warnings:string[], stats?:object }}
 */
export function reviewSheet(input, spec, options = {}) {
  const errors = [];
  const warnings = [];
  let image;
  let normalized;
  try {
    normalized = normalizeSheetSpec(spec);
    image = resolveSheetImage(input);
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : String(error)], warnings };
  }
  const settings = Object.assign({}, DEFAULTS, options && typeof options === 'object' ? options : {});
  const stats = {
    width: image.width,
    height: image.height,
    cells: [],
    outsidePixels: 0,
    paletteCoverage: null,
    distinctColors: null,
  };
  if (image.width * image.height > settings.maxImagePixels) {
    errors.push('图像过大：' + image.width + 'x' + image.height + '（上限 ' + settings.maxImagePixels + ' 像素），先缩小再生成/审核');
    return { ok: false, errors, warnings, stats };
  }
  const geometry = sheetGeometry(normalized);
  if (geometry.width > image.width || geometry.height > image.height) {
    errors.push('sheetSpec 需要 ' + geometry.width + 'x' + geometry.height + '，图像只有 ' + image.width + 'x' + image.height + '：至少一个单元格越界');
  } else if ((geometry.width !== image.width || geometry.height !== image.height) && settings.allowSizeMismatch !== true) {
    warnings.push('图像尺寸 ' + image.width + 'x' + image.height + ' 与 sheetSpec 计算值 ' + geometry.width + 'x' + geometry.height + ' 不一致；切图按左上角网格，多出的像素会被忽略');
  }

  const keyed = removeKeyColor(image, normalized);
  const grid = normalized.cols * normalized.rows;
  let insideMask = null;
  if (settings.outsidePixels >= 0) insideMask = new Uint8Array(image.width * image.height);
  let emptyCells = 0;
  let palettePixels = 0;
  const paletteHexes = toPaletteHexes(options.palette);
  const paletteRgb = paletteHexes ? paletteHexes.map((hex) => hexToRgb(hex)) : null;
  const keyRgb = normalized.keyColor ? hexToRgb(normalized.keyColor) : null;
  const colorCounts = new Map();

  for (let index = 0; index < grid; index += 1) {
    const rect = cellRect(normalized, index);
    const provided = normalized.cells[index] || null;
    const name = provided && provided.name ? provided.name : 'cell-r' + (rect.row + 1) + 'c' + (rect.col + 1);
    if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > image.width || rect.y + rect.h > image.height) {
      errors.push('单元格 "' + name + '" 越界：(' + rect.x + ',' + rect.y + ') ' + rect.w + 'x' + rect.h + '，图像 ' + image.width + 'x' + image.height);
      continue;
    }
    if (insideMask) {
      for (let y = rect.y; y < rect.y + rect.h; y += 1) {
        insideMask.fill(1, y * image.width + rect.x, y * image.width + rect.x + rect.w);
      }
    }
    let opaque = 0;
    let residue = 0;
    let minX = rect.w;
    let minY = rect.h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < rect.h; y += 1) {
      for (let x = 0; x < rect.w; x += 1) {
        const offset = ((rect.y + y) * image.width + rect.x + x) * 4;
        const alpha = keyed.rgba[offset + 3];
        if (alpha <= normalized.alphaThreshold) continue;
        opaque += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        const r = keyed.rgba[offset];
        const g = keyed.rgba[offset + 1];
        const b = keyed.rgba[offset + 2];
        if (keyRgb) {
          const dr = r - keyRgb.r;
          const dg = g - keyRgb.g;
          const db = b - keyRgb.b;
          const d = Math.sqrt(dr * dr + dg * dg + db * db);
          if (d > normalized.keyTolerance && d <= normalized.keyTolerance * 3) residue += 1;
        }
        if (paletteRgb) {
          palettePixels += 1;
          const key = (r << 16) | (g << 8) | b;
          colorCounts.set(key, (colorCounts.get(key) || 0) + 1);
        }
      }
    }
    const cellStats = {
      name,
      index,
      opaque,
      empty: opaque === 0,
      residue,
      content: maxX < 0 ? null : { w: maxX - minX + 1, h: maxY - minY + 1 },
    };
    stats.cells.push(cellStats);
    if (opaque === 0) {
      emptyCells += 1;
      warnings.push('单元格 "' + name + '" 去背后为空：生成图该格可能是纯背景，或 keyColor 容差把主体也吃掉了');
      continue;
    }
    if (normalized.cell.w < settings.verySmallCellSize || normalized.cell.h < settings.verySmallCellSize) {
      errors.push('单元格 "' + name + '" 画布 ' + normalized.cell.w + 'x' + normalized.cell.h + ' < ' + settings.verySmallCellSize + 'px，不可能可辨识');
    } else if (normalized.cell.w < settings.minCellSize || normalized.cell.h < settings.minCellSize) {
      warnings.push('单元格画布 ' + normalized.cell.w + 'x' + normalized.cell.h + ' 低于 ' + settings.minCellSize + 'px 建议值，像素细节可能看不清');
    }
    if (opaque < settings.minOpaquePixels) {
      warnings.push('单元格 "' + name + '" 只有 ' + opaque + ' 个不透明像素（< ' + settings.minOpaquePixels + '），主体可能过小/被去背吃掉');
    }
    if (residue > settings.residuePixels) {
      warnings.push('单元格 "' + name + '" 去背后有 ' + residue + ' 个接近 ' + normalized.keyColor + ' 的残色像素（品红紫边），需要二次去背或换背景色');
    }
  }
  if (emptyCells === grid) errors.push('所有单元格去背后都是空的：keyColor 可能选错，或生成图整体是纯背景');
  if (insideMask && settings.outsidePixels >= 0) {
    let outside = 0;
    for (let pixel = 0; pixel < insideMask.length; pixel += 1) {
      if (insideMask[pixel] === 0 && keyed.rgba[pixel * 4 + 3] > normalized.alphaThreshold) outside += 1;
    }
    stats.outsidePixels = outside;
    if (outside > settings.outsidePixels) {
      warnings.push('格线/留白区存在 ' + outside + ' 个非背景像素：可能是生成图带了格线、边框，或主体溢出到格间');
    }
  }
  if (paletteRgb && palettePixels > 0) {
    stats.distinctColors = colorCounts.size;
    let covered = 0;
    for (const [key, count] of colorCounts) {
      const color = { r: (key >> 16) & 0xff, g: (key >> 8) & 0xff, b: key & 0xff };
      if (nearestDistance(color, paletteRgb) <= settings.paletteTolerance) covered += count;
    }
    const coverage = covered / palettePixels;
    stats.paletteCoverage = coverage;
    stats.paletteSize = paletteHexes.length;
    if (coverage < settings.minPaletteCoverage) {
      warnings.push('调色板一致性 ' + Math.round(coverage * 100) + '%（阈值 ' + Math.round(settings.minPaletteCoverage * 100) +
        '%）：生成图有 ' + (100 - Math.round(coverage * 100)) + '% 像素偏离 ART-BIBLE 色板（tolerance ' + settings.paletteTolerance + '），交付前人工确认是否可接受');
    }
  }
  return { ok: errors.length === 0, errors, warnings, stats };
}

/**
 * 审核已切好的帧（art-slice 切完立刻用）：空帧 / 最小尺寸 / 调色板一致性。
 * @param frames sliceSheet 输出
 * @param options {{ palette?, minCellSize?, minOpaquePixels?, paletteTolerance?, minPaletteCoverage? }}
 */
export function reviewFrames(frames, options = {}) {
  const errors = [];
  const warnings = [];
  const settings = Object.assign({}, DEFAULTS, options && typeof options === 'object' ? options : {});
  if (!Array.isArray(frames)) return { ok: false, errors: ['reviewFrames: frames 必须是数组'], warnings };
  if (frames.length === 0) return { ok: false, errors: ['reviewFrames: frames 为空，没有可审核的素材'], warnings };
  const paletteHexes = toPaletteHexes(options.palette);
  const paletteRgb = paletteHexes ? paletteHexes.map((hex) => hexToRgb(hex)) : null;
  const stats = { frames: frames.length, cells: [], paletteCoverage: null };
  let palettePixels = 0;
  let colorCounts = new Map();
  frames.forEach((frame, index) => {
    if (!frame || !frame.rgba || !frame.w || !frame.h) {
      errors.push('frames[' + index + '] 缺少 w/h/rgba');
      return;
    }
    const opaque = countOpaque(frame.rgba, settings.alphaThreshold != null ? settings.alphaThreshold : 8);
    stats.cells.push({ name: frame.name || 'frame-' + index, opaque, empty: opaque === 0 });
    if (opaque === 0) {
      errors.push('帧 "' + (frame.name || index) + '" 是空帧');
      return;
    }
    if (opaque < settings.minOpaquePixels) {
      warnings.push('帧 "' + frame.name + '" 只有 ' + opaque + ' 个不透明像素（< ' + settings.minOpaquePixels + '）');
    }
    if (frame.w < settings.minCellSize || frame.h < settings.minCellSize) {
      warnings.push('帧 "' + frame.name + '" 尺寸 ' + frame.w + 'x' + frame.h + ' 小于 ' + settings.minCellSize + 'px');
    }
    if (paletteRgb) palettePixels += opaque;
    for (let offset = 0; offset < frame.rgba.length; offset += 4) {
      if (frame.rgba[offset + 3] <= 8) continue;
      const key = (frame.rgba[offset] << 16) | (frame.rgba[offset + 1] << 8) | frame.rgba[offset + 2];
      colorCounts.set(key, (colorCounts.get(key) || 0) + 1);
    }
  });
  if (paletteRgb && palettePixels > 0) {
    stats.distinctColors = colorCounts.size;
    let covered = 0;
    for (const [key, count] of colorCounts) {
      const color = { r: (key >> 16) & 0xff, g: (key >> 8) & 0xff, b: key & 0xff };
      if (nearestDistance(color, paletteRgb) <= settings.paletteTolerance) covered += count;
    }
    stats.paletteCoverage = covered / palettePixels;
    stats.paletteSize = paletteHexes.length;
    if (stats.paletteCoverage < settings.minPaletteCoverage) {
      warnings.push('切图后调色板一致性 ' + Math.round(stats.paletteCoverage * 100) + '%（阈值 ' +
        Math.round(settings.minPaletteCoverage * 100) + '%），偏离 ART-BIBLE 色板');
    }
  }
  return { ok: errors.length === 0, errors, warnings, stats };
}

export { ArtkitError };

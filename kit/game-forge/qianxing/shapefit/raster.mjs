/**
 * Antialiased software rasterizer for canonical Primitives.
 *
 * Coordinate convention (CONTRACT.md §1): continuous image-edge coordinates,
 * pixel (x, y) center at (x + 0.5, y + 0.5). Every primitive is rendered with
 * a one-pixel analytic coverage ramp, then alpha composited in list order
 * (primitives[0] = bottom, last = top).
 */

import { normalizePrimitive } from "./model.mjs";

const DEG_TO_RAD = Math.PI / 180;

function clamp01(value) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function shapeBounds(p) {
  const halfW = p.w / 2;
  const halfH = p.h / 2;
  const radians = p.angle * DEG_TO_RAD;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);

  if (p.type === "triangle") {
    const localVertices = [
      [0, -halfH],
      [halfW, halfH],
      [-halfW, halfH],
    ];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of localVertices) {
      const rx = cos * x - sin * y + p.cx;
      const ry = sin * x + cos * y + p.cy;
      if (rx < minX) minX = rx;
      if (rx > maxX) maxX = rx;
      if (ry < minY) minY = ry;
      if (ry > maxY) maxY = ry;
    }
    return { minX, minY, maxX, maxY };
  }

  // ellipse and rotated rect share the same rotated bounding-box formula
  const extentX = Math.hypot(halfW * cos, halfH * sin);
  const extentY = Math.hypot(halfW * sin, halfH * cos);
  return { minX: p.cx - extentX, maxX: p.cx + extentX, minY: p.cy - extentY, maxY: p.cy + extentY };
}

function coverageAt(p, px, py) {
  const radians = p.angle * DEG_TO_RAD;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = px - p.cx;
  const dy = py - p.cy;
  const lx = cos * dx + sin * dy;
  const ly = -sin * dx + cos * dy;
  const halfW = p.w / 2;
  const halfH = p.h / 2;

  if (p.type === "ellipse") {
    const nx = lx / halfW;
    const ny = ly / halfH;
    const distance = (Math.hypot(nx, ny) - 1) * Math.min(halfW, halfH);
    return clamp01(0.5 - distance);
  }

  if (p.type === "rect") {
    const distance = Math.max(Math.abs(lx) - halfW, Math.abs(ly) - halfH);
    return clamp01(0.5 - distance);
  }

  // triangle: signed distance to a convex polygon, outward normals
  const vertices = [
    [0, -halfH],
    [halfW, halfH],
    [-halfW, halfH],
  ];
  let distance = -Infinity;
  for (let index = 0; index < 3; index += 1) {
    const [x0, y0] = vertices[index];
    const [x1, y1] = vertices[(index + 1) % 3];
    const ex = x1 - x0;
    const ey = y1 - y0;
    const length = Math.hypot(ex, ey);
    if (length === 0) continue;
    const nx = ey / length;
    const ny = -ex / length;
    const edgeDistance = nx * (lx - x0) + ny * (ly - y0);
    if (edgeDistance > distance) distance = edgeDistance;
  }
  return clamp01(0.5 - distance);
}

/**
 * Rasterize one primitive's antialiased coverage over its pixel bounding box.
 *
 * @param {object} primitive canonical Primitive
 * @param {{ width: number, height: number }} size canvas size in pixels
 * @returns {{ bbox: {x:number,y:number,width:number,height:number}, coverage: Float32Array }}
 *          bbox is in integer pixel indices; coverage is row-major inside bbox.
 */
export function rasterizeCoverage(primitive, { width, height } = {}) {
  const p = normalizePrimitive(primitive);
  if (!Number.isInteger(width) || width <= 0) throw new Error("rasterizeCoverage: width must be a positive integer");
  if (!Number.isInteger(height) || height <= 0) throw new Error("rasterizeCoverage: height must be a positive integer");

  const bounds = shapeBounds(p);
  const x0 = Math.max(0, Math.floor(bounds.minX - 1));
  const x1 = Math.min(width - 1, Math.ceil(bounds.maxX + 1));
  const y0 = Math.max(0, Math.floor(bounds.minY - 1));
  const y1 = Math.min(height - 1, Math.ceil(bounds.maxY + 1));
  if (x0 > x1 || y0 > y1) {
    return { bbox: { x: 0, y: 0, width: 0, height: 0 }, coverage: new Float32Array(0) };
  }

  const bbox = { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  const coverage = new Float32Array(bbox.width * bbox.height);
  let offset = 0;
  for (let y = y0; y <= y1; y += 1) {
    const py = y + 0.5;
    for (let x = x0; x <= x1; x += 1) {
      const value = coverageAt(p, x + 0.5, py);
      coverage[offset] = value;
      offset += 1;
    }
  }
  return { bbox, coverage };
}

function normalizeBackground(background) {
  if (background === null || background === undefined) return null;
  if (!Array.isArray(background) || (background.length !== 3 && background.length !== 4)) {
    throw new Error("rasterizePrimitives: background must be null or [r, g, b] / [r, g, b, a]");
  }
  return background.map((value) => {
    if (!Number.isFinite(value)) throw new Error("rasterizePrimitives: background channels must be finite numbers");
    return Math.min(255, Math.max(0, value));
  });
}

/**
 * Rasterize primitives bottom-to-top onto a width x height RGBA canvas.
 *
 * @param {object[]} primitives canonical primitives, bottom first
 * @param {{ width: number, height: number, background?: number[]|null }} options
 *        background: null = transparent canvas, [r,g,b] = opaque canvas
 * @returns {{ data: Uint8ClampedArray }} RGBA8 image data (straight alpha)
 */
export function rasterizePrimitives(primitives, { width, height, background = null } = {}) {
  if (!Array.isArray(primitives)) throw new Error("rasterizePrimitives: primitives must be an array");
  if (!Number.isInteger(width) || width <= 0) throw new Error("rasterizePrimitives: width must be a positive integer");
  if (!Number.isInteger(height) || height <= 0) throw new Error("rasterizePrimitives: height must be a positive integer");
  const bg = normalizeBackground(background);

  const pixels = width * height;
  const canvas = new Float32Array(pixels * 4);
  if (bg) {
    const alpha = bg.length === 4 ? Math.min(1, Math.max(0, bg[3] / 255)) : 1;
    for (let index = 0; index < pixels; index += 1) {
      const offset = index * 4;
      canvas[offset] = bg[0];
      canvas[offset + 1] = bg[1];
      canvas[offset + 2] = bg[2];
      canvas[offset + 3] = alpha;
    }
  } else if (bg === null) {
    // transparent canvas: all zero
  }

  const normalized = primitives.map((primitive) => normalizePrimitive(primitive));

  for (const p of normalized) {
    if (p.alpha <= 0) continue;
    const { bbox, coverage } = rasterizeCoverage(p, { width, height });
    if (bbox.width === 0 || bbox.height === 0) continue;
    let coverageOffset = 0;
    for (let y = bbox.y; y < bbox.y + bbox.height; y += 1) {
      for (let x = bbox.x; x < bbox.x + bbox.width; x += 1) {
        const cov = coverage[coverageOffset];
        coverageOffset += 1;
        if (cov <= 0) continue;
        const sourceAlpha = p.alpha * cov;
        if (sourceAlpha <= 0) continue;
        const offset = (y * width + x) * 4;
        const destinationAlpha = canvas[offset + 3];
        const outAlpha = sourceAlpha + destinationAlpha * (1 - sourceAlpha);
        if (outAlpha <= 0) continue;
        const sourceWeight = sourceAlpha / outAlpha;
        const destinationWeight = (destinationAlpha * (1 - sourceAlpha)) / outAlpha;
        canvas[offset] = p.color[0] * sourceWeight + canvas[offset] * destinationWeight;
        canvas[offset + 1] = p.color[1] * sourceWeight + canvas[offset + 1] * destinationWeight;
        canvas[offset + 2] = p.color[2] * sourceWeight + canvas[offset + 2] * destinationWeight;
        canvas[offset + 3] = outAlpha;
      }
    }
  }

  const data = new Uint8ClampedArray(pixels * 4);
  for (let index = 0; index < pixels; index += 1) {
    const offset = index * 4;
    data[offset] = canvas[offset];
    data[offset + 1] = canvas[offset + 1];
    data[offset + 2] = canvas[offset + 2];
    data[offset + 3] = canvas[offset + 3] * 255;
  }
  return { data };
}

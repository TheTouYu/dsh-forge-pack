/**
 * Canonical Primitive model for qianxing/shapefit (CONTRACT.md §1).
 *
 * A Primitive is the only shape representation shared by every module:
 *   { type, cx, cy, w, h, angle, color, alpha }
 * - coordinates are image pixel coordinates (top-left origin, Y down);
 * - angle is degrees, positive = clockwise on screen (same sign as SVG rotate);
 * - color is [r, g, b] with integers 0..255; alpha is 0..1.
 */

export const SHAPE_TYPES = Object.freeze(["ellipse", "rect", "triangle"]);

const SHAPE_TYPE_SET = new Set(SHAPE_TYPES);

function roundTo(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Normalize an angle in degrees to (-180, 180].
 * 0 -> 0, 180 -> 180, -180 -> 180, 370 -> 10, -190 -> 170.
 */
export function angleDeg(deg) {
  if (!Number.isFinite(deg)) throw new Error(`angleDeg: angle must be finite (got ${deg})`);
  let angle = deg % 360;
  if (angle <= -180) angle += 360;
  else if (angle > 180) angle -= 360;
  // collapse -0
  if (angle === 0) return 0;
  return angle;
}

function normalizeColor(color) {
  if (!color || typeof color.length !== "number" || color.length < 3) {
    throw new Error("normalizePrimitive: color must be [r, g, b]");
  }
  const channels = [color[0], color[1], color[2]];
  for (const channel of channels) {
    if (!Number.isFinite(channel)) {
      throw new Error(`normalizePrimitive: color channels must be finite numbers (got ${channel})`);
    }
  }
  return channels.map((channel) => Math.min(255, Math.max(0, Math.round(channel))));
}

/**
 * Validate and canonicalize a Primitive.
 *
 * Rounding policy: cx/cy/w/h are rounded to 4 decimals, angle to 6 decimals,
 * alpha is clamped to [0, 1] and rounded to 6 decimals, color channels are
 * rounded and clamped to integers in 0..255. Anything non-finite, a wrong
 * type, or a non-positive w/h throws. Unknown extra fields are dropped.
 */
export function normalizePrimitive(primitive) {
  if (!primitive || typeof primitive !== "object") {
    throw new Error("normalizePrimitive: primitive must be an object");
  }
  const type = primitive.type;
  if (!SHAPE_TYPE_SET.has(type)) {
    throw new Error(`normalizePrimitive: invalid type "${String(type)}" (expected one of ${SHAPE_TYPES.join(", ")})`);
  }
  const cx = Number(primitive.cx);
  const cy = Number(primitive.cy);
  const w = Number(primitive.w);
  const h = Number(primitive.h);
  const angle = Number(primitive.angle ?? 0);
  const alpha = Number(primitive.alpha);
  for (const [name, value] of [["cx", cx], ["cy", cy], ["w", w], ["h", h], ["angle", angle], ["alpha", alpha]]) {
    if (!Number.isFinite(value)) {
      throw new Error(`normalizePrimitive: ${name} must be a finite number (got ${String(primitive[name] ?? value)})`);
    }
  }
  if (w <= 0 || h <= 0) {
    throw new Error(`normalizePrimitive: w and h must be > 0 (got ${w} x ${h})`);
  }
  const roundedW = roundTo(w, 4);
  const roundedH = roundTo(h, 4);
  if (roundedW <= 0 || roundedH <= 0) {
    throw new Error(`normalizePrimitive: w and h must be > 0 after rounding (got ${w} x ${h})`);
  }
  const normalized = {
    type,
    cx: roundTo(cx, 4),
    cy: roundTo(cy, 4),
    w: roundedW,
    h: roundedH,
    angle: roundTo(angleDeg(angle), 6),
    color: normalizeColor(primitive.color),
    alpha: roundTo(Math.min(1, Math.max(0, alpha)), 6),
  };
  // Optional marker for the full-canvas background rect parsed out of a
  // primitive SVG. It is not part of the geometric model, but keeping it lets
  // every downstream consumer (export/GIA/Lua/JSON) know this rect is the
  // template backdrop rather than a figure.
  if (primitive.isBackground === true) normalized.isBackground = true;
  return normalized;
}

/**
 * Convert a triangle whose cx/cy is its centroid into the bounding-box center
 * used by the canonical model (apex-up triangle inside the box).
 *
 * The canonical triangle (apex up, box center at (cx, cy), size w x h) has its
 * centroid at (cx, cy + h / 6) in image coordinates. This helper inverts that,
 * respecting the primitive rotation angle.
 */
export function triangleBoxCenter(primitive) {
  const p = normalizePrimitive(primitive);
  if (p.type !== "triangle") throw new Error("triangleBoxCenter: primitive must be a triangle");
  const offsetY = p.h / 6;
  const radians = (p.angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  // local centroid offset (0, +h/6) rotated by angle (screen clockwise positive)
  const offsetX = -sin * offsetY;
  const rotatedY = cos * offsetY;
  return { cx: roundTo(p.cx - offsetX, 4), cy: roundTo(p.cy - rotatedY, 4) };
}

export function parseColor(color) {
  if (!color) return [0, 0, 0, 0];
  if (typeof color === 'object') return color;
  let hex = String(color).trim();
  if (hex[0] === '#') hex = hex.slice(1);
  if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  if (hex.length === 6) hex += 'ff';
  if (hex.length === 8) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
      parseInt(hex.slice(6, 8), 16),
    ];
  }
  return [255, 0, 255, 255];
}

export function createPixels(w, h) {
  return new Uint8Array(w * h * 4);
}

export function setPixel(data, w, h, x, y, color) {
  const px = Math.round(x);
  const py = Math.round(y);
  if (px < 0 || py < 0 || px >= w || py >= h) return;
  const [r, g, b, a] = parseColor(color);
  const index = (py * w + px) * 4;
  data[index] = r;
  data[index + 1] = g;
  data[index + 2] = b;
  data[index + 3] = a;
}

export function blit(source, sw, sh, target, tw, th, dx, dy) {
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      const sx = x + dx;
      const sy = y + dy;
      if (sx < 0 || sy < 0 || sx >= tw || sy >= th) continue;
      const si = (y * sw + x) * 4;
      if (source[si + 3] === 0) continue;
      const ti = (sy * tw + sx) * 4;
      target[ti] = source[si];
      target[ti + 1] = source[si + 1];
      target[ti + 2] = source[si + 2];
      target[ti + 3] = source[si + 3];
    }
  }
}

export function upscaleNearest(data, w, h, scale) {
  if (scale === 1) return data.slice();
  const outW = w * scale;
  const outH = h * scale;
  const out = new Uint8Array(outW * outH * 4);
  for (let y = 0; y < outH; y += 1) {
    for (let x = 0; x < outW; x += 1) {
      const si = (Math.floor(y / scale) * w + Math.floor(x / scale)) * 4;
      const ti = (y * outW + x) * 4;
      out[ti] = data[si];
      out[ti + 1] = data[si + 1];
      out[ti + 2] = data[si + 2];
      out[ti + 3] = data[si + 3];
    }
  }
  return out;
}

export function fromRows(rows, legend) {
  const h = rows.length;
  const w = Math.max(...rows.map((row) => row.length));
  const data = createPixels(w, h);
  for (let y = 0; y < h; y += 1) {
    const row = rows[y];
    for (let x = 0; x < row.length; x += 1) {
      const ch = row[x];
      if (ch === '.' || ch === ' ') continue;
      const color = legend[ch];
      if (!color) throw new Error('fromRows: unknown pixel char "' + ch + '"');
      setPixel(data, w, h, x, y, color);
    }
  }
  return { w, h, data };
}

export function drawDisc(data, w, h, cx, cy, radius, color) {
  const r = Math.max(0.5, radius);
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y += 1) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x += 1) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r * r) setPixel(data, w, h, x, y, color);
    }
  }
}

export function drawRing(data, w, h, cx, cy, radius, thickness, color) {
  const outer = radius + thickness / 2;
  const inner = radius - thickness / 2;
  for (let y = Math.floor(cy - outer); y <= Math.ceil(cy + outer); y += 1) {
    for (let x = Math.floor(cx - outer); x <= Math.ceil(cx + outer); x += 1) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d <= outer && d >= inner) setPixel(data, w, h, x, y, color);
    }
  }
}

export function drawRect(data, w, h, x, y, rw, rh, color) {
  for (let yy = y; yy < y + rh; yy += 1) {
    for (let xx = x; xx < x + rw; xx += 1) setPixel(data, w, h, xx, yy, color);
  }
}

export function drawLine(data, w, h, x0, y0, x1, y1, color) {
  let x = Math.round(x0);
  let y = Math.round(y0);
  const tx = Math.round(x1);
  const ty = Math.round(y1);
  const dx = Math.abs(tx - x);
  const dy = Math.abs(ty - y);
  const sx = x < tx ? 1 : -1;
  const sy = y < ty ? 1 : -1;
  let err = dx - dy;
  while (true) {
    setPixel(data, w, h, x, y, color);
    if (x === tx && y === ty) break;
    const e2 = err * 2;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
}

export function drawDiamond(data, w, h, cx, cy, radius, color) {
  for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y += 1) {
    for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x += 1) {
      if (Math.abs(x + 0.5 - cx) + Math.abs(y + 0.5 - cy) <= radius) setPixel(data, w, h, x, y, color);
    }
  }
}

export function drawStar(data, w, h, cx, cy, radius, innerRatio, points, color) {
  const vertices = [];
  for (let i = 0; i < points * 2; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / points;
    const r = i % 2 === 0 ? radius : radius * innerRatio;
    vertices.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y += 1) {
    for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x += 1) {
      if (pointInPolygon(x + 0.5, y + 0.5, vertices)) setPixel(data, w, h, x, y, color);
    }
  }
}

export function pointInPolygon(px, py, vertices) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i, i += 1) {
    const xi = vertices[i][0];
    const yi = vertices[i][1];
    const xj = vertices[j][0];
    const yj = vertices[j][1];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function mulberry32(seed) {
  let state = seed >>> 0;
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function drawEllipse(data, w, h, cx, cy, rx, ry, color) {
  const radX = Math.max(0.5, rx);
  const radY = Math.max(0.5, ry);
  for (let y = Math.floor(cy - radY); y <= Math.ceil(cy + radY); y += 1) {
    for (let x = Math.floor(cx - radX); x <= Math.ceil(cx + radX); x += 1) {
      const dx = (x + 0.5 - cx) / radX;
      const dy = (y + 0.5 - cy) / radY;
      if (dx * dx + dy * dy <= 1) setPixel(data, w, h, x, y, color);
    }
  }
}

export function drawEllipseRing(data, w, h, cx, cy, rx, ry, thickness, color) {
  const outerX = Math.max(0.5, rx);
  const outerY = Math.max(0.5, ry);
  const innerX = Math.max(0.5, rx - thickness);
  const innerY = Math.max(0.5, ry - thickness);
  for (let y = Math.floor(cy - outerY); y <= Math.ceil(cy + outerY); y += 1) {
    for (let x = Math.floor(cx - outerX); x <= Math.ceil(cx + outerX); x += 1) {
      const dx = (x + 0.5 - cx) / outerX;
      const dy = (y + 0.5 - cy) / outerY;
      if (dx * dx + dy * dy > 1) continue;
      const ix = (x + 0.5 - cx) / innerX;
      const iy = (y + 0.5 - cy) / innerY;
      if (ix * ix + iy * iy < 1) continue;
      setPixel(data, w, h, x, y, color);
    }
  }
}

export function fillPolygon(data, w, h, points, color) {
  if (!points || points.length < 3) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point[0]);
    minY = Math.min(minY, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxY = Math.max(maxY, point[1]);
  }
  const x0 = Math.max(0, Math.floor(minX));
  const y0 = Math.max(0, Math.floor(minY));
  const x1 = Math.min(w - 1, Math.ceil(maxX));
  const y1 = Math.min(h - 1, Math.ceil(maxY));
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if (pointInPolygon(x + 0.5, y + 0.5, points)) setPixel(data, w, h, x, y, color);
    }
  }
}

export function outlinePixels(data, w, h, color, options = {}) {
  const diagonal = options.diagonal === true;
  const source = data.slice();
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const index = (y * w + x) * 4;
      if (source[index + 3] !== 0) continue;
      let adjacent = false;
      for (let oy = -1; oy <= 1 && !adjacent; oy += 1) {
        for (let ox = -1; ox <= 1; ox += 1) {
          if (ox === 0 && oy === 0) continue;
          if (!diagonal && ox !== 0 && oy !== 0) continue;
          const nx = x + ox;
          const ny = y + oy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          if (source[(ny * w + nx) * 4 + 3] !== 0) {
            adjacent = true;
            break;
          }
        }
      }
      if (!adjacent) continue;
      const [r, g, b, a] = parseColor(color);
      data[index] = r;
      data[index + 1] = g;
      data[index + 2] = b;
      data[index + 3] = a;
    }
  }
}

export function copyPixels(data) {
  return data.slice();
}

export function blitInto(source, sw, sh, target, tw, th, dx, dy) {
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      const si = (y * sw + x) * 4;
      if (source[si + 3] === 0) continue;
      const tx = x + dx;
      const ty = y + dy;
      if (tx < 0 || ty < 0 || tx >= tw || ty >= th) continue;
      const ti = (ty * tw + tx) * 4;
      target[ti] = source[si];
      target[ti + 1] = source[si + 1];
      target[ti + 2] = source[si + 2];
      target[ti + 3] = source[si + 3];
    }
  }
}


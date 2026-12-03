import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { encodePNG } from './png.js';
import { packSheet } from './sheet.js';
import { upscaleNearest, createPixels, setPixel, mulberry32 } from './pixel.js';
import { SPRITES } from './sprites.js';
import { SFX, toWav, SAMPLE_RATE } from './audio/sfx.js';
import { C } from './palette.js';
import { REQUIRED_AUDIO, REQUIRED_FRAMES } from './contract.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const DEFAULT_OUT = join(ROOT, 'assets', 'dist');
export const PIXEL_SCALE = 2;

export function buildFrames(pixelScale = PIXEL_SCALE) {
  return SPRITES.map((sprite) => {
    const data = pixelScale === 1 ? sprite.data.slice() : upscaleNearest(sprite.data, sprite.w, sprite.h, pixelScale);
    return {
      name: sprite.name,
      sheet: sprite.sheet,
      w: sprite.w * pixelScale,
      h: sprite.h * pixelScale,
      ox: sprite.ox * pixelScale,
      oy: sprite.oy * pixelScale,
      data,
    };
  });
}

function createNoise2D(seed) {
  const size = 64;
  const grid = new Float32Array(size * size);
  const rng = mulberry32(seed);
  for (let i = 0; i < grid.length; i += 1) grid[i] = rng();
  const wrap = (value) => ((value % size) + size) % size;
  function sample(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = grid[wrap(yi) * size + wrap(xi)];
    const b = grid[wrap(yi) * size + wrap(xi + 1)];
    const c = grid[wrap(yi + 1) * size + wrap(xi)];
    const d = grid[wrap(yi + 1) * size + wrap(xi + 1)];
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  }
  return function fbm(x, y, octaves = 4) {
    let amplitude = 0.58;
    let frequency = 1;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i += 1) {
      sum += sample(x * frequency, y * frequency) * amplitude;
      norm += amplitude;
      amplitude *= 0.5;
      frequency *= 2.03;
    }
    return sum / norm;
  };
}

export function buildNebula() {
  const width = 360;
  const height = 640;
  const data = createPixels(width, height);
  const noiseA = createNoise2D(20261203);
  const noiseB = createNoise2D(77123);
  const rng = mulberry32(91337);
  const tint = [
    { x: 78, y: 168, r: 128, color: [92, 52, 152] },
    { x: 300, y: 210, r: 96, color: [38, 92, 140] },
    { x: 176, y: 500, r: 150, color: [104, 48, 128] },
    { x: 52, y: 400, r: 86, color: [30, 110, 130] },
    { x: 320, y: 560, r: 90, color: [56, 60, 150] },
  ];
  for (let y = 0; y < height; y += 1) {
    const vy = y / height;
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      let r = 5 + 9 * vy;
      let g = 7 + 10 * vy;
      let b = 16 + 22 * vy;
      const band = Math.exp(-Math.pow((x - (34 + y * 0.48)) / 118, 2));
      const density = noiseA(x * 0.011, y * 0.0085, 4);
      const detail = noiseB(x * 0.031 + 7, y * 0.026 + 3, 3);
      const lane = Math.max(0, Math.min(1, (density - 0.36) * 2.6)) * (0.42 + band * 0.9);
      const wisps = lane * (0.72 + detail * 0.6);
      r += 62 * wisps;
      g += 34 * wisps + 14 * band * lane;
      b += 92 * wisps + 20 * band * lane;
      for (const blob of tint) {
        const dx = x - blob.x;
        const dy = y - blob.y;
        const distance = Math.sqrt(dx * dx + dy * dy) / blob.r;
        if (distance >= 1) continue;
        const amount = Math.pow(1 - distance, 2.4) * 0.3;
        r += blob.color[0] * amount;
        g += blob.color[1] * amount;
        b += blob.color[2] * amount;
      }
      const vignette = 0.9 - Math.pow(Math.abs(x / width - 0.5) * 1.15, 3) - Math.pow(Math.abs(y / height - 0.5) * 0.9, 3);
      data[index] = Math.max(0, Math.min(255, Math.round(r * vignette)));
      data[index + 1] = Math.max(0, Math.min(255, Math.round(g * vignette)));
      data[index + 2] = Math.max(0, Math.min(255, Math.round(b * vignette)));
      data[index + 3] = 255;
    }
  }
  const starCount = 520;
  for (let i = 0; i < starCount; i += 1) {
    const x = Math.floor(rng() * width);
    const y = Math.floor(rng() * height);
    const band = Math.exp(-Math.pow((x - (34 + y * 0.48)) / 130, 2));
    if (rng() > 0.42 + band * 0.5) continue;
    const bright = 0.35 + rng() * 0.65;
    const warm = rng() < 0.18;
    const color = warm
      ? [255, 214 - Math.floor(rng() * 40), 170]
      : [200 + Math.floor(rng() * 55), 224 + Math.floor(rng() * 31), 255];
    const index = (y * width + x) * 4;
    data[index] = Math.min(255, color[0] * bright + data[index] * 0.2);
    data[index + 1] = Math.min(255, color[1] * bright + data[index + 1] * 0.2);
    data[index + 2] = Math.min(255, color[2] * bright + data[index + 2] * 0.2);
    data[index + 3] = 255;
    if (bright > 0.8) {
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + ox;
        const ny = y + oy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const ni = (ny * width + nx) * 4;
        data[ni] = Math.max(data[ni], Math.round(color[0] * 0.55));
        data[ni + 1] = Math.max(data[ni + 1], Math.round(color[1] * 0.6));
        data[ni + 2] = Math.max(data[ni + 2], Math.round(color[2] * 0.7));
        data[ni + 3] = 255;
      }
    }
  }
  return { width, height, data };
}

export function buildGridBackground() {
  const width = 360;
  const height = 640;
  const data = createPixels(width, height);
  const rng = mulberry32(424242);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const vy = y / height;
      let r = 6 + 5 * vy;
      let g = 9 + 6 * vy;
      let b = 18 + 14 * vy;
      const major = x % 160 === 0 || y % 160 === 0;
      const minor = x % 40 === 0 || y % 40 === 0;
      if (minor) {
        const strength = major ? 0.5 : 0.22;
        r += 12 * strength;
        g += 36 * strength;
        b += 58 * strength;
      }
      const glowX = Math.exp(-Math.pow((x - 180) / 120, 2));
      r += glowX * 8;
      g += glowX * 10;
      b += glowX * 18;
      const vignette = 0.94 - Math.pow(Math.abs(x / width - 0.5) * 1.1, 3);
      data[index] = Math.max(0, Math.min(255, Math.round(r * vignette)));
      data[index + 1] = Math.max(0, Math.min(255, Math.round(g * vignette)));
      data[index + 2] = Math.max(0, Math.min(255, Math.round(b * vignette)));
      data[index + 3] = 255;
    }
  }
  for (let i = 0; i < 90; i += 1) {
    const x = Math.floor(rng() * width);
    const y = Math.floor(rng() * height);
    const bright = 0.25 + rng() * 0.5;
    const index = (y * width + x) * 4;
    data[index] = Math.min(255, 180 * bright + data[index]);
    data[index + 1] = Math.min(255, 220 * bright + data[index + 1]);
    data[index + 2] = Math.min(255, 255 * bright + data[index + 2]);
  }
  return { width, height, data };
}

export function buildPaletteFile() {
  return {
    version: 1,
    pixelScale: PIXEL_SCALE,
    palette: C,
  };
}

export async function generateAssets(options = {}) {
  const out = options.out || DEFAULT_OUT;
  const withPreview = options.preview !== false;
  const log = options.log || (() => {});
  const frames = buildFrames();
  const seen = new Set();
  for (const frame of frames) {
    if (!frame.name) throw new Error('generate: frame without name');
    if (seen.has(frame.name)) throw new Error('generate: duplicate frame name ' + frame.name);
    seen.add(frame.name);
  }
  for (const name of REQUIRED_FRAMES) {
    if (!seen.has(name)) throw new Error('generate: required frame missing from SPRITES: ' + name);
  }
  for (const name of REQUIRED_AUDIO) {
    if (!SFX[name]) throw new Error('generate: required audio missing: ' + name);
  }
  const sheets = new Map();
  for (const frame of frames) {
    if (!sheets.has(frame.sheet)) sheets.set(frame.sheet, []);
    sheets.get(frame.sheet).push(frame);
  }
  const manifest = {
    version: 1,
    pixelScale: PIXEL_SCALE,
    images: {},
    frames: {},
    audio: {},
  };
  mkdirSync(out, { recursive: true });
  for (const [name, sheetFrames] of sheets) {
    const packed = packSheet(sheetFrames, { maxWidth: 512, padding: 2, name });
    writeFileSync(join(out, name + '.png'), encodePNG(packed.width, packed.height, packed.data));
    manifest.images[name] = name + '.png';
    Object.assign(manifest.frames, packed.entries);
    log('sheet ' + name + ': ' + packed.width + 'x' + packed.height + ' (' + sheetFrames.length + ' frames)');
  }
  const nebula = buildNebula();
  writeFileSync(join(out, 'bg_nebula.png'), encodePNG(nebula.width, nebula.height, nebula.data));
  manifest.images.bg = 'bg_nebula.png';
  const grid = buildGridBackground();
  writeFileSync(join(out, 'bg_grid.png'), encodePNG(grid.width, grid.height, grid.data));
  manifest.images.bg_grid = 'bg_grid.png';

  mkdirSync(join(out, 'sfx'), { recursive: true });
  for (const [name, definition] of Object.entries(SFX)) {
    writeFileSync(join(out, 'sfx', name + '.wav'), toWav(definition.samples, SAMPLE_RATE));
    manifest.audio[name] = { file: 'sfx/' + name + '.wav', volume: definition.volume };
  }

  writeFileSync(join(out, 'palette.json'), JSON.stringify(buildPaletteFile(), null, 2) + '\n');
  writeFileSync(join(out, 'atlas.json'), JSON.stringify(manifest, null, 2) + '\n');

  let previewPath = null;
  if (withPreview) {
    try {
      const { renderPreview } = await import('./preview.mjs');
      previewPath = await renderPreview({ out, manifest, log });
    } catch (error) {
      log('preview skipped: ' + error.message);
    }
  }
  log('frames: ' + frames.length + ', audio: ' + Object.keys(manifest.audio).length + ', out: ' + out);
  return { manifest, frames, out, previewPath };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  generateAssets({ log: console.log }).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

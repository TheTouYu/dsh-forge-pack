import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const W = 1360;
const MARGIN = 28;
const BG = '#0b1020';
const PANEL = '#101829';
const LINE = '#22304d';
const TEXT = '#e8f1ff';
const DIM = '#8fa3c8';
const ACCENT = '#5ee7ff';
const WARM = '#ffd166';

const SECTIONS = [
  {
    title: 'HERO',
    names: ['hero_idle_0', 'hero_idle_1', 'hero_run_0', 'hero_run_1', 'hero_run_2', 'hero_run_3'],
    zoom: 5,
    anchors: true,
  },
  {
    title: 'ENEMIES',
    names: ['slime_0', 'slime_1', 'moth_0', 'moth_1', 'shell_0', 'shell_1', 'wisp_0', 'wisp_1'],
    zoom: 5,
    anchors: true,
  },
  { title: 'BOSS', names: ['boss_eye_0', 'boss_eye_1'], zoom: 4, anchors: true },
  { title: 'BULLETS', names: ['bullet_star', 'bullet_orb', 'bullet_bolt', 'shockwave'], zoom: 3 },
  { title: 'PICKUPS', names: ['gem_s', 'gem_m', 'gem_l', 'heart', 'magnet', 'bomb'], zoom: 4 },
  { title: 'FX', names: ['spark_0', 'spark_1', 'ring', 'star', 'smoke_0', 'smoke_1', 'smoke_2'], zoom: 4 },
  {
    title: 'UI ICONS',
    names: ['icon_time', 'icon_kill', 'icon_level', 'icon_pause'],
    zoom: 4,
  },
  {
    title: 'WEAPON ICONS',
    names: ['weapon_star', 'weapon_orb', 'weapon_bolt', 'weapon_frost'],
    zoom: 4,
  },
  { title: 'ENVIRONMENT', names: ['prop_crystal_0', 'prop_crystal_1', 'prop_crystal_2'], zoom: 4, anchors: true },
  {
    title: 'TILES (topLeft anchor)',
    names: ['tile_floor_0', 'tile_floor_1', 'tile_floor_2', 'tile_floor_3', 'tile_rock', 'tile_flower_0', 'tile_flower_1'],
    zoom: 4,
  },
];

const IN_GAME = [
  { name: 'hero_idle_0', x: 170, y: 430, scale: 1.35, anchor: 'frame' },
  { name: 'hero_run_2', x: 170, y: 430, scale: 1.35, anchor: 'frame', hidden: true },
  { name: 'slime_0', x: 82, y: 470, scale: 1.2, anchor: 'frame' },
  { name: 'moth_0', x: 262, y: 380, scale: 1.2, anchor: 'frame' },
  { name: 'shell_0', x: 290, y: 500, scale: 1.1, anchor: 'frame' },
  { name: 'wisp_0', x: 70, y: 320, scale: 1.2, anchor: 'frame' },
  { name: 'prop_crystal_1', x: 60, y: 560, scale: 2, anchor: 'frame' },
  { name: 'gem_l', x: 250, y: 300, scale: 1, anchor: 'center' },
  { name: 'bullet_star', x: 210, y: 350, scale: 1, anchor: 'center' },
  { name: 'heart', x: 120, y: 250, scale: 1, anchor: 'center' },
];

function drawChecker(ctx, x, y, w, h, size = 8) {
  for (let yy = 0; yy < h; yy += size) {
    for (let xx = 0; xx < w; xx += size) {
      ctx.fillStyle = ((xx / size + yy / size) % 2 === 0) ? '#141a2b' : '#0f1523';
      ctx.fillRect(x + xx, y + yy, Math.min(size, w - xx), Math.min(size, h - yy));
    }
  }
}

function parseWav(path) {
  const buffer = readFileSync(path);
  let offset = 12;
  let sampleRate = 22050;
  let data = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === 'fmt ') sampleRate = buffer.readUInt32LE(offset + 12);
    if (id === 'data') {
      data = buffer.subarray(offset + 8, Math.min(buffer.length, offset + 8 + size));
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (!data) return null;
  const samples = new Int16Array(Math.floor(data.length / 2));
  for (let i = 0; i < samples.length; i += 1) samples[i] = data.readInt16LE(i * 2);
  return { sampleRate, samples };
}

function drawWaveform(ctx, path, x, y, w, h, color) {
  const parsed = parseWav(path);
  if (!parsed) return;
  const { samples } = parsed;
  const step = Math.max(1, Math.floor(samples.length / w));
  ctx.fillStyle = color;
  for (let column = 0; column < w; column += 1) {
    let min = 0;
    let max = 0;
    const start = column * step;
    for (let i = start; i < Math.min(samples.length, start + step); i += 1) {
      const value = samples[i] / 32768;
      if (value < min) min = value;
      if (value > max) max = value;
    }
    const top = y + h / 2 - max * (h / 2);
    const bottom = y + h / 2 - min * (h / 2);
    ctx.fillRect(x + column, top, 1, Math.max(1, bottom - top));
  }
}

function drawAnchor(ctx, frame, dx, dy, zoom) {
  const ax = dx + frame.ox * zoom;
  const ay = dy + frame.oy * zoom;
  ctx.strokeStyle = '#ff5ea8';
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.moveTo(ax - 4, ay);
  ctx.lineTo(ax + 4, ay);
  ctx.moveTo(ax, ay - 4);
  ctx.lineTo(ax, ay + 4);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

export async function renderPreview({ out, manifest, log = () => {} }) {
  const tilesImage = await loadImage(join(out, manifest.images.tiles));
  const mainImage = await loadImage(join(out, manifest.images.main));
  const nebulaImage = await loadImage(join(out, manifest.images.bg));
  let gridImage = null;
  try {
    gridImage = await loadImage(join(out, manifest.images.bg_grid));
  } catch (error) {
    gridImage = null;
  }
  const images = { main: mainImage, tiles: tilesImage };
  let palette = {};
  try {
    palette = JSON.parse(readFileSync(join(out, 'palette.json'), 'utf8')).palette || {};
  } catch (error) {
    palette = {};
  }

  const canvas = createCanvas(W, 4200);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, 3000);

  let y = 0;
  const totalBytes = (() => {
    let sum = 0;
    const visit = (file) => {
      const info = statSync(join(out, file));
      if (info.isDirectory()) return;
      sum += info.size;
    };
    for (const file of Object.values(manifest.images)) visit(file);
    for (const entry of Object.values(manifest.audio)) visit(entry.file);
    visit('atlas.json');
    visit('palette.json');
    return sum;
  })();

  // Header
  ctx.fillStyle = TEXT;
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText('GameForge Asset Kit', MARGIN, 46);
  const titleWidth = ctx.measureText('GameForge Asset Kit').width;
  ctx.fillStyle = ACCENT;
  ctx.fillText(' v0.2', MARGIN + titleWidth, 46);
  ctx.font = '13px monospace';
  ctx.fillStyle = DIM;
  ctx.fillText(
    Object.keys(manifest.frames).length + ' frames / ' + Object.keys(manifest.audio).length + ' audio / pixelScale ' +
      manifest.pixelScale + ' / ' + Math.round(totalBytes / 1024) + ' KB (no preview) / deterministic build',
    MARGIN,
    70,
  );
  ctx.fillStyle = LINE;
  ctx.fillRect(MARGIN, 84, W - MARGIN * 2, 1);
  y = 100;

  for (const section of SECTIONS) {
    const zoom = section.zoom;
    const frames = section.names.map((name) => manifest.frames[name]).filter(Boolean);
    if (!frames.length) continue;
    const maxW = Math.max(...frames.map((frame) => frame.w)) * zoom;
    const maxH = Math.max(...frames.map((frame) => frame.h)) * zoom;
    const cellW = maxW + 22;
    const cellH = maxH + 34;
    const perRow = Math.max(1, Math.floor((W - MARGIN * 2) / cellW));
    ctx.fillStyle = ACCENT;
    ctx.font = 'bold 13px monospace';
    ctx.fillText(section.title, MARGIN, y + 4);
    ctx.fillStyle = LINE;
    ctx.fillRect(MARGIN + ctx.measureText(section.title).width + 12, y, W - MARGIN * 2, 1);
    y += 16;
    section.names.forEach((name, index) => {
      const frame = manifest.frames[name];
      if (!frame) return;
      const col = index % perRow;
      const row = Math.floor(index / perRow);
      const cx = MARGIN + col * cellW;
      const cy = y + row * cellH;
      const dw = frame.w * zoom;
      const dh = frame.h * zoom;
      const dx = cx + Math.round((cellW - dw) / 2);
      const dy = cy + Math.round(((cellH - 34) - dh) / 2) + 4;
      drawChecker(ctx, dx, dy, dw, dh, Math.max(4, zoom * 2));
      ctx.drawImage(images[frame.image], frame.x, frame.y, frame.w, frame.h, dx, dy, dw, dh);
      if (section.anchors) drawAnchor(ctx, frame, dx, dy, zoom);
      ctx.fillStyle = TEXT;
      ctx.font = '11px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(name, cx + cellW / 2, cy + cellH - 16);
      ctx.fillStyle = '#5a6b8f';
      ctx.font = '9px monospace';
      ctx.fillText(frame.w + 'x' + frame.h + '  ox ' + frame.ox + '  oy ' + frame.oy, cx + cellW / 2, cy + cellH - 4);
      ctx.textAlign = 'left';
    });
    y += Math.ceil(frames.length / perRow) * cellH + 14;
  }

  // Background variants
  ctx.fillStyle = ACCENT;
  ctx.font = 'bold 13px monospace';
  ctx.fillText('BACKGROUNDS (360x640, non-atlas)', MARGIN, y + 4);
  ctx.fillStyle = LINE;
  ctx.fillRect(MARGIN + 300, y, W - MARGIN * 2, 1);
  y += 18;
  const backgrounds = [{ image: nebulaImage, label: 'bg_nebula.png' }];
  if (gridImage) backgrounds.push({ image: gridImage, label: 'bg_grid.png' });
  backgrounds.forEach((background, index) => {
    const thumbW = 118;
    const thumbH = Math.round((thumbW / background.image.width) * background.image.height);
    const bx = MARGIN + index * (thumbW + 20);
    ctx.drawImage(background.image, bx, y, thumbW, thumbH);
    ctx.strokeStyle = LINE;
    ctx.strokeRect(bx + 0.5, y + 0.5, thumbW - 1, thumbH - 1);
    ctx.fillStyle = TEXT;
    ctx.font = '10px monospace';
    ctx.fillText(background.label, bx, y + thumbH + 13);
  });
  y += Math.round((118 / 360) * 640) + 30;

  // In-game mock + palette side by side
  const mockW = nebulaImage.width * 0.55;
  const mockH = nebulaImage.height * 0.55;
  ctx.fillStyle = ACCENT;
  ctx.font = 'bold 13px monospace';
  ctx.fillText('IN-GAME SCALE MOCK (nebula + sprites, 0.55x)', MARGIN, y + 4);
  ctx.fillStyle = LINE;
  ctx.fillRect(MARGIN + 410, y, W - MARGIN * 2, 1);
  y += 18;
  ctx.drawImage(nebulaImage, MARGIN, y, mockW, mockH);
  ctx.strokeStyle = LINE;
  ctx.strokeRect(MARGIN + 0.5, y + 0.5, mockW - 1, mockH - 1);
  for (const item of IN_GAME) {
    if (item.hidden) continue;
    const frame = manifest.frames[item.name];
    if (!frame) continue;
    const scale = 0.55 * (item.scale || 1);
    const dw = frame.w * scale;
    const dh = frame.h * scale;
    let dx = MARGIN + item.x * 0.55;
    let dy = y + item.y * 0.55;
    if (item.anchor === 'center') {
      dx -= dw / 2;
      dy -= dh / 2;
    } else {
      dx -= frame.ox * scale;
      dy -= frame.oy * scale;
    }
    ctx.drawImage(images[frame.image], frame.x, frame.y, frame.w, frame.h, dx, dy, dw, dh);
  }

  const paletteX = MARGIN + mockW + 40;
  ctx.fillStyle = ACCENT;
  ctx.font = 'bold 13px monospace';
  ctx.fillText('PALETTE', paletteX, y + 2);
  const entries = Object.entries(palette);
  const swatchW = 92;
  const swatchH = 34;
  const perRowSwatch = Math.max(1, Math.floor((W - MARGIN - paletteX) / swatchW));
  entries.forEach(([name, color], index) => {
    const col = index % perRowSwatch;
    const row = Math.floor(index / perRowSwatch);
    const sx = paletteX + col * swatchW;
    const sy = y + row * (swatchH + 14);
    ctx.fillStyle = color;
    ctx.fillRect(sx, sy, swatchW - 10, swatchH - 12);
    ctx.strokeStyle = LINE;
    ctx.strokeRect(sx + 0.5, sy + 0.5, swatchW - 11, swatchH - 13);
    ctx.fillStyle = DIM;
    ctx.font = '8px monospace';
    ctx.fillText(name + ' ' + color, sx, sy + swatchH - 1);
  });
  y += mockH + 24;

  // Audio section
  ctx.fillStyle = ACCENT;
  ctx.font = 'bold 13px monospace';
  ctx.fillText('AUDIO (waveforms)', MARGIN, y + 4);
  ctx.fillStyle = LINE;
  ctx.fillRect(MARGIN + 210, y, W - MARGIN * 2, 1);
  y += 16;
  const audioEntries = Object.entries(manifest.audio);
  const audioCellW = Math.floor((W - MARGIN * 2) / 3);
  audioEntries.forEach(([name, entry], index) => {
    const col = index % 3;
    const row = Math.floor(index / 3);
    const ax = MARGIN + col * audioCellW;
    const ay = y + row * 66;
    const path = join(out, entry.file);
    const parsed = parseWav(path);
    const duration = parsed ? (parsed.samples.length / parsed.sampleRate).toFixed(2) + 's' : '?';
    ctx.fillStyle = PANEL;
    ctx.fillRect(ax, ay, audioCellW - 12, 56);
    drawWaveform(ctx, path, ax + 8, ay + 8, audioCellW - 34, 30, name === 'music_loop' ? ACCENT : '#a26bff');
    ctx.fillStyle = TEXT;
    ctx.font = '11px monospace';
    ctx.fillText(name, ax + 8, ay + 51);
    ctx.fillStyle = DIM;
    ctx.font = '9px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(duration + '  vol ' + entry.volume, ax + audioCellW - 20, ay + 51);
    ctx.textAlign = 'left';
  });
  y += Math.ceil(audioEntries.length / 3) * 66 + 20;

  ctx.fillStyle = '#5a6b8f';
  ctx.font = '10px monospace';
  ctx.fillText('generated by npm run assets - assetkit/preview.mjs - do not edit by hand', MARGIN, y + 10);
  y += 28;

  const height = Math.ceil(y);
  const cropped = createCanvas(W, height);
  const cctx = cropped.getContext('2d');
  cctx.imageSmoothingEnabled = false;
  cctx.drawImage(canvas, 0, 0, W, height, 0, 0, W, height);
  const buffer = cropped.toBuffer('image/png');
  writeFileSync(join(out, 'preview.png'), buffer);
  log('preview: preview.png ' + W + 'x' + height + ' (' + Math.round(buffer.length / 1024) + ' KB)');
  return join(out, 'preview.png');
}

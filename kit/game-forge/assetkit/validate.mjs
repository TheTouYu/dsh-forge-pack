import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ADDED_AUDIO, REQUIRED_AUDIO, REQUIRED_FRAMES, REQUIRED_IMAGES, TILE_FRAMES } from './contract.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, 'assets', 'dist');
const MAX_BYTES = 2 * 1024 * 1024;

function pngSize(path) {
  const buffer = readFileSync(path);
  if (buffer.length < 24) return null;
  if (buffer[0] !== 137 || buffer[1] !== 80 || buffer[2] !== 78 || buffer[3] !== 71) return null;
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function wavInfo(path) {
  const buffer = readFileSync(path);
  if (buffer.length < 44) return null;
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') return null;
  let offset = 12;
  let sampleRate = 0;
  let dataSize = 0;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === 'fmt ') sampleRate = buffer.readUInt32LE(offset + 12);
    if (id === 'data') {
      dataSize = size;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  return { sampleRate, dataSize, duration: sampleRate ? dataSize / 2 / sampleRate : 0 };
}

function dirBytes(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    total += entry.isDirectory() ? dirBytes(path) : statSync(path).size;
  }
  return total;
}

const errors = [];
const warnings = [];
const atlasPath = join(OUT, 'atlas.json');
if (!existsSync(atlasPath)) {
  console.error('missing ' + atlasPath + ' - run npm run assets');
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(atlasPath, 'utf8'));

if (manifest.version !== 1) errors.push('unexpected manifest version ' + manifest.version);
if (manifest.pixelScale !== 2) errors.push('unexpected pixelScale ' + manifest.pixelScale);
if (!manifest.images || typeof manifest.images !== 'object') errors.push('manifest.images missing');
if (!manifest.frames || typeof manifest.frames !== 'object') errors.push('manifest.frames missing');
if (!manifest.audio || typeof manifest.audio !== 'object') errors.push('manifest.audio missing');

for (const name of REQUIRED_FRAMES) {
  if (!manifest.frames[name]) errors.push('missing frame ' + name);
}
for (const name of REQUIRED_AUDIO) {
  if (!manifest.audio[name]) errors.push('missing audio ' + name);
}
for (const name of ADDED_AUDIO) {
  if (!manifest.audio[name]) warnings.push('optional v0.2 audio missing: ' + name);
}
for (const name of REQUIRED_IMAGES) {
  if (!manifest.images[name]) errors.push('missing image entry ' + name);
}

const imageSizes = {};
for (const [name, file] of Object.entries(manifest.images || {})) {
  const path = join(OUT, file);
  if (!existsSync(path)) {
    errors.push('missing image ' + name + ' -> ' + file);
    continue;
  }
  if (statSync(path).size < 32) errors.push('suspiciously small image ' + file);
  const size = pngSize(path);
  if (!size) errors.push('not a PNG: ' + file);
  else imageSizes[name] = size;
}

for (const [name, frame] of Object.entries(manifest.frames || {})) {
  if (!(frame.w > 0 && frame.h > 0)) errors.push('bad size for frame ' + name);
  if (!(frame.ox >= 0 && frame.ox <= frame.w && frame.oy >= 0 && frame.oy <= frame.h)) {
    errors.push('bad anchor for frame ' + name + ' ox=' + frame.ox + ' oy=' + frame.oy);
  }
  const image = manifest.images[frame.image];
  if (!image) errors.push('unknown image for frame ' + name + ': ' + frame.image);
  const size = imageSizes[frame.image];
  if (size && (frame.x < 0 || frame.y < 0 || frame.x + frame.w > size.width || frame.y + frame.h > size.height)) {
    errors.push('frame ' + name + ' out of bounds of ' + frame.image);
  }
  if (TILE_FRAMES.includes(name) && frame.image !== 'tiles') errors.push('tile frame ' + name + ' not on tiles sheet');
}

for (const [name, def] of Object.entries(manifest.audio || {})) {
  if (!(def.volume > 0 && def.volume <= 1)) errors.push('bad volume for audio ' + name + ': ' + def.volume);
  const path = join(OUT, def.file);
  if (!existsSync(path)) {
    errors.push('missing audio file ' + name + ' -> ' + def.file);
    continue;
  }
  const info = wavInfo(path);
  if (!info) {
    errors.push('not a WAV file: ' + def.file);
    continue;
  }
  if (info.sampleRate !== 22050) errors.push('unexpected sample rate for ' + name + ': ' + info.sampleRate);
  if (name === 'music_loop' && (info.duration < 6 || info.duration > 8.5)) {
    errors.push('music_loop duration ' + info.duration.toFixed(2) + 's, expected 6-8s');
  }
}

for (const extra of ['palette.json']) {
  if (!existsSync(join(OUT, extra))) errors.push('missing ' + extra + ' (run npm run assets)');
}
if (!existsSync(join(OUT, 'preview.png'))) {
  warnings.push('missing preview.png - run npm run assets with @napi-rs/canvas installed');
}

const bytes = dirBytes(OUT);
if (bytes > MAX_BYTES) errors.push('assets/dist is ' + Math.round(bytes / 1024) + ' KB, over the 2 MB budget');

if (warnings.length) {
  for (const warning of warnings) console.warn('asset validation warning: ' + warning);
}
if (errors.length) {
  console.error('asset validation FAILED (' + errors.length + ' errors)');
  for (const error of errors) console.error(' - ' + error);
  process.exit(1);
}
console.log(
  'asset validation OK: ' + Object.keys(manifest.frames).length + ' frames, ' +
    Object.keys(manifest.audio).length + ' audio clips, ' + Math.round(bytes / 1024) + ' KB'
);

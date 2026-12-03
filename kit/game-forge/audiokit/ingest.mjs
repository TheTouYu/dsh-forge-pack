// audiokit/ingest.mjs — 音频/视频入库：复制到 assets/ + 生成 manifest 条目 + PROVENANCE 条目。
// 非 WAV（mp3/ogg）允许登记，但 duration 标记 unknown 并给 warning：建议交付前用 ffmpeg 转 PCM WAV。
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { fail } from './errors.mjs';
import { AUDIO_FORMATS, AUDIO_KINDS, formatOfFile } from './manifest.mjs';
import { parseWav } from './wav.mjs';

// 与 artkit PROVENANCE 共用同一套 sourceType：用户直接提供的原创素材记为 original-work。
export const AUDIO_SOURCE_TYPES = ['original-work', 'ai-generated', 'commissioned', 'procedural-placeholder'];
const SOURCE_TYPE_ALIASES = {
  'user-provided': 'original-work',
  user: 'original-work',
  original: 'original-work',
  ai: 'ai-generated',
  generated: 'ai-generated',
};

export const VIDEO_FORMATS = ['mp4', 'webm'];

function toSlashes(value) {
  return String(value || '').replace(/\\/g, '/');
}

function sanitizeId(value) {
  const id = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return id;
}

function deriveId(sourcePath) {
  const name = basename(String(sourcePath || ''));
  const dot = name.lastIndexOf('.');
  return sanitizeId(dot > 0 ? name.slice(0, dot) : name);
}

export function normalizeSourceType(value, fallback = 'original-work') {
  const raw = value == null || value === '' ? fallback : String(value).trim();
  const canonical = SOURCE_TYPE_ALIASES[raw] || raw;
  if (!AUDIO_SOURCE_TYPES.includes(canonical)) {
    fail('sourceType 非法：' + JSON.stringify(value) + '（可选 ' + AUDIO_SOURCE_TYPES.join('/') + '；用户提供的原创素材写 original-work）', 'INGEST_SOURCE_TYPE');
  }
  return canonical;
}

function toIso(value, fallback) {
  if (typeof value === 'string' && value && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return fallback;
}

function nonNegative(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return fallback;
  return number;
}

function finishProvenanceEntry(entry, options) {
  const sourceType = normalizeSourceType(options.sourceType, 'original-work');
  const now = options.now instanceof Date ? options.now : new Date();
  const createdAt = toIso(options.createdAt, now.toISOString());
  const asset = {
    id: entry.id,
    sourceType,
    sourcePath: toSlashes(options.sourcePath || options.path || ''),
    license: typeof options.license === 'string' && options.license.trim() ? options.license.trim() : null,
    createdAt,
    delivered: options.delivered === true,
    kind: entry.kind,
    format: entry.format,
    duration: entry.duration,
  };
  if (options.model) asset.model = String(options.model);
  if (options.prompt) asset.prompt = String(options.prompt);
  if (options.seed != null) asset.seed = options.seed;
  if (options.note) asset.note = String(options.note);
  return asset;
}

/**
 * 音频入库。
 * @param {object} options
 * @param {string} options.path 源文件（wav/mp3/ogg）
 * @param {'music'|'sfx'|'ambience'} [options.kind]
 * @param {string} [options.sourceType] original-work|ai-generated|commissioned|procedural-placeholder（user-provided 会映射为 original-work）
 * @param {string} [options.license] 授权说明；缺失只告警
 * @param {string} [options.id] 默认由文件名推导
 * @param {string} [options.scene] 场景名，用于 BGM/环境音覆盖校验
 * @param {number} [options.volume] 0..1
 * @param {boolean} [options.loop] 默认 music/ambience 为 true
 * @param {string} [options.outDir] 目标目录（默认 assets/audio）
 * @param {string} [options.filePrefix] manifest 里的文件前缀（默认 outDir 的末级目录名）
 * @param {boolean} [options.copy] 是否复制（默认 true）
 * @param {boolean} [options.dryRun] 只计算不写盘
 * @returns {{entry:object, provenance:object, warnings:string[], copied:boolean, sourcePath:string, targetPath:string|null}}
 */
export function ingestAudio(options = {}) {
  const sourcePath = options.path;
  if (!sourcePath || typeof sourcePath !== 'string') fail('ingestAudio: 缺少 path（音频文件路径）', 'INGEST_PATH');
  if (!AUDIO_KINDS.includes(options.kind)) {
    fail('ingestAudio: kind 非法：' + JSON.stringify(options.kind) + '（可选 ' + AUDIO_KINDS.join('/') + '）', 'INGEST_KIND');
  }
  const warnings = [];
  const ext = formatOfFile(sourcePath);
  if (!AUDIO_FORMATS.includes(ext)) {
    fail('ingestAudio: 不支持的音频格式 "' + ext + '"（只收 wav/mp3/ogg；先转格式再入库）', 'INGEST_FORMAT');
  }
  const outDir = options.outDir || 'assets/audio';
  const filePrefix = (options.filePrefix == null ? basename(outDir) : options.filePrefix).replace(/\\/g, '/').replace(/\/+$/, '');
  const id = sanitizeId(options.id || deriveId(sourcePath));
  if (!id) fail('ingestAudio: 无法从文件名推导 id，请显式传 id', 'INGEST_ID');
  const targetName = options.fileName || id + '.' + ext;
  const targetPath = join(outDir, targetName);
  const file = [filePrefix, targetName].filter(Boolean).join('/');

  let duration = null;
  let peak = null;
  let rms = null;
  let channels = null;
  let sampleRate = null;
  const exists = existsSync(sourcePath);
  if (!exists) {
    warnings.push('源文件不存在：' + sourcePath + '（entry 仍会登记，交付前必须补齐文件）');
  } else if (ext === 'wav') {
    try {
      const info = parseWav(readFileSync(sourcePath));
      duration = info.duration;
      peak = info.peak;
      rms = info.rms;
      channels = info.channels;
      sampleRate = info.sampleRate;
      if (info.peak >= 0.99) warnings.push(id + '：峰值 ' + info.peak.toFixed(3) + '，接近削波；导出前压到 -1 dBFS 左右');
      if (info.rms > 0 && info.rms < 0.005) warnings.push(id + '：RMS 只有 ' + info.rms.toFixed(4) + '，音量过低；建议拉到约 -16 LUFS');
      if (options.kind === 'music' && options.loop !== false) {
        warnings.push(id + '：循环按整段文件首尾循环，没有自定义 loop 点；需要无缝循环请导出首尾对齐的 WAV 并在试听里确认');
      }
    } catch (error) {
      warnings.push(id + '：WAV 解析失败（' + error.message + '），duration 标记 unknown');
      duration = 'unknown';
    }
  } else {
    duration = 'unknown';
    warnings.push(id + '：mp3/ogg 无法零依赖算时长，duration 标记 unknown；建议用 ffmpeg 转 PCM WAV 后重新入库（ffmpeg -i in.' + ext + ' -c:a pcm_s16le out.wav）');
  }
  if (!options.license || String(options.license).trim() === '') {
    warnings.push(id + '：缺少 license；PROVENANCE 交付前必须补齐授权说明');
  }
  const copied = !options.dryRun && options.copy !== false && exists;
  if (copied) {
    mkdirSync(outDir, { recursive: true });
    copyFileSync(sourcePath, targetPath);
  } else if (!options.dryRun && options.copy !== false && !exists) {
    warnings.push(id + '：未复制（源文件缺失）');
  }
  const loop = options.loop == null ? options.kind !== 'sfx' : !!options.loop;
  const volume = options.volume == null ? (options.kind === 'music' ? 0.5 : options.kind === 'ambience' ? 0.35 : 1) : Number(options.volume);
  if (!Number.isFinite(volume) || volume < 0 || volume > 1) {
    fail('ingestAudio: volume 必须在 0..1（收到 ' + JSON.stringify(options.volume) + '）', 'INGEST_VOLUME');
  }
  const entry = {
    id,
    file,
    kind: options.kind,
    loop,
    volume,
    format: ext,
    duration,
    fadeIn: nonNegative(options.fadeIn, 0),
    fadeOut: nonNegative(options.fadeOut, 0),
    peak,
    rms,
    channels,
    sampleRate,
  };
  if (entry.peak == null) delete entry.peak;
  if (entry.rms == null) delete entry.rms;
  if (entry.channels == null) delete entry.channels;
  if (entry.sampleRate == null) delete entry.sampleRate;
  if (options.scene) entry.scene = String(options.scene).trim();
  const provenance = finishProvenanceEntry(entry, options);
  return { entry, provenance, warnings, copied, sourcePath, targetPath: copied ? targetPath : null };
}

/** 视频过场入库：只做复制 + PROVENANCE 登记（视频不解析，避免依赖 ffprobe）。 */
export function ingestVideo(options = {}) {
  const sourcePath = options.path;
  if (!sourcePath || typeof sourcePath !== 'string') fail('ingestVideo: 缺少 path（视频文件路径）', 'INGEST_PATH');
  const warnings = [];
  const ext = formatOfFile(sourcePath);
  if (!VIDEO_FORMATS.includes(ext)) {
    fail('ingestVideo: 不支持的视频格式 "' + ext + '"（只收 mp4/webm）', 'INGEST_FORMAT');
  }
  const outDir = options.outDir || 'assets/video';
  const filePrefix = (options.filePrefix == null ? basename(outDir) : options.filePrefix).replace(/\\/g, '/').replace(/\/+$/, '');
  const id = sanitizeId(options.id || deriveId(sourcePath));
  if (!id) fail('ingestVideo: 无法从文件名推导 id，请显式传 id', 'INGEST_ID');
  const targetName = options.fileName || id + '.' + ext;
  const targetPath = join(outDir, targetName);
  const file = [filePrefix, targetName].filter(Boolean).join('/');
  const exists = existsSync(sourcePath);
  if (!exists) warnings.push('源文件不存在：' + sourcePath + '（entry 仍会登记，交付前必须补齐文件）');
  if (!options.license || String(options.license).trim() === '') warnings.push(id + '：缺少 license；PROVENANCE 交付前必须补齐授权说明');
  const copied = !options.dryRun && options.copy !== false && exists;
  if (copied) {
    mkdirSync(outDir, { recursive: true });
    copyFileSync(sourcePath, targetPath);
  }
  const video = { id, file, kind: 'video', format: ext, duration: 'unknown' };
  if (options.scene) video.scene = String(options.scene).trim();
  const provenance = finishProvenanceEntry(
    { ...video, kind: 'video' },
    { ...options, path: sourcePath, sourcePath }
  );
  return { video, provenance, warnings, copied, sourcePath, targetPath: copied ? targetPath : null };
}

/** 构建 PROVENANCE 草案（schemaVersion 与 artkit 一致，音频条目额外带 kind/format/duration）。 */
export function buildAudioProvenance(entries, options = {}) {
  if (!Array.isArray(entries)) fail('buildAudioProvenance: entries 必须是数组', 'PROVENANCE_INPUT');
  const now = options.now instanceof Date ? options.now : new Date();
  const generatedAt = toIso(options.generatedAt, now.toISOString());
  const seen = new Set();
  const assets = entries.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail('buildAudioProvenance: entries[' + index + '] 必须是对象', 'PROVENANCE_ENTRY');
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id) fail('buildAudioProvenance: entries[' + index + '] 缺少 id', 'PROVENANCE_ENTRY');
    if (seen.has(id)) fail('buildAudioProvenance: id 重复：' + id, 'PROVENANCE_DUPLICATE_ID');
    seen.add(id);
    const asset = {
      id,
      sourceType: normalizeSourceType(entry.sourceType, 'original-work'),
      sourcePath: toSlashes(entry.sourcePath),
      license: entry.license == null ? null : String(entry.license),
      createdAt: toIso(entry.createdAt, generatedAt),
      delivered: entry.delivered === true,
    };
    for (const key of ['kind', 'format', 'duration', 'model', 'prompt', 'seed', 'note']) {
      if (entry[key] != null) asset[key] = entry[key];
    }
    return asset;
  });
  return { schemaVersion: 1, generatedAt, assets };
}

/**
 * 把新媒体条目合并进已有 PROVENANCE（美术条目保留，同 id 以新媒体为准）。
 * 用于 media-ingest CLI 不覆盖 art-pipeline 产出的 project/assets/PROVENANCE.json。
 */
export function mergeAudioProvenance(existing, entries, options = {}) {
  const incoming = buildAudioProvenance(entries, options);
  const existingAssets = existing && Array.isArray(existing.assets) ? existing.assets : [];
  const incomingIds = new Set(incoming.assets.map((asset) => asset.id));
  const kept = existingAssets.filter((asset) => asset && !incomingIds.has(asset.id));
  return { schemaVersion: 1, generatedAt: incoming.generatedAt, assets: [...kept, ...incoming.assets] };
}

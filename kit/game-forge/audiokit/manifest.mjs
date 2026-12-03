// audiokit/manifest.mjs — 音频 manifest（music.json）的构建、校验与场景映射。
// schema: { schemaVersion: 1, tracks: [{id,file,kind,loop,volume,scene?,fadeIn?,fadeOut?,duration?,format?}] }
import { fail } from './errors.mjs';

export const AUDIO_MANIFEST_SCHEMA_VERSION = 1;
export const AUDIO_KINDS = ['music', 'sfx', 'ambience'];
export const AUDIO_FORMATS = ['wav', 'mp3', 'ogg'];

const DEFAULT_VOLUME = { music: 0.5, ambience: 0.35, sfx: 1 };

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toFileString(value) {
  return typeof value === 'string' ? value.replace(/\\/g, '/') : '';
}

function clamp01(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(0, Math.min(1, number));
}

function nonNegative(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return fallback;
  return number;
}

/** 从文件名推断格式（小写扩展名，无扩展名返回 ''）。 */
export function formatOfFile(file) {
  const name = String(file || '');
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

/** 规范化单条 track；缺 id / kind 非法直接抛错，便于入库时快速失败。 */
export function normalizeTrack(entry, index = 0) {
  if (!isRecord(entry)) fail('normalizeTrack: tracks[' + index + '] 必须是对象', 'MANIFEST_ENTRY');
  const id = typeof entry.id === 'string' ? entry.id.trim() : '';
  if (!id) fail('normalizeTrack: tracks[' + index + '] 缺少 id', 'MANIFEST_ENTRY');
  const file = toFileString(entry.file);
  if (!file) fail('normalizeTrack: tracks[' + index + ']（' + id + '）缺少 file', 'MANIFEST_ENTRY');
  const kind = entry.kind == null ? 'sfx' : String(entry.kind);
  if (!AUDIO_KINDS.includes(kind)) {
    fail('normalizeTrack: ' + id + ' 的 kind 非法：' + JSON.stringify(entry.kind) + '（可选 ' + AUDIO_KINDS.join('/') + '）', 'MANIFEST_ENTRY');
  }
  const format = entry.format ? String(entry.format).toLowerCase() : formatOfFile(file);
  const duration = entry.duration === 'unknown' || entry.duration == null ? (entry.duration == null ? null : 'unknown') : Number(entry.duration);
  if (duration !== null && duration !== 'unknown' && (!Number.isFinite(duration) || duration < 0)) {
    fail('normalizeTrack: ' + id + ' 的 duration 非法：' + JSON.stringify(entry.duration), 'MANIFEST_ENTRY');
  }
  const track = {
    id,
    file,
    kind,
    loop: entry.loop == null ? kind !== 'sfx' : !!entry.loop,
    volume: clamp01(entry.volume, DEFAULT_VOLUME[kind]),
    format: format || null,
    duration,
    fadeIn: nonNegative(entry.fadeIn, 0),
    fadeOut: nonNegative(entry.fadeOut, 0),
  };
  if (entry.scene != null && String(entry.scene).trim() !== '') track.scene = String(entry.scene).trim();
  return track;
}

/** 把入库条目数组构建成 music.json 结构；重复 id 直接抛错（入库去重红线）。 */
export function buildAudioManifest(entries, options = {}) {
  if (!Array.isArray(entries)) fail('buildAudioManifest: entries 必须是数组', 'MANIFEST_INPUT');
  const seen = new Set();
  const tracks = entries.map((entry, index) => {
    const track = normalizeTrack(entry, index);
    if (seen.has(track.id)) fail('buildAudioManifest: id 重复：' + track.id + '（入库去重失败）', 'MANIFEST_DUPLICATE_ID');
    seen.add(track.id);
    return track;
  });
  return {
    schemaVersion: AUDIO_MANIFEST_SCHEMA_VERSION,
    tracks,
    ...(options.generatedAt ? { generatedAt: String(options.generatedAt) } : {}),
  };
}

/** 按场景聚合出引擎可用的播放计划：{scene: {music:[{trackId,volume,loop,fadeIn}], ambience:[], sfx:[]}}。 */
export function buildSceneAudioPlan(manifest) {
  const plan = {};
  const tracks = isRecord(manifest) && Array.isArray(manifest.tracks) ? manifest.tracks : [];
  for (const track of tracks) {
    if (!isRecord(track) || !track.scene) continue;
    const scene = String(track.scene);
    if (!plan[scene]) plan[scene] = { music: [], ambience: [], sfx: [] };
    const kind = AUDIO_KINDS.includes(track.kind) ? track.kind : 'sfx';
    plan[scene][kind].push({
      trackId: track.id,
      kind,
      volume: track.volume,
      loop: track.loop,
      fadeIn: track.fadeIn,
    });
  }
  return plan;
}

function toFileSet(files) {
  if (!files) return null;
  const set = new Set();
  const add = (value) => {
    const normalized = toFileString(value).replace(/^\.\//, '');
    if (!normalized) return;
    set.add(normalized);
  };
  if (Array.isArray(files)) files.forEach(add);
  else if (files instanceof Set) files.forEach(add);
  else if (isRecord(files)) Object.keys(files).forEach(add);
  return set;
}

function basename(file) {
  const normalized = toFileString(file);
  const slash = normalized.lastIndexOf('/');
  return slash >= 0 ? normalized.slice(slash + 1) : normalized;
}

function hasFile(set, file) {
  if (!set) return true;
  const normalized = toFileString(file).replace(/^\.\//, '');
  return set.has(normalized) || set.has(basename(normalized));
}

/**
 * 校验 music.json。
 * @param {{manifest:object, files?:string[]|Set<string>|object, requiredScenes?:string[]}} input
 *   files 提供时检查每条 track 的文件是否存在（支持 basename 匹配）；缺省跳过文件检查。
 *   requiredScenes 里的每个场景必须至少有一首 music（error），没有 ambience 只算 warning。
 * @returns {{ok:boolean, errors:string[], warnings:string[]}}
 */
export function validateAudioManifest(input = {}) {
  const errors = [];
  const warnings = [];
  const { manifest, requiredScenes } = input;
  const files = toFileSet(input.files);
  if (!isRecord(manifest)) {
    errors.push('music manifest 顶层必须是对象');
    return { ok: false, errors, warnings };
  }
  if (manifest.schemaVersion !== AUDIO_MANIFEST_SCHEMA_VERSION) {
    errors.push('schemaVersion 必须是 ' + AUDIO_MANIFEST_SCHEMA_VERSION + '（当前 ' + JSON.stringify(manifest.schemaVersion) + '）');
  }
  if (!Array.isArray(manifest.tracks)) {
    errors.push('tracks 必须是数组');
    return { ok: false, errors, warnings };
  }
  if (manifest.tracks.length === 0) warnings.push('tracks 为空：还没有登记任何音乐/音效');
  const seen = new Set();
  const sceneTracks = new Map();
  manifest.tracks.forEach((track, index) => {
    const where = 'tracks[' + index + ']';
    if (!isRecord(track)) {
      errors.push(where + ' 必须是对象');
      return;
    }
    const id = typeof track.id === 'string' ? track.id.trim() : '';
    if (!id) errors.push(where + ' 缺少 id');
    else if (seen.has(id)) errors.push(where + ' id 重复：' + id);
    else seen.add(id);
    const file = toFileString(track.file);
    if (!file) errors.push(where + '（' + (id || '未命名') + '）缺少 file');
    else if (!hasFile(files, file)) errors.push(where + '（' + (id || '未命名') + '）文件不存在：' + file);
    if (!AUDIO_KINDS.includes(track.kind)) {
      errors.push(where + '（' + (id || '未命名') + '）kind 非法：' + JSON.stringify(track.kind));
    }
    const format = track.format || formatOfFile(file);
    if (format && !AUDIO_FORMATS.includes(format)) {
      errors.push(where + '（' + (id || '未命名') + '）格式不支持：' + format + '（只收 wav/mp3/ogg）');
    }
    if (!AUDIO_FORMATS.includes(format)) {
      warnings.push(where + '（' + (id || '未命名') + '）无法从文件推断音频格式');
    } else if (format !== 'wav') {
      warnings.push(where + '（' + (id || '未命名') + '）是 ' + format + '：浏览器可播但时长未知；交付前建议转 WAV 或补 duration');
    }
    if (track.duration === 'unknown' || track.duration == null) {
      if (format === 'wav') warnings.push(where + '（' + (id || '未命名') + '）缺少 duration');
    } else if (!Number.isFinite(Number(track.duration)) || Number(track.duration) < 0) {
      errors.push(where + '（' + (id || '未命名') + '）duration 非法：' + JSON.stringify(track.duration));
    }
    if (typeof track.loop !== 'boolean') errors.push(where + '（' + (id || '未命名') + '）loop 必须是布尔值');
    if (track.volume != null && (!Number.isFinite(Number(track.volume)) || Number(track.volume) < 0 || Number(track.volume) > 1)) {
      errors.push(where + '（' + (id || '未命名') + '）volume 必须在 0..1');
    }
    for (const key of ['fadeIn', 'fadeOut']) {
      if (track[key] != null && (!Number.isFinite(Number(track[key])) || Number(track[key]) < 0)) {
        errors.push(where + '（' + (id || '未命名') + '）' + key + ' 必须是非负数（毫秒）');
      }
    }
    if (track.scene) {
      const scene = String(track.scene);
      if (!sceneTracks.has(scene)) sceneTracks.set(scene, []);
      sceneTracks.get(scene).push(track);
    }
  });
  if (Array.isArray(requiredScenes)) {
    for (const scene of requiredScenes) {
      const name = String(scene);
      const tracks = sceneTracks.get(name) || [];
      const music = tracks.filter((track) => track.kind === 'music');
      const ambience = tracks.filter((track) => track.kind === 'ambience');
      if (music.length === 0) errors.push('场景 "' + name + '" 缺少 BGM（kind=music 且 scene=' + name + '）');
      if (ambience.length === 0) warnings.push('场景 "' + name + '" 缺少环境音（kind=ambience），过场会显得干');
      if (music.length > 1) warnings.push('场景 "' + name + '" 配了 ' + music.length + ' 首 BGM，引擎默认只会播第一首');
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

/** 一行摘要，供 CLI/测试打印。 */
export function summarizeAudioManifest(manifest) {
  const tracks = isRecord(manifest) && Array.isArray(manifest.tracks) ? manifest.tracks : [];
  const byKind = {};
  const scenes = new Set();
  for (const track of tracks) {
    if (!isRecord(track)) continue;
    const kind = AUDIO_KINDS.includes(track.kind) ? track.kind : 'unknown';
    byKind[kind] = (byKind[kind] || 0) + 1;
    if (track.scene) scenes.add(String(track.scene));
  }
  return { tracks: tracks.length, byKind, scenes: [...scenes].sort() };
}

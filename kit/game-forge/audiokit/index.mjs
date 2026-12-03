// audiokit 统一入口：WAV 解析 → 音频/视频入库 → music.json 构建/校验/场景映射。
export const AUDIOKIT_VERSION = '0.1.0';

export { AudiokitError, fail } from './errors.mjs';
export {
  WAV_PCM_FORMAT,
  WAV_EXTENSIBLE_FORMAT,
  WAV_BITS,
  isWav,
  parseWav,
} from './wav.mjs';
export {
  AUDIO_MANIFEST_SCHEMA_VERSION,
  AUDIO_KINDS,
  AUDIO_FORMATS,
  formatOfFile,
  normalizeTrack,
  buildAudioManifest,
  buildSceneAudioPlan,
  validateAudioManifest,
  summarizeAudioManifest,
} from './manifest.mjs';
export {
  AUDIO_SOURCE_TYPES,
  VIDEO_FORMATS,
  normalizeSourceType,
  ingestAudio,
  ingestVideo,
  buildAudioProvenance,
  mergeAudioProvenance,
} from './ingest.mjs';

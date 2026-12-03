// artkit 统一入口：参考图/AI 生图 → 一图多素材切图 → 色板/像素化 → 审核 → 来源与授权清单（PROVENANCE）。
export const ARTKIT_VERSION = '0.2.0';

export { ArtkitError } from './errors.mjs';
export {
  SOURCE_TYPES,
  SOURCE_TYPE_LABELS,
  decodePNG,
  normalizeSource,
  loadSourceManifest,
  ingestSources,
  ingestFromFile,
} from './ingest.mjs';
export {
  normalizeHex,
  hexToRgb,
  rgbToHex,
  collectColors,
  medianCutPalette,
  extractPalette,
  extractPaletteColors,
  toAssetkitPalette,
  nearestPaletteIndex,
} from './palette.mjs';
export { pixelize, pixelizeFrame } from './pixelize.mjs';
export {
  PROVENANCE_SCHEMA_VERSION,
  ASSET_SOURCE_TYPES,
  buildProvenance,
  validateProvenance,
  summarizeProvenance,
} from './provenance.mjs';
export {
  SHEET_SCHEMA_VERSION,
  normalizeSheetSpec,
  sheetGeometry,
  cellRect,
  resolveSheetImage,
  removeKeyColor,
  sliceSheet,
} from './sheet.mjs';
export {
  GENERATE_SCHEMA_VERSION,
  DEFAULT_AI_LICENSE,
  DEFAULT_STYLE,
  DEFAULT_NEGATIVE,
  SHEET_PRESETS,
  resolveSheetSpec,
  describeSubject,
  composeSheetPrompt,
  buildSheetRequest,
  extractStyleFromBible,
  readPngSize,
  createMockProvider,
  createHttpProvider,
  generateSheet,
  buildGenerationProvenance,
} from './generate.mjs';
export { REVIEW_SCHEMA_VERSION, reviewSheet, reviewFrames } from './review.mjs';

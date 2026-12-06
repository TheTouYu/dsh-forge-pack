// qianxing/assets/index.mjs — 千星资源目录/选型公开 API（零依赖）
export {
  CATALOG_SCHEMA,
  CATALOG_REL_PATH,
  DEFAULT_LOCALE,
  KIND_LABELS,
  KINDS,
  MEDIA_BASE,
  PICK_KINDS,
  TOOL_BASE,
  TOOL_PATHS,
  defaultCatalogPath,
  getAsset,
  loadCatalog,
  normalizeAsset,
  previewMediaOf,
  readCatalogStatus,
  searchAssets,
  toAssetCard,
} from "./catalog.mjs";

export {
  PICK_KINDS as SELECTION_PICK_KINDS,
  SELECTION_SCHEMA,
  SLOT_PATTERN,
  buildAssetRefs,
  emptySelection,
  integrationNotes,
  loadSelection,
  pickFromAsset,
  pickManualImage,
  renderLuaRefs,
  renderRefsMarkdown,
  upsertPick,
  validateSelection,
} from "./selection.mjs";

export { ASSETS_USAGE, ASSETS_VERSION, main as assetsMain } from "./cli.mjs";

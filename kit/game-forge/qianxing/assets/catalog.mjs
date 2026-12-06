// qianxing/assets/catalog.mjs — 千星资源目录（ugc-asset-search 本地缓存）只读访问
//
// 数据来源：DSH 插件 ugc-asset-search-dsh-plugin 同步到本机的 catalog.json
//   %USERPROFILE%\\.cache\\ugc-asset-search-v1\\catalog.json（约 54MB，schema=1）
// 本模块零依赖、只读：不发起网络请求；预览媒体 URL 由缓存结构与插件公开的
// OSS/工具路径推导，仅用于挑选时预览，不保证长期可用。
//
// 目录只有三种资源：sound（音效）/ effect（特效）/ bgm（背景音乐）。
// 图片类资产不在该目录中（编辑器图片库/静态图 100001-100003 另走手工登记，kind=image）。
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const CATALOG_SCHEMA = 1;
export const CATALOG_REL_PATH = join(".cache", "ugc-asset-search-v1", "catalog.json");
export const KINDS = ["sound", "effect", "bgm"];
export const PICK_KINDS = ["sound", "effect", "bgm", "image"];
export const KIND_LABELS = { sound: "音效", effect: "特效", bgm: "背景音乐", image: "图片/静态图" };
export const TOOL_PATHS = { sound: "SoundEffectPlayer", effect: "EffectPlayer", bgm: "BgmPlayer" };
export const MEDIA_BASE = "https://oss.xiaomol444.xyz/ugc-tool-data";
export const TOOL_BASE = "https://tool.xiaomol444.xyz";
export const DEFAULT_LOCALE = "zh-CN";

/** 缓存文件默认路径（可用环境变量 UGC_ASSET_CATALOG 覆盖）。 */
export function defaultCatalogPath(env = process.env) {
  const override = env && env.UGC_ASSET_CATALOG;
  if (override) return override;
  const home = env && env.USERPROFILE ? env.USERPROFILE : env && env.HOME ? env.HOME : "";
  return home ? join(home, CATALOG_REL_PATH) : CATALOG_REL_PATH;
}

/** 读缓存状态（不解析大文件）：路径/存在/大小/是否需要 sync。 */
export function readCatalogStatus({ cachePath = defaultCatalogPath() } = {}) {
  const status = { cachePath, exists: false, bytes: 0, release: null, counts: null, needsSync: true };
  if (!existsSync(cachePath)) return status;
  try {
    const stat = statSync(cachePath);
    status.exists = true;
    status.bytes = stat.size;
  } catch {
    return status;
  }
  try {
    const doc = JSON.parse(readFileSync(cachePath, "utf8"));
    const catalog = doc && doc.catalog ? doc.catalog : {};
    status.release = doc.release || null;
    status.counts = countsOf(catalog);
    status.needsSync = false;
  } catch {
    status.needsSync = true;
  }
  return status;
}

function pickLocale(map, locale = DEFAULT_LOCALE) {
  if (!map || typeof map !== "object") return undefined;
  if (map[locale] !== undefined && map[locale] !== "") return map[locale];
  for (const key of Object.keys(map)) {
    if (map[key] !== undefined && map[key] !== "" && (!Array.isArray(map[key]) || map[key].length)) return map[key];
  }
  return undefined;
}

function pickText(map, locale) {
  const value = pickLocale(map, locale);
  return typeof value === "string" ? value : value === undefined ? "" : String(value);
}

function pickList(map, locale) {
  const value = pickLocale(map, locale);
  return Array.isArray(value) ? value.map(String) : [];
}

/** 推导预览媒体 URL（与插件搜索结果中的 media 字段同源路径）。 */
export function previewMediaOf(kind, id, media = {}) {
  const textId = String(id);
  if (kind === "sound") {
    return { audio: MEDIA_BASE + "/SoundEffectPlayer/audio/" + textId + ".mp3" };
  }
  if (kind === "effect") {
    const entry = (media.effect && media.effect[textId]) || null;
    const out = {};
    if (entry && entry.icon) out.icon = MEDIA_BASE + "/EffectPlayer/icon/" + entry.icon;
    if (entry && entry.video) out.video = MEDIA_BASE + "/EffectPlayer/webm/" + entry.video;
    if (entry && entry.audio) out.audio = MEDIA_BASE + "/EffectPlayer/audio/" + entry.audio;
    return out;
  }
  if (kind === "bgm") {
    const entry = (media.bgm && media.bgm[textId]) || null;
    const out = {};
    if (entry && entry.songId) out.song = "https://music.163.com/song?id=" + entry.songId;
    if (entry && entry.albumId) out.cover = MEDIA_BASE + "/BgmPlayer/album_pic/" + entry.albumId + ".jpg";
    return out;
  }
  return {};
}

/** 原始目录条目 → 规范资产。 */
export function normalizeAsset(raw, media = {}, { locale = DEFAULT_LOCALE } = {}) {
  if (!raw || typeof raw !== "object") throw new Error("catalog: 非法资产条目");
  const kind = String(raw.kind || "");
  if (!KINDS.includes(kind)) throw new Error("catalog: 未知资产类型 " + kind);
  const id = String(raw.id !== undefined ? raw.id : String(raw.resourceId || "").split(":").pop());
  const audioDescription = pickText(raw.audio && raw.audio.description, locale);
  const asset = {
    resourceId: String(raw.resourceId || kind + ":" + id),
    id,
    assetId: Number.parseInt(id, 10),
    kind,
    title: pickText(raw.titles, locale),
    titles: raw.titles || {},
    description: pickText(raw.description, locale),
    detailedDescription: pickText(raw.detailedDescription, locale),
    keywords: pickList(raw.keywords, locale),
    suggestedUses: pickList(raw.suggestedUses, locale),
    hasAudio: Boolean(raw.hasAudio),
    audioDescription,
    duration: typeof raw.duration === "number" ? raw.duration : null,
    isLoop: raw.isLoop === undefined ? null : Boolean(raw.isLoop),
    giVersion: raw.giVersion || null,
    category: raw.category === undefined ? null : String(raw.category),
    href: TOOL_BASE + "/" + (TOOL_PATHS[kind] || "SoundEffectPlayer") + "?id=" + id,
    media: previewMediaOf(kind, id, media),
  };
  return asset;
}

function countsOf(catalog) {
  const byKind = (catalog && catalog.coverage && catalog.coverage.byKind) || null;
  const counts = byKind && typeof byKind === "object" ? { ...byKind } : { sound: 0, effect: 0, bgm: 0 };
  const total = counts.sound + counts.effect + counts.bgm;
  return { sound: counts.sound || 0, effect: counts.effect || 0, bgm: counts.bgm || 0, total };
}

/** 解析整份缓存（一次约 1-2s / 数百 MB 峰值）。 */
export function loadCatalog({ cachePath = defaultCatalogPath(), locale = DEFAULT_LOCALE } = {}) {
  if (!existsSync(cachePath)) {
    const error = new Error("资源目录缓存不存在：" + cachePath + "（先用 DSH 工具 miliastra_assets action=sync 同步 ≈54MB）");
    error.code = "CATALOG_MISSING";
    throw error;
  }
  const doc = JSON.parse(readFileSync(cachePath, "utf8"));
  if (Number(doc.schema) !== CATALOG_SCHEMA) {
    const error = new Error("资源目录缓存 schema=" + doc.schema + "，本版本只支持 schema=" + CATALOG_SCHEMA);
    error.code = "CATALOG_SCHEMA_UNSUPPORTED";
    throw error;
  }
  const rawCatalog = doc.catalog || {};
  const media = doc.media || {};
  const assets = new Map();
  for (const raw of rawCatalog.assets || []) {
    const asset = normalizeAsset(raw, media, { locale });
    assets.set(asset.resourceId, asset);
  }
  return {
    cachePath,
    release: doc.release || null,
    schema: Number(doc.schema),
    indexVersion: rawCatalog.indexVersion || null,
    counts: countsOf(rawCatalog),
    locale,
    assets,
  };
}

function haystack(asset) {
  return {
    title: asset.title.toLowerCase(),
    keywords: asset.keywords.join(" ").toLowerCase(),
    description: asset.description.toLowerCase(),
    detailed: asset.detailedDescription.toLowerCase(),
    uses: asset.suggestedUses.join(" ").toLowerCase(),
    audio: asset.audioDescription.toLowerCase(),
  };
}

/** 关键词搜索（本地、确定性）。返回带 score 的资产列表。 */
export function searchAssets(catalog, query, { kind = null, limit = 15, excludeIds = [], locale } = {}) {
  if (kind && !KINDS.includes(kind)) throw new Error("search: kind 只能是 " + KINDS.join("/"));
  const tokens = String(query || "")
    .toLowerCase()
    .split(/[\s,，;；、|/]+/)
    .map((token) => token.trim())
    .filter(Boolean);
  const exclude = new Set((Array.isArray(excludeIds) ? excludeIds : [excludeIds]).map(String).filter(Boolean));
  const results = [];
  for (const asset of catalog.assets.values()) {
    if (kind && asset.kind !== kind) continue;
    if (exclude.has(asset.resourceId) || exclude.has(asset.id)) continue;
    const text = haystack(asset);
    let score = 0;
    if (tokens.length === 0) score = 1;
    for (const token of tokens) {
      if (text.title === token) score += 120;
      else if (text.title.includes(token)) score += 60;
      if (text.keywords.includes(token)) score += 40;
      if (text.description.includes(token)) score += 20;
      if (text.detailed.includes(token)) score += 10;
      if (text.uses.includes(token)) score += 10;
      if (text.audio.includes(token)) score += 10;
    }
    if (score <= 0) continue;
    results.push({ ...asset, score });
  }
  results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title) || a.assetId - b.assetId);
  return results.slice(0, Math.max(1, Math.min(Number(limit) || 15, 200)));
}

/** 按 resourceId / 数字 id 取资产。 */
export function getAsset(catalog, idOrResourceId) {
  const key = String(idOrResourceId || "").trim();
  if (catalog.assets.has(key)) return catalog.assets.get(key);
  const numeric = key.includes(":") ? key : "sound:" + key;
  if (catalog.assets.has(numeric)) return catalog.assets.get(numeric);
  for (const asset of catalog.assets.values()) {
    if (asset.id === key) return asset;
  }
  return null;
}

/** 供 CLI/JSON 的精简视图。 */
export function toAssetCard(asset) {
  return {
    resourceId: asset.resourceId,
    assetId: asset.assetId,
    kind: asset.kind,
    title: asset.title,
    description: asset.description,
    keywords: asset.keywords,
    suggestedUses: asset.suggestedUses,
    duration: asset.duration,
    isLoop: asset.isLoop,
    hasAudio: asset.hasAudio,
    audioDescription: asset.audioDescription || undefined,
    href: asset.href,
    media: asset.media,
    score: asset.score,
  };
}

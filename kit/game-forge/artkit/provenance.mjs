// artkit/provenance.mjs — 生成/校验 project/assets/PROVENANCE.json。
// 核心约束：procedural-placeholder 不得 delivered=true；缺 license 只警告；schema 错误报 error。
import { ArtkitError, fail } from './errors.mjs';
import { SOURCE_TYPES } from './ingest.mjs';

export const PROVENANCE_SCHEMA_VERSION = 1;
export const ASSET_SOURCE_TYPES = SOURCE_TYPES;

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toIso(value, fallback) {
  if (typeof value === 'string' && value && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return fallback;
}

/** 从登记条目（ingest 产物或手写对象）生成 PROVENANCE 草案。 */
export function buildProvenance(entries, options = {}) {
  if (!Array.isArray(entries)) fail('buildProvenance: entries 必须是数组');
  const now = options.now instanceof Date ? options.now : new Date();
  const generatedAt = toIso(options.generatedAt, toIso(now.toISOString(), new Date().toISOString()));
  const assets = entries.map((entry, index) => {
    if (!isRecord(entry)) fail('buildProvenance: entries[' + index + '] 必须是对象');
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id) fail('buildProvenance: entries[' + index + '] 缺少 id');
    const asset = {
      id,
      sourceType: entry.sourceType || null,
      sourcePath: typeof entry.sourcePath === 'string' ? entry.sourcePath : typeof entry.path === 'string' ? entry.path : null,
      license: typeof entry.license === 'string' && entry.license.trim() ? entry.license.trim() : null,
      createdAt: toIso(entry.createdAt, generatedAt),
      delivered: entry.delivered === true,
    };
    if (entry.model) asset.model = String(entry.model);
    if (entry.prompt) asset.prompt = String(entry.prompt);
    if (entry.seed != null) asset.seed = entry.seed;
    if (entry.note) asset.note = String(entry.note);
    return asset;
  });
  return { schemaVersion: PROVENANCE_SCHEMA_VERSION, generatedAt, assets };
}

/** 返回 { ok, errors, warnings }：errors 会让清单不可交付，warnings 是交付前需人工补齐。 */
export function validateProvenance(json) {
  const errors = [];
  const warnings = [];
  const record = isRecord(json);
  if (!record) {
    errors.push('PROVENANCE 顶层必须是对象');
    return { ok: false, errors, warnings };
  }
  if (json.schemaVersion !== PROVENANCE_SCHEMA_VERSION) {
    errors.push('schemaVersion 必须是 ' + PROVENANCE_SCHEMA_VERSION + '（当前 ' + JSON.stringify(json.schemaVersion) + '）');
  }
  if (typeof json.generatedAt !== 'string' || json.generatedAt === '' || Number.isNaN(Date.parse(json.generatedAt))) {
    errors.push('generatedAt 缺失或不是可解析的 ISO 时间');
  }
  if (!Array.isArray(json.assets)) {
    errors.push('assets 必须是数组');
    return { ok: false, errors, warnings };
  }
  if (json.assets.length === 0) warnings.push('assets 为空：还没有登记任何美术来源');
  const seenIds = new Set();
  json.assets.forEach((asset, index) => {
    const where = 'assets[' + index + ']';
    if (!isRecord(asset)) {
      errors.push(where + ' 必须是对象');
      return;
    }
    const id = typeof asset.id === 'string' ? asset.id.trim() : '';
    if (!id) errors.push(where + ' 缺少 id');
    else if (seenIds.has(id)) errors.push(where + ' id 重复：' + id);
    else seenIds.add(id);
    if (!ASSET_SOURCE_TYPES.includes(asset.sourceType)) {
      errors.push(where + ' sourceType 非法：' + JSON.stringify(asset.sourceType) + '（可选 ' + ASSET_SOURCE_TYPES.join('/') + '）');
    }
    if (typeof asset.sourcePath !== 'string' || asset.sourcePath.trim() === '') {
      errors.push(where + ' 缺少 sourcePath（来源图/生成物路径，用于追溯）');
    }
    if (typeof asset.license !== 'string' || asset.license.trim() === '') {
      warnings.push(where + '（' + (id || '未命名') + '）缺少 license：交付前必须补齐授权说明');
    }
    if (typeof asset.delivered !== 'boolean') {
      errors.push(where + ' delivered 必须是布尔值');
    } else if (asset.sourceType === 'procedural-placeholder' && asset.delivered === true) {
      errors.push(where + '（' + (id || '未命名') + '）procedural-placeholder 不得标记 delivered=true：占位符不能当交付美术');
    }
    if (typeof asset.createdAt !== 'string' || Number.isNaN(Date.parse(asset.createdAt))) {
      warnings.push(where + ' 缺少合法的 createdAt');
    }
    if (asset.sourceType === 'ai-generated') {
      if (!asset.model) warnings.push(where + '（' + (id || '未命名') + '）AI 生成资产缺少 model，无法复盘生成条件');
      if (!asset.prompt) warnings.push(where + '（' + (id || '未命名') + '）AI 生成资产缺少 prompt，无法复盘生成条件');
    }
  });
  return { ok: errors.length === 0, errors, warnings };
}

/** 一行摘要，供 CLI/测试打印。 */
export function summarizeProvenance(json) {
  const result = validateProvenance(json);
  const byType = {};
  const assets = Array.isArray(json && json.assets) ? json.assets : [];
  for (const asset of assets) {
    const key = asset && asset.sourceType ? asset.sourceType : 'unknown';
    byType[key] = (byType[key] || 0) + 1;
  }
  const delivered = assets.filter((asset) => asset && asset.delivered === true).length;
  return { ok: result.ok, assets: assets.length, delivered, byType, errors: result.errors, warnings: result.warnings };
}

export { ArtkitError };

// qianxing/assets/selection.mjs — 资源选型清单（selection manifest）校验 / 引用产出
//
// 清单是「搜索 → 预览 → 入清单」的结果：每条 pick 记录资源 id + 用途槽位 + 依据，
// 生成器与 Lua 只消费它的稳定引用（assetId），不依赖目录缓存本身。
// 清单 schema 见 qianxing/knowledge/asset-selection.schema.json。
import { existsSync, readFileSync } from "node:fs";

export const SELECTION_SCHEMA = 1;
export const PICK_KINDS = ["sound", "effect", "bgm", "image"];
export const SLOT_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

const KIND_BY_RESOURCE = { sound: "sound", effect: "effect", bgm: "bgm", image: "image" };

export function emptySelection({ name = "assets", catalog = null, now = new Date() } = {}) {
  return {
    schemaVersion: SELECTION_SCHEMA,
    name,
    createdAt: now.toISOString(),
    catalog: catalog
      ? { release: catalog.release || null, indexVersion: catalog.indexVersion || null, cachePath: catalog.cachePath || null, counts: catalog.counts || null }
      : { release: null, indexVersion: null, cachePath: null, counts: null },
    picks: [],
  };
}

function isIntegerId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

/** 资产 → 清单条目（不修改清单）。 */
export function pickFromAsset(asset, { slot, purpose = "", rationale = "", verified = false } = {}) {
  if (!asset || !asset.resourceId) throw new Error("assets: pickFromAsset 需要目录资产");
  return {
    slot,
    kind: asset.kind,
    resourceId: asset.resourceId,
    assetId: asset.assetId,
    title: asset.title,
    duration: asset.duration,
    isLoop: asset.isLoop,
    hasAudio: asset.hasAudio,
    keywords: asset.keywords || [],
    href: asset.href || "",
    media: asset.media || {},
    purpose,
    rationale,
    verified: Boolean(verified),
  };
}

/** 手工图片/静态图条目（目录里没有 image 资源）。 */
export function pickManualImage({ slot, assetId, title = "", purpose = "", rationale = "", verified = false }) {
  return {
    slot,
    kind: "image",
    resourceId: "image:" + assetId,
    assetId,
    title,
    duration: null,
    isLoop: null,
    hasAudio: false,
    keywords: [],
    href: "",
    media: {},
    purpose,
    rationale,
    verified: Boolean(verified),
  };
}

export function upsertPick(selection, pick) {
  const doc = normalizeSelectionDoc(selection);
  const index = doc.picks.findIndex((item) => item.slot === pick.slot);
  if (index >= 0) doc.picks[index] = { ...doc.picks[index], ...pick };
  else doc.picks.push(pick);
  return doc;
}

function normalizeSelectionDoc(selection) {
  if (!selection || typeof selection !== "object" || Array.isArray(selection)) {
    throw new Error("assets: selection 必须是对象");
  }
  const doc = JSON.parse(JSON.stringify(selection));
  doc.schemaVersion = SELECTION_SCHEMA;
  doc.picks = Array.isArray(doc.picks) ? doc.picks : [];
  return doc;
}

/** 校验清单（永不抛异常；返回 {ok, errors, selection}）。 */
export function validateSelection(input) {
  let doc;
  try {
    doc = normalizeSelectionDoc(input);
  } catch (error) {
    return { ok: false, errors: [String(error && error.message ? error.message : error)], selection: null };
  }
  const errors = [];
  if (doc.schemaVersion !== SELECTION_SCHEMA) errors.push("schemaVersion 必须是 " + SELECTION_SCHEMA);
  if (typeof doc.name !== "string" || !doc.name.trim()) errors.push("name 必须是非空字符串");
  const slots = new Set();
  const resourceIds = new Set();
  for (const [index, pick] of doc.picks.entries()) {
    const label = "picks[" + index + "]";
    if (!pick || typeof pick !== "object") { errors.push(label + " 不是对象"); continue; }
    if (typeof pick.slot !== "string" || !SLOT_PATTERN.test(pick.slot)) errors.push(label + ".slot 非法（" + SLOT_PATTERN + "）");
    else if (slots.has(pick.slot)) errors.push(label + ".slot 重复：" + pick.slot);
    else slots.add(pick.slot);
    if (!PICK_KINDS.includes(pick.kind)) errors.push(label + ".kind 非法：" + pick.kind);
    if (typeof pick.resourceId !== "string" || !pick.resourceId.trim()) errors.push(label + ".resourceId 缺失");
    if (!isIntegerId(Number(pick.assetId))) errors.push(label + ".assetId 必须是正整数");
    if (pick.resourceId) {
      const prefix = String(pick.resourceId).split(":")[0];
      if (KIND_BY_RESOURCE[prefix] && prefix !== pick.kind) errors.push(label + ".resourceId 前缀与 kind 不一致");
      const key = String(pick.resourceId);
      if (resourceIds.has(key) && !String(pick.slot).startsWith("alias.")) errors.push(label + ".resourceId 重复：" + key + "（同一资源不同用途请用 alias.* 槽位）");
      else resourceIds.add(key);
    }
    if (typeof pick.rationale !== "string" || !pick.rationale.trim()) errors.push(label + ".rationale 必须写明依据（名称/描述/关键词/试听结论）");
  }
  return { ok: errors.length === 0, errors, selection: doc };
}

export function loadSelection(input) {
  if (typeof input === "string") {
    if (!existsSync(input)) return { ok: false, errors: ["selection 文件不存在：" + input], selection: null, path: input };
    try {
      const doc = JSON.parse(readFileSync(input, "utf8"));
      return { ...validateSelection(doc), path: input };
    } catch (error) {
      return { ok: false, errors: ["selection 解析失败：" + String(error && error.message ? error.message : error)], selection: null, path: input };
    }
  }
  return { ...validateSelection(input), path: null };
}

/** 生成器/Lua 只消费这个稳定引用表。 */
export function buildAssetRefs(selection) {
  const { selection: doc } = validateSelection(selection);
  const refs = { sound: {}, effect: {}, bgm: {}, image: {} };
  const picks = [];
  for (const pick of doc.picks) {
    const bucket = refs[pick.kind] || (refs[pick.kind] = {});
    bucket[pick.slot] = pick.assetId;
    picks.push({
      slot: pick.slot,
      kind: pick.kind,
      assetId: pick.assetId,
      resourceId: pick.resourceId,
      title: pick.title || "",
      purpose: pick.purpose || "",
      rationale: pick.rationale,
      verified: Boolean(pick.verified),
    });
  }
  return {
    schemaVersion: SELECTION_SCHEMA,
    name: doc.name,
    catalogRelease: doc.catalog && doc.catalog.release ? doc.catalog.release : null,
    refs,
    picks,
    integration: integrationNotes(),
  };
}

export function integrationNotes() {
  return {
    sound: "game.PlayAudio2D(audioId)：audioId 取 refs.sound[slot]。目录音效 id 是否可直接作为 PlayAudio2D 的 audioId 需在编辑器音效配置/真机确认（未验）。",
    effect: "界面动效控件 animationId 或编辑器特效配置：先按 refs.effect[slot] 登记，编辑器内实际引用 id 待差分确认（未验）。",
    bgm: "关卡背景音乐在编辑器声音配置中指定；refs.bgm[slot] 作为候选 id 记录（未验）。",
    image: "图片资产用编辑器图片库/静态图 id（100001 矩形 / 100002 圆 / 100003 三角等）；目录无图片资源，image 类为手工登记。",
  };
}

function luaString(value) {
  return "'" + String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\r?\n/g, " ") + "'";
}

/** 生成 Lua 引用片段（可直接 require 或粘进脚本）。 */
export function renderLuaRefs(assetRefs, { moduleName = "ASSET_REFS", banner = null } = {}) {
  const lines = [];
  lines.push("-- " + (banner || "AUTO-GENERATED by qianxing/assets — 资源选型引用（assetId）"));
  lines.push("-- 来源：" + (assetRefs.catalogRelease ? "catalog " + assetRefs.catalogRelease : "手工登记") + " · 清单：" + assetRefs.name);
  lines.push("-- 注意：sound → game.PlayAudio2D(id)；effect/bgm 的运行时映射待编辑器/真机确认。");
  lines.push("local " + moduleName + " = {");
  for (const kind of ["sound", "effect", "bgm", "image"]) {
    const bucket = assetRefs.refs[kind] || {};
    const slots = Object.keys(bucket).sort();
    lines.push("  " + kind + " = {");
    for (const slot of slots) lines.push("    [" + luaString(slot) + "] = " + bucket[slot] + ",");
    lines.push("  },");
  }
  lines.push("}");
  lines.push("");
  lines.push("return " + moduleName);
  return lines.join("\n") + "\n";
}

/** 生成 Markdown 选型说明。 */
export function renderRefsMarkdown(assetRefs) {
  const lines = [];
  lines.push("# 资源选型引用 · " + assetRefs.name);
  lines.push("");
  lines.push("- catalog：" + (assetRefs.catalogRelease || "-") + "（目录 release；选型后即使目录更新也按 assetId 引用）");
  lines.push("- 清单条目：" + assetRefs.picks.length + "（音效 " + Object.keys(assetRefs.refs.sound || {}).length + " / 特效 " + Object.keys(assetRefs.refs.effect || {}).length + " / 音乐 " + Object.keys(assetRefs.refs.bgm || {}).length + " / 图片 " + Object.keys(assetRefs.refs.image || {}).length + "）");
  lines.push("");
  lines.push("| slot | kind | assetId | 标题 | 用途 | 依据 | 已验证 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- |");
  for (const pick of assetRefs.picks) {
    lines.push("| " + pick.slot + " | " + pick.kind + " | " + pick.assetId + " | " + (pick.title || "-") + " | " + (pick.purpose || "-") + " | " + pick.rationale + " | " + (pick.verified ? "是" : "否") + " |");
  }
  lines.push("");
  lines.push("## 运行时映射");
  lines.push("");
  for (const [kind, note] of Object.entries(assetRefs.integration)) lines.push("- **" + kind + "**：" + note);
  lines.push("");
  return lines.join("\n") + "\n";
}

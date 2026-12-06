// qianxing/generate/tables.mjs — 数据表生成（能力单元/单位状态/技能/道具/多语言）
//
// 数据来源：适配蓝图 combat/content 段；数值与能力引用须来自 blueprint（由 Q5 转换时对照 knowledge/）。
// 输出 CSV + Markdown：编辑器内逐表配置／导入，或作为人工复核清单。
import { asObject, asString, csvTable, ensureArray, mdTable, sanitizeId } from "./util.mjs";

export const TABLES_DOC = { entry: "mh29wpicgvh0" };

function jsonCell(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function abilityRows(combat) {
  return ensureArray(combat.abilities).map((ability) => [
    asString(ability.id, sanitizeId(ability.name, "ability")),
    asString(ability.name),
    asString(ability.kind),
    jsonCell(asObject(ability.params)),
    ensureArray(ability.effects).length,
  ]);
}

function unitStateRows(combat) {
  return ensureArray(combat.unitStates).map((state) => [
    asString(state.id, sanitizeId(state.name, "state")),
    asString(state.name),
    state.duration === undefined ? "" : state.duration,
    state.stackable === undefined ? "" : String(Boolean(state.stackable)),
    jsonCell(ensureArray(state.modifiers)),
    asString(state.nodeGraphId, ""),
  ]);
}

function skillRows(combat) {
  return ensureArray(combat.skills).map((skill) => [
    asString(skill.id, sanitizeId(skill.name, "skill")),
    asString(skill.name),
    asString(skill.ownerType),
    skill.cooldown === undefined ? "" : skill.cooldown,
    asString(skill.nodeGraphId, ""),
    ensureArray(skill.timeline).length,
  ]);
}

function factionRows(combat) {
  return ensureArray(combat.factions).map((faction) => [
    asString(faction.id, sanitizeId(faction.name, "faction")),
    asString(faction.name),
    jsonCell(ensureArray(faction.relations)),
  ]);
}

function itemRows(content) {
  return ensureArray(content.items).map((item) => [
    asString(item.id, sanitizeId(item.name, "item")),
    asString(item.name),
    asString(item.rarity ?? item.rarityId ?? "", ""),
    asString(item.description ?? item.desc ?? "", ""),
    jsonCell(item.price ?? item.value ?? ""),
    jsonCell(item.effects ?? ""),
  ]);
}

function localizationColumns(localization) {
  const known = new Set(["key", "zh_cn"]);
  const extra = new Set();
  for (const entry of localization) {
    for (const key of Object.keys(asObject(entry))) {
      if (!known.has(key) && !key.startsWith("_")) extra.add(key);
    }
  }
  return ["key", "zh_cn"].concat(Array.from(extra).sort());
}

function localizationRows(localization) {
  const columns = localizationColumns(localization);
  return localization.map((entry) => columns.map((column) => asString(entry[column], "")));
}

export function buildTablesData(blueprint) {
  const blue = asObject(blueprint);
  const combat = asObject(blue.combat);
  const content = asObject(blue.content);
  const localization = ensureArray(content.localization);
  const tables = {
    abilities: {
      file: "data/abilities.csv",
      header: ["id", "name", "kind", "params", "effectCount"],
      rows: abilityRows(combat),
    },
    unitStates: {
      file: "data/unit-states.csv",
      header: ["id", "name", "duration", "stackable", "modifiers", "nodeGraphId"],
      rows: unitStateRows(combat),
    },
    skills: {
      file: "data/skills.csv",
      header: ["id", "name", "ownerType", "cooldown", "nodeGraphId", "timelineSteps"],
      rows: skillRows(combat),
    },
    factions: {
      file: "data/factions.csv",
      header: ["id", "name", "relations"],
      rows: factionRows(combat),
    },
    items: {
      file: "data/items.csv",
      header: ["id", "name", "rarity", "description", "price", "effects"],
      rows: itemRows(content),
    },
    localization: {
      file: "data/localization.csv",
      header: localizationColumns(localization),
      rows: localizationRows(localization),
    },
  };
  const counts = {};
  for (const key of Object.keys(tables)) counts[key] = tables[key].rows.length;
  counts.dataRows = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return { tables, counts, localization, content };
}

function tablesReadme(blueprint, result, knowledgePresent) {
  const lines = [];
  lines.push("# 数据表清单（GameForge → 千星奇域）");
  lines.push("");
  lines.push("由 qianxing/generate/tables.mjs 从适配蓝图 combat/content 段生成；CSV 供编辑器逐表配置/人工复核。");
  lines.push("官方入口：https://act.mihoyo.com/ys/ugc/tutorial/detail/" + TABLES_DOC.entry);
  lines.push("");
  lines.push(mdTable(
    ["表", "文件", "行数", "编辑器位置"],
    [
      ["能力单元", "data/abilities.csv", result.counts.abilities, "战斗预设 → 能力单元"],
      ["单位状态", "data/unit-states.csv", result.counts.unitStates, "战斗预设 → 单位状态"],
      ["技能", "data/skills.csv", result.counts.skills, "战斗预设 → 技能"],
      ["阵营", "data/factions.csv", result.counts.factions, "战斗预设 → 阵营关系"],
      ["道具", "data/items.csv", result.counts.items, "内容 → 道具/背包"],
      ["多语言", "data/localization.csv", result.counts.localization, "多语言文本管理"],
    ]
  ));
  lines.push("");
  lines.push("总数据行数：" + result.counts.dataRows + "。");
  lines.push("");
  lines.push("## 使用方式");
  lines.push("");
  lines.push("1. 打开编辑器对应配置界面，按 CSV 逐行新建/核对，或作为人工录入清单。");
  lines.push("2. 多语言表：key 为文本映射 ID；zh_cn 为简体中文，其余语言列按蓝图 content.localization 自动并集。");
  lines.push("3. 能力/状态/技能中的 nodeGraphId 对应 nodegraph/*.dsl.md 里的图；宿主注入后用 assets:mounts list 校验挂载。");
  lines.push("");
  lines.push("## 来源与限制");
  lines.push("");
  lines.push("- 数值只能来自蓝图（Q5 转换时对照 qianxing/knowledge/）；缺失字段留空表示需人工补。");
  if (knowledgePresent) lines.push("- 知识库存在：能力/限制引用见 qianxing/knowledge/capabilities.json 与 limits.json。");
  else lines.push("- 知识库缺失：本表只做结构化搬运，不校验数值合法性（请先补齐 qianxing/knowledge/）。");
  lines.push("");
  return lines.join("\n");
}

function localizationMarkdown(result) {
  const lines = [];
  lines.push("# 多语言文本表");
  lines.push("");
  lines.push("列：" + result.tables.localization.header.join(" / "));
  lines.push("");
  const columns = result.tables.localization.header;
  lines.push(mdTable(columns, result.tables.localization.rows.slice(0, 60)));
  if (result.tables.localization.rows.length > 60) {
    lines.push("");
    lines.push("（仅预览前 60 行，全量见 data/localization.csv）");
  }
  lines.push("");
  return lines.join("\n");
}

export function generateTables(blueprint, outDir, ctx) {
  const result = buildTablesData(blueprint);
  const files = [];
  for (const key of Object.keys(result.tables)) {
    const table = result.tables[key];
    files.push(ctx.write(table.file, csvTable(table.header, table.rows)));
  }
  files.push(ctx.write("data/localization.md", localizationMarkdown(result)));
  const knowledgePresent = Boolean(ctx.knowledge && ctx.knowledge.present);
  files.push(ctx.write("data/README.md", tablesReadme(blueprint, result, knowledgePresent)));
  ctx.models.tables = { counts: result.counts, files };
  return { files, warnings: [], counts: result.counts };
}

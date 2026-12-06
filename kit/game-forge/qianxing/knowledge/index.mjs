// qianxing/knowledge/index.mjs — 知识库加载器（只读、容错）
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FILES = {
  capabilities: "capabilities.json",
  limits: "limits.json",
  nodes: "nodes.json",
  clientApi: "client-api.json",
  uiControls: "ui-controls.json",
  luaRecipes: "lua-recipes.json",
  hostCapabilities: "host-capabilities.json",
  shapefitEnv: "shapefit-env.json",
  hostMigration: "host-migration.json",
  sources: "sources.json",
};

export function knowledgeDir() { return HERE; }

export function loadKnowledge(dir = HERE) {
  const base = resolve(dir);
  const data = {};
  const warnings = [];
  for (const [key, file] of Object.entries(FILES)) {
    const path = join(base, file);
    if (!existsSync(path)) { warnings.push("知识库文件缺失：" + file); continue; }
    try { data[key] = JSON.parse(readFileSync(path, "utf8")); } catch (error) { warnings.push("知识库文件解析失败：" + file + " " + error.message); }
  }
  return { ...data, warnings, dir: base };
}

export function findCapability(knowledge, id) {
  return (knowledge?.capabilities?.entries ?? []).find((e) => e.id === id || e.doc === id) ?? null;
}
export function findNode(knowledge, identifier) {
  return (knowledge?.nodes?.nodes ?? []).find((n) => n.identifier === identifier || n.key === identifier) ?? null;
}
export function clientControls(knowledge) {
  return knowledge?.uiControls?.clientControls ?? [];
}
export function hostKnowledge(knowledge) {
  return knowledge?.sources?.hostKnowledge ?? [];
}
export function migrationEntry(knowledge, id) {
  return (knowledge?.hostMigration?.entries ?? []).find((entry) => entry.id === id) ?? null;
}

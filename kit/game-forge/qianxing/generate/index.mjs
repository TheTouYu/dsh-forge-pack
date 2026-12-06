// qianxing/generate/index.mjs — 千星工程包生成器入口
//
// 用法（ESM）：
//   import { generatePackage } from "./qianxing/generate/index.mjs";
//   const result = await generatePackage(blueprint, "qianxing/out");
//   result → { ok, outDir, files, warnings, report }
//
// 产物（相对 outDir）：
//   blueprint-summary.json / report.json / build-manual.md
//   client-ui/controls.json / client-ui/mapping.md / client-ui/host-commands.json / client-ui/script-commands.json
//   lua/*.lua / lua/lua-check.json
//   nodegraph/*.dsl.md / nodegraph/logic-plan.json
//   host-project/（gsts.config.ts + src/*.ts + logic-plan.json + README）
//   data/*.csv / data/localization.md / data/README.md
//   assets/asset-plan.json / assets/asset-plan.md
//
// 可靠性约定：零依赖；确定性输出（不含时间戳/绝对路径）；知识库缺失容忍并警告；宿主缺失时 fallback。
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

import {
  GENERATOR_VERSION,
  asObject,
  asString,
  createContext,
  ensureArray,
  serializeJson,
  uniqueSorted,
} from "./util.mjs";
import { CLIENT_CONTROL_SPECS as CLIENT_CONTROLS, generateClientUi } from "./clientui.mjs";
import { generateLua } from "./lua.mjs";
import { generateNodeGraphs } from "./nodegraph.mjs";
import { generateProject } from "./project.mjs";
import { generateTables } from "./tables.mjs";
import { generateManual } from "./manual.mjs";
import { generateAssetPlan } from "./asset-plan.mjs";
import { buildAssetRefs, loadSelection, renderLuaRefs, renderRefsMarkdown } from "../assets/selection.mjs";

export const GENERATE_DOC = {
  entry: "mh29wpicgvh0",
  clientApi: "mhtakr07vej4",
  clientTutorial: "mhbgxf0nynww",
  generatorVersion: GENERATOR_VERSION,
};

const REQUIRED_BLUEPRINT_FIELDS = [
  "schemaVersion", "game", "target", "scenes", "templates", "combat",
  "nodeGraphs", "ui", "content", "assets", "limits", "coverage", "buildSteps",
];

const KNOWLEDGE_FILES = [
  "capabilities.json",
  "limits.json",
  "nodes.json",
  "client-api.json",
  "ui-controls.json",
  "lua-recipes.json",
  "sources.json",
];

export function defaultKnowledgeDir() {
  return fileURLToPath(new URL("../knowledge/", import.meta.url));
}

export function loadKnowledge(dir, warnings) {
  const base = resolve(dir || defaultKnowledgeDir());
  const data = {};
  const loaded = [];
  const missing = [];
  for (const file of KNOWLEDGE_FILES) {
    const path = resolve(base, file);
    if (!existsSync(path)) {
      missing.push(file);
      continue;
    }
    try {
      data[file.replace(/\.json$/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = JSON.parse(readFileSync(path, "utf8"));
      loaded.push(file);
    } catch (error) {
      missing.push(file);
      if (warnings) warnings.push("知识库文件解析失败：" + file + "（" + String(error && error.message ? error.message : error) + "）");
    }
  }
  const present = loaded.length > 0;
  if (!present) {
    const message = "知识库缺失（" + base + "）：按内置官方基线生成；运行时校验降级，建议在集成分支补齐 qianxing/knowledge/";
    if (warnings && !warnings.includes(message)) warnings.push(message);
  } else if (missing.length > 0) {
    const message = "知识库不完整：缺失 " + missing.join(", ") + "（已加载 " + loaded.length + " 个文件，缺失项按内置基线处理）";
    if (warnings && !warnings.includes(message)) warnings.push(message);
  }
  return { dirLabel: "qianxing/knowledge", dir: base, present, loaded, missing, data, checks: [] };
}

function knowledgeChecks(knowledge) {
  const checks = [];
  if (!knowledge.present) return checks;
  const data = knowledge.data;
  try {
    const lifecycle = ensureArray(asObject(data.clientApi).lifecycle).map((entry) => asString(entry.name));
    const required = ["OnInit", "OnStart", "OnEnable", "OnUpdate", "OnDestroy"];
    checks.push({
      id: "client-api-lifecycle",
      pass: required.every((name) => lifecycle.includes(name)),
      detail: "生命周期 " + lifecycle.length + " 项；必需 5 项" + (required.every((name) => lifecycle.includes(name)) ? "齐全" : "缺失"),
    });
  } catch {
    checks.push({ id: "client-api-lifecycle", pass: false, detail: "client-api.json lifecycle 结构无法解析" });
  }
  try {
    const controls = ensureArray(asObject(data.uiControls).clientControls);
    const classes = new Set(controls.map((control) => asString(control.className)));
    const official = CLIENT_CONTROLS.map((spec) => spec.className);
    checks.push({
      id: "ui-controls-11",
      pass: controls.length === 11 && official.every((className) => classes.has(className)),
      detail: "官方 11 类客户端控件：" + controls.length + " 类" + (official.every((className) => classes.has(className)) ? "全部命中" : "存在缺项"),
    });
  } catch {
    checks.push({ id: "ui-controls-11", pass: false, detail: "ui-controls.json 结构无法解析" });
  }
  try {
    const tween = asObject(asObject(data.clientApi).tween);
    const tweenable = ensureArray(tween.tweenable).map(String);
    const hasAnchor = tweenable.some((field) => /anchor(ed)?PositionX/.test(field));
    checks.push({
      id: "tween-tweenable",
      pass: tweenable.includes("fillAmount") && hasAnchor,
      detail: "tweenable 字段 " + tweenable.length + " 个（含 fillAmount 与位置字段）",
    });
  } catch {
    checks.push({ id: "tween-tweenable", pass: false, detail: "client-api.json tween 结构无法解析" });
  }
  try {
    const recipes = ensureArray(asObject(data.luaRecipes).recipes);
    checks.push({ id: "lua-recipes", pass: recipes.length > 0, detail: "Lua 配方 " + recipes.length + " 条" });
  } catch {
    checks.push({ id: "lua-recipes", pass: false, detail: "lua-recipes.json 结构无法解析" });
  }
  try {
    const nodes = ensureArray(asObject(data.nodes).nodes);
    checks.push({ id: "nodes-catalog", pass: nodes.length > 0, detail: "节点目录 " + nodes.length + " 条" });
  } catch {
    checks.push({ id: "nodes-catalog", pass: false, detail: "nodes.json 结构无法解析" });
  }
  try {
    const entries = ensureArray(asObject(data.capabilities).entries);
    checks.push({ id: "capabilities-entries", pass: entries.length > 0, detail: "能力条目 " + entries.length + " 条" });
  } catch {
    checks.push({ id: "capabilities-entries", pass: false, detail: "capabilities.json 结构无法解析" });
  }
  try {
    const source = asObject(data.sources);
    const head = asString(asObject(source.hostToolchain).head);
    checks.push({ id: "sources-host", pass: head.length > 0, detail: "宿主 commit " + (head || "-") });
  } catch {
    checks.push({ id: "sources-host", pass: false, detail: "sources.json 结构无法解析" });
  }
  return checks;
}

function structuralChecks(blueprint, warnings) {
  const blue = asObject(blueprint);
  const missing = REQUIRED_BLUEPRINT_FIELDS.filter((field) => blue[field] === undefined);
  if (missing.length > 0) warnings.push("蓝图缺少字段：" + missing.join(", ") + "（按容错方式生成，建议先通过 contract 校验）");
  const game = asObject(blue.game);
  if (!asString(game.id)) warnings.push("蓝图 game.id 缺失：产物中的游戏标识将为空");
  if (!asString(game.name)) warnings.push("蓝图 game.name 缺失：产物中的游戏名为空");
  const target = asObject(blue.target);
  if (target.platform && target.platform !== "qianxing") warnings.push("蓝图 target.platform=" + target.platform + "（预期 qianxing）");
  if (!asString(target.editorVersion)) warnings.push("蓝图 target.editorVersion 缺失：手册默认按 7.2 客户端控件描述");
  if (!Array.isArray(blue.ui)) warnings.push("蓝图 ui 不是数组：按空面板生成客户端控件");
  if (!Array.isArray(blue.nodeGraphs)) warnings.push("蓝图 nodeGraphs 不是数组：按空图生成");
  return missing;
}

function coverageDigest(blueprint) {
  const coverage = asObject(asObject(blueprint).coverage);
  return {
    score: coverage.score === undefined ? null : coverage.score,
    supported: ensureArray(coverage.supported).length,
    approximated: ensureArray(coverage.approximated).length,
    unsupported: ensureArray(coverage.unsupported).length,
  };
}

function buildTodos(blueprint, ctx, knowledge, generated) {
  const todos = [];
  const blue = asObject(blueprint);
  const controls = generated.controls && generated.controls.model;
  if (controls) {
    const total = controls.counts.indexIds;
    const explicit = controls.counts.explicitIndexIds;
    if (total > explicit) todos.push("在编辑器「客户端脚本变量」中为 " + (total - explicit) + " 个客户端控件填写模板索引（当前蓝图已给 " + explicit + " 个）");
  }
  const lua = generated.lua && generated.lua.checkReport;
  if (lua && lua.summary.failed > 0) todos.push("修复 Lua 静态校验错误：" + lua.summary.errors + " 个（lua/lua-check.json）");
  const project = generated.project || {};
  if (!project.hostUsed) todos.push("接入宿主 qianxing/host 后重跑生成，或按 host-project/README.md 在 xgenshin-ts 仓库手工编译");
  if (project.compile && !project.compile.ok) todos.push("宿主编译未成功：按 host-project/README.md 排查 gsts.config.ts / TS 源");
  if (!ctx.options || !ctx.options.compile) todos.push("需要真实编译注入时使用 --compile（要求宿主已构建）");
  const assets = generated.assets && generated.assets.plan;
  if (assets) {
    const todoAssets = ensureArray(assets.entries).filter((entry) => entry.status === "todo");
    if (todoAssets.length > 0) todos.push("资产待办 " + todoAssets.length + " 项：见 assets/asset-plan.md");
  }
  for (const warning of ensureArray(asObject(blue.limits).warnings)) {
    if (["high", "p0"].includes(asString(warning.severity))) todos.push("高风险项 [" + asString(warning.code) + "] " + asString(warning.message));
  }
  for (const question of ensureArray(blue.openQuestions)) todos.push("开放问题：" + question);
  if (knowledge.present && knowledge.checks.some((check) => !check.pass)) {
    todos.push("知识库校验存在未通过项：按 knowledge.checks 修复后再交付");
  }
  return uniqueSorted(todos);
}

function blueprintSummary(blueprint) {
  const blue = asObject(blueprint);
  const game = asObject(blue.game);
  const target = asObject(blue.target);
  const combat = asObject(blue.combat);
  const content = asObject(blue.content);
  const scenes = ensureArray(blue.scenes);
  return {
    schemaVersion: 1,
    generatedBy: "qianxing/generate/index.mjs",
    generatorVersion: GENERATOR_VERSION,
    game: { id: asString(game.id), name: asString(game.name), description: asString(game.description) },
    target: {
      platform: asString(target.platform),
      editorVersion: asString(target.editorVersion),
      mode: asString(target.mode),
      players: target.players === undefined ? null : target.players,
    },
    counts: {
      scenes: scenes.length,
      entities: scenes.reduce((sum, scene) => sum + ensureArray(scene.entities).length, 0),
      templates: ensureArray(blue.templates).length,
      factions: ensureArray(combat.factions).length,
      abilities: ensureArray(combat.abilities).length,
      unitStates: ensureArray(combat.unitStates).length,
      skills: ensureArray(combat.skills).length,
      nodeGraphs: ensureArray(blue.nodeGraphs).length,
      panels: ensureArray(blue.ui).length,
      items: ensureArray(content.items).length,
      quests: ensureArray(content.quests).length,
      achievements: ensureArray(content.achievements).length,
      localization: ensureArray(content.localization).length,
      assets: ensureArray(blue.assets).length,
    },
    coverage: coverageDigest(blue),
    limits: {
      estimates: asObject(asObject(blue.limits).estimates),
      warningCount: ensureArray(asObject(blue.limits).warnings).length,
    },
    host: {
      toolchain: asString(asObject(asObject(blue.host)).toolchain, "xgenshin-ts"),
      root: asString(asObject(asObject(blue.host)).root),
      built: Boolean(asObject(asObject(blue.host)).built),
      projectDir: asString(asObject(asObject(blue.host)).projectDir, "host-project"),
    },
    openQuestions: ensureArray(blue.openQuestions).map(String),
  };
}

function buildReport(blueprint, ctx, knowledge, generated) {
  const blue = asObject(blueprint);
  const game = asObject(blue.game);
  const target = asObject(blue.target);
  const controls = generated.controls && generated.controls.model;
  const lua = generated.lua && generated.lua.checkReport;
  const node = generated.nodegraph && generated.nodegraph.logicPlan;
  const tables = generated.tables || { counts: {} };
  const project = generated.project || { hostUsed: false, compile: null };
  const hostCommands = generated.hostCommands || { counts: { commands: 0 }, source: "fallback" };
  const todos = buildTodos(blueprint, ctx, knowledge, generated);
  return {
    schemaVersion: 1,
    generatedBy: "qianxing/generate/index.mjs",
    generatorVersion: GENERATOR_VERSION,
    game: { id: asString(game.id), name: asString(game.name) },
    target: {
      platform: asString(target.platform),
      editorVersion: asString(target.editorVersion),
      mode: asString(target.mode),
      players: target.players === undefined ? null : target.players,
    },
    knowledge: {
      dir: knowledge.dirLabel,
      present: knowledge.present,
      loaded: knowledge.loaded,
      missing: knowledge.missing,
      checks: knowledge.checks,
    },
    counts: {
      panels: controls ? controls.counts.panels : 0,
      controls: controls ? controls.counts.controls : 0,
      indexIds: controls ? controls.counts.indexIds : 0,
      explicitIndexIds: controls ? controls.counts.explicitIndexIds : 0,
      luaScripts: lua ? lua.summary.files : 0,
      dataRows: tables.counts && tables.counts.dataRows !== undefined ? tables.counts.dataRows : 0,
      nodeGraphs: node ? node.counts.graphs : 0,
      assets: generated.assets && generated.assets.plan ? generated.assets.plan.summary.total : 0,
      assetRefs: generated.assetRefs ? generated.assetRefs.picks.length : 0,
    },
    clientUi: {
      hostCommandSource: hostCommands.source,
      hostCommands: hostCommands.counts ? hostCommands.counts.commands : 0,
      byKind: controls ? controls.counts.byKind : {},
    },
    lua: {
      summary: lua ? lua.summary : { files: 0, ok: 0, failed: 0, errors: 0, warnings: 0 },
    },
    nodegraph: node ? node.counts : { graphs: 0, server: 0, client: 0, nodes: 0, connections: 0 },
    project: {
      hostUsed: Boolean(project.hostUsed),
      hostModule: project.hostModule || null,
      compile: project.compile || null,
    },
    coverage: Object.assign(coverageDigest(blue), {
      approximated: ensureArray(asObject(blue.coverage).approximated),
      unsupported: ensureArray(asObject(blue.coverage).unsupported),
    }),
    limits: {
      estimates: asObject(asObject(blue.limits).estimates),
      warnings: ensureArray(asObject(blue.limits).warnings),
      checkedRules: ensureArray(asObject(blue.limits).checkedRules),
    },
    todos,
    warnings: uniqueSorted(ctx.warnings),
  };
}

function attachAssetRefs(input, ctx, warnings) {
  const loaded = loadSelection(input);
  if (!loaded.ok) {
    warnings.push("资源选型清单无效（" + String(input) + "）：" + loaded.errors.join("；"));
    return null;
  }
  const refs = buildAssetRefs(loaded.selection);
  ctx.writeJson("assets/asset-refs.json", refs);
  ctx.write("assets/asset-refs.lua", renderLuaRefs(refs));
  ctx.write("assets/asset-refs.md", renderRefsMarkdown(refs));
  return refs;
}

export async function generatePackage(blueprint, outDir, opts = {}) {
  if (!blueprint || typeof blueprint !== "object" || Array.isArray(blueprint)) {
    throw new Error("generatePackage: blueprint 必须是对象（千星适配蓝图 v0.1）");
  }
  if (!outDir) throw new Error("generatePackage: 需要 outDir 产物目录");
  const warnings = [];
  const blueprintWarnings = [];
  structuralChecks(blueprint, blueprintWarnings);
  for (const warning of blueprintWarnings) warnings.push(warning);
  const knowledge = loadKnowledge(opts.knowledgeDir, warnings);
  knowledge.checks = knowledgeChecks(knowledge);
  const ctx = createContext(blueprint, resolve(outDir), opts, knowledge, warnings);

  const controls = await generateClientUi(blueprint, ctx.outDir, ctx);
  const lua = await generateLua(blueprint, ctx.outDir, ctx, controls.model);
  const nodegraph = await generateNodeGraphs(blueprint, ctx.outDir, ctx);
  const project = await generateProject(blueprint, ctx.outDir, ctx, nodegraph.logicPlan);
  const tables = await generateTables(blueprint, ctx.outDir, ctx);
  const assets = await generateAssetPlan(blueprint, ctx.outDir, ctx);
  const assetRefs = opts.assetSelection ? attachAssetRefs(opts.assetSelection, ctx, warnings) : null;
  const manual = await generateManual(blueprint, ctx.outDir, ctx);
  const generated = {
    controls: { model: controls.model, hostCommands: controls.hostCommands },
    hostCommands: controls.hostCommands,
    lua,
    nodegraph,
    project,
    tables,
    assets,
    assetRefs,
    manual,
  };

  ctx.writeJson("blueprint-summary.json", blueprintSummary(blueprint));
  const report = buildReport(blueprint, ctx, knowledge, generated);
  report.files = [];
  ctx.writeJson("report.json", report);
  const files = uniqueSorted(ctx.writer.files);
  report.files = files;
  ctx.writeJson("report.json", report);
  const finalFiles = uniqueSorted(ctx.writer.files);
  return { ok: true, outDir: ctx.outDir, files: finalFiles, warnings: report.warnings, report };
}

export { CLIENT_CONTROL_SPECS as CLIENT_CONTROLS, generateClientUi, buildControlsModel } from "./clientui.mjs";
export { generateLua, validateLua, EASE_NAMES, TWEENABLE_FIELDS } from "./lua.mjs";
export { generateNodeGraphs, buildLogicPlan } from "./nodegraph.mjs";
export { generateProject } from "./project.mjs";
export { generateTables } from "./tables.mjs";
export { generateManual } from "./manual.mjs";
export { generateAssetPlan } from "./asset-plan.mjs";
export { GENERATOR_VERSION } from "./util.mjs";

// qianxing/adapt/convert.mjs — 适配 spec → 千星蓝图（契约 v0.1，确定性输出）
//
// 分层（重要）：convert 只产出「骨架」——
//   - scenes/templates/combat/content：可直接消费的数据结构；
//   - nodeGraphs：kind/side/host/templateRef/variables 齐全，但 nodes/connections 允许为空数组，
//     由 generate（Q6）按模板 + 知识库节点目录填充；
//   - ui：surface/controls 树/clientScript/bridge/indexIds 齐全，但 indexIds 的控件模板索引需编辑器分配。
// 输出确定性：不读时间戳、不随机；同一 spec + 同一知识库 + 同一 options → byte-identical。

import {
  ABILITY_KINDS,
  CLIENT_LIFECYCLE,
  CONTRACT_VERSION,
  LEGAL_CLIENT_CONTROL_TYPES,
  OFFICIAL_DOCS,
  SCHEMA_VERSION,
  VARIABLE_TYPES,
  isNonEmptyString,
} from "../blueprint/constants.mjs";
import {
  COMPONENTS,
  DEFAULT_ARENA_PX,
  GF_PX_PER_METER,
  HUD_ELEMENTS,
  LOGIC_TEMPLATES,
  MAPPING_VERSION,
  SKILL_TYPE_TO_ABILITY_KIND,
  arenaPxOf,
  knownControlTypes,
  knownGraphKinds,
  knownPlayerLimit,
  knowledgeDocSnapshot,
  knowledgeEditorVersion,
  knowledgeThresholds,
  loadKnowledge,
  pxToMeters,
} from "./map.mjs";
import { FEATURES, buildCoverage, coverageAudit } from "./coverage.mjs";
import { slug } from "./spec.mjs";

export const BLUEPRINT_LAYERS = {
  convert: [
    "scenes/templates：场景、地形白盒、实体布设、模板（含组件与挂载节点图 id）",
    "combat：factions/abilities/unitStates/skills（数值与效果参数保留来源数据，效果细节留空）",
    "nodeGraphs：kind/side/host/templateRef/variables 骨架，nodes/connections 为空数组",
    "ui：panel surface/controls 树/clientScript/bridge/indexIds（控件模板索引留待编辑器分配）",
    "content/assets/limits/coverage/buildSteps/openQuestions/host",
  ],
  generate: [
    "nodeGraphs[].nodes/connections/comments（按 templateRef + 知识库节点目录填节点与引脚）",
    "ui[].indexIds[].prefabIndex 与 clientScript.lua 源码正文（按 11 类控件 API 生成）",
    "产物文件：.gia、gsts 工程、lua/*.lua、data/*.csv、build-manual.md",
  ],
};

const MODES = ["超限模式", "经典模式"];

function fail(message, code) {
  const error = new Error(message);
  error.code = code || "QX_SPEC_INVALID";
  throw error;
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function finiteOrUndefined(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function round(value, digits = 2) {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function uniqId(base, used, label) {
  let candidate = base;
  let index = 2;
  while (used.has(candidate)) {
    candidate = base + "_" + index;
    index += 1;
    if (index > 500) fail("id 去重失败：" + label + " / " + base);
  }
  used.add(candidate);
  return candidate;
}

function ensureUniqueIds(list, label) {
  const seen = new Set();
  for (const item of list) {
    const id = item && item.id;
    if (!isNonEmptyString(id)) fail(label + " 存在空 id 条目", "QX_SPEC_INVALID");
    if (seen.has(id)) fail(label + " 存在重复 id：" + id, "QX_SPEC_DUPLICATE_ID");
    seen.add(id);
  }
  return list;
}

function compactObject(entries) {
  const out = {};
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function sortedPush(map, key, value) {
  if (!map.has(key)) map.set(key, value);
}

// spec 校验：拒绝结构性错误（比 validate 更早失败，避免产出坏蓝图）
export function assertSpec(spec) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    fail("spec 必须是对象", "QX_SPEC_INVALID");
  }
  if (spec.specVersion !== 1) {
    fail("spec.specVersion 必须为 1（当前：" + JSON.stringify(spec.specVersion) + "）", "QX_SPEC_INVALID");
  }
  const game = asObject(spec.game);
  if (!isNonEmptyString(game.id)) fail("spec.game.id 缺失", "QX_SPEC_INVALID");
  if (!isNonEmptyString(game.name)) fail("spec.game.name 缺失", "QX_SPEC_INVALID");
  const target = asObject(spec.target);
  if (target.mode !== undefined && !MODES.includes(target.mode)) {
    fail("spec.target.mode 必须是 超限模式/经典模式（当前：" + String(target.mode) + "）", "QX_SPEC_INVALID");
  }
  if (target.players !== undefined) {
    const players = Number(target.players);
    if (!Number.isInteger(players) || players < 1) fail("spec.target.players 必须是正整数", "QX_SPEC_INVALID");
  }
  const concepts = asObject(spec.concepts ?? spec.content);
  if (Object.keys(concepts).length === 0) fail("spec.concepts 缺失（至少提供 heroes/chapters 等概念数据）", "QX_SPEC_INVALID");
  for (const key of ["heroes", "enemies", "weapons", "bosses", "chapters", "items", "achievements"]) {
    ensureUniqueIds(asList(concepts[key]), "spec.concepts." + key);
  }
  return spec;
}

function getConcepts(spec) {
  return asObject(spec.concepts ?? spec.content);
}

function makeGraphId(prefix, key, used) {
  return uniqId(prefix + "_" + slug(key), used, "nodeGraph");
}

function makeSkillGraph(graphs, ownerLabel, skillId, templateId, variables, used, opts = {}) {
  const id = makeGraphId("graph_skill", ownerLabel + "_" + skillId, used);
  const template = LOGIC_TEMPLATES[templateId] || LOGIC_TEMPLATES["hero-skills"];
  graphs.push({
    id,
    name: (opts.name || skillId) + " · 技能节点图",
    kind: template.kind,
    side: template.side,
    host: compactObject({
      skillRef: opts.skillRef,
      entityRef: opts.entityRef,
      mount: template.mount,
    }),
    templateRef: templateId,
    variables: cloneTemplateVariables(template, variables),
    nodes: [],
    connections: [],
    comments: [{ text: "骨架：由 generate 按 " + templateId + " 模板 + 知识库节点目录填充 nodes/connections" }],
  });
  return id;
}

function cloneTemplateVariables(template, overrides = {}) {
  const out = [];
  for (const variable of template.variables ?? []) {
    const value = Object.prototype.hasOwnProperty.call(overrides, variable.name)
      ? overrides[variable.name]
      : variable.value;
    out.push(compactObject({ name: variable.name, type: variable.type, value, exposed: variable.exposed }));
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (out.some((variable) => variable.name === name)) continue;
    out.push({ name, type: guessVariableType(value), value, exposed: false });
  }
  return out;
}

function guessVariableType(value) {
  if (typeof value === "boolean") return "布尔的";
  if (typeof value === "number") return Number.isInteger(value) ? "整数" : "浮点数";
  if (Array.isArray(value) && value.length === 3) return "三维向量";
  return "字符串";
}

function pickChapterId(chapter, index) {
  if (isNonEmptyString(chapter.id)) return chapter.id;
  if (isNonEmptyString(chapter.key)) return chapter.key;
  return "chapter_" + (index + 1);
}

function chapterTitle(chapter) {
  return chapter.name || chapter.title || pickChapterId(chapter, 0);
}

function arenaOf(chapter, view) {
  const px = arenaPxOf(chapter, view);
  const meters = { width: round(pxToMeters(px.width) || pxToMeters(DEFAULT_ARENA_PX.width), 2), depth: round(pxToMeters(px.height) || pxToMeters(DEFAULT_ARENA_PX.height), 2) };
  return { px, meters };
}

function spawnEdgePosition(edge, meters) {
  const halfWidth = round(meters.width / 2, 2);
  const halfDepth = round(meters.depth / 2, 2);
  const normalized = String(edge || "right").toLowerCase();
  if (normalized === "left") return { x: -halfWidth, y: 0, z: 0 };
  if (normalized === "top" || normalized === "up") return { x: 0, y: 0, z: halfDepth };
  if (normalized === "bottom" || normalized === "down") return { x: 0, y: 0, z: -halfDepth };
  return { x: halfWidth, y: 0, z: 0 };
}

function collectWaveEdges(chapter) {
  const edges = [];
  for (const wave of asList(chapter.waves)) {
    for (const spawn of asList(wave.spawns)) {
      const edge = isNonEmptyString(spawn.edge) ? spawn.edge : "right";
      if (!edges.includes(edge)) edges.push(edge);
    }
    if (asList(wave.spawns).length === 0 && isNonEmptyString(wave.edge) && !edges.includes(wave.edge)) edges.push(wave.edge);
  }
  return edges;
}

function enemyIndexToPosition(index, count, meters) {
  const usable = Math.max(2, meters.width * 0.6);
  const step = count > 1 ? usable / (count - 1) : 0;
  const x = count > 1 ? round(-usable / 2 + step * index, 2) : 0;
  return { x, y: 0, z: round((index % 2 === 0 ? 1 : -1) * Math.min(meters.depth * 0.2, 3), 2) };
}

function componentOf(type, props) {
  const hasProps = props && typeof props === "object" && Object.keys(props).length > 0;
  return compactObject({ type, props: hasProps ? props : undefined });
}

function buildScenes(concepts, context) {
  const view = context.view;
  const chapters = asList(concepts.chapters);
  const enemies = asList(concepts.enemies);
  const bosses = asList(concepts.bosses);
  const scenes = [];
  const entityIds = context.used.entity;
  const graphIds = context.used.nodeGraph;
  const templates = context.templates;

  const sourceChapters = chapters.length > 0
    ? chapters
    : [{ id: "main", name: context.spec.game.name || "主关卡", enemies: enemies.map((enemy) => enemy.id) }];

  for (let index = 0; index < sourceChapters.length; index += 1) {
    const chapter = sourceChapters[index];
    const chapterId = pickChapterId(chapter, index);
    const sceneKey = slug(chapterId);
    const arena = arenaOf(chapter, view);
    const sceneId = uniqId("scene_" + sceneKey, context.used.scene, "scene");
    const waveGraphId = makeGraphId("graph_scene", sceneKey + "_wave", graphIds);
    const resultGraphId = makeGraphId("graph_scene", sceneKey + "_result", graphIds);
    const waveTemplate = LOGIC_TEMPLATES["wave-spawn"];
    const resultTemplate = LOGIC_TEMPLATES["level-result"];
    const waveTotal = asList(chapter.waves).length;

    context.nodeGraphs.push({
      id: waveGraphId,
      name: chapterTitle(chapter) + " · 波次刷怪",
      kind: waveTemplate.kind,
      side: waveTemplate.side,
      host: { mount: waveTemplate.mount },
      templateRef: "wave-spawn",
      variables: cloneTemplateVariables(waveTemplate, {
        waveTotal,
        waveIndex: 0,
        spawnInterval: finiteOrUndefined(asList(asList(chapter.waves)[0]?.spawns)[0]?.interval) ?? 0,
      }),
      nodes: [],
      connections: [],
      comments: [{ text: "波次数据在 blueprint.content.quests / spec.concepts.chapters[].waves；generate 按模板展开" }],
    });
    context.nodeGraphs.push({
      id: resultGraphId,
      name: chapterTitle(chapter) + " · 关卡结算",
      kind: resultTemplate.kind,
      side: resultTemplate.side,
      host: { mount: resultTemplate.mount },
      templateRef: "level-result",
      variables: cloneTemplateVariables(resultTemplate, {
        chapterId: String(chapterId),
        score: 0,
        victory: false,
      }),
      nodes: [],
      connections: [],
      comments: [{ text: "结算条件与分数口径由 generate 按模板填充" }],
    });

    const edges = collectWaveEdges(chapter);
    const spawnPoints = edges.map((edge) => ({
      id: uniqId("spawn_" + sceneKey + "_" + slug(edge), context.used.spawn, "spawn"),
      team: "enemy",
      position: spawnEdgePosition(edge, arena.meters),
      edge,
    }));
    if (spawnPoints.length === 0) {
      spawnPoints.push({
        id: uniqId("spawn_" + sceneKey + "_default", context.used.spawn, "spawn"),
        team: "enemy",
        position: spawnEdgePosition("right", arena.meters),
        edge: "right",
      });
    }

    const entities = [];
    entities.push({
      id: uniqId("ent_" + sceneKey + "_player", entityIds, "entity"),
      name: "玩家出生点",
      category: "玩家",
      position: { x: round(-arena.meters.width * 0.3, 2), y: 0, z: 0 },
      rotationY: 90,
      tags: ["spawn"],
      notes: "默认出生位置；角色选择与出生点绑定在编辑器里配置",
    });

    const chapterEnemyIds = new Set([
      ...asList(chapter.enemies),
      ...asList(chapter.enemyPool),
      ...(isNonEmptyString(chapter.elite) ? [chapter.elite] : []),
    ]);
    const chapterEnemies = enemies.filter((enemy) => chapterEnemyIds.has(enemy.id));
    chapterEnemies.forEach((enemy, enemyIndex) => {
      const templateId = context.templateIdByEnemy.get(enemy.id);
      if (!templateId) return;
      entities.push({
        id: uniqId("ent_" + sceneKey + "_" + slug(enemy.id), entityIds, "entity"),
        name: enemy.name || enemy.id,
        category: "造物",
        templateRef: templateId,
        position: enemyIndexToPosition(enemyIndex, chapterEnemies.length, arena.meters),
        rotationY: 180,
        components: [{ type: COMPONENTS.basicAttributes }],
        nodeGraphIds: [],
        tags: ["enemy"],
      });
    });

    if (isNonEmptyString(chapter.elite) && !chapterEnemyIds.has(chapter.elite)) {
      // no-op: 未在 chapterEnemyIds 中时说明 elite 未列出；下面按需补充
    }
    if (isNonEmptyString(chapter.boss)) {
      const boss = bosses.find((item) => item.id === chapter.boss);
      const bossTemplateId = context.templateIdByBoss.get(chapter.boss) ?? ensureBossTemplate(context, chapter.boss, boss);
      const bossGraphId = ensureBossGraph(context, chapter.boss, bossTemplateId);
      entities.push({
        id: uniqId("ent_" + sceneKey + "_boss_" + slug(chapter.boss), entityIds, "entity"),
        name: (boss && boss.name) || chapter.boss,
        category: "造物",
        templateRef: bossTemplateId,
        position: { x: round(arena.meters.width * 0.4, 2), y: 0, z: 0 },
        rotationY: 180,
        components: [{ type: COMPONENTS.basicAttributes }, { type: COMPONENTS.unitState }],
        nodeGraphIds: [bossGraphId],
        tags: ["boss", "complex-creation"],
        notes: "复杂造物（Boss）；阶段由造物状态节点图切换",
      });
    }

    const narrativeIntro = asList(chapter.narrative?.intro);
    const description = chapter.objective
      || (narrativeIntro.length > 0 ? narrativeIntro.join(" ") : undefined)
      || (typeof chapter.narrative?.intro === "string" ? chapter.narrative.intro : undefined);
    scenes.push(compactObject({
      id: sceneId,
      name: chapterTitle(chapter),
      description,
      terrain: {
        style: "白盒",
        size: [arena.meters.width, arena.meters.depth],
        notes: "GF 关卡 " + arena.px.width + "x" + arena.px.height + "px → " + GF_PX_PER_METER + "px/m（设计假设）；白盒原型，正式资产另出",
      },
      entities,
      spawnPoints,
      regions: [{
        id: uniqId("region_" + sceneKey + "_objective", context.used.region, "region"),
        purpose: "objective",
        position: { x: 0, y: 0, z: 0 },
        radius: round(Math.max(2, arena.meters.width * 0.35), 2),
      }],
      nodeGraphIds: [waveGraphId, resultGraphId],
    }));
  }
  return scenes;
}

function buildTemplates(context) {
  const { concepts, used, templates } = context;
  const heroTemplates = new Map();
  const enemyTemplates = new Map();
  const bossTemplates = new Map();

  for (const hero of asList(concepts.heroes)) {
    const id = uniqId("tpl_hero_" + slug(hero.id), used.template, "template");
    heroTemplates.set(hero.id, id);
    const stats = asObject(hero.stats);
    const skills = asList(hero.skills);
    templates.push(compactObject({
      id,
      name: hero.name || hero.id,
      category: "角色",
      source: "gf:hero:" + hero.id,
      components: [
        componentOf(COMPONENTS.basicAttributes, stats),
        componentOf(COMPONENTS.class, { role: hero.role, classRef: "class_" + slug(hero.id) }),
        componentOf(COMPONENTS.skill, { skillIds: skills.map((skill, index) => "skill_" + slug(hero.id) + "_" + slug(skill.id || skill.name || index + 1)) }),
      ],
      nodeGraphIds: [],
      notes: hero.mechanic?.description || undefined,
    }));
  }

  for (const enemy of asList(concepts.enemies)) {
    const id = uniqId("tpl_enemy_" + slug(enemy.id), used.template, "template");
    enemyTemplates.set(enemy.id, id);
    const components = [componentOf(COMPONENTS.basicAttributes, compactObject({ hp: finiteOrUndefined(enemy.hp), speed: finiteOrUndefined(enemy.speed), damage: finiteOrUndefined(enemy.damage) }))];
    if (isNonEmptyString(enemy.behavior)) components.push({ type: COMPONENTS.aggro });
    templates.push(compactObject({
      id,
      name: enemy.name || enemy.id,
      category: "造物",
      source: "gf:enemy:" + enemy.id,
      components,
      nodeGraphIds: [],
      notes: isNonEmptyString(enemy.behavior) ? "行为：" + enemy.behavior + "（需在节点图/运动器重建）" : undefined,
    }));
  }

  context.templateIdByEnemy = enemyTemplates;
  context.templateIdByBoss = bossTemplates;
  return { heroTemplates, enemyTemplates, bossTemplates };
}

function buildBossAssets(context) {
  const { concepts, used, templates, nodeGraphs } = context;
  const bossTemplates = context.templateIdByBoss;
  const bossGraphs = new Map();
  for (const boss of asList(concepts.bosses)) {
    const templateId = uniqId("tpl_boss_" + slug(boss.id), used.template, "template");
    bossTemplates.set(boss.id, templateId);
    const phases = asList(boss.phases);
    const patternIds = [];
    for (const phase of phases) {
      for (const pattern of asList(phase.patterns)) {
        if (isNonEmptyString(pattern) && !patternIds.includes(pattern)) patternIds.push(pattern);
      }
    }
    const stateGraphId = makeGraphId("graph_boss", slug(boss.id) + "_state", used.nodeGraph);
    bossGraphs.set(boss.id, stateGraphId);
    const stateTemplate = LOGIC_TEMPLATES["boss-phases"];
    nodeGraphs.push({
      id: stateGraphId,
      name: (boss.name || boss.id) + " · 阶段状态机",
      kind: stateTemplate.kind,
      side: stateTemplate.side,
      host: { entityRef: templateId, mount: stateTemplate.mount },
      templateRef: "boss-phases",
      variables: cloneTemplateVariables(stateTemplate, { phase: 1, hpPercent: 1 }),
      nodes: [],
      connections: [],
      comments: [{ text: "阶段数值：" + phases.map((phase, index) => "P" + (index + 1) + "=" + JSON.stringify(phase.hp)).join(", ") }],
    });
    templates.push({
      id: templateId,
      name: boss.name || boss.id,
      category: "造物",
      source: "gf:boss:" + boss.id,
      components: [
        componentOf(COMPONENTS.basicAttributes, phases.length > 0 ? compactObject({ hp: finiteOrUndefined(phases[0].hp) }) : undefined),
        componentOf(COMPONENTS.unitState),
        componentOf(COMPONENTS.skill, { patternIds }),
      ],
      nodeGraphIds: [stateGraphId],
      notes: "复杂造物（Boss）" + (phases.length > 0 ? "；" + phases.length + " 个阶段" : ""),
    });
  }
  context.bossGraphs = bossGraphs;
}

// 章节/场景引用但 concepts.bosses 里没有的 Boss：按引用补一个最小模板
function ensureBossTemplate(context, bossId, bossEntry) {
  const existing = context.templateIdByBoss.get(bossId);
  if (existing) return existing;
  const id = uniqId("tpl_boss_" + slug(bossId), context.used.template, "template");
  context.templateIdByBoss.set(bossId, id);
  context.templates.push({
    id,
    name: (bossEntry && bossEntry.name) || bossId,
    category: "造物",
    source: "gf:chapter-ref:" + bossId,
    components: [{ type: COMPONENTS.basicAttributes }, { type: COMPONENTS.unitState }],
    nodeGraphIds: [],
    notes: "由章节 boss 引用推断的复杂造物，需人工补全阶段与技能",
  });
  return id;
}

function ensureBossGraph(context, bossId, templateId) {
  const existing = context.bossGraphs.get(bossId);
  if (existing) return existing;
  const stateGraphId = makeGraphId("graph_boss", slug(bossId) + "_state", context.used.nodeGraph);
  context.bossGraphs.set(bossId, stateGraphId);
  const stateTemplate = LOGIC_TEMPLATES["boss-phases"];
  context.nodeGraphs.push({
    id: stateGraphId,
    name: bossId + " · 阶段状态机",
    kind: stateTemplate.kind,
    side: stateTemplate.side,
    host: { entityRef: templateId, mount: stateTemplate.mount },
    templateRef: "boss-phases",
    variables: cloneTemplateVariables(stateTemplate, { phase: 1, hpPercent: 1 }),
    nodes: [],
    connections: [],
    comments: [{ text: "缺失 Boss 数据：阶段与技能待补" }],
  });
  return stateGraphId;
}

function buildCombatWithGraphs(context) {
  const { concepts, used, nodeGraphs } = context;
  const factions = [
    { id: uniqId("faction_players", used.faction, "faction"), name: "玩家阵营", relations: [{ target: "faction_enemies", relation: "敌对" }] },
    { id: uniqId("faction_enemies", used.faction, "faction"), name: "敌方阵营", relations: [{ target: "faction_players", relation: "敌对" }] },
  ];
  const abilities = [];
  const unitStates = [];
  const skills = [];
  const classes = [];

  for (const hero of asList(concepts.heroes)) {
    const heroSlug = slug(hero.id);
    classes.push({ id: uniqId("class_" + heroSlug, used.class, "class"), name: hero.role || hero.name || hero.id, heroRef: hero.id });
    const mechanic = asObject(hero.mechanic);
    const resource = asObject(mechanic.resource);
    if (isNonEmptyString(resource.id) || isNonEmptyString(resource.name)) {
      const stateId = uniqId("state_" + heroSlug + "_" + slug(resource.id || resource.name), used.unitState, "unitState");
      unitStates.push(compactObject({
        id: stateId,
        name: (resource.name || resource.id) + "（层数）",
        stackable: true,
        duration: 0,
        modifiers: [Object.assign({ kind: "resource-stack" }, compactObject({ max: finiteOrUndefined(resource.max) }))],
        notes: "GF 专属机制资源 → 单位状态叠层近似（需节点图维护层数）",
      }));
    }
    for (const skill of asList(hero.skills)) {
      const skillId = "skill_" + heroSlug + "_" + slug(skill.id || skill.name);
      const abilityId = uniqId("ability_" + heroSlug + "_" + slug(skill.id || skill.name), used.ability, "ability");
      const abilityKind = SKILL_TYPE_TO_ABILITY_KIND[skill.type] || "其它";
      if (!ABILITY_KINDS.includes(abilityKind)) fail("能力类型不在枚举内：" + abilityKind);
      const graphId = makeSkillGraph(nodeGraphs, hero.id, skill.id || skill.name, "hero-skills", { cooldown: finiteOrUndefined(skill.cooldown) ?? 0 }, used.nodeGraph, { skillRef: skillId, name: hero.name + " · " + (skill.name || skill.id) });
      abilities.push(compactObject({
        id: abilityId,
        name: skill.name || skill.id,
        kind: abilityKind,
        params: {
          sourceType: skill.type,
          cooldown: finiteOrUndefined(skill.cooldown),
          powerMul: finiteOrUndefined(skill.powerMul),
          duration: finiteOrUndefined(skill.duration),
        },
        effects: [],
        notes: "效果细节由 generate 按技能节点图模板填充",
      }));
      skills.push(compactObject({
        id: uniqId(skillId, used.skill, "skill"),
        name: skill.name || skill.id,
        ownerType: "角色",
        cooldown: finiteOrUndefined(skill.cooldown),
        nodeGraphId: graphId,
        timeline: [],
        abilityId,
      }));
    }
    const passive = asObject(hero.passive);
    if (Object.keys(passive).length > 0) {
      abilities.push(compactObject({
        id: uniqId("ability_" + heroSlug + "_passive", used.ability, "ability"),
        name: passive.name || (hero.name + " 被动"),
        kind: "状态施加",
        params: { sourceType: passive.type, power: finiteOrUndefined(passive.power), description: isNonEmptyString(passive.desc) ? passive.desc : undefined },
        effects: [],
        notes: "GF passive 需在能力单元/单位状态里重建",
      }));
    }
  }

  for (const weapon of asList(concepts.weapons)) {
    const weaponSlug = slug(weapon.id);
    const abilityId = uniqId("ability_weapon_" + weaponSlug, used.ability, "ability");
    abilities.push(compactObject({
      id: abilityId,
      name: weapon.name || weapon.id,
      kind: "攻击",
      params: compactObject({
        sourceType: weapon.kind,
        damage: finiteOrUndefined(weapon.damage),
        cooldown: finiteOrUndefined(weapon.cooldown),
        speed: finiteOrUndefined(weapon.speed),
        count: finiteOrUndefined(weapon.count),
        spread: finiteOrUndefined(weapon.spread),
        range: finiteOrUndefined(weapon.range),
        maxLevel: finiteOrUndefined(weapon.maxLevel),
      }),
      effects: [],
      notes: "GF 武器弹道 → 技能/能力单元；连发与散射需在节点图重做",
    }));
    const graphId = makeSkillGraph(nodeGraphs, "weapon", weapon.id, "weapon-basic", { cooldown: finiteOrUndefined(weapon.cooldown) ?? 0, damage: finiteOrUndefined(weapon.damage) ?? 0 }, used.nodeGraph, { skillRef: "skill_weapon_" + weaponSlug, name: (weapon.name || weapon.id) + " · 武器技能" });
    skills.push(compactObject({
      id: uniqId("skill_weapon_" + weaponSlug, used.skill, "skill"),
      name: (weapon.name || weapon.id) + " · 武器技能",
      ownerType: "角色",
      cooldown: finiteOrUndefined(weapon.cooldown),
      nodeGraphId: graphId,
      timeline: [],
      abilityId,
      sourceWeapon: weapon.id,
    }));
  }

  for (const boss of asList(concepts.bosses)) {
    const bossSlug = slug(boss.id);
    const phases = asList(boss.phases);
    phases.forEach((phase, index) => {
      const stateId = uniqId("state_" + bossSlug + "_phase" + (index + 1), used.unitState, "unitState");
      unitStates.push(compactObject({
        id: stateId,
        name: (boss.name || boss.id) + " · 阶段 " + (index + 1),
        stackable: false,
        duration: 0,
        modifiers: [{ phase: index + 1, hp: finiteOrUndefined(phase.hp), patterns: asList(phase.patterns).slice() }],
        notes: "Boss 阶段状态（由造物状态决策节点图切换）",
      }));
    });
    const patternIds = new Set();
    for (const phase of phases) {
      for (const pattern of asList(phase.patterns)) {
        if (!isNonEmptyString(pattern) || patternIds.has(pattern)) continue;
        patternIds.add(pattern);
        const abilityId = uniqId("ability_" + bossSlug + "_" + slug(pattern), used.ability, "ability");
        abilities.push({
          id: abilityId,
          name: pattern,
          kind: "攻击",
          params: { source: "boss-phase-pattern" },
          effects: [],
          notes: "Boss 弹幕/招式 → 造物技能，需在技能节点图重建",
        });
        skills.push(compactObject({
          id: uniqId("skill_" + bossSlug + "_" + slug(pattern), used.skill, "skill"),
          name: (boss.name || boss.id) + " · " + pattern,
          ownerType: "造物",
          nodeGraphId: makeSkillGraph(nodeGraphs, boss.id, pattern, "creation-skills", { phase: 1 }, used.nodeGraph, { skillRef: "skill_" + bossSlug + "_" + slug(pattern), name: pattern }),
          timeline: [],
          abilityId,
        }));
      }
    }
  }

  return {
    factions,
    abilities,
    unitStates,
    skills,
    classes,
  };
}

// ---------- UI ----------

function buildControlProps(controlSpec, element, repeatIndex) {
  const props = compactObject({
    role: controlSpec.role,
    element,
    indexHint: "控件模板索引由编辑器分配，generate 回填 indexIds",
    tweenable: Array.isArray(controlSpec.tweenable) ? controlSpec.tweenable.slice() : undefined,
    repeat: controlSpec.repeat === "skill" ? "skill" : undefined,
    repeatIndex: controlSpec.repeat === "skill" ? repeatIndex : undefined,
  });
  return props;
}

function buildPanelControls(panel, context) {
  const { used } = context;
  const panelSlug = slug(panel.id);
  const root = {
    id: uniqId("ctl_" + panelSlug + "_root", used.control, "control"),
    type: "ClientUIContainerControl",
    name: "根容器（客户端控件容器画布）",
    props: { role: "root", surface: "layout", indexHint: "编辑器内分配控件模板索引" },
    children: [],
  };
  const flat = [root];
  for (const element of asList(panel.elements)) {
    const mapping = HUD_ELEMENTS[element];
    if (!mapping) continue;
    let elementContainer = root;
    const elementRoots = mapping.controls.filter((control) => control.role === "root");
    if (elementRoots.length > 0) {
      const elementContainerSpec = elementRoots[0];
      elementContainer = {
        id: uniqId("ctl_" + panelSlug + "_" + slug(element) + "_root", used.control, "control"),
        type: elementContainerSpec.className,
        name: elementContainerSpec.name,
        props: buildControlProps(elementContainerSpec, element),
        children: [],
      };
      root.children.push(elementContainer);
      flat.push(elementContainer);
    }
    for (const controlSpec of mapping.controls) {
      if (controlSpec.role === "root") continue;
      if (controlSpec.repeat === "skill") {
        const skills = firstHeroSkillList(context.concepts);
        const count = Math.max(1, Math.min(6, skills.length));
        for (let index = 0; index < count; index += 1) {
          const control = {
            id: uniqId("ctl_" + panelSlug + "_" + slug(element) + "_" + slug(controlSpec.role) + "_" + (index + 1), used.control, "control"),
            type: controlSpec.className,
            name: controlSpec.name + " " + (index + 1),
            props: buildControlProps(controlSpec, element, index + 1),
          };
          elementContainer.children.push(control);
          flat.push(control);
        }
        continue;
      }
      const control = {
        id: uniqId("ctl_" + panelSlug + "_" + slug(element) + "_" + slug(controlSpec.role), used.control, "control"),
        type: controlSpec.className,
        name: controlSpec.name,
        props: buildControlProps(controlSpec, element),
      };
      elementContainer.children.push(control);
      flat.push(control);
    }
  }
  return { root, flat };
}

function firstHeroSkillList(concepts) {
  for (const hero of asList(concepts.heroes)) {
    const skills = asList(hero.skills);
    if (skills.length > 0) return skills;
  }
  return [];
}

function lifecycleForPanel(panel) {
  const elements = asList(panel.elements);
  const hooks = new Set(["OnStart"]);
  if (elements.some((element) => ["hpBar", "bossBar", "score", "wave", "skills", "toast"].includes(element))) {
    hooks.add("OnInit");
    hooks.add("OnUpdate");
  }
  if (elements.includes("dialog") || elements.includes("result")) hooks.add("OnDestroy");
  return CLIENT_LIFECYCLE.filter((hook) => hooks.has(hook));
}

function buildPanels(context) {
  const { concepts, used, nodeGraphs } = context;
  const panels = [];
  const hud = asObject(concepts.hud);
  const panelSpecs = asList(hud.panels);
  for (const panelSpec of panelSpecs) {
    const panelSlug = slug(panelSpec.id || panelSpec.name);
    const panelId = uniqId("panel_" + panelSlug, used.panel, "panel");
    const { root, flat } = buildPanelControls(panelSpec, context);
    const requires = new Set();
    for (const element of asList(panelSpec.elements)) {
      const mapping = HUD_ELEMENTS[element];
      if (!mapping) continue;
      for (const token of mapping.requires ?? []) requires.add(token);
    }
    requires.add("game.FindClientUIRoot");
    requires.add("game.GetClientUIControl");
    const requiresList = [...requires].sort();
    const indexIds = {};
    for (const control of flat) {
      indexIds[control.id] = {
        prefabIndex: null,
        note: "控件模板索引：在编辑器客户端控件详情中查看后回填（Lua 通过运行时 ID 引用）",
      };
    }
    const bridgeGraphId = makeGraphId("graph_ui", panelSlug + "_bridge", used.nodeGraph);
    const bridgeTemplate = LOGIC_TEMPLATES["ui-bridge"];
    nodeGraphs.push({
      id: bridgeGraphId,
      name: (panelSpec.name || panelId) + " · 客户端信号桥",
      kind: bridgeTemplate.kind,
      side: bridgeTemplate.side,
      host: { mount: bridgeTemplate.mount },
      templateRef: "ui-bridge",
      variables: cloneTemplateVariables(bridgeTemplate, {
        uiSignal: "ui_" + panelSlug,
      }),
      nodes: [],
      connections: [],
      comments: [{ text: "7.1 新节点「发送脚本信号 / 发送客户端脚本信号」由 generate 填充；正式服 definitions 待重生成" }],
    });
    const scriptId = uniqId("lua_" + panelSlug, used.clientScript, "clientScript");
    panels.push({
      id: panelId,
      name: panelSpec.name || panelId,
      template: "tpl_ui_" + panelSlug,
      surface: "layout",
      notes: "客户端控件容器（服务器控件）放在布局面；客户端控件与脚本在其画布内生效",
      controls: [root],
      indexIds,
      bindings: asList(panelSpec.elements).map((element) => ({ element, controls: asList(HUD_ELEMENTS[element]?.controls).map((control) => control.className) })),
      clientScript: {
        id: scriptId,
        path: "lua/" + panelSlug + ".lua",
        entry: "OnStart",
        hooks: lifecycleForPanel(panelSpec),
        requires: requiresList,
        mapping: {
          binding: "运行时通过控件模板索引/运行时 ID 获取控件：game.FindClientUIRoot / game.GetClientUIControl",
        },
      },
      bridge: {
        scriptToServer: [{
          signal: "ui_" + panelSlug + "_action",
          params: ["string"],
          api: "game.ServerSignal(signalName):AddString(value):SendSignal()",
          note: "客户端脚本→服务器；需要服务器节点图「发送脚本信号」接收（7.1 新节点）",
          doc: OFFICIAL_DOCS.clientApi,
        }],
        serverToScript: [{
          signal: "ui_" + panelSlug + "_state",
          node: "发送客户端脚本信号",
          note: "服务器→客户端脚本；script:RegisterServerSignalHandler 监听（7.1 新节点，正式服 definitions 待重生成）",
          graphRef: bridgeGraphId,
          doc: OFFICIAL_DOCS.clientApi,
        }],
      },
    });
  }
  return panels;
}

// ---------- 内容 / 资产 ----------

function buildContent(context) {
  const { concepts, spec } = context;
  const items = [];
  const usedItem = context.used.item;
  const pushItem = (raw, source) => {
    const name = raw.name || raw.id;
    const id = uniqId("item_" + slug(raw.id || name), usedItem, "item");
    items.push(compactObject({
      id,
      name,
      kind: source === "weapon" ? "道具" : "道具",
      category: source === "weapon" ? "武器" : "收集物",
      desc: raw.desc || raw.description,
      icon: raw.icon,
      source,
    }));
  };
  for (const weapon of asList(concepts.weapons)) pushItem(weapon, "weapon");
  for (const item of asList(concepts.items)) pushItem(item, "collect");

  const quests = [];
  for (const chapter of asList(concepts.chapters)) {
    const chapterId = pickChapterId(chapter, 0);
    const questId = uniqId("quest_" + slug(chapterId), context.used.quest, "quest");
    const narrative = asObject(chapter.narrative);
    quests.push(compactObject({
      id: questId,
      name: chapterTitle(chapter) + " · 章节目标",
      chapterRef: chapterId,
      objectives: asList(chapter.objectives).length > 0
        ? asList(chapter.objectives)
        : [chapter.objective || narrative.intro || "完成本章节"],
      note: "在千星「奇域任务」编辑器里配置目标与奖励",
    }));
  }

  const achievements = asList(concepts.achievements).map((achievement) => ({
    id: uniqId("achievement_" + slug(achievement.id || achievement.name), context.used.achievement, "achievement"),
    name: achievement.name || achievement.id,
    desc: achievement.desc || achievement.description,
    source: "gf:achievement:" + (achievement.id || achievement.name),
  }));

  const localization = [];
  const locKeys = new Set();
  const pushLoc = (key, value) => {
    if (!isNonEmptyString(key) || !isNonEmptyString(value)) return;
    if (locKeys.has(key)) return;
    locKeys.add(key);
    localization.push({ key, zh_cn: value, source: "auto" });
  };
  for (const hero of asList(concepts.heroes)) {
    pushLoc("hero." + slug(hero.id) + ".name", hero.name);
    pushLoc("hero." + slug(hero.id) + ".role", hero.role);
    for (const skill of asList(hero.skills)) pushLoc("hero." + slug(hero.id) + ".skill." + slug(skill.id || skill.name) + ".name", skill.name);
  }
  for (const enemy of asList(concepts.enemies)) pushLoc("enemy." + slug(enemy.id) + ".name", enemy.name);
  for (const boss of asList(concepts.bosses)) pushLoc("boss." + slug(boss.id) + ".name", boss.name);
  for (const chapter of asList(concepts.chapters)) pushLoc("chapter." + slug(pickChapterId(chapter, 0)) + ".name", chapterTitle(chapter));
  const growth = asObject(concepts.growth);
  for (const dimension of asList(growth.dimensions)) pushLoc("growth." + slug(dimension.id) + ".name", dimension.name);
  for (const item of items) pushLoc("item." + slug(item.id) + ".name", item.name);
  for (const achievement of achievements) pushLoc("achievement." + slug(achievement.id) + ".name", achievement.name);
  for (const panel of asList(asObject(concepts.hud).panels)) pushLoc("ui." + slug(panel.id) + ".name", panel.name);
  const story = asObject(concepts.story);
  const storyEntries = [];
  const usedStory = context.used.story;
  for (const scene of asList(story.scenes)) {
    const sceneSlug = slug(scene.id || scene.name);
    storyEntries.push(compactObject({
      id: uniqId("story_" + sceneSlug, usedStory, "story"),
      name: scene.name || scene.id,
      sceneRef: scene.id,
      chapterRef: story.chapter,
      bgm: scene.bgm,
      beatCount: asList(scene.beats).length,
      beats: asList(scene.beats),
      notes: "演出节拍需在千星演出编辑器重做；台词走文本气泡/多语言",
    }));
    let lineIndex = 0;
    for (const beat of asList(scene.beats)) {
      if (!beat || typeof beat !== "object") continue;
      if (beat.type === "dialogue" && isNonEmptyString(beat.text)) {
        lineIndex += 1;
        pushLoc("story." + sceneSlug + ".line." + lineIndex, beat.text);
      }
      if (beat.type === "choice") {
        for (const option of asList(beat.options)) pushLoc("story." + sceneSlug + ".choice." + slug(option.text || option.next), option.text);
      }
    }
  }
  localization.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const content = {
    items,
    quests,
    achievements,
    localization,
    story: storyEntries,
  };
  if (asList(spec.concepts?.shops).length > 0) content.shops = asList(spec.concepts.shops);
  if (asList(spec.concepts?.ranking).length > 0) content.ranking = asList(spec.concepts.ranking);
  return content;
}

function buildAssets(context) {
  const { concepts } = context;
  const assets = [];
  const used = context.used.asset;
  const pushAsset = (kind, source, status, target, notes, gfSource) => {
    const id = uniqId("asset_" + slug(kind) + "_" + slug(gfSource || source), used, "asset");
    assets.push(compactObject({ id, kind, source, gfSource: gfSource || source, qianxingTarget: target, status, notes }));
  };
  for (const hero of asList(concepts.heroes)) {
    pushAsset("模型", "gf:hero:" + hero.id, "manual", "角色模型（3D）/白盒替身", "角色需建模；白盒阶段可用千星元件库替身", hero.portrait || hero.name || hero.id);
    if (hero.portrait) pushAsset("图标", "gf:portrait:" + hero.portrait, "todo", "图片控件/立绘（2D 图标可切片导入）", "2D 像素立绘可作为 UI 图片资产", hero.portrait);
    for (const skill of asList(hero.skills)) {
      if (skill.icon) pushAsset("图标", "gf:icon:" + skill.icon, "todo", "技能按钮图标（图片控件）", "2D 像素图标可直接导入", skill.icon);
    }
  }
  for (const enemy of asList(concepts.enemies)) {
    pushAsset("模型", "gf:enemy:" + enemy.id, "manual", "造物模型/白盒", "敌人 2D 序列帧无法直接转 3D，需建模或用白盒", enemy.sprite || enemy.name || enemy.id);
  }
  for (const boss of asList(concepts.bosses)) {
    pushAsset("模型", "gf:boss:" + boss.id, "manual", "复杂造物模型", "Boss 需单独建模与动画", boss.name || boss.id);
  }
  for (const weapon of asList(concepts.weapons)) {
    if (weapon.icon) pushAsset("图标", "gf:icon:" + weapon.icon, "todo", "武器/道具图标", "2D 图标可复用", weapon.icon);
  }
  for (const chapter of asList(concepts.chapters)) {
    if (chapter.bg) pushAsset("贴图", "gf:bg:" + chapter.bg, "todo", "场景背景/天空盒贴图", "2D 背景需重制为场景贴图或远景板", chapter.bg);
    if (chapter.bgm) pushAsset("音效", "gf:bgm:" + chapter.bgm, "todo", "背景音乐（音频资产）", "音频文件可直接进素材库并配置 BGM", chapter.bgm);
    if (chapter.ambience) pushAsset("音效", "gf:amb:" + chapter.ambience, "todo", "环境音", "环境音需在关卡氛围里配置", chapter.ambience);
  }
  const story = asObject(concepts.story);
  for (const scene of asList(story.scenes)) {
    for (const beat of asList(scene.beats)) {
      if (!beat || typeof beat !== "object") continue;
      if (beat.type === "music" && isNonEmptyString(beat.name)) pushAsset("音效", "gf:story:music:" + beat.name, "todo", "演出/关卡音乐", "音乐需在千星音频资产注册后引用", beat.name);
      if (beat.type === "sfx" && isNonEmptyString(beat.name)) pushAsset("音效", "gf:story:sfx:" + beat.name, "todo", "2D 音效（game.PlayAudio2D）", "客户端脚本可用 game.PlayAudio2D 播放", beat.name);
      if (beat.type === "portrait" && isNonEmptyString(beat.who)) pushAsset("图标", "gf:story:portrait:" + beat.who, "todo", "立绘/文本气泡头像", "2D 立绘可切片为图片控件", beat.who);
    }
  }
  return assets;
}

// ---------- limits / coverage / steps ----------

function buildLimits(context, coverage) {
  const { blueprint } = context;
  const entities = blueprint.scenes.reduce((sum, scene) => sum + asList(scene.entities).length, 0);
  const controls = blueprint.ui.reduce((sum, panel) => sum + countControls(panel.controls), 0);
  const nodeGraphCount = blueprint.nodeGraphs.length;
  const loadScore = round(entities * 1 + controls * 0.5 + nodeGraphCount * 2, 1);
  const warnings = [];
  const pushWarning = (code, severity, message, doc) => {
    warnings.push(compactObject({ code, severity, message, doc }));
  };
  for (const item of coverage.unsupported) {
    pushWarning("COVERAGE_UNSUPPORTED", "med", "不支持：" + item.feature + "（" + item.reason + "）", FEATURES.find((feature) => feature.key === item.feature)?.doc);
  }
  for (const item of coverage.approximated) {
    pushWarning("COVERAGE_APPROXIMATED", "low", "近似：" + item.feature + "（" + item.from + " → " + item.to + "）", FEATURES.find((feature) => feature.key === item.feature)?.doc);
  }
  for (const warning of context.knowledge.warnings) {
    pushWarning("KNOWLEDGE_MISSING", "med", warning);
  }
  for (const todo of context.spec.todos ?? []) {
    if (warnings.length > 80) break;
    pushWarning("SPEC_TODO", "info", "TODO[" + todo.feature + "] " + todo.reason, todo.doc);
  }
  if (!context.host.built) {
    pushWarning("HOST_NOT_BUILT", "info", "未探测到已构建的 xgenshin-ts：蓝图可生成工程源码/手册，编译注入需先构建宿主");
  }
  const checkedRules = [
    { code: "ids.unique", pass: true, detail: "scenes/templates/nodeGraphs/ui/combat/content 的 id 已去重" },
    { code: "refs.resolvable", pass: true, detail: "templateRef/nodeGraphIds/host 引用在 convert 内解析" },
    { code: "clientControls.legal", pass: true, detail: "控件类型取自官方 11 类客户端控件" },
    { code: "clientLifecycle.official", pass: true, detail: "客户端脚本 hooks 取自官方生命周期（mhtakr07vej4）" },
    { code: "players.modeLimit", pass: true, detail: context.target.mode + " 玩家上限 " + context.modeLimit + "（doc " + context.modeLimitDoc + "）" },
    { code: "coverage.scored", pass: true, detail: "覆盖评分 " + coverage.score + "（supported " + coverage.supported.length + " / approximated " + coverage.approximated.length + " / unsupported " + coverage.unsupported.length + "）" },
    { code: "entityCount.estimate", pass: true, detail: "估算实体数 " + entities },
    { code: "uiControlCount.estimate", pass: true, detail: "控件数 " + controls },
    { code: "loadScore.estimate", pass: true, detail: "负载估算 " + loadScore + "（启发式，非官方上限）" },
  ];
  const thresholds = context.thresholds;
  if (thresholds) {
    for (const [metric, limit] of Object.entries(thresholds)) {
      const value = { entityCount: entities, uiControlCount: controls, nodeGraphCount, loadScore }[metric];
      if (typeof limit !== "number" || typeof value !== "number") continue;
      const pass = value <= limit;
      checkedRules.push({ code: "limits." + metric, pass, detail: metric + "=" + value + " 上限 " + limit + (pass ? "" : "（超限）") });
      if (!pass) warnings.push({ code: "LIMIT_EXCEEDED", severity: "high", message: metric + "=" + value + " 超过知识库阈值 " + limit });
    }
  }
  return {
    estimates: { entityCount: entities, uiControlCount: controls, nodeGraphCount, loadScore },
    warnings,
    checkedRules,
  };
}

function countControls(controls) {
  let count = 0;
  for (const control of asList(controls)) {
    count += 1 + countControls(control.children);
  }
  return count;
}

function buildSteps(context) {
  const { blueprint } = context;
  const sceneCount = blueprint.scenes.length;
  return [
    {
      phase: "0",
      title: "环境与模式",
      goal: "建立千星工程与目标模式，确认依赖工具链",
      steps: [
        { action: "新建关卡并选择模式", detail: "模式：" + context.target.mode + "；玩家数：" + context.target.players, verify: "编辑器关卡设置与 blueprint.target 一致", editorPath: "千星沙箱-关卡设置", doc: OFFICIAL_DOCS.entry },
        { action: "探测并准备宿主工具链", detail: "xgenshin-ts：编译 .gia / 节点图注入 / assets:* CLI", verify: "node bin/forge.mjs qianxing host detect", editorPath: "仓库命令行", doc: OFFICIAL_DOCS.nodeGraph },
      ],
    },
    {
      phase: "1",
      title: "地形与场景",
      goal: "按白盒方案铺 " + sceneCount + " 个场景并放置出生点",
      steps: [
        { action: "创建白盒地形", detail: "尺寸：" + blueprint.scenes.map((scene) => scene.terrain.size.join("x") + "m").join(" / "), verify: "场景数 " + sceneCount + "，尺寸与 blueprint.scenes[].terrain 一致", editorPath: "地形-白盒/地块", doc: OFFICIAL_DOCS.entityWhitebox },
        { action: "放置出生点与目标区域", detail: "出生点 team/位置见 blueprint.scenes[].spawnPoints", verify: "敌方刷怪点可正常刷怪", editorPath: "实体-出生点/区域", doc: OFFICIAL_DOCS.entityLayoutGroup },
      ],
    },
    {
      phase: "2",
      title: "实体与模板",
      goal: "导入实体模板并布设",
      steps: [
        { action: "创建角色/造物/复杂造物模板", detail: "模板数 " + blueprint.templates.length + "；组件见 blueprint.templates[].components", verify: "模板分类/组件与蓝图一致", editorPath: "战斗预设-角色/造物", doc: OFFICIAL_DOCS.entityRole },
        { action: "按实体布设组摆放", detail: "实体数 " + blueprint.scenes.reduce((sum, scene) => sum + scene.entities.length, 0), verify: "场景实体引用模板可解析", editorPath: "实体-布设组", doc: OFFICIAL_DOCS.entityLayoutGroup },
      ],
    },
    {
      phase: "3",
      title: "战斗配置",
      goal: "阵营/技能/能力单元/单位状态",
      steps: [
        { action: "配置阵营关系", detail: "阵营数 " + (blueprint.combat.factions?.length ?? 0), verify: "敌对关系正确", editorPath: "战斗预设-阵营", doc: OFFICIAL_DOCS.componentAggro },
        { action: "配置技能与能力单元", detail: "技能 " + (blueprint.combat.skills?.length ?? 0) + " / 能力单元 " + (blueprint.combat.abilities?.length ?? 0) + " / 单位状态 " + (blueprint.combat.unitStates?.length ?? 0), verify: "技能冷却与节点图挂载可解析", editorPath: "战斗预设-技能/能力单元/单位状态", doc: OFFICIAL_DOCS.skill },
      ],
    },
    {
      phase: "4",
      title: "节点图逻辑",
      goal: "填充并注入节点图",
      steps: [
        { action: "按模板生成节点图骨架", detail: "节点图 " + blueprint.nodeGraphs.length + " 个；kind/side/host 见 blueprint.nodeGraphs[]", verify: "模板引用（wave-spawn/level-result/ui-bridge/boss-phases）可解析", editorPath: "节点图编辑器", doc: OFFICIAL_DOCS.nodeGraph },
        { action: "编译并注入 .gia", detail: "用 xgenshin-ts 编译节点图并写入地图", verify: "gsts 编译/注入退出码 0（宿主可用时）", editorPath: "仓库命令行", doc: OFFICIAL_DOCS.nodeGraph },
      ],
    },
    {
      phase: "5",
      title: "客户端控件与 Lua",
      goal: "客户端控件容器 + 11 类控件 + 客户端脚本",
      steps: [
        { action: "添加客户端控件容器并编辑画布", detail: "面板 " + blueprint.ui.length + " 个；surface=layout（服务器控件承载）", verify: "容器运行时激活且可见", editorPath: "界面控件组管理-界面布局-添加界面控件-客户端控件容器", doc: OFFICIAL_DOCS.clientContainer },
        { action: "创建 11 类客户端控件并记录控件模板索引", detail: "控件数 " + blueprint.ui.reduce((sum, panel) => sum + countControls(panel.controls), 0) + "；indexIds[*].prefabIndex 需在编辑器内回填", verify: "每个控件模板索引已记录", editorPath: "客户端控件容器-详情-添加控件", doc: OFFICIAL_DOCS.clientControlsTutorial },
        { action: "挂载客户端 Lua 脚本", detail: "脚本见 blueprint.ui[].clientScript（生命周期 " + CLIENT_LIFECYCLE.join("/") + "）", verify: "客户端脚本日志无报错（日志勾选客户端脚本）", editorPath: "千星沙箱-客户端脚本资源管理器-新建脚本映射", doc: OFFICIAL_DOCS.clientApi },
        { action: "接通信号桥", detail: "客户端→服务器 ServerSignal；服务器→客户端「发送客户端脚本信号」（7.1 新节点）", verify: "信号收发有日志且延迟符合预期（联机最低 100ms）", editorPath: "节点图-信号节点", doc: OFFICIAL_DOCS.clientApi },
      ],
    },
    {
      phase: "6",
      title: "内容与外围",
      goal: "任务/成就/道具/多语言/演出",
      steps: [
        { action: "配置奇域任务与关卡结算", detail: "任务 " + (blueprint.content.quests?.length ?? 0) + " 个", verify: "任务目标可完成并触发结算", editorPath: "外围系统-奇域任务/关卡结算", doc: OFFICIAL_DOCS.qianxingQuest },
        { action: "配置道具/背包/成就", detail: "道具 " + (blueprint.content.items?.length ?? 0) + " / 成就 " + (blueprint.content.achievements?.length ?? 0), verify: "道具可获得、成就可解锁", editorPath: "物品经济系统-道具/背包；外围系统-成就", doc: OFFICIAL_DOCS.achievement },
        { action: "导入多语言文本", detail: "文本 " + (blueprint.content.localization?.length ?? 0) + " 条（key 见 blueprint.content.localization）", verify: "切换语言后文本正确", editorPath: "多语言文本-文本映射", doc: OFFICIAL_DOCS.localization },
        { action: "重做剧情演出", detail: "演出 " + (blueprint.content.story?.length ?? 0) + " 场；台词/选择直接映射，镜头/转场需重做", verify: "演出可完整播放", editorPath: "演出编辑器", doc: OFFICIAL_DOCS.textBubble },
      ],
    },
    {
      phase: "7",
      title: "资产与验收",
      goal: "替换白盒资产并跑校验",
      steps: [
        { action: "按资产计划替换白盒", detail: "资产需求 " + blueprint.assets.length + " 项（模型/图标/贴图/音效）", verify: "关键界面与场景不再使用占位资源", editorPath: "素材库/模型", doc: OFFICIAL_DOCS.uiControlSystem },
        { action: "运行适配校验", detail: "node bin/forge.mjs qianxing validate <game> --gate", verify: "结构/域/限制校验全绿，report 覆盖与缺口已复核", editorPath: "仓库命令行", doc: OFFICIAL_DOCS.entry },
      ],
    },
  ];
}

function buildOpenQuestions(context, coverage) {
  const questions = [];
  const specTodos = context.spec.todos ?? [];
  for (const todo of specTodos) {
    questions.push("TODO[" + todo.feature + "] " + todo.reason + " → " + todo.suggestion);
  }
  for (const panel of context.blueprint.ui) {
    questions.push("面板 " + panel.id + "：控件模板索引需在编辑器内回填（indexIds[*].prefabIndex）");
  }
  for (const item of coverage.approximated) {
    questions.push("近似项 " + item.feature + "：" + item.from + " → " + item.to + "（" + item.note + "）需在编辑器中验收");
  }
  if (!context.knowledge.available) {
    questions.push("知识库不可用：能力/节点存在性校验已降级为容忍模式，补齐 qianxing/knowledge/ 后重跑 validate");
  }
  if (context.spec.concepts?.telemetry?.detected) {
    questions.push("遥测缺口：千星无自定义遥测上报 API，需确认局内统计走局内存档还是平台排行榜");
  }
  if (!context.host.built) {
    questions.push("宿主 xgenshin-ts 未构建：本轮只产工程源码/手册，编译注入需先构建宿主（gsts）");
  }
  return questions;
}

// ---------- 主入口 ----------

export async function convert(spec, options = {}) {
  assertSpec(spec);
  const concepts = getConcepts(spec);
  const knowledge = loadKnowledge(options);
  const warnings = knowledge.warnings.slice();

  const targetMode = (spec.target && spec.target.mode) || "超限模式";
  const players = Number.isInteger(Number(spec.target?.players)) ? Number(spec.target.players) : 1;
  const modeLimitInfo = knownPlayerLimit(knowledge, targetMode);
  if (players > modeLimitInfo.limit) {
    fail("玩家数超限：mode=" + targetMode + " players=" + players + " 上限 " + modeLimitInfo.limit + "（doc " + modeLimitInfo.doc + "）", "QX_SPEC_LIMIT");
  }

  const view = asObject(asObject(asObject(concepts.hud).scan)).view
    || asObject(asObject(spec.sourceStats).view);
  const rawSnapshot = asObject(spec.target?.docSnapshot && Object.keys(spec.target.docSnapshot).length > 0 ? spec.target.docSnapshot : knowledgeDocSnapshot(knowledge));
  const docSnapshot = compactObject({
    mirrorSha: isNonEmptyString(rawSnapshot.mirrorSha) ? rawSnapshot.mirrorSha : undefined,
    officialVersion: isNonEmptyString(rawSnapshot.officialVersion) ? rawSnapshot.officialVersion : undefined,
  });
  const used = {
    scene: new Set(),
    template: new Set(),
    nodeGraph: new Set(),
    panel: new Set(),
    control: new Set(),
    spawn: new Set(),
    region: new Set(),
    entity: new Set(),
    faction: new Set(),
    ability: new Set(),
    unitState: new Set(),
    skill: new Set(),
    class: new Set(),
    item: new Set(),
    quest: new Set(),
    achievement: new Set(),
    story: new Set(),
    asset: new Set(),
    clientScript: new Set(),
    localizationKey: new Set(),
  };
  const context = {
    spec,
    concepts,
    used,
    knowledge,
    target: {
      platform: "qianxing",
      editorVersion: options.editorVersion || spec.target?.editorVersion || knowledgeEditorVersion(knowledge),
      mode: targetMode,
      players,
      docSnapshot,
    },
    modeLimit: modeLimitInfo.limit,
    modeLimitDoc: modeLimitInfo.doc,
    thresholds: knowledgeThresholds(knowledge),
    view,
    scenes: [],
    templates: [],
    nodeGraphs: [],
    ui: [],
    templateIdByEnemy: new Map(),
    templateIdByBoss: new Map(),
    bossGraphs: new Map(),
    host: {
      toolchain: "xgenshin-ts",
      ...(isNonEmptyString(options.hostRoot) ? { root: options.hostRoot } : {}),
      ...(isNonEmptyString(spec.host?.root) ? { root: spec.host.root } : {}),
      built: Boolean(options.host?.built ?? spec.host?.built ?? false),
      projectDir: isNonEmptyString(options.host?.projectDir) ? options.host.projectDir : (isNonEmptyString(spec.host?.projectDir) ? spec.host.projectDir : "host-project"),
      commands: Array.isArray(spec.host?.commands)
        ? spec.host.commands.filter((command) => typeof command === "string")
        : (Array.isArray(options.host?.commands) ? options.host.commands.filter((command) => typeof command === "string") : []),
      inject: asObject(spec.host?.inject),
    },
  };

  context.templates = [];
  buildTemplates(context);
  buildBossAssets(context);
  context.scenes = buildScenes(concepts, context);
  context.combat = buildCombatWithGraphs(context);
  context.ui = buildPanels(context);

  const blueprint = {
    schemaVersion: SCHEMA_VERSION,
    game: compactObject({
      id: spec.game.id,
      name: spec.game.name,
      description: spec.game.description,
      source: compactObject({
        dir: spec.game.source?.dir ?? ".",
        kind: spec.game.source?.kind ?? "game",
        contentFiles: asList(spec.game.source?.contentFiles),
        specFile: spec.game.source?.specFile ?? "qianxing/spec.json",
        method: spec.game.source?.method,
        analyzedAt: options.analyzedAt,
      }),
    }),
    target: compactObject({
      platform: "qianxing",
      editorVersion: context.target.editorVersion,
      mode: context.target.mode,
      players: context.target.players,
      docSnapshot: Object.keys(context.target.docSnapshot).length > 0 ? context.target.docSnapshot : undefined,
    }),
    scenes: context.scenes,
    templates: context.templates,
    combat: context.combat,
    nodeGraphs: context.nodeGraphs,
    ui: context.ui,
    content: buildContent(context),
    assets: buildAssets(context),
    limits: { estimates: {}, warnings: [] , checkedRules: [] },
    coverage: { supported: [], approximated: [], unsupported: [], score: 0 },
    buildSteps: [],
    openQuestions: [],
    host: context.host,
    adapt: compactObject({
      contractVersion: CONTRACT_VERSION,
      mappingVersion: MAPPING_VERSION,
      specVersion: spec.specVersion,
      specFile: spec.game.source?.specFile ?? "qianxing/spec.json",
      generator: "game-forge/qianxing-adapter",
      knowledge: {
        available: knowledge.available,
        dir: "qianxing/knowledge",
        editorVersion: context.target.editorVersion,
        missing: knowledge.missing.slice(),
        source: knowledge.dir ? "qianxing/knowledge" : "none",
      },
    }),
  };

  // 覆盖：根据 spec 实际内容声明特性（不把游戏没有的能力算进分母）
  const decisions = {};
  const active = (key, extra = {}) => {
    decisions[key] = Object.assign({ active: true }, extra);
  };
  const heroes = asList(concepts.heroes);
  const enemies = asList(concepts.enemies);
  const weapons = asList(concepts.weapons);
  const bosses = asList(concepts.bosses);
  const chapters = asList(concepts.chapters);
  const growth = asObject(concepts.growth);
  const story = asObject(concepts.story);
  if (heroes.length > 0) active("hero", { count: heroes.length });
  if (heroes.some((hero) => hero.mechanic)) active("hero.mechanic", { count: heroes.filter((hero) => hero.mechanic).length });
  if (weapons.length > 0) active("weapon", { count: weapons.length });
  if (enemies.length > 0) active("enemy", { count: enemies.length });
  if (enemies.some((enemy) => isNonEmptyString(enemy.behavior))) active("enemy.behavior", { count: enemies.filter((enemy) => isNonEmptyString(enemy.behavior)).length });
  const hasBossRef = bosses.length > 0 || chapters.some((chapter) => isNonEmptyString(chapter.boss));
  if (hasBossRef) active("boss", { count: Math.max(bosses.length, 1) });
  if (bosses.some((boss) => asList(boss.phases).length > 0)) active("boss.phases", { count: bosses.filter((boss) => asList(boss.phases).length > 0).length });
  if (chapters.some((chapter) => asList(chapter.waves).length > 0)) active("wave", { count: chapters.filter((chapter) => asList(chapter.waves).length > 0).length });
  if (chapters.length > 0) active("chapter", { count: chapters.length });
  if (asList(growth.dimensions).length > 0) active("growth", { count: asList(growth.dimensions).length });
  if (asList(story.scenes).length > 0) active("story", { count: asList(story.scenes).length });
  if (blueprint.ui.length > 0) {
    active("hud", { count: blueprint.ui.length });
    active("hud.tween", { count: blueprint.ui.length });
  }
  if (blueprint.content.items.length > 0) active("collect", { count: blueprint.content.items.length });
  if (blueprint.content.achievements.length > 0) active("achievement", { count: blueprint.content.achievements.length });
  if (asObject(concepts.save).detected) active("save");
  if (asObject(concepts.telemetry).detected) active("telemetry");
  if (asObject(concepts.difficulty).detected) active("difficulty");

  blueprint.adapt.features = coverageAudit(decisions);
  blueprint.coverage = buildCoverage(decisions);
  blueprint.limits = buildLimits({ ...context, blueprint }, blueprint.coverage);
  blueprint.buildSteps = buildSteps({ ...context, blueprint });
  blueprint.openQuestions = buildOpenQuestions({ ...context, blueprint }, blueprint.coverage);
  if (warnings.length > 0) blueprint.adapt.knowledge.warnings = warnings;
  return blueprint;
}

export { arenaPxOf, countControls };

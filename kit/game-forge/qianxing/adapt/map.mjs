// qianxing/adapt/map.mjs — GameForge 概念 → 千星奇域概念映射表（数据 + 纯函数，零依赖）
// 本文件只收录「有文档锚点」的映射；未验证能力不写入。文档锚点见 ../blueprint/constants.mjs。
// 分层：convert 只负责按本表把 spec 编译成蓝图骨架；节点图节点/引脚、控件细节由 generate 填充。

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { runtimeNodeIdentifiers } from "../runtime-nodes.mjs";
import {
  CLIENT_API_FALLBACK,
  CLIENT_CONTROLS,
  LEGAL_CLIENT_CONTROL_TYPES,
  LIMIT_DEFAULT_PLAYERS,
  NODE_GRAPH_KINDS,
  OFFICIAL_DOCS,
  VARIABLE_TYPES,
  normalizeGraphKind,
} from "../blueprint/constants.mjs";

export const MAPPING_VERSION = "0.1.0";
export const SPEC_VERSION = 1;
export const SPEC_REL = "qianxing/spec.json";
export const KNOWLEDGE_DIR_REL = "qianxing/knowledge";
export const OUT_REL = "qianxing/out";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, "../..");

// 设计假设（不是平台数值）：GF 使用逻辑像素坐标，本模块按 16px≈1m 换算为白盒原型尺寸。
// 只在缺少章节尺寸信息时用于白盒地形/出生点布局；写入 blueprint.scenes[].terrain.notes 以便复核。
export const GF_PX_PER_METER = 16;
// 设计假设：无法从游戏里读到画布尺寸时的 16:9 兜底（会写入 spec.warnings 与 TODO）。
export const DEFAULT_ARENA_PX = { width: 960, height: 540 };

export const MIN_ENTITY_SPACING_M = 2;

// GF 概念 → 千星概念映射表
// layer: supported / approximated / unsupported（与 coverage 评分口径一致）
// docs: 官方文档 docId 数组；xq: 千星侧落点
export const GF_TO_QIANXING = [
  {
    gf: "hero",
    label: "英雄",
    qianxing: ["角色", "职业", "角色技能", "能力单元"],
    layer: "supported",
    docs: [OFFICIAL_DOCS.entityRole, OFFICIAL_DOCS.class, OFFICIAL_DOCS.skill, OFFICIAL_DOCS.componentAbilityUnit],
    notes: "英雄 → 角色模板 + 职业 + 技能节点图 + 能力单元；属性写入基础战斗属性组件。",
  },
  {
    gf: "hero.mechanic",
    label: "英雄专属机制（资源/叠层/标记）",
    qianxing: ["技能资源", "单位状态", "节点图变量"],
    layer: "approximated",
    docs: [OFFICIAL_DOCS.skillResource, OFFICIAL_DOCS.unitState],
    notes: "GF 的专属资源/叠层没有 1:1 平台概念：用技能资源 + 单位状态叠层近似，层数变化由节点图维护。",
  },
  {
    gf: "weapon",
    label: "武器/基础攻击",
    qianxing: ["技能", "能力单元", "道具"],
    layer: "approximated",
    docs: [OFFICIAL_DOCS.skill, OFFICIAL_DOCS.componentAbilityUnit, OFFICIAL_DOCS.item],
    notes: "连发/散射/环绕等弹道模式需在技能节点图或时间轴里重做，不能直接迁移 GF 渲染循环。",
  },
  {
    gf: "enemy",
    label: "敌人",
    qianxing: ["造物", "基础战斗属性", "仇恨配置"],
    layer: "supported",
    docs: [OFFICIAL_DOCS.entityCreation, OFFICIAL_DOCS.componentBasicAttributes, OFFICIAL_DOCS.componentAggro],
    notes: "敌人 → 基础造物模板；行为树需在节点图/运动器里重建。",
  },
  {
    gf: "enemy.behavior",
    label: "敌人行为（摇摆/冲刺/瞬移）",
    qianxing: ["基础运动器", "寻路阻挡", "节点图"],
    layer: "approximated",
    docs: [OFFICIAL_DOCS.componentBasicMotion, OFFICIAL_DOCS.componentPathBlock, OFFICIAL_DOCS.nodeGraph],
    notes: "GF behavior 字段是引擎函数名，映射为节点图动作规格；具体参数需人工调。",
  },
  {
    gf: "boss",
    label: "Boss",
    qianxing: ["复杂造物", "技能", "单位状态"],
    layer: "supported",
    docs: [OFFICIAL_DOCS.entityComplexCreation, OFFICIAL_DOCS.skill, OFFICIAL_DOCS.unitState],
    notes: "Boss → 复杂造物模板 + 造物技能 + 阶段单位状态；阶段切换走造物状态节点图。",
  },
  {
    gf: "boss.phases",
    label: "Boss 阶段/弹幕模式",
    qianxing: ["造物状态节点图", "单位状态"],
    layer: "approximated",
    docs: [OFFICIAL_DOCS.nodeGraph, OFFICIAL_DOCS.unitState],
    notes: "GF phases 是数值分段；千星用造物状态决策节点图 + 阶段单位状态表达，需手工编排状态机。",
  },
  {
    gf: "wave",
    label: "波次/刷怪",
    qianxing: ["关卡实体", "实体节点图", "实体布设组"],
    layer: "supported",
    docs: [OFFICIAL_DOCS.entityLevel, OFFICIAL_DOCS.nodeGraph, OFFICIAL_DOCS.entityLayoutGroup],
    notes: "波次刷怪 → 关卡实体节点图模板（wave-spawn），刷怪点 → 实体布设组。",
  },
  {
    gf: "chapter",
    label: "章节/关卡",
    qianxing: ["关卡", "关卡结算", "奇域任务"],
    layer: "supported",
    docs: [OFFICIAL_DOCS.entityLevel, OFFICIAL_DOCS.levelResult, OFFICIAL_DOCS.qianxingQuest],
    notes: "章节 → 千星关卡 + 关卡结算；章节目标 → 奇域任务目标文本（编辑器中配置）。",
  },
  {
    gf: "growth",
    label: "成长系统（局内构筑/局外养成/羁绊）",
    qianxing: ["技能", "装备", "奇域礼盒", "角色等级", "局内存档"],
    layer: "approximated",
    docs: [OFFICIAL_DOCS.skill, OFFICIAL_DOCS.equipment, OFFICIAL_DOCS.giftBox, OFFICIAL_DOCS.save],
    notes: "GF 成长维度需逐条落到技能/装备/礼盒等不同外围系统，解锁条件用自定义变量记录。",
  },
  {
    gf: "story",
    label: "剧情/演出",
    qianxing: ["文本气泡", "弹窗界面控件", "多语言文本", "演出"],
    layer: "approximated",
    docs: [OFFICIAL_DOCS.textBubble, OFFICIAL_DOCS.localization],
    notes: "GF 13 种 beat 中台词/选择/结束可直接映射；镜头/淡入淡出/立绘需用千星演出与界面动效重做。",
  },
  {
    gf: "hud",
    label: "HUD/界面",
    qianxing: ["客户端控件树（11 类）", "客户端 Lua 脚本", "客户端控件容器"],
    layer: "supported",
    docs: [OFFICIAL_DOCS.clientApi, OFFICIAL_DOCS.clientControlsTutorial, OFFICIAL_DOCS.clientContainer],
    notes: "本模块主战场：客户端控件容器 + 11 类控件 + 客户端 Lua（生命周期/补间/信号桥）。",
  },
  {
    gf: "hud.tween",
    label: "补间/序列动画",
    qianxing: ["game.Tween", "game.TweenSequence", "Enum.EaseType（31 缓动）"],
    layer: "supported",
    docs: [OFFICIAL_DOCS.clientApi],
    notes: "血条/飘字/弹窗动画用官方 Tween/TweenSequence；缓动 31 种见 Enum.EaseType。",
  },
  {
    gf: "collect",
    label: "收集/道具",
    qianxing: ["道具", "背包"],
    layer: "supported",
    docs: [OFFICIAL_DOCS.item, OFFICIAL_DOCS.inventory, OFFICIAL_DOCS.loot],
    notes: "收集物 → 道具/掉落物；背包界面用服务器控件或客户端 GridScroller 展示。",
  },
  {
    gf: "achievement",
    label: "成就",
    qianxing: ["成就"],
    layer: "supported",
    docs: [OFFICIAL_DOCS.achievement],
    notes: "成就条件在编辑器配置，进度可用自定义变量/节点图维护。",
  },
  {
    gf: "save",
    label: "存档",
    qianxing: ["局内存档", "自定义变量"],
    layer: "approximated",
    docs: [OFFICIAL_DOCS.save],
    notes: "GF 的 localStorage 存档结构需映射为局内存档字段 + 自定义变量，迁移逻辑要单独验证。",
  },
  {
    gf: "telemetry",
    label: "遥测/玩家数据",
    qianxing: [],
    layer: "unsupported",
    docs: [OFFICIAL_DOCS.ranking],
    notes: "平台缺口：千星无自定义遥测上报 API；GF 遥测管线不能在局内回传。",
    mitigation: "构建期改用静态校验/难度校准报告；局内统计落局内存档或平台排行榜，导出后离线分析。",
  },
  {
    gf: "difficulty",
    label: "动态难度",
    qianxing: ["单位状态", "关卡数值"],
    layer: "unsupported",
    docs: [OFFICIAL_DOCS.unitState],
    notes: "平台缺口：无运行时动态难度 API；难度只能在关卡/单位状态/波次配置里静态设定。",
    mitigation: "用波次数值、单位状态倍率表达难度档位；构建期做难度校准，局内不做自适应。",
  },
];

// 逻辑模板：蓝图 nodeGraphs[].templateRef 指向这里；generate 依据模板 + 变量填充节点。
export const LOGIC_TEMPLATES = {
  "wave-spawn": {
    id: "wave-spawn",
    name: "波次刷怪",
    kind: "实体节点图",
    side: "server",
    mount: "关卡实体/实体布设组",
    doc: OFFICIAL_DOCS.nodeGraph,
    variables: [
      { name: "waveIndex", type: "整数", value: 0, exposed: true },
      { name: "waveTotal", type: "整数", value: 0, exposed: true },
      { name: "spawnInterval", type: "浮点数", value: 0, exposed: false },
    ],
  },
  "level-result": {
    id: "level-result",
    name: "关卡结算/胜负",
    kind: "实体节点图",
    side: "server",
    mount: "关卡实体",
    doc: OFFICIAL_DOCS.levelResult,
    variables: [
      { name: "chapterId", type: "字符串", value: "", exposed: true },
      { name: "victory", type: "布尔的", value: false, exposed: true },
      { name: "score", type: "整数", value: 0, exposed: true },
    ],
  },
  "ui-bridge": {
    id: "ui-bridge",
    name: "客户端↔服务器信号桥",
    kind: "实体节点图",
    side: "server",
    mount: "关卡实体",
    doc: OFFICIAL_DOCS.nodeGraph,
    variables: [
      { name: "uiSignal", type: "字符串", value: "", exposed: true },
      { name: "uiParams", type: "字符串", value: "", exposed: false },
    ],
  },
  "boss-phases": {
    id: "boss-phases",
    name: "Boss 阶段状态机",
    kind: "造物状态决策节点图",
    side: "client",
    mount: "复杂造物-特化配置",
    doc: OFFICIAL_DOCS.nodeGraph,
    variables: [
      { name: "phase", type: "整数", value: 1, exposed: true },
      { name: "hpPercent", type: "浮点数", value: 1, exposed: true },
    ],
  },
  "hero-skills": {
    id: "hero-skills",
    name: "角色技能编排",
    kind: "技能节点图",
    side: "client",
    mount: "自定义技能-动画时间轴",
    doc: OFFICIAL_DOCS.skill,
    variables: [
      { name: "cooldown", type: "浮点数", value: 0, exposed: true },
      { name: "owner", type: "实体", value: null, exposed: false },
    ],
  },
  "creation-skills": {
    id: "creation-skills",
    name: "造物技能编排",
    kind: "技能节点图",
    side: "client",
    mount: "自定义技能-动画时间轴（造物技能）",
    doc: OFFICIAL_DOCS.skill,
    variables: [
      { name: "phase", type: "整数", value: 1, exposed: true },
      { name: "owner", type: "实体", value: null, exposed: false },
    ],
  },
  "weapon-basic": {
    id: "weapon-basic",
    name: "基础攻击（武器）",
    kind: "技能节点图",
    side: "client",
    mount: "自定义技能-动画时间轴",
    doc: OFFICIAL_DOCS.skill,
    variables: [
      { name: "damage", type: "浮点数", value: 0, exposed: true },
      { name: "cooldown", type: "浮点数", value: 0, exposed: true },
    ],
  },
};

// HUD 元素 → 客户端控件组合（11 类中选取）
// role: root / fill / text / button / list / overlay / prompt / effect / template
export const HUD_ELEMENTS = {
  hpBar: {
    label: "生命条",
    controls: [
      { className: "ClientUIContainerControl", role: "root", name: "生命条容器" },
      { className: "ClientUIImageControl", role: "fill", name: "生命条填充", tweenable: ["sizeDeltaX"] },
      { className: "ClientUITextBoxControl", role: "text", name: "生命数值" },
    ],
    requires: ["game.FindClientUIRoot", "game.GetClientUIControl", "Tween.SetEase", "Tween.Play"],
    doc: OFFICIAL_DOCS.clientApi,
  },
  bossBar: {
    label: "Boss 血条",
    controls: [
      { className: "ClientUIContainerControl", role: "root", name: "Boss 血条容器" },
      { className: "ClientUIImageControl", role: "fill", name: "Boss 气血填充", tweenable: ["sizeDeltaX"] },
      { className: "ClientUITextBoxControl", role: "text", name: "Boss 名称与数值" },
    ],
    requires: ["game.GetClientUIControl", "script.RegisterServerSignalHandler", "Tween.Play"],
    doc: OFFICIAL_DOCS.clientApi,
  },
  score: {
    label: "分数/击杀数",
    controls: [
      { className: "ClientUIContainerControl", role: "root", name: "计分容器" },
      { className: "ClientUITextBoxControl", role: "text", name: "分数文本" },
    ],
    requires: ["game.GetClientUIControl", "script.RegisterServerSignalHandler"],
    doc: OFFICIAL_DOCS.clientApi,
  },
  wave: {
    label: "波次/计时",
    controls: [
      { className: "ClientUITextBoxControl", role: "text", name: "波次文本" },
    ],
    requires: ["game.GetClientUIControl", "script.RegisterServerSignalHandler"],
    doc: OFFICIAL_DOCS.clientApi,
  },
  skills: {
    label: "技能栏与冷却",
    controls: [
      { className: "ClientUIContainerControl", role: "root", name: "技能栏容器" },
      { className: "ClientUIPresetButtonControl", role: "button", name: "技能按钮", repeat: "skill" },
      { className: "ClientUIImageControl", role: "fill", name: "冷却遮罩", repeat: "skill", tweenable: ["fillAmount"] },
      { className: "ClientUIKeyHintControl", role: "prompt", name: "按键提示" },
    ],
    requires: ["game.GetClientUIControl", "game.GetDevice", "Tween.Play"],
    doc: OFFICIAL_DOCS.clientPresetButton,
  },
  weapon: {
    label: "武器/弹药",
    controls: [
      { className: "ClientUIImageControl", role: "icon", name: "武器图标" },
      { className: "ClientUITextBoxControl", role: "text", name: "弹药/等级文本" },
    ],
    requires: ["game.GetClientUIControl"],
    doc: OFFICIAL_DOCS.clientApi,
  },
  inventory: {
    label: "道具/背包",
    controls: [
      { className: "ClientUIContainerControl", role: "root", name: "背包容器" },
      { className: "ClientUIGridScrollerControl", role: "list", name: "道具网格" },
      { className: "ClientUIReferenceControl", role: "template", name: "道具格模板引用" },
    ],
    requires: ["game.InstantiateClientUIControl", "game.DestroyClientUIControl"],
    doc: OFFICIAL_DOCS.clientGrid,
  },
  dialog: {
    label: "对白/弹窗",
    controls: [
      { className: "ClientUIContainerControl", role: "root", name: "对白容器" },
      { className: "ClientUITextWindowControl", role: "text", name: "对白文本视窗" },
      { className: "ClientUIPresetButtonControl", role: "button", name: "继续按钮" },
    ],
    requires: ["game.GetText", "game.PlayAudio2D"],
    doc: OFFICIAL_DOCS.clientTextWindow,
  },
  toast: {
    label: "升级/获得提示",
    controls: [
      { className: "ClientUITextBoxControl", role: "text", name: "提示文本" },
      { className: "ClientUIAnimationControl", role: "effect", name: "提示动效" },
    ],
    requires: ["Tween.Kill", "Tween.Play"],
    doc: OFFICIAL_DOCS.clientApi,
  },
  transition: {
    label: "转场/章节开屏",
    controls: [
      { className: "ClientUIFullscreenAnimationControl", role: "overlay", name: "全屏转场动效" },
    ],
    requires: ["game.PlayAudio2D"],
    doc: OFFICIAL_DOCS.fullscreenAnimation,
  },
  result: {
    label: "关卡结算面板",
    controls: [
      { className: "ClientUIContainerControl", role: "root", name: "结算容器" },
      { className: "ClientUITextWindowControl", role: "text", name: "结算文本" },
      { className: "ClientUIPresetButtonControl", role: "button", name: "返回/重开按钮" },
    ],
    requires: ["script.RegisterServerSignalHandler", "game.ServerSignal"],
    doc: OFFICIAL_DOCS.levelResult,
  },
  cursor: {
    label: "光标/瞄准交互",
    controls: [
      { className: "ClientUICursorEventAreaControl", role: "root", name: "光标检测区域" },
    ],
    requires: ["game.GetCursorUIPos", "game.GetDevice"],
    doc: OFFICIAL_DOCS.clientCursorArea,
  },
};

// 组件名（来自 knowledge/capabilities.json components 的官方中文名）
export const COMPONENTS = {
  basicAttributes: "基础战斗属性",
  unitState: "单位状态组件",
  aggro: "仇恨配置",
  hitBox: "受击盒设置",
  basicMotion: "基础运动器",
  pathBlock: "寻路阻挡",
  skill: "技能",
  class: "职业",
};

// GF 技能 type → 千星能力单元 kind
export const SKILL_TYPE_TO_ABILITY_KIND = {
  melee: "攻击",
  ranged: "攻击",
  beam: "攻击",
  burst: "攻击",
  beam_chain: "攻击",
  chain: "攻击",
  dash: "其它",
  shield: "状态施加",
  heal: "治疗",
  slow: "状态施加",
  zone: "状态施加",
  summon: "其它",
  orbit: "攻击",
  quake: "攻击",
  counter: "状态施加",
  passive: "状态施加",
};

// 场景换算（设计假设，见 GF_PX_PER_METER）
export function pxToMeters(px) {
  const value = Number(px);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round((value / GF_PX_PER_METER) * 100) / 100;
}

export function arenaPxOf(chapter, view) {
  const length = Number(chapter?.length);
  const width = view?.width || (Number.isFinite(length) && length > 0 ? length : DEFAULT_ARENA_PX.width);
  const height = view?.height || DEFAULT_ARENA_PX.height;
  return { width, height };
}

// ---------- 知识库加载（容错只读） ----------

const KNOWLEDGE_FILES = {
  capabilities: "capabilities.json",
  limits: "limits.json",
  nodes: "nodes.json",
  clientApi: "client-api.json",
  uiControls: "ui-controls.json",
  luaRecipes: "lua-recipes.json",
  sources: "sources.json",
  hostCapabilities: "host-capabilities.json",
};

export function knowledgeDirOf(options = {}) {
  if (options.knowledgeDir) return resolve(options.knowledgeDir);
  return join(REPO_ROOT, KNOWLEDGE_DIR_REL);
}

function hasKnowledgeData(data) {
  return Boolean(data && (data.capabilities || data.limits || data.nodes || data.clientApi || data.uiControls));
}

// 返回 { data, dir, missing, warnings, available }
// options.knowledge:
//   false/null        → 显式跳过（warnings 记录）
//   {data: {...}}     → 预加载知识库
//   {capabilities...} → 直接作为数据对象
export function loadKnowledge(options = {}) {
  if (options.knowledge === null || options.knowledge === false) {
    return { data: {}, dir: null, missing: [], warnings: ["已显式跳过知识库（knowledge: false）：能力存在性校验降级为容忍模式"], available: false };
  }
  if (options.knowledge && typeof options.knowledge === "object") {
    const data = options.knowledge.data && typeof options.knowledge.data === "object"
      ? options.knowledge.data
      : options.knowledge;
    const warnings = Array.isArray(options.knowledge.warnings) ? options.knowledge.warnings.slice() : [];
    return {
      data,
      dir: typeof options.knowledge.dir === "string" ? options.knowledge.dir : null,
      missing: Array.isArray(options.knowledge.missing) ? options.knowledge.missing.slice() : [],
      warnings,
      available: hasKnowledgeData(data),
    };
  }
  const dir = knowledgeDirOf(options);
  if (!existsSync(dir)) {
    return { data: {}, dir, missing: Object.values(KNOWLEDGE_FILES), warnings: ["知识库目录不存在：" + dir + "（能力存在性校验降级为容忍模式）"], available: false };
  }
  const data = {};
  const missing = [];
  const warnings = [];
  for (const [key, file] of Object.entries(KNOWLEDGE_FILES)) {
    const path = join(dir, file);
    if (!existsSync(path)) {
      missing.push(file);
      continue;
    }
    try {
      data[key] = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
      missing.push(file);
      warnings.push("知识库文件解析失败：" + file + "（" + error.message + "）");
    }
  }
  const available = hasKnowledgeData(data);
  if (!available) warnings.push("知识库基线缺失（capabilities/nodes/client-api/ui-controls 均不可用）：能力存在性校验降级为容忍模式");
  return { data, dir, missing, warnings, available };
}

export function knowledgeDirRelative(dir) {
  if (!dir) return null;
  const rel = dir.replace(REPO_ROOT + "/", "");
  return rel.startsWith("..") ? null : rel;
}

export function knowledgeEditorVersion(knowledge) {
  return knowledge?.data?.sources?.official?.editorVersion
    || knowledge?.data?.capabilities?.editorVersion
    || "7.2（2026-11-04 更新）";
}

export function knowledgeDocSnapshot(knowledge) {
  const sources = knowledge?.data?.sources;
  const snapshot = {
    mirrorSha: sources?.corpusSnapshot?.commit ?? null,
    officialVersion: sources?.official?.editorVersion ?? null,
  };
  return snapshot;
}

// 控件类型集合：知识库优先，缺失时用契约常量（官方 API 文档 11 类）
export function knownControlTypes(knowledge) {
  const list = knowledge?.data?.uiControls?.clientControls;
  if (Array.isArray(list) && list.length > 0) {
    return list.map((item) => item.className).filter((name) => typeof name === "string" && name.length > 0);
  }
  return LEGAL_CLIENT_CONTROL_TYPES.slice();
}

export function knownClientApiTokens(knowledge) {
  const tokens = new Set(CLIENT_API_FALLBACK);
  const controls = knowledge?.data?.clientApi?.controls;
  if (Array.isArray(controls)) {
    for (const control of controls) {
      for (const method of control?.methods ?? []) {
        if (typeof method?.name === "string") tokens.add(method.name);
      }
      for (const field of control?.fields ?? []) {
        if (typeof field?.name === "string") tokens.add(field.name);
      }
    }
  }
  return tokens;
}

export function knownGraphKinds(knowledge) {
  const list = knowledge?.data?.nodes?.graphTypes;
  if (Array.isArray(list) && list.length > 0) {
    return list.map((item) => normalizeGraphKind(item.id || item.name)).filter(Boolean);
  }
  return NODE_GRAPH_KINDS.slice();
}

export function knownNodeIdentifiers(knowledge) {
  const nodes = knowledge?.data?.nodes?.nodes;
  const set = new Set();
  if (Array.isArray(nodes)) {
    for (const node of nodes) {
      if (typeof node?.identifier === "string") set.add(node.identifier);
      if (typeof node?.key === "string") set.add(node.key);
    }
  }
  // 运行时节点族（Runtime.Skill.* / Runtime.Signal.Print_Param）不在 GIA 558 节点目录里：
  // 宿主是 beyond 模式的运行时节点，由 qianxing/runtime-nodes.mjs 定义白名单。
  for (const identifier of runtimeNodeIdentifiers()) set.add(identifier);
  return set;
}

export function knownComponentNames(knowledge) {
  const components = knowledge?.data?.capabilities?.components;
  const set = new Set();
  if (Array.isArray(components)) {
    for (const component of components) {
      if (typeof component?.name === "string") set.add(component.name);
      if (typeof component?.id === "string") set.add(component.id);
    }
  }
  return set;
}

export function knownEntityTypeNames(knowledge) {
  const types = knowledge?.data?.capabilities?.entityTypes;
  const set = new Set();
  if (Array.isArray(types)) {
    for (const type of types) {
      if (typeof type?.name === "string") set.add(type.name);
      if (typeof type?.id === "string") set.add(type.id);
    }
  }
  return set;
}

export function knownPlayerLimit(knowledge, mode) {
  const known = knowledge?.data?.limits?.known?.players;
  if (known && typeof known[mode] === "number" && known[mode] > 0) {
    return { limit: known[mode], doc: knowledge?.data?.limits?.known?.players?.doc ?? OFFICIAL_DOCS.entry, source: "knowledge" };
  }
  const fallback = LIMIT_DEFAULT_PLAYERS[mode];
  if (typeof fallback === "number") return { limit: fallback, doc: OFFICIAL_DOCS.entry, source: "contract-default" };
  return { limit: 8, doc: OFFICIAL_DOCS.entry, source: "fallback" };
}

export function knowledgeThresholds(knowledge) {
  const thresholds = knowledge?.data?.limits?.thresholds;
  return thresholds && typeof thresholds === "object" ? thresholds : null;
}

export function knownVariableTypes() {
  return VARIABLE_TYPES.slice();
}

export function isValidClientControlType(type, knowledge) {
  return knownControlTypes(knowledge).includes(type);
}

export function controlMetadata(className) {
  return CLIENT_CONTROLS.find((control) => control.className === className) ?? null;
}

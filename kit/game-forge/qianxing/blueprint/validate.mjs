// qianxing/blueprint/validate.mjs — 蓝图校验（结构 + 域 + 限制 + 覆盖 + 客户端控件 + 知识库）
//
// 接口（Lead 锁定）：validateBlueprint(blueprint, options?) → { ok, errors: string[], warnings: string[] }
// 约定：永不抛异常（内部错误也转成 errors 返回）；知识库缺失时能力/节点存在性校验降级为容忍 + warning。
//
// options:
//   schema        自定义 schema 对象（默认读 contracts/qianxing-blueprint.schema.json）
//   schemaPath    自定义 schema 路径
//   knowledge     false → 跳过知识库；{data:{...}} / 知识库对象 → 直接使用；默认自动加载 qianxing/knowledge
//   knowledgeDir  自定义知识库目录
//   maxErrors     最多收集的结构错误数（默认 200）
//   meta          是否返回 meta（默认 true）

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ABILITY_KINDS,
  ASSET_KINDS,
  ASSET_STATUSES,
  CLIENT_CONTROL_BASE,
  CLIENT_CONTROL_ROOT,
  CLIENT_LIFECYCLE,
  CONTRACT_VERSION,
  ENTITY_CATEGORIES,
  LEGAL_CLIENT_CONTROL_TYPES,
  NODE_GRAPH_KINDS,
  SCHEMA_VERSION,
  SKILL_OWNER_TYPES,
  SURFACES,
  VARIABLE_TYPES,
  isNonEmptyString,
  normalizeGraphKind,
  scoreCoverage,
} from "./constants.mjs";
import {
  LOGIC_TEMPLATES,
  knownClientApiTokens,
  knownComponentNames,
  knownControlTypes,
  knownGraphKinds,
  knownNodeIdentifiers,
  knownPlayerLimit,
  loadKnowledge,
  knowledgeThresholds,
} from "../adapt/map.mjs";
import { FEATURES, collectControls } from "../adapt/coverage.mjs";
import { clientGraphKindOf } from "../client-graph-kinds.mjs";
import {
  RUNTIME_NODE_IDS,
  SKILL_SLOT_WIRE,
  SLOT_HANDLING_WIRE,
  SKILL_TEMPLATE_GRAPH_TYPE,
  SKILL_CONFIG_ID_SEGMENT,
  skillConfigIdInSegment,
  skillTemplateIdOf,
  slotNameOf,
  handlingNameOf,
  positiveIntegerOf,
} from "../runtime-nodes.mjs";

// ---- 技能执行链校验（T-20261204-21）------------------------------------------
// 判据：docs/QIANXING-SKILL-CHANNEL.md + 宿主 E0 轮教训（只断言「存在」不算对号）。
// 这里只做静态对号：模板↔图类型、槽位枚举线号、技能配置 ID 引用、实例变量读写一致。
// 行为层（f8=2097154 / onSignal 参数）只能在真机日志里取，不在这里假装。
function checkSkillChain(blueprint, errors, warnings) {
  const configs = Array.isArray(blueprint?.bindings?.skillConfigs) ? blueprint.bindings.skillConfigs : [];
  const graphs = Array.isArray(blueprint?.nodeGraphs) ? blueprint.nodeGraphs : [];
  const graphById = new Map();
  for (const graph of graphs) {
    if (isNonEmptyString(graph?.id)) graphById.set(graph.id, graph);
    // bindings.skillConfigs[].graphIds 写的是**数字图 id**（GIL 侧），不是蓝图字符串 id：
    // 两种键都注册，才能既用 ref 又用 numericId 引用同一张图。
    for (const key of [graph?.numericId, graph?.graphId]) {
      const numeric = Number(key);
      if (Number.isSafeInteger(numeric) && numeric > 0) graphById.set(numeric, graph);
    }
  }
  const configIds = new Set();
  for (const config of configs) {
    const label = "/bindings/skillConfigs/" + (config?.id ?? "?");
    const id = Number(config?.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      errors.push(label + "：技能配置需要正整数 id（assets:skill-config create --id 必须显式）");
      continue;
    }
    if (configIds.has(id)) errors.push(label + "：技能配置 id 重复：" + id);
    configIds.add(id);
    const templateId = skillTemplateIdOf(config?.template);
    if (templateId === null) {
      errors.push(label + "：技能配置模板不在枚举（6 自定义技能 / 36 普通技能 / 28 自定义造物）：" + JSON.stringify(config?.template));
    } else if (!skillConfigIdInSegment(templateId, id)) {
      // 段错不会报错：CLI 照收，编辑器加载时迁 id，图里常量变悬空（实测 2026-12-04）
      errors.push(
        label + "：技能配置 id " + id + " 不在模板 " + templateId + " 的 ID 段（应从 0x" +
        SKILL_CONFIG_ID_SEGMENT[templateId].toString(16) + " 起，如 " + SKILL_CONFIG_ID_SEGMENT[templateId] +
        "）——用错段会被编辑器迁移，图里的 configId 变悬空引用",
      );
    }
    // 角色技能的可用类型由职业配置决定（2026-12-04 用户实机确认）：瞬发等类型要在职业里绑定，
    // 否则施放链跑通也放不出来。套件不自动化这一步，只保证配置/绑定/施放链并提示玩家。
    if (templateId === 6 || templateId === 36) {
      warnings.push(
        label + "：角色技能的可用类型由职业配置决定（瞬发/长按/普通/连段/瞄准/空中/套组）——编辑器里必须给对应职业绑定该技能类型，" +
        "否则施放链跑通也可能零 f8；套件不自动化这一步（模板 28 造物技能不受限）",
      );
    }
    const boundGraphIds = Array.isArray(config?.graphIds) ? config.graphIds : [];
    // 模板 28 的宿主硬约束（assets_skill_config.ts:525-572）：78.1.4.f1 只写 1 张图，
    // root20 造物模型容器按单图「克隆既有条目换 field1 追加」，多图/零图走 fallback 会 fail closed。
    // 所以蓝图层就必须恰好 1 张，不能把「多图」留给宿主执行期才炸。
    if (templateId === 28 && boundGraphIds.length !== 1) {
      errors.push(
        label + "：自定义造物只能绑 1 张 20008 造物技能图（实际 " + boundGraphIds.length + " 张）——" +
        "root20 造物模型容器按单图联动，多图/缺图宿主 fail closed（宿主 assets_skill_config.ts:525-572）",
      );
    }
    for (const rawGraphId of boundGraphIds) {
      const graph = graphById.get(rawGraphId);
      if (!graph) {
        errors.push(label + "/graphIds 引用的节点图不存在：" + JSON.stringify(rawGraphId));
        continue;
      }
      if (templateId === null) continue;
      const kind = clientGraphKindOf(graph);
      // 模板 28 必须绑 20008：kind 未识别也不能继续（否则 28 绑服务端图会被静默放行）。
      // 20008 的判别字段是 clientType:"creation_skill"（schema kind 枚举无「造物技能」值）。
      if (templateId === 28 && (!kind || kind.typeId !== 20008)) {
        errors.push(
          label + "：自定义造物只能绑 1 张 20008 造物技能图（实际绑了 " + graph.id +
          "（type=" + (kind ? kind.typeId : "未知") + "））——20008 图需用 clientType:\"creation_skill\" 标注",
        );
        continue;
      }
      if (!kind) continue; // 客户端图类型未识别由 nodeGraphs 段报
      const expected = SKILL_TEMPLATE_GRAPH_TYPE[templateId];
      if (expected !== kind.typeId) {
        errors.push(
          label + "：模板 " + templateId + "（" + (templateId === 6 ? "自定义技能" : templateId === 36 ? "普通技能" : "自定义造物") +
          "）只能绑 " + expected + " 客户端图，实际绑了 " + graph.id + "（type=" + kind.typeId + "）——宿主 fail closed",
        );
      }
    }
  }
  for (const graph of graphs) {
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    const label = "/nodeGraphs/" + (graph?.id ?? "?");
    const written = new Set();
    let hasCast = false;
    for (const node of nodes) {
      const identifier = String(node?.identifier ?? "");
      const pins = node?.pinValues && typeof node.pinValues === "object" ? node.pinValues : {};
      const rawConfig = pins["技能配置ID"] ?? pins["配置ID"] ?? pins.configId ?? pins.skillConfigId;
      const usesSkillChain =
        identifier === RUNTIME_NODE_IDS.ADD_CHARACTER_SKILL ||
        identifier === RUNTIME_NODE_IDS.CREATE_SKILL_INSTANCE ||
        identifier === RUNTIME_NODE_IDS.CAST_SKILL_INSTANCE;
      if (!usesSkillChain) continue;
      if (rawConfig === undefined || rawConfig === null || String(rawConfig).trim() === "") {
        if (identifier !== RUNTIME_NODE_IDS.CAST_SKILL_INSTANCE) {
          errors.push(label + "/" + (node.key ?? "?") + "：技能链缺少技能配置ID");
        }
      } else if (!configIds.has(Number(rawConfig))) {
        errors.push(label + "/" + (node.key ?? "?") + "：技能配置ID " + JSON.stringify(rawConfig) + " 不在 bindings.skillConfigs（引用 ID 必须对号）");
      }
      const rawSlot = pins["技能槽位"] ?? pins.slot ?? pins.skillSlot;
      if (identifier === RUNTIME_NODE_IDS.ADD_CHARACTER_SKILL && rawSlot !== undefined && rawSlot !== null && String(rawSlot).trim() !== "") {
        const slot = slotNameOf(rawSlot);
        if (!slot) {
          errors.push(label + "/" + (node.key ?? "?") + "：技能槽位不在枚举表：" + JSON.stringify(rawSlot) + "（可用 " + Object.keys(SKILL_SLOT_WIRE).join("/") + "）");
        }
      }
      const rawHandling = pins["原槽位处理"] ?? pins.slotHandling ?? pins.handling;
      if (identifier === RUNTIME_NODE_IDS.ADD_CHARACTER_SKILL && rawHandling !== undefined && rawHandling !== null && String(rawHandling).trim() !== "") {
        if (!handlingNameOf(rawHandling)) {
          errors.push(label + "/" + (node.key ?? "?") + "：原槽位处理不在枚举表：" + JSON.stringify(rawHandling) + "（可用 " + Object.keys(SLOT_HANDLING_WIRE).join("/") + "）");
        }
      }
      if (identifier === RUNTIME_NODE_IDS.CREATE_SKILL_INSTANCE) {
        const instanceVar = String(pins["实例变量名"] ?? pins.instanceVar ?? pins.instanceVariable ?? "技能实例ID").trim();
        written.add(instanceVar);
      }
      if (identifier === RUNTIME_NODE_IDS.CAST_SKILL_INSTANCE) {
        hasCast = true;
        const rawInstance = pins["实例ID"] ?? pins.instanceId;
        const hasLiteralInstance = rawInstance !== undefined && rawInstance !== null && String(rawInstance).trim() !== "";
        const instanceVar = String(pins["实例变量名"] ?? pins.instanceVar ?? pins.instanceVariable ?? "技能实例ID").trim();
        if (!hasLiteralInstance && !written.has(instanceVar)) {
          warnings.push(
            label + "/" + (node.key ?? "?") + "：施放读实例变量「" + instanceVar + "」但同图内没有创建节点写入它" +
            "（跨图/外部写入请在同图补「创建自定义技能实例」，否则 cast 读到 0/空 = 静默不施放）",
          );
        }
      }
    }
    // 程序化施放 + 20010 操控技能图 = 宿主判负形态（需按键/操控状态）
    if (hasCast) {
      for (const config of configs) {
        const bound = Array.isArray(config?.graphIds) ? config.graphIds : [];
        for (const graphId of bound) {
          const boundGraph = graphById.get(graphId);
          if (!boundGraph) continue;
          const kind = clientGraphKindOf(boundGraph);
          if (kind && kind.typeId === 20010) {
            warnings.push(
              label + "：服务端程序化 cast 绑的是角色操控技能图 " + boundGraph.id + "（20010）——" +
              "操控类技能需要按键/操控状态，cast 帧全对也可能零 f8；角色技能 20002 + 模板 6 才是可程序化施放的那条",
            );
          }
        }
      }
    }
  }
  checkCreationChain(blueprint, errors, warnings);
}

// ---- 造物技能链（模板 28 + 20007/20009/20008）--------------------------------
// 判据：docs/QIANXING-SKILL-CHANNEL.md §11 + 宿主 creation-path runbook（2026-08-31 首验 15~16Hz）。
// 静态对号只保证「图→图引用」正确（决策图 configId = 20009 的 numericId；状态图 executeSkill 序号 ≥1），
// 行为层证据（服务端 f22 onSignal 参数行 + 客户端 f8=4194308）只能在真机日志里取，不在这里假装。
// 缺环只 warning 不 error：造物链允许分批装配（20007 只能在编辑器里绑，CLI 无读写面）。
function checkCreationChain(blueprint, errors, warnings) {
  const graphs = Array.isArray(blueprint?.nodeGraphs) ? blueprint.nodeGraphs : [];
  const configs = Array.isArray(blueprint?.bindings?.skillConfigs) ? blueprint.bindings.skillConfigs : [];
  const creationConfigs = configs.filter((config) => skillTemplateIdOf(config?.template) === 28);
  const byType = { 20008: [], 20009: [], 20007: [] };
  const byNumericId = new Map();
  for (const graph of graphs) {
    const kind = clientGraphKindOf(graph);
    if (kind && byType[kind.typeId]) byType[kind.typeId].push(graph);
    for (const key of [graph?.numericId, graph?.graphId]) {
      const numeric = Number(key);
      if (Number.isSafeInteger(numeric) && numeric > 0) byNumericId.set(numeric, graph);
    }
  }
  // adapt/convert 会给 Boss 生成一张孤立的 20007 决策图（没有 28 配置/20008/20009），
  // 这种占位图不能阻断整个包校验；一旦蓝图声明了造物链，缺口就是真 error。
  const creationDeclared = creationConfigs.length > 0 || byType[20008].length > 0 || byType[20009].length > 0;
  const statusGraphIds = new Set();
  for (const graph of byType[20009]) {
    for (const key of [graph?.numericId, graph?.graphId]) {
      const numeric = Number(key);
      if (Number.isSafeInteger(numeric) && numeric > 0) statusGraphIds.add(numeric);
    }
  }

  // ① 20009 造物状态图：恰好一个「执行技能」，技能序号 ≥ 1。
  //    序号 0/缺失 = executeSkill 指向不存在的技能 = 状态图空转、零 f22。
  for (const graph of byType[20009]) {
    const label = "/nodeGraphs/" + (graph?.id ?? "?");
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    const executes = nodes.filter((node) => String(node?.identifier ?? "") === RUNTIME_NODE_IDS.EXECUTE_CREATION_SKILL);
    if (executes.length !== 1) {
      errors.push(
        label + "：造物状态图必须有且只有一个「执行技能」节点（" + RUNTIME_NODE_IDS.EXECUTE_CREATION_SKILL + "），" +
        "实际 " + executes.length + " 个——没有就永远不会施放造物技能（客户端 f8=0、服务端零 f22）",
      );
      continue;
    }
    const node = executes[0];
    const pins = node?.pinValues && typeof node.pinValues === "object" ? node.pinValues : {};
    const rawIndex = pins["技能序号"] ?? pins.skillIndex ?? pins.skillID ?? pins.skillId;
    const index = positiveIntegerOf(rawIndex);
    if (index === null) {
      errors.push(
        label + "/" + (node?.key ?? "?") + "：技能序号需为正整数（≥1，= 编辑器「造物技能管理」里引用技能的序号）：" +
        JSON.stringify(rawIndex),
      );
    } else {
      warnings.push(
        label + "/" + (node?.key ?? "?") + "：技能序号 " + index + " 必须与编辑器「造物技能管理」里引用技能的序号一致" +
        "（第 1 个引用 = 1）；对不上 = executeSkill 指向不存在的技能，客户端 f8=0、服务端零 f22",
      );
    }
  }

  // ② 20007 造物状态决策图：状态节点图配置ID 必须是同蓝图 20009 图的 numericId。
  //    引用悬空 = 决策图切到不存在的状态，20009 永远不执行（宿主 core.ts:3042 模板写法）。
  for (const graph of byType[20007]) {
    const label = "/nodeGraphs/" + (graph?.id ?? "?");
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    // 孤立的 20007（没有模板 28/20008/20009）只可能是转换器占位或半成品：
    // 这时不强制「切换自身执行状态」，否则 adapt/convert 给 Boss 生成的空决策图会让整个包校验失败；
    // 一旦蓝图声明了造物链（28 配置 / 20008 / 20009），同一个缺口就是 error。
    if (!creationDeclared) {
      warnings.push(label + "：20007 造物状态决策图没有配套的模板 28/20008/20009（占位或未接入造物链），暂不校验「切换自身执行状态」");
      continue;
    }
    const switches = nodes.filter((node) => String(node?.identifier ?? "") === RUNTIME_NODE_IDS.SWITCH_SELF_EXECUTION_STATUS);
    if (switches.length === 0) {
      errors.push(
        label + "：造物状态决策图缺「切换自身执行状态」节点（" + RUNTIME_NODE_IDS.SWITCH_SELF_EXECUTION_STATUS + "）——" +
        "不切状态图，20009 的 executeSkill 永远不会跑（宿主 core.ts:3042）",
      );
      continue;
    }
    for (const node of switches) {
      const pins = node?.pinValues && typeof node.pinValues === "object" ? node.pinValues : {};
      const rawConfig = pins["状态节点图配置ID"] ?? pins["状态节点图配置Id"] ?? pins.statusNodeGraphConfigurationID ?? pins.statusGraphId;
      const configId = positiveIntegerOf(rawConfig);
      if (configId === null) {
        errors.push(
          label + "/" + (node?.key ?? "?") + "：状态节点图配置ID 缺失或非法（" + JSON.stringify(rawConfig) + "）——" +
          "必须是同蓝图 20009 造物状态图的 numericId（不是技能配置 id）",
        );
        continue;
      }
      if (!statusGraphIds.has(configId)) {
        errors.push(
          label + "/" + (node?.key ?? "?") + "：状态节点图配置ID " + configId + " 找不到同蓝图的 20009 造物状态图（numericId）——" +
          "决策图会切到不存在的状态，客户端 f8=0",
        );
      }
    }
  }

  // ③ 20008 造物技能图：宿主只给 creation_skill 开 sendSignalToServerNodeGraph，
  //    图里没有发信号 = 客户端跑了也没有服务端证据（f22）。
  for (const graph of byType[20008]) {
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    const hasSend = nodes.some((node) => String(node?.identifier ?? "") === "Execution.Signal_Client.Send_To_Server");
    if (!hasSend) {
      warnings.push(
        "/nodeGraphs/" + (graph?.id ?? "?") + "：20008 造物技能图没有「向服务器节点图发送信号」" +
        "（Execution.Signal_Client.Send_To_Server）——客户端图跑了也看不到服务端 onSignal 证据（f22）",
      );
    }
  }

  // ④ 28 技能配置存在时，缺环只 warning（允许分批装配；20007 只能编辑器绑定）。
  if (creationConfigs.length > 0) {
    const missing20008 = creationConfigs.filter((config) => {
      const ids = Array.isArray(config?.graphIds) ? config.graphIds : [];
      return !ids.some((id) => {
        const graph = byNumericId.get(Number(id));
        const kind = graph ? clientGraphKindOf(graph) : null;
        return kind && kind.typeId === 20008;
      });
    });
    if (missing20008.length > 0) {
      warnings.push(
        "造物链缺 20008 环：技能配置 " + missing20008.map((config) => config?.id).join("/") +
        " 没有绑定 20008 造物技能图（模板 28 绑定 20008 后，20008 图才会随造物技能触发）",
      );
    }
    if (byType[20009].length === 0) {
      warnings.push("造物链缺 20009 环：蓝图没有 20009 造物状态图（executeSkill 没地方执行，造物不会施放技能）");
    }
    if (byType[20007].length === 0) {
      warnings.push("造物链缺 20007 环：蓝图没有 20007 造物状态决策图（复杂造物「特化配置」里无图可选，不选 = 客户端 f8=0）");
    }
  }
}

const HERE = dirname(fileURLToPath(import.meta.url));
export const CONTRACT_SCHEMA_PATH = resolve(HERE, "../../contracts/qianxing-blueprint.schema.json");
const MAX_STRUCTURAL_ERRORS = 200;

export function contractSchemaPath() {
  return CONTRACT_SCHEMA_PATH;
}

export function loadContractSchema(schemaPath = CONTRACT_SCHEMA_PATH) {
  if (!existsSync(schemaPath)) {
    throw new Error("蓝图 schema 不存在：" + schemaPath);
  }
  const schema = JSON.parse(readFileSync(schemaPath, "utf8"));
  return { schema, path: schemaPath };
}

// ---------- 最小 JSON Schema 校验器（支持本契约用到的全部关键字） ----------

function typeName(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function matchesType(value, type) {
  if (Array.isArray(type)) return type.some((item) => matchesType(value, item));
  if (type === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
  if (type === "array") return Array.isArray(value);
  if (type === "integer") return typeof value === "number" && Number.isInteger(value);
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "string") return typeof value === "string";
  if (type === "boolean") return typeof value === "boolean";
  if (type === "null") return value === null;
  return true;
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (typeof a !== "object") return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function resolvePointer(root, ref) {
  if (typeof ref !== "string" || !ref.startsWith("#/")) {
    throw new Error("不支持的 $ref：" + ref);
  }
  const parts = ref.slice(2).split("/").map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  let node = root;
  for (const part of parts) {
    if (node === null || typeof node !== "object" || !(part in node)) {
      throw new Error("无法解析 $ref：" + ref);
    }
    node = node[part];
  }
  return node;
}

// 结构校验：返回 string[]（形如 /scenes/0/entities/1/id: 缺少必填字段）
export function validateAgainstSchema(value, schema, options = {}) {
  const errors = [];
  const maxErrors = Number.isInteger(options.maxErrors) ? options.maxErrors : MAX_STRUCTURAL_ERRORS;
  const root = schema;
  const push = (path, message) => {
    if (errors.length >= maxErrors) return;
    const location = path === "" ? "(root)" : path;
    errors.push(location + ": " + message);
  };

  function check(node, def, path) {
    if (!def || typeof def !== "object" || errors.length >= maxErrors) return;
    if (def.$ref) {
      check(node, resolvePointer(root, def.$ref), path);
      return;
    }
    if (Object.prototype.hasOwnProperty.call(def, "const") && !deepEqual(node, def.const)) {
      push(path, "必须为常量 " + JSON.stringify(def.const));
    }
    if (Array.isArray(def.enum) && !def.enum.some((item) => deepEqual(node, item))) {
      push(path, "必须是枚举值之一：" + def.enum.map((item) => JSON.stringify(item)).join(" / "));
    }
    if (def.type !== undefined && !matchesType(node, def.type)) {
      push(path, "类型应为 " + (Array.isArray(def.type) ? def.type.join("|") : def.type) + "（实际 " + typeName(node) + "）");
      return;
    }
    if (typeof node === "string") {
      if (Number.isInteger(def.minLength) && node.length < def.minLength) push(path, "字符串长度至少 " + def.minLength);
      if (Number.isInteger(def.maxLength) && node.length > def.maxLength) push(path, "字符串长度最多 " + def.maxLength);
      if (typeof def.pattern === "string" && !new RegExp(def.pattern).test(node)) push(path, "字符串不匹配模式 " + def.pattern);
    }
    if (typeof node === "number") {
      if (typeof def.minimum === "number" && node < def.minimum) push(path, "数值不得小于 " + def.minimum);
      if (typeof def.maximum === "number" && node > def.maximum) push(path, "数值不得大于 " + def.maximum);
      if (typeof def.exclusiveMinimum === "number" && node <= def.exclusiveMinimum) push(path, "数值必须大于 " + def.exclusiveMinimum);
      if (typeof def.exclusiveMaximum === "number" && node >= def.exclusiveMaximum) push(path, "数值必须小于 " + def.exclusiveMaximum);
    }
    if (Array.isArray(node)) {
      if (Number.isInteger(def.minItems) && node.length < def.minItems) push(path, "数组至少 " + def.minItems + " 项");
      if (Number.isInteger(def.maxItems) && node.length > def.maxItems) push(path, "数组最多 " + def.maxItems + " 项");
      if (Array.isArray(def.items)) {
        def.items.forEach((itemSchema, index) => {
          if (index < node.length) check(node[index], itemSchema, path + "/" + index);
        });
      } else if (def.items && typeof def.items === "object") {
        node.forEach((item, index) => check(item, def.items, path + "/" + index));
      }
    }
    if (node !== null && typeof node === "object" && !Array.isArray(node)) {
      for (const required of def.required ?? []) {
        if (!Object.prototype.hasOwnProperty.call(node, required)) push(path + "/" + required, "缺少必填字段");
      }
      const properties = def.properties ?? {};
      for (const [key, propertySchema] of Object.entries(properties)) {
        if (Object.prototype.hasOwnProperty.call(node, key)) check(node[key], propertySchema, path + "/" + key);
      }
      if (def.additionalProperties === false) {
        for (const key of Object.keys(node)) {
          if (!Object.prototype.hasOwnProperty.call(properties, key)) push(path + "/" + key, "不允许的额外字段");
        }
      } else if (def.additionalProperties && typeof def.additionalProperties === "object") {
        for (const key of Object.keys(node)) {
          if (!Object.prototype.hasOwnProperty.call(properties, key)) check(node[key], def.additionalProperties, path + "/" + key);
        }
      }
    }
  }

  check(value, root, "");
  return errors;
}

// ---------- 域校验 ----------

function flattenControls(panels) {
  const rows = [];
  for (const panel of Array.isArray(panels) ? panels : []) {
    const controls = [];
    collectControls(panel?.controls, controls);
    for (const control of controls) rows.push({ panel, control });
  }
  return rows;
}

function duplicateIds(list, getter, label, errors) {
  const seen = new Set();
  for (let index = 0; index < list.length; index += 1) {
    const id = getter(list[index], index);
    if (id === undefined || id === null || id === "") continue;
    if (seen.has(id)) errors.push("重复 id：" + label + " " + JSON.stringify(id));
    else seen.add(id);
  }
}

function collectIdSet(list, getter) {
  const set = new Set();
  for (let index = 0; index < list.length; index += 1) {
    const id = getter(list[index], index);
    if (id !== undefined && id !== null) set.add(id);
  }
  return set;
}

// ---------- 覆盖 ----------

export function validateCoverage(coverage, errors = [], warnings = []) {
  if (!coverage || typeof coverage !== "object") return { errors, warnings };
  const supported = Array.isArray(coverage.supported) ? coverage.supported : [];
  const approximated = Array.isArray(coverage.approximated) ? coverage.approximated : [];
  const unsupported = Array.isArray(coverage.unsupported) ? coverage.unsupported : [];
  const seen = new Set();
  const checkFeature = (feature) => {
    if (typeof feature === "string" && seen.has(feature)) errors.push("覆盖：特性 " + feature + " 出现在多个覆盖桶");
    if (typeof feature === "string") seen.add(feature);
  };
  for (const feature of supported) {
    if (!isNonEmptyString(feature)) errors.push("覆盖：supported 项必须是非空字符串");
    else checkFeature(feature);
  }
  for (const item of approximated) {
    if (!isNonEmptyString(item?.feature)) errors.push("覆盖：approximated 项缺少 feature");
    else checkFeature(item.feature);
    if (!isNonEmptyString(item?.from)) errors.push("覆盖：approximated[" + item?.feature + "].from 缺失");
    if (!isNonEmptyString(item?.to)) errors.push("覆盖：approximated[" + item?.feature + "].to 缺失");
  }
  for (const item of unsupported) {
    if (!isNonEmptyString(item?.feature)) errors.push("覆盖：unsupported 项缺少 feature");
    else checkFeature(item.feature);
    if (!isNonEmptyString(item?.reason)) errors.push("覆盖：unsupported[" + item?.feature + "].reason 缺失");
  }
  const computed = scoreCoverage({ supported, approximated, unsupported });
  if (typeof coverage.score === "number" && computed.considered > 0) {
    if (Math.abs(coverage.score - computed.score) > 0.05) {
      errors.push("覆盖：score=" + coverage.score + " 与重算值 " + computed.score + " 不一致（supported 1 / approximated 0.6 / unsupported 0）");
    }
  }
  const featureKeys = new Set(FEATURES.map((feature) => feature.key));
  for (const feature of seen) {
    if (!featureKeys.has(feature)) warnings.push("覆盖：特性 " + feature + " 不在 FEATURES 目录（适配层新增特性时请同步 coverage.mjs）");
  }
  return { errors, warnings, computed };
}

// ---------- 主校验 ----------

function normalizeKnowledgeOptions(options) {
  return {
    knowledge: options.knowledge,
    knowledgeDir: options.knowledgeDir,
  };
}

export function validateDomain(blueprint, options = {}) {
  const errors = [];
  const warnings = [];
  const knowledge = options.knowledgeResolved ?? loadKnowledge(normalizeKnowledgeOptions(options));
  const controlsAllowed = new Set([...knownControlTypes(knowledge), CLIENT_CONTROL_BASE]);
  const graphKinds = new Set(knownGraphKinds(knowledge).map((kind) => normalizeGraphKind(kind)));
  const nodeIdentifiers = knownNodeIdentifiers(knowledge);
  const componentNames = knownComponentNames(knowledge);
  const apiTokens = knownClientApiTokens(knowledge);
  const thresholds = knowledgeThresholds(knowledge);
  const knowledgeOn = knowledge.available;
  if (!knowledgeOn) {
    warnings.push("知识库不可用：能力/节点/控件存在性校验已降级为容忍模式（补齐 qianxing/knowledge/ 后重跑 validate）");
  }

  const scenes = Array.isArray(blueprint.scenes) ? blueprint.scenes : [];
  const templates = Array.isArray(blueprint.templates) ? blueprint.templates : [];
  const nodeGraphs = Array.isArray(blueprint.nodeGraphs) ? blueprint.nodeGraphs : [];
  const panels = Array.isArray(blueprint.ui) ? blueprint.ui : [];
  const combat = blueprint.combat && typeof blueprint.combat === "object" ? blueprint.combat : {};
  const content = blueprint.content && typeof blueprint.content === "object" ? blueprint.content : {};
  const entities = [];
  for (const scene of scenes) {
    for (const entity of Array.isArray(scene?.entities) ? scene.entities : []) entities.push(entity);
  }

  // 1) id 唯一性
  duplicateIds(scenes, (scene) => scene?.id, "scenes", errors);
  duplicateIds(templates, (template) => template?.id, "templates", errors);
  duplicateIds(nodeGraphs, (graph) => graph?.id, "nodeGraphs", errors);
  duplicateIds(panels, (panel) => panel?.id, "ui", errors);
  duplicateIds(Array.isArray(combat.factions) ? combat.factions : [], (item) => item?.id, "combat.factions", errors);
  duplicateIds(Array.isArray(combat.abilities) ? combat.abilities : [], (item) => item?.id, "combat.abilities", errors);
  duplicateIds(Array.isArray(combat.unitStates) ? combat.unitStates : [], (item) => item?.id, "combat.unitStates", errors);
  duplicateIds(Array.isArray(combat.skills) ? combat.skills : [], (item) => item?.id, "combat.skills", errors);
  duplicateIds(Array.isArray(combat.classes) ? combat.classes : [], (item) => item?.id, "combat.classes", errors);
  duplicateIds(Array.isArray(content.items) ? content.items : [], (item) => item?.id, "content.items", errors);
  duplicateIds(Array.isArray(content.quests) ? content.quests : [], (item) => item?.id, "content.quests", errors);
  duplicateIds(Array.isArray(content.achievements) ? content.achievements : [], (item) => item?.id, "content.achievements", errors);
  duplicateIds(Array.isArray(content.localization) ? content.localization : [], (item) => item?.key, "content.localization", errors);
  duplicateIds(Array.isArray(content.story) ? content.story : [], (item) => item?.id, "content.story", errors);
  duplicateIds(entities, (entity) => entity?.id, "scene.entities", errors);
  const controlRows = flattenControls(panels);
  duplicateIds(controlRows.map((row) => row.control), (control) => control?.id, "ui.controls", errors);

  // 2) 引用解析
  const templateIds = collectIdSet(templates, (template) => template?.id);
  const graphIds = collectIdSet(nodeGraphs, (graph) => graph?.id);
  const entityIds = collectIdSet(entities, (entity) => entity?.id);
  const unitStateIds = collectIdSet(Array.isArray(combat.unitStates) ? combat.unitStates : [], (item) => item?.id);
  const skillIds = collectIdSet(Array.isArray(combat.skills) ? combat.skills : [], (item) => item?.id);
  const classIds = collectIdSet(Array.isArray(combat.classes) ? combat.classes : [], (item) => item?.id);
  const ref = (value, set, label, path, level = "error") => {
    if (value === undefined || value === null || value === "") return;
    if (!set.has(value)) {
      const message = path + " 引用的 " + label + " 不存在：" + JSON.stringify(value);
      if (level === "error") errors.push(message);
      else warnings.push(message);
    }
  };
  for (const scene of scenes) {
    for (const entity of Array.isArray(scene?.entities) ? scene.entities : []) {
      ref(entity?.templateRef, templateIds, "实体模板", "/scenes/" + scene.id + "/entities/" + (entity.id ?? "?") + "/templateRef");
      for (const graphId of Array.isArray(entity?.nodeGraphIds) ? entity.nodeGraphIds : []) {
        ref(graphId, graphIds, "节点图", "/scenes/" + scene.id + "/entities/" + (entity.id ?? "?") + "/nodeGraphIds");
      }
      for (const component of Array.isArray(entity?.components) ? entity.components : []) {
        if (knowledgeOn && componentNames.size > 0 && isNonEmptyString(component?.type) && !componentNames.has(component.type)) {
          warnings.push("组件存在性：实体 " + (entity.id ?? "?") + " 的组件 " + JSON.stringify(component.type) + " 不在知识库组件目录（可能是自定义/近似命名）");
        }
      }
    }
    for (const graphId of Array.isArray(scene?.nodeGraphIds) ? scene.nodeGraphIds : []) {
      ref(graphId, graphIds, "节点图", "/scenes/" + scene.id + "/nodeGraphIds");
    }
  }
  for (const template of templates) {
    for (const graphId of Array.isArray(template?.nodeGraphIds) ? template.nodeGraphIds : []) {
      ref(graphId, graphIds, "节点图", "/templates/" + template.id + "/nodeGraphIds");
    }
  }
  const logicTemplateIds = new Set(Object.keys(LOGIC_TEMPLATES));
  for (const graph of nodeGraphs) {
    const label = "/nodeGraphs/" + graph.id;
    for (const graphId of Array.isArray(graph?.host?.entityRef) ? [] : []) {
      ref(graphId, graphIds, "节点图", label);
    }
    const hostEntity = graph?.host?.entityRef;
    if (hostEntity !== undefined) {
      if (!entityIds.has(hostEntity) && !templateIds.has(hostEntity)) errors.push(label + "/host/entityRef 引用的实体/模板不存在：" + JSON.stringify(hostEntity));
    }
    ref(graph?.host?.unitStateRef, unitStateIds, "单位状态", label + "/host/unitStateRef");
    ref(graph?.host?.skillRef, skillIds, "技能", label + "/host/skillRef");
    if (graph?.host?.classRef !== undefined) ref(graph.host.classRef, classIds, "职业", label + "/host/classRef", "warning");
    if (graph?.templateRef !== undefined) {
      if (!logicTemplateIds.has(graph.templateRef)) {
        warnings.push(label + "/templateRef 指向未知逻辑模板：" + JSON.stringify(graph.templateRef) + "（generate 新增模板时请同步 adapt/map.mjs LOGIC_TEMPLATES）");
      }
    }
    if (knowledgeOn && graphKinds.size > 0 && isNonEmptyString(graph?.kind) && !graphKinds.has(normalizeGraphKind(graph.kind))) {
      errors.push(label + "/kind 不在节点图挂载类型目录：" + JSON.stringify(graph.kind));
    }
    // 节点/连接骨架校验
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    const connections = Array.isArray(graph?.connections) ? graph.connections : [];
    const nodeKeys = new Set();
    for (const node of nodes) {
      if (!isNonEmptyString(node?.key)) errors.push(label + "/nodes 存在缺少 key 的节点");
      if (!isNonEmptyString(node?.identifier)) errors.push(label + "/nodes 存在缺少 identifier 的节点");
      if (isNonEmptyString(node?.key)) {
        if (nodeKeys.has(node.key)) errors.push(label + "/nodes 节点 key 重复：" + node.key);
        else nodeKeys.add(node.key);
        if (knowledgeOn && nodeIdentifiers.size > 0 && isNonEmptyString(node.identifier) && !nodeIdentifiers.has(node.identifier)) {
          errors.push(label + "/nodes 节点标识符不在知识库节点目录：" + JSON.stringify(node.identifier));
        }
      }
    }
    connections.forEach((connection, index) => {
      const from = connection?.from?.node;
      const to = connection?.to?.node;
      if (from !== undefined && !nodeKeys.has(from)) errors.push(label + "/connections/" + index + " 起点节点不存在：" + JSON.stringify(from));
      if (to !== undefined && !nodeKeys.has(to)) errors.push(label + "/connections/" + index + " 终点节点不存在：" + JSON.stringify(to));
    });
  }
  // 技能执行链静态对号（模板↔图类型、槽位枚举、配置 ID 引用、实例变量读写）
  checkSkillChain(blueprint, errors, warnings);
  for (const skill of Array.isArray(combat.skills) ? combat.skills : []) {
    ref(skill?.nodeGraphId, graphIds, "节点图", "/combat/skills/" + skill.id + "/nodeGraphId");
    if (isNonEmptyString(skill?.ownerType) && !SKILL_OWNER_TYPES.includes(skill.ownerType)) {
      errors.push("/combat/skills/" + skill.id + "/ownerType 不在枚举：" + JSON.stringify(skill.ownerType));
    }
  }
  for (const unitState of Array.isArray(combat.unitStates) ? combat.unitStates : []) {
    ref(unitState?.nodeGraphId, graphIds, "节点图", "/combat/unitStates/" + unitState.id + "/nodeGraphId");
  }
  for (const ability of Array.isArray(combat.abilities) ? combat.abilities : []) {
    if (isNonEmptyString(ability?.kind) && !ABILITY_KINDS.includes(ability.kind)) {
      errors.push("/combat/abilities/" + ability.id + "/kind 不在枚举：" + JSON.stringify(ability.kind));
    }
  }
  for (const faction of Array.isArray(combat.factions) ? combat.factions : []) {
    for (const relation of Array.isArray(faction?.relations) ? faction.relations : []) {
      if (!isNonEmptyString(relation?.target)) errors.push("/combat/factions/" + faction.id + "/relations 缺少 target");
      else if (!(Array.isArray(combat.factions) ? combat.factions : []).some((item) => item?.id === relation.target)) {
        errors.push("/combat/factions/" + faction.id + "/relations 引用的阵营不存在：" + JSON.stringify(relation.target));
      }
    }
  }

  // 3) 客户端控件合法性
  const interactTypes = new Set(["ClientUIPresetButtonControl", "ClientUICursorEventAreaControl", "ClientUIGridScrollerControl", "ClientUITextWindowControl"]);
  for (const panel of panels) {
    const label = "/ui/" + panel?.id;
    if (isNonEmptyString(panel?.surface) && !SURFACES.includes(panel.surface)) {
      errors.push(label + "/surface 不在放置面枚举：" + JSON.stringify(panel.surface));
    }
    const controls = [];
    collectControls(panel?.controls, controls);
    if (controls.length > 0 && controls[0]?.type !== CLIENT_CONTROL_ROOT) {
      warnings.push(label + "：控件树根节点不是 ClientUIContainerControl（官方要求客户端控件在客户端控件容器内生效）");
    }
    let hasInteractive = false;
    for (const control of controls) {
      if (isNonEmptyString(control?.type) && !controlsAllowed.has(control.type)) {
        errors.push(label + "/controls/" + control.id + " 控件类型不合法：" + JSON.stringify(control.type) + "（合法：" + [...controlsAllowed].join("/") + "）");
      }
      if (isNonEmptyString(control?.type) && interactTypes.has(control.type)) hasInteractive = true;
      // FN-001（真机事故）：文本框框高 < 1.45*字号+4 时整行静默不绘制。静态能算出来的先在 build 前拦住。
      if (control?.type === "ClientUITextBoxControl") {
        const fontSize = Number(control?.props?.fontSize);
        const height = Number(control?.props?.size?.y);
        if (Number.isFinite(fontSize) && fontSize > 0 && Number.isFinite(height) && height > 0) {
          const minHeight = fontSize * 1.45 + 4;
          if (height + 0.001 < minHeight) {
            errors.push(label + "/controls/" + control.id + "：文本框框高 " + height + " < 字号 " + fontSize + " 的最小可见高 " + minHeight.toFixed(1) + "（真机整行不绘制；判据 FN-001，见 docs/QIANXING-LUA.md）");
          }
        }
      }
    }
    if (controls.length > 0 && panel?.clientScript === undefined) {
      warnings.push(label + "：包含客户端控件但未声明 clientScript，运行时无脚本逻辑");
    }
    if (hasInteractive && panel?.clientScript === undefined) {
      warnings.push(label + "：含交互类控件（按钮/光标/网格/文本视窗）但没有客户端脚本，交互不会生效");
    }
    const script = panel?.clientScript;
    if (script !== undefined && script !== null && typeof script === "object") {
      if (!isNonEmptyString(script.path) || !script.path.endsWith(".lua")) {
        errors.push(label + "/clientScript/path 必须是 .lua 相对路径");
      }
      for (const hook of Array.isArray(script.hooks) ? script.hooks : []) {
        if (!CLIENT_LIFECYCLE.includes(hook)) {
          errors.push(label + "/clientScript/hooks 含非官方生命周期函数：" + JSON.stringify(hook) + "（官方：" + CLIENT_LIFECYCLE.join("/") + "）");
        }
      }
      if (isNonEmptyString(script.entry) && !CLIENT_LIFECYCLE.includes(script.entry)) {
        errors.push(label + "/clientScript/entry 必须是官方生命周期函数：" + JSON.stringify(script.entry));
      }
      for (const token of Array.isArray(script.requires) ? script.requires : []) {
        if (!apiTokens.has(token)) {
          warnings.push(label + "/clientScript/requires 含未收录客户端 API：" + JSON.stringify(token) + "（知识库可能不全，人工复核）");
        }
      }
    }
    const indexIds = panel?.indexIds && typeof panel.indexIds === "object" ? panel.indexIds : {};
    const controlIds = new Set(controls.map((control) => control?.id).filter(isNonEmptyString));
    for (const [key, value] of Object.entries(indexIds)) {
      if (!controlIds.has(key)) errors.push(label + "/indexIds 引用了不存在的控件 id：" + JSON.stringify(key));
      if (value === null || typeof value !== "object") {
        errors.push(label + "/indexIds/" + key + " 必须是对象（应含 prefabIndex）");
      } else if (value.prefabIndex === null && options.strict) {
        warnings.push(label + "/indexIds/" + key + "/prefabIndex 未回填（编辑器内分配控件模板索引）");
      } else if (value.prefabIndex !== null && value.prefabIndex !== undefined && !Number.isInteger(value.prefabIndex)) {
        errors.push(label + "/indexIds/" + key + "/prefabIndex 必须是整数或 null");
      }
    }
    const bridge = panel?.bridge;
    if (bridge && typeof bridge === "object") {
      for (const direction of ["scriptToServer", "serverToScript"]) {
        const entries = Array.isArray(bridge[direction]) ? bridge[direction] : [];
        entries.forEach((entry, index) => {
          if (!isNonEmptyString(entry?.signal)) errors.push(label + "/bridge/" + direction + "/" + index + " 缺少 signal");
          if (entry?.graphRef !== undefined) ref(entry.graphRef, graphIds, "节点图", label + "/bridge/" + direction + "/" + index + "/graphRef");
        });
      }
    }
  }

  // 4) 限制
  const target = blueprint.target && typeof blueprint.target === "object" ? blueprint.target : {};
  if (isNonEmptyString(target.mode)) {
    const limitInfo = knownPlayerLimit(knowledge, target.mode);
    if (typeof target.players === "number" && target.players > limitInfo.limit) {
      errors.push("/target/players 超限：" + target.mode + " 最多 " + limitInfo.limit + " 名玩家（doc " + limitInfo.doc + "）");
    }
  }
  const limitEstimates = blueprint.limits?.estimates && typeof blueprint.limits.estimates === "object" ? blueprint.limits.estimates : {};
  const actualCounts = {
    entityCount: entities.length,
    uiControlCount: controlRows.length,
    nodeGraphCount: nodeGraphs.length,
  };
  for (const [key, value] of Object.entries(actualCounts)) {
    if (typeof limitEstimates[key] === "number" && limitEstimates[key] !== value) {
      warnings.push("/limits/estimates/" + key + "=" + limitEstimates[key] + " 与内容实际计数 " + value + " 不一致（可能是手工编辑后的陈旧估算）");
    }
  }
  if (thresholds) {
    const values = {
      entityCount: entities.length,
      uiControlCount: controlRows.length,
      nodeGraphCount: nodeGraphs.length,
      loadScore: Number(limitEstimates.loadScore),
    };
    for (const [metric, limit] of Object.entries(thresholds)) {
      if (typeof limit !== "number" || typeof values[metric] !== "number" || Number.isNaN(values[metric])) continue;
      if (values[metric] > limit) errors.push("/limits 超限：" + metric + "=" + values[metric] + " 超过知识库阈值 " + limit);
    }
  }
  for (const rule of Array.isArray(blueprint.limits?.checkedRules) ? blueprint.limits.checkedRules : []) {
    if (rule?.pass === false) errors.push("/limits/checkedRules 未通过：" + (rule.code ?? "?") + "（" + (rule.detail ?? "无详情") + "）");
  }

  // 5) 覆盖
  validateCoverage(blueprint.coverage, errors, warnings);

  // 6) 资产枚举
  for (const asset of Array.isArray(blueprint.assets) ? blueprint.assets : []) {
    if (isNonEmptyString(asset?.kind) && !ASSET_KINDS.includes(asset.kind)) errors.push("/assets/" + asset.id + "/kind 不在枚举：" + JSON.stringify(asset.kind));
    if (isNonEmptyString(asset?.status) && !ASSET_STATUSES.includes(asset.status)) errors.push("/assets/" + asset.id + "/status 不在枚举：" + JSON.stringify(asset.status));
  }

  // 7) adapt 审计块（可选）
  const adapt = blueprint.adapt;
  if (adapt !== undefined && adapt !== null && typeof adapt === "object") {
    if (adapt.contractVersion !== undefined && !isNonEmptyString(adapt.contractVersion)) errors.push("/adapt/contractVersion 必须是非空字符串");
    for (const feature of Array.isArray(adapt.features) ? adapt.features : []) {
      if (!isNonEmptyString(feature?.feature)) errors.push("/adapt/features 存在缺少 feature 的项");
      if (isNonEmptyString(feature?.status) && !["supported", "approximated", "unsupported"].includes(feature.status)) {
        errors.push("/adapt/features 状态不合法：" + JSON.stringify(feature.status));
      }
    }
  }

  // 8) 节点图挂载口径（M5 / ADR-0005）：服务端实体图必须有宿主；客户端图不得挂实体
  validateMountLaw(blueprint, errors, warnings);

  return { errors, warnings, knowledge: { available: knowledgeOn, missing: knowledge.missing ?? [] } };
}

function validateMountLaw(blueprint, errors, warnings) {
  const graphs = Array.isArray(blueprint?.nodeGraphs) ? blueprint.nodeGraphs : [];
  if (graphs.length === 0) return;
  const explicit = Array.isArray(blueprint?.wiring?.graphMounts) ? blueprint.wiring.graphMounts : [];
  const graphRef = (graph, index) => String(graph?.id ?? graph?.name ?? "graph-" + (index + 1));
  const hostOf = (graph, index) => {
    const ref = graphRef(graph, index);
    const mount = explicit.find((item) => String(item?.graphRef ?? "") === ref);
    return (mount && mount.host) || graph?.host || {};
  };
  graphs.forEach((graph, index) => {
    const ref = graphRef(graph, index);
    const kind = String(graph?.kind ?? "");
    const side = String(graph?.side ?? "server");
    const execution = String(graph?.executionChannel ?? "");
    const host = hostOf(graph, index);
    const hostKind = String(host?.kind ?? "");
    const entityHostKinds = ["entity", "level", "player", "def"];
    const nonEntity = side === "client" ? execution !== "entity-mount" : false;
    if (nonEntity || kind.includes("技能") || kind.includes("状态")) {
      if (entityHostKinds.includes(hostKind)) {
        errors.push("/nodeGraphs/" + ref + "：客户端/技能图不能挂实体（执行通道=技能配置/单位状态），host.kind=" + hostKind);
      }
      return;
    }
    if (!host || Object.keys(host).length === 0) {
      errors.push("/nodeGraphs/" + ref + "：服务端实体图没有宿主（挂载第一定律：注入≠生效）；补 host 或 wiring.graphMounts");
      return;
    }
    if (String(host.layer ?? "entity") === "def" && !graph?.acknowledgeNonExecuting) {
      errors.push("/nodeGraphs/" + ref + "：layer=def 只改模板、场景不执行；确为运行时模板请显式 acknowledgeNonExecuting=true");
    }
    if (host.entityRef && !Number.isInteger(Number(host.entityId))) {
      const entities = Array.isArray(blueprint?.world?.entities) ? blueprint.world.entities : [];
      const hit = entities.find((entity) => entity && (entity.id === host.entityRef || entity.ref === host.entityRef));
      if (!hit || !Number.isInteger(Number(hit.entityId))) {
        warnings.push("/nodeGraphs/" + ref + "：entityRef=" + host.entityRef + " 暂未解析到真实 entityId；plan 会以 ENTITY_NOT_BOUND 阻断，建图后回填");
      }
    }
  });
  for (const item of explicit) {
    const ref = String(item?.graphRef ?? "");
    if (!graphs.some((graph, index) => graphRef(graph, index) === ref)) {
      errors.push("/wiring/graphMounts：" + ref + " 不在 nodeGraphs 里");
    }
  }
}

export function validateBlueprint(blueprint, options = {}) {
  const errors = [];
  const warnings = [];
  try {
    if (!blueprint || typeof blueprint !== "object" || Array.isArray(blueprint)) {
      return { ok: false, errors: ["蓝图必须是对象（实际：" + typeName(blueprint) + "）"], warnings };
    }
    let schema = options.schema;
    if (!schema) {
      try {
        schema = loadContractSchema(options.schemaPath).schema;
      } catch (error) {
        return { ok: false, errors: ["无法加载蓝图 schema：" + error.message], warnings };
      }
    }
    const structural = validateAgainstSchema(blueprint, schema, { maxErrors: options.maxErrors });
    errors.push(...structural);
    if (blueprint.schemaVersion !== SCHEMA_VERSION) {
      errors.push("/schemaVersion 必须为 " + SCHEMA_VERSION + "（契约 v" + CONTRACT_VERSION + "）");
    }
    const knowledgeResolved = loadKnowledge(normalizeKnowledgeOptions(options));
    const domain = validateDomain(blueprint, { ...options, knowledgeResolved });
    errors.push(...domain.errors);
    warnings.push(...domain.warnings);
    if (knowledgeResolved.warnings) warnings.push(...knowledgeResolved.warnings);
    const deduped = [...new Set(errors)];
    const dedupedWarnings = [...new Set(warnings)].filter((warning) => !deduped.includes(warning));
    return {
      ok: deduped.length === 0,
      errors: deduped,
      warnings: dedupedWarnings,
      meta: {
        schema: options.schemaPath ?? CONTRACT_SCHEMA_PATH,
        contractVersion: CONTRACT_VERSION,
        knowledgeAvailable: knowledgeResolved.available,
        coerce: false,
        structuralErrors: structural.length,
      },
    };
  } catch (error) {
    return {
      ok: false,
      errors: errors.concat(["validate 内部错误：" + (error && error.message ? error.message : String(error))]),
      warnings,
    };
  }
}

export { CONTRACT_VERSION, SCHEMA_VERSION, scoreCoverage, CLIENT_LIFECYCLE, LEGAL_CLIENT_CONTROL_TYPES };

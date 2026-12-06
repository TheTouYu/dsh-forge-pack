// qianxing/generate/logic-client.mjs — 客户端节点图编译（g.characterSkill / g.characterControlSkill / g.creation*）
//
// 实测依据（2026-12-04，宿主 4b2e262d）：
// - 入口节点 Others.Port_Client.Graph_Start → `.on(<事件>, (_evt, f) => ...)`；
//   事件名由图类型决定：20002/20008/20010 是 "start"；20009/20007 是「按顺序唯一执行」
//   引脚 start1..start10（宿主 core.ts:2904/3030 注释），第一个行为固定 start1。
// - 旧的 g.client() 已从宿主删除；当前 API 是 g.characterSkill / g.characterControlSkill /
//   g.creationSkill / g.creationStatus / g.creationStatusDecision / g.boolFilter / g.intFilter；
// - Notify_Server 在 character_control_skill 里不可用（宿主报 client method not available），
//   跨端通信用 f.sendSignalToServerNodeGraph("<信号名>", ...params)；
// - 客户端图编译同样要地图信号注册表：计划必须用含 inject.mapId 的 gsts.config.ts --noinject。
//
// 造物链方法可用性（宿主 src/definitions/client_method_modes.ts）：
//   creation_skill(20008)         → sendSignalToServerNodeGraph（没有 executeSkill/switch）
//   creation_status(20009)        → executeSkill（没有 switch/sendSignal）
//   creation_status_decision(20007) → switchToSelfExecutionStatus（没有 executeSkill/sendSignal）
// 编译器按图类型 fail closed：编出宿主 tsc 不认的产物比 KNOWLEDGE_GAP 更难排查。
import { clientGraphEventOf, clientGraphIdOf, clientGraphKindOf } from "../client-graph-kinds.mjs";
import {
  CREATION_AUTONOMY_DEFAULT_INDEX,
  CREATION_SKILL_DEFAULT_INDEX,
  RUNTIME_NODE_IDS,
  positiveIntegerOf,
} from "../runtime-nodes.mjs";

const CLIENT_ID = {
  GRAPH_START: "Others.Port_Client.Graph_Start",
  SEND_TO_SERVER: "Execution.Signal_Client.Send_To_Server",
  SET_LOCAL: "Execution.General_Client.Set_Local",
  // 造物链两个客户端行为节点（宿主 client_nodes.ts:28882 / 35496）
  EXECUTE_CREATION_SKILL: RUNTIME_NODE_IDS.EXECUTE_CREATION_SKILL,
  SWITCH_SELF_EXECUTION_STATUS: RUNTIME_NODE_IDS.SWITCH_SELF_EXECUTION_STATUS,
};

const SUPPORTED_LABEL = "角色操控技能 20010 / 角色技能 20002 / 造物技能 20008 / 造物状态 20009 / 造物状态决策 20007";
// 发信号方法只在角色技能/角色操控技能/造物技能三种图里可用（client_method_modes.ts 三段）
const SEND_SIGNAL_TYPES = new Set([20002, 20010, 20008]);

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function asArray(value) {
  return Array.isArray(value) ? value : [];
}
function asString(value, fallback = "") {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return fallback;
  return String(value);
}
function quote(value) {
  return JSON.stringify(String(value));
}
function firstDefined(source, keys) {
  const obj = asObject(source);
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  return undefined;
}
function slugOf(graph, index) {
  const raw = asString(graph.id) || asString(graph.name) || "client-" + (index + 1);
  const slug = raw.replace(/[^A-Za-z0-9_]/g, "_").replace(/^_+/, "");
  return "client_" + (slug || "graph");
}
function fail(errors, node, message) {
  errors.push({
    code: "KNOWLEDGE_GAP",
    identifier: asString(node && node.identifier),
    nodeKey: asString(node && node.key),
    message,
  });
}

function parseBoolPin(raw) {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw === 0 ? false : raw === 1 ? true : null;
  if (typeof raw === "string") {
    const text = raw.trim().toLowerCase();
    if (["true", "1", "是", "yes", "开"].includes(text)) return true;
    if (["false", "0", "否", "no", "关"].includes(text)) return false;
  }
  return null;
}

/** 是否执行：缺省 true；显式非法值 fail closed（不静默当 false/true）。 */
function readExecutePin(node, errors, label) {
  const raw = firstDefined(node.pinValues, ["是否执行", "execute"]);
  if (raw === undefined || raw === null || asString(raw).trim() === "") return true;
  const parsed = parseBoolPin(raw);
  if (parsed === null) {
    fail(errors, node, label + "「是否执行」需为布尔：" + JSON.stringify(raw));
    return null;
  }
  return parsed;
}

/**
 * 正整数引脚：缺省返回 fallback（仅当 fallback 非 null）；required（fallback=null）时
 * 缺失与非法都 fail closed。返回值与写入生成行的数字是同一个 —— 不出现「文档缺省 1、代码写 0」。
 */
function readPositiveIndexPin(node, errors, keys, label, fallback) {
  const raw = firstDefined(node.pinValues, keys);
  if (raw === undefined || raw === null || asString(raw).trim() === "") {
    if (fallback !== null) return fallback;
    fail(errors, node, label + "缺失——必须显式给（不能猜，猜错 = 静默零 f22）");
    return null;
  }
  const parsed = positiveIntegerOf(raw);
  if (parsed === null) {
    fail(errors, node, label + "需为正整数：" + JSON.stringify(raw));
    return null;
  }
  return parsed;
}

/** 客户端字面量：int→bigint、float→number、str→引号、bool→true/false。 */
export function renderClientLiteral(raw, label, errors, node) {
  if (typeof raw === "bigint") return raw.toString() + "n";
  if (typeof raw === "number") return Number.isInteger(raw) ? raw + "n" : String(raw);
  if (typeof raw === "boolean") return raw ? "true" : "false";
  if (typeof raw === "string") {
    const text = raw.trim();
    if (/^-?[0-9]+$/.test(text)) return text + "n";
    if (/^-?[0-9]+\.[0-9]+$/.test(text)) return text;
    return quote(raw);
  }
  fail(errors, node, label + "类型不支持：" + JSON.stringify(raw));
  return null;
}

export function compileClientGraph(graph, index = 0) {
  const g = asObject(graph);
  const kind = clientGraphKindOf(g);
  const id = clientGraphIdOf(g, index);
  const name = asString(g.name) || asString(g.id) || "client-graph";
  const errors = [];
  if (!kind) {
    return {
      code: [],
      errors: [{
        code: "KNOWLEDGE_GAP",
        identifier: "",
        nodeKey: "",
        message: "客户端图类型未支持：" + (asString(g.kind) || "（空）") + "（已支持：" + SUPPORTED_LABEL + "）",
      }],
      warnings: [],
    };
  }
  const event = clientGraphEventOf(kind);
  const nodes = asArray(g.nodes);
  if (nodes.length === 0) {
    // 空图不生成 g.* 调用（避免宿主 IR 空图校验失败），但保留为 warning 而不是 error
    return { code: [], errors: [], warnings: ["客户端图没有节点，跳过生成（补 Graph_Start + 动作后再编译）"], clientType: kind.typeId };
  }
  const byKey = new Map();
  for (const node of nodes) {
    const key = asString(node.key) || asString(node.identifier) || "node";
    if (byKey.has(key)) errors.push({ code: "KNOWLEDGE_GAP", identifier: asString(node.identifier), nodeKey: key, message: "客户端图节点 key 重复" });
    byKey.set(key, node);
  }
  const flow = new Map();
  for (const connection of asArray(g.connections)) {
    if (asString(connection.kind) !== "flow") continue;
    const from = asString(asObject(connection.from).node);
    const to = asString(asObject(connection.to).node);
    if (from && to) flow.set(from, to);
  }
  const starts = nodes.filter((node) => asString(node.identifier) === CLIENT_ID.GRAPH_START);
  if (starts.length !== 1) {
    errors.push({ code: "KNOWLEDGE_GAP", identifier: CLIENT_ID.GRAPH_START, nodeKey: "", message: "客户端图需要且只能有一个「节点图开始」触发器（实际 " + starts.length + "）" });
    return { code: [], errors, warnings: [] };
  }
  const body = [];
  const push = (line) => body.push("    " + line);
  const visited = new Set();
  let current = asString(starts[0].key) || asString(starts[0].identifier);
  while (current) {
    if (visited.has(current)) {
      errors.push({ code: "KNOWLEDGE_GAP", identifier: "", nodeKey: current, message: "客户端图 flow 成环" });
      break;
    }
    visited.add(current);
    const node = byKey.get(current);
    if (!node) {
      errors.push({ code: "KNOWLEDGE_GAP", identifier: "", nodeKey: current, message: "客户端图 flow 指向不存在的节点" });
      break;
    }
    const identifier = asString(node.identifier);
    if (identifier === CLIENT_ID.SEND_TO_SERVER) {
      if (!SEND_SIGNAL_TYPES.has(kind.typeId)) {
        fail(errors, node, "向服务器节点图发送信号只存在于角色技能/角色操控技能/造物技能图（20002/20010/20008）；" + kind.typeId + " " + kind.api + " 没有该方法");
        break;
      }
      const signal = firstDefined(node.pinValues, ["信号名", "signalName", "signal", "信号"]);
      if (signal === undefined || asString(signal).trim() === "") {
        fail(errors, node, "向服务器发信号缺信号名");
        break;
      }
      const rawParams = firstDefined(node.pinValues, ["参数", "params", "参数值", "值", "values"]);
      const list = Array.isArray(rawParams) ? rawParams : rawParams === undefined ? [] : [rawParams];
      const rendered = list.map((value) => renderClientLiteral(value, "信号参数", errors, node));
      if (rendered.some((item) => item === null)) break;
      push("f.sendSignalToServerNodeGraph(" + quote(signal) + (rendered.length ? ", " + rendered.join(", ") : "") + ");");
    } else if (identifier === CLIENT_ID.SET_LOCAL) {
      const namePin = firstDefined(node.pinValues, ["变量名", "name", "variable"]);
      const valuePin = firstDefined(node.pinValues, ["变量值", "值", "value"]);
      if (namePin === undefined || valuePin === undefined) {
        fail(errors, node, "设置局部变量缺变量名或值");
        break;
      }
      const rendered = renderClientLiteral(valuePin, "局部变量值", errors, node);
      if (rendered === null) break;
      push("f.setLocalVariable(" + quote(namePin) + ", " + rendered + ");");
    } else if (identifier === CLIENT_ID.EXECUTE_CREATION_SKILL) {
      // 20009 造物状态图的行为节点：executeSkill(execute:bool, skillID:int)
      if (kind.typeId !== 20009) {
        fail(errors, node, "「执行技能」只用于 20009 造物状态图（当前 " + kind.typeId + " " + kind.api + "）");
        break;
      }
      const execute = readExecutePin(node, errors, "执行技能");
      if (execute === null) break;
      // 缺省 1 会写进生成行（f.executeSkill(true, 1n)），与校验器「必须 ≥1」不打架
      const skillIndex = readPositiveIndexPin(
        node,
        errors,
        ["技能序号", "技能序号ID", "skillIndex", "skillID", "skillId"],
        "技能序号（= 编辑器造物技能管理里的引用序号，≥1）",
        CREATION_SKILL_DEFAULT_INDEX,
      );
      if (skillIndex === null) break;
      push("f.executeSkill(" + (execute ? "true" : "false") + ", " + skillIndex + "n);");
    } else if (identifier === CLIENT_ID.SWITCH_SELF_EXECUTION_STATUS) {
      // 20007 造物状态决策图的行为节点：
      // switchToSelfExecutionStatus(execute:bool, statusNodeGraphConfigurationID:configId, autonomousLogicParameterID:int)
      // 状态节点图配置ID 是 20009 图 id，没有可信缺省 → REQUIRED，缺失即 KNOWLEDGE_GAP。
      if (kind.typeId !== 20007) {
        fail(errors, node, "「切换自身执行状态」只用于 20007 造物状态决策图（当前 " + kind.typeId + " " + kind.api + "）");
        break;
      }
      const execute = readExecutePin(node, errors, "切换自身执行状态");
      if (execute === null) break;
      const statusConfigId = readPositiveIndexPin(
        node,
        errors,
        ["状态节点图配置ID", "状态节点图配置Id", "状态图配置ID", "statusNodeGraphConfigurationID", "statusGraphId"],
        "状态节点图配置ID（必须 = 同蓝图 20009 造物状态图的 numericId）",
        null,
      );
      if (statusConfigId === null) break;
      const autonomyIndex = readPositiveIndexPin(
        node,
        errors,
        ["自主逻辑参数序号", "自主逻辑参数ID", "autonomousLogicParameterID", "autonomyIndex"],
        "自主逻辑参数序号",
        CREATION_AUTONOMY_DEFAULT_INDEX,
      );
      if (autonomyIndex === null) break;
      push("f.switchToSelfExecutionStatus(" + (execute ? "true" : "false") + ", configId(" + statusConfigId + "n), " + autonomyIndex + "n);");
    } else if (identifier !== CLIENT_ID.GRAPH_START) {
      fail(errors, node, "客户端图节点未支持：" + identifier);
      break;
    }
    current = flow.get(current) ?? null;
  }
  for (const node of nodes) {
    const key = asString(node.key) || asString(node.identifier);
    if (asString(node.identifier) === CLIENT_ID.GRAPH_START) continue;
    if (!visited.has(key)) errors.push({ code: "KNOWLEDGE_GAP", identifier: asString(node.identifier), nodeKey: key, message: "节点未接入 flow（悬空）" });
  }
  if (errors.length > 0) return { code: [], errors, warnings: [] };
  const header = [];
  if (event.orderedPins > 0) {
    header.push("// @gsts:event " + event.name + "（按顺序唯一执行引脚 1.." + event.orderedPins + "；后续语句挂在上一个行为的失败执行引脚）");
  }
  return {
    code: [
      ...header,
      "export const " + slugOf(g, index) + " = g." + kind.api + "({",
      "  id: " + id + ",",
      "  name: " + quote(name) + ",",
      "})",
      "  .on(" + quote(event.name) + ", (_evt, f) => {",
      ...body,
      "  });",
    ],
    errors: [],
    warnings: [],
    clientType: kind.typeId,
  };
}

// qianxing/generate/logic.mjs — 蓝图 nodeGraphs → 宿主 xgenshin-ts 事件处理链
//
// 设计边界：
// - 纯函数、确定性、零依赖（不读文件、不写盘、不调用宿主）；
// - side=server 的图生成 g.server(...).on(...) / .onSignal(...) 链；
//   side=client 的图编译为 g.characterControlSkill / g.characterSkill + .on("start")（logic-client.mjs）；
// - flow 连线决定语句顺序；data 连线只接受「值来源 → 参数」的可解析字面值；
// - 未支持 identifier / 缺参数 / 悬空连线 / 成环 / 汇聚 → KNOWLEDGE_GAP；
// - 不抛异常、不生成 TODO、不生成空 handler（有错误时 code 为空，由 project.mjs 写缺口注释）。
//
// 宿主 API 依据（<hostRoot>，由 qianxing/adapters/host-tools.mjs 解析）：
// - g.server({...}).on("whenEntityIsCreated", (_evt, f) => { ... })
// - .onSignal("sig", (evt, f) => { ... })
// - .on("whenTimerIsTriggered", (evt, f) => { f.doubleBranch(f.equal(evt.timerName, "x"), ...) })
// - f.printString / f.setCustomVariable / f.setNodeGraphVariable / f.sendSignal /
//   f.startTimer / f.doubleBranch / f.createEntity
// 说明：宿主源码没有 f.setGraphVariable；节点图变量使用 f.setNodeGraphVariable
// （参考 <hostRoot>/src/runtime/server_globals.ts 的既有用法）。

import { compileClientGraph } from "./logic-client.mjs";
import {
  RUNTIME_NODE_IDS,
  SKILL_SLOT_WIRE,
  SLOT_HANDLING_WIRE,
  DEFAULT_SKILL_SLOT,
  DEFAULT_SLOT_HANDLING,
  characterExpression,
  ownerExpression,
  slotNameOf,
  handlingNameOf,
} from "../runtime-nodes.mjs";

const ID = {
  ON_CREATED: "Trigger.Entity_Related.On_Created",
  ON_SIGNAL: "Trigger.Signal.On_Signal",
  ON_TIMER: "Trigger.Timer.On_Timer_Trigger",
  ON_UI_GROUP: "Trigger.UI_Control_Group.On_Group_Trigger",
  PRINT: "Execution.Common_Node.Print",
  SET_VARIABLE: "Execution.Custom_Variable.Set_Variable",
  SEND_SIGNAL: "Execution.Signal.Send",
  START_TIMER: "Execution.Timer.Start",
  BRANCH: "Control.General.Branch",
  CREATE_ENTITY: "Execution.Entity_Related.Create_Entity",
};

const TRIGGERS = {
  [ID.ON_CREATED]: { kind: "created" },
  [ID.ON_SIGNAL]: { kind: "signal" },
  [ID.ON_TIMER]: { kind: "timer" },
  [ID.ON_UI_GROUP]: { kind: "ui-group" },
};

// 运行时节点族（宿主 beyond 模式；GIA 编辑器没有同款节点）→ 见 qianxing/runtime-nodes.mjs
const RUNTIME = RUNTIME_NODE_IDS;

const EXECUTORS = new Set([
  ID.PRINT,
  ID.SET_VARIABLE,
  ID.SEND_SIGNAL,
  ID.START_TIMER,
  ID.BRANCH,
  ID.CREATE_ENTITY,
  RUNTIME.ADD_CHARACTER_SKILL,
  RUNTIME.CREATE_SKILL_INSTANCE,
  RUNTIME.CAST_SKILL_INSTANCE,
  RUNTIME.PRINT_SIGNAL_PARAM,
]);

const DATA_TARGET_PINS = {
  [ID.PRINT]: ["字符串", "文本", "text", "string", "内容", "message"],
  [ID.SET_VARIABLE]: ["值", "value"],
  [ID.SEND_SIGNAL]: ["参数", "params", "参数值", "值", "value", "values"],
};

const LITERAL_KEYS = ["值", "value", "常量", "literal", "输出", "输出值", "结果"];
const VALUE_PINS = ["值", "value", "初值", "newValue"];
const ENTITY_PINS = ["实体", "目标实体", "entity", "target"];
const NAME_PINS = ["变量名", "变量", "name", "variable"];
const SIGNAL_PINS = ["信号名", "signalName", "signal", "name", "信号"];
const TIMER_PINS = ["计时器名", "定时器名", "定时器名称", "timerName", "timer", "name", "名称"];
const CONDITION_PINS = ["条件", "condition", "cond", "判断", "bool"];
// 技能执行链引脚（Runtime.Skill.*）；缺引脚时按宿主模板缺省，不猜 ID。
const SKILL_PINS = {
  entity: ["目标实体", "角色实体", "角色", "character", "target"],
  playerId: ["玩家ID", "玩家序号", "playerId", "player"],
  configId: ["技能配置ID", "配置ID", "configId", "skillConfigId", "技能ID"],
  slot: ["技能槽位", "槽位", "skillSlot", "slot"],
  handling: ["原槽位处理", "原槽位技能处理方式", "slotHandling", "handling"],
  instanceVar: ["实例变量名", "实例变量", "技能实例变量名", "instanceVariable", "instanceVar"],
  varHost: ["变量宿主", "变量作用域", "variableHost", "varHost"],
  outputVar: ["输出变量名", "结果变量名", "outputVariable", "outVariable"],
  instanceId: ["实例ID", "技能实例ID", "instanceId"],
  checkKey: ["校验按键", "是否校验按键", "checkKeyAvailability", "checkKey"],
  paramName: ["参数名", "参数", "param", "parameter"],
  paramType: ["参数类型", "类型", "paramType", "type"],
};
const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function arr(value) {
  return Array.isArray(value) ? value : [];
}

function obj(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function str(value, fallback = "") {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return fallback;
  return String(value);
}

function quote(value) {
  return JSON.stringify(String(value));
}

function pad(indent) {
  return " ".repeat(Math.max(0, indent));
}

function keyOf(node, index) {
  const key = str(obj(node).key).trim();
  return key || "node-" + (index + 1);
}

function pushLine(state, indent, text) {
  state.lines.push(pad(indent) + text);
}

function statement(state, indent, text) {
  pushLine(state, indent, text);
}

function comment(state, indent, text) {
  pushLine(state, indent, "// " + text);
}

function gap(state, entry, message) {
  state.errors.push({
    code: "KNOWLEDGE_GAP",
    identifier: entry ? entry.identifier : "",
    nodeKey: entry ? entry.key : "",
    message,
  });
}

function warn(state, entry, message) {
  state.warnings.push("节点 " + (entry ? entry.key : "-") + "：" + message);
}

function firstDefined(source, keys) {
  const data = obj(source);
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(data, key) && data[key] !== undefined && data[key] !== null) {
      return data[key];
    }
  }
  const byLower = new Map();
  for (const key of Object.keys(data)) {
    if (!byLower.has(key.toLowerCase())) byLower.set(key.toLowerCase(), key);
  }
  for (const key of keys) {
    const actual = byLower.get(key.toLowerCase());
    if (actual !== undefined && data[actual] !== undefined && data[actual] !== null) {
      return data[actual];
    }
  }
  return undefined;
}

function constraintValue(constraints, labels) {
  const text = str(constraints);
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(escaped + "\\s*[=＝]\\s*([^\\s（(，,;；]+)");
    const match = text.match(pattern);
    if (match && match[1]) return match[1].trim();
  }
  return "";
}

function pushEdge(map, key, edge) {
  const list = map.get(key) || [];
  list.push(edge);
  map.set(key, list);
}

function typeKind(type) {
  const text = str(type);
  if (/布尔|bool/i.test(text)) return "bool";
  if (/整数|int/i.test(text)) return "int";
  if (/浮点|float|double|number/i.test(text)) return "float";
  if (/字符串|string|str/i.test(text)) return "string";
  return "";
}

function parseBool(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (value === 0) return false;
    if (value === 1) return true;
    return null;
  }
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (["true", "1", "是", "yes", "循环", "开"].includes(text)) return true;
    if (["false", "0", "否", "no", "不循环", "关"].includes(text)) return false;
  }
  return null;
}

function renderValue(state, entry, raw, type) {
  if (raw === undefined || raw === null) {
    gap(state, entry, "值缺失");
    return null;
  }
  const kind = typeKind(type);
  if (kind === "bool") {
    const parsed = parseBool(raw);
    if (parsed === null) {
      gap(state, entry, "布尔值参数不合法：" + JSON.stringify(raw));
      return null;
    }
    return parsed ? "true" : "false";
  }
  if (kind === "int") {
    if (typeof raw === "bigint") return raw.toString() + "n";
    if (typeof raw === "number" && Number.isInteger(raw)) return raw + "n";
    if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) return raw.trim() + "n";
    gap(state, entry, "整数值参数不是整数：" + JSON.stringify(raw));
    return null;
  }
  if (kind === "float") {
    const num = typeof raw === "number" ? raw : Number(str(raw).trim());
    if (!Number.isFinite(num)) {
      gap(state, entry, "浮点值参数不是数字：" + JSON.stringify(raw));
      return null;
    }
    return String(num);
  }
  if (kind === "string") {
    if (typeof raw === "object") {
      gap(state, entry, "字符串值参数需为标量");
      return null;
    }
    return quote(String(raw));
  }
  if (typeof raw === "boolean") return raw ? "true" : "false";
  if (typeof raw === "bigint") return raw.toString() + "n";
  if (typeof raw === "number") return Number.isInteger(raw) ? raw + "n" : String(raw);
  if (typeof raw === "string") return quote(raw);
  gap(state, entry, "值类型不支持：" + JSON.stringify(raw));
  return null;
}

function renderInt(state, entry, raw, label) {
  if (typeof raw === "bigint") return raw.toString() + "n";
  if (typeof raw === "number" && Number.isInteger(raw)) return raw + "n";
  if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) return raw.trim() + "n";
  gap(state, entry, label + "需为整数：" + JSON.stringify(raw));
  return null;
}

/** L<Int>：数组/逗号串/单个整数都接受；空列表合法（宿主允许 []）。 */
function renderIntList(state, entry, raw, label) {
  if (Array.isArray(raw)) {
    const out = [];
    for (const item of raw) {
      const value = renderInt(state, entry, item, label + "项");
      if (value === null) return null;
      out.push(value);
    }
    return out;
  }
  if (typeof raw === "string" && raw.includes(",")) {
    const out = [];
    for (const part of raw.split(",").map((item) => item.trim()).filter(Boolean)) {
      const value = renderInt(state, entry, part, label + "项");
      if (value === null) return null;
      out.push(value);
    }
    return out;
  }
  const single = renderInt(state, entry, raw, label);
  return single === null ? null : [single];
}

function renderGuid(state, entry, raw) {
  if (typeof raw === "bigint") return raw.toString() + "n";
  if (typeof raw === "number" && Number.isInteger(raw)) return raw + "n";
  if (typeof raw === "string") {
    const text = raw.trim();
    if (/^-?\d+$/.test(text)) return text + "n";
    if (/^(new\s+)?guid\s*\(/.test(text) || text.startsWith("f.")) return text;
  }
  gap(state, entry, "Create_Entity 的 guid 需为整数或宿主 guid 表达式：" + JSON.stringify(raw));
  return null;
}

function renderEntity(state, entry) {
  const raw = firstDefined(entry.node.pinValues, ENTITY_PINS);
  if (raw === undefined || raw === null || str(raw).trim() === "") return "f.getSelfEntity()";
  const text = str(raw).trim();
  if (text === "自身" || text === "self" || text === "this") return "f.getSelfEntity()";
  if (text.startsWith("f.") || text.includes("(")) return text;
  gap(state, entry, "实体表达式暂不支持：" + text);
  return null;
}

/** 声明一个可复用的局部变量（同 key 只声明一次）；返回变量名。 */
function localFor(state, indent, key, expression, hint) {
  if (state.locals.has(key)) return state.locals.get(key);
  const base = String(hint || "v").replace(/[^A-Za-z0-9_$]/g, "") || "v";
  let name = base;
  let suffix = 2;
  while (state.localNames.has(name)) name = base + suffix++;
  state.localNames.add(name);
  state.locals.set(key, name);
  pushLine(state, indent, "const " + name + " = " + expression + ";");
  return name;
}

/** 技能链的角色实体表达式：缺省按宿主模板 player(1n) → 角色列表[0]（角色不可 GUID 查询）。 */
function characterExpressionOf(state, entry) {
  const raw = firstDefined(entry.node.pinValues, SKILL_PINS.entity);
  const text = raw === undefined || raw === null ? "" : str(raw).trim();
  if (!text || text === "角色" || text === "角色实体" || text === "character") {
    const rawPlayer = firstDefined(entry.node.pinValues, SKILL_PINS.playerId);
    const playerText = rawPlayer === undefined || rawPlayer === null ? "" : str(rawPlayer).trim();
    const playerId = playerText === "" ? 1 : Number(playerText);
    if (!Number.isFinite(playerId) || Math.trunc(playerId) !== playerId) {
      gap(state, entry, "技能链玩家ID需为整数：" + JSON.stringify(rawPlayer));
      return null;
    }
    return characterExpression(playerId);
  }
  if (text === "自身" || text === "self" || text === "this") return "f.getSelfEntity()";
  if (text.startsWith("f.") || text.includes("(")) return text;
  gap(state, entry, "角色实体表达式暂不支持：" + text + "（可写 角色 / self / f.* 表达式）");
  return null;
}

function characterLocal(state, entry, indent) {
  const explicit =
    firstDefined(entry.node.pinValues, SKILL_PINS.entity) !== undefined ||
    firstDefined(entry.node.pinValues, SKILL_PINS.playerId) !== undefined;
  // 同一条施放链共用一个角色：没显式指定就复用本 handler 里上一次解析的角色。
  // 否则「add 写玩家2、create 缺省玩家1」会静默对两个不同角色操作（create OUT 空）。
  if (!explicit && state.currentCharacter) return state.currentCharacter;
  const expression = characterExpressionOf(state, entry);
  if (expression === null) return null;
  const name = localFor(state, indent, "character:" + expression, expression, "character");
  state.currentCharacter = name;
  return name;
}

function ownerLocal(state, entry, indent) {
  const character = characterLocal(state, entry, indent);
  if (character === null) return null;
  return localFor(state, indent, "owner:" + character, ownerExpression(character), "owner");
}

/** 技能配置 ID：必须是正整数（宿主 assets:skill-config create --id 的显式值）。 */
function readSkillConfigId(state, entry) {
  const raw = firstDefined(entry.node.pinValues, SKILL_PINS.configId);
  if (raw === undefined || raw === null || str(raw).trim() === "") {
    gap(state, entry, "技能链缺少技能配置ID（须显式给 assets:skill-config create --id 的值）");
    return null;
  }
  const text = str(raw).trim();
  if (!/^\d+$/.test(text) || Number(text) <= 0) {
    gap(state, entry, "技能配置ID需为正整数：" + JSON.stringify(raw));
    return null;
  }
  return Number(text);
}

/** 变量宿主：玩家（缺省，官方形态）/ 节点图（DSL 声明即生效）。 */
function varHostOf(state, entry) {
  const raw = firstDefined(entry.node.pinValues, SKILL_PINS.varHost);
  const text = raw === undefined || raw === null ? "" : str(raw).trim().toLowerCase();
  if (text === "" || text === "玩家" || text === "player") return "player";
  if (text === "节点图" || text === "graph" || text === "nodegraph" || text === "节点图变量") return "graph";
  gap(state, entry, "变量宿主需为 玩家 / 节点图：" + JSON.stringify(raw));
  return null;
}

function instanceVarNameOf(state, entry) {
  const raw = firstDefined(entry.node.pinValues, SKILL_PINS.instanceVar);
  const text = raw === undefined || raw === null ? "" : str(raw).trim();
  if (!text) return "技能实例ID";
  if (!IDENTIFIER_RE.test(text) && !/^[\p{L}\p{N}_]+$/u.test(text)) {
    gap(state, entry, "实例变量名不是合法标识符：" + JSON.stringify(raw));
    return null;
  }
  return text;
}

function optionNameOf(state, entry, pins, label) {
  const raw = firstDefined(entry.node.pinValues, pins);
  if (raw === undefined || raw === null || str(raw).trim() === "") return null;
  const text = str(raw).trim();
  if (!IDENTIFIER_RE.test(text)) {
    gap(state, entry, label + "需为标识符：" + JSON.stringify(raw));
    return null;
  }
  return text;
}

function pickName(state, entry, pins, labels, label) {
  let raw = firstDefined(entry.node.pinValues, pins);
  if (raw === undefined || raw === null || str(raw).trim() === "") {
    raw = constraintValue(entry.node.constraints, labels);
  }
  const name = str(raw).trim();
  if (!name) {
    gap(state, entry, label + " 缺少名称");
    return "";
  }
  return name;
}

function extractLiteral(entry) {
  const values = obj(entry.node.pinValues);
  const keys = Object.keys(values);
  if (keys.length === 0) return null;
  const preferred = keys.filter((key) => LITERAL_KEYS.includes(key));
  if (preferred.length === 1) return { value: values[preferred[0]], key: preferred[0] };
  if (keys.length === 1) return { value: values[keys[0]], key: keys[0] };
  return null;
}

function takeData(state, entry, pins) {
  for (const data of state.dataByTarget.values()) {
    if (data.toNode !== entry.key) continue;
    if (!pins.some((pin) => pin.toLowerCase() === str(data.toPin).toLowerCase())) continue;
    data.consumed = true;
    return data;
  }
  return null;
}

function createState(graph, options) {
  const state = {
    graph,
    // 蓝图 resources.signals 里登记过的信号名：只有这些能用 .onSignal(Signal.x) 拿到 evt.params
    signalNames: options && options.signals instanceof Set ? options.signals : new Set(),
    currentSignal: null,
    signalsUsed: new Set(),
    graphVariables: new Map(),
    nodes: [],
    nodeByKey: new Map(),
    flowOut: new Map(),
    flowIn: new Map(),
    dataEdges: [],
    dataByTarget: new Map(),
    dataSourceKeys: new Set(),
    visited: new Set(),
    errors: [],
    warnings: [],
    lines: [],
    // 局部变量去重（同一表达式只声明一次）：character/owner 在一条施放链里被多次引用
    locals: new Map(),
    localNames: new Set(),
    // 当前 handler 正在操作的角色（技能链复用同一角色，防跨玩家静默错配）
    currentCharacter: null,
    // 运行时节点用到的宿主 import（project.mjs 按需补 import 行）
    imports: new Set(),
    // decode 事实：枚举线号 + 引用 ID——供校验/测试断言「对号」而不只是「存在」
    decode: { enums: [], refs: [] },
  };
  for (const variable of arr(graph.variables)) {
    const name = str(obj(variable).name).trim();
    if (name) state.graphVariables.set(name, { type: str(obj(variable).type), value: obj(variable).value });
  }
  for (const [index, rawNode] of arr(graph.nodes).entries()) {
    const node = obj(rawNode);
    const entry = { node, key: keyOf(node, index), index, identifier: str(node.identifier) };
    state.nodes.push(entry);
    if (!str(node.key).trim()) gap(state, entry, "节点缺少 key，无法被连线引用（使用临时 key " + entry.key + "）");
    if (state.nodeByKey.has(entry.key)) {
      gap(state, entry, "节点 key 重复：" + entry.key);
      continue;
    }
    state.nodeByKey.set(entry.key, entry);
  }
  return state;
}

function analyzeConnections(state) {
  const connections = arr(state.graph.connections);
  for (const [index, rawConnection] of connections.entries()) {
    const connection = obj(rawConnection);
    const kind = str(connection.kind, "flow") || "flow";
    const from = obj(connection.from);
    const to = obj(connection.to);
    const fromNode = str(from.node).trim();
    const toNode = str(to.node).trim();
    if (!fromNode || !toNode) {
      gap(state, null, "第 " + (index + 1) + " 条连线缺少起点/终点节点");
      continue;
    }
    const fromEntry = state.nodeByKey.get(fromNode);
    const toEntry = state.nodeByKey.get(toNode);
    if (!fromEntry) {
      gap(state, null, "连线起点节点不存在：" + fromNode + "（第 " + (index + 1) + " 条）");
      continue;
    }
    if (!toEntry) {
      gap(state, null, "连线终点节点不存在：" + toNode + "（第 " + (index + 1) + " 条）");
      continue;
    }
    const edge = {
      index,
      fromNode,
      fromPin: str(from.pin),
      toNode,
      toPin: str(to.pin),
    };
    if (kind === "flow") {
      pushEdge(state.flowOut, fromNode, edge);
      pushEdge(state.flowIn, toNode, edge);
    } else if (kind === "data") {
      edge.consumed = false;
      edge.failed = false;
      state.dataEdges.push(edge);
    } else {
      gap(state, fromEntry, "未支持的连线类型：" + kind + "（仅 flow/data）");
    }
  }
  for (const [key, edges] of state.flowIn) {
    if (edges.length > 1) {
      gap(state, state.nodeByKey.get(key), "节点有 " + edges.length + " 条 flow 输入，暂不支持汇聚");
    }
  }
}

function resolveDataEdges(state) {
  for (const edge of state.dataEdges) {
    const target = state.nodeByKey.get(edge.toNode);
    const source = state.nodeByKey.get(edge.fromNode);
    if (!target || !source) {
      edge.failed = true;
      continue;
    }
    // 只要出现在 data 连线里，就不再按「未接入 flow 的悬空节点」重复报错。
    state.dataSourceKeys.add(edge.fromNode);
    const pins = DATA_TARGET_PINS[target.identifier];
    if (!pins) {
      gap(state, target, "data 连线目标节点不支持：" + (target.identifier || "（空 identifier）"));
      edge.failed = true;
      continue;
    }
    if (!pins.some((pin) => pin.toLowerCase() === str(edge.toPin).toLowerCase())) {
      gap(state, target, "data 连线目标引脚不支持：" + (edge.toPin || "（空）"));
      edge.failed = true;
      continue;
    }
    if (TRIGGERS[source.identifier] || EXECUTORS.has(source.identifier)) {
      gap(state, source, "data 连线来源是执行/触发器节点，暂不支持：" + source.identifier);
      edge.failed = true;
      continue;
    }
    const literal = extractLiteral(source);
    if (!literal) {
      gap(state, source, "data 连线来源无法解析为字面值（pinValues 需唯一或含已知值键）");
      edge.failed = true;
      continue;
    }
    const targetKey = edge.toNode + "\u0000" + edge.toPin;
    if (state.dataByTarget.has(targetKey)) {
      gap(state, target, "同一引脚存在多条 data 连线：" + edge.toPin);
      edge.failed = true;
      continue;
    }
    state.dataByTarget.set(targetKey, {
      index: edge.index,
      fromNode: edge.fromNode,
      fromPin: edge.fromPin,
      toNode: edge.toNode,
      toPin: edge.toPin,
      value: literal.value,
      sourceKey: literal.key,
      consumed: false,
    });
  }
}

function resolveCondition(state, entry) {
  const raw = firstDefined(entry.node.pinValues, CONDITION_PINS);
  if (raw === undefined || raw === null || str(raw).trim() === "") {
    gap(state, entry, "Branch 缺少条件（pinValues 条件）");
    return null;
  }
  if (typeof raw === "boolean") return raw ? "true" : "false";
  if (typeof raw === "number") {
    if (raw === 0) return "false";
    if (raw === 1) return "true";
    gap(state, entry, "Branch 条件需为布尔表达式，得到数字：" + raw);
    return null;
  }
  if (typeof raw === "string") {
    const text = raw.trim();
    const lower = text.toLowerCase();
    if (lower === "true" || text === "是" || text === "成立") return "true";
    if (lower === "false" || text === "否" || text === "不成立") return "false";
    return text;
  }
  if (typeof raw === "object") {
    const expr = firstDefined(raw, ["表达式", "expression", "expr"]);
    if (expr !== undefined && str(expr).trim()) return str(expr).trim();
  }
  gap(state, entry, "Branch 条件类型不支持（需布尔或宿主表达式字符串）");
  return null;
}

function branchRole(pin) {
  const text = str(pin).trim().toLowerCase();
  if (!text) return "";
  if (["假", "否", "false", "else", "不成立"].some((token) => text.includes(token))) return "else";
  if (["真", "是", "true", "then", "成立"].some((token) => text.includes(token))) return "then";
  return "";
}

function assignBranchSlots(state, entry, outs) {
  if (outs.length > 2) {
    gap(state, entry, "Branch 有 " + outs.length + " 条 flow 输出，最多支持真/假两条");
    return null;
  }
  const thenEdges = [];
  const elseEdges = [];
  const unknown = [];
  for (const edge of outs) {
    const role = branchRole(edge.fromPin);
    if (role === "then") thenEdges.push(edge);
    else if (role === "else") elseEdges.push(edge);
    else unknown.push(edge);
  }
  if (thenEdges.length > 1 || elseEdges.length > 1 || (thenEdges.length > 0 && elseEdges.length > 0 && unknown.length > 0)) {
    gap(state, entry, "Branch 的 flow 输出引脚无法唯一映射真假：" + outs.map((edge) => edge.fromPin || "（空）").join(", "));
    return null;
  }
  if (outs.length === 0) return { then: null, else: null };
  if (outs.length === 2 && thenEdges.length === 0 && elseEdges.length === 0) {
    warn(state, entry, "Branch 输出引脚未标注真假，按连线顺序映射（第 1 条=真，第 2 条=假）");
    return { then: outs[0], else: outs[1] };
  }
  if (outs.length === 2 && thenEdges.length === 1 && elseEdges.length === 1) {
    return { then: thenEdges[0], else: elseEdges[0] };
  }
  if (outs.length === 1) {
    if (thenEdges.length === 1) return { then: thenEdges[0], else: null };
    if (elseEdges.length === 1) return { then: null, else: elseEdges[0] };
    warn(state, entry, "Branch 单条输出引脚未标注真假，按真分支处理");
    return { then: outs[0], else: null };
  }
  gap(state, entry, "Branch 的 flow 输出无法映射真假：" + outs.map((edge) => edge.fromPin || "（空）").join(", "));
  return null;
}

function emitPrint(state, entry, indent) {
  const data = takeData(state, entry, DATA_TARGET_PINS[ID.PRINT]);
  let raw;
  if (data) {
    comment(state, indent, "data：" + data.fromNode + "[" + data.fromPin + "] → " + entry.key + "[" + data.toPin + "]（按字面值编译）");
    raw = data.value;
  } else {
    raw = firstDefined(entry.node.pinValues, ["字符串", "文本", "text", "string", "内容", "message"]);
  }
  if (raw === undefined || raw === null) {
    gap(state, entry, "Print 缺少字符串参数");
    return;
  }
  if (typeof raw === "object") {
    gap(state, entry, "Print 字符串参数需为标量");
    return;
  }
  statement(state, indent, "f.printString(" + quote(String(raw)) + ");");
}

function emitSetVariable(state, entry, indent) {
  let nameRaw = firstDefined(entry.node.pinValues, NAME_PINS);
  if (nameRaw === undefined || str(nameRaw).trim() === "") {
    nameRaw = constraintValue(entry.node.constraints, ["变量名", "变量"]);
  }
  const name = str(nameRaw).trim();
  if (!name) {
    gap(state, entry, "Set_Variable 缺少变量名（constraints 或 pinValues）");
    return;
  }
  const constraints = str(entry.node.constraints);
  let graphVariable = false;
  if (/节点图变量/.test(constraints)) graphVariable = true;
  else if (/自定义变量/.test(constraints)) graphVariable = false;
  else graphVariable = state.graphVariables.has(name);

  const data = takeData(state, entry, DATA_TARGET_PINS[ID.SET_VARIABLE]);
  let valueRaw;
  if (data) {
    comment(state, indent, "data：" + data.fromNode + "[" + data.fromPin + "] → " + entry.key + "[" + data.toPin + "]（按字面值编译）");
    valueRaw = data.value;
  } else {
    valueRaw = firstDefined(entry.node.pinValues, VALUE_PINS);
  }
  if (valueRaw === undefined || valueRaw === null) {
    gap(state, entry, "Set_Variable 缺少值");
    return;
  }
  const meta = state.graphVariables.get(name);
  const type = meta ? meta.type : str(firstDefined(entry.node.pinValues, ["类型", "type"]));
  const value = renderValue(state, entry, valueRaw, type);
  if (value === null) return;
  const entity = renderEntity(state, entry);
  if (entity === null) return;
  if (graphVariable) {
    statement(state, indent, "f.setNodeGraphVariable(" + quote(name) + ", " + value + ", false);");
  } else {
    statement(state, indent, "f.setCustomVariable(" + entity + ", " + quote(name) + ", " + value + ", false);");
  }
}

function emitSendSignal(state, entry, indent) {
  const name = pickName(state, entry, SIGNAL_PINS, ["信号名", "信号"], "Send_Signal");
  if (!name) return;
  const data = takeData(state, entry, DATA_TARGET_PINS[ID.SEND_SIGNAL]);
  let paramsRaw;
  if (data) {
    comment(state, indent, "data：" + data.fromNode + "[" + data.fromPin + "] → " + entry.key + "[" + data.toPin + "]（按字面值编译）");
    paramsRaw = data.value;
  } else {
    paramsRaw = firstDefined(entry.node.pinValues, ["参数", "params", "参数值", "values"]);
  }
  const params = [];
  if (paramsRaw !== undefined && paramsRaw !== null) {
    if (Array.isArray(paramsRaw)) {
      for (const item of paramsRaw) {
        const rendered = renderValue(state, entry, item, null);
        if (rendered !== null) params.push(rendered);
      }
    } else if (typeof paramsRaw === "object") {
      gap(state, entry, "Send_Signal 参数需为数组或标量");
      return;
    } else {
      const rendered = renderValue(state, entry, paramsRaw, null);
      if (rendered !== null) params.push(rendered);
    }
  }
  statement(state, indent, "f.sendSignal(" + quote(name) + (params.length > 0 ? ", " + params.join(", ") : "") + ");");
}

function emitStartTimer(state, entry, indent) {
  const name = pickName(state, entry, TIMER_PINS, ["计时器名", "计时器", "定时器名", "定时器"], "Timer.Start");
  if (!name) return;
  const loopRaw = firstDefined(entry.node.pinValues, ["循环", "loop", "isLoop", "是否循环"]);
  let loop = false;
  if (loopRaw !== undefined && loopRaw !== null) {
    const parsed = parseBool(loopRaw);
    if (parsed === null) {
      gap(state, entry, "Timer.Start 循环参数需为布尔：" + JSON.stringify(loopRaw));
      return;
    }
    loop = parsed;
  }
  const paramsRaw = firstDefined(entry.node.pinValues, ["参数", "params", "序列", "sequence", "timerSequence", "定时器序列", "时间序列", "计时器序列"]);
  const params = [];
  if (paramsRaw === undefined || paramsRaw === null) {
    // 空序列 = 永不触发的哑计时器（宿主照收），这是「全绿但零日志」的典型形态，fail closed
    gap(state, entry, "Timer.Start 缺少时间序列（参数/定时器序列，单位秒的数组）——空序列会得到永不触发的计时器");
    return;
  }
  if (!Array.isArray(paramsRaw)) {
    gap(state, entry, "Timer.Start 参数需为数组（时间序列）");
    return;
  }
  for (const item of paramsRaw) {
    const num = typeof item === "number" ? item : Number(str(item).trim());
    if (!Number.isFinite(num)) {
      gap(state, entry, "Timer.Start 时间序列需为数字：" + JSON.stringify(item));
      return;
    }
    params.push(String(num));
  }
  if (params.length === 0) {
    gap(state, entry, "Timer.Start 时间序列不能为空——空序列会得到永不触发的计时器");
    return;
  }
  const entity = renderEntity(state, entry);
  if (entity === null) return;
  statement(state, indent, "f.startTimer(" + entity + ", " + quote(name) + ", " + (loop ? "true" : "false") + ", [" + params.join(", ") + "]);");
}

function emitCreateEntity(state, entry, indent) {
  // 宿主签名（nodes.ts:4117）：createEntity(targetGuid: GuidValue, unitTagIndexList: IntValue[] | list<'int'>)
  // 知识库 pins（nodes.json）：目标GUID(gid) + 单位标签索引列表(L<Int>)。
  // 第二参是**索引列表**不是数量；只给数量属于契约不符，显式 KNOWLEDGE_GAP，不静默改语义。
  const guidRaw = firstDefined(entry.node.pinValues, ["目标GUID", "GUID", "guid", "模板", "模板GUID", "template", "实体"]);
  const tagRaw = firstDefined(entry.node.pinValues, ["单位标签索引列表", "单位标签索引", "unitTagIndexes", "unit_tag_indexes", "标签索引", "tags"]);
  if (guidRaw === undefined || guidRaw === null) {
    gap(state, entry, "Create_Entity 缺少目标GUID");
    return;
  }
  if (tagRaw === undefined || tagRaw === null) {
    const countRaw = firstDefined(entry.node.pinValues, ["数量", "count", "num", "个数"]);
    gap(
      state,
      entry,
      countRaw === undefined || countRaw === null
        ? "Create_Entity 缺少单位标签索引列表（L<Int>）"
        : "Create_Entity 第二参是单位标签索引列表（L<Int>），不是数量；请给 单位标签索引列表",
    );
    return;
  }
  const guid = renderGuid(state, entry, guidRaw);
  if (guid === null) return;
  const tags = renderIntList(state, entry, tagRaw, "Create_Entity 单位标签索引列表");
  if (tags === null) return;
  statement(state, indent, "f.createEntity(" + guid + ", [" + tags.join(", ") + "]);");
}

// ---- 技能执行链（Runtime.Skill.*）：装配 → 实例 → 施放 ------------------------
// 依据 qianxing/runtime-nodes.mjs：槽位线号 3121(CustomSkillSlot1)…3132(CustomSkillSlot12)、
// 原槽位处理 2810/2811/2812。枚举写进产物注释（@gsts:enum）与 decode 事实，防「编译/注入全绿、
// 游戏里静默零帧」——E0 轮教训是只断言存在不算对号。
function enumMarker(enumName, name, wire) {
  return " // @gsts:enum " + enumName + "." + name + "=" + wire;
}

function emitAddCharacterSkill(state, entry, indent) {
  const character = characterLocal(state, entry, indent);
  if (character === null) return;
  const configId = readSkillConfigId(state, entry);
  if (configId === null) return;
  const rawSlot = firstDefined(entry.node.pinValues, SKILL_PINS.slot);
  const slot = rawSlot === undefined || rawSlot === null || str(rawSlot).trim() === "" ? DEFAULT_SKILL_SLOT : slotNameOf(rawSlot);
  if (!slot) {
    gap(state, entry, "技能槽位不在枚举表：" + JSON.stringify(rawSlot) + "（可用：" + Object.keys(SKILL_SLOT_WIRE).join("/") + "）");
    return;
  }
  const rawHandling = firstDefined(entry.node.pinValues, SKILL_PINS.handling);
  const handling = rawHandling === undefined || rawHandling === null || str(rawHandling).trim() === "" ? DEFAULT_SLOT_HANDLING : handlingNameOf(rawHandling);
  if (!handling) {
    gap(state, entry, "原槽位处理不在枚举表：" + JSON.stringify(rawHandling) + "（可用：" + Object.keys(SLOT_HANDLING_WIRE).join("/") + "）");
    return;
  }
  const call =
    "f.addCharacterSkill(" +
    character +
    ", configId(" + configId + "n), " +
    "CharacterSkillSlot." + slot + ", OriginalSlotSkillHandling." + handling + ")";
  const outVar = optionNameOf(state, entry, SKILL_PINS.outputVar, "输出变量名");
  if (outVar === null && state.errors.length > 0) return;
  const marker =
    enumMarker("CharacterSkillSlot", slot, SKILL_SLOT_WIRE[slot]) +
    " " + "OriginalSlotSkillHandling." + handling + "=" + SLOT_HANDLING_WIRE[handling];
  if (outVar) statement(state, indent, "const " + outVar + " = " + call + ";" + marker);
  else statement(state, indent, call + ";" + marker);
  state.imports.add("CharacterSkillSlot");
  state.imports.add("OriginalSlotSkillHandling");
  state.decode.enums.push({ enum: "CharacterSkillSlot", name: slot, wire: SKILL_SLOT_WIRE[slot], nodeKey: entry.key });
  state.decode.enums.push({ enum: "OriginalSlotSkillHandling", name: handling, wire: SLOT_HANDLING_WIRE[handling], nodeKey: entry.key });
  state.decode.refs.push({ kind: "skillConfig", id: configId, use: "addCharacterSkill", nodeKey: entry.key });
}

function emitCreateSkillInstance(state, entry, indent) {
  const character = characterLocal(state, entry, indent);
  if (character === null) return;
  const configId = readSkillConfigId(state, entry);
  if (configId === null) return;
  const instanceVar = instanceVarNameOf(state, entry);
  if (instanceVar === null) return;
  const host = varHostOf(state, entry);
  if (host === null) return;
  const call = "f.createCustomSkillInstance(" + character + ", configId(" + configId + "n))";
  const outVar = optionNameOf(state, entry, SKILL_PINS.outputVar, "输出变量名");
  if (outVar === null && state.errors.length > 0) return;
  if (outVar) {
    statement(state, indent, "const " + outVar + " = " + call + ";");
  } else if (host === "graph") {
    statement(state, indent, "f.setNodeGraphVariable(" + quote(instanceVar) + ", " + call + ", false);");
  } else {
    const owner = ownerLocal(state, entry, indent);
    if (owner === null) return;
    statement(state, indent, "f.setCustomVariable(" + owner + ", " + quote(instanceVar) + ", " + call + ", false);");
  }
  state.decode.refs.push({ kind: "skillConfig", id: configId, use: "createCustomSkillInstance", nodeKey: entry.key });
  state.decode.refs.push({ kind: "skillInstanceVar", name: instanceVar, host, nodeKey: entry.key });
}

function emitCastSkillInstance(state, entry, indent) {
  const character = characterLocal(state, entry, indent);
  if (character === null) return;
  const rawInstance = firstDefined(entry.node.pinValues, SKILL_PINS.instanceId);
  const instanceText = rawInstance === undefined || rawInstance === null ? "" : str(rawInstance).trim();
  let instanceExpression;
  if (instanceText !== "") {
    if (/^\d+$/.test(instanceText)) instanceExpression = instanceText + "n";
    else if (instanceText.startsWith("f.") || instanceText.includes("(")) instanceExpression = instanceText;
    else {
      gap(state, entry, "实例ID需为整数或宿主表达式：" + JSON.stringify(rawInstance));
      return;
    }
  } else {
    const instanceVar = instanceVarNameOf(state, entry);
    if (instanceVar === null) return;
    const host = varHostOf(state, entry);
    if (host === null) return;
    if (host === "graph") {
      instanceExpression = "f.getNodeGraphVariable(" + quote(instanceVar) + ").asType(\"int\")";
    } else {
      const owner = ownerLocal(state, entry, indent);
      if (owner === null) return;
      instanceExpression = "f.getCustomVariable(" + owner + ", " + quote(instanceVar) + ").asType(\"int\")";
    }
    state.decode.refs.push({ kind: "skillInstanceVar", name: instanceVar, host, use: "castSpecifiedSkillInstance", nodeKey: entry.key });
  }
  const rawCheck = firstDefined(entry.node.pinValues, SKILL_PINS.checkKey);
  let checkKey = "false";
  if (rawCheck !== undefined && rawCheck !== null && str(rawCheck).trim() !== "") {
    const parsed = parseBool(rawCheck);
    if (parsed === null) {
      gap(state, entry, "校验按键需为布尔：" + JSON.stringify(rawCheck));
      return;
    }
    checkKey = parsed ? "true" : "false";
  }
  statement(state, indent, "f.castSpecifiedSkillInstance(" + character + ", " + instanceExpression + ", " + checkKey + ");");
  state.decode.refs.push({ kind: "skillCast", checkKeyAvailability: checkKey === "true", nodeKey: entry.key });
}

function emitPrintSignalParam(state, entry, indent) {
  // evt.params 只在 .onSignal(Signal.x) 时存在：未注册（字符串形式）就 fail closed，
  // 否则产物在 IR 生成期抛 TypeError（实测 2026-12-04）。
  if (!state.currentSignal || !state.currentSignal.typed) {
    gap(state, entry, "打印信号参数要求信号已登记在 resources.signals（evt.params 只在 .onSignal(Signal.x) 时可用）");
    return;
  }
  const rawName = firstDefined(entry.node.pinValues, SKILL_PINS.paramName);
  const name = rawName === undefined || rawName === null ? "" : str(rawName).trim();
  if (!name) {
    gap(state, entry, "打印信号参数缺少参数名（evt.params.<参数名>）");
    return;
  }
  if (!IDENTIFIER_RE.test(name)) {
    gap(state, entry, "参数名需为标识符：" + JSON.stringify(rawName));
    return;
  }
  const rawType = firstDefined(entry.node.pinValues, SKILL_PINS.paramType);
  const type = rawType === undefined || rawType === null || str(rawType).trim() === "" ? "str" : str(rawType).trim().toLowerCase();
  if (type === "str" || type === "string") statement(state, indent, "f.printString(evt.params." + name + ");");
  else if (type === "int" || type === "bool" || type === "float") {
    statement(state, indent, "f.printString(f.dataTypeConversion(evt.params." + name + ", " + quote("str") + "));");
  } else {
    gap(state, entry, "参数类型仅支持 str/int/bool/float：" + JSON.stringify(rawType));
  }
}

function emitStatement(state, entry, indent) {
  if (entry.identifier === ID.PRINT) emitPrint(state, entry, indent);
  else if (entry.identifier === ID.SET_VARIABLE) emitSetVariable(state, entry, indent);
  else if (entry.identifier === ID.SEND_SIGNAL) emitSendSignal(state, entry, indent);
  else if (entry.identifier === ID.START_TIMER) emitStartTimer(state, entry, indent);
  else if (entry.identifier === ID.CREATE_ENTITY) emitCreateEntity(state, entry, indent);
  else if (entry.identifier === RUNTIME.ADD_CHARACTER_SKILL) emitAddCharacterSkill(state, entry, indent);
  else if (entry.identifier === RUNTIME.CREATE_SKILL_INSTANCE) emitCreateSkillInstance(state, entry, indent);
  else if (entry.identifier === RUNTIME.CAST_SKILL_INSTANCE) emitCastSkillInstance(state, entry, indent);
  else if (entry.identifier === RUNTIME.PRINT_SIGNAL_PARAM) emitPrintSignalParam(state, entry, indent);
}

function emitBranch(state, entry, outs, indent, path) {
  const condition = resolveCondition(state, entry);
  if (condition === null) return;
  const slots = assignBranchSlots(state, entry, outs);
  if (!slots) return;
  pushLine(state, indent, "f.doubleBranch(" + condition + ", () => {");
  if (slots.then) walkFlow(state, slots.then.toNode, indent + 2, path);
  pushLine(state, indent, "}, () => {");
  if (slots.else) walkFlow(state, slots.else.toNode, indent + 2, path);
  pushLine(state, indent, "});");
}

function walkFlow(state, key, indent, path) {
  const entry = state.nodeByKey.get(key);
  if (!entry) {
    gap(state, null, "flow 连线终点节点不存在：" + key);
    return;
  }
  if (path.has(key)) {
    gap(state, entry, "flow 连线成环：" + key);
    return;
  }
  if (state.visited.has(key)) {
    gap(state, entry, "节点被重复到达（汇聚或成环）：" + key);
    return;
  }
  state.visited.add(key);
  path.add(key);
  const outs = state.flowOut.get(key) || [];
  if (TRIGGERS[entry.identifier]) {
    gap(state, entry, "触发器不能作为 flow 目标节点：" + entry.identifier);
    path.delete(key);
    return;
  }
  if (!EXECUTORS.has(entry.identifier)) {
    gap(state, entry, "未支持的节点 identifier：" + (entry.identifier || "（空）"));
    path.delete(key);
    return;
  }
  if (entry.identifier === ID.BRANCH) {
    emitBranch(state, entry, outs, indent, path);
    path.delete(key);
    return;
  }
  emitStatement(state, entry, indent);
  if (outs.length > 1) {
    gap(state, entry, "节点有 " + outs.length + " 条 flow 输出，仅 Branch 支持真假分支");
  }
  if (outs.length >= 1) walkFlow(state, outs[0].toNode, indent, path);
  path.delete(key);
}

function emitTrigger(state, entry, meta, indent) {
  const outs = state.flowOut.get(entry.key) || [];
  if (outs.length === 0) {
    gap(state, entry, "触发器没有后续流程（不生成空 handler）");
    return;
  }
  if (outs.length > 1) {
    gap(state, entry, "触发器有 " + outs.length + " 条 flow 输出，暂不支持并行分支");
    return;
  }
  const path = new Set();
  if (meta.kind === "created") {
    pushLine(state, indent, ".on(" + quote("whenEntityIsCreated") + ", (_evt, f) => {");
    walkFlow(state, outs[0].toNode, indent + 2, path);
    pushLine(state, indent, "})");
    return;
  }
  if (meta.kind === "signal") {
    const name = pickName(state, entry, SIGNAL_PINS, ["信号名", "信号"], "On_Signal");
    if (!name) return;
    // 关键（实测 2026-12-04）：宿主只在 .onSignal(Signal.x) 时填充 evt.params；
    // 传字符串字面量时 evt.params 是 undefined，handler 里读参数会在 IR 生成期直接 TypeError。
    const typed = state.signalNames.has(name);
    state.currentSignal = { name, typed };
    if (typed) {
      const accessor = IDENTIFIER_RE.test(name) ? "Signal." + name : "Signal[" + quote(name) + "]";
      state.signalsUsed.add(name);
      pushLine(state, indent, ".onSignal(" + accessor + ", (evt, f) => {");
    } else {
      pushLine(state, indent, ".onSignal(" + quote(name) + ", (evt, f) => {");
    }
    walkFlow(state, outs[0].toNode, indent + 2, path);
    pushLine(state, indent, "})");
    return;
  }
  if (meta.kind === "ui-group") {
    // 宿主事件 payload：eventSourceEntity/eventSourceGuid/groupComboIndex/groupIndex
    const groupRaw = firstDefined(entry.node.pinValues, ["界面控件组索引", "控件组索引", "groupIndex", "group_index"]);
    pushLine(state, indent, ".on(" + quote("whenUiControlGroupIsTriggered") + ", (evt, f) => {");
    if (groupRaw !== undefined && groupRaw !== null && String(groupRaw).trim() !== "") {
      const group = renderInt(state, entry, groupRaw, "界面控件组索引");
      if (group === null) return;
      pushLine(state, indent + 2, "f.doubleBranch(f.equal(evt.groupIndex, " + group + "), () => {");
      walkFlow(state, outs[0].toNode, indent + 4, path);
      pushLine(state, indent + 2, "}, () => {");
      pushLine(state, indent + 2, "});");
    } else {
      walkFlow(state, outs[0].toNode, indent + 2, path);
    }
    pushLine(state, indent, "})");
    return;
  }
  const name = pickName(state, entry, TIMER_PINS, ["计时器名", "计时器", "定时器名", "定时器"], "On_Timer_Trigger");
  if (!name) return;
  pushLine(state, indent, ".on(" + quote("whenTimerIsTriggered") + ", (evt, f) => {");
  pushLine(state, indent + 2, "f.doubleBranch(f.equal(evt.timerName, " + quote(name) + "), () => {");
  walkFlow(state, outs[0].toNode, indent + 4, path);
  pushLine(state, indent + 2, "}, () => {");
  pushLine(state, indent + 2, "});");
  pushLine(state, indent, "})");
}

function compileTriggers(state) {
  const triggers = state.nodes.filter((entry) => TRIGGERS[entry.identifier]);
  if (triggers.length === 0) {
    if (state.nodes.length > 0) {
      gap(state, null, "图中没有事件触发器（Trigger.*），无法生成事件处理链");
    }
    return;
  }
  for (const entry of triggers) {
    const incoming = state.flowIn.get(entry.key) || [];
    if (incoming.length > 0) {
      gap(state, entry, "触发器不能有 flow 输入");
      continue;
    }
    // 每个 handler 是独立箭头函数作用域：局部变量（character/owner）必须按 handler 重新声明，
    // 否则第二个 handler 会引用第一个 handler 里的 const —— 宿主 tsc 直接报未定义。
    state.locals = new Map();
    state.localNames = new Set();
    state.currentCharacter = null;
    state.currentSignal = null;
    emitTrigger(state, entry, TRIGGERS[entry.identifier], 2);
  }
}

function checkOrphans(state) {
  for (const entry of state.nodes) {
    if (state.visited.has(entry.key)) continue;
    if (TRIGGERS[entry.identifier]) continue;
    if (state.dataSourceKeys.has(entry.key)) continue;
    gap(state, entry, "节点未接入 flow 流程（悬空节点）");
  }
}

function checkUnconsumedData(state) {
  for (const data of state.dataByTarget.values()) {
    if (data.consumed) continue;
    const target = state.nodeByKey.get(data.toNode);
    if (target && state.visited.has(target.key)) {
      gap(state, target, "data 连线未被语句消费：引脚 " + (data.toPin || "（空）"));
    }
  }
}

function clientResult(graph, index) {
  return compileClientGraph(graph, index);
}

function legacyClientResult(graph) {
  const id = str(graph.id) || str(graph.name) || "client-graph";
  const kind = str(graph.kind, "客户端节点图") || "客户端节点图";
  return {
    code: [
      "// 客户端图执行通道未实现（M4 负责）：" + id + "（" + kind + "）",
      "// 客户端逻辑走 lua/*.lua 或宿主编辑器侧；本图不生成 g.server handler。",
    ],
    errors: [],
    warnings: [],
  };
}

export function compileGraphCode(graph, ctx, options) {
  const g = obj(graph);
  const side = str(g.side, "server") || "server";
  if (side === "client") return clientResult(g, 0);
  if (side !== "server") {
    return {
      code: [],
      errors: [{
        code: "KNOWLEDGE_GAP",
        identifier: "",
        nodeKey: "",
        message: "未知 side：" + side + "（仅支持 server/client）",
      }],
      warnings: [],
    };
  }
  const state = createState(g, options);
  if (state.nodes.length === 0) {
    return { code: [], errors: state.errors, warnings: state.warnings };
  }
  analyzeConnections(state);
  resolveDataEdges(state);
  compileTriggers(state);
  checkOrphans(state);
  checkUnconsumedData(state);
  if (state.errors.length > 0) {
    return { code: [], errors: state.errors, warnings: state.warnings, imports: [], decode: { enums: [], refs: [] }, signals: [] };
  }
  return {
    code: state.lines,
    errors: state.errors,
    warnings: state.warnings,
    imports: Array.from(state.imports),
    decode: state.decode,
    signals: Array.from(state.signalsUsed),
  };
}

function countHandlers(code) {
  let count = 0;
  for (const line of arr(code)) {
    if (/^\s*\.(?:on|onSignal)\(/.test(line)) count += 1;
  }
  return count;
}

function countStatements(code) {
  let count = 0;
  for (const line of arr(code)) {
    if (/^\s*f\.\w+\(/.test(line)) count += 1;
  }
  return count;
}

export function compileLogic(blueprint, ctx) {
  const graphs = arr(obj(blueprint).nodeGraphs);
  const byGraph = new Map();
  const errors = [];
  const warnings = [];
  const imports = new Set();
  const decode = { enums: [], refs: [] };
  const signals = new Set();
  // 蓝图登记过的信号名：只有它们能用 .onSignal(Signal.x)（evt.params 才存在）
  const signalNames = new Set();
  for (const item of arr(obj(obj(blueprint).resources).signals)) {
    const name = str(obj(item).name).trim();
    if (name) signalNames.add(name);
  }
  const stats = { graphs: graphs.length, handlers: 0, statements: 0 };
  graphs.forEach((graph, index) => {
    const compiled = compileGraphCode(graph, ctx, { signals: signalNames });
    const id = str(obj(graph).id) || "graph-" + (index + 1);
    const entry = {
      ...compiled,
      id,
      index,
      side: str(obj(graph).side, "server") || "server",
      name: str(obj(graph).name),
    };
    if (byGraph.has(id)) warnings.push("图 id 重复：" + id + "（后出现的图覆盖前一个）");
    byGraph.set(id, entry);
    for (const error of compiled.errors) {
      errors.push({ ...error, graphId: id, graphIndex: index });
    }
    for (const warning of compiled.warnings) {
      warnings.push("图 " + id + "：" + warning);
    }
    stats.handlers += countHandlers(compiled.code);
    stats.statements += countStatements(compiled.code);
    for (const name of arr(compiled.imports)) imports.add(name);
    for (const name of arr(compiled.signals)) signals.add(name);
    for (const item of arr(compiled.decode && compiled.decode.enums)) decode.enums.push({ ...item, graphId: id });
    for (const item of arr(compiled.decode && compiled.decode.refs)) decode.refs.push({ ...item, graphId: id });
  });
  return {
    byGraph,
    errors,
    warnings,
    stats,
    // 宿主 import 名（project.mjs 按需补 genshin-ts/definitions/enum 导入）
    imports: Array.from(imports).sort(),
    // 用到的已注册信号（project.mjs 需要 import { Signal }）
    signals: Array.from(signals).sort(),
    // decode 事实：枚举线号 + 引用 ID（测试/校验断言「对号」）
    decode,
  };
}

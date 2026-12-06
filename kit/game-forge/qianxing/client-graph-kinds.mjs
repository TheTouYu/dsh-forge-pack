// qianxing/client-graph-kinds.mjs — 客户端节点图类型映射（编译器与装配计划共用）
//
// 依据宿主 docs/documentation-map.md + src/runtime/core.ts：
//   当前客户端图 API 是 g.characterSkill / g.characterControlSkill / g.creationSkill /
//   g.creationStatus / g.creationStatusDecision / g.boolFilter / g.intFilter。
//   —— 旧的 g.client() 已删除，不能再生成。
//
// GIL 侧图类型 id（assets:node-graphs create --type）：
//   20010 角色操控技能 / 20002 角色技能 / 20003 单位状态
//   20008 造物技能 / 20009 造物状态 / 20007 造物状态决策（宿主 4b2e262d 三类型均 available）
// 本模块支持 20010/20002/20008/20009/20007；过滤器（20003 等）显式返回 null，
// 由调用方报 KNOWLEDGE_GAP（不静默当成角色技能）。
//
// 匹配顺序是承重的（kind 字符串会互相包含，顺序错了会静默绑错图类型）：
//   20007「造物状态决策节点图」包含「造物状态」→ 必须先于 20009；
//   20008「造物技能节点图」包含「技能节点图」→ 必须先于 20002；
//   20010「角色操控技能节点图」包含「技能节点图」→ 必须先于 20002。
// 裸「技能节点图」仍然默认 20002（回归判据：不能因为加了 20008 就改默认）。
// 20008 的判别字段是 clientType:"creation_skill"（或 20008 / "造物技能"）：
// 蓝图 schema kind 枚举里没有「造物技能」值，契约不改，所以靠判别字段消歧。

export const CLIENT_GRAPH_KINDS = [
  {
    typeId: 20010,
    api: "characterControlSkill",
    // 入口「节点图开始」只有一个：.on("start")
    event: { name: "start", orderedPins: 0 },
    match: ["角色操控技能", "操控技能", "character_control_skill", "creation_control"],
  },
  {
    typeId: 20007,
    api: "creationStatusDecision",
    // 20007/20009 入口是「按顺序唯一执行」引脚 start1..start10（宿主 core.ts:3042/3095 注释），
    // 第一个行为固定 start1；后续语句挂在上一个行为的「失败执行」引脚。
    event: { name: "start1", orderedPins: 10 },
    match: ["造物状态决策节点图", "造物状态决策", "creation_status_decision", "creationStatusDecision", "creation_decision"],
  },
  {
    typeId: 20009,
    api: "creationStatus",
    event: { name: "start1", orderedPins: 10 },
    match: ["造物状态节点图", "造物状态", "creation_status", "creationStatus"],
  },
  {
    typeId: 20008,
    api: "creationSkill",
    // 20008 只有「节点图开始」→ .on("start")（宿主模板 zaowu-skill-graph.ts）
    event: { name: "start", orderedPins: 0 },
    match: ["造物技能节点图", "造物技能", "creation_skill", "creationSkill", "20008"],
  },
  {
    typeId: 20002,
    api: "characterSkill",
    event: { name: "start", orderedPins: 0 },
    match: ["角色技能", "技能节点图（角色/造物）", "技能节点图", "character_skill", "skill"],
  },
];

/** 蓝图 graph → {api, typeId, label} 或 null（不支持的类型）。 */
export function clientGraphKindOf(graph) {
  if (!graph || graph.side !== "client") return null;
  const haystack = [graph.kind, graph.clientType, graph.executionChannel, graph.subType]
    .filter((value) => value !== undefined && value !== null)
    .map((value) => String(value))
    .join(" ");
  for (const entry of CLIENT_GRAPH_KINDS) {
    if (entry.match.some((token) => haystack.includes(token))) return entry;
  }
  return null;
}

/** 图类型的入口事件：{name:"start"}；20009/20007 为 {name:"start1", orderedPins:10}。 */
export function clientGraphEventOf(kind) {
  const event = kind && kind.event ? kind.event : null;
  const name = event && typeof event.name === "string" && event.name.trim() ? event.name.trim() : "start";
  const pins = event ? Number(event.orderedPins) : 0;
  return { name, orderedPins: Number.isSafeInteger(pins) && pins > 0 ? pins : 0 };
}

/** 客户端图 id 段默认起点（宿主实测：段空时起始 1082130433）。 */
export const CLIENT_GRAPH_ID_BASE = 1082130433;

/** 蓝图 graph 的客户端图 id：显式 graphId/numericId，否则从段起点顺延。 */
export function clientGraphIdOf(graph, index) {
  const explicit = Number(graph && (graph.graphId ?? graph.numericId));
  if (Number.isSafeInteger(explicit) && explicit > 0) return explicit;
  return CLIENT_GRAPH_ID_BASE + index;
}

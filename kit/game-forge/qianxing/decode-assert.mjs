// qianxing/decode-assert.mjs — 注入产物（.gia）字节级断言
//
// 为什么要有这一层：编译产物里的 `@gsts:enum` 注释只证明「我们写了 3121」，
// 不证明「宿主真的把 3121 编进了 GIA」。E0 轮教训就是这个——编译/注入/读图全绿，
// 游戏里静默零帧。所以拿宿主 decode-gia 解出来的节点树做断言：
//   · 三个技能执行链节点真的存在（395 添加角色技能 / 809 创建自定义技能实例 / 817 施放指定技能实例）
//   · 槽位枚举值 3121 在「添加角色技能」节点的引脚里（bEnum.val）
//   · 反向断言：3132（CustomSkillSlot12）不出现——目标状态指 3132 时装配写 3121 = 静默零帧
//
// 依据（宿主 master@4b2e262d）：
//   tools/decode-gia.ts：输出节点在 .graph.graph.inner.graph.nodes[]，节点类型在 genericId.nodeId
//   node_data/node_id.ts：Add_Skill=395 / Create_Custom_Skill_Instance=809 / Cast_Specified_Skill_Instance=817
//   节点引脚枚举值在 pins[].value.bEnum.val（实测 2026-12-04，game_2.gia）

export const SKILL_CHAIN_NODE_IDS = {
  addCharacterSkill: 395,
  createCustomSkillInstance: 809,
  castSpecifiedSkillInstance: 817,
};

/** 从宿主 decode-gia 输出里取节点数组（容错：也接受只有 nodes 的简化对象）。 */
export function nodesOf(decoded) {
  const direct = decoded && decoded.graph && decoded.graph.graph && decoded.graph.graph.inner && decoded.graph.graph.inner.graph;
  if (direct && Array.isArray(direct.nodes)) return direct.nodes;
  if (decoded && decoded.nodes && Array.isArray(decoded.nodes)) return decoded.nodes;
  return [];
}

/** 图 id（decode-gia 输出 .graph.id.id）。 */
export function graphIdOf(decoded) {
  const id = decoded && decoded.graph && decoded.graph.id;
  const value = Number(id && id.id);
  return Number.isSafeInteger(value) ? value : null;
}

function nodeIdOf(node) {
  const value = Number(node && node.genericId && node.genericId.nodeId);
  return Number.isSafeInteger(value) ? value : null;
}

/** 收集所有引脚上的枚举值与配置 ID（bEnum.val / bId.val）。 */
export function pinValuesOf(node) {
  const enums = [];
  const configIds = [];
  for (const pin of Array.isArray(node && node.pins) ? node.pins : []) {
    const value = pin && pin.value;
    if (!value || typeof value !== "object") continue;
    const enumValue = Number(value.bEnum && value.bEnum.val);
    if (Number.isSafeInteger(enumValue)) enums.push(enumValue);
    const bId = Number(value.bId && value.bId.val);
    const type = value.itemType && value.itemType.type_server && value.itemType.type_server.type;
    if (Number.isSafeInteger(bId) && bId > 0 && type === 20) configIds.push(bId);
  }
  return { enums, configIds };
}

/** 技能执行链事实：节点是否存在、枚举值落在哪个节点的哪个引脚。 */
export function skillChainFacts(decoded) {
  const nodes = nodesOf(decoded);
  const byNodeId = new Map();
  for (const node of nodes) {
    const id = nodeIdOf(node);
    if (id === null) continue;
    const values = pinValuesOf(node);
    if (!byNodeId.has(id)) byNodeId.set(id, { count: 0, enums: [], configIds: [] });
    const entry = byNodeId.get(id);
    entry.count += 1;
    entry.enums.push(...values.enums);
    entry.configIds.push(...values.configIds);
  }
  const present = {};
  for (const [name, id] of Object.entries(SKILL_CHAIN_NODE_IDS)) {
    present[name] = byNodeId.has(id) ? byNodeId.get(id) : null;
  }
  return {
    graphId: graphIdOf(decoded),
    nodeCount: nodes.length,
    nodeIds: Array.from(byNodeId.keys()).sort((a, b) => a - b),
    present,
  };
}

/**
 * 技能执行链断言（fail closed 的判据集合，供 CLI/测试共用）。
 * options: { configId, slotWire=3121, denySlotWires=[3132], handlingWire=2810 }
 */
export function assertSkillChain(decoded, options = {}) {
  const facts = skillChainFacts(decoded);
  const slotWire = Number.isSafeInteger(Number(options.slotWire)) ? Number(options.slotWire) : 3121;
  const handlingWire = Number.isSafeInteger(Number(options.handlingWire)) ? Number(options.handlingWire) : 2810;
  const denySlots = Array.isArray(options.denySlotWires) ? options.denySlotWires.map(Number) : [3132];
  const configId = Number(options.configId);
  const checks = [];
  const push = (id, ok, detail) => checks.push({ id, ok, detail });

  for (const [name, nodeId] of Object.entries(SKILL_CHAIN_NODE_IDS)) {
    const hit = facts.present[name];
    push("node." + name, Boolean(hit), hit ? "节点 " + nodeId + " 存在（x" + hit.count + "）" : "节点 " + nodeId + " 不在图里");
  }
  if (facts.graphId !== null) push("graph.id", true, "图 id " + facts.graphId + "（节点 " + facts.nodeCount + "）");

  const add = facts.present.addCharacterSkill;
  const addEnums = add ? add.enums : [];
  push("slot.wire." + slotWire, addEnums.includes(slotWire), "添加角色技能引脚含枚举 " + slotWire + "：" + JSON.stringify(addEnums));
  push("handling.wire." + handlingWire, addEnums.includes(handlingWire), "原槽位处理枚举 " + handlingWire + "：" + JSON.stringify(addEnums));
  for (const deny of denySlots) {
    push("slot.deny." + deny, !addEnums.includes(deny), "反向断言：槽位不含 " + deny + "（" + (addEnums.includes(deny) ? "命中了！装配与状态可能错号" : "正确") + "）");
  }
  if (Number.isSafeInteger(configId) && configId > 0) {
    const addConfigs = add ? add.configIds : [];
    const createConfigs = facts.present.createCustomSkillInstance ? facts.present.createCustomSkillInstance.configIds : [];
    push("configId.add", addConfigs.includes(configId), "装配节点含技能配置 " + configId + "：" + JSON.stringify(addConfigs));
    push("configId.create", createConfigs.includes(configId), "创建实例节点含技能配置 " + configId + "：" + JSON.stringify(createConfigs));
  }
  return { ok: checks.every((check) => check.ok), checks, facts, graphId: facts.graphId, nodeCount: facts.nodeCount };
}

// qianxing/runtime-nodes.mjs — 宿主「运行时节点族」定义（不在 GIA 编辑器 558 节点目录里）
//
// 为什么单独一族：宿主 master@4b2e262d 里这三个动作是**运行时辅助函数**
// （src/definitions/nodes.ts 的 exec 节点 + src/definitions/node_modes.ts 标 beyond），
// GIA 侧没有同款编辑器节点；拿 Execution.Skill.Add_Skill（GIA「添加角色技能」，三参，
// 无 originalSlotSkillHandling）冒充会编出一条缺参数的链。所以蓝图里用 Runtime.Skill.*，
// 编译器直出 f.* 调用，知识库目录用白名单放行（adapt/map.mjs knownNodeIdentifiers）。
//
// 依据（全部读宿主源码，不凭记忆）：
// - src/definitions/nodes.ts:6870 addCharacterSkill(targetEntity, skillConfigId, skillSlot, originalSlotSkillHandling) → bigint
// - src/definitions/nodes.ts:7181 createCustomSkillInstance(characterEntity, skillConfigId) → bigint
// - src/definitions/nodes.ts:7275 castSpecifiedSkillInstance(characterEntity, skillInstanceId, checkKeyAvailability) → void
// - src/definitions/node_modes.ts: 'beyond'（超限模式可用）
// - src/runtime/server_globals.d.ts:242 player(playerId: IntValue): PlayerEntity
// - src/definitions/nodes.ts:14323/14348/14223 getListOfPlayerEntitiesOnTheField / getAllCharacterEntitiesOfSpecifiedPlayer / getPlayerEntityToWhichTheCharacterBelongs
// - src/thirdparty/Genshin-Impact-Miliastra-Wonderland-Code-Node-Editor-Pack/node_data/enum_id.ts
//   SkillSlot_CustomSkillSlot1=3121 … CustomSkillSlot12=3132；OriginalSlotSkillHandling_*=2810/2811/2812
//
// 不变量（E0 轮教训，静默零帧的来源）：技能配置里配的槽位、服务端装配用的槽位枚举、
// 客户端图绑定的技能配置，三者必须对号。槽位线号（wire）写进编译产物注释
// （// @gsts:enum:<enum>:<name>:<wire>）与 compileLogic 的 decode 事实，供校验器/测试断言。
//
// 造物技能链（2026-12-04，T-20261204-23）另有两个**客户端**运行时节点：
// - Runtime.Creation.Execute_Skill → f.executeSkill(execute:bool, skillID:int)
//   （宿主 src/definitions/client_nodes.ts:28882；仅 20009 creation_status 可用）
// - Runtime.Creation.Switch_To_Self_Execution_Status → f.switchToSelfExecutionStatus(
//   execute:bool, statusNodeGraphConfigurationID:configId, autonomousLogicParameterID:int)
//   （宿主 src/definitions/client_nodes.ts:35496；节点 id 200128；仅 20007 decision 可用）
// 宿主 20008 造物技能图只能发信号（sendSignalToServerNodeGraph），不能调这两个方法——
// 方法可用性见 src/definitions/client_method_modes.ts 的 creation_skill/creation_status/
// creation_status_decision 三段；编译器按图类型 fail closed，避免编出 tsc 报错的产物。

/** 运行时节点 identifier（蓝图 nodes[].identifier 用这个，不是 GIA 的 Execution.*）。 */
export const RUNTIME_NODE_IDS = {
  ADD_CHARACTER_SKILL: "Runtime.Skill.Add_Character_Skill",
  CREATE_SKILL_INSTANCE: "Runtime.Skill.Create_Custom_Skill_Instance",
  CAST_SKILL_INSTANCE: "Runtime.Skill.Cast_Specified_Skill_Instance",
  // 造物技能链（20009/20007 客户端图）的两个行为节点（宿主 4b2e262d 已 available）：
  // - src/definitions/client_nodes.ts:28882 execute_skill（20009 造物状态图）
  // - src/definitions/client_nodes.ts:35510 switch_to_self_execution_status（200128，20007 决策图）
  // 它们只存在于客户端图，不在服务端 GIA 节点目录，所以走 Runtime.Creation.* 族。
  EXECUTE_CREATION_SKILL: "Runtime.Creation.Execute_Skill",
  SWITCH_SELF_EXECUTION_STATUS: "Runtime.Creation.Switch_To_Self_Execution_Status",
  PRINT_SIGNAL_PARAM: "Runtime.Signal.Print_Param",
};

/** 技能槽位枚举线号（宿主 enum_id.ts；角色技能槽，写错=编译/注入全绿但游戏里静默零帧）。 */
export const SKILL_SLOT_WIRE = {
  NormalAttack: 3100,
  DashSkill: 3102,
  SprintSkill: 3102,
  Skill1E: 3111,
  Skill2Q: 3112,
  Skill3R: 3113,
  Skill4T: 3114,
  CustomSkillSlot1: 3121,
  CustomSkillSlot2: 3122,
  CustomSkillSlot3: 3123,
  CustomSkillSlot4: 3124,
  CustomSkillSlot5: 3125,
  CustomSkillSlot6: 3126,
  CustomSkillSlot7: 3127,
  CustomSkillSlot8: 3128,
  CustomSkillSlot9: 3129,
  CustomSkillSlot10: 3130,
  CustomSkillSlot11: 3131,
  CustomSkillSlot12: 3132,
  CustomSkillSlot13: 3133,
  CustomSkillSlot14: 3134,
  CustomSkillSlot15: 3135,
};

/** 原槽位技能处理方式线号（OriginalSlotSkillHandling / TopOfStackSkillDestructionType 同线号）。 */
export const SLOT_HANDLING_WIRE = {
  Destroy: 2810,
  KeepSlotRelation: 2811,
  PreserveSlotBinding: 2811,
  DetachFromSlotRelation: 2812,
  RemoveSlotBinding: 2812,
};

/** 默认槽位：自定义技能槽 1（3121）。E0 反例：目标状态指向 3132，装配写 3121 = 静默零帧。 */
export const DEFAULT_SKILL_SLOT = "CustomSkillSlot1";
export const DEFAULT_SLOT_HANDLING = "Destroy";

/**
 * 技能配置 ID 段（宿主 docs/game-engine-knowledge/gil-nodegraph-semantics.md 实测）：
 *   f2=36 → 0x49400001(1228931073)  f2=6 → 0x41800001(1098907649)  f2=28 → 0x47000001(1191182337)
 * 用错段不会报错：CLI 照收，编辑器加载时把配置迁到正确段的 id（实测 2026-12-04：
 * 模板 6 写 1228931074 → 编辑器改成 1098907649），图里 configId 常量变成悬空引用，
 * addCharacterSkill / createCustomSkillInstance 返回空 → cast 空转 → 客户端图零执行。
 */
export const SKILL_CONFIG_ID_SEGMENT = {
  6: 0x41800001,
  36: 0x49400001,
  28: 0x47000001,
};

/** 段内判据：base .. base+0x100000（段宽按宿主样本保守取值）。未知模板不拦。 */
export function skillConfigIdInSegment(templateId, id) {
  const base = SKILL_CONFIG_ID_SEGMENT[Number(templateId)];
  if (!base) return true;
  const value = Number(id);
  return Number.isSafeInteger(value) && value >= base && value < base + 0x100000;
}

/**
 * 造物链的缺省参数（与宿主模板/编辑器默认一致，且必须写进生成行，不能只在文档里约定）：
 * - executeSkill 第二参 = 造物技能管理里第 1 个引用（序号从 1 起）；
 * - switchToSelfExecutionStatus 第三参 = 造物属性「自主逻辑参数」里的 模板_1。
 * 状态节点图配置ID 没有缺省：它是 20009 图 id，猜不出来，必须显式给。
 */
export const CREATION_SKILL_DEFAULT_INDEX = 1;
export const CREATION_AUTONOMY_DEFAULT_INDEX = 1;

/**
 * 正整数引脚归一（技能序号 / 自主逻辑参数序号）：接受 1 / "1" / 1n；
 * 缺失、0、负数、小数、非数字一律 null（调用方按缺省或 KNOWLEDGE_GAP 处理，不静默取 0）。
 */
export function positiveIntegerOf(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return null;
  if (typeof value === "bigint") {
    if (value <= 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(value);
  }
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return null;
  const num = Number(text);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

/** 客户端图类型 ↔ 技能配置模板硬约束（宿主 fail closed：6↔20002、36↔20010、28↔20008）。 */
export const SKILL_TEMPLATE_GRAPH_TYPE = {
  6: 20002,
  36: 20010,
  28: 20008,
};

export const SKILL_TEMPLATE_NAMES = {
  6: "自定义技能",
  36: "普通技能",
  28: "自定义造物",
};

/** 模板名/序号归一：接受 6/28/36、"自定义技能"、"普通技能"、"自定义造物"。 */
export function skillTemplateIdOf(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "number" && Number.isInteger(value)) return SKILL_TEMPLATE_GRAPH_TYPE[value] ? value : null;
  const text = String(value).trim();
  if (/^\d+$/.test(text)) {
    const num = Number(text);
    return SKILL_TEMPLATE_GRAPH_TYPE[num] ? num : null;
  }
  for (const [id, name] of Object.entries(SKILL_TEMPLATE_NAMES)) {
    if (text.includes(name)) return Number(id);
  }
  return null;
}

/** 角色实体寻址表达式（角色不可 GUID 查询；player(1n) 已由宿主 verify/d2-client 模板验证）。 */
export function characterExpression(playerId = 1) {
  const id = Number.isFinite(Number(playerId)) ? Math.trunc(Number(playerId)) : 1;
  return (
    "f.getCorrespondingValueFromList(f.getAllCharacterEntitiesOfSpecifiedPlayer(player(" +
    id +
    "n)), 0n)"
  );
}

/** 角色所属玩家表达式（实例 ID 的官方中转宿主）。 */
export function ownerExpression(character) {
  return "f.getPlayerEntityToWhichTheCharacterBelongs(" + character + ")";
}

/** 槽位名归一：接受 CharacterSkillSlot.CustomSkillSlot1 / character_skill_slot_custom_skill_slot_1 / CustomSkillSlot1。 */
export function slotNameOf(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (!text) return null;
  // 也接受线号（3121/3132）：占位写法常见于迁移表，编译期归一成枚举名
  if (/^\d+$/.test(text)) {
    const wire = Number(text);
    for (const [name, id] of Object.entries(SKILL_SLOT_WIRE)) {
      if (id === wire) return name;
    }
    return null;
  }
  const bare = text
    .replace(/^CharacterSkillSlot\./, "")
    .replace(/^character_skill_slot_/, "")
    .replace(/(^|_)([a-z])/g, (_all, _sep, ch) => ch.toUpperCase())
    .replace(/_(\d)/g, "$1");
  if (SKILL_SLOT_WIRE[bare] !== undefined) return bare;
  const normalized = text.replace(/^CharacterSkillSlot\./, "");
  return SKILL_SLOT_WIRE[normalized] !== undefined ? normalized : null;
}

/** 原槽位处理归一（同上三种写法）。 */
export function handlingNameOf(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) {
    const wire = Number(text);
    for (const [name, id] of Object.entries(SLOT_HANDLING_WIRE)) {
      if (id === wire) return name;
    }
    return null;
  }
  const bare = text.replace(/^(OriginalSlotSkillHandling|TopOfStackSkillDestructionType)\./, "");
  return SLOT_HANDLING_WIRE[bare] !== undefined ? bare : null;
}

/** 运行时节点目录（校验器白名单 + 文档用）；pins 是编译器认的引脚名。 */
export const RUNTIME_NODES = [
  {
    key: "Add_Character_Skill",
    identifier: RUNTIME_NODE_IDS.ADD_CHARACTER_SKILL,
    name: "添加角色技能",
    category: "Execution",
    side: "server",
    summary: "为角色装配技能配置（返回被切换出去的技能实例 ID；不装配则 create 可能为空）",
    pins: {
      flowIn: ["FlowIn"],
      flowOut: ["FlowOut"],
      inputs: [
        { identifier: "目标实体", type: "Ety", label: "目标实体", note: "缺省=玩家 1 的角色实体" },
        { identifier: "技能配置ID", type: "Cfg", label: "技能配置ID" },
        { identifier: "技能槽位", type: "E<SLOT>", label: "技能槽位", note: "缺省 CustomSkillSlot1（3121）" },
        { identifier: "原槽位处理", type: "E<SLOT>", label: "原槽位处理", note: "缺省 Destroy（2810）" },
        { identifier: "输出变量名", type: "Str", label: "输出变量名", note: "可选：接住返回的技能实例 ID" },
      ],
      outputs: [],
    },
  },
  {
    key: "Create_Custom_Skill_Instance",
    identifier: RUNTIME_NODE_IDS.CREATE_SKILL_INSTANCE,
    name: "创建自定义技能实例",
    category: "Execution",
    side: "server",
    summary: "创建技能实例并落库到玩家自定义变量/节点图变量（cast 吃实例 ID，不是配置 ID）",
    pins: {
      flowIn: ["FlowIn"],
      flowOut: ["FlowOut"],
      inputs: [
        { identifier: "目标实体", type: "Ety", label: "目标实体" },
        { identifier: "技能配置ID", type: "Cfg", label: "技能配置ID" },
        { identifier: "实例变量名", type: "Str", label: "实例变量名", note: "缺省 技能实例ID" },
        { identifier: "变量宿主", type: "Str", label: "变量宿主", note: "玩家（缺省）/ 节点图" },
        { identifier: "输出变量名", type: "Str", label: "输出变量名", note: "可选：同 handler 内直连 cast" },
      ],
      outputs: [],
    },
  },
  {
    key: "Cast_Specified_Skill_Instance",
    identifier: RUNTIME_NODE_IDS.CAST_SKILL_INSTANCE,
    name: "施放指定技能实例",
    category: "Execution",
    side: "server",
    summary: "按实例 ID 施放（模板 36 需操控状态，程序化施放静默无效）",
    pins: {
      flowIn: ["FlowIn"],
      flowOut: ["FlowOut"],
      inputs: [
        { identifier: "目标实体", type: "Ety", label: "目标实体" },
        { identifier: "实例变量名", type: "Str", label: "实例变量名", note: "缺省 技能实例ID" },
        { identifier: "变量宿主", type: "Str", label: "变量宿主", note: "玩家（缺省）/ 节点图" },
        { identifier: "实例ID", type: "Int", label: "实例ID", note: "可选：直接给整数或表达式，优先于变量名" },
        { identifier: "校验按键", type: "Bol", label: "校验按键", note: "缺省 false（不校验按键可用）" },
      ],
      outputs: [],
    },
  },
  {
    key: "Execute_Creation_Skill",
    identifier: RUNTIME_NODE_IDS.EXECUTE_CREATION_SKILL,
    name: "执行技能（造物状态图）",
    category: "Execution",
    side: "client",
    summary: "20009 造物状态图行为：executeSkill(是否执行, 技能序号)；只存在于 creation_status 图（宿主 client_method_modes.ts:488）",
    pins: {
      flowIn: ["FlowIn"],
      flowOut: ["FlowOut"],
      inputs: [
        { identifier: "是否执行", type: "Bol", label: "是否执行", default: true, note: "缺省 true（宿主模板 f.executeSkill(true, 1n)）" },
        {
          identifier: "技能序号",
          type: "Int",
          label: "技能序号",
          default: 1,
          note: "正整数；= 编辑器「造物技能管理」里引用技能的序号（第 1 个 = 1），写错 = 静默零 f22",
        },
      ],
      outputs: [],
    },
  },
  {
    key: "Switch_To_Self_Execution_Status",
    identifier: RUNTIME_NODE_IDS.SWITCH_SELF_EXECUTION_STATUS,
    name: "切换自身执行状态（造物决策图）",
    category: "Execution",
    side: "client",
    summary: "20007 造物状态决策图：switchToSelfExecutionStatus(是否执行, 状态节点图配置ID, 自主逻辑参数序号)；宿主节点 200128",
    pins: {
      flowIn: ["FlowIn"],
      flowOut: ["FlowOut"],
      inputs: [
        { identifier: "是否执行", type: "Bol", label: "是否执行", default: true, note: "缺省 true" },
        {
          identifier: "状态节点图配置ID",
          type: "Cfg",
          label: "状态节点图配置ID",
          note: "必填：同蓝图 20009 造物状态图的 numericId（不是技能配置 id）",
        },
        {
          identifier: "自主逻辑参数序号",
          type: "Int",
          label: "自主逻辑参数序号",
          default: 1,
          note: "缺省 1 = 编辑器「自主逻辑参数」里初始生效的 模板_1（只影响入战/脱战/领地等，不决定行为本体）",
        },
      ],
      outputs: [],
    },
  },
  {
    key: "Print_Signal_Param",
    identifier: RUNTIME_NODE_IDS.PRINT_SIGNAL_PARAM,
    name: "打印信号参数",
    category: "Execution",
    side: "server",
    summary: "onSignal handler 内打印 evt.params.<参数名>（验收「服务端收到参数」的证据）",
    pins: {
      flowIn: ["FlowIn"],
      flowOut: ["FlowOut"],
      inputs: [
        { identifier: "参数名", type: "Str", label: "参数名", note: "信号注册时的参数名，如 tag/val" },
        { identifier: "参数类型", type: "Str", label: "参数类型", note: "str（缺省）/ int / bool" },
      ],
      outputs: [],
    },
  },
];

/** 运行时节点 identifier 集合（校验器白名单）。 */
export function runtimeNodeIdentifiers() {
  const set = new Set();
  for (const node of RUNTIME_NODES) {
    set.add(node.identifier);
    set.add(node.key);
  }
  return set;
}

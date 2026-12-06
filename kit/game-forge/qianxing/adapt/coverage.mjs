// qianxing/adapt/coverage.mjs — 覆盖评分与适配报告（零依赖）
// 评分口径（全模块唯一实现见 ../blueprint/constants.mjs scoreCoverage）：
//   supported = 1 分 / approximated = 0.6 分 / unsupported = 0 分；
//   score = 加权和 / 参与评分的特性数 * 100（保留 1 位小数）。
// 哪些特性参与评分由 convert 根据 spec 实际内容声明（decisions），避免把游戏没有的能力算进分母。

import { COVERAGE_WEIGHTS, isNonEmptyString, scoreCoverage } from "../blueprint/constants.mjs";

// 特性目录：key 稳定（blueprint.adapt.features / coverage 数组里都用它）
export const FEATURES = [
  {
    key: "hero",
    label: "英雄/角色",
    status: "supported",
    qianxing: ["角色", "职业", "角色技能", "能力单元"],
    doc: "mh3ecor1x5cm",
    note: "英雄模板 + 职业 + 技能节点图 + 能力单元",
  },
  {
    key: "hero.mechanic",
    label: "英雄专属机制（资源/叠层/标记）",
    status: "approximated",
    from: "GF 专属资源/叠层机制",
    to: "技能资源 + 单位状态叠层",
    doc: "mh6ate95agb6",
    note: "GF 资源没有 1:1 平台概念，需节点图维护层数并调参",
  },
  {
    key: "weapon",
    label: "武器/基础攻击",
    status: "approximated",
    from: "GF 武器弹道（连发/散射/环绕）",
    to: "技能 + 能力单元 + 道具",
    doc: "mho81frl33im",
    note: "弹道模式需在千星技能节点图/时间轴重做",
  },
  {
    key: "enemy",
    label: "敌人",
    status: "supported",
    qianxing: ["造物", "基础战斗属性", "仇恨配置"],
    doc: "mhufqo0c0tqw",
    note: "敌人 → 基础造物模板",
  },
  {
    key: "enemy.behavior",
    label: "敌人行为（摇摆/冲刺/瞬移）",
    status: "approximated",
    from: "GF behavior 引擎函数",
    to: "基础运动器 + 寻路阻挡 + 节点图",
    doc: "mhnmcmipncrg",
    note: "行为参数需在节点图里人工调",
  },
  {
    key: "boss",
    label: "Boss",
    status: "supported",
    qianxing: ["复杂造物", "技能", "单位状态"],
    doc: "mhb8nl0w8cao",
    note: "Boss → 复杂造物 + 造物技能 + 阶段单位状态",
  },
  {
    key: "boss.phases",
    label: "Boss 阶段/弹幕模式",
    status: "approximated",
    from: "GF 数值分段 phases",
    to: "造物状态决策节点图 + 阶段单位状态",
    doc: "mhjwjrr5n73i",
    note: "阶段状态机需要手工编排",
  },
  {
    key: "wave",
    label: "波次/刷怪",
    status: "supported",
    qianxing: ["关卡实体", "实体节点图", "实体布设组"],
    doc: "mh3pgiraqkiu",
    note: "波次 → wave-spawn 节点图模板 + 刷怪点",
  },
  {
    key: "chapter",
    label: "章节/关卡",
    status: "supported",
    qianxing: ["关卡", "关卡结算", "奇域任务"],
    doc: "mhx1du08nhwo",
    note: "章节 → 关卡 + 结算 + 奇域任务目标",
  },
  {
    key: "growth",
    label: "成长系统",
    status: "approximated",
    from: "GF growth 维度/解锁曲线",
    to: "技能 + 装备 + 奇域礼盒 + 角色等级 + 局内存档",
    doc: "mhjdhpi4sd10",
    note: "每个成长维度落点不同，需逐条人工映射",
  },
  {
    key: "story",
    label: "剧情/演出",
    status: "approximated",
    from: "GF 13 种 beat（含镜头/淡入淡出/立绘）",
    to: "文本气泡 + 弹窗控件 + 多语言 + 演出",
    doc: "mhk59aiqtwyk",
    note: "台词/选择可直接映射；镜头与转场需用千星演出重做",
  },
  {
    key: "hud",
    label: "HUD/界面",
    status: "supported",
    qianxing: ["客户端控件树（11 类）", "客户端 Lua 脚本", "客户端控件容器"],
    doc: "mhtakr07vej4",
    note: "本模块主战场：客户端控件 + Lua（宿主 xgenshin-ts 部分支持）",
  },
  {
    key: "hud.tween",
    label: "补间/序列动画",
    status: "supported",
    qianxing: ["game.Tween", "game.TweenSequence", "Enum.EaseType（31 缓动）"],
    doc: "mhtakr07vej4",
    note: "官方 Tween API 是 7.1 设计缺口 #10 的补齐点",
  },
  {
    key: "collect",
    label: "收集/道具",
    status: "supported",
    qianxing: ["道具", "背包", "掉落物"],
    doc: "mhbgx0rspbqu",
    note: "收集物 → 道具/掉落物 + 背包展示",
  },
  {
    key: "achievement",
    label: "成就",
    status: "supported",
    qianxing: ["成就"],
    doc: "mh65jrr2yj3i",
    note: "成就条件在编辑器配置，进度用变量维护",
  },
  {
    key: "save",
    label: "存档",
    status: "approximated",
    from: "GF localStorage/自定义存档结构",
    to: "局内存档 + 自定义变量",
    doc: "mhzcw29qjjma",
    note: "存档结构迁移需单独验证",
  },
  {
    key: "telemetry",
    label: "遥测/玩家数据",
    status: "unsupported",
    reason: "千星未提供自定义遥测上报 API，GF 遥测管线无法在局内回传",
    mitigation: "构建期静态校验/难度校准报告；局内统计落局内存档或平台排行榜，导出后离线分析",
    doc: "mho2rt9ir6ay",
  },
  {
    key: "difficulty",
    label: "动态难度",
    status: "unsupported",
    reason: "千星无运行时动态难度 API，难度只能静态配置",
    mitigation: "用关卡数值/单位状态倍率表达难度档位；构建期做难度校准，局内不自适应",
    doc: "mhd7nxrfa8im",
  },
];

export function featureByKey(key) {
  return FEATURES.find((feature) => feature.key === key) ?? null;
}

// decisions: { [featureKey]: { active?, status?, note?, count? } }
// 只有声明 active 的特性参与评分；未声明视为游戏没有该特性。
export function buildCoverage(decisions = {}) {
  const supported = [];
  const approximated = [];
  const unsupported = [];
  for (const feature of FEATURES) {
    const decision = decisions[feature.key];
    if (!decision || decision.active === false) continue;
    const status = decision.status || feature.status;
    if (status === "supported") {
      supported.push(feature.key);
    } else if (status === "approximated") {
      approximated.push({
        feature: feature.key,
        from: decision.from || feature.from || feature.label,
        to: decision.to || feature.to || "",
        note: decision.note || feature.note || "",
      });
    } else if (status === "unsupported") {
      unsupported.push({
        feature: feature.key,
        reason: decision.reason || feature.reason || "",
        mitigation: decision.mitigation || feature.mitigation || "",
      });
    } else {
      throw new Error("未知覆盖状态：" + status + "（feature=" + feature.key + "）");
    }
  }
  const coverage = { supported, approximated, unsupported, score: 0 };
  coverage.score = scoreCoverage(coverage).score;
  return coverage;
}

// 审计明细：convert 写入 blueprint.adapt.features，便于回查每条特性的文档锚点
export function coverageAudit(decisions = {}) {
  const rows = [];
  for (const feature of FEATURES) {
    const decision = decisions[feature.key];
    if (!decision || decision.active === false) continue;
    const status = decision.status || feature.status;
    rows.push({
      feature: feature.key,
      label: feature.label,
      status,
      doc: feature.doc,
      ...(decision.note ? { note: decision.note } : {}),
      ...(decision.count != null ? { count: decision.count } : {}),
    });
  }
  return rows;
}

// 从 blueprint.coverage 重算评分（结构不变，只重算 score / 统计，用于 validate 交叉校验）
export function computeCoverage(blueprint) {
  const coverage = blueprint && blueprint.coverage;
  if (!coverage || typeof coverage !== "object") {
    return { considered: 0, supported: 0, approximated: 0, unsupported: 0, weighted: 0, score: 0, missing: true };
  }
  return scoreCoverage(coverage);
}

// 适配报告：覆盖 + 限制 + 待办 + 结构统计（确定性，不含时间戳）
export function buildReport(blueprint, options = {}) {
  if (!blueprint || typeof blueprint !== "object") {
    throw new Error("buildReport 需要 blueprint 对象");
  }
  const coverage = blueprint.coverage ?? { supported: [], approximated: [], unsupported: [], score: 0 };
  const policy = blueprint.limits ?? { estimates: {}, warnings: [] };
  const warnings = [];
  for (const item of coverage.unsupported ?? []) {
    warnings.push({ code: "COVERAGE_UNSUPPORTED", severity: "med", feature: item.feature, message: item.reason + (item.mitigation ? "；缓解：" + item.mitigation : "") });
  }
  for (const item of coverage.approximated ?? []) {
    warnings.push({ code: "COVERAGE_APPROXIMATED", severity: "low", feature: item.feature, message: item.from + " → " + item.to + (item.note ? "（" + item.note + "）" : "") });
  }
  for (const warning of policy.warnings ?? []) {
    if (warning && warning.code) warnings.push(warning);
  }
  const controls = [];
  for (const panel of blueprint.ui ?? []) collectControls(panel && panel.controls, controls);
  return {
    schemaVersion: 1,
    generatedBy: "game-forge/qianxing-adapter",
    game: blueprint.game?.id ?? null,
    target: blueprint.target ?? null,
    coverage,
    limits: policy,
    openQuestions: Array.isArray(blueprint.openQuestions) ? blueprint.openQuestions.slice() : [],
    buildSteps: Array.isArray(blueprint.buildSteps) ? blueprint.buildSteps.length : 0,
    warnings,
    counts: {
      scenes: (blueprint.scenes ?? []).length,
      templates: (blueprint.templates ?? []).length,
      nodeGraphs: (blueprint.nodeGraphs ?? []).length,
      uiPanels: (blueprint.ui ?? []).length,
      uiControls: controls.length,
      contentItems: (blueprint.content?.items ?? []).length,
      quests: (blueprint.content?.quests ?? []).length,
      achievements: (blueprint.content?.achievements ?? []).length,
      localization: (blueprint.content?.localization ?? []).length,
      story: (blueprint.content?.story ?? []).length,
      assets: (blueprint.assets ?? []).length,
      features: coverage.supported.length + coverage.approximated.length + coverage.unsupported.length,
    },
    ...(options.extraWarnings ? { extraWarnings: options.extraWarnings } : {}),
  };
}

export function collectControls(controls, out = []) {
  if (!Array.isArray(controls)) return out;
  for (const control of controls) {
    if (!control || typeof control !== "object") continue;
    out.push(control);
    collectControls(control.children, out);
  }
  return out;
}

export { COVERAGE_WEIGHTS, scoreCoverage };

// qianxing/generate/manual.mjs — 分阶段编辑器构建手册（build-manual.md）
//
// 输出面向奇匠的人工操作序列：每个阶段有目标、预计时长、步骤（动作/编辑器路径/验证点）。
// 与产物联动：客户端控件面板、Lua 脚本、节点图 DSL、数据表、资产计划全部指到本包内路径。
import { FENCE, asObject, asString, ensureArray, mdTable } from "./util.mjs";
import { skillTemplateIdOf } from "../runtime-nodes.mjs";
import { clientGraphKindOf } from "../client-graph-kinds.mjs";

export const MANUAL_DOC = { entry: "mh29wpicgvh0", clientApi: "mhtakr07vej4", clientTutorial: "mhbgxf0nynww" };

function counts(blueprint) {
  const blue = asObject(blueprint);
  const scenes = ensureArray(blue.scenes);
  const templates = ensureArray(blue.templates);
  const combat = asObject(blue.combat);
  const content = asObject(blue.content);
  return {
    scenes: scenes.length,
    entities: scenes.reduce((sum, scene) => sum + ensureArray(scene.entities).length, 0),
    templates: templates.length,
    abilities: ensureArray(combat.abilities).length,
    unitStates: ensureArray(combat.unitStates).length,
    skills: ensureArray(combat.skills).length,
    factions: ensureArray(combat.factions).length,
    nodeGraphs: ensureArray(blue.nodeGraphs).length,
    items: ensureArray(content.items).length,
    quests: ensureArray(content.quests).length,
    achievements: ensureArray(content.achievements).length,
    localization: ensureArray(content.localization).length,
  };
}

function step(action, detail, editorPath, verify) {
  return { action, detail, editorPath, verify };
}

function renderSteps(steps) {
  const lines = [];
  lines.push(mdTable(
    ["#", "动作", "编辑器路径 / 命令", "详情", "验证点"],
    steps.map((item, index) => [
      index + 1,
      item.action,
      item.editorPath,
      item.detail,
      item.verify,
    ])
  ));
  return lines.join("\n");
}

function phaseBlock(phase, title, goal, minutes, steps) {
  const lines = [];
  lines.push("## " + phase + " " + title);
  lines.push("");
  lines.push("- 目标：" + goal);
  lines.push("- 预计：" + minutes + " 分钟");
  lines.push("");
  lines.push(renderSteps(steps));
  lines.push("");
  return lines.join("\n");
}

function hostCommandsSection(ctx) {
  const hostCommands = ctx.models.hostCommands || { commands: [], fallbackCommands: [] };
  const scriptCommands = (ctx.models.lua && ctx.models.lua.scriptCommands) || { commands: [] };
  const lines = [];
  lines.push("## 宿主 CLI 速查（xgenshin-ts，CLI 优先 / 手工兜底）");
  lines.push("");
  lines.push("客户端控件容器与客户端控件：");
  lines.push("");
  lines.push(FENCE + "bash");
  for (const command of ensureArray(hostCommands.commands).slice(0, 16)) {
    lines.push("gsts " + asString(command.cmd) + " " + ensureArray(command.args).join(" "));
  }
  if (ensureArray(hostCommands.commands).length === 0) lines.push("gsts assets:ui create --type client-container --on layout:默认布局 --name <容器名>");
  lines.push(FENCE);
  lines.push("");
  lines.push("客户端脚本登记（lua/*.lua → 地图脚本表）：");
  lines.push("");
  lines.push(FENCE + "bash");
  for (const command of ensureArray(scriptCommands.commands)) {
    lines.push("gsts " + asString(command.cmd) + " " + ensureArray(command.args).join(" "));
  }
  lines.push(FENCE);
  lines.push("");
  lines.push("写回纪律：所有 create/register 默认 dry-run；确认候选后追加 --write --yes（宿主自动备份）。");
  lines.push("");
  return lines.join("\n");
}

export function generateManualContent(blueprint, ctx) {
  const blue = asObject(blueprint);
  const c = counts(blue);
  const target = asObject(blue.target);
  const game = asObject(blue.game);
  const modelCtl = ctx.models.controls || { counts: { panels: 0, controls: 0 }, panels: [] };
  const lua = ctx.models.lua || { checkReport: { summary: { files: 0, ok: 0, failed: 0, errors: 0 } } };
  const node = ctx.models.nodegraph || { logicPlan: { counts: { graphs: 0, server: 0, client: 0, nodes: 0, connections: 0 } } };
  const project = ctx.models.project || { hostUsed: false, compile: null };
  const tables = ctx.models.tables || { counts: {} };
  const assets = ctx.models.assets || { summary: { total: 0, iconsReusable: 0, modelNeeds: 0 } };
  const limits = asObject(blue.limits);
  const coverage = asObject(blue.coverage);

  const lines = [];
  lines.push("# 千星奇域构建手册：" + (game.name || game.id || "未命名游戏"));
  lines.push("");
  lines.push("> 由 GameForge qianxing 生成（qianxing/generate/manual.mjs）。按阶段顺序在千星沙箱编辑器中执行；");
  lines.push("> 每步都有编辑器路径与验证点。CLI 路径优先（宿主 xgenshin-ts），失败时按「编辑器路径」手工兜底。");
  lines.push("> 官方入口：https://act.mihoyo.com/ys/ugc/tutorial/detail/" + MANUAL_DOC.entry + "；客户端 API：" + MANUAL_DOC.clientApi + "。");
  lines.push("");
  lines.push("## 0. 产物与蓝图摘要");
  lines.push("");
  lines.push(mdTable(["项", "值"], [
    ["游戏", (game.name || "-") + "（" + (game.id || "-") + "）"],
    ["目标平台", "千星奇域（" + (target.platform || "qianxing") + "）"],
    ["编辑器版本", target.editorVersion || "-"],
    ["模式 / 人数", (target.mode || "-") + " / " + (target.players === undefined ? "-" : target.players + " 人")],
    ["场景 / 实体", c.scenes + " / " + c.entities],
    ["实体元件", c.templates],
    ["战斗：能力/状态/技能/阵营", c.abilities + " / " + c.unitStates + " / " + c.skills + " / " + c.factions],
    ["节点图（服务端/客户端）", node.logicPlan.counts.graphs + "（" + node.logicPlan.counts.server + "/" + node.logicPlan.counts.client + "）"],
    ["客户端控件面板/控件", modelCtl.counts.panels + " / " + modelCtl.counts.controls],
    ["Lua 脚本（静态校验）", lua.checkReport.summary.files + " 个（通过 " + lua.checkReport.summary.ok + "，失败 " + lua.checkReport.summary.failed + "）"],
    ["数据表行数", tables.counts.dataRows === undefined ? "-" : tables.counts.dataRows],
    ["资产需求（图标/模型）", assets.summary.total + "（" + assets.summary.iconsReusable + "/" + assets.summary.modelNeeds + "）"],
    ["覆盖率得分", coverage.score === undefined ? "-" : coverage.score],
    ["宿主工程", project.hostUsed ? "qianxing/host createProject（宿主接入）" : "内置 fallback（宿主未接入）"],
  ]));
  lines.push("");
  lines.push("本包产物：");
  lines.push("");
  lines.push(FENCE + "text");
  for (const file of ensureArray(ctx.writer.files).slice().sort()) lines.push(file);
  lines.push(FENCE);
  lines.push("");
  lines.push(hostCommandsSection(ctx));

  const phase1 = phaseBlock("1", "准备（环境 / 宿主 / 地图）", "确认编辑器版本、宿主可用、地图与 inject 配置就绪，并完成备份。", 15, [
    step("确认编辑器版本", "官方 7.2 与 7.1 客户端控件差异以正式服文档为准；版本不一致时先核对客户端控件 API 变更。", "千星沙箱 → 帮助/版本信息", "版本号 = " + (target.editorVersion || "蓝图目标版本")),
    step("探测宿主", "在 GameForge 仓库执行：forge qianxing host detect --host " + (asString(asObject(asObject(blue.host)).root) || "<xgenshin-ts 仓库路径>"), "命令行（宿主仓库）", "输出 found=true、built=true；否则先在宿主仓库 npm ci && npm run build"),
    step("准备地图与注入参数", "创建/打开地图，把 mapId、nodeGraphId、playerId 写入 host-project/gsts.config.ts 的 inject 段（由蓝图 host.inject 生成，需按实际地图修正）。", "千星沙箱 → 地图管理 / host-project/gsts.config.ts", "gsts.config.ts 的 inject.mapId 与地图槽 ID 一致"),
    step("备份存档", "协作模式下存档拆 64 分片，编辑他人分片的资产归属不变；改动前备份存档目录。", "文件 → 打开存档目录 → 复制备份", "备份文件存在且可回滚"),
  ]);

  const sceneSteps = ensureArray(blue.scenes).map((scene) => step(
    "白盒场景：" + asString(scene.name, scene.id),
    "地形样式=" + asString(asObject(scene.terrain).style, "白盒") + "；实体 " + ensureArray(scene.entities).length + " 个，出生点 " + ensureArray(scene.spawnPoints).length + " 个。" + asString(asObject(scene.terrain).notes, ""),
    "千星沙箱 → 场景编辑 → 地形（白盒优先）",
    "试玩可达所有关键区域；镜头不穿模；尺寸与蓝图 terrain.size 一致"
  ));
  const phase2 = phaseBlock("2", "地形白盒", "用白盒地形先验收空间/可达性/镜头，避免等美术阻塞玩法。", 30 + c.scenes * 10, sceneSteps.length > 0 ? sceneSteps : [
    step("创建地形", "蓝图未给场景：先建一个白盒试验场。", "千星沙箱 → 场景编辑 → 地形", "可以进入并移动"),
  ]);

  const templateSteps = ensureArray(blue.templates).map((template) => step(
    "实体元件：" + asString(template.name, template.id),
    "类别=" + asString(template.category) + "；组件 " + ensureArray(template.components).length + "；节点图 " + ensureArray(template.nodeGraphIds).join(",") + "。" + asString(template.notes, ""),
    "千星沙箱 → 实体/元件管理",
    "元件可放置且组件生效；引用的节点图/变量存在"
  ));
  const entitySteps = ensureArray(blue.scenes).flatMap((scene) => ensureArray(scene.entities).slice(0, 8).map((entity) => step(
    "布设实体：" + asString(entity.name, entity.id),
    "场景=" + asString(scene.id) + "；类别=" + asString(entity.category) + "；位置=" + JSON.stringify(asObject(entity.position)) + "；组件 " + ensureArray(entity.components).length + "。",
    "千星沙箱 → 场景编辑 → 实体放置",
    "实体出现在蓝图坐标，组件/变量与蓝图一致"
  )));
  const phase3 = phaseBlock("3", "实体元件", "把 GameForge 实体/预制体映射为千星实体与元件，先跑通布设。", 40 + (c.templates + c.entities) * 3, templateSteps.concat(entitySteps).length > 0 ? templateSteps.concat(entitySteps) : [
    step("创建元件与实体", "蓝图未给模板：按玩法需要先建最小实体。", "千星沙箱 → 实体/元件管理", "实体可正常生成"),
  ]);

  const combatSteps = [
    step("能力单元（" + c.abilities + "）", "按 data/abilities.csv 配置：id/name/kind/params/effects。", "战斗预设 → 能力单元", "逐行对照 CSV；模板试放无报错"),
    step("单位状态（" + c.unitStates + "）", "按 data/unit-states.csv 配置持续时间/可叠加/修饰器。", "战斗预设 → 单位状态", "状态可施加/移除"),
    step("技能（" + c.skills + "）", "按 data/skills.csv 配置拥有者类型/冷却/节点图挂载。", "战斗预设 → 技能", "技能可释放且冷却正确"),
    step("阵营关系（" + c.factions + "）", "按 data/factions.csv 配置敌对/中立/友好。", "战斗预设 → 阵营", "攻击判定符合关系表"),
  ];
  const phase4 = phaseBlock("4", "战斗预设", "把能力单元/单位状态/技能/阵营按数据表落进编辑器。", 35 + c.abilities * 2, combatSteps);

  const graphSteps = node.logicPlan.graphs.map((graph) => step(
    "节点图：" + graph.name + "（" + graph.id + "）",
    "类型=" + graph.kind + "；端=" + graph.side + "；挂载=" + graph.mount + "；规格=nodegraph/" + graph.slug + ".dsl.md；节点/连线=" + graph.nodeCount + "/" + graph.connectionCount + "。",
    "宿主编译 → 千星沙箱 → 节点图编辑器（挂载点按 DSL「挂载」）",
    "节点图可打开且节点/连线与 DSL 一致；编译产物存在于 host-project/dist"
  ));
  const phase5Steps = [
    step("生成/补齐 TS 骨架", "host-project/src/game.ts 已按服务端图生成 g.server 骨架；按 DSL 执行流补 .on 处理函数。", "host-project/src/game.ts", "tsc/宿主编译无类型错误（宿主依赖就绪时）"),
    step("宿主编译（只校验）", "node <host>/bin/gsts.mjs -c host-project/gsts.config.ts --noinject", "命令行（宿主仓库）", "退出码 0，host-project/dist 出现产物"),
    step("注入地图（写回）", "去掉 --noinject 执行；宿主会备份并写回 .gil。", "命令行（宿主仓库）", "assets:mounts list 能看到对应图挂载"),
  ].concat(graphSteps);
  // 角色技能的可用类型由「职业配置」决定（2026-12-04 用户实机确认）：瞬发/长按/普通/连段/瞄准/空中/套组
  // 都要在职业里勾选对应技能类型，否则 cast 链跑通也放不出来。套件不自动化这一步，只在手册里引导。
  const characterSkillConfigs = ensureArray(asObject(blueprint.bindings).skillConfigs).filter((config) => {
    const templateId = skillTemplateIdOf(config && config.template);
    return templateId === 6 || templateId === 36;
  });
  const skillTypeStep = characterSkillConfigs.length > 0
    ? [step(
        "角色技能类型 → 职业配置（编辑器手动，套件不自动化）",
        "本包技能配置 " + characterSkillConfigs.map((config) => asString(config.id)).join("/") +
          " 属于角色技能（模板 6/36）。角色支持哪些技能类型由职业配置决定（瞬发/长按/普通/连段/瞄准/空中/套组），" +
          "必须在编辑器里给对应职业勾选/绑定该技能类型，否则施放链跑通、客户端图也零 f8。" +
          "造物技能（模板 28）不受此限。",
        "战斗预设 → 职业 → 技能配置（或角色技能类型）",
        "编辑器内该职业能看到本技能；试玩时能释放并出 f8=2097154",
      )]
    : [];
  // 造物技能链（ADR-0006 主支持路线）：模板 28 + 20007/20009/20008。
  // CLI 能建图/建配置/绑图，但复杂造物布设、造物技能管理引用、自主逻辑参数、特化配置选 20007
  // 全部是编辑器独占（20007 无任何 CLI 读写面）。手册必须说全 5 步 + 真机判据，
  // 否则用户会以为「plan/apply 全绿」= 造物链已生效（实际客户端 f8=0）。
  const creationConfigs = ensureArray(asObject(blue.bindings).skillConfigs).filter(
    (config) => skillTemplateIdOf(config && config.template) === 28,
  );
  const creationGraphs = ensureArray(blue.nodeGraphs)
    .map((graph) => ({ graph, kind: clientGraphKindOf(graph) }))
    .filter((item) => item.kind && (item.kind.typeId === 20007 || item.kind.typeId === 20009 || item.kind.typeId === 20008));
  const hasCreation = creationConfigs.length > 0 || creationGraphs.length > 0;
  const creationIdsOf = (typeId) => {
    const ids = creationGraphs.filter((item) => item.kind.typeId === typeId).map((item) => asString(item.graph.id, "?"));
    return ids.length > 0 ? ids.join("/") : "（未声明）";
  };
  const creationConfigIds = creationConfigs.length > 0
    ? creationConfigs.map((config) => asString(config.id, "?")).join("/")
    : "（未声明）";
  const creationSteps = hasCreation
    ? [
        step(
          "造物技能链（编辑器 4 项配置 + 关闭编辑器）",
          "本包含造物链：技能配置 " + creationConfigIds + "（模板 28 自定义造物/瞬发）+ 20008 图 " + creationIdsOf(20008) +
            "、20009 图 " + creationIdsOf(20009) + "、20007 图 " + creationIdsOf(20007) + "。" +
            "以下 5 步只能在编辑器里做（20007 绑定没有任何 CLI 读写面，套件不自动化）。" +
            "预期证据：服务端 f22 每次施放一条 onSignal 参数行（tag/val）+ 客户端 f8=4194308（20008 图族，不是 20002 族的 2097154）" +
            "+ 频率判读：小体型模型 15~16 次/秒；≈1/s = 冷却组没配；0 = 20007 决策图没绑。",
          "千星沙箱 → 元件库/造物技能管理/造物属性/特化配置",
          "f22 有 onSignal 参数行 + 客户端 f8=4194308 + 频率 15~16/s；出现 f8=2097154 = 绑错图类型（20002 族）",
        ),
        step(
          "① 复杂造物 → 小体型模型 → 放出生点附近",
          "元件库 → 复杂造物；带宽=模型：小体型 ≈15~16 次/秒，遗迹守卫 ≈8 帧/次 ≈7.5/s；离玩家远了引擎按距离节流（4~5/s）。造物必须放玩家活动范围内。",
          "元件库 → 复杂造物",
          "出生点附近出现造物；模型为小体型；离玩家不远",
        ),
        step(
          "② 造物技能管理 → 引用技能（记序号）→ 冷却组 0.01s + 勾忽略公共冷却",
          "引用本包的技能配置 " + creationConfigIds + "；第 1 个引用 = executeSkill 序号 1（要与 20009 图「技能序号」一致，本包 20009 图 " + creationIdsOf(20009) + "）。" +
            "冷却组 0.01s 并勾选忽略公共冷却；不配会一直卡在 ≈1 次/秒。",
          "造物 → 造物技能管理",
          "引用序号与 20009 图技能序号一致；冷却组 0.01s + 忽略公共冷却已勾",
        ),
        step(
          "③ 自主逻辑参数 → 新增 模板_1 → 初始生效",
          "对应 20007 决策图 switchToSelfExecutionStatus 的第三参（自主逻辑参数序号，缺省 1）；只影响入战/脱战/领地等自主逻辑，行为本体在 20009 状态图。",
          "造物属性 → 自主逻辑参数设置",
          "模板_1 存在且初始生效（序号 1）",
        ),
        step(
          "④ 特化配置 → 造物状态决策节点图 → 选 20007 图",
          "选择本包的 20007 造物状态决策图 " + creationIdsOf(20007) + "（_GSTS_* 名）；不选 = 决策图不运行，客户端 f8=0、服务端零 f22。",
          "造物 → 特化配置 → 造物状态决策节点图",
          "选到 20007 图（" + creationIdsOf(20007) + "）",
        ),
        step(
          "⑤ 保存并完全关闭编辑器",
          "编辑器内存会覆盖磁盘写入；不关闭编辑器直接试玩等于没配（宿主 creation-path runbook §⑦ 实证）。关掉编辑器进程后再启动试玩。",
          "文件 → 保存 → 关闭编辑器",
          "编辑器进程已完全关闭后再进游戏试玩",
        ),
      ]
    : [];
  const phase5 = phaseBlock("5", "节点图编译注入", "服务端逻辑经宿主 xgenshin-ts 编译并注入；本包只出 DSL 与 TS 骨架。", 30 + node.logicPlan.counts.graphs * 10 + (skillTypeStep.length + creationSteps.length) * 5, phase5Steps.concat(skillTypeStep, creationSteps));

  const panelSteps = modelCtl.panels.map((panel) => step(
    "客户端面板：" + panel.name + "（" + panel.id + "）",
    "控件 " + panel.counts.controls + " 个；容器 " + panel.containerId + "；脚本 " + panel.luaPath + "；索引待填 " + (panel.clientScript.paramKeys.length - modelCtl.counts.explicitIndexIds) + " 个。",
    "界面控件组管理 → 界面布局 → 添加客户端控件容器 → 画布设置 → 前往编辑",
    "控控件树与 client-ui/controls.json 一致；容器 active+visible；映射见 client-ui/mapping.md"
  ));
  const phase6Steps = [
    step("创建客户端控件容器", "每个面板一个容器（服务器控件）；CLI 见 host-commands.json，手工走界面布局。", "界面控件组管理 → 界面布局", "布局中出现容器控件"),
    step("添加客户端控件并排层级", "按 client-ui/controls.json 的树与 placement 顺序添加 11 类控件；父子层级=索引映射表的 parentId。", "容器 → 画布设置 → 前往编辑", "控件树完全一致"),
    step("登记 Lua 脚本映射", "客户端脚本资源管理器 → 脚本映射；关联本地 lua/*.lua（CLI：assets:scripts register）。", "客户端脚本资源管理器 → 客户端脚本映射", "每个 lua 文件存在映射且显示本地关联"),
    step("填写控件索引变量", "脚本变量里为每个控件建变量（客户端控件ID 类型），填入控件模板索引；蓝图已给数值的可跳过。CLI 路径：gsts assets:scripts variables set --name <脚本> --var <indexKey>=<prefabIndex> --write --yes（见 client-ui/script-commands.json 的 variableCommands）。", "客户端脚本资源管理器 → 编辑脚本变量", "client-ui/controls.json 的 indexIds 全部有值"),
    step("挂载脚本到容器节点", "容器节点 → 脚本页签 → 添加主脚本（如 lua/hud.lua）。", "客户端控件容器节点 → 脚本页签", "脚本挂载记录出现"),
    step("Lua 静态校验复查", "查看 lua/lua-check.json：括号/块配对、禁用库、控件引用、生命周期、枚举名。", "命令行 / 本包文件", "summary.failed = 0（本包当前：" + lua.checkReport.summary.failed + "）"),
  ].concat(panelSteps);
  const phase6 = phaseBlock("6", "客户端控件 + Lua（7.1 缺口主战场）", "把蓝图 ui 面板落成客户端控件容器 + 客户端 Lua，并完成索引映射与信号桥接线。", 45 + modelCtl.counts.controls * 3, phase6Steps);

  const phase7Steps = [
    step("道具（" + c.items + "）", "按 data/items.csv 配置道具/背包；图标引用见 assets/asset-plan.json。", "内容 → 道具/背包", "道具可获得/可使用"),
    step("任务（" + c.quests + "）", "按蓝图 quests 配置任务目标与奖励。", "内容 → 任务", "任务可接取/完成"),
    step("成就（" + c.achievements + "）", "按蓝图 achievements 配置。", "内容 → 成就", "成就可达成"),
    step("多语言文本（" + c.localization + "）", "按 data/localization.csv 导入/录入多语言文本；脚本用 game.GetText(key) 读取。", "多语言文本管理", "切换语言后文本正确；脚本 key 无缺失"),
  ];
  const phase7 = phaseBlock("7", "内容 / 多语言 / 任务 / 成就", "把内容层数据落库，并保证文本可本地化。", 30 + (c.items + c.quests + c.achievements) * 2, phase7Steps);

  const phase8Steps = [
    step("首次试玩", "进入关卡，确认容器 active+visible、控件显示、脚本日志无报错。", "编辑器 → 试玩", "主屏显示全部客户端控件；日志「客户端脚本」页签无报错"),
    step("交互回归", "逐个点击预设按钮/光标区域/按键提示/网格视窗，验证事件与补间。", "试玩画面", "点击/拖拽/滚动/手柄聚焦均符合预期"),
    step("信号桥回归", "客户端→服务器：触发信号，服务器节点图结算/存档；服务器→客户端：信号到达后界面刷新。", "试玩 + 节点图日志", "双向信号各至少一条到达；联机延迟 ≥100ms 属正常"),
    step("重连/传送恢复", "传送或断线重连后客户端控件回到初始状态；如需保留界面，执行自行恢复逻辑。", "试玩", "恢复逻辑生效或确认可接受"),
    step("真机验收", "模拟器/截图不能替代真机：在真机试玩并截图对比。", "真机千星奇域", "画面/交互与编辑器内一致"),
  ];
  const phase8 = phaseBlock("8", "试玩验收", "以试玩/真机为准验收客户端控件与玩法闭环；不要用「接线了」代替「看得见」。", 30, phase8Steps);

  const limitWarnings = ensureArray(limits.warnings);
  const checkRules = ensureArray(limits.checkedRules);
  const estimateRows = Object.keys(asObject(limits.estimates)).sort().map((key) => [key, String(asObject(limits.estimates)[key])]);
  const phase9Steps = [
    step("负载估算核对", "蓝图估算：" + (estimateRows.length > 0 ? estimateRows.map((row) => row[0] + "=" + row[1]).join("，") : "无") + "。在编辑器负载/风险检查里核对实际值。", "关卡设置 → 风险检查 / 负载", "实际值不超过蓝图估算数量级"),
    step("风险规则核对", "已检查规则 " + checkRules.length + " 条，其中未通过 " + checkRules.filter((rule) => rule.pass === false).length + " 条；警告 " + limitWarnings.length + " 条。", "关卡设置 → 风险检查", "未通过规则全部有处置（降级/移除/说明）"),
    step("资产与性能", "模型需求多时先白盒；客户端控件数量大时注意逐帧逻辑与列表刷新频率。", "试玩性能观察", "帧率稳定，无明显卡顿/内存增长"),
  ].concat(limitWarnings.slice(0, 10).map((warning) => step(
    "风险项：" + asString(warning.code),
    "[" + asString(warning.severity) + "] " + asString(warning.message),
    "关卡设置 → 风险检查",
    "已处置并记录；来源 doc=" + asString(warning.doc, "-")
  )));
  const phase9 = phaseBlock("9", "风险检查 / 负载", "对照蓝图 limits 与知识库 limits.json 做上线前风险收口。", 20 + limitWarnings.length * 2, phase9Steps);

  const phase10Steps = [
    step("资产导入导出", "按宿主/编辑器支持的资产导入导出能力备份关卡设置、存档模板、存档数据。", "千星沙箱 → 资产导入导出", "导出包可回导"),
    step("版本与协作", "协作模式确认当前编辑分片与资产归属；提交前同步。", "协作模式 / 存档目录", "无归属冲突，64 分片同步完成"),
    step("发布清单", "核对 build-manual 与 client-ui/mapping.md 验收清单；保留 host-report 与 report.json。", "本包产物", "全部验收项打勾"),
  ];
  const phase10 = phaseBlock("10", "发布", "完成存档/协作/发布前检查。", 15, phase10Steps);

  const lines2 = [];
  lines2.push(phase1, phase2, phase3, phase4, phase5, phase6, phase7, phase8, phase9, phase10);

  const customSteps = ensureArray(blue.buildSteps);
  if (customSteps.length > 0) {
    lines2.push("## 附：蓝图自定义阶段");
    lines2.push("");
    for (const phase of customSteps) {
      lines2.push("### " + asString(phase.phase) + " " + asString(phase.title));
      lines2.push("");
      if (phase.goal) lines2.push("- 目标：" + asString(phase.goal));
      lines2.push("");
      lines2.push(renderSteps(ensureArray(phase.steps).map((item) => step(
        asString(item.action),
        asString(item.detail, ""),
        asString(item.editorPath, "-"),
        asString(item.verify, "-")
      ))));
      lines2.push("");
    }
  }

  const coverageApproximated = ensureArray(coverage.approximated);
  const coverageUnsupported = ensureArray(coverage.unsupported);
  lines2.push("## 验收清单（全局）");
  lines2.push("");
  const allChecks = [
    "宿主探测/构建状态记录在 host-report.json",
    "节点图编译产物可回读，挂载与 DSL 一致",
    "客户端控件容器 active + visible，控件树与 controls.json 一致",
    "所有 Lua 索引变量已填模板索引，lua/lua-check.json 无错误",
    "角色技能（模板 6/36）已在职业配置里绑定对应技能类型（瞬发等；套件不自动化）",
    "信号桥双向各一条实测通过",
    "多语言 key 全部可在编辑器内映射",
    "风险检查未通过项全部处置",
    "真机试玩截图存档",
  ];
  // 造物验收项只在蓝图确实声明了造物链时出现（避免无造物内容的包多一条无关项）。
  if (hasCreation) {
    allChecks.push(
      "造物技能链（模板 28）：编辑器 4 项配置完成并完全关闭编辑器；服务端 f22 onSignal 参数行 + 客户端 f8=4194308（20008 图族，不是 2097154），频率 15~16 次/秒（≈1/s=冷却组未配，0=决策图未绑）",
    );
  }
  for (const check of allChecks) lines2.push("- [ ] " + check);
  lines2.push("");
  lines2.push("## 覆盖率与缺口");
  lines2.push("");
  lines2.push(mdTable(
    ["类别", "数量", "明细"],
    [
      ["supported", ensureArray(coverage.supported).length, ensureArray(coverage.supported).slice(0, 20).join("；") || "-"],
      ["approximated", coverageApproximated.length, coverageApproximated.map((item) => asString(item.feature) + "：" + asString(item.from) + "→" + asString(item.to)).join("；") || "-"],
      ["unsupported", coverageUnsupported.length, coverageUnsupported.map((item) => asString(item.feature) + "（" + asString(item.reason) + "）").join("；") || "-"],
    ]
  ));
  lines2.push("");
  const openQuestions = ensureArray(blue.openQuestions);
  if (openQuestions.length > 0 || limitWarnings.length > 0) {
    lines2.push("## 待办 / 开放问题");
    lines2.push("");
    for (const question of openQuestions) lines2.push("- [ ] " + question);
    for (const warning of limitWarnings) lines2.push("- [ ] [" + asString(warning.severity) + "] " + asString(warning.code) + "：" + asString(warning.message));
    lines2.push("");
  }
  lines2.push("---");
  lines2.push("");
  lines2.push("来源：官方入口 " + MANUAL_DOC.entry + "；客户端控件 API " + MANUAL_DOC.clientApi + "；客户端控件教程 " + MANUAL_DOC.clientTutorial + "。");
  lines2.push("生成器：qianxing/generate/manual.mjs（与 clientui/lua/project/nodegraph/tables/asset-plan 同源产物联动）。");
  lines2.push("");
  return lines.slice(0, lines.length - 1).concat(lines2).join("\n");
}

export function generateManual(blueprint, outDir, ctx) {
  const markdown = generateManualContent(blueprint, ctx);
  const files = [ctx.write("build-manual.md", markdown)];
  ctx.models.manual = { files, phases: 10 };
  return { files, warnings: [] };
}

#!/usr/bin/env node
// examples/qianxing/creation/build-creation.mjs — 造物技能链可运行骨架：建图 → 生成 → 计划 → 执行 → 回读
//
// 链路（docs/QIANXING-SKILL-CHANNEL.md §11，宿主 creation-path runbook 2026-08-31 首验）：
//   复杂造物（编辑器布设，小体型模型）
//     → 20007 造物状态决策图（switchToSelfExecutionStatus 指向 20009；编辑器「特化配置」绑定）
//     → 20009 造物状态图（executeSkill(序号)）
//     → 技能配置 模板 28 自定义造物 + 瞬发（body f4 绑 20008 图）
//     → 20008 造物技能图（客户端 AI 每帧「节点图开始」）→ sendSignalToServerNodeGraph
//     → 服务端监听图 onSignal（f22 打印 tag/val）
//
// CLI 能做的：建 4 张图占位 + 注入、模板 28 建配 + 单图绑定、maps:resync。
// 只能人工的：复杂造物布设 + 造物技能管理引用序号 + 自主逻辑参数 + 特化配置选 20007 + 关闭编辑器。
//
// 用法：
//   node examples/qianxing/creation/build-creation.mjs               # 新建临时图并全套执行（保留地图给真人试玩）
//   node examples/qianxing/creation/build-creation.mjs --map-id 1073741852  # 复用已有图（危险：会写它）
//   node examples/qianxing/creation/build-creation.mjs --out examples/qianxing/creation/out
//   QIANXING_HOST=<hostRoot> QIANXING_BEYOND_LOCAL=<...>/BeyondLocal node ... --player-id 110170759
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { generatePackage } from "../../../qianxing/generate/index.mjs";
import { clientGraphKindOf } from "../../../qianxing/client-graph-kinds.mjs";
import { planAssembly, summarizePlan } from "../../../qianxing/plan.mjs";
import { applyPlan, summarizeApply } from "../../../qianxing/apply.mjs";
import { RUNTIME_NODE_IDS, SKILL_CONFIG_ID_SEGMENT } from "../../../qianxing/runtime-nodes.mjs";
import { resolveHostRoot } from "../../../qianxing/adapters/host-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// 宿主根：env QIANXING_HOST（旧名）优先，否则走 host-tools 解析链（不写死路径）。
const HOST = process.env.QIANXING_HOST ? path.resolve(process.env.QIANXING_HOST) : resolveHostRoot().root;
const BEYOND_LOCAL =
  process.env.QIANXING_BEYOND_LOCAL ||
  "C:/Users/Administrator/AppData/LocalLow/miHoYo/原神/BeyondLocal";

// ID 分配纪律（共享地图上不能撞）：服务端图 10737418xx、客户端图 10821304xx。
// 刻意避开 slice（1073741830/31/32/33、1082130433）与宿主 runbook 样本（1082130436/37/38、1073741830）。
// 技能配置走模板 28 段 0x47000001(1191182337)；同样避开 docs §11.2 的 1191182338。
const SERVER_GRAPH_ID = 1073741840;
const CREATION_SKILL_GRAPH_ID = 1082130440; // 20008
const CREATION_STATUS_GRAPH_ID = 1082130441; // 20009
const CREATION_DECISION_GRAPH_ID = 1082130442; // 20007
const SKILL_CONFIG_ID = SKILL_CONFIG_ID_SEGMENT[28] + 3; // 1191182340（28 段内）
const LEVEL_ENTITY = 1094713345;

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const PLAYER_ID = Number(arg("--player-id", "110170759"));

function runGsts(args) {
  const result = spawnSync(process.execPath, [path.join(HOST, "bin", "gsts.mjs"), ...args], {
    cwd: HOST,
    encoding: "utf8",
    timeout: 180000,
  });
  return { ok: result.status === 0, stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? ""), status: result.status };
}

function node(key, identifier, pinValues, extra = {}) {
  return { key, identifier, pinValues: pinValues ?? {}, ...extra };
}
function flow(from, to) {
  return { kind: "flow", from: { node: from, pin: "流程输出" }, to: { node: to, pin: "流程输入" } };
}

/**
 * 造物链蓝图（可被测试 import 做静态校验；不建图、不写盘）。
 *
 * 关键判别：20008 图 kind 仍是 schema 允许的「技能节点图」，靠 clientType:"creation_skill"
 * 与 20002 角色技能区分（client-graph-kinds.mjs 的匹配顺序是承重的）。
 */
export function creationBlueprint(mapId) {
  return {
    // 契约 v1（contracts/qianxing-blueprint.schema.json）：validateBlueprint 必须 0 error。
    schemaVersion: 1,
    game: {
      id: "qianxing-creation",
      name: "千星造物技能链",
      description:
        "造物技能链可运行骨架：复杂造物 → 20007 决策图 → 20009 状态图 executeSkill → 模板 28 技能配置 → 20008 技能图 → 服务端 onSignal（f22）",
      source: {
        dir: "examples/qianxing/creation",
        kind: "demo",
        contentFiles: ["examples/qianxing/creation/build-creation.mjs"],
        specFile: "examples/qianxing/creation/build-creation.mjs",
        analyzedAt: "2026-12-04",
      },
    },
    target: {
      platform: "qianxing",
      editorVersion: "7.2（2026-11-04 更新）",
      mode: "超限模式",
      players: 1,
    },
    scenes: [],
    templates: [],
    combat: { factions: [], abilities: [], unitStates: [], skills: [] },
    ui: [],
    content: {},
    assets: [],
    limits: {
      estimates: { nodeGraphCount: 4 },
      warnings: [],
      checkedRules: [{ code: "creation-chain-single-graph", pass: true, detail: "模板 28 只绑 1 张 20008 图" }],
    },
    coverage: {
      supported: ["造物技能链（模板 28 + 20007/20009/20008）"],
      approximated: [],
      unsupported: [
        {
          feature: "20007 → 复杂造物 特化配置绑定",
          reason: "编辑器独占（无 CLI 读写面）",
          mitigation: "build-manual.md phase 5 给出 4 项配置 + 关闭编辑器步骤",
        },
      ],
      // 1 supported + 1 unsupported + 0 approximated → 重算 50（校验器会对分；写 0 会报不一致）
      score: 50,
    },
    buildSteps: [],
    nodeGraphs: [
      {
        id: "creation-listen",
        name: "造物监听",
        kind: "实体节点图",
        side: "server",
        numericId: SERVER_GRAPH_ID,
        host: { kind: "entity", role: "level", mount: "关卡实体 " + LEVEL_ENTITY },
        variables: [],
        nodes: [
          node("on-created", "Trigger.Entity_Related.On_Created"),
          node("log-armed", "Execution.Common_Node.Print", { "字符串": "creation-armed" }),
          node("on-signal", "Trigger.Signal.On_Signal", { "信号名": "creation_probe" }),
          node("log-tag", RUNTIME_NODE_IDS.PRINT_SIGNAL_PARAM, { "参数名": "tag", "参数类型": "str" }),
          node("log-val", RUNTIME_NODE_IDS.PRINT_SIGNAL_PARAM, { "参数名": "val", "参数类型": "str" }),
        ],
        connections: [flow("on-created", "log-armed"), flow("on-signal", "log-tag"), flow("log-tag", "log-val")],
        comments: [{ text: "进图打 creation-armed；收到 creation_probe 打 tag/val（f22 参数行 = 服务端收到参数的证据）" }],
        dsl: "",
      },
      {
        id: "creation-status",
        name: "造物状态",
        // 20009 造物状态图：入口是「按顺序唯一执行」引脚 start1..start10（宿主 core.ts:2904）。
        // 图里只放一个行为：执行技能序号 1（= 编辑器造物技能管理里的第 1 个引用）。
        kind: "造物状态节点图",
        side: "client",
        numericId: CREATION_STATUS_GRAPH_ID,
        host: { kind: "skill", mount: "20007 决策图 switchToSelfExecutionStatus 指向（不是技能配置绑定）" },
        variables: [],
        nodes: [
          node("status-start", "Others.Port_Client.Graph_Start"),
          node("exec-skill", RUNTIME_NODE_IDS.EXECUTE_CREATION_SKILL, { "是否执行": true, "技能序号": 1 }),
        ],
        connections: [flow("status-start", "exec-skill")],
        comments: [{ text: "start1 → executeSkill(true, 1n)；CD 中失败会走失败执行引脚（宿主语义），空转等下一帧" }],
        dsl: "",
      },
      {
        id: "creation-decision",
        name: "造物状态决策",
        // 20007 决策图：状态节点图配置ID 必须是同蓝图 20009 图的 numericId（校验器会对号）。
        kind: "造物状态决策节点图",
        side: "client",
        numericId: CREATION_DECISION_GRAPH_ID,
        host: { kind: "skill", mount: "编辑器「复杂造物 → 特化配置 → 造物状态决策节点图」选择（无 CLI 读写面）" },
        variables: [],
        nodes: [
          node("decision-start", "Others.Port_Client.Graph_Start"),
          node("switch-status", RUNTIME_NODE_IDS.SWITCH_SELF_EXECUTION_STATUS, {
            "是否执行": true,
            "状态节点图配置ID": CREATION_STATUS_GRAPH_ID,
            "自主逻辑参数序号": 1,
          }),
        ],
        connections: [flow("decision-start", "switch-status")],
        comments: [{ text: "start1 → switchToSelfExecutionStatus(true, configId(20009), 1n)；第三参 = 编辑器自主逻辑参数 模板_1" }],
        dsl: "",
      },
      {
        id: "creation-skill",
        name: "造物技能",
        // 20008 造物技能图：kind 用「技能节点图」+ clientType 消歧（schema kind 枚举无「造物技能」值）。
        // 宿主只给 creation_skill 开 sendSignalToServerNodeGraph；executeSkill/switch 在这里不可用。
        kind: "技能节点图",
        clientType: "creation_skill",
        side: "client",
        numericId: CREATION_SKILL_GRAPH_ID,
        host: { kind: "skill", mount: "技能配置 " + SKILL_CONFIG_ID + "（模板 28，--graph-id 单图绑定）" },
        variables: [],
        nodes: [
          node("skill-start", "Others.Port_Client.Graph_Start"),
          node("send-probe", "Execution.Signal_Client.Send_To_Server", {
            "信号名": "creation_probe",
            "参数": ["creation-skill-fired", "v1"],
          }),
        ],
        connections: [flow("skill-start", "send-probe")],
        comments: [{ text: "造物技能「节点图开始」→ 发 creation_probe(tag,val)；客户端 f8=4194308 一族" }],
        dsl: "",
      },
    ],
    world: { map: { mode: mapId ? "reuse" : "create", mapId: mapId ?? 0 } },
    resources: {
      signals: [{ name: "creation_probe", params: [{ name: "tag", type: "str" }, { name: "val", type: "str" }] }],
      levelVariables: [],
    },
    bindings: {
      // 模板 28 自定义造物 + 瞬发：body f4 只绑 1 张 20008 图（多张/零张宿主 root20 fail closed）。
      skillConfigs: [
        {
          id: SKILL_CONFIG_ID,
          name: "造物技能",
          template: "自定义造物",
          skillType: "瞬发",
          graphIds: [CREATION_SKILL_GRAPH_ID],
        },
      ],
    },
    wiring: {},
    scripts: {},
    host: { inject: { gameRegion: "China", playerId: PLAYER_ID, mapId: mapId ?? 0, nodeGraphId: 0 } },
  };
}

const EDITOR_RUNBOOK = [
  "① 元件库 → 复杂造物 → 选小体型模型（带宽=模型：15~16 次/秒；遗迹守卫 ≈7.5/s）→ 放出生点附近",
  "② 造物技能管理 → 引用技能 " + SKILL_CONFIG_ID + "（记序号 = 20009 executeSkill 参数）→ 冷却组 0.01s + 勾忽略公共冷却",
  "③ 自主逻辑参数 → 新增 模板_1 → 初始生效（= switch 第三参）",
  "④ 特化配置 → 造物状态决策节点图 → 选 20007 图 " + CREATION_DECISION_GRAPH_ID,
  "⑤ 保存并完全关闭编辑器（编辑器内存会覆盖磁盘写；不关等于没配）",
];

const EVIDENCE_RUNBOOK = [
  "服务端 f22：每次施放一条 onSignal 参数行（creation-skill-fired / v1）——关详情日志也有效",
  "客户端：f8=4194308（0x400006，20008 图族）；不是 2097154（20002 角色技能族）",
  "频率判读：小体型 15~16 次/秒 = 正常；≈1/s = 冷却组未配；4~5/s = 距离节流；0 = 20007 决策图未绑",
];

const JUDGEMENT = [
  ["f22 参数行 + f8=4194308 紧随", "链路通（T2 达标）", "记频率 = f8 条数 ÷ 会话秒数"],
  ["频率 15~16/s", "正常（小体型模型）", "—"],
  ["频率 ≈1/s", "施放被冷却卡住", "查造物技能管理：冷却组 0.01s + 忽略公共冷却"],
  ["频率 4~5/s", "距离节流", "把造物放到玩家活动范围"],
  ["f8=0 且服务端零 f22", "技能根本没施放", "查 20007 是否绑在特化配置、20009 序号是否 = 造物技能管理引用序号"],
  ["f8 有但零 f22", "断在信号/服务端图", "查 creation_probe 是否 --write 真写回地图、服务端图是否挂关卡实体"],
  ["出现 f8=2097154（20002 族）", "绑错图类型", "模板 28 只能绑 20008"],
];

async function main() {
  const outDir = path.resolve(arg("--out", path.join(HERE, "out")));
  mkdirSync(outDir, { recursive: true });
  const evidence = {
    generatedAt: new Date().toISOString(),
    task: "T-20261204-23",
    host: HOST,
    steps: [],
    ids: {
      server: SERVER_GRAPH_ID,
      creationSkill20008: CREATION_SKILL_GRAPH_ID,
      creationStatus20009: CREATION_STATUS_GRAPH_ID,
      creationDecision20007: CREATION_DECISION_GRAPH_ID,
      skillConfig28: SKILL_CONFIG_ID,
    },
  };

  // fail closed：宿主/存档目录缺失时直接停，不生成半套产物。
  if (!existsSync(path.join(HOST, "bin", "gsts.mjs"))) {
    throw new Error("宿主不存在：" + HOST + "/bin/gsts.mjs（先 clone 并构建 hostRoot，或设 QIANXING_HOST / QIANXING_HOST_ROOT）");
  }
  const saveRoot = path.join(BEYOND_LOCAL, String(PLAYER_ID));
  if (!existsSync(saveRoot)) {
    throw new Error(
      "存档目录不存在：" + saveRoot +
      "（用 --player-id 指到真实 BeyondLocal/<uid>，或设 QIANXING_BEYOND_LOCAL）",
    );
  }

  let mapId = arg("--map-id", null) ? Number(arg("--map-id", null)) : null;
  if (!mapId) {
    const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, "");
    const created = runGsts(["maps:create", "--name", "GF-Creation-" + stamp]);
    evidence.steps.push({ id: "maps.create", ok: created.ok, stdout: created.stdout.trim().split("\n")[0] });
    mapId = Number(/created map (\d+)/.exec(created.stdout)?.[1] ?? 0);
    if (!mapId) throw new Error("maps:create 未返回 mapId：" + created.stdout + created.stderr);
    const init = runGsts(["maps:init", "--map-id", String(mapId), "--write"]);
    evidence.steps.push({ id: "maps.init", ok: init.ok });
    if (!init.ok) throw new Error("maps:init 失败：" + init.stderr);
  }
  const gil = path.join(saveRoot, "Beyond_Local_Save_Level", String(mapId), mapId + ".gil");
  if (!existsSync(gil)) throw new Error("目标 .gil 不存在：" + gil);
  evidence.mapId = mapId;
  evidence.gil = gil;

  const blueprint = creationBlueprint(mapId);
  writeFileSync(path.join(HERE, "blueprint.json"), JSON.stringify(blueprint, null, 2) + "\n");
  const generated = await generatePackage(blueprint, outDir);
  evidence.steps.push({ id: "generate", ok: Boolean(generated?.ok), files: generated?.files?.length ?? 0 });

  const plan = planAssembly(blueprint, { outDir });
  evidence.plan = {
    planHash: plan.planHash,
    status: plan.status,
    stages: plan.stages.map((stage) => ({ stage: stage.stage, status: stage.status })),
  };
  // sync 必须是最后一步（编辑器地图列表读 Temp/<id>.gil + .gip 注册；漏了用户看不到新图）。
  // gameDir 指向本包 host-project：map.reuse / map.resync 这两个宿主命令不带 -c，
  // 宿主按 cwd 找 gsts.config.ts 来解析 playerId（gil_paths.ts:157 多账号时会报
  // "playerId is required"）。以产物工程为 cwd 让它们读到 inject.playerId，单/多账号都稳。
  const apply = await applyPlan({
    plan,
    blueprint,
    gameDir: path.join(outDir, "host-project"),
    options: { outDir, gil, host: HOST, stages: "map,resources,compile,inject,bindings,mount,sync" },
  });
  evidence.apply = {
    ok: apply.ok,
    status: apply.status,
    reason: apply.reason ?? null,
    steps: (apply.steps ?? []).map((step) => ({
      id: step.id,
      status: step.status,
      reason: step.reason ?? null,
      readback: step.readback?.status ?? null,
    })),
    summary: summarizeApply(apply),
  };

  const graphs = runGsts(["assets:node-graphs", "read", "--gil", gil, "--json"]);
  const mounts = runGsts(["assets:mounts", "list", "--gil", gil]);
  const skillConfigs = runGsts(["assets:skill-config", "list", "--gil", gil, "--json"]);
  const entityLine = mounts.stdout.split("\n").find((line) => line.includes("target=" + LEVEL_ENTITY)) ?? null;
  const entityGraphs = entityLine ? String(entityLine).split("graphs=")[1] ?? "" : "";
  evidence.readback = {
    graphs: graphs.stdout.slice(0, 3000),
    mounts: mounts.stdout,
    entityLine: entityLine,
    skillConfigs: skillConfigs.stdout.slice(0, 2000),
  };

  const allGraphsPresent = [SERVER_GRAPH_ID, CREATION_SKILL_GRAPH_ID, CREATION_STATUS_GRAPH_ID, CREATION_DECISION_GRAPH_ID]
    .every((id) => graphs.stdout.includes(String(id)));
  const serverMounted = String(entityGraphs).includes(String(SERVER_GRAPH_ID));
  const clientNotEntityMounted = ![CREATION_SKILL_GRAPH_ID, CREATION_STATUS_GRAPH_ID, CREATION_DECISION_GRAPH_ID]
    .some((id) => String(entityGraphs).includes(String(id)));
  const skillBound =
    skillConfigs.stdout.includes(String(SKILL_CONFIG_ID)) &&
    skillConfigs.stdout.includes(String(CREATION_SKILL_GRAPH_ID));
  // 客户端图类型必须是 20008（造物技能）——模板 28 绑错图类型宿主 fail closed。
  const clientKinds = blueprint.nodeGraphs
    .filter((graph) => graph.side === "client")
    .map((graph) => ({ id: graph.id, typeId: (clientGraphKindOf(graph) || {}).typeId ?? null }));
  const creationKindsOk =
    clientKinds.find((item) => item.id === "creation-skill")?.typeId === 20008 &&
    clientKinds.find((item) => item.id === "creation-status")?.typeId === 20009 &&
    clientKinds.find((item) => item.id === "creation-decision")?.typeId === 20007;

  // 编译产物逐字断言（与真机行为无关，但能提前抓编译层回归）。
  const gameTsPath = path.join(outDir, "host-project/src/game.ts");
  const gameTs = existsSync(gameTsPath) ? readFileSync(gameTsPath, "utf8") : "";
  const codegen = {
    creationSkillApi: gameTs.includes("g.creationSkill("),
    creationStatusApi: gameTs.includes("g.creationStatus("),
    creationDecisionApi: gameTs.includes("g.creationStatusDecision("),
    startEvent: gameTs.includes('.on("start", (_evt, f) => {'),
    start1Events: (gameTs.match(/\.on\("start1"/g) ?? []).length >= 2,
    executeSkill: gameTs.includes("f.executeSkill(true, 1n);"),
    switchStatus: gameTs.includes(
      "f.switchToSelfExecutionStatus(true, configId(" + CREATION_STATUS_GRAPH_ID + "n), 1n);",
    ),
    sendProbe: gameTs.includes('f.sendSignalToServerNodeGraph("creation_probe", "creation-skill-fired", "v1");'),
  };
  const codegenOk = Object.values(codegen).every(Boolean);

  // 地图可见性：编辑器地图列表读 Temp/<id>.gil；Save/Temp sha 必须一致（apply 最后一步 map.resync）。
  const shaOf = (file) => (existsSync(file) ? createHash("sha256").update(readFileSync(file)).digest("hex") : null);
  const tempGil = path.join(path.dirname(path.dirname(path.dirname(gil))), "Temp", path.basename(gil));
  const saveSha = shaOf(gil);
  const tempSha = shaOf(tempGil);
  const tempSynced = Boolean(saveSha) && saveSha === tempSha;

  evidence.checks = {
    allGraphsPresent,
    serverMounted,
    clientNotEntityMounted,
    skillBound,
    creationKindsOk,
    clientKinds,
    codegen,
    codegenOk,
    tempSynced,
    saveSha,
    tempSha,
    tempGil,
  };
  evidence.ok =
    Boolean(apply.ok) &&
    allGraphsPresent &&
    serverMounted &&
    clientNotEntityMounted &&
    skillBound &&
    creationKindsOk &&
    codegenOk &&
    tempSynced;

  const evidenceDir = path.join(outDir, "evidence");
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(path.join(evidenceDir, "creation.json"), JSON.stringify(evidence, null, 2) + "\n");

  console.log(summarizePlan(plan));
  console.log(evidence.apply.summary);
  console.log("回读（4 张图）：" + (allGraphsPresent ? "1073741840 + 1082130440/441/442 全部存在" : "缺图，见 evidence"));
  console.log("回读（服务端挂载）：" + (serverMounted ? "关卡实体 " + LEVEL_ENTITY + " 含 " + SERVER_GRAPH_ID : "未挂上关卡实体"));
  console.log("回读（客户端图不挂实体）：" + (clientNotEntityMounted ? "正确" : "错误：20008/20009/20007 出现在 entity 行"));
  console.log("回读（技能配置绑定）：" + (skillBound ? SKILL_CONFIG_ID + " → 20008 图 " + CREATION_SKILL_GRAPH_ID : "缺少绑定"));
  console.log("回读（客户端图类型）：" + (creationKindsOk ? "20008/20009/20007 判别正确" : JSON.stringify(clientKinds)));
  console.log("回读（编译产物）：" + (codegenOk ? "creationSkill/creationStatus/creationStatusDecision + executeSkill + switch + send 全部对号" : JSON.stringify(codegen)));
  console.log("回读（编辑器可见性）：" + (tempSynced ? "Save/Temp sha 一致（maps:resync 已作为最后一步）" : "Save/Temp 不一致——编辑器列表会看不到这张图"));
  console.log("");
  console.log("编辑器 4 项配置 + 关闭编辑器（必须人工；20007 无 CLI 读写面）：");
  for (const line of EDITOR_RUNBOOK) console.log("  " + line);
  console.log("");
  console.log("预期真机证据：");
  for (const line of EVIDENCE_RUNBOOK) console.log("  " + line);
  console.log("");
  console.log("判读表：");
  for (const row of JUDGEMENT) console.log("  " + row.join(" | "));
  console.log("");
  console.log("地图 " + mapId + " 已保留（编辑器打开后先按 runbook 配 4 项，再试玩）；证据：" + path.relative(process.cwd(), path.join(evidenceDir, "creation.json")));
  if (!evidence.ok) process.exitCode = 1;
}

// 只在直接执行时跑主流程：被测试 import 时只拿 creationBlueprint（不建图、不写盘）。
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error && error.stack ? error.stack : String(error));
    process.exitCode = 1;
  });
}

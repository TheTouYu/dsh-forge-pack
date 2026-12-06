#!/usr/bin/env node
// examples/qianxing/slice/build-slice.mjs — 可运行纵切骨架：建图 → 生成 → 计划 → 执行 → 回读
//
// 与 demo 的区别：demo 只验证生成产物可复现；本脚本在**真实临时图**上跑完整链路，
// 产出 3 张服务端图（boot / tick / signal），全部挂到关卡实体 1094713345，
// 留下日志锚点（slice-boot / slice-tick / slice-pong），并保留地图供真人试玩。
//
// 用法：
//   node examples/qianxing/slice/build-slice.mjs                # 新建图并全套执行（保留地图）
//   node examples/qianxing/slice/build-slice.mjs --map-id 1073741850   # 复用已有图（危险：会写它）
//   node examples/qianxing/slice/build-slice.mjs --out qianxing/out/slice
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { generatePackage } from "../../../qianxing/generate/index.mjs";
import { clientGraphKindOf } from "../../../qianxing/client-graph-kinds.mjs";
import { planAssembly, summarizePlan } from "../../../qianxing/plan.mjs";
import { applyPlan, summarizeApply } from "../../../qianxing/apply.mjs";
import { resolveHostRoot } from "../../../qianxing/adapters/host-tools.mjs";

// 宿主根：env QIANXING_HOST（旧名）优先，否则走 host-tools 解析链（不写死路径）。
const HOST = process.env.QIANXING_HOST ? path.resolve(process.env.QIANXING_HOST) : resolveHostRoot().root;
const LEVEL_ENTITY = 1094713345;
// 技能配置模板 6（自定义技能）的 ID 段 = 0x41800001 起（宿主 gil-nodegraph-semantics 实测）。
// 写错段（如 1228931074 属模板 36 的段）CLI 照收，编辑器加载时把配置迁到 1098907649，
// 图里的 configId 常量变悬空 → add/create 返回空、客户端图零执行（2026-12-04 实机踩到）。
const SKILL_CONFIG_ID = 1098907660;
const HERE = path.dirname(fileURLToPath(import.meta.url));

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function runGsts(args) {
  const result = spawnSync(process.execPath, [path.join(HOST, "bin", "gsts.mjs"), ...args], { cwd: HOST, encoding: "utf8", timeout: 180000 });
  return { ok: result.status === 0, stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? ""), status: result.status };
}

function node(key, identifier, pinValues, extra = {}) {
  return { key, identifier, pinValues: pinValues ?? {}, ...extra };
}
function flow(from, to) {
  return { kind: "flow", from: { node: from, pin: "流程输出" }, to: { node: to, pin: "流程输入" } };
}

export function sliceBlueprint(mapId) {
  return {
    schemaVersion: "0.2",
    game: { id: "qianxing-slice", name: "千星纵切骨架" },
    target: "qianxing",
    scenes: [],
    templates: [],
    combat: {},
    ui: [],
    content: {},
    assets: {},
    limits: {},
    coverage: {},
    buildSteps: [],
    nodeGraphs: [
      {
        id: "boot",
        name: "开机",
        kind: "实体节点图",
        side: "server",
        numericId: 1073741830,
        host: { kind: "entity", role: "level", mount: "关卡实体 " + LEVEL_ENTITY },
        variables: [],
        nodes: [
          node("on-created", "Trigger.Entity_Related.On_Created"),
          node("log-boot", "Execution.Common_Node.Print", { "字符串": "slice-boot" }),
          node("start-tick", "Execution.Timer.Start", { "定时器名称": "sliceTick", "是否循环": true, "定时器序列": [2] }),
        ],
        connections: [flow("on-created", "log-boot"), flow("log-boot", "start-tick")],
        comments: [{ text: "进图打 slice-boot，并起 2s 循环计时器 sliceTick" }],
        dsl: "",
      },
      {
        id: "tick",
        name: "心跳",
        kind: "实体节点图",
        side: "server",
        numericId: 1073741831,
        host: { kind: "entity", role: "level", mount: "关卡实体 " + LEVEL_ENTITY },
        variables: [],
        nodes: [
          node("on-tick", "Trigger.Timer.On_Timer_Trigger", { "计时器名": "sliceTick" }),
          node("log-tick", "Execution.Common_Node.Print", { "字符串": "slice-tick" }),
        ],
        connections: [flow("on-tick", "log-tick")],
        comments: [{ text: "每 2s 打 slice-tick；证明多图同时挂载且计时器事件路由到对的图" }],
        dsl: "",
      },
      {
        id: "client-skill",
        name: "客户端技能开端",
        // 20002 角色技能（不是 20010 角色操控技能）：模板 6 + 瞬发可被服务端程序化施放；
        // 操控类技能要按键/操控状态，程序化 cast 会静默零帧（宿主 E0 轮教训）。
        kind: "技能节点图",
        side: "client",
        numericId: 1082130433,
        host: { kind: "skill", mount: "技能配置 1228931074（--graph-id 绑定，不挂实体）" },
        variables: [],
        nodes: [
          node("client-start", "Others.Port_Client.Graph_Start"),
          node("client-ping", "Execution.Signal_Client.Send_To_Server", { "信号名": "slice_ping", "参数": [1] }),
        ],
        connections: [flow("client-start", "client-ping")],
        comments: [{ text: "客户端图：开始 → 向服务器发 slice_ping；执行通道是技能配置绑定，不是实体挂载" }],
        dsl: "",
      },
      {
        id: "cast",
        name: "服务端施放",
        // 技能执行链：装配 → 实例 → 施放。三个 Runtime.Skill.* 是宿主 beyond 运行时节点
        // （GIA 编辑器无同款），槽位线号写进产物注释 @gsts:enum 供 decode 断言。
        kind: "实体节点图",
        side: "server",
        numericId: 1073741833,
        host: { kind: "entity", role: "level", mount: "关卡实体 " + LEVEL_ENTITY },
        variables: [],
        nodes: [
          node("cast-armed", "Trigger.Entity_Related.On_Created"),
          node("log-armed", "Execution.Common_Node.Print", { "字符串": "slice-cast-armed" }),
          node("start-cast", "Execution.Timer.Start", { "定时器名称": "sliceCast", "是否循环": true, "定时器序列": [5] }),
          node("on-cast", "Trigger.Timer.On_Timer_Trigger", { "计时器名": "sliceCast" }),
          node("add-skill", "Runtime.Skill.Add_Character_Skill", { "技能配置ID": SKILL_CONFIG_ID, "技能槽位": "CustomSkillSlot1", "原槽位处理": "Destroy" }),
          node("create-inst", "Runtime.Skill.Create_Custom_Skill_Instance", { "技能配置ID": SKILL_CONFIG_ID, "实例变量名": "sliceSkillId", "变量宿主": "节点图" }),
          node("cast-inst", "Runtime.Skill.Cast_Specified_Skill_Instance", { "实例变量名": "sliceSkillId", "变量宿主": "节点图", "校验按键": false }),
          node("log-fired", "Execution.Common_Node.Print", { "字符串": "slice-cast-fired" }),
        ],
        connections: [
          flow("cast-armed", "log-armed"),
          flow("log-armed", "start-cast"),
          flow("on-cast", "add-skill"),
          flow("add-skill", "create-inst"),
          flow("create-inst", "cast-inst"),
          flow("cast-inst", "log-fired"),
        ],
        comments: [{ text: "进图打 slice-cast-armed 并起 5s 循环计时器 sliceCast（等角色就绪）；每 5s 装配 → 创建实例（写节点图变量 sliceSkillId）→ 施放 → 打 slice-cast-fired" }],
        dsl: "",
      },
      {
        id: "signal",
        name: "信号回声",
        kind: "实体节点图",
        side: "server",
        numericId: 1073741832,
        host: { kind: "entity", role: "level", mount: "关卡实体 " + LEVEL_ENTITY },
        variables: [],
        nodes: [
          node("on-signal", "Trigger.Signal.On_Signal", { "信号名": "slice_ping" }),
          node("log-pong", "Execution.Common_Node.Print", { "字符串": "slice-pong" }),
          // 打印信号参数：验收「服务端 onSignal 收到参数」的那一行（只打锚点不算收到参数）
          node("log-param", "Runtime.Signal.Print_Param", { "参数名": "value", "参数类型": "int" }),
        ],
        connections: [flow("on-signal", "log-pong"), flow("log-pong", "log-param")],
        comments: [{ text: "监听 slice_ping；打 slice-pong 后再打印参数 value（客户端图发送 → 服务端收到值）" }],
        dsl: "",
      },
    ],
    world: { map: { mode: "reuse", mapId: mapId ?? 0 } },
    resources: { signals: [{ name: "slice_ping", params: [{ name: "value", type: "int" }] }], levelVariables: [] },
    bindings: {
      // 模板 6 自定义技能 + 瞬发：body-f5 绑 20002 客户端图，服务端可程序化施放。
      // 上一版是模板 36 普通技能 + 20010 操控图 —— 配置存在但玩家释放不出（F-20261204-06 的根因）。
      skillConfigs: [{ id: SKILL_CONFIG_ID, name: "Slice技能", template: "自定义技能", skillType: "瞬发", graphIds: [1082130433] }],
    },
    wiring: {},
    scripts: {},
    // playerId 必须是真实存档目录名（BeyondLocal/<playerId>）；实测 1 → Beyond_Local_Save_Level not found
    host: { inject: { gameRegion: "China", playerId: Number(arg("--player-id", "110170759")), mapId: mapId ?? 0, nodeGraphId: 0 } },
  };
}

// 参数在模块顶部读取一次，供 sliceBlueprint 使用（脚本是单次执行）
const optionMapId = arg("--map-id", null) ? Number(arg("--map-id", null)) : null;

async function main() {
  const outDir = path.resolve(arg("--out", path.join(HERE, "out")));
  mkdirSync(outDir, { recursive: true });
  const evidence = { generatedAt: new Date().toISOString(), steps: [], host: HOST };

  let mapId = optionMapId;
  let gil = null;
  if (!mapId) {
    const created = runGsts(["maps:create", "--name", "GF-Slice-" + new Date().toISOString().slice(11, 19).replace(/:/g, "")]);
    evidence.steps.push({ id: "maps.create", ok: created.ok, stdout: created.stdout.trim().split("\n")[0] });
    mapId = Number(/created map (\d+)/.exec(created.stdout)?.[1] ?? 0);
    if (!mapId) throw new Error("maps:create 未返回 mapId：" + created.stdout + created.stderr);
    const init = runGsts(["maps:init", "--map-id", String(mapId), "--write"]);
    evidence.steps.push({ id: "maps.init", ok: init.ok });
  }
  const saveRoot = "C:/Users/Administrator/AppData/LocalLow/miHoYo/原神/BeyondLocal/110170759";
  gil = path.join(saveRoot, "Beyond_Local_Save_Level", String(mapId), mapId + ".gil");
  if (!existsSync(gil)) throw new Error("目标 .gil 不存在：" + gil);
  evidence.mapId = mapId;
  evidence.gil = gil;

  const blueprint = sliceBlueprint(mapId);
  writeFileSync(path.join(HERE, "blueprint.json"), JSON.stringify(blueprint, null, 2) + "\n");
  const generated = await generatePackage(blueprint, outDir);
  evidence.steps.push({ id: "generate", ok: Boolean(generated?.ok), files: generated?.files?.length ?? 0 });

  const plan = planAssembly(blueprint, { outDir });
  evidence.plan = { planHash: plan.planHash, status: plan.status, stages: plan.stages.map((s) => ({ stage: s.stage, status: s.status })) };
  // sync 必须是最后一步：编辑器地图列表读 Temp/<id>.gil + .gip 注册，漏了用户就看不到新图
  const apply = await applyPlan({ plan, blueprint, options: { outDir, gil, host: HOST, stages: "map,resources,compile,inject,bindings,mount,sync" } });
  evidence.apply = {
    ok: apply.ok,
    status: apply.status,
    reason: apply.reason ?? null,
    steps: (apply.steps ?? []).map((s) => ({ id: s.id, status: s.status, reason: s.reason ?? null, readback: s.readback?.status ?? null })),
    summary: summarizeApply(apply),
  };

  const graphs = runGsts(["assets:node-graphs", "read", "--gil", gil, "--json"]);
  const mounts = runGsts(["assets:mounts", "list", "--gil", gil]);
  const skillConfigs = runGsts(["assets:skill-config", "list", "--gil", gil, "--json"]);
  evidence.readback = {
    graphs: graphs.stdout.slice(0, 2000),
    mounts: mounts.stdout,
    entityLine: mounts.stdout.split("\n").find((line) => line.includes("target=" + LEVEL_ENTITY)) ?? null,
    skillConfigs: skillConfigs.stdout.slice(0, 1500),
  };
  const entityGraphs = evidence.readback.entityLine ? evidence.readback.entityLine.split("graphs=")[1] : "";
  const serverMounted = [1073741830, 1073741831, 1073741832, 1073741833].every((id) => String(entityGraphs).includes(String(id)));
  const clientGraphInjected = graphs.stdout.includes("1082130433");
  const clientNotEntityMounted = !String(entityGraphs).includes("1082130433");
  const skillBound = skillConfigs.stdout.includes(String(SKILL_CONFIG_ID)) && skillConfigs.stdout.includes("1082130433");
  // 客户端图类型必须是 20002（角色技能）——模板 6 + 瞬发才可程序化施放
  const clientKind = clientGraphKindOf(blueprint.nodeGraphs.find((graph) => graph.id === "client-skill"));
  // 编译产物 decode 断言：三个运行时节点 + 槽位线号 + 枚举 import（只断言「存在」不够，要对号）
  const gameTsPath = path.join(outDir, "host-project/src/game.ts");
  const gameTs = existsSync(gameTsPath) ? readFileSync(gameTsPath, "utf8") : "";
  const skillChain = {
    add: gameTs.includes("f.addCharacterSkill("),
    create: gameTs.includes("f.createCustomSkillInstance("),
    cast: gameTs.includes("f.castSpecifiedSkillInstance("),
    configRef: gameTs.includes("configId(" + SKILL_CONFIG_ID + "n)"),
    slotEnum3121: /@gsts:enum CharacterSkillSlot\.CustomSkillSlot1=3121/.test(gameTs),
    enumImport: gameTs.includes("genshin-ts/definitions/enum"),
    instanceVar: gameTs.includes("f.getNodeGraphVariable(\"sliceSkillId\")"),
  };
  const skillChainOk = Object.values(skillChain).every(Boolean);
  // 地图可见性：编辑器列表读 Temp/<id>.gil；Save/Temp sha 必须一致（apply 最后一步 map.resync 负责）
  const shaOf = (file) => (existsSync(file) ? createHash("sha256").update(readFileSync(file)).digest("hex") : null);
  const tempGil = path.join(path.dirname(path.dirname(path.dirname(gil))), "Temp", path.basename(gil));
  const saveSha = shaOf(gil);
  const tempSha = shaOf(tempGil);
  const tempSynced = Boolean(saveSha) && saveSha === tempSha;
  // 字节级 decode 断言：用宿主 decode-gia 解注入产物，证明 3121/809/817 真的编进了 GIA
  // （编译产物注释只证明「我们写了」，不证明宿主编进去；失败不阻断，但计进 ok）
  let decodeAssert = null;
  if (existsSync(path.join(outDir, "host-project/dist/src"))) {
    const decodeRun = spawnSync(process.execPath, [
      path.join(HERE, "../../../scripts/qianxing-decode-check.mjs"),
      "--project", path.join(outDir, "host-project"),
      "--graph-id", "1073741833",
      "--config-id", String(SKILL_CONFIG_ID),
      "--json",
    ], { encoding: "utf8", timeout: 300000, maxBuffer: 32 * 1024 * 1024 });
    try {
      decodeAssert = JSON.parse(decodeRun.stdout);
    } catch {
      decodeAssert = { ok: false, error: String(decodeRun.stderr ?? "").slice(0, 400) };
    }
  }
  evidence.checks = {
    serverMounted,
    clientGraphInjected,
    clientNotEntityMounted,
    skillBound,
    clientGraphType20002: clientKind ? clientKind.typeId === 20002 : false,
    skillChain,
    skillChainOk,
    decodeAssert: decodeAssert ? { ok: Boolean(decodeAssert.ok), graphId: decodeAssert.graphId ?? null, attempts: (decodeAssert.attempts ?? []).map((item) => ({ file: path.basename(String(item.file ?? "")), ok: Boolean(item.ok) })) } : null,
    decodeAssertOk: decodeAssert ? Boolean(decodeAssert.ok) : false,
    tempSynced,
  };
  evidence.checks.tempGil = tempGil;
  evidence.ok = Boolean(apply.ok) && serverMounted && clientGraphInjected && clientNotEntityMounted && skillBound && evidence.checks.clientGraphType20002 && skillChainOk && evidence.checks.decodeAssertOk && tempSynced;

  const evidenceDir = path.join(outDir, "evidence");
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(path.join(evidenceDir, "slice.json"), JSON.stringify(evidence, null, 2) + "\n");

  console.log(summarizePlan(plan));
  console.log(evidence.apply.summary);
  console.log("回读（服务端实体挂载）：" + (evidence.readback.entityLine ?? "(缺 entity 行)"));
  console.log("回读（客户端图注入）：" + (evidence.checks.clientGraphInjected ? "1082130433 已注入" : "缺少 1082130433"));
  console.log("回读（客户端图不挂实体）：" + (evidence.checks.clientNotEntityMounted ? "正确" : "错误：客户端图出现在 entity 行"));
  console.log("回读（技能配置绑定）：" + (evidence.checks.skillBound ? "skillConfig 1228931074 → graph 1082130433" : "缺少绑定"));
  console.log("回读（客户端图类型）：" + (evidence.checks.clientGraphType20002 ? "20002 角色技能" : "错误：不是 20002"));
  console.log("回读（服务端施放链）：" + (evidence.checks.skillChainOk ? "add/create/cast + 3121 + 实例变量 全部对号" : JSON.stringify(evidence.checks.skillChain)));
  console.log("回读（编辑器可见性）：" + (tempSynced ? "Save/Temp sha 一致（maps:resync 已作为最后一步）" : "Save/Temp 不一致——编辑器列表会看不到这张图"));
  console.log("回读（decode 断言）：" + (evidence.checks.decodeAssertOk ? "GIA 里 395/809/817 + 3121 + 无 3132 + configId 全部命中" : (evidence.checks.decodeAssert ? JSON.stringify(evidence.checks.decodeAssert) : "未跑（缺 dist）")));
  console.log("地图 " + mapId + " 已保留（进编辑器打开后再试玩）；证据：" + path.relative(process.cwd(), path.join(evidenceDir, "slice.json")));
  console.log("日志锚点：slice-boot / slice-tick（每 2s）/ slice-pong（客户端技能开始 → slice_ping → 服务端）");
  if (!evidence.ok) process.exitCode = 1;
}

// 只在直接执行时跑主流程：被测试 import 时只拿 sliceBlueprint（不建图、不写盘）
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error && error.stack ? error.stack : String(error));
    process.exitCode = 1;
  });
}

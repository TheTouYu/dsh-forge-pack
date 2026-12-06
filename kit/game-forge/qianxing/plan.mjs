// qianxing/plan.mjs — 千星装配计划（纯函数、确定性、零 IO）
//
// 输入：蓝图（contracts/qianxing-blueprint.schema.json v0.2 兼容）+ 宿主探测结果（可选）
// 输出：plan = { schemaVersion, kind, status, stages, steps, blockers, warnings, planHash }
//
// 约定：
// - 每个 step 必须是「命令 + 前置断言 + 回读断言 + 回滚点」四元组；缺一不算可执行计划。
// - 命令里的占位符由执行器解析：{hostBin} {outDir} {hostProject} {gil} {mapId} {createdMapId}
// - 纯函数：不读文件、不探测宿主；同一输入两次输出必须 byte-identical（planHash 保障）。
// - 没实现的阶段显式产出 supported:false 的步骤 + reason，不静默跳过，也不假装能做。

import { createHash } from "node:crypto";

import { buildBindingSteps, buildResourceAssetSteps, buildWorldSteps } from "./plan-batches.mjs";
import { clientGraphIdOf, clientGraphKindOf } from "./client-graph-kinds.mjs";

export const PLAN_SCHEMA_VERSION = 1;
export const PLAN_KIND = "qianxing-assembly-plan";

/** 阶段顺序即执行顺序：写死，不靠约定。 */
export const STAGE_ORDER = [
  "map",
  "resources",
  "world",
  "ui",
  "scripts",
  "compile",
  "inject",
  "bindings",
  "mount",
  // 地图可见性：编辑器列表读 Temp + .gip 注册，任何 --write 之后都要 maps:resync。
  // 这一步必须是最后一次写盘之后的最后一步（2026-12-04 用户两次踩到「编辑器看不到新地图」）。
  "sync",
  "verify",
];

export const STAGE_LABELS = {
  map: "地图",
  resources: "资源（变量/信号）",
  world: "场景（元件/实体/地形）",
  ui: "界面控件",
  scripts: "Lua 脚本",
  compile: "编译",
  inject: "注入",
  bindings: "资源绑定（技能/状态/变量）",
  mount: "节点图挂载",
  sync: "同步与注册（地图可见性）",
  verify: "验证",
};

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = stable(value[key]);
    return out;
  }
  return value;
}

/** 确定性 JSON：键排序、无空白。 */
export function canonicalJson(value) {
  return JSON.stringify(stable(value));
}

export function planHashOf(plan) {
  const copy = { ...plan };
  delete copy.planHash;
  return createHash("sha256").update(canonicalJson(copy)).digest("hex");
}

function defaultMapName(blueprint) {
  const name = blueprint?.game?.name;
  return name ? String(name) + "·千星" : "GameForge·千星";
}

/** 解析地图目标：world.map 优先，其次 host.inject.mapId（复用既有图）。 */
export function resolveMapTarget(blueprint, options = {}) {
  const worldMap = blueprint?.world?.map ?? null;
  const explicitName = options.mapName ?? worldMap?.name ?? null;
  const worldMapId = Number(worldMap?.mapId);
  const injectMapId = Number(blueprint?.host?.inject?.mapId);
  const mapId =
    Number.isSafeInteger(worldMapId) && worldMapId > 0
      ? worldMapId
      : Number.isSafeInteger(injectMapId) && injectMapId > 0
        ? injectMapId
        : null;
  const mode = worldMap?.mode === "create" || worldMap?.mode === "reuse" ? worldMap.mode : mapId ? "reuse" : "create";
  const name = explicitName ?? defaultMapName(blueprint);
  return { mode, mapId, name };
}

function step(spec) {
  return {
    supported: true,
    blocking: true,
    requires: [],
    preconditions: [],
    readback: [],
    rollback: null,
    ...spec,
  };
}

function precondition(code, message) {
  return { code, message };
}

function readback(command, expect) {
  return { command, expect };
}

function signalsOf(blueprint) {
  const list = blueprint?.resources?.signals;
  return Array.isArray(list) ? list.filter((s) => s && typeof s.name === "string" && s.name.trim()) : [];
}

function levelVariablesOf(blueprint) {
  const list = blueprint?.resources?.levelVariables;
  return Array.isArray(list) ? list.filter((v) => v && typeof v.name === "string" && v.name.trim()) : [];
}

function buildMapSteps(target, ctx) {
  const steps = [];
  if (!target.mapId && target.mode === "reuse") {
    steps.push(
      step({
        id: "map.resolve",
        stage: "map",
        title: "解析复用地图（蓝图未给 mapId）",
        supported: false,
        blocking: true,
        reason: "MAP_ID_REQUIRED",
        note: "world.map.mode=reuse 时必须给 world.map.mapId 或 host.inject.mapId",
      }),
    );
    return steps;
  }

  if (target.mode === "reuse" && target.mapId) {
    steps.push(
      step({
        id: "map.reuse",
        stage: "map",
        title: "确认复用地图 " + target.mapId,
        command: ["gsts", "maps", "--format", "json"],
        preconditions: [precondition("host.built", "宿主 xgenshin-ts 已构建（dist/src/cli/gsts.js 存在）")],
        readback: [readback(["gsts", "maps", "--format", "json"], "列表包含 mapId=" + target.mapId)],
        rollback: null,
      }),
    );
    steps.push(
      step({
        id: "map.roots",
        stage: "map",
        title: "确认 ClientUI 层级根（87/88）在位",
        requires: ["map.reuse"],
        command: ["gsts", "assets:ui", "list", "--gil", "{gil}", "--flat", "--format", "json"],
        preconditions: [precondition("map.exists", "目标地图 .gil 可读")],
        readback: [readback(["gsts", "assets:ui", "list", "--gil", "{gil}", "--flat", "--format", "json"], "根记录 ClientUIRootHierarchyRoot/ClientUIPrototypeHierarchyRoot 存在")],
        rollback: "maps:init --map-id {mapId} --write 可补根（先备份）",
      }),
    );
    return steps;
  }

  steps.push(
    step({
      id: "map.create",
      stage: "map",
      title: "创建地图「" + target.name + "」",
      command: ["gsts", "maps:create", "--name", target.name],
      preconditions: [
        precondition("host.built", "宿主已构建"),
        precondition("game.not_running", "游戏/编辑器未运行（避免写盘被覆盖）"),
      ],
      readback: [readback(["gsts", "maps", "--format", "json"], "列表含新地图名「" + target.name + "」且 Temp 已同步")],
      rollback: "删除新建 Save_Level/<id>/ 与 Temp/<id>.gil（maps:create 只新建，不动既有图）",
    }),
  );
  steps.push(
    step({
      id: "map.init",
      stage: "map",
      title: "补引擎骨架 + ClientUI 层级根",
      requires: ["map.create"],
      command: ["gsts", "maps:init", "--map-id", "{createdMapId}", "--write"],
      preconditions: [precondition("map.created", "地图创建成功且拿到 mapId")],
      readback: [
        readback(["gsts", "assets:ui", "list", "--gil", "{gil}", "--flat", "--format", "json"], "根记录存在（ClientUIRootHierarchyRoot/ClientUIPrototypeHierarchyRoot）"),
      ],
      rollback: ".gsts/backups/<mapId>.gil.<ts>.bak 原样恢复",
    }),
  );
  return steps;
}

function buildResourceSteps(blueprint) {
  const steps = [];
  for (const signal of signalsOf(blueprint)) {
    const params = Array.isArray(signal.params) ? signal.params : [];
    const args = ["gsts", "assets:signals", "register", "--gil", "{gil}", "--name", String(signal.name)];
    for (const p of params) {
      const name = p && p.name ? String(p.name) : "value";
      const type = p && p.type ? String(p.type) : "int";
      args.push("--param", name + ":" + type);
    }
    args.push("--write");
    steps.push(
      step({
        id: "resources.signal." + signal.name,
        stage: "resources",
        title: "注册信号「" + signal.name + "」",
        command: args,
        preconditions: [
          precondition("map.ready", "地图已创建/确认"),
          precondition("signal.absent", "同名信号尚未注册（已存在时改走 update/repair）"),
        ],
        readback: [readback(["gsts", "assets:signals", "inspect", "--gil", "{gil}"], "信号文本行存在且 params=[...] 与蓝图一致（宿主 inspect 只有文本输出）")],
        rollback: ".gsts/backups 恢复注册前 .gil",
        note: "注册会写四条内置复合定义；缺 client-script 条会被引擎以「信号有问题」拒载",
      }),
    );
  }

  for (const variable of levelVariablesOf(blueprint)) {
    const args = ["gsts", "assets:level-variables", "create", "--gil", "{gil}", "--name", String(variable.name), "--type", String(variable.type ?? "int")];
    if (variable.default !== undefined) args.push("--value", String(variable.default));
    args.push("--write");
    steps.push(
      step({
        id: "resources.levelVariable." + variable.name,
        stage: "resources",
        title: "创建关卡变量「" + variable.name + "」",
        command: args,
        preconditions: [precondition("map.ready", "地图已确认"), precondition("variable.absent", "同名变量不存在")],
        readback: [readback(["gsts", "assets:level-variables", "list", "--gil", "{gil}", "--format", "json"], "变量存在且类型/默认值一致")],
        rollback: ".gsts/backups 恢复",
      }),
    );
  }

  return steps;
}

function buildDeferredStage(blueprint, stage, section, items, reason, note) {
  if (!items || items.length === 0) return [];
  return [
    step({
      id: stage + "." + section,
      stage,
      title: section + "（" + items.length + " 项）",
      supported: false,
      blocking: false,
      reason,
      note,
    }),
  ];
}

const UI_CONTAINER_TYPES = new Set(["ClientUIContainerControl", "ContainerControl", "client-container"]);

const CLIENT_CONTROL_KIND_BY_TYPE = {
  ContainerControl: "client-container",
  ClientUIContainerControl: "client-container",
  TextBoxControl: "client-textbox",
  ClientUITextBoxControl: "client-textbox",
  TextWindowControl: "client-textwindow",
  ClientUITextWindowControl: "client-textwindow",
  ImageControl: "client-image",
  ClientUIImageControl: "client-image",
  UIAnimationControl: "client-animation",
  ClientUIAnimationControl: "client-animation",
  FullscreenUIAnimationControl: "client-fullscreen-animation",
  ClientUIFullscreenAnimationControl: "client-fullscreen-animation",
  PresetButton: "client-button",
  ClientUIPresetButtonControl: "client-button",
  KeyHintControl: "client-keyhint",
  UIKeyHintControl: "client-keyhint",
  ClientUIKeyHintControl: "client-keyhint",
  CursorEventArea: "client-cursor-area",
  ClientUICursorEventAreaControl: "client-cursor-area",
  GridScrollerControl: "client-grid",
  ClientUIGridScrollerControl: "client-grid",
  ReferenceControl: "client-reference",
  ClientUIReferenceControl: "client-reference",
};

function isUiContainer(control) {
  return Boolean(control && UI_CONTAINER_TYPES.has(String(control.type ?? "")));
}

function uiKindOf(type) {
  const name = String(type ?? "").trim();
  if (!name) return null;
  if (name === "client-container") return "client-container";
  if (name.startsWith("client-")) return name;
  return CLIENT_CONTROL_KIND_BY_TYPE[name] ?? null;
}

function uiLayoutOf(panel) {
  const layout = panel && panel.layoutId !== undefined && panel.layoutId !== null ? String(panel.layoutId).trim() : "";
  return layout || null;
}

function uiListReadback(expect) {
  return readback(["gsts", "assets:ui", "list", "--gil", "{gil}", "--flat", "--format", "json"], expect);
}

function flattenUiChildren(control, out = []) {
  for (const child of Array.isArray(control && control.children) ? control.children : []) {
    out.push(child);
    flattenUiChildren(child, out);
  }
  return out;
}

/**
 * UI 阶段：容器挂 layout，client-* 控件挂容器节点；创建 id 由执行器从 stdout 回填。
 * 悬浮页/嵌套容器显式非阻断 deferred，不硬塞进 client-container 命令面。
 */
function buildUiSteps(blueprint) {
  const panels = Array.isArray(blueprint?.ui) ? blueprint.ui : [];
  const steps = [];
  for (const panel of panels) {
    if (!panel || typeof panel.id !== "string" || !panel.id.trim()) continue;
    const panelId = panel.id;
    const panelName = panel.name ?? panelId;
    if (panel.surface === "floating-page") {
      steps.push(
        step({
          id: "ui.panel." + panelId,
          stage: "ui",
          title: "悬浮页面板「" + panelName + "」",
          supported: false,
          blocking: false,
          reason: "FLOATING_PAGE_DEFERRED",
          note: "M3 只覆盖 layout 上的客户端控件容器；悬浮页实体创建待 M4",
        }),
      );
      continue;
    }
    const controls = Array.isArray(panel.controls) ? panel.controls : [];
    const containers = controls.filter(isUiContainer);
    if (containers.length === 0) {
      steps.push(
        step({
          id: "ui.panel." + panelId,
          stage: "ui",
          title: "面板「" + panelName + "」缺少客户端控件容器",
          supported: false,
          blocking: false,
          reason: "UI_CONTAINER_REQUIRED",
          note: "客户端控件必须放在 ClientUIContainerControl 容器内；补容器后重跑 plan",
        }),
      );
      continue;
    }
    const layout = uiLayoutOf(panel);
    for (const container of containers) {
      const containerId = String(container.id ?? "");
      if (!containerId) continue;
      const containerStepId = "ui.container." + panelId + "." + containerId;
      const containerArgs = ["gsts", "assets:ui", "create", "--type", "client-container"];
      if (layout) containerArgs.push("--on", "layout:" + layout);
      containerArgs.push("--name", String(container.name ?? containerId), "--gil", "{gil}", "--format", "json", "--write", "--yes");
      steps.push(
        step({
          id: containerStepId,
          stage: "ui",
          title: "创建客户端容器「" + (container.name ?? containerId) + "」",
          command: containerArgs,
          preconditions: [
            precondition("map.ready", "地图已创建/确认"),
            precondition("backup.available", "备份目录可写"),
          ],
          readback: [uiListReadback("容器节点 id 出现在 assets:ui list --flat 输出")],
          rollback: "从 .gil 备份恢复（容器与布局成员一并回退）",
          produces: {
            from: "container",
            key: "ui:container:" + panelId + "." + containerId,
            aliases: ["ui:control:" + containerId],
          },
        }),
      );
      for (const child of flattenUiChildren(container)) {
        const childId = String(child?.id ?? "");
        if (!childId) continue;
        if (isUiContainer(child)) {
          steps.push(
            step({
              id: "ui.container." + panelId + "." + childId,
              stage: "ui",
              title: "嵌套容器「" + (child.name ?? childId) + "」",
              supported: false,
              blocking: false,
              reason: "NESTED_CONTAINER_DEFERRED",
              note: "宿主 client-container 只能挂 layout；嵌套容器需 container save-template/instantiate（M4）",
            }),
          );
          continue;
        }
        const kind = uiKindOf(child.type);
        if (!kind) {
          steps.push(
            step({
              id: "ui.control." + panelId + "." + childId,
              stage: "ui",
              title: "未知控件「" + (child.name ?? childId) + "」",
              supported: false,
              blocking: false,
              reason: "UNKNOWN_CONTROL_KIND",
              note: "控件类型不在官方 11 类内：" + String(child.type ?? "(空)"),
            }),
          );
          continue;
        }
        steps.push(
          step({
            id: "ui.control." + panelId + "." + childId,
            stage: "ui",
            title: "创建控件「" + (child.name ?? childId) + "」",
            command: [
              "gsts",
              "assets:ui",
              "create",
              "--type",
              kind,
              "--on",
              "container:{containerNodeId}",
              "--name",
              String(child.name ?? childId),
              "--gil",
              "{gil}",
              "--format",
              "json",
              "--write",
              "--yes",
            ],
            requires: [containerStepId],
            preconditions: [
              precondition("map.ready", "地图已创建/确认"),
              precondition("backup.available", "备份目录可写"),
            ],
            readback: [uiListReadback("控件 id 出现在 assets:ui list --flat 输出")],
            rollback: "从 .gil 备份恢复（控件节点回退）",
            bind: { containerNodeId: "ui:container:" + panelId + "." + containerId },
            produces: { from: "control", key: "ui:control:" + childId },
          }),
        );
      }
    }
    for (const control of controls.filter((item) => !isUiContainer(item))) {
      steps.push(
        step({
          id: "ui.control." + panelId + "." + String(control?.id ?? "unknown"),
          stage: "ui",
          title: "顶层控件「" + (control?.name ?? control?.id ?? "?") + "」",
          supported: false,
          blocking: false,
          reason: "UI_CONTAINER_REQUIRED",
          note: "client-* 控件只能创建在客户端容器节点下",
        }),
      );
    }
  }
  return steps;
}

function scriptRegistryOf(blueprint) {
  const entries = [];
  const seen = new Set();
  const registry = Array.isArray(blueprint?.scripts?.registry) ? blueprint.scripts.registry : [];
  for (const item of registry) {
    if (!item) continue;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const entryFile =
      typeof item.entryFile === "string" ? item.entryFile.trim() : typeof item.path === "string" ? item.path.trim() : "";
    if (!name || !entryFile || seen.has(name)) continue;
    seen.add(name);
    entries.push({ name: name, entryFile: entryFile });
  }
  if (entries.length > 0) return entries;
  // 兼容 v0.6 蓝图：ui[].clientScript 就是注册表来源
  for (const panel of Array.isArray(blueprint?.ui) ? blueprint.ui : []) {
    const script = panel?.clientScript;
    const name = script && typeof script.id === "string" ? script.id.trim() : "";
    const entryFile = script && typeof script.path === "string" ? script.path.trim() : "";
    if (!name || !entryFile || seen.has(name)) continue;
    seen.add(name);
    entries.push({ name: name, entryFile: entryFile });
  }
  return entries;
}

function scriptMountsOf(blueprint) {
  const mounts = [];
  const wiring = Array.isArray(blueprint?.wiring?.scriptMounts) ? blueprint.wiring.scriptMounts : [];
  const bindings = Array.isArray(blueprint?.scripts?.indexBindings) ? blueprint.scripts.indexBindings : [];
  for (const item of wiring) {
    const scriptRef = String(item?.scriptRef ?? item?.script ?? "").trim();
    const hostRef = String(item?.hostRef ?? item?.controlRef ?? item?.host ?? "").trim();
    if (!scriptRef || !hostRef) {
      mounts.push({ scriptRef: scriptRef, hostRef: hostRef, indexId: null, reason: "HOST_REF_MISSING" });
      continue;
    }
    const exact = bindings.find(
      (row) =>
        row &&
        String(row.scriptRef ?? "") === scriptRef &&
        String(row.hostRef ?? row.controlRef ?? row.key ?? "") === hostRef,
    );
    const loose = bindings.find((row) => row && String(row.scriptRef ?? "") === scriptRef);
    const binding = exact ?? loose;
    mounts.push({
      scriptRef: scriptRef,
      hostRef: hostRef,
      indexId: binding && binding.indexId !== undefined && binding.indexId !== null ? binding.indexId : null,
    });
  }
  if (mounts.length === 0 && bindings.length > 0) {
    for (const row of bindings) {
      const scriptRef = String(row?.scriptRef ?? "").trim();
      const hostRef = String(row?.hostRef ?? row?.controlRef ?? row?.key ?? "").trim();
      mounts.push({ scriptRef: scriptRef, hostRef: hostRef, indexId: row?.indexId ?? null });
    }
  }
  if (mounts.length === 0) {
    // 兼容 v0.6 蓝图：ui[].indexIds 的 key 是控件 id，value 是已分配的索引 id
    for (const panel of Array.isArray(blueprint?.ui) ? blueprint.ui : []) {
      const script = panel?.clientScript;
      const scriptRef = script && typeof script.id === "string" ? script.id : "";
      if (!scriptRef) continue;
      const indexIds = panel && panel.indexIds && typeof panel.indexIds === "object" ? panel.indexIds : {};
      for (const key of Object.keys(indexIds).sort()) {
        mounts.push({ scriptRef: scriptRef, hostRef: key, indexId: indexIds[key] });
      }
    }
  }
  return mounts;
}

/**
 * scripts 阶段：register 先于 mount；indexId=null 的 mount 显式 blocking 拒绝，
 * 回读用 assets:scripts list/mounts 的 JSON，不把"命令退出码 0"当挂载成功。
 */
function buildScriptSteps(blueprint) {
  const registry = scriptRegistryOf(blueprint);
  const steps = [];
  const registerStepIds = new Map();
  for (const item of registry) {
    const stepId = "scripts.register." + item.name;
    registerStepIds.set(item.name, stepId);
    steps.push(
      step({
        id: stepId,
        stage: "scripts",
        title: "登记 Lua 脚本「" + item.name + "」",
        command: [
          "gsts",
          "assets:scripts",
          "register",
          "--gil",
          "{gil}",
          "--name",
          item.name,
          "--path",
          item.entryFile,
          "--source-file",
          "{outDir}/" + item.entryFile,
          "--write",
          "--format",
          "json",
        ],
        preconditions: [
          precondition("map.ready", "地图已创建/确认"),
          precondition("script.source_exists", "Lua 源文件存在"),
          precondition("backup.available", "备份目录可写"),
        ],
        readback: [
          readback(
            ["gsts", "assets:scripts", "list", "--gil", "{gil}", "--format", "json"],
            "登记条目存在且 external 字节数与源文件一致",
          ),
        ],
        rollback: "从备份恢复 .gil 与 external_lua_file",
        produces: { from: "script", key: "script:" + item.name },
        scriptName: item.name,
        sourceFile: "{outDir}/" + item.entryFile,
      }),
    );
  }
  for (const mount of scriptMountsOf(blueprint)) {
    const mountId = "scripts.mount." + mount.scriptRef + "." + mount.hostRef;
    const base = {
      id: mountId,
      stage: "scripts",
      title: "挂载「" + mount.scriptRef + "」到控件「" + mount.hostRef + "」",
      command: [
        "gsts",
        "assets:scripts",
        "mount",
        "--gil",
        "{gil}",
        "--host",
        "{hostGuid}",
        "--script",
        "{scriptGuid}",
        "--write",
        "--format",
        "json",
      ],
      bind: {
        hostGuid: "ui:control:" + mount.hostRef,
        scriptGuid: "script:" + mount.scriptRef,
      },
      requires: registerStepIds.has(mount.scriptRef) ? [registerStepIds.get(mount.scriptRef)] : [],
      preconditions: [
        precondition("map.ready", "地图已创建/确认"),
        precondition("backup.available", "备份目录可写"),
      ],
      readback: [
        readback(
          ["gsts", "assets:scripts", "mounts", "--gil", "{gil}", "--format", "json"],
          "mounts 包含 host=<控件 guid> 与 script=<脚本 guid> 的配对",
        ),
      ],
      rollback: "从备份恢复 .gil 挂载槽",
      hostRef: mount.hostRef,
      scriptRef: mount.scriptRef,
      indexId: mount.indexId,
    };
    if (!registerStepIds.has(mount.scriptRef)) {
      steps.push(
        step({
          ...base,
          supported: false,
          blocking: false,
          reason: "SCRIPT_NOT_REGISTERED",
          note: "蓝图 scripts.registry 缺脚本「" + mount.scriptRef + "」",
        }),
      );
      continue;
    }
    if (mount.reason === "HOST_REF_MISSING") {
      steps.push(
        step({
          ...base,
          supported: false,
          blocking: false,
          reason: "HOST_REF_MISSING",
          note: "wiring.scriptMounts 缺 hostRef，无法解析控件 guid",
        }),
      );
      continue;
    }
    if (mount.indexId === null || mount.indexId === undefined) {
      steps.push(
        step({
          ...base,
          supported: false,
          blocking: false,
          reason: "INDEX_ID_MISSING",
          note: "蓝图 scripts.indexBindings 的 indexId 为空：先建 UI，再由编辑器分配索引回填 indexId，然后重跑 plan 的 scripts 阶段；mount 不执行也不假装成功，其余步骤照常",
        }),
      );
      continue;
    }
    steps.push(step(base));
  }
  return steps;
}

function buildCompileSteps(blueprint, ctx) {
  const graphs = Array.isArray(blueprint?.nodeGraphs) ? blueprint.nodeGraphs : [];
  if (graphs.length === 0) {
    return [
      step({
        id: "logic.compile",
        stage: "compile",
        title: "编译节点图",
        supported: false,
        blocking: false,
        reason: "NO_NODE_GRAPHS",
        note: "蓝图没有 nodeGraphs；M1 不生成逻辑，先补逻辑段再编译",
      }),
    ];
  }
  // 带信号的图必须用**完整 config**（含 inject.mapId）编译才能拿到地图的信号注册表：
  // 实测 gsts.compile.config.ts（无 inject）会报 signal registry is required when encoding signal nodes。
  // --noinject 仍然不写地图，注入留给 inject 阶段。
  const injectMapId = Number(blueprint?.host?.inject?.mapId);
  const compileConfig = Number.isSafeInteger(injectMapId) && injectMapId > 0 ? "gsts.config.ts" : "gsts.compile.config.ts";
  return [
    step({
      id: "logic.compile",
      stage: "compile",
      title: "编译 " + graphs.length + " 张节点图（不注入）",
      requires: ["resources.signals.registered"],
      command: ["gsts", "-c", "{hostProject}/" + compileConfig, "--noinject"],
      preconditions: [
        precondition("host.built", "宿主已构建"),
        precondition("hostProject.exists", "host-project/gsts.compile.config.ts 存在"),
        precondition("signals.registered", "蓝图声明的信号已注册（编译要从地图提取信号类型）"),
      ],
      readback: [
        readback(
          ["node", "-e", "JSON.stringify(require('node:fs').readdirSync('{hostProject}/dist/src').filter(function(f){return f.slice(-4)==='.gia'}))"],
          "至少 1 个 .gia 产物（单图 game.gia；多图 game_<n>.gia，宿主按图拆文件）",
        ),
        readback(
          ["node", "-e", "JSON.parse(require('node:fs').readFileSync('{hostProject}/dist/src/game.json','utf8')).length>0"],
          "IR JSON 非空（空数组说明工程三件套缺失或逻辑未注册）",
        ),
      ],
      rollback: null,
    }),
  ];
}

// 注入器按 id 找 root6 文件夹条目；map 上没有同 id 的 NodeGraph 占位就报
// "target NodeGraph not found: <id>"（实测 2026-12-04，slice 1073741859）。
// 所以 inject 前必须为每张服务端图建占位：assets:node-graphs create --graph-id <id>。
function buildGraphPlaceholderSteps(blueprint) {
  const graphs = [];
  (Array.isArray(blueprint?.nodeGraphs) ? blueprint.nodeGraphs : []).forEach((graph, index) => {
    if (!graph) return;
    const side = String(graph.side ?? "server");
    if (side === "client") {
      const kind = clientGraphKindOf(graph);
      graphs.push({ graph, side: "client", typeId: kind ? kind.typeId : null, id: kind ? clientGraphIdOf(graph, index) : null, index });
      return;
    }
    if (side !== "server") return;
    const explicit = Number(graph.graphId ?? graph.numericId);
    const fallbackBase = Number(blueprint?.host?.inject?.nodeGraphId);
    const fallback = Number.isSafeInteger(fallbackBase) && fallbackBase > 0 ? fallbackBase + index : null;
    const id = Number.isSafeInteger(explicit) && explicit > 0 ? explicit : fallback;
    graphs.push({ graph, side: "server", typeId: 20000, id: id, index });
  });
  if (graphs.length === 0) return [];
  const injectMapId = Number(blueprint?.host?.inject?.mapId);
  const injectConfigured = Number.isSafeInteger(injectMapId) && injectMapId > 0;
  const unsupported = graphs.filter((item) => item.side === "client" && !item.typeId);
  if (unsupported.length > 0) {
    return [
      step({
        id: "logic.placeholders",
        stage: "inject",
        title: "客户端节点图占位（类型未支持）",
        supported: false,
        blocking: true,
        reason: "CLIENT_GRAPH_TYPE_REQUIRED",
        note: "客户端图类型未识别（已支持：角色操控技能 20010/角色技能 20002/造物技能 20008/造物状态 20009/造物状态决策 20007）：" + unsupported.map((item) => item.graph.id ?? item.index).join(", "),
      }),
    ];
  }
  const missing = graphs.filter((item) => !item.id && item.side === "server");
  if (missing.length > 0 && !injectConfigured) return [];
  if (missing.length > 0) {
    return [
      step({
        id: "logic.placeholders",
        stage: "inject",
        title: "节点图占位（缺 id）",
        supported: false,
        blocking: true,
        reason: "GRAPH_ID_REQUIRED",
        note: "服务端图需要显式 graphId/numericId 才能建占位并注入：" + missing.map((item) => item.graph.id ?? item.index).join(", "),
      }),
    ];
  }
  return graphs.map((item) => {
    const args = ["gsts", "assets:node-graphs", "create", "--graph-id", String(item.id), "--name", String(item.graph.name ?? item.graph.id ?? "节点图")];
    if (item.side === "client") args.push("--type", String(item.typeId));
    args.push("--gil", "{gil}", "--write");
    return step({
      id: "logic.placeholder." + item.id,
      stage: "inject",
      title: (item.side === "client" ? "创建客户端节点图占位 " : "创建节点图占位 ") + item.id + "「" + (item.graph.name ?? item.graph.id) + "」",
      command: args,
      preconditions: [precondition("map.exists", "目标 .gil 可写"), precondition("map.ready", "地图阶段已确认")],
      readback: [readback(["gsts", "assets:node-graphs", "read", "--gil", "{gil}", "--json"], "图 " + item.id + " 存在于 root10")],
      meta: { kind: "graph-placeholder", graphId: item.id },
      rollback: ".gsts/backups 恢复",
      note: item.side === "client"
        ? "客户端图占位类型 --type " + item.typeId + "（角色操控技能 20010 / 角色技能 20002 / 造物技能 20008 / 造物状态 20009 / 造物状态决策 20007）；20002/20008 的执行通道是技能配置绑定，20009/20007 由决策图与复杂造物特化配置驱动"
        : "同一 id 已存在时宿主会报 already exists；已注入过的图可跳过本步（apply --resume/--stage）",
    });
  });
}

function buildInjectSteps(blueprint) {
  const injectMapId = Number(blueprint?.host?.inject?.mapId);
  const configured = Number.isSafeInteger(injectMapId) && injectMapId > 0;
  const graphs = Array.isArray(blueprint?.nodeGraphs) ? blueprint.nodeGraphs : [];
  if (graphs.length === 0) {
    return [
      step({
        id: "logic.inject",
        stage: "inject",
        title: "注入节点图",
        supported: false,
        blocking: false,
        reason: "NO_NODE_GRAPHS",
        note: "没有节点图可注入",
      }),
    ];
  }
  if (!configured) {
    return [
      step({
        id: "logic.inject",
        stage: "inject",
        title: "注入节点图",
        supported: false,
        blocking: true,
        reason: "HOST_INJECT_REQUIRED",
        note: "host.inject.mapId 缺失或为 0：先在蓝图 host.inject 填 gameRegion/playerId/mapId/nodeGraphId",
      }),
    ];
  }
  return [
    step({
      id: "logic.inject",
      stage: "inject",
      title: "注入到地图 " + injectMapId,
      requires: ["logic.compile"],
      command: ["gsts", "-c", "{hostProject}/gsts.config.ts"],
      preconditions: [
        precondition("compile.ok", "上一步编译成功"),
        precondition("map.sha_locked", "目标 .gil 源 SHA 已锁定"),
        precondition("backup.available", "备份目录可写"),
      ],
      readback: [
        readback(["gsts", "assets:node-graphs", "read", "--gil", "{gil}", "--json"], "目标图存在且节点/连线与编译产物一致"),
        readback(["sha256sum", "{gil}"], "注入前后 SHA 变化且 Temp 与 Save_Level 同步"),
      ],
      rollback: ".gsts/backups/<mapId>.gil.<ts>.bak 恢复 + maps:resync",
    }),
  ];
}

// ---- 节点图挂载（M5 / 反馈 F-20261204-03）--------------------------------
// 口径：qianxing/knowledge/graph-mounts.json + project/decisions/ADR-0005。
// 注入 ≠ 生效：服务端实体图必须挂在 kind=entity（root5 场景实体）上；def 层只改模板，不执行。
// 宿主/图 id/实体 id 任一解析不到 → blocking 步骤，不静默跳过。

export const LEVEL_ENTITY_ID = 1094713345;
export const PLAYER_TEMPLATE_ID = 1086324737;

function graphRefOf(graph, index) {
  const ref = graph && (graph.id ?? graph.name);
  return ref === undefined || ref === null || ref === "" ? "graph-" + (index + 1) : String(ref);
}

function graphKindOf(graph) {
  const kind = String((graph && (graph.kind ?? graph.graphKind)) ?? "");
  // 客户端图默认不挂实体（执行通道=技能配置/单位状态）；除非显式声明 entity-mount。
  if (graph && graph.side === "client" && graph.executionChannel !== "entity-mount") return "skill";
  if (kind.includes("技能")) return "skill";
  if (kind.includes("状态")) return "unit-status";
  if (kind.includes("复合")) return "composite";
  if (kind.includes("实体") || kind === "entity" || kind === "server-entity") return "entity";
  return graph && graph.side === "client" ? "skill" : "entity";
}

function planGraphIdOf(graph, index, blueprint) {
  if (graph && graph.side === "client") return clientGraphIdOf(graph, index);
  return graphNumericIdOf(graph, index, blueprint);
}

/** 在 bindings.skillConfigs 里找绑定了该图 id 的技能配置。 */
function findSkillBinding(blueprint, graphId) {
  const list = Array.isArray(blueprint?.bindings?.skillConfigs) ? blueprint.bindings.skillConfigs : [];
  for (const config of list) {
    const id = Number(config?.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const ids = Array.isArray(config.graphIds) ? config.graphIds.map((value) => Number(value)) : [];
    if (ids.includes(Number(graphId))) return { id: id, config: config };
  }
  return null;
}

function graphNumericIdOf(graph, index, blueprint) {
  const explicit = Number(graph && (graph.graphId ?? graph.numericId));
  if (Number.isSafeInteger(explicit) && explicit > 0) return explicit;
  const injectId = Number(blueprint && blueprint.host && blueprint.host.inject && blueprint.host.inject.nodeGraphId);
  if (Number.isSafeInteger(injectId) && injectId > 0) return injectId + index;
  return null;
}

function blueprintEntityId(ref, blueprint) {
  const entities = Array.isArray(blueprint && blueprint.world && blueprint.world.entities) ? blueprint.world.entities : [];
  const hit = entities.find((entity) => entity && (entity.id === ref || entity.ref === ref));
  if (!hit) return null;
  const id = Number(hit.entityId ?? hit.guid);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function resolveMountTargets(host, blueprint) {
  const source = host && typeof host === "object" ? host : {};
  const role = String(source.role ?? source.target ?? "").toLowerCase();
  const kind = String(source.kind ?? "").toLowerCase();
  const layer = String(source.layer ?? "entity").toLowerCase() === "def" ? "def" : "entity";
  if (kind === "skill" || role === "skill") {
    return { channel: "skill", targets: [], layer: "resource", role: "skill" };
  }
  if (role === "level" || kind === "level") {
    const declared = Number(blueprint && blueprint.world && blueprint.world.levelEntityId);
    const levelId = Number.isSafeInteger(declared) && declared > 0 ? declared : LEVEL_ENTITY_ID;
    return { channel: "entity", targets: [levelId], layer, role: "level" };
  }
  if (role === "player" || kind === "player") {
    const declared = Number(blueprint && blueprint.world && blueprint.world.playerTemplateId);
    const templateId = Number.isSafeInteger(declared) && declared > 0 ? declared : PLAYER_TEMPLATE_ID;
    const declaredIds = Array.isArray(blueprint && blueprint.world && blueprint.world.playerEntityIds)
      ? blueprint.world.playerEntityIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0)
      : [];
    // 足球实测：玩家模板 def 1086324737 + 玩家实体九副本 1086324737..745 全挂，UI 事件才收得到。
    const entityIds = declaredIds.length > 0 ? declaredIds : [0, 1, 2, 3, 4, 5, 6, 7, 8].map((offset) => PLAYER_TEMPLATE_ID + offset);
    return { channel: "player", templateId, entityIds, layer, role: "player" };
  }
  const direct = Number(source.entityId ?? source.targetId ?? source.guid);
  if (Number.isSafeInteger(direct) && direct > 0) {
    return { channel: "entity", targets: [direct], layer, role: "entity" };
  }
  if (source.entityRef) {
    const id = blueprintEntityId(source.entityRef, blueprint);
    if (id) return { channel: "entity", targets: [id], layer, role: "entity", entityRef: String(source.entityRef) };
    return { channel: "entity", targets: null, layer, role: "entity", entityRef: String(source.entityRef), unresolved: true };
  }
  return { channel: "entity", targets: null, layer, role: "entity", unresolved: true };
}

/** 从 blueprint.wiring.graphMounts 或 nodeGraphs[].host 派生挂载意图（纯函数）。 */
export function blueprintGraphMounts(blueprint) {
  const graphs = Array.isArray(blueprint && blueprint.nodeGraphs) ? blueprint.nodeGraphs : [];
  const explicit = Array.isArray(blueprint && blueprint.wiring && blueprint.wiring.graphMounts)
    ? blueprint.wiring.graphMounts
    : [];
  if (explicit.length > 0) {
    return explicit.map((entry) => {
      const ref = String((entry && entry.graphRef) ?? "");
      let index = 0;
      let graph = null;
      for (let i = 0; i < graphs.length; i += 1) {
        const candidate = graphs[i];
        if (!candidate) continue;
        if (
          graphRefOf(candidate, i) === ref ||
          String(candidate.id) === ref ||
          String(candidate.numericId) === ref ||
          String(candidate.graphId) === ref
        ) {
          index = i;
          graph = candidate;
          break;
        }
      }
      return {
        graphRef: ref || graphRefOf(graph, index),
        graph,
        index,
        host: (entry && entry.host) ?? (graph && graph.host) ?? {},
        acknowledgeNonExecuting: Boolean(entry && entry.acknowledgeNonExecuting),
      };
    });
  }
  return graphs.map((graph, index) => ({
    graphRef: graphRefOf(graph, index),
    graph,
    index,
    host: (graph && graph.host) ?? {},
    acknowledgeNonExecuting: Boolean(graph && graph.acknowledgeNonExecuting),
  }));
}

function buildMountSteps(blueprint) {
  const steps = [];
  const mounts = [];
  for (const mount of blueprintGraphMounts(blueprint)) {
    const graph = mount.graph;
    const ref = mount.graphRef;
    if (!graph) {
      steps.push(step({
        id: "mount.graph." + ref,
        stage: "mount",
        title: "挂载「" + ref + "」",
        supported: false,
        blocking: true,
        reason: "GRAPH_NOT_FOUND",
        note: "wiring.graphMounts 引用了不存在的 graphRef：" + ref,
      }));
      continue;
    }
    const kind = graphKindOf(graph);
    // 造物链的 20009/20007 既不是实体挂载，也不是技能配置绑定：
    //   20009 由 20007 决策图的 switchToSelfExecutionStatus(状态节点图配置ID) 指向；
    //   20007 由编辑器「复杂造物 → 特化配置」选择（无 CLI 读写面）。
    // 落到下面的通用 skill 分支会被误导成「补 bindings.skillConfigs[].graphIds」（错误建议），
    // 所以单独产出非阻断步骤，把真实执行通道写进 note；真正的编辑器步骤见 bindings.creationDecision。
    const clientKind = graph && graph.side === "client" ? clientGraphKindOf(graph) : null;
    if (clientKind && (clientKind.typeId === 20009 || clientKind.typeId === 20007)) {
      const graphId = planGraphIdOf(graph, mount.index, blueprint);
      steps.push(step({
        id: "resources.bind." + ref,
        stage: "bindings",
        title: "造物链图「" + (graph.name ?? ref) + "」（" + clientKind.typeId + " " + clientKind.api + "）",
        supported: false,
        blocking: false,
        reason: "EDITOR_ONLY",
        meta: {
          kind: clientKind.typeId === 20007 ? "creation-decision-graph" : "creation-status-graph",
          clientType: clientKind.typeId,
          graphId: graphId,
        },
        note: clientKind.typeId === 20007
          ? "20007 造物状态决策图由编辑器「复杂造物 → 特化配置」选择（无 CLI 读写面）；不要补 bindings.skillConfigs（模板 28 只绑 20008）"
          : "20009 造物状态图由 20007 决策图的 switchToSelfExecutionStatus 指向（状态节点图配置ID=本图 numericId）；不要补 bindings.skillConfigs（模板 28 只绑 20008）",
        rollback: "无（编辑器/决策图引用步骤）",
      }));
      continue;
    }
    if (kind === "skill" || kind === "unit-status" || kind === "composite") {
      const graphId = planGraphIdOf(graph, mount.index, blueprint);
      const binding = kind === "skill" && graphId ? findSkillBinding(blueprint, graphId) : null;
      if (binding) {
        // 客户端技能图的执行通道 = 技能配置绑定（不是实体挂载）；绑定步骤在 bindings 阶段
        steps.push(step({
          id: "resources.bind." + ref,
          stage: "bindings",
          title: "绑定「" + (graph.name ?? ref) + "」→ 技能配置 " + binding.id,
          supported: true,
          blocking: false,
          requires: ["bindings.skillConfig." + binding.id],
          command: ["gsts", "assets:skill-config", "list", "--gil", "{gil}", "--json"],
          readback: [readback(["gsts", "assets:skill-config", "list", "--gil", "{gil}", "--json"], "skillConfigs 含 id=" + binding.id + " 且绑定图 " + graphId)],
          meta: { kind: "skill-binding", id: binding.id, graphId: graphId, configId: binding.id },
          note: "客户端/技能图的执行通道是 assets:skill-config create --graph-id；不要用 assets:mounts",
        }));
        continue;
      }
      steps.push(step({
        id: "resources.bind." + ref,
        stage: "resources",
        title: "绑定「" + (graph.name ?? ref) + "」（" + kind + "）",
        supported: false,
        blocking: false,
        reason: kind === "composite" ? "COMPOSITE_INLINED" : "SKILL_BINDING_REQUIRED",
        note:
          kind === "composite"
            ? "复合节点不独立运行，随宿主图内联；无需挂载"
            : "执行通道不是实体挂载：技能图走 assets:skill-config --graph-id / 单位状态资源；补 bindings.skillConfigs[].graphIds 即可执行绑定",
      }));
      continue;
    }
    const graphId = graphNumericIdOf(graph, mount.index, blueprint);
    const base = {
      id: "mount.graph." + ref,
      stage: "mount",
      title: "挂载「" + (graph.name ?? ref) + "」",
      requires: ["logic.inject"],
    };
    if (!graphId) {
      steps.push(step({ ...base, supported: false, blocking: true, reason: "GRAPH_ID_REQUIRED", note: "未给 graphId/numericId，且 host.inject.nodeGraphId 缺失：无法确定挂哪张图" }));
      continue;
    }
    const hostSpec = mount.host && typeof mount.host === "object" ? mount.host : {};
    if (Object.keys(hostSpec).length === 0) {
      steps.push(step({
        ...base,
        supported: false,
        blocking: true,
        reason: "GRAPH_HOST_REQUIRED",
        note: "服务端实体图没有宿主（挂载第一定律：注入≠生效）；补 nodeGraphs[].host 或 wiring.graphMounts[].host",
      }));
      continue;
    }
    const target = resolveMountTargets(hostSpec, blueprint);
    if (target.channel === "skill") {
      steps.push(step({ ...base, supported: false, blocking: false, reason: "SKILL_BINDING_REQUIRED", note: "host.kind=skill：技能图必须绑定技能配置，不挂实体" }));
      continue;
    }
    const hasTargets = target.channel === "player"
      ? Array.isArray(target.entityIds) && target.entityIds.length > 0
      : Array.isArray(target.targets) && target.targets.length > 0;
    if (!hasTargets) {
      steps.push(step({
        ...base,
        supported: false,
        blocking: true,
        reason: "ENTITY_NOT_BOUND",
        note: "宿主实体解析不到：给 host.entityId，或在 world.entities 里为 entityRef=" + String(hostSpec.entityRef ?? "?") + " 填真实 entityId",
      }));
      continue;
    }
    let emitted = 0;
    const planned = [];
    if (target.channel === "player") {
      planned.push({ targetId: target.templateId, layer: "def" });
      for (const entityId of target.entityIds) planned.push({ targetId: entityId, layer: "entity" });
    } else {
      for (const targetId of target.targets) planned.push({ targetId: targetId, layer: target.layer });
    }
    for (const item of planned) {
      const targetId = item.targetId;
      const layer = item.layer;
      if (layer === "def" && target.role !== "player" && !mount.acknowledgeNonExecuting) {
        steps.push(step({
          ...base,
          supported: false,
          blocking: true,
          reason: "DEF_LAYER_NOT_EXECUTED",
          note: "def 层只改模板、场景不执行；确为运行时模板请显式 acknowledgeNonExecuting=true",
        }));
        continue;
      }
      const command = [
        "gsts",
        "assets:mounts",
        "attach",
        String(targetId),
        "--graph",
        String(graphId),
        layer === "def" ? "--def" : "--entity",
        "--gil",
        "{gil}",
        "--write",
      ];
      steps.push(step({
        ...base,
        id: planned.length > 1 ? base.id + "." + layer + "." + targetId : base.id,
        title: "挂载「" + (graph.name ?? ref) + "」→ " + layer + " " + targetId,
        command,
        mount: { graphRef: ref, graphId, targetId, layer, role: target.role },
        rollback: "gsts assets:mounts detach " + targetId + " --graph " + graphId + " " + (layer === "def" ? "--def" : "--entity") + " --gil {gil} --write",
        preconditions: [
          precondition("graph.injected", "目标图已在地图 root10（先注入）"),
          precondition("entity.exists", "目标在场景实体/元件表里"),
        ],
        readback: [
          readback(
            ["gsts", "assets:mounts", "list", "--gil", "{gil}"],
            "kind=entity 行 target=" + targetId + " 的 graphs 含 " + graphId + "；def-only 不算执行",
          ),
        ],
      }));
      emitted += 1;
      mounts.push({ graphRef: ref, graphName: graph.name ?? ref, graphId, targetId, layer, role: target.role });
    }
    if (emitted === 0 && !steps.some((item) => item.id === base.id || item.id.startsWith(base.id + "."))) {
      steps.push(step({ ...base, supported: false, blocking: true, reason: "ENTITY_NOT_BOUND", note: "没有可挂载的目标实体" }));
    }
  }
  return { steps, mounts };
}

function buildVerifySteps(blueprint, mountSummary) {
  const hasGraphs = Array.isArray(blueprint?.nodeGraphs) && blueprint.nodeGraphs.length > 0;
  const steps = [];
  const mounts = Array.isArray(mountSummary) ? mountSummary : [];
  if (mounts.length > 0) {
    steps.push(
      step({
        id: "verify.mountCoverage",
        stage: "verify",
        title: "挂载覆盖断言（" + mounts.length + " 个挂载点）",
        command: ["gsts", "assets:mounts", "list", "--gil", "{gil}"],
        preconditions: [precondition("map.exists", "目标 .gil 存在")],
        readback: [
          readback(
            ["gsts", "assets:mounts", "list", "--gil", "{gil}"],
            "每张服务端实体图至少出现在一个 kind=entity 行；def-only 视为失败（不在 not-mounted 段不代表会执行）",
          ),
        ],
      }),
    );
  }
  steps.push(
    step({
      id: "verify.readback",
      stage: "verify",
      title: "结构与行为验证",
      supported: false,
      blocking: false,
      reason: "STAGE_DEFERRED",
      note: hasGraphs ? "M2 接模拟器/真机读数（日志锚点 + 截图）；当前只做结构回读" : "无图可验",
    }),
  );
  return steps;
}

/**
 * 生成装配计划。
 * @param {object} blueprint
 * @param {{host?: {root?: string, built?: boolean, commit?: string}, outDir?: string, mapName?: string}} [options]
 */
// 地图可见性：编辑器地图列表来自 Temp/<id>.gil + Beyond_Local_Save_Player.gip 注册。
// 建图和任何 --write 之后都必须 maps:resync，且必须排在所有写盘之后——
// 否则编辑器列表看不到新地图（2026-12-04 用户两次踩到；宿主的 assets:entities/ui/static-assemblies
// 会各自 resync，但 signals/skill-config/mounts/注入这些路径不会，最后一步必须显式补）。
function buildSyncSteps(target) {
  const mode = target?.mode ?? "reuse";
  if (mode !== "create" && !(target && target.mapId)) return [];
  const mapId = mode === "create" ? "{createdMapId}" : String(target.mapId);
  return [
    step({
      id: "map.resync",
      stage: "sync",
      title: "同步地图到编辑器并注册（地图列表可见性）",
      command: ["gsts", "maps:resync", "--map-id", mapId],
      preconditions: [
        precondition("map.ready", "地图已创建/确认，且所有 .gil 写入步骤已完成（本步骤必须是最后一步写盘）"),
      ],
      // 回读 = 再跑一次同名命令（幂等）：输出必须含 "resynced map <id>" 与 "temp="，
      // 证明 Temp 已刷新、.gip 已注册。Save/Temp 的 sha 一致性由构建脚本 evidence 断言。
      readback: [
        readback(
          ["gsts", "maps:resync", "--map-id", mapId],
          "输出含 resynced map " + mapId + " 与 temp=（Temp 已刷新、.gip 已注册）",
        ),
      ],
      meta: { kind: "map-resync", mapId: mapId },
      rollback: "无（只刷新 Temp 与 .gip 注册信息，不改 Save_Level）",
      note: "编辑器看不到新地图 = Temp/.gip 注册没刷新。任何 --write 或建图之后都要 maps:resync，而且必须是最后一步；编辑器开着时可能覆盖注册，刷完再打开地图列表。",
    }),
  ];
}

export function planAssembly(blueprint, options = {}) {
  const warnings = [];
  const blockers = [];
  const target = resolveMapTarget(blueprint, options);
  const ctx = { outDir: options.outDir ?? "qianxing/out" };

  if (!blueprint || typeof blueprint !== "object") {
    blockers.push({ code: "BLUEPRINT_INVALID", stage: "map", message: "蓝图不是对象", blocking: true });
  } else if (!target.mapId && target.mode === "reuse") {
    blockers.push({ code: "MAP_ID_REQUIRED", stage: "map", message: "复用模式缺少 mapId", blocking: true });
  }

  const mountPlan = buildMountSteps(blueprint);
  const steps = [
    ...buildMapSteps(target, ctx),
    ...buildResourceSteps(blueprint),
    ...buildResourceAssetSteps(blueprint, { step, precondition, readback }),
    ...buildWorldSteps(blueprint, { step, precondition, readback }),
    ...buildUiSteps(blueprint),
    ...buildScriptSteps(blueprint),
    ...buildCompileSteps(blueprint, ctx),
    ...buildGraphPlaceholderSteps(blueprint),
    ...buildInjectSteps(blueprint),
    ...buildBindingSteps(blueprint, { step, precondition, readback }),
    ...mountPlan.steps,
    ...buildSyncSteps(target),
    ...buildVerifySteps(blueprint, mountPlan.mounts),
  ];

  // 阶段分组（保持 STAGE_ORDER）
  const stages = STAGE_ORDER.map((stage) => {
    const stageSteps = steps.filter((s) => s.stage === stage);
    const supported = stageSteps.filter((s) => s.supported);
    const unsupported = stageSteps.filter((s) => !s.supported);
    const status = stageSteps.length === 0 ? "skipped" : unsupported.length === 0 ? "ready" : supported.length === 0 ? "unsupported" : "partial";
    return {
      stage,
      label: STAGE_LABELS[stage],
      status,
      steps: stageSteps.map((s) => s.id),
      reasons: [...new Set(unsupported.map((s) => s.reason).filter(Boolean))],
    };
  });

  for (const s of steps) {
    if (!s.supported && s.blocking) blockers.push({ code: s.reason ?? "BLOCKED", stage: s.stage, message: s.title, stepId: s.id, blocking: true });
  }
  if (target.mode === "create" && !target.name) warnings.push("地图名为空：将使用默认名生成");

  const plan = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: PLAN_KIND,
    generatedBy: "qianxing/plan.mjs",
    blueprint: {
      schemaVersion: blueprint?.schemaVersion ?? null,
      game: blueprint?.game ? { id: blueprint.game.id ?? null, name: blueprint.game.name ?? null } : null,
    },
    map: target,
    host: options.host
      ? { root: options.host.root ?? null, built: Boolean(options.host.built), commit: options.host.commit ?? null }
      : null,
    stages,
    steps,
    mounts: mountPlan.mounts,
    blockers,
    warnings,
    status: blockers.length > 0 ? "blocked" : steps.some((s) => !s.supported) ? "partial" : "ready",
  };
  plan.planHash = planHashOf(plan);
  return plan;
}

/** 人类可读摘要（CLI 用）。 */
export function summarizePlan(plan) {
  const lines = [];
  const head = plan.status === "ready" ? "就绪" : plan.status === "partial" ? "部分就绪（含未实现阶段）" : "被阻断";
  lines.push("装配计划 " + plan.planHash.slice(0, 12) + " · " + head);
  lines.push("  地图：" + (plan.map.mode === "create" ? "新建「" + plan.map.name + "」" : "复用 " + (plan.map.mapId ?? "?")));
  for (const stage of plan.stages) {
    if (stage.status === "skipped") continue;
    const badge = stage.status === "ready" ? "✓" : stage.status === "partial" ? "◐" : "✗";
    const reasons = stage.reasons.length ? "（" + stage.reasons.join(", ") + "）" : "";
    lines.push("  " + badge + " " + stage.stage.padEnd(10) + " " + stage.steps.length + " 步" + reasons);
  }
  for (const blocker of plan.blockers) lines.push("  ✗ 阻断：" + blocker.code + " — " + blocker.message);
  for (const warning of plan.warnings) lines.push("  ! " + warning);
  return lines.join("\n");
}

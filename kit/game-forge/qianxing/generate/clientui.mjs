// qianxing/generate/clientui.mjs — 客户端控件树 → controls.json / mapping.md / host-commands.json
//
// 依据（官方 7.2）：
// - 客户端控件 API：https://act.mihoyo.com/ys/ugc/tutorial/detail/mhtakr07vej4
// - 客户端控件和客户端脚本教程：https://act.mihoyo.com/ys/ugc/tutorial/detail/mhbgxf0nynww
// - 11 类控件清单来自官方教程「四、相关的界面控件资产」与 API 文档第 12 节继承关系：
//   容器节点 / 文本框 / 文本视窗 / 图片 / 界面动效 / 全屏界面动效 / 预设按钮 / 按键提示 /
//   光标检测区域 / 网格视窗 / 模板引用控件。
// 宿主命令面：xgenshin-ts assets:ui（qianxing/host/xgenshin.mjs 提供 planClientUiCommands 时优先调用）。
import {
  FENCE,
  asObject,
  asString,
  countBy,
  ensureArray,
  luaIdent,
  mdTable,
  sanitizeId,
  uniqueSorted,
} from "./util.mjs";

export const CLIENT_UI_DOC = {
  clientApi: "mhtakr07vej4",
  tutorial: "mhbgxf0nynww",
  entry: "mh29wpicgvh0",
};

export const CLIENT_CONTROL_SPECS = [
  {
    kind: "client-container-node",
    className: "ClientUIContainerControl",
    name: "容器节点",
    code: 91,
    query: "ContainerControl",
    usage: "组织父子关系；整体移动/缩放/隐藏；划分交互范围、控制事件穿透；父动子随",
    doc: CLIENT_UI_DOC.clientApi,
  },
  {
    kind: "client-textbox",
    className: "ClientUITextBoxControl",
    name: "文本框",
    code: 84,
    query: "TextBoxControl",
    usage: "标题/数值/提示；脚本改文字字号颜色背景对齐；计数/逐字出现效果",
    doc: CLIENT_UI_DOC.clientApi,
  },
  {
    kind: "client-textwindow",
    className: "ClientUITextWindowControl",
    name: "文本视窗",
    code: 94,
    query: "TextWindowControl",
    usage: "任务说明/日志/长故事内容；支持滚动",
    doc: CLIENT_UI_DOC.clientApi,
  },
  {
    kind: "client-image",
    className: "ClientUIImageControl",
    name: "图片",
    code: 96,
    query: "ImageControl",
    usage: "显示图片资源；颜色透明度；填充/遮罩进度；静态引用图片资产",
    doc: CLIENT_UI_DOC.clientApi,
  },
  {
    kind: "client-animation",
    className: "ClientUIAnimationControl",
    name: "界面动效",
    code: 98,
    query: "UIAnimationControl",
    usage: "播放预配置动效资源；脚本设动效编号/播放停止/层级上下",
    doc: CLIENT_UI_DOC.clientApi,
  },
  {
    kind: "client-fullscreen-animation",
    className: "ClientUIFullscreenAnimationControl",
    name: "全屏动效",
    code: 99,
    query: "FullscreenUIAnimationControl",
    usage: "章节开启/场景转场/挑战完成",
    doc: CLIENT_UI_DOC.clientApi,
  },
  {
    kind: "client-button",
    className: "ClientUIPresetButtonControl",
    name: "预设按钮",
    code: 93,
    query: "PresetButton",
    usage: "统一外观和交互状态；脚本控制可点击；默认空白需自行添加图片",
    doc: CLIENT_UI_DOC.clientApi,
  },
  {
    kind: "client-keyhint",
    className: "ClientUIKeyHintControl",
    name: "按键提示",
    code: 95,
    query: "UIKeyHintControl",
    usage: "分别显示键鼠和手柄提示；交互菜单/技能说明",
    doc: CLIENT_UI_DOC.clientApi,
  },
  {
    kind: "client-cursor-area",
    className: "ClientUICursorEventAreaControl",
    name: "光标检测区域",
    code: 85,
    query: "CursorEventArea",
    usage: "光标进入/离开/按下/抬起/点击/拖拽；读取触点信息；支持多点触控",
    doc: CLIENT_UI_DOC.clientApi,
  },
  {
    kind: "client-grid",
    className: "ClientUIGridScrollerControl",
    name: "网格视窗",
    code: 92,
    query: "GridScrollerControl",
    usage: "规律列表/收藏；列表项按数据刷新；滚动/滚动条/跳转指定项/回列表开头",
    doc: CLIENT_UI_DOC.clientApi,
  },
  {
    kind: "client-reference",
    className: "ClientUIReferenceControl",
    name: "模板引用控件",
    code: 89,
    query: "ReferenceControl",
    usage: "复用设计好的界面模块；一次设计多处使用；可查询子节点",
    doc: CLIENT_UI_DOC.clientApi,
  },
];

const SPEC_BY_CLASS = new Map(CLIENT_CONTROL_SPECS.map((spec) => [spec.className, spec]));
const SPEC_BY_KIND = new Map(CLIENT_CONTROL_SPECS.map((spec) => [spec.kind, spec]));
const SPEC_BY_NAME = new Map(CLIENT_CONTROL_SPECS.map((spec) => [spec.name, spec]));

const CONTROL_ALIASES = {
  container: "client-container-node",
  "container-node": "client-container-node",
  "client-container": "client-container-node",
  uiimage: "client-image",
  image: "client-image",
  text: "client-textbox",
  textbox: "client-textbox",
  "text-box": "client-textbox",
  textwindow: "client-textwindow",
  "text-window": "client-textwindow",
  animation: "client-animation",
  anim: "client-animation",
  "fullscreen-animation": "client-fullscreen-animation",
  fullscreen: "client-fullscreen-animation",
  button: "client-button",
  presetbutton: "client-button",
  "preset-button": "client-button",
  keyhint: "client-keyhint",
  "key-hint": "client-keyhint",
  cursor: "client-cursor-area",
  "cursor-area": "client-cursor-area",
  cursoreventarea: "client-cursor-area",
  grid: "client-grid",
  "grid-scroller": "client-grid",
  scroller: "client-grid",
  reference: "client-reference",
  "reference-control": "client-reference",
};

export function resolveControlType(rawType) {
  const raw = asString(rawType).trim();
  if (!raw) return null;
  if (SPEC_BY_CLASS.has(raw)) return SPEC_BY_CLASS.get(raw);
  if (SPEC_BY_KIND.has(raw)) return SPEC_BY_KIND.get(raw);
  if (SPEC_BY_NAME.has(raw)) return SPEC_BY_NAME.get(raw);
  const alias = CONTROL_ALIASES[raw.toLowerCase().replace(/\s+/g, "")];
  if (alias && SPEC_BY_KIND.has(alias)) return SPEC_BY_KIND.get(alias);
  const lower = raw.toLowerCase();
  for (const spec of CLIENT_CONTROL_SPECS) {
    if (spec.className.toLowerCase() === lower || spec.kind === lower) return spec;
  }
  return null;
}

export function officialControlClasses() {
  return CLIENT_CONTROL_SPECS.map((spec) => spec.className);
}

export function panelLuaPath(panel, warnings) {
  const script = asObject(panel.clientScript);
  const raw = asString(script.path).trim();
  const base = sanitizeId(panel.luaModule ?? panel.id, "panel");
  const fallback = "lua/" + base + ".lua";
  if (!raw) return fallback;
  const normalized = raw.replace(/\\/g, "/");
  if (normalized.startsWith("lua/") && normalized.endsWith(".lua")) return normalized;
  const name = normalized.split("/").pop() || base + ".lua";
  const adjusted = "lua/" + (name.endsWith(".lua") ? name : name + ".lua");
  if (warnings) warnings.push("面板 " + asString(panel.id) + " 的 clientScript.path(" + raw + ") 不在 lua/ 下，已改为 " + adjusted);
  return adjusted;
}

function panelLayoutId(panel) {
  return asString(panel.layoutId ?? asObject(panel.props).layoutId, "默认布局");
}

function pickIndexId(control, panel) {
  const direct = control.indexId ?? control.prefabIndex ?? control.index;
  if (direct !== undefined && direct !== null && direct !== "") return direct;
  const panelIndexIds = asObject(panel.indexIds);
  const keys = [asString(control.id), asString(control.name), asString(control.indexKey)];
  for (const key of keys) {
    if (key && panelIndexIds[key] !== undefined) return panelIndexIds[key];
  }
  return null;
}

function controlName(control) {
  return asString(control.name ?? control.title ?? control.label);
}

function buildNode(control, meta) {
  const spec = resolveControlType(control.type ?? control.className ?? control.kind);
  const rawType = asString(control.type ?? control.className ?? control.kind);
  const id = sanitizeId(control.id ?? control.key ?? control.name, "control-" + (meta.order + 1));
  const name = controlName(control) || id;
  const props = asObject(control.props);
  const implicit = Boolean(control.__implicit);
  const resolved = spec || {
    kind: "unknown",
    className: rawType || "unknown",
    name: name,
    code: null,
    query: null,
    usage: "未知控件类型：按原样透传，需人工核对是否为 11 类客户端控件之一",
    doc: CLIENT_UI_DOC.clientApi,
  };
  if (!spec && meta.warn) {
    meta.warn("面板 " + meta.panelId + " 控件 " + id + " 的类型 " + (rawType || "(空)") + " 不是官方 11 类客户端控件，已按 unknown 透传");
  }
  const indexKeyBase = luaIdent(meta.panelId + "_" + id, "ctrl_" + meta.order);
  const indexKey = meta.usedKeys.has(indexKeyBase) ? indexKeyBase + "_" + (meta.usedKeys.size + 1) : indexKeyBase;
  meta.usedKeys.add(indexKey);
  const indexId = implicit ? null : pickIndexId(control, { id: id, name: name, indexIds: meta.panel.indexIds });
  const placement = {
    order: meta.order,
    parentId: meta.parentId,
    siblingIndex: meta.siblingIndex,
    position: props.position !== undefined ? props.position : props.anchoredPosition !== undefined ? props.anchoredPosition : null,
    size: props.size !== undefined ? props.size : props.sizeDelta !== undefined ? props.sizeDelta : null,
    anchor: props.anchor !== undefined ? props.anchor : null,
    pivot: props.pivot !== undefined ? props.pivot : null,
    engineDefaults: props.position === undefined && props.size === undefined,
  };
  return {
    id,
    controlId: id,
    name,
    type: resolved.className,
    kind: resolved.kind,
    code: resolved.code,
    officialQuery: resolved.query,
    doc: resolved.doc,
    usage: resolved.usage,
    implicit,
    parentId: meta.parentId,
    indexKey,
    indexId,
    indexIdAssigned: typeof indexId === "number",
    lua: {
      var: "SPEC." + indexKey,
      indexParam: indexKey,
      runtime: "QAX.bind.child(name)/find(path) 优先；未命中 QAX.bind.param(key) → QAX.bind.by_prefab(prefabIndex)",
    },
    surface: meta.surface,
    placement,
    props,
    notes: ensureArray(control.notes).map(String),
    children: [],
  };
}

function buildTree(controls, meta) {
  const nodes = [];
  ensureArray(controls).forEach((control, index) => {
    const childMeta = {
      panelId: meta.panelId,
      panel: meta.panel,
      surface: meta.surface,
      parentId: meta.parentId,
      order: meta.counter.value++,
      siblingIndex: index,
      usedKeys: meta.usedKeys,
      warn: meta.warn,
    };
    const node = buildNode(control, childMeta);
    node.children = buildTree(control.children, {
      panelId: meta.panelId,
      panel: meta.panel,
      surface: meta.surface,
      parentId: node.id,
      counter: meta.counter,
      usedKeys: meta.usedKeys,
      warn: meta.warn,
    });
    nodes.push(node);
  });
  return nodes;
}

function flattenTree(nodes, depth = 0, out = []) {
  for (const node of ensureArray(nodes)) {
    out.push({ node, depth });
    flattenTree(node.children, depth + 1, out);
  }
  return out;
}

function findContainerRoot(controls) {
  for (const control of ensureArray(controls)) {
    const spec = resolveControlType(control.type ?? control.className ?? control.kind);
    if (spec && spec.kind === "client-container-node") return control;
  }
  return null;
}

export function buildControlsModel(blueprint, ctx) {
  const warnings = ctx ? ctx.warnings : [];
  const warn = (message) => {
    if (ctx) ctx.warn(message);
    else if (!warnings.includes(message)) warnings.push(message);
  };
  const bp = asObject(blueprint);
  const panels = [];
  const surfaces = new Set();
  ensureArray(bp.ui).forEach((panel, panelIndex) => {
    const panelId = sanitizeId(panel.id ?? panel.name, "panel-" + (panelIndex + 1));
    const surface = ["layout", "floating-page", "library", "container"].includes(panel.surface)
      ? panel.surface
      : "layout";
    if (panel.surface && surface !== panel.surface) {
      warn("面板 " + panelId + " 的 surface(" + panel.surface + ") 不在 schema 枚举内，按 layout 处理");
    }
    surfaces.add(surface);
    const script = asObject(panel.clientScript);
    const luaPath = panelLuaPath(panel, warnings);
    const luaModule = asString(panel.luaModule) || luaPath.replace(/^lua\//, "").replace(/\.lua$/, "");
    const bridge = asObject(panel.bridge);
    const panelRef = { id: panelId, name: asString(panel.name ?? panelId), indexIds: asObject(panel.indexIds) };
    const usedKeys = new Set();
    const counter = { value: 0 };
    let controlsTree;
    const explicitRoot = findContainerRoot(panel.controls);
    if (explicitRoot) {
      controlsTree = buildTree([explicitRoot], {
        panelId,
        panel: panelRef,
        surface,
        parentId: null,
        counter,
        usedKeys,
        warn,
      });
      const extraRoots = ensureArray(panel.controls).filter((control) => control !== explicitRoot);
      if (extraRoots.length > 0) {
        warn("面板 " + panelId + " 存在多个顶层控件；第一个容器节点作为根，其余挂到根下（建议在 spec 中显式给 children）");
        controlsTree[0].children = controlsTree[0].children.concat(
          buildTree(extraRoots, {
            panelId,
            panel: panelRef,
            surface,
            parentId: controlsTree[0].id,
            counter,
            usedKeys,
            warn,
          })
        );
      }
    } else {
      const rootId = sanitizeId(panel.containerId ?? script.containerId ?? panelId + "-container", panelId + "-container");
      const implicitRoot = buildNode(
        {
          id: rootId,
          name: asString(panel.containerName, asString(panel.name ?? panelId) + "容器"),
          type: "ClientUIContainerControl",
          props: asObject(panel.containerProps),
          __implicit: true,
        },
        { panelId, panel: panelRef, surface, parentId: null, order: counter.value++, siblingIndex: 0, usedKeys, warn }
      );
      implicitRoot.children = buildTree(panel.controls, {
        panelId,
        panel: panelRef,
        surface,
        parentId: implicitRoot.id,
        counter,
        usedKeys,
        warn,
      });
      controlsTree = [implicitRoot];
      warn("面板 " + panelId + " 未显式声明「容器节点」控件，已生成隐式根容器 " + rootId + "（官方要求客户端控件必须位于客户端控件容器内）");
    }
    const flat = flattenTree(controlsTree);
    const indexIds = {};
    for (const entry of flat) {
      indexIds[entry.node.controlId] = {
        key: entry.node.indexKey,
        indexId: entry.node.indexId,
        luaVar: entry.node.lua.var,
        scriptParam: entry.node.indexKey,
        parentId: entry.node.parentId,
        depth: entry.depth,
        lookup: entry.depth === 0 ? "self" : entry.depth === 1 ? "name" : "path",
      };
    }
    const kinds = countBy(flat.map((entry) => entry.node), (node) => node.kind);
    panels.push({
      id: panelId,
      name: asString(panel.name ?? panelId),
      surface,
      layoutId: panelLayoutId(panel),
      template: panel.template !== undefined ? panel.template : null,
      luaModule,
      luaPath,
      containerId: controlsTree[0].controlId,
      containerName: controlsTree[0].name,
      clientScript: {
        id: asString(script.id, panelId),
        path: luaPath,
        entry: asString(script.entry, "OnStart"),
        hooks: ensureArray(script.hooks).map(String),
        requires: ensureArray(script.requires).map(String),
        paramKeys: Object.keys(indexIds).map((key) => indexIds[key].scriptParam).sort(),
      },
      bridge: {
        scriptToServer: ensureArray(bridge.scriptToServer).map(asObject),
        serverToScript: ensureArray(bridge.serverToScript).map(asObject),
      },
      indexIds,
      controls: controlsTree,
      counts: {
        controls: flat.length,
        indexIds: Object.keys(indexIds).length,
        byKind: kinds,
        maxDepth: flat.reduce((max, entry) => Math.max(max, entry.depth), 0),
      },
    });
  });
  const allFlat = [];
  for (const panel of panels) allFlat.push(...flattenTree(panel.controls).map((entry) => entry.node));
  return {
    schemaVersion: 1,
    generatedBy: "qianxing/generate/clientui.mjs",
    generatorVersion: "0.1.0",
    game: { id: asString(asObject(bp.game).id), name: asString(asObject(bp.game).name) },
    editorVersion: asString(asObject(bp.target).editorVersion),
    docs: CLIENT_UI_DOC,
    officialControlCount: CLIENT_CONTROL_SPECS.length,
    officialControlClasses: officialControlClasses(),
    surfaces: uniqueSorted(Array.from(surfaces)),
    panels,
    counts: {
      panels: panels.length,
      controls: allFlat.length,
      indexIds: allFlat.length,
      byKind: countBy(allFlat, (node) => node.kind),
      explicitIndexIds: allFlat.filter((node) => typeof node.indexId === "number").length,
    },
    warnings: [],
  };
}

function commandForNode(node, panel) {
  const base = {
    panelId: panel.id,
    controlId: node.controlId,
    indexKey: node.indexKey,
    indexId: node.indexId,
    kind: node.kind,
    className: node.type,
  };
  if (node.kind === "client-container-node") {
    const nested = node.parentId !== null && node.parentId !== panel.containerId;
    const args = ["create", "--type", "client-container", "--on", "layout:" + panel.layoutId];
    if (node.name) args.push("--name", node.name);
    return {
      ...base,
      cmd: "assets:ui",
      args,
      supported: !nested,
      note: nested
        ? "嵌套容器节点 CLI 暂不支持（create --type client-container 只能挂布局）：请在容器画布中手工添加"
        : "客户端控件容器（服务器控件）挂在界面布局上；写回需 --write --yes",
    };
  }
  const args = ["create", "--type", node.kind, "--on", "client-container:" + panel.containerId];
  if (node.name) args.push("--name", node.name);
  return {
    ...base,
    cmd: "assets:ui",
    args,
    supported: node.kind !== "unknown",
    note: node.kind === "unknown" ? "未知控件类型：先人工确认官方 11 类中的哪一类" : "父容器=客户端控件容器；写回需 --write --yes",
  };
}

export function fallbackHostCommands(model) {
  const commands = [];
  for (const panel of model.panels) {
    for (const entry of flattenTree(panel.controls)) commands.push(commandForNode(entry.node, panel));
  }
  return commands;
}

async function loadHostPlanner() {
  const candidates = ["../host/xgenshin.mjs", "../host/index.mjs"];
  for (const candidate of candidates) {
    try {
      const mod = await import(new URL(candidate, import.meta.url).href);
      if (mod && typeof mod.planClientUiCommands === "function") {
        return { module: mod, path: candidate };
      }
    } catch {
      // 宿主模块缺失时走 fallback；不把导入错误当失败。
    }
  }
  return null;
}

function enrichHostCommand(hostCommand, fallbackCommand) {
  const merged = { cmd: hostCommand.cmd, args: ensureArray(hostCommand.args).map(String) };
  if (hostCommand.warning) merged.note = hostCommand.warning;
  if (fallbackCommand) {
    merged.panelId = fallbackCommand.panelId;
    merged.controlId = fallbackCommand.controlId;
    merged.indexKey = fallbackCommand.indexKey;
    merged.indexId = fallbackCommand.indexId;
    merged.kind = fallbackCommand.kind;
    merged.className = fallbackCommand.className;
    merged.supported = fallbackCommand.supported;
    if (!merged.note) merged.note = fallbackCommand.note;
  }
  return merged;
}

function hostCommandSummary(commands, fallback, source, sourceModule, notes) {
  return {
    schemaVersion: 1,
    generatedBy: "qianxing/generate/clientui.mjs",
    source,
    sourceModule,
    cliPrefix: "gsts",
    write: { flag: "--write", confirm: "--yes", note: "写回前宿主自动备份；未加 --write 时只输出候选" },
    commands,
    fallbackCommands: fallback,
    counts: {
      commands: commands.length,
      containers: fallback.filter((command) => command.kind === "client-container-node").length,
      controls: fallback.filter((command) => command.kind !== "client-container-node").length,
      unsupported: fallback.filter((command) => !command.supported).length,
    },
    notes,
  };
}

export function hostBlueprintView(blueprint, model) {
  const blue = asObject(blueprint);
  const panels = ensureArray(blue.ui).map((panel, index) => {
    const modelPanel = model.panels[index] || {};
    const next = { ...panel };
    if (next.containerId === undefined && modelPanel.containerId) next.containerId = modelPanel.containerId;
    if (next.layoutId === undefined && modelPanel.layoutId) next.layoutId = modelPanel.layoutId;
    return next;
  });
  return { ...blue, ui: panels };
}

export async function buildHostCommands(blueprint, model) {
  const fallback = fallbackHostCommands(model);
  const hostBlueprint = hostBlueprintView(blueprint, model);
  const planner = await loadHostPlanner();
  const notes = [
    "默认 dry-run：先预览候选；确认后加 --write --yes 才写回 .gil（宿主会先备份）",
    "客户端控件必须先放入「客户端控件容器」（服务器控件）并保持容器 active 且 visible，运行时才显示",
    "嵌套容器节点当前 CLI 只支持顶层容器挂布局；嵌套请在容器画布中手工添加",
    "宿主命令面以 xgenshin-ts 实际 CLI 为准（版本漂移时先核对 gsts assets:ui --help）",
    "手工兜底：界面控件组管理 → 界面布局 → 添加客户端控件容器 → 画布设置 → 前往编辑",
  ];
  if (!planner) return hostCommandSummary(fallback, fallback, "fallback", null, notes);
  let hostPlan;
  try {
    hostPlan = ensureArray(planner.module.planClientUiCommands(hostBlueprint)).map(asObject);
  } catch (error) {
    notes.push("宿主 planClientUiCommands 调用失败，已回退内置生成器：" + String(error && error.message ? error.message : error));
    return hostCommandSummary(fallback, fallback, "fallback", planner.path, notes);
  }
  const sameLength = hostPlan.length === fallback.length;
  const commands = hostPlan.map((command, index) => enrichHostCommand(command, sameLength ? fallback[index] : undefined));
  return hostCommandSummary(commands, fallback, "host", planner.path, notes);
}

export function commandText(command) {
  const cmd = asString(command && command.cmd);
  const args = ensureArray(command && command.args).join(" ");
  return "gsts " + (cmd ? cmd + " " : "") + args;
}

export function renderPanelCommandLines(hostCommands, panelId) {
  const source = hostCommands || { commands: [] };
  const matched = ensureArray(source.commands).filter((command) => command.panelId === panelId);
  if (matched.length > 0) return matched.map(commandText);
  const fallback = ensureArray(source.fallbackCommands).filter((command) => command.panelId === panelId);
  return fallback.map(commandText);
}

export function renderMappingMarkdown(model, hostCommands) {
  const lines = [];
  lines.push("# 客户端控件索引映射与挂载手册（千星奇域 7.2）");
  lines.push("");
  lines.push("> 由 GameForge qianxing 生成（qianxing/generate/clientui.mjs）：从适配蓝图 ui 面板生成 11 类客户端控件树、");
  lines.push("> 控件解析（FD-0001）↔ Lua 引用映射，以及宿主 CLI / 编辑器手工两条挂载路径。");
  lines.push("> 官方依据：客户端控件 API " + CLIENT_UI_DOC.clientApi + "（https://act.mihoyo.com/ys/ugc/tutorial/detail/" + CLIENT_UI_DOC.clientApi + "）；");
  lines.push("> 客户端控件和客户端脚本教程 " + CLIENT_UI_DOC.tutorial + "（https://act.mihoyo.com/ys/ugc/tutorial/detail/" + CLIENT_UI_DOC.tutorial + "）。");
  lines.push("");
  lines.push("## 1. 总览");
  lines.push("");
  lines.push(mdTable(["项", "值"], [
    ["游戏", model.game.name + "（" + model.game.id + "）"],
    ["编辑器版本", model.editorVersion || "-"],
    ["面板数", model.counts.panels],
    ["控件数", model.counts.controls],
    ["已给出数值索引 id 的控件", model.counts.explicitIndexIds + " / " + model.counts.indexIds],
    ["官方控件类覆盖", Object.keys(model.counts.byKind).length + " / " + model.officialControlCount],
    ["宿主命令来源", hostCommands ? hostCommands.source + (hostCommands.sourceModule ? "（" + hostCommands.sourceModule + "）" : "") : "fallback"],
    ["CLI 命令数", hostCommands ? hostCommands.counts.commands : 0],
  ]));
  lines.push("");
  lines.push("控件类型分布：");
  lines.push("");
  lines.push(mdTable(
    ["控件", "类名", "数量", "来源 doc"],
    CLIENT_CONTROL_SPECS.map((spec) => [spec.name, spec.className, String(model.counts.byKind[spec.kind] || 0), spec.doc])
  ));
  lines.push("");
  lines.push("## 2. 两条挂载路径（CLI 优先，手工兜底）");
  lines.push("");
  lines.push("### 2.1 宿主 CLI 路径（xgenshin-ts gsts assets:ui）");
  lines.push("");
  lines.push("前提：宿主机（xgenshin-ts）已构建，.gil 地图存在并在 gsts.config.ts 配置 inject.mapId。");
  lines.push("所有 create 默认 dry-run；确认候选后追加 --write --yes 写回（宿主自动备份）。");
  lines.push("");
  lines.push(FENCE + "bash");
  lines.push("# 1) 界面布局：客户端控件容器（服务器控件）挂到布局");
  const containerCommands = ensureArray(hostCommands && hostCommands.commands).filter((command) => command.kind === "client-container-node");
  if (containerCommands.length > 0) {
    for (const command of containerCommands.slice(0, 6)) {
      lines.push(commandText(command) + " --output candidate.gil");
    }
  } else {
    lines.push("gsts assets:ui create --type client-container --on layout:默认布局 --name <容器名> --output candidate.gil");
  }
  lines.push("# 2) 客户端控件容器画布：逐控件创建（父容器=客户端控件容器）");
  const controlCommands = ensureArray(hostCommands && hostCommands.commands).filter((command) => command.kind !== "client-container-node");
  for (const command of controlCommands.slice(0, 12)) {
    lines.push(commandText(command) + " --output candidate.gil");
  }
  lines.push(FENCE);
  lines.push("");
  lines.push("可用完整命令清单见 client-ui/host-commands.json（commands = 宿主 planner 输出或内置 fallback；fallbackCommands = 内置逐控件明细）。");
  lines.push("");
  lines.push("### 2.2 编辑器手工路径（官方教程顺序，CLI 不可用时兜底）");
  lines.push("");
  lines.push("| 步骤 | 编辑器路径 | 动作 | 验证 |");
  lines.push("| --- | --- | --- | --- |");
  lines.push("| 1 | 界面控件组管理 → 界面控件组库 | 确认存在「客户端控件模板」；11 类客户端控件从这里添加 | 能看到客户端控件模板库 |");
  lines.push("| 2 | 界面控件组管理 → 界面布局 | 添加界面控件 → 新建成「客户端控件容器」（服务器控件） | 布局中出现容器控件 |");
  lines.push("| 3 | 选中容器 → 画布设置 → 前往编辑 | 进入容器详情，按本表添加客户端控件并设置父子层级 | 控件树与第 3 节一致 |");
  lines.push("| 4 | 客户端脚本资源管理器 → 客户端脚本映射 | 新建脚本映射并关联本地 lua/*.lua 文件（CLI 可用 gsts assets:scripts register） | 映射显示已关联本地文件 |");
  lines.push("| 5 | 客户端控件容器节点 → 脚本页签 | 添加脚本：把主脚本挂到容器节点上（如 main.lua） | 脚本页签出现挂载记录 |");
  lines.push("| 6 | 试玩 | 确认容器 active 且 visible；错误看日志面板「客户端脚本」页签 | 控件显示且脚本日志正常 |");
  lines.push("");
  lines.push("> 规则：客户端控件容器隐藏/销毁时，其中客户端控件随之销毁；传送/断线重连后客户端控件回到初始状态，需自行恢复界面。");
  lines.push("");
  lines.push("## 3. 控件解析（FD-0001）↔ Lua 引用映射");
  lines.push("");
  lines.push("脚本挂在客户端控件容器节点上，运行时 script.object 就是该容器。生成物按 FD-0001 解析：");
  lines.push("根控件 = script.object；直接子控件 = script.object:GetChild(\"<编辑器控件名>\")；");
  lines.push("更深层控件 = script.object:FindChild(\"<层级路径>\")。名字/路径未命中时才回退：");
  lines.push("客户端脚本变量（客户端控件ID）script:GetParam(\"<key>\") 返回的是 **prefabIndex**，");
  lines.push("再遍历子树匹配 c.prefabIndex；GetParam 不是运行时 ID（运行时 ID 只来自 control.id）。");
  lines.push("编辑器里改控件名时要同步改蓝图 name 或填好脚本变量，否则回退路径也找不到。");
  lines.push("");
  const luaString = (value) => "\"" + String(value).replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\r?\n/g, "\\n") + "\"";
  model.panels.forEach((panel, panelIndex) => {
    lines.push("### 3." + (panelIndex + 1) + " 面板 " + panel.id + "（" + panel.name + "，surface=" + panel.surface + "）");
    lines.push("");
    lines.push(mdTable(["项", "值"], [
      ["Lua 脚本", panel.luaPath],
      ["客户端控件容器", panel.containerId + "（" + panel.containerName + "）"],
      ["布局", panel.layoutId],
      ["控件数", panel.counts.controls],
      ["信号桥", "脚本→服务器 " + panel.bridge.scriptToServer.length + " 条；服务器→脚本 " + panel.bridge.serverToScript.length + " 条"],
    ]));
    lines.push("");
    const flat = flattenTree(panel.controls);
    const parentOf = new Map();
    const nameOf = new Map();
    const walkParents = (nodes, parentId) => {
      for (const node of ensureArray(nodes)) {
        parentOf.set(node.controlId, parentId);
        nameOf.set(node.controlId, node.name);
        walkParents(node.children, node.controlId);
      }
    };
    walkParents(panel.controls, null);
    const relPathOf = (node) => {
      const parts = [];
      let current = node.controlId;
      while (parentOf.get(current) !== null && parentOf.get(current) !== undefined) {
        parts.unshift(nameOf.get(current));
        current = parentOf.get(current);
      }
      return parts.join("/");
    };
    const rows = flat.map((entry) => {
      const node = entry.node;
      const indent = entry.depth > 0 ? new Array(entry.depth).join("· ") : "";
      const resolveKind = entry.depth === 0 ? "self（script.object）" : entry.depth === 1 ? "GetChild(name)" : "FindChild(path)";
      return [
        indent + node.name + "（" + node.controlId + "）",
        node.type,
        node.indexId === null || node.indexId === undefined ? "待填（脚本变量回退）" : String(node.indexId) + "（回退）",
        node.lua.var,
        resolveKind,
      ];
    });
    lines.push(mdTable(["控件", "类名", "索引 id（回退）", "Lua 引用", "解析方式"], rows));
    lines.push("");
    lines.push("对应 Lua 片段（生成于 " + panel.luaPath + "）：");
    lines.push("");
    lines.push(FENCE + "lua");
    lines.push("-- 控件解析表（FD-0001）：编辑器控件改名时改 name/path；脚本变量仅作回退");
    lines.push("local SPEC = {");
    for (const entry of flat) {
      const node = entry.node;
      const spec = [];
      if (entry.depth === 0) spec.push("self = true");
      else if (entry.depth === 1) spec.push("name = " + luaString(node.name));
      else spec.push("path = " + luaString(relPathOf(node)));
      if (typeof node.indexId === "number") spec.push("index = " + node.indexId);
      lines.push("  " + node.indexKey + " = { " + spec.join(", ") + " }, -- " + node.name + " (" + node.type + ")");
    }
    lines.push("}");
    lines.push(FENCE);
    lines.push("");
    const panelCommands = renderPanelCommandLines(hostCommands, panel.id);
    if (panelCommands.length > 0) {
      lines.push("本面板 CLI 创建命令：");
      lines.push("");
      lines.push(FENCE + "bash");
      for (const line of panelCommands) lines.push(line);
      lines.push(FENCE);
      lines.push("");
    }
    if (panel.bridge.scriptToServer.length > 0 || panel.bridge.serverToScript.length > 0) {
      lines.push("信号桥：");
      lines.push("");
      const bridgeRows = [];
      for (const item of panel.bridge.scriptToServer) {
        bridgeRows.push([
          "脚本→服务器",
          asString(item.signal !== undefined ? item.signal : item.name),
          asString(item.trigger, "事件触发"),
          asString(item.note, "客户端无存档能力：结算/存档必须回服务器"),
        ]);
      }
      for (const item of panel.bridge.serverToScript) {
        bridgeRows.push([
          "服务器→脚本",
          asString(item.signal !== undefined ? item.signal : item.name),
          asString(asObject(item.handler).action, "回调"),
          asString(item.note, "注册 script:RegisterServerSignalHandler 监听"),
        ]);
      }
      lines.push(mdTable(["方向", "信号", "动作", "说明"], bridgeRows));
      lines.push("");
    }
  });
  lines.push("## 4. 验收清单");
  lines.push("");
  const checks = [
    "控件树与 client-ui/controls.json 一致（11 类控件数量/父子层级）",
    "编辑器控件名/层级与 SPEC 一致；改名/挪层级后要填脚本变量（客户端控件ID）作为回退",
    "容器处于 active 且 visible；隐藏容器后客户端控件不显示属预期",
    "脚本映射已关联本地 lua 文件（只建本地文件不建映射不会被上传）",
    "信号桥两端节点已接线（发送客户端脚本信号 / 发送脚本信号）",
    "试玩日志面板「客户端脚本」页签无报错",
  ];
  for (const check of checks) lines.push("- [ ] " + check);
  lines.push("");
  lines.push("## 5. 风险与限制");
  lines.push("");
  for (const note of ensureArray(hostCommands && hostCommands.notes)) lines.push("- " + note);
  for (const warning of ensureArray(model.warnings)) lines.push("- " + warning);
  lines.push("- 11 类控件之外的类型会以 kind=unknown 透传并给出警告，请人工对照官方文档确认。");
  lines.push("");
  return lines.join("\n");
}

export async function generateClientUi(blueprint, outDir, ctx) {
  const model = buildControlsModel(blueprint, ctx);
  const hostCommands = await buildHostCommands(blueprint, model);
  const files = [];
  files.push(ctx.writeJson("client-ui/controls.json", model));
  files.push(ctx.writeJson("client-ui/host-commands.json", hostCommands));
  files.push(ctx.write("client-ui/mapping.md", renderMappingMarkdown(model, hostCommands)));
  ctx.models.controls = model;
  ctx.models.hostCommands = hostCommands;
  return { files, warnings: [], model, hostCommands };
}

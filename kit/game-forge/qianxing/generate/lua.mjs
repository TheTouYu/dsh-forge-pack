// qianxing/generate/lua.mjs — 客户端 Lua 脚本生成 + 静态校验
//
// 官方 API 依据：客户端控件 API 文档 mhtakr07vej4
//   https://act.mihoyo.com/ys/ugc/tutorial/detail/mhtakr07vej4
// - 生命周期：OnInit / OnStart / OnEnable / OnDisable / OnUpdate / OnLevelUpdate / OnDestroy
// - 全局 game.*：GetClientUIControl / Tween / TweenSequence / ServerSignal / GetText / PlayAudio2D /
//   SetControllerFocus / GetClientUIRoots / GetUICanvasSize 等
// - Script：GetParam / RegisterServerSignalHandler / UnregisterServerSignalHandler / EnableUpdate
// - 补间：31 种 Enum.EaseType（本文件 EASE_NAMES 与官方枚举一致）
// - 运行时禁用库：io.* / coroutine.* / string.dump（另有 os/debug 白名单）
// - 生成物同时给 client-ui/script-commands.json（宿主 assets:scripts register/update 命令面）
import {
  FENCE,
  asObject,
  asString,
  clampNumber,
  ensureArray,
  luaIdent,
  mdTable,
  sanitizeId,
} from "./util.mjs";
import { inlineRuntime } from "../lua/build.mjs";

export const LUA_DOC = { clientApi: "mhtakr07vej4", tutorial: "mhbgxf0nynww" };

// 官方 Enum.EaseType 全 31 项（客户端控件 API 文档 11.(1)）
export const EASE_NAMES = [
  "Linear",
  "InSine", "OutSine", "InOutSine",
  "InQuad", "OutQuad", "InOutQuad",
  "InCubic", "OutCubic", "InOutCubic",
  "InQuart", "OutQuart", "InOutQuart",
  "InQuint", "OutQuint", "InOutQuint",
  "InExpo", "OutExpo", "InOutExpo",
  "InCirc", "OutCirc", "InOutCirc",
  "InBack", "OutBack", "InOutBack",
  "InElastic", "OutElastic", "InOutElastic",
  "InBounce", "OutBounce", "InOutBounce",
];

export const CURSOR_EVENT_NAMES = [
  "CursorDown", "CursorUp", "CursorEnter", "CursorExit",
  "CursorDrag", "CursorBeginDrag", "CursorEndDrag", "CursorClick",
];

// 官方文档标注 Tweenable 的字段（客户端控件 API 文档 13-25 节）
export const TWEENABLE_FIELDS = [
  "anchoredPositionX", "anchoredPositionY",
  "localScaleX", "localScaleY",
  "sizeDeltaX", "sizeDeltaY",
  "localRotationZ",
  "imageColor",
  "fillAmount",
  "fontSize", "minimumFontSize",
  "fontColor", "bgColor", "outlineColor",
  "softEdgeWidthX", "softEdgeWidthY",
  "horizontalSoftRange", "verticalSoftRange",
  "scrollProgress",
];

// set-fill 绑定 → QAX.ui.fill 的 mode/方向白名单（与 qianxing/lua/ui.lua 的 FILL_MODES 对齐）。
const FILL_MODES = {
  Horizontal: { mode: "h" },
  Vertical: { mode: "v" },
  Radial90: { mode: "r90" },
  Radial180: { mode: "r180" },
  Radial360: { mode: "r360" },
};

const FILL_DIRECTIONS = {
  Horizontal: ["Left", "Right"],
  Vertical: ["Bottom", "Top"],
  Radial90: ["BottomLeft", "TopLeft", "TopRight", "BottomRight"],
  Radial180: ["Bottom", "Left", "Top", "Right"],
  Radial360: ["Bottom", "Left", "Top", "Right"],
};

const KEYBOARD_KEYS = [
  "MoveForwardKey", "MoveBackwardKey", "MoveLeftKey", "MoveRightKey",
  "SwitchToWalkOrRunKey", "SprintKey", "JumpKey", "DropKey",
  "OpenShortcutWheelKey", "InteractKey", "NormalAttackKey",
  "CharacterSkill1Key", "CharacterSkill2Key", "CharacterSkill3Key", "CharacterSkill4Key",
  "MenuConfirmKey", "MenuBackKey",
];

const CONTROLLER_KEYS = [
  "SprintKey", "JumpKey", "InteractKey", "NormalAttackKey",
  "CharacterSkill1Key", "CharacterSkill2Key", "CharacterSkill3Key", "CharacterSkill4Key",
  "MenuConfirmKey", "MenuBackKey",
];

const CURSOR_EVENT_ALIASES = {
  click: "CursorClick",
  "cursor-click": "CursorClick",
  down: "CursorDown",
  "cursor-down": "CursorDown",
  up: "CursorUp",
  "cursor-up": "CursorUp",
  enter: "CursorEnter",
  "cursor-enter": "CursorEnter",
  exit: "CursorExit",
  "cursor-exit": "CursorExit",
  drag: "CursorDrag",
  "cursor-drag": "CursorDrag",
  "begin-drag": "CursorBeginDrag",
  "end-drag": "CursorEndDrag",
};

const SIGNAL_PARAM_TYPES = {
  int: "AddInt", integer: "AddInt",
  float: "AddFloat", number: "AddFloat",
  string: "AddString", bool: "AddBool", boolean: "AddBool",
  vector3: "AddVector3", entity: "AddEntity", guid: "AddGuid",
  prefab_id: "AddPrefabId", config_id: "AddConfigId",
  int_list: "AddIntList", float_list: "AddFloatList", string_list: "AddStringList",
  bool_list: "AddBoolList", entity_list: "AddEntityList", guid_list: "AddGuidList",
  vector3_list: "AddVector3List", prefab_id_list: "AddPrefabIdList", config_id_list: "AddConfigIdList",
};

function normalizePanel(panel) {
  const raw = asObject(panel);
  const bridge = asObject(raw.bridge);
  const script = asObject(raw.clientScript);
  return {
    ...raw,
    clientScript: { ...script, sequence: ensureArray(script.sequence) },
    bridge: {
      scriptToServer: ensureArray(bridge.scriptToServer).map(asObject),
      serverToScript: ensureArray(bridge.serverToScript).map(asObject),
    },
    bindings: ensureArray(raw.bindings).map(asObject),
  };
}

function flatPanelControls(modelPanel) {
  const out = [];
  // rel：相对脚本挂载容器（根）的层级路径，子控件第一层是名字，深层是 a/b。
  function walk(nodes, depth, prefix) {
    for (const node of ensureArray(nodes)) {
      const rel = depth === 0 ? "" : prefix === "" ? node.name : prefix + "/" + node.name;
      out.push({ node, depth, rel });
      walk(node.children, depth + 1, depth === 0 ? "" : rel);
    }
  }
  walk(modelPanel.controls, 0, "");
  return out;
}

function controlRef(panelId, controlId) {
  const panel = sanitizeId(panelId);
  const control = sanitizeId(controlId);
  return luaIdent(panel + "_" + control, "ctrl");
}

function luaNumber(value, fallback = "0") {
  const num = Number(value);
  return Number.isFinite(num) ? String(num) : fallback;
}

function luaValue(value) {
  if (value === null || value === undefined) return "nil";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "0";
  if (Array.isArray(value)) {
    return "{ " + value.map(luaValue).join(", ") + " }";
  }
  if (typeof value === "object") {
    const parts = Object.keys(value).sort().map((key) => luaIdent(key) + " = " + luaValue(value[key]));
    return "{ " + parts.join(", ") + " }";
  }
  return "\"" + String(value).replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\r?\n/g, "\\n") + "\"";
}

function easeOrDefault(easeName, ctx, panelId) {
  const name = asString(easeName, "Linear");
  if (!EASE_NAMES.includes(name)) {
    if (ctx) ctx.warn("面板 " + panelId + " 的缓动 " + name + " 不在官方 31 种 Enum.EaseType 内，已按 Linear 生成");
    return "Linear";
  }
  return name;
}

function easeMapBlock() {
  const lines = ["local EASE = {"];
  for (const name of EASE_NAMES) lines.push("  " + name + " = Enum.EaseType." + name + ",");
  lines.push("}");
  return lines;
}

function controlSpecBlock(modelPanel) {
  const lines = [];
  lines.push("-- 控件解析表（FD-0001）：self=脚本挂载的容器节点；name/path=编辑器控件名/层级路径；");
  lines.push("-- index=蓝图给定的控件模板索引。名字/路径未命中时回退脚本变量（同名 key）→ prefabIndex 子树遍历；");
  lines.push("-- GetParam 返回的是 prefabIndex，不是运行时 ID；运行时 ID 只来自 control.id。");
  lines.push("local SPEC = {");
  for (const entry of flatPanelControls(modelPanel)) {
    const node = entry.node;
    const spec = [];
    if (entry.depth === 0) spec.push("self = true");
    else if (entry.depth === 1) spec.push("name = " + luaValue(node.name));
    else spec.push("path = " + luaValue(entry.rel));
    if (typeof node.indexId === "number") spec.push("index = " + node.indexId);
    lines.push("  " + node.indexKey + " = { " + spec.join(", ") + " }, -- " + node.name + " / " + node.type);
  }
  lines.push("}");
  return lines;
}

let runtimePreamble = null;

function qaxRuntimeBlock() {
  if (runtimePreamble === null) {
    runtimePreamble = inlineRuntime({ withReturn: false }).trimEnd();
  }
  return [
    "-- ==========================================================================",
    "-- QAX 运行时（qianxing/lua/build.mjs --mode inline 生成；改模块请改 qianxing/lua/*.lua）",
    "-- 八模块 diag/boot/bind/ui/tween/input/signal/audio；deps 注入、模块间不 require。",
    "-- 控件解析遵守 FD-0001：GetChild/FindChild 优先，索引只用于 prefabIndex 子树遍历。",
    "-- ==========================================================================",
    runtimePreamble,
  ];
}

function helperBlock() {
  return [
    "local CTRL = {}",
    "",
    "local TAG = \"[\" .. tostring(script.path) .. \"]\"",
    "",
    "-- FD-0001：控件解析顺序 = 挂载容器(self) → FindChild/GetChild → 索引回退（prefabIndex 子树遍历）。",
    "-- 禁止把 GetParam/IDX 当运行时 ID 传给 GetClientUIControl：GetParam 返回的是 prefabIndex。",
    "local function findControl(key)",
    "  local cached = CTRL[key]",
    "  if cached ~= nil and cached.alive ~= false then return cached end",
    "  local spec = SPEC[key]",
    "  if spec == nil then",
    "    printerr(TAG .. \" 未知控件 \" .. tostring(key))",
    "    return nil",
    "  end",
    "  local control = nil",
    "  if spec.self then",
    "    control = script.object",
    "  elseif spec.path ~= nil then",
    "    control = QAX.bind.find(spec.path)",
    "  elseif spec.name ~= nil then",
    "    control = QAX.bind.child(spec.name)",
    "  end",
    "  if control == nil and spec.index ~= nil then",
    "    control = QAX.bind.by_prefab(spec.index)",
    "  end",
    "  if control == nil then",
    "    local index = QAX.bind.param(key)",
    "    if index ~= nil then control = QAX.bind.by_prefab(index) end",
    "  end",
    "  if control == nil then",
    "    printerr(TAG .. \" 控件未命中 \" .. tostring(key) .. \"：检查编辑器控件名/层级，或在客户端脚本变量填入模板索引\")",
    "    return nil",
    "  end",
    "  CTRL[key] = control",
    "  return control",
    "end",
    "",
    "local function setText(key, text)",
    "  local control = findControl(key)",
    "  if control == nil then return nil end",
    "  return QAX.ui.set_text(control, text)",
    "end",
    "",
    "local function setVisible(key, visible)",
    "  local control = findControl(key)",
    "  if control == nil then return nil end",
    "  return QAX.ui.set_visible(control, visible)",
    "end",
    "",
    "local function tweenTo(key, fields, duration, easeName)",
    "  local control = findControl(key)",
    "  if control == nil then return nil end",
    "  return QAX.tween.play(control, fields, duration, easeName)",
    "end",
    "",
    "local function refreshGrid(key, rows, labelChild)",
    "  local grid = findControl(key)",
    "  if grid == nil then return nil end",
    "  rows = rows or {}",
    "  -- 官方文档未标注刷新回调 index 的 0/1 基，这里用闭包计数按调用顺序取行，避免基数差异",
    "  local cursor = 0",
    "  return QAX.ui.grid_refresh(grid, #rows, function(item, index)",
    "    cursor = cursor + 1",
    "    local row = rows[cursor]",
    "    if row == nil then return end",
    "    local label = item:GetChild(labelChild or \"label\")",
    "    if label ~= nil then",
    "      QAX.ui.set_text(label, row.text ~= nil and row.text or row.name or \"\")",
    "    end",
    "  end)",
    "end",
    "",
    "local function sendSignal(name, params)",
    "  return QAX.signal.send(name, params or {})",
    "end",
  ];
}

function signalSendFunctions(panel, ctx) {
  const lines = [];
  for (const entry of ensureArray(panel.bridge.scriptToServer)) {
    const signalName = asString(entry.signal !== undefined ? entry.signal : entry.name);
    if (!signalName) {
      if (ctx) ctx.warn("面板 " + panel.id + " 有一条 signalToServer 缺少 signal 名称，已跳过");
      continue;
    }
    const fnName = "send_" + luaIdent(signalName);
    const params = ensureArray(entry.params).map((param) => {
      const type = asString(param.type, "string").toLowerCase();
      if (!SIGNAL_PARAM_TYPES[type] && ctx) {
        ctx.warn("面板 " + panel.id + " 信号 " + signalName + " 的参数类型 " + type + " 不在官方 ParamType 内");
      }
      return "{ type = \"" + type + "\", value = " + luaValue(param.value) + " }";
    });
    lines.push("local function " + fnName + "()");
    lines.push("  sendSignal(\"" + signalName + "\", { " + params.join(", ") + " })");
    lines.push("end");
    lines.push("");
  }
  return lines;
}

function actionSnippet(action, binding, panel, ctx) {
  const controlKey = binding.control !== undefined ? controlRef(panel.id, binding.control) : null;
  const kind = asString(action);
  const lines = [];
  if (kind === "send-signal") {
    const signalName = asString(binding.signal);
    if (!signalName) {
      if (ctx) ctx.warn("面板 " + panel.id + " 绑定 action=send-signal 缺少 signal");
      return ["-- TODO: 绑定缺少 signal 名称"];
    }
    const hasDecl = ensureArray(panel.bridge.scriptToServer).some((entry) => asString(entry.signal !== undefined ? entry.signal : entry.name) === signalName);
    if (hasDecl) lines.push("send_" + luaIdent(signalName) + "()");
    else lines.push("sendSignal(\"" + signalName + "\", { })");
  } else if (kind === "set-text") {
    if (!controlKey) return ["-- TODO: set-text 需要 control"];
    lines.push("setText(\"" + controlKey + "\", " + luaValue(binding.text !== undefined ? binding.text : binding.value !== undefined ? binding.value : "") + ")");
  } else if (kind === "set-visible") {
    if (!controlKey) return ["-- TODO: set-visible 需要 control"];
    const visibleExpr = binding.visible === undefined ? "true" : luaValue(binding.visible);
    lines.push("setVisible(\"" + controlKey + "\", " + visibleExpr + ")");
  } else if (kind === "play-animation") {
    if (!controlKey) return ["-- TODO: play-animation 需要 control"];
    lines.push("local animation = findControl(\"" + controlKey + "\")");
    lines.push("if animation ~= nil then animation:PlayAnimation() end");
  } else if (kind === "stop-animation") {
    if (!controlKey) return ["-- TODO: stop-animation 需要 control"];
    lines.push("local animation = findControl(\"" + controlKey + "\")");
    lines.push("if animation ~= nil then animation:StopAnimation() end");
  } else if (kind === "refresh-grid") {
    if (!controlKey) return ["-- TODO: refresh-grid 需要 control"];
    const rows = ensureArray(binding.rows);
    lines.push("local " + controlKey + "_rows = { " + rows.map((row) => luaValue(row)).join(", ") + " }");
    lines.push("refreshGrid(\"" + controlKey + "\", " + controlKey + "_rows, " + luaValue(binding.labelChild !== undefined ? binding.labelChild : "label") + ")");
  } else if (kind === "config-keyhint") {
    if (!controlKey) return ["-- TODO: config-keyhint 需要 control"];
    const keyboard = asString(binding.keyboard, "InteractKey");
    const controller = asString(binding.controller, keyboard);
    if (!KEYBOARD_KEYS.includes(keyboard) && ctx) ctx.warn("面板 " + panel.id + " keyhint 键盘键 " + keyboard + " 不在官方 KeyboardKeyCode 常用子集");
    if (!CONTROLLER_KEYS.includes(controller) && ctx) ctx.warn("面板 " + panel.id + " keyhint 手柄键 " + controller + " 不在官方 ControllerKeyCode 常用子集");
    lines.push("local hint = findControl(\"" + controlKey + "\")");
    lines.push("if hint ~= nil then");
    lines.push("  hint.keyboardKeyCode = Enum.KeyboardKeyCode." + keyboard);
    lines.push("  hint.controllerKeyCode = Enum.ControllerKeyCode." + controller);
    lines.push("end");
  } else if (kind === "tween") {
    if (!controlKey) return ["-- TODO: tween 需要 control"];
    const fields = asObject(binding.fields);
    const from = asObject(binding.from);
    const fromKeys = Object.keys(from);
    if (fromKeys.length > 0) {
      lines.push("local " + controlKey + " = findControl(\"" + controlKey + "\")");
      lines.push("if " + controlKey + " ~= nil then");
      for (const key of fromKeys) {
        if (!TWEENABLE_FIELDS.includes(key) && ctx) ctx.warn("面板 " + panel.id + " tween from 字段 " + key + " 不是官方 tweenable 字段");
        lines.push("  " + controlKey + "." + luaIdent(key) + " = " + luaValue(from[key]));
      }
      lines.push("end");
    }
    const tweenFields = [];
    for (const key of Object.keys(fields)) {
      if (!TWEENABLE_FIELDS.includes(key) && ctx) ctx.warn("面板 " + panel.id + " tween 字段 " + key + " 不是官方 tweenable 字段");
      tweenFields.push(luaIdent(key) + " = " + luaValue(fields[key]));
    }
    const duration = luaNumber(clampNumber(binding.duration, 0, 3600, 0.2), "0.2");
    const ease = easeOrDefault(binding.ease, ctx, panel.id);
    lines.push("tweenTo(\"" + controlKey + "\", { " + tweenFields.join(", ") + " }, " + duration + ", \"" + ease + "\")");
  } else if (kind === "focus-controller") {
    if (!controlKey) return ["-- TODO: focus-controller 需要 control"];
    lines.push("local focusTarget = findControl(\"" + controlKey + "\")");
    lines.push("if focusTarget ~= nil then game.SetControllerFocus(focusTarget) end");
  } else if (kind === "play-audio") {
    const audioId = Number(binding.audioId);
    lines.push("QAX.audio.play(" + (Number.isFinite(audioId) ? String(audioId) : "0") + ") -- audioId 为编辑器内配置的音效 ID");
  } else if (kind === "set-fill") {
    if (!controlKey) return ["-- TODO: set-fill 需要 control"];
    const fillType = asString(binding.fillType, "Horizontal");
    const mode = FILL_MODES[fillType];
    if (mode === undefined && ctx) {
      ctx.warn("面板 " + panel.id + " set-fill 的 fillType " + fillType + " 不是官方 ImageFillType，已按 Horizontal 生成");
    }
    const effectiveType = mode === undefined ? "Horizontal" : fillType;
    const resolved = mode === undefined ? FILL_MODES.Horizontal : mode;
    let direction = asString(binding.direction, "");
    if (direction && !FILL_DIRECTIONS[effectiveType].includes(direction)) {
      if (ctx) {
        ctx.warn(
          "面板 " + panel.id + " set-fill 的方向 " + direction + " 不在 " +
            effectiveType + " 的官方枚举内，已改用默认方向",
        );
      }
      direction = "";
    }
    const amount = clampNumber(binding.amount, 0, 1, 1);
    lines.push("local fillTarget = findControl(\"" + controlKey + "\")");
    lines.push("if fillTarget ~= nil then");
    lines.push("  -- 官方一次性方法（SetFill*）：先定方向再定进度；禁止先写 fillType 字段再写 fillAmount");
    lines.push(
      "  QAX.ui.fill(fillTarget, \"" + resolved.mode + "\", " + luaNumber(amount, "1") +
        (direction ? ", \"" + direction + "\"" : "") + ")",
    );
    lines.push("end");
  } else if (kind === "text-i18n") {
    if (!controlKey) return ["-- TODO: text-i18n 需要 control"];
    const textKey = asString(binding.key ?? binding.textKey);
    lines.push("setText(\"" + controlKey + "\", game.GetText(\"" + textKey + "\"))");
  } else if (kind === "none" || kind === "") {
    lines.push("-- 无操作");
  } else {
    if (ctx) ctx.warn("面板 " + panel.id + " 绑定动作 " + kind + " 暂不支持，已在 Lua 中留 TODO");
    lines.push("-- TODO: 未支持的动作 " + kind + "（可在 spec 中改用 send-signal/set-text/tween/refresh-grid 等）");
  }
  return lines;
}

function cursorListenerBlock(binding, panel, ctx) {
  const controlKey = controlRef(panel.id, binding.control);
  const eventName = CURSOR_EVENT_ALIASES[asString(binding.event).toLowerCase()] || asString(binding.event);
  if (!CURSOR_EVENT_NAMES.includes(eventName)) {
    if (ctx) ctx.warn("面板 " + panel.id + " 绑定事件 " + binding.event + " 不是官方 CursorEventType，已跳过");
    return ["-- TODO: 未识别的光标事件 " + asString(binding.event)];
  }
  const lines = [];
  lines.push("local area_" + controlKey + " = findControl(\"" + controlKey + "\")");
  lines.push("if area_" + controlKey + " ~= nil then");
  lines.push("  QAX.input.on_cursor(area_" + controlKey + ", \"" + eventName + "\", function(data)");
  const body = actionSnippet(binding.action, binding, panel, ctx);
  for (const line of body) lines.push("    " + line);
  lines.push("  end)");
  lines.push("end");
  return lines;
}

function keyListenerBlock(binding, panel, ctx) {
  const controlKey = controlRef(panel.id, binding.control);
  const phase = asString(binding.phase, "down").toLowerCase();
  const suffix = phase === "up" ? "Up" : "Down";
  const device = asString(binding.device, "keyboard");
  const keyName = asString(binding.key, "InteractKey");
  const pool = device === "controller" ? CONTROLLER_KEYS : KEYBOARD_KEYS;
  if (!pool.includes(keyName)) {
    if (ctx) ctx.warn("面板 " + panel.id + " 按键 " + keyName + " 不在官方常用键枚举内，已跳过");
    return ["-- TODO: 未识别的按键 " + keyName];
  }
  const EnumOwner = device === "controller" ? "Controller" : "Keyboard";
  const enumName = EnumOwner + keyName + suffix;
  const lines = [];
  lines.push("local keyHost_" + controlKey + " = findControl(\"" + controlKey + "\")");
  lines.push("if keyHost_" + controlKey + " ~= nil then");
  lines.push("  QAX.input.on_key(keyHost_" + controlKey + ", \"" + enumName + "\", function()");
  const body = actionSnippet(binding.action, binding, panel, ctx);
  for (const line of body) lines.push("    " + line);
  lines.push("    return true");
  lines.push("  end)");
  lines.push("end");
  return lines;
}

function introSequenceBlock(panel, modelPanel, ctx) {
  const sequence = ensureArray(asObject(panel.clientScript).sequence);
  if (sequence.length === 0) return [];
  const lines = [];
  lines.push("-- 动画序列（官方 TweenSequence：Append / AppendInterval / AppendCallback / Play）");
  lines.push("local function playIntroSequence()");
  lines.push("  local seq = QAX.tween.sequence()");
  lines.push("  if seq == nil then return end");
  for (const step of sequence) {
    const action = asString(asObject(step).action);
    if (action === "wait" || action === "interval") {
      lines.push("  seq:AppendInterval(" + luaNumber(clampNumber(step.duration, 0, 3600, 0.2), "0.2") + ")");
    } else if (action === "callback") {
      if (step.signal) {
        lines.push("  seq:AppendCallback(function() sendSignal(\"" + asString(step.signal) + "\", { }) end)");
      } else {
        lines.push("  seq:AppendCallback(function() end)");
      }
    } else if (action === "tween") {
      const key = step.control !== undefined ? controlRef(panel.id, step.control) : controlRef(panel.id, step.target);
      const fields = asObject(step.fields);
      const pairs = Object.keys(fields).map((field) => luaIdent(field) + " = " + luaValue(fields[field]));
      const ease = easeOrDefault(step.ease, ctx, panel.id);
      lines.push("  local control_" + key + " = findControl(\"" + key + "\")");
      lines.push("  if control_" + key + " ~= nil then");
      lines.push("    seq:Append(game.Tween(control_" + key + ", { " + pairs.join(", ") + " }, " + luaNumber(clampNumber(step.duration, 0, 3600, 0.2), "0.2") + "):SetEase(EASE." + ease + "))");
      lines.push("  end");
    } else if (action === "play-animation") {
      const key = step.control !== undefined ? controlRef(panel.id, step.control) : null;
      if (key) {
        lines.push("  seq:AppendCallback(function()");
        lines.push("    local animation = findControl(\"" + key + "\")");
        lines.push("    if animation ~= nil then animation:PlayAnimation() end");
        lines.push("  end)");
      }
    } else {
      if (ctx) ctx.warn("面板 " + panel.id + " 序列步骤动作 " + action + " 未支持，已跳过");
    }
  }
  lines.push("  seq:Play()");
  lines.push("end");
  return lines;
}

function serverSignalHandlersBlock(panel, ctx) {
  const lines = [];
  const handlers = [];
  for (const entry of ensureArray(panel.bridge.serverToScript)) {
    const signalName = asString(entry.signal !== undefined ? entry.signal : entry.name);
    if (!signalName) continue;
    const handler = asObject(entry.handler);
    const action = asString(handler.action, "callback");
    const paramIndex = Number.isFinite(Number(handler.paramIndex)) ? Number(handler.paramIndex) : 1;
    const handlerName = "handle_" + luaIdent(signalName);
    handlers.push({ signalName, handlerName });
    lines.push("local function " + handlerName + "(signalName, signalParams)");
    lines.push("  local params = signalParams or {}");
    lines.push("  local value = params[" + paramIndex + "]");
    if (action === "set-text") {
      const key = handler.control !== undefined ? controlRef(panel.id, handler.control) : null;
      if (key) {
        const prefix = asString(handler.prefix);
        if (prefix) lines.push("  setText(\"" + key + "\", " + luaValue(prefix) + " .. tostring(value))");
        else lines.push("  setText(\"" + key + "\", tostring(value))");
      }
    } else if (action === "set-visible") {
      const key = handler.control !== undefined ? controlRef(panel.id, handler.control) : null;
      if (key) lines.push("  setVisible(\"" + key + "\", value ~= nil and value ~= false)");
    } else if (action === "play-animation") {
      const key = handler.control !== undefined ? controlRef(panel.id, handler.control) : null;
      if (key) {
        lines.push("  local animation = findControl(\"" + key + "\")");
        lines.push("  if animation ~= nil then animation:PlayAnimation() end");
      }
    } else if (action === "callback") {
      if (handler.fn) lines.push("  " + asString(handler.fn) + "(value)");
      else lines.push("  print(TAG .. \" 收到服务器信号：\" .. tostring(signalName))");
    } else {
      if (ctx) ctx.warn("面板 " + panel.id + " 服务器信号 " + signalName + " 的 handler 动作 " + action + " 未支持");
      lines.push("  print(TAG .. \" 收到服务器信号：\" .. tostring(signalName))");
    }
    lines.push("end");
    lines.push("");
  }
  return { lines, handlers };
}

function onStartBlock(panel, modelPanel, ctx, handlers) {
  const lines = [];
  const serverHandlers = ensureArray(handlers);
  const hasHooks = ensureArray(panel.clientScript && panel.clientScript.hooks);
  const startBindings = ensureArray(panel.bindings).filter((binding) => asString(binding.event) === "start" || asString(binding.event) === "init");
  const eventBindings = ensureArray(panel.bindings).filter((binding) => {
    const event = asString(binding.event);
    return event !== "start" && event !== "init" && !event.startsWith("server");
  });
  lines.push("function OnStart()");
  lines.push("  -- FD-0001：控件在 OnStart 首次解析并缓存（OnInit 里 GetChild 可用但官方不承诺）");
  lines.push("  -- GetClientUIRoots/PrintClientUITree 对本图布局容器返回 0，不是子树探针，勿用。");
  lines.push("");
  if (eventBindings.some((binding) => asString(binding.event).toLowerCase().startsWith("cursor"))) {
    lines.push("  -- 光标事件监听（官方 CursorEventType：CursorDown/Up/Enter/Exit/Drag/BeginDrag/EndDrag/Click）");
  }
  for (const binding of eventBindings) {
    if (asString(binding.event).toLowerCase().startsWith("cursor")) {
      for (const line of cursorListenerBlock(binding, panel, ctx)) lines.push("  " + line);
      lines.push("");
    } else if (asString(binding.event) === "key") {
      for (const line of keyListenerBlock(binding, panel, ctx)) lines.push("  " + line);
      lines.push("");
    } else if (asString(binding.event) === "server-signal") {
      lines.push("  -- 服务器信号监听见下方 RegisterServerSignalHandler");
    } else if (asString(binding.event) !== "start") {
      if (ctx) ctx.warn("面板 " + panel.id + " 的绑定事件 " + binding.event + " 未识别，已忽略");
    }
  }
  for (const binding of startBindings) {
    for (const line of actionSnippet(binding.action, binding, panel, ctx)) lines.push("  " + line);
  }
  if (startBindings.length > 0) lines.push("");
  if (asObject(panel.clientScript).sequence && ensureArray(panel.clientScript.sequence).length > 0) {
    lines.push("  playIntroSequence()");
    lines.push("");
  }
  if (serverHandlers.length > 0) {
    lines.push("  -- 服务器→客户端信号监听（服务器节点图：发送客户端脚本信号；QAX.signal 统一注册/注销）");
    for (const handler of serverHandlers) {
      lines.push("  QAX.signal.on_server(\"" + handler.signalName + "\", " + handler.handlerName + ")");
    }
    lines.push("");
  }
  if (hasHooks.includes("OnUpdate")) {
    lines.push("  script:EnableUpdate(true)");
    lines.push("");
  }
  lines.push("end");
  return lines;
}

export function panelLuaSource(blueprint, rawPanel, modelPanel, ctx) {
  const panel = normalizePanel(rawPanel);
  const panelId = modelPanel.id;
  const flat = flatPanelControls(modelPanel);
  const lines = [];
  lines.push("-- ==========================================================================");
  lines.push("-- 千星奇域客户端 Lua 脚本 — " + (asString(asObject(blueprint.game).name) || modelPanel.name));
  lines.push("-- 面板：" + panelId + "（" + modelPanel.name + "，surface=" + modelPanel.surface + "）");
  lines.push("-- 由 GameForge qianxing 生成：qianxing/generate/lua.mjs（内联 QAX 运行时，无 require / 无模块映射依赖）");
  lines.push("-- 官方 API：mhtakr07vej4 https://act.mihoyo.com/ys/ugc/tutorial/detail/mhtakr07vej4");
  lines.push("-- 控件解析（FD-0001）：脚本挂载容器=script.object；子控件先按编辑器名/路径 GetChild/FindChild，");
  lines.push("--   未命中再读客户端脚本变量（客户端控件ID→prefabIndex）遍历子树；GetParam 不是运行时 ID。");
  lines.push("-- 运行时禁用：io.* / coroutine.* / string.dump（os/debug 仅白名单，见官方文档「三、运行环境」）");
  lines.push("-- 挂载：客户端控件容器节点 → 脚本页签 → 添加本脚本（先建客户端脚本映射关联本地文件）");
  lines.push("-- ==========================================================================");
  lines.push("");
  for (const line of qaxRuntimeBlock()) lines.push(line);
  lines.push("");
  for (const line of controlSpecBlock(modelPanel)) lines.push(line);
  lines.push("");
  for (const line of easeMapBlock()) lines.push(line);
  lines.push("");
  for (const line of helperBlock()) lines.push(line);
  lines.push("");
  lines.push("-- --------------------------------------------------------------------------");
  lines.push("-- 生命周期（官方固定名称：OnInit / OnStart / OnEnable / OnDisable / OnUpdate / OnLevelUpdate / OnDestroy）");
  lines.push("-- --------------------------------------------------------------------------");
  lines.push("function OnInit()");
  if (flat.some((entry) => entry.node.kind === "client-cursor-area")) {
    lines.push("  -- 光标检测区域：需容器节点 showCursor = true 才能收到光标事件");
  }
  lines.push("end");
  lines.push("");
  const signalFns = signalSendFunctions(panel, ctx);
  if (signalFns.length > 0) {
    lines.push("-- --------------------------------------------------------------------------");
    lines.push("-- 脚本→服务器信号（官方 ServerSignal:AddX + SendSignal；服务器侧用客户端脚本信号节点接收）");
    lines.push("-- --------------------------------------------------------------------------");
    for (const line of signalFns) lines.push(line);
  }
  const intro = introSequenceBlock(panel, modelPanel, ctx);
  if (intro.length > 0) {
    lines.push("-- --------------------------------------------------------------------------");
    lines.push("-- 动画序列（官方 TweenSequence）");
    lines.push("-- --------------------------------------------------------------------------");
    for (const line of intro) lines.push(line);
    lines.push("");
  }
  const handlerBlock = serverSignalHandlersBlock(panel, ctx);
  if (handlerBlock.lines.length > 0) {
    lines.push("-- --------------------------------------------------------------------------");
    lines.push("-- 服务器→客户端信号处理函数（OnStart 中注册；官方 script:RegisterServerSignalHandler）");
    lines.push("-- --------------------------------------------------------------------------");
    for (const line of handlerBlock.lines) lines.push(line);
  }
  for (const line of onStartBlock(panel, modelPanel, ctx, handlerBlock.handlers)) lines.push(line);
  lines.push("");
  lines.push("function OnEnable()");
  lines.push("  -- 容器激活且可见时，客户端控件与脚本才会运行；隐藏/销毁容器会销毁其中控件");
  lines.push("end");
  lines.push("");
  lines.push("function OnDisable()");
  lines.push("end");
  lines.push("");
  const hooks = ensureArray(asObject(panel.clientScript).hooks);
  lines.push("function OnUpdate(dt)");
  if (hooks.includes("OnUpdate")) {
    lines.push("  -- 逐帧逻辑入口：OnStart 中 script:EnableUpdate(true) 后每帧调用，不受关卡时停影响");
    lines.push("  local elapsed = (CTRL.elapsed or 0) + dt");
    lines.push("  CTRL.elapsed = elapsed");
  } else {
    lines.push("  -- 默认不启用逐帧：需要时在 OnStart 调用 script:EnableUpdate(true)");
  }
  lines.push("end");
  lines.push("");
  lines.push("function OnLevelUpdate(dt)");
  lines.push("  -- 受关卡时停影响的帧更新；本脚本默认不使用");
  lines.push("end");
  lines.push("");
  lines.push("function OnDestroy()");
  lines.push("  -- 统一清理 qax 模块跟踪的监听/补间/信号/音效，避免容器销毁后残留");
  lines.push("  QAX.input.clear()");
  lines.push("  QAX.tween.cancel_all()");
  lines.push("  QAX.signal.clear()");
  lines.push("  QAX.audio.stop_all()");
  lines.push("end");
  lines.push("");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// 静态校验：语法括号/块配对、禁用库、控件引用、生命周期、枚举名
// ---------------------------------------------------------------------------

export function stripLua(src) {
  const text = String(src);
  let out = "";
  let i = 0;
  let line = 1;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === "-" && next === "-") {
      if (text[i + 2] === "[") {
        let j = i + 2;
        let level = 0;
        while (text[j] === "=") { level++; j++; }
        if (text[j] === "[") {
          const open = "[" + "=".repeat(level) + "[";
          const close = "]" + "=".repeat(level) + "]";
          const end = text.indexOf(close, j + 1);
          const stop = end === -1 ? text.length : end + close.length;
          for (let k = i; k < stop; k++) { if (text[k] === "\n") { out += "\n"; line++; } else out += " "; }
          i = stop;
          continue;
        }
      }
      let end = text.indexOf("\n", i);
      if (end === -1) end = text.length;
      for (let k = i; k < end; k++) out += " ";
      i = end;
      continue;
    }
    if (ch === "[") {
      let j = i + 1;
      let level = 0;
      while (text[j] === "=") { level++; j++; }
      if (text[j] === "[") {
        const close = "]" + "=".repeat(level) + "]";
        const end = text.indexOf(close, j + 1);
        const stop = end === -1 ? text.length : end + close.length;
        for (let k = i; k < stop; k++) { if (text[k] === "\n") { out += "\n"; line++; } else out += " "; }
        i = stop;
        continue;
      }
    }
    if (ch === "\"" || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === "\\") { j += 2; continue; }
        if (text[j] === quote) { j++; break; }
        if (text[j] === "\n") { j++; break; }
        j++;
      }
      for (let k = i; k < j; k++) { if (text[k] === "\n") { out += "\n"; line++; } else out += " "; }
      i = j;
      continue;
    }
    out += ch;
    if (ch === "\n") line++;
    i++;
  }
  return { code: out, lineCount: line };
}

function tokenizeLua(code) {
  const tokens = [];
  const tokenRe = /[A-Za-z_][A-Za-z0-9_]*|[0-9]+(?:\.[0-9]+)?|==|~=|<=|>=|\.\.\.?|::|[^\s]/g;
  let match;
  while ((match = tokenRe.exec(code)) !== null) {
    const value = match[0];
    const before = code.slice(0, match.index);
    const line = before.split("\n").length;
    tokens.push({ value, line, index: match.index });
  }
  return tokens;
}

function luaBracketCheck(tokens) {
  const errors = [];
  const pairs = { ")": "(", "]": "[", "}": "{" };
  const stack = [];
  for (const token of tokens) {
    if (token.value === "(" || token.value === "[" || token.value === "{") {
      stack.push(token);
    } else if (token.value === ")" || token.value === "]" || token.value === "}") {
      const top = stack.pop();
      if (!top || top.value !== pairs[token.value]) {
        errors.push({
          code: "lua-bracket-mismatch",
          line: token.line,
          message: "括号不配对：第 " + token.line + " 行出现 " + token.value + "，期望 " + (top ? top.value : "无") ,
        });
      }
    }
  }
  for (const rest of stack) {
    errors.push({ code: "lua-bracket-unclosed", line: rest.line, message: "括号未闭合：第 " + rest.line + " 行的 " + rest.value });
  }
  return errors;
}

function luaBlockCheck(tokens) {
  const errors = [];
  const stack = [];
  const openers = new Set(["function", "if", "for", "while", "do", "repeat"]);
  const closers = new Set(["end", "until"]);
  for (const token of tokens) {
    const value = token.value;
    if (openers.has(value)) {
      if (value === "do" && stack.length > 0) {
        const top = stack[stack.length - 1];
        if ((top.kind === "for" || top.kind === "while") && !top.hasDo) { top.hasDo = true; continue; }
      }
      stack.push({ kind: value, line: token.line, hasDo: false });
    } else if (closers.has(value)) {
      if (value === "until") {
        const top = stack.pop();
        if (!top || top.kind !== "repeat") {
          errors.push({ code: "lua-block-mismatch", line: token.line, message: "until 没有匹配的 repeat（第 " + token.line + " 行）" });
        }
        continue;
      }
      const top = stack.pop();
      if (!top) {
        errors.push({ code: "lua-block-unexpected-end", line: token.line, message: "多余的 end（第 " + token.line + " 行）" });
      } else if (top.kind === "repeat") {
        errors.push({ code: "lua-block-mismatch", line: token.line, message: "repeat 缺少 until（repeat 在第 " + top.line + " 行）" });
      }
    }
  }
  for (const rest of stack) {
    if (rest.kind === "repeat") errors.push({ code: "lua-block-unclosed", line: rest.line, message: "repeat 缺少 until（第 " + rest.line + " 行）" });
    else errors.push({ code: "lua-block-unclosed", line: rest.line, message: rest.kind + " 缺少 end（第 " + rest.line + " 行）" });
  }
  return errors;
}

// FD-0001 静态门：把 GetParam/IDX/prefabIndex 当运行时 ID 直接喂给 GetClientUIControl。
// 运行时 ID 只来自 control.id；静态控件走 GetChild/FindChild，索引走 by_prefab。
function fd0001Violations(code) {
  const violations = [];
  const callRe = /\bgame\s*\.\s*GetClientUIControl\s*\(/g;
  let match;
  while ((match = callRe.exec(code)) !== null) {
    const start = match.index + match[0].length;
    let depth = 1;
    let index = start;
    while (index < code.length && depth > 0) {
      const ch = code[index];
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      if (depth === 0) break;
      index += 1;
    }
    const argument = code.slice(start, index);
    if (/\bGetParam\b/.test(argument) || /\bIDX\s*\./.test(argument) || /\bprefabIndex\b/.test(argument)) {
      violations.push({
        code: "lua-fd0001-runtime-id",
        line: code.slice(0, match.index).split("\n").length,
        message:
          "禁止把 GetParam/IDX/prefabIndex 当运行时 ID 传给 game.GetClientUIControl；" +
          "运行时 ID 只来自 control.id（FD-0001：静态控件走 GetChild/FindChild，索引走 prefabIndex 子树遍历）",
      });
    }
  }
  return violations;
}

// 填充静态门：禁止直接写 control.fillType 字段（非 Tweenable；先写字段再写 fillAmount 的散写
// 顺序易错）。填充统一走官方 SetFill* 一次性方法（QAX.ui.fill）。fillAmount 字段可以写
// （它是 Tweenable 的进度值），只拦 fillType 字段写。
function fillFieldViolations(code) {
  const violations = [];
  const re = /\b[A-Za-z_][A-Za-z0-9_]*\s*\.\s*fillType\s*=(?!=)/g;
  let match;
  while ((match = re.exec(code)) !== null) {
    violations.push({
      code: "lua-fill-oneshot",
      line: code.slice(0, match.index).split("\n").length,
      message:
        "禁止直接写 control.fillType 字段；填充用 SetFill* 一次性方法（QAX.ui.fill(control, mode, amount, dir)）",
    });
  }
  return violations;
}

const BANNED_LIB_PATTERNS = [
  { re: /\bio\s*\./, code: "lua-banned-io", message: "禁用库 io.*（官方运行环境不可用）" },
  { re: /\bcoroutine\s*\./, code: "lua-banned-coroutine", message: "禁用库 coroutine.*（官方运行环境不可用）" },
  { re: /\bstring\s*\.\s*dump\b/, code: "lua-banned-string-dump", message: "禁用 string.dump（官方运行环境不可用）" },
  { re: /\bos\s*\.\s*(?!time\b|date\b|clock\b|difftime\b)[A-Za-z_]/, code: "lua-banned-os", message: "os.* 仅允许 time/date/clock/difftime" },
  { re: /\bdebug\s*\.\s*(?!traceback\b)[A-Za-z_]/, code: "lua-banned-debug", message: "debug.* 仅允许 debug.traceback" },
];

export function validateLua(source, options = {}) {
  const knownKeys = options.knownKeys ? new Set(options.knownKeys) : null;
  const requiredLifecycle = ensureArray(options.requiredLifecycle).length > 0
    ? ensureArray(options.requiredLifecycle)
    : ["OnInit", "OnStart", "OnEnable", "OnUpdate", "OnDestroy"];
  const allowUnknownControlRefs = Boolean(options.allowUnknownControlRefs);
  const text = String(source);
  const stripped = stripLua(text);
  const tokens = tokenizeLua(stripped.code);
  const errors = [];
  const warnings = [];
  for (const error of luaBracketCheck(tokens)) errors.push(error);
  for (const error of luaBlockCheck(tokens)) errors.push(error);
  for (const error of fd0001Violations(stripped.code)) errors.push(error);
  for (const error of fillFieldViolations(stripped.code)) errors.push(error);

  const codeLines = stripped.code.split("\n");
  for (let index = 0; index < codeLines.length; index++) {
    const line = codeLines[index];
    for (const pattern of BANNED_LIB_PATTERNS) {
      if (pattern.re.test(line)) {
        errors.push({ code: pattern.code, line: index + 1, message: pattern.message });
      }
    }
  }

  for (const name of requiredLifecycle) {
    if (!new RegExp("\\bfunction\\s+" + name + "\\s*\\(").test(stripped.code)) {
      errors.push({ code: "lua-missing-lifecycle", message: "缺少官方生命周期函数 " + name + "()" });
    }
  }

  const usedKeys = new Set();
  const indexRefRe = /\bIDX\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)/g;
  let match;
  while ((match = indexRefRe.exec(stripped.code)) !== null) usedKeys.add(match[1]);
  const controlRefRe = /\b(findControl|setText|setVisible|refreshGrid|tweenTo)\s*\(\s*"([^"]+)"/g;
  while ((match = controlRefRe.exec(text)) !== null) usedKeys.add(match[2]);
  if (knownKeys) {
    for (const key of usedKeys) {
      if (!knownKeys.has(key) && !allowUnknownControlRefs) {
        errors.push({ code: "lua-unknown-control-ref", message: "引用了不存在的控件索引变量 " + key + "（不在控件树内）" });
      }
    }
  } else if (usedKeys.size === 0) {
    warnings.push("Lua 中没有控件索引引用（可能不需要 UI 逻辑）");
  }

  const enumUses = new Set();
  const enumRe = /Enum\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)/g;
  while ((match = enumRe.exec(stripped.code)) !== null) {
    enumUses.add(match[1] + "." + match[2]);
    if (match[1] === "EaseType" && !EASE_NAMES.includes(match[2])) {
      errors.push({ code: "lua-unknown-enum", message: "Enum.EaseType." + match[2] + " 不在官方 31 种缓动内" });
    }
    if (match[1] === "CursorEventType" && !CURSOR_EVENT_NAMES.includes(match[2])) {
      errors.push({ code: "lua-unknown-enum", message: "Enum.CursorEventType." + match[2] + " 不是官方枚举值" });
    }
    if (match[1] === "KeyEventType" && !/^(Keyboard|Controller)[A-Za-z0-9]+(Down|Up)$/.test(match[2])) {
      errors.push({ code: "lua-unknown-enum", message: "Enum.KeyEventType." + match[2] + " 命名不符合官方格式（Keyboard…Down / Controller…Up）" });
    }
  }

  const stats = {
    lines: text.split("\n").length,
    codeLines: codeLines.filter((line) => line.trim() !== "").length,
    functions: (stripped.code.match(/\bfunction\b/g) || []).length,
    controlRefs: usedKeys.size,
    enumRefs: enumUses.size,
  };
  return { ok: errors.length === 0, errors, warnings, stats };
}

function panelVariablePlan(panel) {
  const variables = [];
  for (const controlId of Object.keys(panel.indexIds || {}).sort()) {
    const entry = panel.indexIds[controlId];
    if (entry.lookup === "self") continue;
    variables.push({
      name: entry.scriptParam,
      controlId,
      prefabIndex: typeof entry.indexId === "number" ? entry.indexId : null,
    });
  }
  return variables;
}

function scriptCommandPlan(blueprint, model, hostPlan, luaMeta) {
  const commands = [];
  const mountCommands = [];
  const variableCommands = [];
  for (const panel of model.panels) {
    const luaPath = panel.luaPath;
    const meta = luaMeta.panels[panel.id] || {};
    const scriptName = asString(meta.scriptId, panel.clientScript.id || panel.id);
    const variables = panelVariablePlan(panel);
    const registerArgs = ["register", "--name", scriptName, "--path", luaPath];
    for (const variable of variables) {
      if (variable.prefabIndex !== null) {
        registerArgs.push("--var", variable.name + "=" + variable.prefabIndex);
      }
    }
    commands.push({
      panelId: panel.id,
      scriptId: scriptName,
      file: luaPath,
      cmd: "assets:scripts",
      args: registerArgs,
      variables,
      note: "把 lua 文件登记进地图脚本表（f50）并提取外部 lua 文件；蓝图已给数值的客户端控件ID 变量用 --var 一并写入；写回需 --write --yes",
    });
    mountCommands.push({
      panelId: panel.id,
      scriptId: scriptName,
      hostControl: panel.containerId,
      cmd: "assets:scripts",
      args: ["mount", "--host", "<容器节点控件 GUID>", "--script", "<脚本 GUID>"],
      note: "需要编辑器内控件 GUID（客户端控件容器节点）与脚本 GUID；先用 assets:ui list --tree 与 assets:scripts list 查询",
    });
    const variableArgs = ["variables", "set", "--name", scriptName];
    for (const variable of variables) {
      variableArgs.push(
        "--var",
        variable.prefabIndex !== null
          ? variable.name + "=" + variable.prefabIndex
          : variable.name + "=<prefabIndex>"
      );
    }
    variableCommands.push({
      panelId: panel.id,
      scriptId: scriptName,
      cmd: "assets:scripts",
      args: variableArgs,
      variables,
      note: "脚本变量（客户端控件ID）写到 f50 f7/f8；<prefabIndex> 用 assets:ui list --tree 的控件 id 回填；写回需 --write --yes",
    });
  }
  const hostCommands = ensureArray(hostPlan).map((command) => ({ cmd: command.cmd, args: ensureArray(command.args).map(String) }));
  return {
    schemaVersion: 1,
    generatedBy: "qianxing/generate/lua.mjs",
    source: hostCommands.length > 0 ? "host" : "fallback",
    cliPrefix: "gsts",
    write: { flag: "--write", confirm: "--yes", note: "写回前宿主自动备份" },
    commands,
    mountCommands,
    variableCommands,
    hostCommands,
    counts: {
      scripts: commands.length,
      mounts: mountCommands.length,
      variables: variableCommands.reduce((sum, command) => sum + command.variables.length, 0),
      hostCommands: hostCommands.length,
    },
    notes: [
      "只建本地 lua 文件、不建客户端脚本映射时，运行时不会被上传（官方教程「七、3」）",
      "宿主也可用 assets:scripts register/update --path <lua> --source-file <lua> 直写源码",
      "客户端控件ID 变量可用 assets:scripts variables set --var <indexKey>=<prefabIndex> 写入（单变量与编辑器逐字节一致）",
      "客户端脚本资源管理器 → 客户端脚本映射 → 新建映射并关联本地文件（手工兜底）",
      "脚本必须挂到客户端控件容器节点上才会生效（官方教程「八」）",
    ],
  };
}

async function loadHostScriptPlanner() {
  const candidates = ["../host/xgenshin.mjs", "../host/index.mjs"];
  for (const candidate of candidates) {
    try {
      const mod = await import(new URL(candidate, import.meta.url).href);
      if (mod && typeof mod.planScriptCommands === "function") return { module: mod, path: candidate };
    } catch {
      // 宿主缺失时走内置命令面
    }
  }
  return null;
}

export async function generateLua(blueprint, outDir, ctx, controlsModel) {
  const model = controlsModel || ctx.models.controls;
  const warnings = [];
  const files = [];
  const fileChecks = [];
  const luaMeta = { schemaVersion: 1, generatedBy: "qianxing/generate/lua.mjs", doc: LUA_DOC, panels: {} };
  const blue = asObject(blueprint);
  ensureArray(blue.ui).forEach((panel, index) => {
    const modelPanel = model.panels[index];
    if (!modelPanel) return;
    const source = panelLuaSource(blue, panel, modelPanel, ctx);
    const knownKeys = Object.keys(modelPanel.indexIds).map((controlId) => modelPanel.indexIds[controlId].scriptParam);
    const check = validateLua(source, { knownKeys });
    const luaPath = modelPanel.luaPath;
    files.push(ctx.write(luaPath, source));
    fileChecks.push({ path: luaPath, panelId: modelPanel.id, ok: check.ok, errors: check.errors, warnings: check.warnings, stats: check.stats });
    luaMeta.panels[modelPanel.id] = {
      path: luaPath,
      scriptId: modelPanel.clientScript.id,
      knownKeys,
      checks: check,
    };
    for (const error of check.errors) {
      ctx.warn("Lua 静态校验未通过（" + luaPath + "）：" + error.message);
    }
    if (!check.ok) warnings.push(luaPath + " 有 " + check.errors.length + " 个静态校验错误");
  });
  const summary = {
    files: fileChecks.length,
    ok: fileChecks.filter((entry) => entry.ok).length,
    failed: fileChecks.filter((entry) => !entry.ok).length,
    errors: fileChecks.reduce((sum, entry) => sum + entry.errors.length, 0),
    warnings: fileChecks.reduce((sum, entry) => sum + entry.warnings.length, 0),
  };
  const checkReport = {
    schemaVersion: 1,
    generatedBy: "qianxing/generate/lua.mjs",
    doc: LUA_DOC,
    rules: [
      "括号/块配对（function/if/for/while/do/repeat … end/until）",
      "禁用库：io.* / coroutine.* / string.dump（os/debug 白名单外一律报错）",
      "生命周期函数齐全（OnInit/OnStart/OnEnable/OnUpdate/OnDestroy）",
      "控件索引引用必须存在于 client-ui/controls.json",
      "FD-0001：禁止 game.GetClientUIControl(GetParam/IDX/prefabIndex)；运行时 ID 只来自 control.id",
      "Enum.EaseType 必须是官方 31 种之一；CursorEventType/KeyEventType 名称合法",
    ],
    summary,
    files: fileChecks,
  };
  files.push(ctx.writeJson("lua/lua-check.json", checkReport));

  const planner = await loadHostScriptPlanner();
  let hostPlan = null;
  if (planner) {
    try { hostPlan = planner.module.planScriptCommands(blueprint); } catch { hostPlan = null; }
  }
  const scriptCommands = scriptCommandPlan(blueprint, model, hostPlan, luaMeta);
  scriptCommands.sourceModule = planner ? planner.path : null;
  files.push(ctx.writeJson("client-ui/script-commands.json", scriptCommands));

  ctx.models.lua = { meta: luaMeta, checkReport, scriptCommands };
  if (summary.failed > 0) ctx.warn("Lua 静态校验有 " + summary.failed + " 个文件未通过，详见 lua/lua-check.json");
  return { files, warnings, checkReport, scriptCommands, luaMeta };
}

export function renderLuaSummaryMarkdown(checkReport) {
  const lines = [];
  lines.push("# Lua 静态校验报告");
  lines.push("");
  lines.push("官方运行环境：Lua 5.3；禁用 io.* / coroutine.* / string.dump（来源 " + LUA_DOC.clientApi + "）。");
  lines.push("");
  lines.push(mdTable(
    ["文件", "通过", "错误", "警告", "行数", "函数数", "控件引用"],
    ensureArray(checkReport.files).map((file) => [
      file.path,
      file.ok ? "是" : "否",
      file.errors.length,
      file.warnings.length,
      file.stats.lines,
      file.stats.functions,
      file.stats.controlRefs,
    ])
  ));
  lines.push("");
  return lines.join("\n");
}

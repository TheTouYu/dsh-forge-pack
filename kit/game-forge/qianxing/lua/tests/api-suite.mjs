#!/usr/bin/env node
// qianxing/lua/tests/api-suite.mjs — QAX API 矩阵套件生成器（队友 B 写域）。
//
// 输入：
//   api-coverage.json   队友 A 的矩阵（缺失时退化为 §1.2 契约形状的最小 fixture，并明确告警）
//   api-behaviors.mjs   队友 D 的行为库（动态 import；缺失退化为 {}，语法错误不吞）
//   api-testbed.json    队友 D 的测试床 manifest（缺失用内置默认；只读）
//   client-api.json     官方 API 机器面（只读，用于 type/owner 解析与拼写复核）
//   api-capabilities.json 前提能力台账（只读，case.pre → 运行时 skip 状态）
//   api-runner.lua      静态 runner 模板（内联）
//
// 输出：
//   api-suite.lua = runner（IIFE 内联）+ DATA（紧凑表）+ BEHAVIOR（id → Lua 函数）
//   生成后 luac5.3 -p 校验（E:/tools/lua53/luac5.3.exe，QXQY_LUAC 可覆盖）。
//
// 契约：qianxing/lua/tests/API-TEST-CONTRACT.md §1/§3/§9。

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");

const DEFAULT_COVERAGE = path.join(HERE, "api-coverage.json");
const DEFAULT_BEHAVIORS = path.join(HERE, "api-behaviors.mjs");
const DEFAULT_TESTBED = path.join(HERE, "api-testbed.json");
const DEFAULT_RUNNER = path.join(HERE, "api-runner.lua");
const DEFAULT_CAPS = path.join(HERE, "api-capabilities.json");
const DEFAULT_API = path.join(ROOT, "qianxing", "knowledge", "client-api.json");
const DEFAULT_OUT = path.join(HERE, "api-suite.lua");
const DEFAULT_LUAC = "E:/tools/lua53/luac5.3.exe";

const KIND_CODES = {
  enum: "e",
  "field-read": "f",
  "field-write": "w",
  method: "m",
  event: "v",
  game: "g",
  "class-member": "c",
  tweenable: "t",
  lifecycle: "l",
  "input-enum": "n",
  pitfall: "p",
  inherit: "i",
};

const PHASE_CODES = { init: "i", start: "s", frame: "f", deferred: "d", input: "n", exit: "x" };
const PHASE_NAMES = new Set(Object.keys(PHASE_CODES));
const KINDS = new Set(Object.keys(KIND_CODES));

const CONTROL_CLASS_BY_KIND = {
  "client-container": "ClientUIContainerControl",
  "client-textbox": "ClientUITextBoxControl",
  "client-textwindow": "ClientUITextWindowControl",
  "client-image": "ClientUIImageControl",
  "client-button": "ClientUIPresetButtonControl",
  "client-cursor": "ClientUICursorEventAreaControl",
  "client-grid": "ClientUIGridScrollerControl",
  "client-keyhint": "ClientUIKeyHintControl",
  "client-animation": "ClientUIAnimationControl",
  "client-fullscreen": "ClientUIFullscreenAnimationControl",
  "client-reference": "ClientUIReferenceControl",
};

const CANONICAL_CONTROL_NAMES = {
  ClientUIContainerControl: "",
  ClientUITextBoxControl: "t_textbox",
  ClientUITextWindowControl: "t_textwindow",
  ClientUIImageControl: "t_image",
  ClientUIPresetButtonControl: "t_button",
  ClientUICursorEventAreaControl: "t_cursor",
  ClientUIGridScrollerControl: "t_grid",
  ClientUIKeyHintControl: "t_keyhint",
  ClientUIAnimationControl: "t_animation",
  ClientUIFullscreenAnimationControl: "t_fullscreen",
  ClientUIReferenceControl: "t_reference",
};

const FIXTURE_TESTBED = {
  schemaVersion: 1,
  map: { name: "QAX API 测试台（fixture）", sourceMapId: 0 },
  root: { containerName: "qax_root", containerId: 0 },
  controls: Object.entries(CONTROL_CLASS_BY_KIND).map(([kind, klass]) => ({
    name: CANONICAL_CONTROL_NAMES[klass],
    kind,
    class: klass,
  })),
  templates: [{ name: "tpl_textbox", kind: "client-textbox", source: "t_textbox" }],
  script: { name: "qax-api-suite", path: "default_import_file/lua/qax-api-suite.lua" },
  scriptVariables: [],
  signals: { clientToServer: ["qax_ping"], serverToClient: ["qax_pong"] },
  customVariables: [{ scope: "Level", name: "qax_level_var", type: "int", value: 42 }],
  audio: [50884, 50883, 50872],
};

// 契约 §1.2 形状的最小 fixture：只用于 api-coverage.json 尚未生成时让闸门可跑。
// 覆盖全部 12 个 kind，绝不冒充完整矩阵。
const FIXTURE_CASES = [
  { id: "enum.EaseType.OutQuad", kind: "enum", owner: "EaseType", expect: "Enum.EaseType.OutQuad 存在", tier: "A", phase: "init", pre: [] },
  { id: "enum.KeyEventType.KeyboardInteractKeyDown", kind: "enum", owner: "KeyEventType", expect: "按键枚举值存在", tier: "A", phase: "init", pre: [] },
  { id: "ClientUIBaseControl.field.alive", kind: "field-read", owner: "ClientUIBaseControl", expect: "alive 为 boolean", tier: "A", phase: "start", pre: [] },
  { id: "ClientUIBaseControl.field.name.write", kind: "field-write", owner: "ClientUIBaseControl", expect: "name 可写可读回", tier: "A", phase: "start", pre: [] },
  { id: "ClientUIBaseControl.method.GetChild", kind: "method", owner: "ClientUIBaseControl", expect: "GetChild 是函数", tier: "A", phase: "start", pre: [] },
  { id: "ClientUITextBoxControl.field.fontSize", kind: "field-read", owner: "ClientUITextBoxControl", expect: "fontSize 为 integer", tier: "A", phase: "start", pre: [] },
  { id: "ClientUITextBoxControl.field.fontSize.write", kind: "field-write", owner: "ClientUITextBoxControl", expect: "fontSize 可写回", tier: "A", phase: "start", pre: [] },
  { id: "ClientUITextBoxControl.field.text", kind: "field-read", owner: "ClientUITextBoxControl", expect: "text 为 string", tier: "A", phase: "start", pre: [] },
  { id: "ClientUITextBoxControl.field.text.write", kind: "field-write", owner: "ClientUITextBoxControl", expect: "text 可写回", tier: "A", phase: "start", pre: [] },
  { id: "ClientUIImageControl.field.fillAmount", kind: "field-read", owner: "ClientUIImageControl", expect: "fillAmount 为 number", tier: "A", phase: "start", pre: [] },
  { id: "ClientUIImageControl.field.fillAmount.write", kind: "field-write", owner: "ClientUIImageControl", expect: "fillAmount 可写回", tier: "A", phase: "start", pre: [] },
  { id: "ClientUIImageControl.method.SetFillHorizontal", kind: "method", owner: "ClientUIImageControl", expect: "SetFillHorizontal 是函数", tier: "A", phase: "start", pre: [] },
  { id: "ClientUIGridScrollerControl.method.RefreshItems", kind: "method", owner: "ClientUIGridScrollerControl", expect: "RefreshItems 是函数", tier: "B", phase: "start", pre: ["C-TEMPLATE"] },
  { id: "ClientUICursorEventAreaControl.event.cursor", kind: "event", owner: "ClientUICursorEventAreaControl", expect: "光标监听可注册/移除", tier: "B", phase: "start", pre: ["C-CURSOR"] },
  { id: "ClientUITextBoxControl.event.key", kind: "event", owner: "ClientUITextBoxControl", expect: "按键监听可注册/移除", tier: "B", phase: "start", pre: [] },
  { id: "inherit.ClientUIGridScrollerControl", kind: "inherit", owner: "ClientUIGridScrollerControl", expect: "继承 alive/GetChildren", tier: "A", phase: "start", pre: [] },
  { id: "game.method.GetUICanvasSize", kind: "game", owner: "game", expect: "GetUICanvasSize 是函数", tier: "A", phase: "start", pre: [] },
  { id: "game.method.GetText", kind: "game", owner: "game", expect: "GetText 是函数（文本表缺失则应 skip）", tier: "C", phase: "start", pre: ["C-TEXTMAP"] },
  { id: "game.method.InstantiateClientUIControl", kind: "game", owner: "game", expect: "InstantiateClientUIControl 是函数", tier: "C", phase: "start", pre: ["C-TEMPLATE"] },
  { id: "Tween.method.SetEase", kind: "class-member", owner: "Tween", expect: "Tween:SetEase 是函数", tier: "C", phase: "start", pre: [] },
  { id: "TweenSequence.method.Append", kind: "class-member", owner: "TweenSequence", expect: "TweenSequence:Append 是函数", tier: "C", phase: "start", pre: [] },
  { id: "ServerSignal.method.SendSignal", kind: "class-member", owner: "ServerSignal", expect: "ServerSignal:SendSignal 是函数", tier: "C", phase: "start", pre: ["C-SERVER-SIGNAL"] },
  { id: "Script.field.object", kind: "class-member", owner: "Script", expect: "script.object 存在", tier: "A", phase: "start", pre: [] },
  { id: "Script.method.GetParam", kind: "class-member", owner: "Script", expect: "script:GetParam 是函数", tier: "A", phase: "start", pre: [] },
  { id: "EnumItem.field.FullName", kind: "class-member", owner: "EnumItem", expect: "EnumItem.FullName 存在", tier: "A", phase: "start", pre: [] },
  { id: "CursorEventData.method.GetUIPos", kind: "class-member", owner: "CursorEventData", expect: "CursorEventData:GetUIPos 是函数", tier: "B", phase: "start", pre: ["C-CURSOR"] },
  { id: "Color.method.FromRGB", kind: "class-member", owner: "Color", expect: "Color.FromRGB 是函数", tier: "A", phase: "start", pre: [] },
  { id: "tweenable.fillAmount", kind: "tweenable", owner: "ClientUIImageControl", expect: "fillAmount 可读写", tier: "A", phase: "start", pre: [] },
  { id: "lifecycle.OnInit", kind: "lifecycle", owner: "Script", expect: "OnInit 相位进入", tier: "A", phase: "init", pre: [] },
  { id: "lifecycle.OnStart", kind: "lifecycle", owner: "Script", expect: "OnStart 相位进入", tier: "A", phase: "start", pre: [] },
  { id: "lifecycle.OnUpdate", kind: "lifecycle", owner: "Script", expect: "OnUpdate 相位进入", tier: "A", phase: "frame", pre: [] },
  { id: "lifecycle.OnLevelUpdate", kind: "lifecycle", owner: "Script", expect: "OnLevelUpdate 相位进入", tier: "A", phase: "frame", pre: [] },
  { id: "lifecycle.OnDestroy", kind: "lifecycle", owner: "Script", expect: "OnDestroy 相位进入", tier: "A", phase: "exit", pre: [] },
  { id: "input.key.KeyboardInteractKeyDown", kind: "input-enum", owner: "KeyEventType", expect: "按键事件枚举存在", tier: "A", phase: "init", pre: [] },
  { id: "input.cursor.CursorClick", kind: "input-enum", owner: "CursorEventType", expect: "光标事件枚举存在", tier: "A", phase: "init", pre: [] },
  { id: "input.nav.Confirm", kind: "input-enum", owner: "ControllerNavigationEventType", expect: "手柄导航枚举存在", tier: "A", phase: "init", pre: [] },
  { id: "pitfall.lua53", kind: "pitfall", owner: "runtime", expect: "Lua 5.3 裁剪库不可用、math.isnan 可用", tier: "A", phase: "start", pre: [] },
  { id: "pitfall.hallucinated-api", kind: "pitfall", owner: "runtime", expect: "常见幻觉 API 不存在、正名存在", tier: "A", phase: "start", pre: [] },
  { id: "pitfall.fill-order", kind: "pitfall", owner: "ClientUIImageControl", expect: "SetFill* 一次性 API 存在", tier: "A", phase: "start", pre: [] },
  { id: "pitfall.cursor-precursor", kind: "pitfall", owner: "ClientUIBaseControl", expect: "showCursor/raycastTarget 可读", tier: "B", phase: "start", pre: ["C-CURSOR"] },
  { id: "pitfall.dynamic-create-limit", kind: "pitfall", owner: "game", expect: "模板实例化 API 存在", tier: "C", phase: "start", pre: ["C-TEMPLATE"] },
  { id: "pitfall.per-frame-print", kind: "pitfall", owner: "runtime", expect: "自动不可测（人工审查）", tier: "E", phase: "start", pre: [] },
];

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    if (key === "help" || key === "fixture" || key === "no-luac" || key === "no-minify" || key === "quiet") {
      out[key] = true;
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) throw new Error("option --" + key + " needs a value");
    out[key] = next;
    i += 1;
  }
  return out;
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function readJson(file, label) {
  const text = fs.readFileSync(file, "utf8");
  try {
    return { text, data: JSON.parse(text) };
  } catch (error) {
    throw new Error(label + " 不是合法 JSON: " + file + " (" + error.message + ")");
  }
}

function luaStr(value) {
  return (
    "'" +
    String(value)
      .replace(/\\/g, "\\\\")
      .replace(/'/g, "\\'")
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n")
      .replace(/\t/g, "\\t") +
    "'"
  );
}

function cleanMember(name) {
  const match = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(String(name || ""));
  return match ? match[1] : String(name || "");
}

function normalizeKind(kind) {
  return String(kind || "").toLowerCase().replace(/^client-/, "").replace(/-/g, "");
}

function classMemberName(className, rawName) {
  const text = String(rawName || "");
  if (text.startsWith(className + ".")) return cleanMember(text.slice(className.length + 1));
  return cleanMember(text);
}

function buildApiIndex(api) {
  const controls = new Map();
  const classes = new Map();
  const enums = new Map();
  const gameMethods = new Set();
  const tweenables = new Map();
  const lifecycle = new Set();
  const pitfalls = new Map();

  for (const control of api.controls || []) {
    const fields = new Map();
    for (const field of control.fields || []) fields.set(field.name, field);
    const methods = new Set();
    for (const method of control.methods || []) methods.add(cleanMember(method.name));
    const events = new Set();
    for (const event of control.events || []) events.add(event.event);
    controls.set(control.className, { fields, methods, events, raw: control });
  }
  for (const klass of api.classes || []) {
    const fields = new Map();
    for (const field of klass.fields || []) fields.set(field.name, field);
    const methods = new Set();
    for (const method of klass.methods || []) methods.add(classMemberName(klass.className, method.name));
    classes.set(klass.className, { fields, methods, raw: klass });
  }
  for (const enumEntry of api.enums || []) {
    const values = new Map();
    for (const value of enumEntry.values || []) values.set(value.name, value);
    enums.set(enumEntry.enum, values);
  }
  for (const group of api.game?.groups || []) {
    for (const method of group.methods || []) gameMethods.add(cleanMember(method.name));
  }
  for (const entry of api.tween?.tweenableProperties || []) {
    const owners = String(entry.ownerClass || "").split("|").filter(Boolean);
    const existing = tweenables.get(entry.property);
    if (existing) {
      for (const owner of owners) if (!existing.owners.includes(owner)) existing.owners.push(owner);
    } else {
      tweenables.set(entry.property, { owners, type: entry.type });
    }
  }
  for (const entry of api.lifecycle || []) lifecycle.add(entry.name);
  for (const entry of api.pitfalls || []) pitfalls.set(entry.id, entry);

  return { controls, classes, enums, gameMethods, tweenables, lifecycle, pitfalls };
}

function parseId(caseEntry) {
  const id = caseEntry.id;
  const kind = caseEntry.kind;
  if (kind === "enum") {
    const match = /^enum\.([^.]+)\.(.+)$/.exec(id);
    if (!match) throw new Error("enum id 不符合 §1.1: " + id);
    return { enumType: match[1], value: match[2] };
  }
  if (kind === "input-enum") {
    const match = /^input\.(key|cursor|nav)\.(.+)$/.exec(id);
    if (!match) throw new Error("input-enum id 不符合 §1.1: " + id);
    return { category: match[1], value: match[2] };
  }
  if (kind === "field-read") {
    const match = /^([^.]+)\.field\.([^.]+)$/.exec(id);
    if (!match) throw new Error("field-read id 不符合 §1.1: " + id);
    return { className: match[1], field: match[2] };
  }
  if (kind === "field-write") {
    const match = /^([^.]+)\.field\.([^.]+)\.write$/.exec(id);
    if (!match) throw new Error("field-write id 不符合 §1.1: " + id);
    return { className: match[1], field: match[2] };
  }
  if (kind === "method") {
    const match = /^([^.]+)\.method\.(.+)$/.exec(id);
    if (!match) throw new Error("method id 不符合 §1.1: " + id);
    return { className: match[1], member: cleanMember(match[2]) };
  }
  if (kind === "event") {
    const match = /^([^.]+)\.event\.([^.]+)$/.exec(id);
    if (!match) throw new Error("event id 不符合 §1.1: " + id);
    return { className: match[1], event: match[2] };
  }
  if (kind === "inherit") {
    const match = /^inherit\.([^.]+)$/.exec(id);
    if (!match) throw new Error("inherit id 不符合 §1.1: " + id);
    return { className: match[1] };
  }
  if (kind === "game") {
    const match = /^game\.method\.(.+)$/.exec(id);
    if (!match) throw new Error("game id 不符合 §1.1: " + id);
    return { member: cleanMember(match[1]) };
  }
  if (kind === "class-member") {
    const match = /^([^.]+)\.(field|method)\.(.+)$/.exec(id);
    if (!match) throw new Error("class-member id 不符合 §1.1: " + id);
    return { className: match[1], memberKind: match[2], member: cleanMember(match[3]) };
  }
  if (kind === "tweenable") {
    const match = /^tweenable\.([^.]+)$/.exec(id);
    if (!match) throw new Error("tweenable id 不符合 §1.1: " + id);
    return { field: match[1] };
  }
  if (kind === "lifecycle") {
    const match = /^lifecycle\.([^.]+)$/.exec(id);
    if (!match) throw new Error("lifecycle id 不符合 §1.1: " + id);
    return { phaseName: match[1] };
  }
  if (kind === "pitfall") {
    const match = /^pitfall\.(.+)$/.exec(id);
    if (!match) throw new Error("pitfall id 不符合 §1.1: " + id);
    return { pitfallId: match[1] };
  }
  throw new Error("未知 kind: " + kind + " (" + id + ")");
}

function indexCase(caseEntry, parsed, apiIndex, warnings) {
  const kind = caseEntry.kind;
  let type = "";
  let className = "";

  const checkControl = (name) => {
    if (!apiIndex.controls.has(name)) {
      warnings.push("client-api.json 无控件类 " + name + " (" + caseEntry.id + ")");
      return false;
    }
    return true;
  };

  if (kind === "field-read" || kind === "field-write") {
    className = parsed.className;
    if (checkControl(className)) {
      const field = apiIndex.controls.get(className).fields.get(parsed.field);
      if (!field) warnings.push("client-api.json 无字段 " + className + "." + parsed.field);
      else {
        type = field.type;
        if (caseEntry.tier && field.tweenable === true && caseEntry.kind === "field-read" && !caseEntry.pre?.length) {
          // 可补间标注可用于交叉检查，但不改变 case。
        }
      }
    }
  } else if (kind === "method" || kind === "event" || kind === "inherit") {
    className = parsed.className;
    if (checkControl(className)) {
      const control = apiIndex.controls.get(className);
      if (kind === "method" && !control.methods.has(parsed.member)) {
        warnings.push("client-api.json 无方法 " + className + "." + parsed.member);
      }
      if (kind === "event" && !control.events.has(parsed.event)) {
        warnings.push("client-api.json 无事件 " + className + "." + parsed.event);
      }
    }
    type = kind === "inherit" ? "inherit" : "function";
  } else if (kind === "enum") {
    const values = apiIndex.enums.get(parsed.enumType);
    if (!values) warnings.push("client-api.json 无枚举 " + parsed.enumType);
    else if (!values.has(parsed.value)) warnings.push("client-api.json 无枚举值 " + parsed.enumType + "." + parsed.value);
    type = "EnumItem";
  } else if (kind === "input-enum") {
    const enumType = parsed.category === "key" ? "KeyEventType" : parsed.category === "cursor" ? "CursorEventType" : "ControllerNavigationEventType";
    const values = apiIndex.enums.get(enumType);
    if (!values) warnings.push("client-api.json 无输入枚举 " + enumType);
    else if (!values.has(parsed.value)) warnings.push("client-api.json 无输入枚举值 " + enumType + "." + parsed.value);
    type = "EnumItem";
  } else if (kind === "game") {
    if (!apiIndex.gameMethods.has(parsed.member)) warnings.push("client-api.json 无 game 方法 " + parsed.member);
    type = "function";
  } else if (kind === "class-member") {
    className = parsed.className;
    const klass = apiIndex.classes.get(className);
    if (!klass) warnings.push("client-api.json 无类库 " + className);
    else if (parsed.memberKind === "field") {
      const field = klass.fields.get(parsed.member);
      if (!field) warnings.push("client-api.json 无类库字段 " + className + "." + parsed.member);
      else type = field.type;
    } else if (!klass.methods.has(parsed.member)) {
      warnings.push("client-api.json 无类库方法 " + className + "." + parsed.member);
    }
    if (!type && parsed.memberKind === "method") type = "function";
    if (className === "Color" && parsed.memberKind === "method" && parsed.member === "Color") type = "callable";
    if (!type) type = "any";
  } else if (kind === "tweenable") {
    const entry = apiIndex.tweenables.get(parsed.field);
    if (!entry) warnings.push("client-api.json 无 tweenable 字段 " + parsed.field);
    else {
      type = entry.type;
      className = entry.owners[0] || "ClientUIBaseControl";
    }
    if (!className) className = "ClientUIBaseControl";
  } else if (kind === "lifecycle") {
    if (!apiIndex.lifecycle.has(parsed.phaseName)) warnings.push("client-api.json 无生命周期 " + parsed.phaseName);
    type = "phase";
  } else if (kind === "pitfall") {
    if (!apiIndex.pitfalls.has(parsed.pitfallId)) warnings.push("client-api.json 无坑 " + parsed.pitfallId);
    type = "pitfall";
  }
  if (caseEntry.type) type = caseEntry.type;
  if (!type) type = "any";
  return { type, className };
}

function loadCoverage(file, forceFixture, warnings) {
  if (forceFixture || !fs.existsSync(file)) {
    if (!forceFixture) warnings.push("coverage=missing (" + file + ") → 使用 §1.2 契约形状的最小 fixture；这不是完整矩阵");
    return { cases: FIXTURE_CASES, source: "fixture", sha: sha256(JSON.stringify(FIXTURE_CASES)), file: null };
  }
  const { text, data } = readJson(file, "api-coverage.json");
  const cases = Array.isArray(data) ? data : data.cases;
  if (!Array.isArray(cases) || cases.length === 0) throw new Error("api-coverage.json 没有非空 cases 数组: " + file);
  return { cases, source: "file", sha: sha256(text), file };
}

async function loadBehaviors(file, warnings) {
  if (!fs.existsSync(file)) {
    warnings.push("behaviors=missing (" + file + ") → 退化为 {}（自动 case 仍全部保留）");
    return { behaviors: {}, luaHelpers: "", source: "missing", file: null, sha: "none" };
  }
  const text = fs.readFileSync(file, "utf8");
  let mod;
  try {
    mod = await import(pathToFileURL(file).href + "?sha=" + sha256(text).slice(0, 12));
  } catch (error) {
    throw new Error("api-behaviors.mjs 动态 import 失败（不降级、不吞语法错误）: " + error.message);
  }
  const exported = mod.behaviors ?? mod.default?.behaviors ?? mod.default ?? {};
  if (typeof exported !== "object" || exported === null || Array.isArray(exported)) {
    throw new Error("api-behaviors.mjs 的 behaviors 必须是对象");
  }
  const luaHelpers = mod.luaHelpers ?? mod.LUA_HELPERS ?? mod.default?.luaHelpers ?? "";
  if (typeof luaHelpers !== "string") throw new Error("api-behaviors.mjs 的 luaHelpers 必须是字符串");
  return { behaviors: exported, luaHelpers, source: "file", file, sha: sha256(text) };
}

function loadTestbed(file, warnings) {
  if (!fs.existsSync(file)) {
    warnings.push("testbed=missing (" + file + ") → 使用内置默认测试床（t_* 名称）");
    return { testbed: structuredClone(FIXTURE_TESTBED), source: "default", file: null };
  }
  const { text, data } = readJson(file, "api-testbed.json");
  const testbed = {
    ...structuredClone(FIXTURE_TESTBED),
    ...data,
    controls: Array.isArray(data.controls) ? data.controls : [],
    templates: Array.isArray(data.templates) ? data.templates : [],
  };
  return { testbed, source: "file", file, sha: sha256(text) };
}

function loadCaps(file, warnings) {
  if (!fs.existsSync(file)) {
    warnings.push("api-capabilities.json 缺失 → 所有 pre 能力按 unverified 处理");
    return { caps: [], byId: new Map(), source: "missing" };
  }
  const { data } = readJson(file, "api-capabilities.json");
  const entries = Array.isArray(data) ? data : data.capabilities;
  if (!Array.isArray(entries)) throw new Error("api-capabilities.json 没有 capabilities 数组");
  const caps = entries.map((entry) => ({ id: entry.id, status: entry.status || "unverified" }));
  const byId = new Map(caps.map((entry) => [entry.id, entry]));
  return { caps, byId, source: "file", file };
}

function buildClassMap(testbed, cases, warnings) {
  const byClass = new Map();
  for (const control of testbed.controls || []) {
    const klass = control.class || CONTROL_CLASS_BY_KIND[String(control.kind || "").toLowerCase()] || "";
    if (!klass) {
      warnings.push("testbed control 无 class/kind 映射: " + JSON.stringify(control));
      continue;
    }
    if (!byClass.has(klass)) byClass.set(klass, control.name);
  }
  const result = new Map();
  result.set("ClientUIBaseControl", "");
  result.set("ClientUIContainerControl", "");
  const used = new Set();
  for (const entry of cases) {
    if (entry.className && apiIndexHasClass(entry.className)) used.add(entry.className);
  }
  for (const className of used) {
    if (className === "ClientUIBaseControl" || className === "ClientUIContainerControl") continue;
    const mapped = byClass.get(className);
    if (mapped) result.set(className, mapped);
    else if (CANONICAL_CONTROL_NAMES[className] !== undefined) {
      result.set(className, CANONICAL_CONTROL_NAMES[className]);
      warnings.push("testbed 缺 " + className + " → 套件使用约定名 '" + (CANONICAL_CONTROL_NAMES[className] || "root") + "'");
    }
  }
  return result;
}

function apiIndexHasClass(name) {
  return name.startsWith("ClientUI");
}

function buildTemplates(testbed, warnings) {
  const templates = [];
  for (const template of testbed.templates || []) {
    const name = template.name;
    if (!name) continue;
    const index = Number(template.prefabIndex ?? template.index);
    if (Number.isSafeInteger(index) && index > 0) templates.push([name, index]);
    else warnings.push("template '" + name + "' 没有 prefabIndex；真机 T.template 返回 nil（模拟器可用 mount params 兜底）");
  }
  return templates;
}

function validateAndResolve(cases, behaviors, apiIndex, caps, warnings) {
  const seen = new Set();
  const resolved = [];
  for (const raw of cases) {
    if (!raw || typeof raw !== "object") throw new Error("coverage case 必须是对象: " + JSON.stringify(raw));
    if (typeof raw.id !== "string" || !raw.id) throw new Error("coverage case 缺 id");
    if (seen.has(raw.id)) throw new Error("coverage 重复 id: " + raw.id);
    seen.add(raw.id);
    if (!KINDS.has(raw.kind)) throw new Error("coverage case " + raw.id + " 的 kind 非法: " + raw.kind);
    const parsed = parseId(raw);
    const indexed = indexCase(raw, parsed, apiIndex, warnings);
    const behavior = behaviors[raw.id];
    const defaultPhase = raw.kind === "enum" || raw.kind === "input-enum" ? "init" : "start";
    const phase = behavior?.phase ?? raw.phase ?? defaultPhase;
    if (!PHASE_NAMES.has(phase)) throw new Error("case " + raw.id + " phase 非法: " + phase);
    const pre = [];
    const preIds = [...(Array.isArray(raw.pre) ? raw.pre : []), ...(Array.isArray(behavior?.pre) ? behavior.pre : [])];
    for (const capId of preIds) {
      let entry = caps.byId.get(capId);
      if (!entry) {
        entry = { id: capId, status: "unverified" };
        caps.caps.push(entry);
        caps.byId.set(capId, entry);
        warnings.push("case " + raw.id + " 引用未登记能力 " + capId + " → status=unverified");
      }
      if (!pre.includes(capId)) pre.push(capId);
    }
    let kind = raw.kind;
    let className = indexed.className || "";
    if (kind === "tweenable" && !className) {
      className = "ClientUIBaseControl";
    }
    if ((kind === "method" || kind === "field-read" || kind === "field-write" || kind === "event" || kind === "inherit") && !className) {
      className = parsed.className;
    }
    resolved.push({
      id: raw.id,
      kind,
      code: KIND_CODES[kind],
      type: indexed.type,
      className,
      phase,
      phaseCode: PHASE_CODES[phase],
      pre,
      raw,
      behavior,
      tw: kind === "tweenable" ? className : "",
    });
  }
  return resolved;
}

function validateBehaviors(behaviors, resolved, warnings, allowExtras) {
  const ids = new Set(resolved.map((entry) => entry.id));
  const extras = Object.keys(behaviors).filter((id) => !ids.has(id));
  if (extras.length > 0) {
    if (allowExtras) warnings.push("fixture 模式下忽略 " + extras.length + " 条无矩阵 case 的 behavior: " + extras.slice(0, 8).join(", "));
    else throw new Error("api-behaviors.mjs 含矩阵中不存在的 id（契约 §9.1 禁止）: " + extras.join(", "));
  }
  for (const entry of resolved) {
    const behavior = entry.behavior;
    if (!behavior) continue;
    if (typeof behavior.lua !== "string" || !/^\s*function\s*\(/.test(behavior.lua)) {
      throw new Error("behavior " + entry.id + " 的 lua 必须是 'function(T) ... end' 源码");
    }
  }
}

const SHORT_TYPES = {
  number: "n",
  integer: "i",
  boolean: "b",
  string: "s",
  ColorValue: "c",
  function: "f",
  any: "a",
  ClientUIBaseControl: "o",
  callable: "k",
};

function shortType(entry) {
  // 这些 kind 的类型可由 runner 从 id/kind 推出；不写进 DATA 省体积。
  if (["method", "game", "event", "inherit", "enum", "input-enum", "lifecycle", "pitfall"].includes(entry.kind)) return "";
  if (entry.kind === "class-member" && entry.type === "function") return "";
  const type = entry.type || "";
  if (type.startsWith("Enum.")) return "e:" + type.slice(5);
  return SHORT_TYPES[type] || type;
}

function defaultPhaseCode(entry) {
  return entry.kind === "enum" || entry.kind === "input-enum" ? "i" : "s";
}

// DATA 用位置参数：[id, kind, type, phase, pre, tw]；尾部 nil 省略。
// 这样比 {id=...,k=...,ph=...} 每个 case 省 ~15B，989 case 可省 ~15KB。
function renderCase(entry) {
  const slots = [luaStr(entry.id), luaStr(entry.code)];
  const type = shortType(entry);
  slots.push(type ? luaStr(type) : "nil");
  const phase = entry.phaseCode && entry.phaseCode !== defaultPhaseCode(entry) ? luaStr(entry.phaseCode) : "nil";
  slots.push(phase);
  const pre = entry.preIndices && entry.preIndices.length
    ? "{" + entry.preIndices.join(",") + "}"
    : "nil";
  slots.push(pre);
  if (entry.tw) slots.push(luaStr(entry.tw));
  while (slots.length > 2 && slots[slots.length - 1] === "nil") slots.pop();
  return "{" + slots.join(",") + "}";
}

function minifyLua(source) {
  // 只删整行注释与缩进；不碰字符串（runner 无行尾注释、无跨行字符串）。
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("--"))
    .join("\n");
}

function normalizeBehaviorLua(lua, caps) {
  let out = lua
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n");
  for (const cap of caps) {
    const single = "T.cap('" + cap.id + "') ~= 'supported'";
    out = out.split(single).join("not T.usable('" + cap.id + "')");
    const double = 'T.cap("' + cap.id + '") ~= \'supported\'';
    out = out.split(double).join('not T.usable("' + cap.id + '")');
  }
  return out;
}

function partitionEntries(entries, parts) {
  const chunks = Array.from({ length: parts }, () => []);
  const weights = entries.map((entry) => Buffer.byteLength((entry.behavior && entry.behavior.lua) || "", "utf8") + entry.id.length + 150);
  const total = weights.reduce((sum, value) => sum + value, 0);
  let chunk = 0;
  let acc = 0;
  for (let i = 0; i < entries.length; i += 1) {
    const target = total * (chunk + 1) / parts;
    if (chunk < parts - 1 && acc >= target && chunks[chunk].length > 0) chunk += 1;
    chunks[chunk].push(entries[i]);
    acc += weights[i];
  }
  return chunks.filter((list) => list.length > 0);
}

function deriveChunkFile(baseFile, index, suffix) {
  if (index === 0) return baseFile;
  return baseFile.replace(/\.lua$/i, "") + suffix + (index + 1) + ".lua";
}

function slimRunner(source) {
  const start = source.indexOf("-- ---------------------------------------------------------------------------\n-- 自动 case");
  const end = source.indexOf("-- ---------------------------------------------------------------------------\n-- 定时队列", start);
  if (start < 0 || end < 0) return source;
  return source.slice(0, start)
    + "runAuto = function(case)\n  finish(case, 'skip', nil, nil, 'behavior-suite-auto-case')\nend\n\n"
    + source.slice(end);
}

function renderSuite({ name, cases, behaviorEntries, classMap, caps, templates, twMap, runnerSource, helpers, header, minify, slim }) {
  const lines = [];
  lines.push("-- qianxing/lua/tests/api-suite.lua — GENERATED by api-suite.mjs; DO NOT EDIT.");
  for (const line of header) lines.push("-- " + line);
  lines.push("-- kind codes: e=enum f=field-read w=field-write m=method v=event i=inherit g=game c=class-member t=tweenable l=lifecycle n=input-enum p=pitfall");
  lines.push("-- phase codes: i=init s=start f=frame d=deferred n=input x=exit");
  lines.push("");
  // Script:Invoke 真机 got=nil：行为里动态定义的函数不在 Invoke 查找面；
  // 顶层全局函数是脚本加载时就存在的，才能真验证 Invoke。
  lines.push("qax_invoke_hits = 0");
  lines.push("function qax_invoke_probe(value)");
  lines.push("  qax_invoke_hits = (qax_invoke_hits or 0) + 1");
  lines.push("  return value");
  lines.push("end");
  lines.push("");
  lines.push("local SUITE = {");
  lines.push("  name = " + luaStr(name) + ",");
  lines.push("  cases = {");
  const capIndex = new Map(caps.map((cap, index) => [cap.id, index + 1]));
  for (const entry of cases) {
    entry.preIndices = entry.pre.map((id) => capIndex.get(id)).filter((index) => Number.isInteger(index));
    lines.push("    " + renderCase(entry) + ",");
  }
  lines.push("  },");
  lines.push("  classes = {");
  for (const [className, controlName] of classMap) {
    lines.push("    {" + luaStr(className) + "," + luaStr(controlName) + "},");
  }
  lines.push("  },");
  lines.push("  caps = {");
  for (const cap of caps) lines.push("    {" + luaStr(cap.id) + "," + luaStr(cap.status) + "},");
  lines.push("  },");
  if (templates.length > 0) {
    lines.push("  templates = {");
    for (const [name, index] of templates) lines.push("    {" + luaStr(name) + "," + index + "},");
    lines.push("  },");
  }
  if (twMap.size > 0) {
    lines.push("  tw = {");
    for (const [field, className] of twMap) lines.push("    [" + luaStr(field) + "]=" + luaStr(className) + ",");
    lines.push("  },");
  }
  lines.push("}");
  lines.push("");
  lines.push("local RUNNER = (function()");
  const effectiveRunner = slim ? slimRunner(runnerSource) : runnerSource;
  lines.push((minify ? minifyLua(effectiveRunner) : effectiveRunner.trimEnd()));
  lines.push("end)()");
  lines.push("");
  lines.push("local BEHAVIOR = {}");
  const behaviorCount = behaviorEntries.length;
  if (behaviorEntries.length > 0) {
    lines.push("do");
    if (helpers.trim()) {
      lines.push(helpers.trimEnd());
    }
    for (const entry of behaviorEntries) {
      lines.push("BEHAVIOR[" + luaStr(entry.id) + "] = " + normalizeBehaviorLua(entry.behavior.lua.trim(), caps) + "");
    }
    lines.push("end");
  }
  lines.push("");
  lines.push("RUNNER.boot(SUITE, BEHAVIOR)");
  lines.push("");
  return { source: lines.join("\n"), behaviorCount };
}

function runLuac(file) {
  const executable = process.env.QXQY_LUAC || DEFAULT_LUAC;
  if (!fs.existsSync(executable)) {
    throw new Error("luac5.3 不存在: " + executable + "（设置 QXQY_LUAC 或安装 E:/tools/lua53）");
  }
  const result = spawnSync(executable, ["-p", file], { encoding: "utf8" });
  if (result.error) throw new Error("luac 启动失败: " + result.error.message);
  if (result.status !== 0) {
    throw new Error("luac5.3 -p 失败 (" + result.status + "): " + (result.stderr || result.stdout || "").trim());
  }
  return executable;
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp-" + process.pid;
  fs.writeFileSync(tmp, text, "utf8");
  try {
    fs.renameSync(tmp, file);
  } catch (error) {
    try {
      fs.unlinkSync(file);
    } catch {}
    fs.renameSync(tmp, file);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("usage: node api-suite.mjs [--coverage f] [--behaviors f] [--testbed f] [--api f] [--caps f] [--runner f] [--out f] [--stats f] [--fixture] [--no-luac] [--no-minify] [--quiet]");
    return 0;
  }
  const coverageFile = path.resolve(args.coverage || DEFAULT_COVERAGE);
  const behaviorsFile = path.resolve(args.behaviors || DEFAULT_BEHAVIORS);
  const testbedFile = path.resolve(args.testbed || DEFAULT_TESTBED);
  const apiFile = path.resolve(args.api || DEFAULT_API);
  const capsFile = path.resolve(args.caps || DEFAULT_CAPS);
  const runnerFile = path.resolve(args.runner || DEFAULT_RUNNER);
  const outFile = path.resolve(args.out || DEFAULT_OUT);
  const warnings = [];

  const coverage = loadCoverage(coverageFile, Boolean(args.fixture), warnings);
  const behaviorModule = await loadBehaviors(behaviorsFile, warnings);
  const testbed = loadTestbed(testbedFile, warnings);
  const caps = loadCaps(capsFile, warnings);

  if (!fs.existsSync(apiFile)) throw new Error("client-api.json 缺失: " + apiFile);
  const apiRead = readJson(apiFile, "client-api.json");
  const apiIndex = buildApiIndex(apiRead.data);
  if (!fs.existsSync(runnerFile)) throw new Error("api-runner.lua 缺失: " + runnerFile);
  const runnerSource = fs.readFileSync(runnerFile, "utf8");

  const resolved = validateAndResolve(coverage.cases, behaviorModule.behaviors, apiIndex, caps, warnings);
  validateBehaviors(behaviorModule.behaviors, resolved, warnings, coverage.source === "fixture");
  const classMap = buildClassMap(testbed.testbed, resolved, warnings);
  const templates = buildTemplates(testbed.testbed, warnings);
  const twMap = new Map();
  for (const entry of resolved) {
    if (entry.kind === "tweenable" && !twMap.has(entry.raw.id.slice("tweenable.".length))) {
      twMap.set(entry.raw.id.slice("tweenable.".length), entry.tw || "ClientUIBaseControl");
    }
  }

  const autoEntries = resolved.filter((entry) => !entry.behavior);
  const behaviorEntries = resolved.filter((entry) => entry.behavior);
  const behaviorBase = path.resolve(
    args["out-behavior"]
      || (args.out ? outFile.replace(/\.lua$/i, "") + "-behavior.lua" : path.join(HERE, "api-suite-behavior.lua")),
  );
  const targetBytes = Number(process.env.QXQY_SUITE_TARGET_BYTES || 96 * 1024);
  const hardBytes = Number(process.env.QXQY_SUITE_MAX_BYTES || 128 * 1024);
  const minify = !args["no-minify"];
  const generatedAt = new Date().toISOString();
  const commonHeader = [
    "generator: api-suite.mjs",
    "generatedAt: " + generatedAt,
    "coverage: " + (coverage.file ? path.basename(coverage.file) : "(contract fixture)") + " sha256=" + coverage.sha.slice(0, 16) + " source=" + coverage.source,
    "behaviors: " + (behaviorModule.file ? path.basename(behaviorModule.file) : "(missing)") + " sha256=" + behaviorModule.sha.slice(0, 16) + " source=" + behaviorModule.source,
    "testbed: " + (testbed.file ? path.basename(testbed.file) : "(default)") + " source=" + testbed.source,
    "client-api: " + path.basename(apiFile) + " sha256=" + sha256(apiRead.text).slice(0, 16),
  ];
  const renderOne = (name, file, cases, behaviorList, slim) => {
    const header = commonHeader.concat([
      "suite: " + name,
      "script: " + path.basename(file),
      "cases: " + cases.length + " behaviors: " + behaviorList.length,
    ]);
    const rendered = renderSuite({
      name,
      cases,
      behaviorEntries: behaviorList,
      classMap,
      caps: caps.caps,
      templates,
      twMap,
      runnerSource,
      helpers: behaviorList.length > 0 ? (behaviorModule.luaHelpers || "") : "",
      header,
      minify,
      slim,
    });
    return { name, file, cases, rendered, bytes: Buffer.byteLength(rendered.source, "utf8") };
  };

  const scripts = [];
  const autoScript = renderOne("auto", outFile, autoEntries, [], false);
  scripts.push(autoScript);
  if (autoScript.bytes > hardBytes) throw new Error("api-suite.lua 超过硬上限 " + hardBytes + "B: " + autoScript.bytes);
  if (autoScript.bytes > targetBytes) warnings.push("api-suite.lua 超过 96KB 目标: " + autoScript.bytes);

  if (behaviorEntries.length > 0) {
    // 用户 2026-12-04 裁定：行为库 303 条固定拆 2 份（152/151），单份 ~100KB 可接受；
    // 只有超过硬上限才继续拆。这样避免 api-suite-behavior3.lua 残留。
    let parts = behaviorEntries.length > 80 ? 2 : 1;
    let chunks = [];
    while (parts <= 6) {
      chunks = partitionEntries(behaviorEntries, parts);
      const renderedChunks = chunks.map((list, index) => {
        const name = index === 0 ? "behavior" : "behavior" + (index + 1);
        const file = deriveChunkFile(behaviorBase, index, "");
        return renderOne(name, file, list, list, true);
      });
      const tooBig = renderedChunks.find((chunk) => chunk.bytes > hardBytes);
      if (!tooBig) {
        scripts.push(...renderedChunks);
        for (const chunk of renderedChunks) {
          if (chunk.bytes > targetBytes) warnings.push(path.basename(chunk.file) + " 超过 96KB 目标: " + chunk.bytes);
        }
        break;
      }
      parts += 1;
    }
    if (parts > 6) throw new Error("behavior 套件拆到 6 份仍超过硬上限，请检查 api-behaviors.mjs");
  }
  for (const script of scripts) {
    if (script.bytes > hardBytes) throw new Error(script.file + " 超过硬上限 " + hardBytes + "B: " + script.bytes);
  }
  const keepFiles = new Set(scripts.map((script) => path.resolve(script.file)));
  const behaviorDir = path.dirname(behaviorBase);
  const behaviorStem = path.basename(behaviorBase).replace(/\.lua$/i, "");
  if (behaviorStem.startsWith("api-suite-behavior")) {
    for (const name of fs.readdirSync(behaviorDir)) {
      if (!new RegExp("^" + behaviorStem.replace(/[.*+?^${}()|[\]\\]/g, "\\  for (const script of scripts) writeAtomic(script.file, script.rendered.source);") + "\\d*\\.lua$").test(name)) continue;
      const full = path.resolve(behaviorDir, name);
      if (!keepFiles.has(full)) {
        fs.unlinkSync(full);
        warnings.push("removed stale chunk: " + name);
      }
    }
  }
  for (const script of scripts) writeAtomic(script.file, script.rendered.source);
  let luac = null;
  if (!args["no-luac"]) {
    luac = runLuac(scripts[0].file);
    for (let i = 1; i < scripts.length; i += 1) runLuac(scripts[i].file);
  }

  const totalCases = scripts.reduce((sum, script) => sum + script.cases.length, 0);
  const totalBytes = scripts.reduce((sum, script) => sum + script.bytes, 0);
  const stats = {
    schemaVersion: 1,
    generatedAt,
    cases: totalCases,
    autoCases: autoEntries.length,
    behaviorCases: behaviorEntries.length,
    behaviors: behaviorEntries.length,
    classes: classMap.size,
    caps: caps.caps.length,
    templates: templates.length,
    bytes: totalBytes,
    targetBytes,
    hardBytes,
    scripts: scripts.map((script) => ({
      name: script.name,
      file: script.file,
      bytes: script.bytes,
      cases: script.cases.length,
      behaviors: script.name === "auto" ? 0 : script.cases.length,
      slim: script.name !== "auto",
      summary: script.name,
    })),
    coverage: { file: coverage.file, source: coverage.source, sha256: coverage.sha, cases: coverage.cases.length },
    behaviorsSource: { file: behaviorModule.file, source: behaviorModule.source, sha256: behaviorModule.sha },
    testbed: { file: testbed.file, source: testbed.source },
    runner: { file: runnerFile, bytes: Buffer.byteLength(runnerSource, "utf8"), minified: minify },
    luac,
    warnings,
  };
  if (args.stats) writeAtomic(path.resolve(args.stats), JSON.stringify(stats, null, 2) + "\n");

  if (!args.quiet) {
    console.log("[qax-suite] cases=" + stats.cases + " auto=" + stats.autoCases + " behavior=" + stats.behaviorCases + " behaviors=" + stats.behaviors + " scripts=" + scripts.length + " bytes=" + totalBytes);
    for (const script of scripts) {
      console.log("[qax-suite] script name=" + script.name + " cases=" + script.cases.length + " bytes=" + script.bytes + " out=" + script.file);
    }
    if (luac) console.log("[qax-suite] luac ok: " + luac + " (+" + (scripts.length - 1) + ")");
    for (const warning of warnings) console.log("[qax-suite] warn " + warning);
  }
  return 0;
}

main().then((code) => {
  process.exitCode = code;
}).catch((error) => {
  console.error("[qax-suite] " + (error && error.stack ? error.stack : String(error)));
  process.exitCode = 1;
});

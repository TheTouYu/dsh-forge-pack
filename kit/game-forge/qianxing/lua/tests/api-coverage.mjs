#!/usr/bin/env node
// qianxing/lua/tests/api-coverage.mjs
//
// M4.5 队友 A（矩阵）：把 qianxing/knowledge/client-api.json 的每个成员
// 展开成一条可审计 case，输出 api-coverage.json / api-coverage.md。
//
// 契约：qianxing/lua/tests/API-TEST-CONTRACT.md §1/§1.1/§1.2/§1.3/§2。
// 硬约束：
//   - 只从 client-api.json 生成成员，不凭记忆补 API；
//   - 控件成员只出现在声明类（基类字段/方法只在 ClientUIBaseControl）；
//   - 读写控件字段额外一条 .write；
//   - pre 只引用 api-capabilities.json 的 id；
//   - 输出无时间戳，可逐字节复现。
//
// CLI：
//   node qianxing/lua/tests/api-coverage.mjs           生成 JSON + MD
//   node qianxing/lua/tests/api-coverage.mjs --check   只校验已提交生成物（CI/测试用）

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../.."); // qianxing/lua/tests -> repo root

const API_PATH = path.join(ROOT, "qianxing", "knowledge", "client-api.json");
const CAP_PATH = path.join(HERE, "api-capabilities.json");
const OUT_JSON = path.join(HERE, "api-coverage.json");
const OUT_MD = path.join(HERE, "api-coverage.md");

const API_REL = "qianxing/knowledge/client-api.json";
const CAP_REL = "qianxing/lua/tests/api-capabilities.json";
const CONTRACT_REL = "qianxing/lua/tests/API-TEST-CONTRACT.md";

// buildCoverage(api) 的单参调用也必须与 CLI 结果一致：默认读取同目录台账。
let DEFAULT_CAPABILITIES = null;

function loadDefaultCapabilities() {
  if (!DEFAULT_CAPABILITIES) {
    DEFAULT_CAPABILITIES = JSON.parse(fs.readFileSync(CAP_PATH, "utf8"));
  }
  return DEFAULT_CAPABILITIES;
}

const KINDS = [
  "enum",
  "field-read",
  "field-write",
  "method",
  "event",
  "inherit",
  "game",
  "class-member",
  "tweenable",
  "lifecycle",
  "input-enum",
  "pitfall",
];

const TIERS = ["A", "B", "C", "D", "E"];
const PHASES = ["init", "start", "frame", "deferred", "input", "exit"];
const TIER_LABELS = {
  A: "纯脚本可断言",
  B: "需要测试床控件/属性",
  C: "需要能力台账资源（模板/文本表/动效/音频/信号/全局变量）",
  D: "需要人/设备输入（键鼠/手柄/重连）",
  E: "试玩内不可测（仅编辑器/服务端）",
};

// §2 能力 id（generator 侧白名单；Node 测试会再与台账逐条对齐）。
const CAP = {
  CONTROL: "C-CONTROL-CREATE",
  TEMPLATE: "C-TEMPLATE",
  TEXTMAP: "C-TEXTMAP",
  ANIMATION: "C-ANIMATION",
  AUDIO: "C-AUDIO",
  SERVER: "C-SERVER-SIGNAL",
  GLOBAL: "C-GLOBAL-VAR",
  SCRIPTVAR: "C-SCRIPT-VAR-MULTI",
  CURSOR: "C-CURSOR",
  CONTROLLER: "C-CONTROLLER",
};

// 契约 §1.3 的验收目标（只用于报告偏差，不用于裁剪 case）。
const CONTRACT_TARGETS = {
  controlFields: 88, // §1.3 写 88（25 基类 + 63 派生）
  controlMethods: 63,
  controlEvents: 27, // §1.3 写 27（12 key + 12 navigation + 3 cursor）
  inherit: 11,
  gameMethods: 25,
  classMembers: 73, // §1.3 写 73
  tweenable: 28,
  lifecycle: 7,
  inputKey: 164,
  inputCursor: 8,
  inputNav: 12,
  pitfalls: 14,
};

const ID_RE = /^[A-Za-z0-9_.-]+$/;
const ENUM_NAME_RE = /^[A-Za-z0-9_.]+$/;

// ---------------------------------------------------------------------------
// 名称/签名归一化
// ---------------------------------------------------------------------------
function stripArgs(raw) {
  const name = String(raw || "");
  const i = name.indexOf("(");
  return (i === -1 ? name : name.slice(0, i)).trim();
}

function normalizedMethodName(className, raw) {
  const base = stripArgs(raw);
  if (base === className) return base; // Color(...) 构造
  if (base.startsWith(className + ".")) return base.slice(className.length + 1);
  return base;
}

function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let cur = "";
  for (const ch of String(text || "")) {
    if (ch === "{" || ch === "(" || ch === "[") depth += 1;
    else if (ch === "}" || ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

function parseArgs(signature) {
  const m = /\(([\s\S]*)\)/.exec(String(signature || ""));
  if (!m || !m[1].trim()) return [];
  return splitTopLevel(m[1])
    .map((part) => {
      let p = part.trim();
      if (p.startsWith("...")) return "...";
      const colon = p.indexOf(":");
      if (colon !== -1) p = p.slice(0, colon);
      return p.trim().replace(/\?$/, "");
    })
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// 成员枚举（纯函数）
// ---------------------------------------------------------------------------
export function enumerateMembers(api) {
  if (!api || typeof api !== "object") throw new Error("enumerateMembers(api): api 必须是对象");

  const enums = (api.enums || []).map((e) => ({
    enum: e.enum,
    doc: e.doc,
    section: e.section,
    values: (e.values || []).map((v) => ({ name: v.name, summary: v.summary, label: v.label })),
  }));

  const controls = (api.controls || []).map((c) => ({
    className: c.className,
    kind: c.kind,
    inherits: c.inherits || null,
    doc: c.doc,
    section: c.section,
    fields: (c.fields || []).map((f) => Object.assign({}, f)),
    methods: (c.methods || []).map((m) =>
      Object.assign({}, m, {
        short: normalizedMethodName(c.className, m.name),
        args: parseArgs(m.signature),
      }),
    ),
    events: (c.events || []).map((e) => Object.assign({}, e)),
  }));

  const libraries = (api.classes || []).map((c) => ({
    className: c.className,
    kind: c.kind,
    doc: c.doc,
    section: c.section,
    fields: (c.fields || []).map((f) =>
      Object.assign({}, f, {
        doc: f.doc || c.doc,
        section: f.section || c.section,
      }),
    ),
    methods: (c.methods || []).map((m) =>
      Object.assign({}, m, {
        short: normalizedMethodName(c.className, m.name),
        args: parseArgs(m.signature),
        doc: m.doc || c.doc,
        section: m.section || c.section,
      }),
    ),
  }));

  const game = [];
  for (const group of (api.game && api.game.groups) || []) {
    for (const m of group.methods || []) {
      game.push(
        Object.assign({}, m, {
          short: stripArgs(m.name),
          args: parseArgs(m.signature),
          group: group.group,
          groupTitle: group.title,
          section: m.section || group.section,
          doc: m.doc || (api.game && api.game.doc),
        }),
      );
    }
  }

  const tweenable = ((api.tween && api.tween.tweenableProperties) || []).map((p) => Object.assign({}, p));

  const inputEnum = (enumName) => {
    const e = (api.enums || []).find((x) => x.enum === enumName);
    if (!e) throw new Error("client-api.json 缺少枚举 " + enumName);
    return e.values.map((v) => ({
      name: v.name,
      summary: v.summary,
      label: v.label,
      doc: e.doc,
      section: e.section,
    }));
  };

  const input = {
    key: inputEnum("KeyEventType"),
    cursor: inputEnum("CursorEventType"),
    nav: inputEnum("ControllerNavigationEventType"),
  };

  const lifecycle = (api.lifecycle || []).map((l) => Object.assign({}, l));
  const pitfalls = (api.pitfalls || []).map((p) => Object.assign({}, p));

  const controlFields = controls.reduce((s, c) => s + c.fields.length, 0);
  const controlFieldWrites = controls.reduce(
    (s, c) => s + c.fields.filter((f) => f.access === "读写").length,
    0,
  );
  const controlMethods = controls.reduce((s, c) => s + c.methods.length, 0);
  const controlEvents = controls.reduce((s, c) => s + c.events.length, 0);
  const classFields = libraries.reduce((s, c) => s + c.fields.length, 0);
  const classMethods = libraries.reduce((s, c) => s + c.methods.length, 0);

  return {
    enums,
    controls,
    libraries,
    game,
    tweenable,
    lifecycle,
    input,
    pitfalls,
    counts: {
      enums: enums.length,
      enumValues: enums.reduce((s, e) => s + e.values.length, 0),
      controlClasses: controls.length,
      controlFields,
      controlFieldWrites,
      controlMethods,
      controlEvents,
      inherit: controls.filter((c) => c.inherits).length,
      classes: libraries.length,
      classMembers: classFields + classMethods,
      classFields,
      classMethods,
      gameMethods: game.length,
      tweenable: tweenable.length,
      lifecycle: lifecycle.length,
      input: {
        key: input.key.length,
        cursor: input.cursor.length,
        nav: input.nav.length,
        total: input.key.length + input.cursor.length + input.nav.length,
      },
      pitfalls: pitfalls.length,
    },
  };
}

// ---------------------------------------------------------------------------
// tier / pre / phase 判定（契约 §1.2 + §2）
// ---------------------------------------------------------------------------
const CONTROL_PRE = [CAP.CONTROL];
const CURSOR_PRE = [CAP.CONTROL, CAP.CURSOR];
const TEMPLATE_PRE = [CAP.CONTROL, CAP.TEMPLATE];
const ANIMATION_PRE = [CAP.CONTROL, CAP.ANIMATION];
const CONTROLLER_PRE = [CAP.CONTROLLER];

function controlFieldMeta(className, field) {
  if (className === "ClientUIAnimationControl" && field.name === "animationId") {
    return { tier: "C", pre: ANIMATION_PRE };
  }
  if (
    className === "ClientUIFullscreenAnimationControl" &&
    (field.name === "animationId" || field.name === "playSoundEffect")
  ) {
    return { tier: "C", pre: ANIMATION_PRE };
  }
  if (className === "ClientUIGridScrollerControl" && field.name === "itemPrefabIndex") {
    return { tier: "C", pre: TEMPLATE_PRE };
  }
  if (className === "ClientUIReferenceControl" && field.name === "referencedPrefabIndex") {
    return { tier: "C", pre: TEMPLATE_PRE };
  }
  return { tier: "B", pre: CONTROL_PRE };
}

const GRID_TEMPLATE_METHODS = new Set(["RefreshItems", "GetItemIndex", "ScrollToItemAt"]);
const CURSOR_EVENT_METHODS = new Set([
  "AddCursorEventListener",
  "RemoveCursorEventListener",
  "RemoveCursorEventListeners",
  "RemoveAllCursorEventListeners",
  "SimulateCursorClick",
]);

function controlMethodMeta(className, short) {
  if (className === "ClientUIAnimationControl" && (short === "PlayAnimation" || short === "StopAnimation")) {
    return { tier: "C", pre: ANIMATION_PRE };
  }
  if (className === "ClientUIGridScrollerControl" && GRID_TEMPLATE_METHODS.has(short)) {
    return { tier: "C", pre: TEMPLATE_PRE };
  }
  if (
    (className === "ClientUIPresetButtonControl" || className === "ClientUICursorEventAreaControl") &&
    CURSOR_EVENT_METHODS.has(short)
  ) {
    return { tier: "B", pre: CURSOR_PRE };
  }
  if (short === "SetControllerNavigation" || short === "GetControllerNavigation") {
    // 导航配置本身不需要实体手柄；导航事件才需要 C-CONTROLLER。
    return { tier: "B", pre: CONTROL_PRE };
  }
  return { tier: "B", pre: CONTROL_PRE };
}

function controlEventMeta(ev) {
  if (ev.event === "key") return { tier: "D", pre: [], phase: "input" };
  if (ev.event === "navigation") return { tier: "D", pre: CONTROLLER_PRE, phase: "input" };
  if (ev.event === "cursor") return { tier: "B", pre: CURSOR_PRE, phase: "input" };
  return { tier: "D", pre: [], phase: "input" };
}

function gameMethodMeta(short) {
  const table = {
    InstantiateClientUIControl: { tier: "C", pre: TEMPLATE_PRE, phase: "deferred" },
    DestroyClientUIControl: { tier: "C", pre: TEMPLATE_PRE, phase: "deferred" },
    GetClientUIControl: { tier: "B", pre: CONTROL_PRE, phase: "start" },
    FindClientUIRoot: { tier: "B", pre: CONTROL_PRE, phase: "start" },
    GetClientUIRoots: { tier: "A", pre: [], phase: "init" },
    GetUICanvasSize: { tier: "A", pre: [], phase: "init" },
    GetCursorUIPos: { tier: "A", pre: [], phase: "init" },
    GetDevice: { tier: "A", pre: [], phase: "init" },
    SetControllerFocus: { tier: "B", pre: CONTROL_PRE, phase: "start" },
    GetControllerFocus: { tier: "B", pre: CONTROL_PRE, phase: "start" },
    GetControllerLeftStickAxis: { tier: "D", pre: CONTROLLER_PRE, phase: "input" },
    GetControllerRightStickAxis: { tier: "D", pre: CONTROLLER_PRE, phase: "input" },
    Tween: { tier: "A", pre: [], phase: "deferred" },
    TweenSequence: { tier: "A", pre: [], phase: "deferred" },
    ServerSignal: { tier: "C", pre: [CAP.SERVER], phase: "start" },
    GetGlobalCustomVariableValue: { tier: "C", pre: [CAP.GLOBAL], phase: "init" },
    PauseLevelTime: { tier: "A", pre: [], phase: "start" },
    IsLevelTimePaused: { tier: "A", pre: [], phase: "start" },
    PlayAudio2D: { tier: "C", pre: [CAP.AUDIO], phase: "start" },
    StopAudio: { tier: "C", pre: [CAP.AUDIO], phase: "start" },
    IsAudioAlive: { tier: "C", pre: [CAP.AUDIO], phase: "start" },
    GetLanguageType: { tier: "A", pre: [], phase: "init" },
    GetStageMode: { tier: "A", pre: [], phase: "init" },
    IsTestPlay: { tier: "A", pre: [], phase: "init" },
    GetText: { tier: "C", pre: [CAP.TEXTMAP], phase: "init" },
  };
  return table[short] || { tier: "A", pre: [], phase: "start" };
}

function libraryMemberMeta(className, short, isField) {
  if (className === "Color") return { tier: "A", pre: [], phase: "init" };
  if (className === "EnumItem") return { tier: "A", pre: [], phase: "init" };
  if (className === "Tween") return { tier: "A", pre: [], phase: "deferred" };
  if (className === "TweenSequence") return { tier: "A", pre: [], phase: "deferred" };
  if (className === "ServerSignal") return { tier: "C", pre: [CAP.SERVER], phase: "start" };
  if (className === "CursorEventData") return { tier: "B", pre: [CAP.CONTROL, CAP.CURSOR], phase: "input" };
  if (className === "Script") {
    if (isField) return { tier: "A", pre: [], phase: "init" };
    if (short === "GetParam") return { tier: "B", pre: [], phase: "start" };
    if (short === "Invoke") return { tier: "A", pre: [], phase: "init" };
    if (short === "EnableUpdate") return { tier: "A", pre: [], phase: "deferred" };
    if (short === "RegisterServerSignalHandler" || short === "UnregisterServerSignalHandler") {
      return { tier: "C", pre: [CAP.SERVER], phase: "start" };
    }
    if (short === "RegisterCustomVariableChangedHandler" || short === "UnregisterCustomVariableChangedHandler") {
      return { tier: "C", pre: [CAP.GLOBAL], phase: "start" };
    }
  }
  return { tier: "A", pre: [], phase: "start" };
}

const LIFECYCLE_PHASE = {
  OnInit: "init",
  OnStart: "start",
  OnEnable: "init",
  OnDisable: "exit",
  OnUpdate: "frame",
  OnLevelUpdate: "frame",
  OnDestroy: "exit",
};

const PITFALL_META = {
  "fill-order": {
    tier: "B",
    pre: CONTROL_PRE,
    phase: "start",
    expect: "SetFillHorizontal/SetFillVertical/SetFillRadial* sets fillAmount once and avoids stale fill direction",
  },
  "control-id-source": {
    tier: "B",
    pre: CONTROL_PRE,
    phase: "start",
    expect: "control.id resolves via GetClientUIControl; prefabIndex does not",
  },
  "dynamic-create-limit": {
    tier: "C",
    pre: TEMPLATE_PRE,
    phase: "deferred",
    expect: "InstantiateClientUIControl only succeeds under a client-control template parent",
  },
  "container-active-visible": {
    tier: "B",
    pre: CONTROL_PRE,
    phase: "start",
    expect: "inactive or invisible container suppresses descendant visibility and interaction",
  },
  "reconnect-destroy": {
    tier: "D",
    pre: [],
    phase: "exit",
    expect: "teleport/reconnect destroys all client controls (manual playtest)",
  },
  "cursor-precursor": {
    tier: "B",
    pre: [CAP.CONTROL, CAP.CURSOR],
    phase: "input",
    expect: "cursor events fire only with container.showCursor=true and control.raycastTarget=true",
  },
  "nav-needs-focus": {
    tier: "D",
    pre: CONTROLLER_PRE,
    phase: "input",
    expect: "navigation events require an explicitly focused control (controller device)",
  },
  "key-handled": {
    tier: "D",
    pre: [],
    phase: "input",
    expect: "key callback returning true consumes the event for lower-priority controls",
  },
  "grid-reuse": {
    tier: "C",
    pre: TEMPLATE_PRE,
    phase: "deferred",
    expect: "grid item controls are reused; RefreshItems must reset per-item state",
  },
  lua53: {
    tier: "A",
    pre: [],
    phase: "init",
    expect: "io/coroutine/string.dump unavailable; math.isnan and math.isinf available",
  },
  "script-upload": {
    tier: "E",
    pre: [],
    phase: "init",
    expect: "script must be uploaded through the editor resource manager to run",
  },
  "log-debug": {
    tier: "A",
    pre: [],
    phase: "init",
    expect: "print and game.PrintClientUITree are callable and visible in the client log",
  },
  "per-frame-print": {
    tier: "E",
    pre: [],
    phase: "frame",
    expect: "suite/scripts emit no per-frame print (static gate, not playtest)",
  },
  "hallucinated-api": {
    tier: "A",
    pre: [],
    phase: "init",
    expect: "documented hallucinated names are absent; official names/game.Tween exist",
  },
};

function pitfallMeta(id, pitfall) {
  return (
    PITFALL_META[id] || {
      tier: "E",
      pre: [],
      phase: "init",
      expect: pitfall.topic || id,
    }
  );
}

function isSideEffectMethod(short) {
  return /^(Set|Add|Remove|Play|Pause|Resume|Restart|Complete|Kill|Append|Join|Insert|Refresh|ScrollTo|Simulate|EnableUpdate|Invoke|SendSignal|Instantiate|Destroy|PauseLevelTime|StopAudio)/.test(
    short,
  );
}

// ---------------------------------------------------------------------------
// 覆盖矩阵构建（纯函数；capabilities 可选，用于生成缺口报告）
// ---------------------------------------------------------------------------
export function buildCoverage(api, capabilities = null) {
  const capDoc = capabilities || loadDefaultCapabilities();
  const members = enumerateMembers(api);
  const cases = [];
  const seen = new Set();

  const pushCase = (c) => {
    if (!ID_RE.test(c.id)) throw new Error("非法 case id: " + c.id);
    if (seen.has(c.id)) throw new Error("重复 case id: " + c.id);
    if (!KINDS.includes(c.kind)) throw new Error("非法 kind: " + c.kind + " (" + c.id + ")");
    if (!TIERS.includes(c.tier)) throw new Error("非法 tier: " + c.tier + " (" + c.id + ")");
    if (!PHASES.includes(c.phase)) throw new Error("非法 phase: " + c.phase + " (" + c.id + ")");
    if (!c.expect || typeof c.expect !== "string") throw new Error("expect 不能为空: " + c.id);
    if (!Array.isArray(c.pre)) throw new Error("pre 必须是数组: " + c.id);
    seen.add(c.id);
    cases.push(
      Object.assign(
        {
          id: c.id,
          api: c.api,
          kind: c.kind,
          owner: c.owner,
          expect: c.expect,
          tier: c.tier,
          phase: c.phase,
          pre: c.pre,
        },
        c.behavior ? { behavior: c.behavior } : {},
        {
          doc: c.doc || "",
          section: c.section || "",
          status: "pending",
        },
      ),
    );
  };

  // 1) 枚举值（27 × 394，含 KeyEventType 164）
  for (const e of members.enums) {
    for (const v of e.values) {
      if (!ENUM_NAME_RE.test(e.enum) || !ENUM_NAME_RE.test(v.name)) {
        throw new Error("非法枚举成员名: " + e.enum + "." + v.name);
      }
      pushCase({
        id: "enum." + e.enum + "." + v.name,
        api: "Enum." + e.enum + "." + v.name,
        kind: "enum",
        owner: e.enum,
        expect: "EnumItem",
        tier: "A",
        phase: "init",
        pre: [],
        doc: e.doc,
        section: e.section,
      });
    }
  }

  // 2) 控件字段读 + 读写字段的写 case（只在声明类上）
  for (const c of members.controls) {
    for (const f of c.fields) {
      const meta = controlFieldMeta(c.className, f);
      pushCase({
        id: c.className + ".field." + f.name,
        api: "control." + f.name,
        kind: "field-read",
        owner: c.className,
        expect: f.type,
        tier: meta.tier,
        phase: "start",
        pre: meta.pre,
        doc: f.doc || c.doc,
        section: f.section || c.section,
      });
      if (f.access === "读写") {
        pushCase({
          id: c.className + ".field." + f.name + ".write",
          api: "control." + f.name + " = <" + f.type + ">",
          kind: "field-write",
          owner: c.className,
          expect: f.type,
          tier: meta.tier,
          phase: "start",
          pre: meta.pre,
          behavior: {
            summary: "write a " + f.type + " value to " + f.name + " and read it back",
            args: [],
          },
          doc: f.doc || c.doc,
          section: f.section || c.section,
        });
      }
    }
  }

  // 3) 控件方法
  for (const c of members.controls) {
    for (const m of c.methods) {
      const meta = controlMethodMeta(c.className, m.short);
      pushCase({
        id: c.className + ".method." + m.short,
        api: "control:" + m.short,
        kind: "method",
        owner: c.className,
        expect: m.returns || "nil",
        tier: meta.tier,
        phase: meta.phase || "start",
        pre: meta.pre,
        ...(isSideEffectMethod(m.short)
          ? { behavior: { summary: m.summary || m.note || "call " + m.short + " with API args", args: m.args } }
          : {}),
        doc: m.doc || c.doc,
        section: m.section || c.section,
      });
    }
  }

  // 4) 控件事件（JSON 每类 events 逐条；key/navigation 12 类 × 各 1，cursor 2 类）
  for (const c of members.controls) {
    for (const ev of c.events) {
      const meta = controlEventMeta(ev);
      pushCase({
        id: c.className + ".event." + ev.event,
        api: ev.register,
        kind: "event",
        owner: c.className,
        expect: ev.callback,
        tier: meta.tier,
        phase: meta.phase,
        pre: meta.pre,
        behavior: {
          summary: "register " + ev.register + " and deliver " + ev.event + " (" + ev.enum + ")",
        },
        doc: ev.doc || c.doc,
        section: ev.section || c.section,
      });
    }
  }

  // 5) 继承（11 个具体类各一条；基类本身没有）
  for (const c of members.controls) {
    if (!c.inherits) continue;
    pushCase({
      id: "inherit." + c.className,
      api: c.className + " < " + c.inherits,
      kind: "inherit",
      owner: c.className,
      expect: "inherits " + c.inherits + " (base field alive + base method GetChildren)",
      tier: "B",
      phase: "start",
      pre: CONTROL_PRE,
      behavior: {
        summary: "assert " + c.className + " exposes " + c.inherits + ".alive and " + c.inherits + ":GetChildren()",
      },
      doc: c.doc,
      section: c.section,
    });
  }

  // 6) game 方法
  for (const m of members.game) {
    const meta = gameMethodMeta(m.short);
    pushCase({
      id: "game.method." + m.short,
      api: "game." + m.short,
      kind: "game",
      owner: "game",
      expect: m.returns || "nil",
      tier: meta.tier,
      phase: meta.phase,
      pre: meta.pre,
      ...(isSideEffectMethod(m.short)
        ? { behavior: { summary: m.note || "call game." + m.short + " with API args", args: m.args } }
        : {}),
      doc: m.doc,
      section: m.section,
    });
  }

  // 7) 类库字段/方法（字段与方法分开；Color/Script/Tween/TweenSequence/ServerSignal/EnumItem/CursorEventData）
  for (const lib of members.libraries) {
    for (const f of lib.fields) {
      const meta = libraryMemberMeta(lib.className, f.name, true);
      pushCase({
        id: lib.className + ".field." + f.name,
        api: lib.className + "." + f.name,
        kind: "class-member",
        owner: lib.className,
        expect: f.type,
        tier: meta.tier,
        phase: meta.phase,
        pre: meta.pre,
        doc: f.doc || lib.doc,
        section: f.section || lib.section,
      });
    }
    for (const m of lib.methods) {
      const meta = libraryMemberMeta(lib.className, m.short, false);
      pushCase({
        id: lib.className + ".method." + m.short,
        api: lib.className + ":" + m.short,
        kind: "class-member",
        owner: lib.className,
        expect: m.returns || "nil",
        tier: meta.tier,
        phase: meta.phase,
        pre: meta.pre,
        ...(isSideEffectMethod(m.short)
          ? { behavior: { summary: m.summary || m.note || "call " + lib.className + ":" + m.short, args: m.args } }
          : {}),
        doc: m.doc || lib.doc,
        section: m.section || lib.section,
      });
    }
  }

  // 8) 可补间字段
  for (const t of members.tweenable) {
    pushCase({
      id: "tweenable." + t.property,
      api: "Tweenable." + t.property,
      kind: "tweenable",
      owner: t.ownerClass,
      expect: t.type,
      tier: "B",
      phase: "deferred",
      pre: CONTROL_PRE,
      behavior: {
        summary: "tween " + t.ownerClass + "." + t.property + " to a target value and observe interpolation",
      },
      doc: t.doc,
      section: t.section,
    });
  }

  // 9) 生命周期
  for (const l of members.lifecycle) {
    pushCase({
      id: "lifecycle." + l.name,
      api: "script:" + l.name,
      kind: "lifecycle",
      owner: "Script",
      expect: "called",
      tier: "A",
      phase: LIFECYCLE_PHASE[l.name] || "init",
      pre: [],
      behavior: { summary: l.name + " hook is called (" + l.when + ")" },
      doc: l.doc,
      section: l.section,
    });
  }

  // 10) 输入枚举（KeyEventType 164 / CursorEventType 8 / ControllerNavigationEventType 12）
  for (const key of ["key", "cursor", "nav"]) {
    const enumName =
      key === "key" ? "KeyEventType" : key === "cursor" ? "CursorEventType" : "ControllerNavigationEventType";
    for (const v of members.input[key]) {
      pushCase({
        id: "input." + key + "." + v.name,
        api: "Enum." + enumName + "." + v.name,
        kind: "input-enum",
        owner: "input",
        expect: "EnumItem",
        tier: "A",
        phase: "init",
        pre: [],
        doc: v.doc,
        section: v.section,
      });
    }
  }

  // 11) 官方坑
  for (const p of members.pitfalls) {
    const meta = pitfallMeta(p.id, p);
    pushCase({
      id: "pitfall." + p.id,
      api: "pitfall:" + p.id,
      kind: "pitfall",
      owner: "pitfall",
      expect: meta.expect,
      tier: meta.tier,
      phase: meta.phase,
      pre: meta.pre,
      behavior: { summary: p.topic + ": " + p.fix },
      doc: p.doc,
      section: "pitfall",
    });
  }

  // -------------------------------------------------------------------------
  // counts / byKind / byTier / byOwner
  // -------------------------------------------------------------------------
  const countBy = (field) => {
    const out = {};
    for (const c of cases) out[c[field]] = (out[c[field]] || 0) + 1;
    return out;
  };
  const byKindRaw = countBy("kind");
  const byTierRaw = countBy("tier");
  const byOwnerRaw = countBy("owner");

  const byKind = {};
  for (const k of KINDS) if (byKindRaw[k]) byKind[k] = byKindRaw[k];
  const byTier = {};
  for (const t of TIERS) if (byTierRaw[t]) byTier[t] = byTierRaw[t];
  const byOwner = Object.fromEntries(
    Object.keys(byOwnerRaw)
      .sort()
      .map((k) => [k, byOwnerRaw[k]]),
  );

  const counts = {
    total: cases.length,
    enums: members.counts.enums,
    enumValues: members.counts.enumValues,
    controlClasses: members.counts.controlClasses,
    controlFields: members.counts.controlFields,
    controlFieldWrites: members.counts.controlFieldWrites,
    controlMethods: members.counts.controlMethods,
    controlEvents: members.counts.controlEvents,
    inherit: members.counts.inherit,
    classes: members.counts.classes,
    classMembers: members.counts.classMembers,
    classFields: members.counts.classFields,
    classMethods: members.counts.classMethods,
    gameMethods: members.counts.gameMethods,
    tweenable: members.counts.tweenable,
    lifecycle: members.counts.lifecycle,
    inputEnums: members.counts.input,
    pitfalls: members.counts.pitfalls,
  };

  // -------------------------------------------------------------------------
  // 契约偏差（只记录，不裁剪；交 Lead 裁决）
  // -------------------------------------------------------------------------
  const contractDeviations = [];
  const dev = (id, scope, expected, actual, detail, extra) => {
    contractDeviations.push(
      Object.assign(
        { id, scope, expected, actual, delta: actual - expected, detail },
        extra || {},
      ),
    );
  };

  if (members.counts.controlFields !== CONTRACT_TARGETS.controlFields) {
    dev(
      "contract.controlFields",
      "控件字段",
      CONTRACT_TARGETS.controlFields,
      members.counts.controlFields,
      "契约 §1.3 写 88（25 基类 + 63 派生）；client-api.json 现版为 90（25 基类 + 65 派生，派生多 2 个声明字段）。",
    );
  }
  if (members.counts.controlMethods !== CONTRACT_TARGETS.controlMethods) {
    dev("contract.controlMethods", "控件方法", CONTRACT_TARGETS.controlMethods, members.counts.controlMethods, "契约 §1.3 写 63。");
  }
  if (members.counts.controlEvents !== CONTRACT_TARGETS.controlEvents) {
    dev(
      "contract.controlEvents",
      "控件事件",
      CONTRACT_TARGETS.controlEvents,
      members.counts.controlEvents,
      "契约 §1.3 写 27（12 key + 12 navigation + 3 cursor）；client-api.json 只有 26（cursor 仅 ClientUIPresetButtonControl / ClientUICursorEventAreaControl 两处）。",
    );
  }
  if (members.counts.inherit !== CONTRACT_TARGETS.inherit) {
    dev("contract.inherit", "继承 case", CONTRACT_TARGETS.inherit, members.counts.inherit, "契约 §1.3 写 11 个具体类的 inherit case。");
  }
  if (members.counts.gameMethods !== CONTRACT_TARGETS.gameMethods) {
    dev("contract.gameMethods", "game 方法", CONTRACT_TARGETS.gameMethods, members.counts.gameMethods, "契约 §1.3 写 25。");
  }
  if (members.counts.classMembers !== CONTRACT_TARGETS.classMembers) {
    const scriptMethods = (members.libraries.find((c) => c.className === "Script") || { methods: [] }).methods.length;
    const signalMethods = (members.libraries.find((c) => c.className === "ServerSignal") || { methods: [] }).methods.length;
    dev(
      "contract.classMembers",
      "类库成员",
      CONTRACT_TARGETS.classMembers,
      members.counts.classMembers,
      "契约 §1.3 写 73；client-api.json 现版为 70（Script 方法 " +
        scriptMethods +
        " vs 契约 8；ServerSignal 方法 " +
        signalMethods +
        " vs 契约 22）。差额 3 与 game.Tween / game.TweenSequence / game.ServerSignal 三个工厂方法重合，疑为重复计数。",
      {
        breakdown: {
          "Script.methods": { expected: 8, actual: scriptMethods },
          "ServerSignal.methods": { expected: 22, actual: signalMethods },
        },
      },
    );
  }
  if (members.counts.tweenable !== CONTRACT_TARGETS.tweenable) {
    dev("contract.tweenable", "可补间字段", CONTRACT_TARGETS.tweenable, members.counts.tweenable, "契约 §1.3 写 28。");
  }
  if (members.counts.lifecycle !== CONTRACT_TARGETS.lifecycle) {
    dev("contract.lifecycle", "生命周期", CONTRACT_TARGETS.lifecycle, members.counts.lifecycle, "契约 §1.3 写 7。");
  }
  if (
    members.counts.input.key !== CONTRACT_TARGETS.inputKey ||
    members.counts.input.cursor !== CONTRACT_TARGETS.inputCursor ||
    members.counts.input.nav !== CONTRACT_TARGETS.inputNav
  ) {
    dev(
      "contract.inputEnums",
      "输入枚举",
      CONTRACT_TARGETS.inputKey + "/" + CONTRACT_TARGETS.inputCursor + "/" + CONTRACT_TARGETS.inputNav,
      members.counts.input.key + "/" + members.counts.input.cursor + "/" + members.counts.input.nav,
      "契约 §1.3 写 164+8+12。",
    );
  }
  if (members.counts.pitfalls !== CONTRACT_TARGETS.pitfalls) {
    dev("contract.pitfalls", "官方坑", CONTRACT_TARGETS.pitfalls, members.counts.pitfalls, "契约 §1.3 写 14。");
  }

  const NOTES = [
    "事件按 client-api.json 每类 events 逐条展开：key/navigation 在 12 个类上都有声明（各 12 条），cursor 只在 ClientUIPresetButtonControl / ClientUICursorEventAreaControl 声明（2 条）；字段/方法按 §1.1 只放在声明类。",
    "C-SCRIPT-VAR-MULTI 未被任何 case 引用：Script:GetParam 用测试床单变量 probe_text 覆盖（B 档，不 skip）；多变量 f7/f8 排列留 M4.5 后续差分。台账 neededBy 把 GetParam 列进 C-SCRIPT-VAR-MULTI，但该能力标题是「多脚本变量」，建议 Lead 注明仅多变量需要。",
    "C-CONTROLLER：SetControllerFocus/GetControllerFocus 按「无设备也可脚本测」归 B 档（未声明 pre C-CONTROLLER）；导航事件与摇杆归 D 档并 pre C-CONTROLLER，报告缺口归因到设备。",
    "C-CURSOR：光标事件与 SimulateCursorClick 可用脚本模拟，归 B 档（pre C-CURSOR）；真机仍建议人工抽验真实鼠标路径。",
    "C-CONTROL-CREATE / C-AUDIO 为 supported，不计入缺口；C-TEMPLATE/C-SERVER-SIGNAL/C-GLOBAL-VAR 为 partial，按台账在报告中列为缺口。",
    "本矩阵的 .write 只覆盖 12 控件类中 access=读写 的字段（77 条）；7 个类库的字段只出读 case（Script.enabled 虽是读写，也不出 Script.field.enabled.write，按契约 §1.3 的控件段口径）。",
    "契约 §1.3 的 88 字段 / 27 事件 / 73 类库成员与 client-api.json 现版（90/26/70）不一致；本生成器只按数据展开，未改契约、未补造 API 名。",
  ];

  const coverageGaps = {
    capabilityGaps: [],
    unreferencedCapabilities: [],
    contractDeviations,
    notes: NOTES,
  };

  if (capDoc && Array.isArray(capDoc.capabilities)) {
    const refs = new Map();
    for (const c of cases) {
      for (const id of c.pre) {
        if (!refs.has(id)) refs.set(id, []);
        refs.get(id).push(c.id);
      }
    }
    coverageGaps.capabilityGaps = capDoc.capabilities
      .filter((cap) => refs.has(cap.id) && cap.status !== "supported")
      .map((cap) => ({
        id: cap.id,
        title: cap.title,
        status: cap.status,
        caseCount: refs.get(cap.id).length,
        cases: refs.get(cap.id),
      }));
    coverageGaps.unreferencedCapabilities = capDoc.capabilities
      .filter((cap) => !refs.has(cap.id))
      .map((cap) => ({ id: cap.id, title: cap.title, status: cap.status }));
  }

  return {
    schemaVersion: 1,
    contract: CONTRACT_REL,
    source: {
      api: API_REL,
      apiSchemaVersion: api.schemaVersion,
      apiRevision: api.revision,
      revisedAt: api.revisedAt,
      doc: (api.source && api.source.clientApiDocId) || "mhtakr07vej4",
      capabilities: CAP_REL,
    },
    counts,
    byKind,
    byTier,
    byOwner,
    coverageGaps,
    cases,
  };
}

// ---------------------------------------------------------------------------
// Markdown 渲染（纯函数）
// ---------------------------------------------------------------------------
const KIND_LABELS = {
  enum: "枚举值",
  "field-read": "控件字段读",
  "field-write": "控件字段写",
  method: "控件方法",
  event: "控件事件",
  inherit: "继承",
  game: "game 方法",
  "class-member": "类库成员",
  tweenable: "可补间字段",
  lifecycle: "生命周期",
  "input-enum": "输入枚举",
  pitfall: "官方坑",
};

function mdCell(value) {
  return String(value === undefined || value === null ? "" : value)
    .replace(/\|/g, "\\|")
    .replace(/[\r\n]+/g, " ")
    .trim();
}

function kindLabel(kind) {
  return (KIND_LABELS[kind] || kind) + "（" + kind + "）";
}

export function renderMarkdown(coverage) {
  const counts = coverage.counts;
  const byKind = coverage.byKind;
  const byTier = coverage.byTier;
  const byOwner = coverage.byOwner;
  const gaps = coverage.coverageGaps;
  const cases = coverage.cases;
  const source = coverage.source;
  const lines = [];
  const add = (...xs) => lines.push(...xs);

  add("# QAX 官方 API 覆盖矩阵（M4.5）", "");
  add("> 生成物，勿手改：node qianxing/lua/tests/api-coverage.mjs 从 qianxing/knowledge/client-api.json + qianxing/lua/tests/api-capabilities.json 生成。", "");

  add("## 0. 运行信息", "");
  add("| 项 | 值 |", "| --- | --- |");
  add("| 契约 | " + mdCell(source.contract || coverage.contract) + " |");
  add("| API 源 | " + mdCell(source.api) + "（schema " + source.apiSchemaVersion + " / revision " + source.apiRevision + " / " + source.revisedAt + "） |");
  add("| 官方文档 | " + mdCell(source.doc) + " |");
  add("| 能力台账 | " + mdCell(source.capabilities) + " |");
  add("| case 总数 | **" + counts.total + "** |");
  add("| status | 生成时全部 pending，由 api-report 回填 |", "");

  add("## 1. 总表（按 kind）", "");
  add("| kind | 成员口径 | case 数 |", "| --- | --- | ---: |");
  const kindMembers = {
    enum: counts.enums + " 枚举 / " + counts.enumValues + " 值",
    "field-read": counts.controlFields + " 字段（12 类，只在声明类）",
    "field-write": counts.controlFieldWrites + " 个读写字段",
    method: counts.controlMethods + " 控件方法",
    event: counts.controlEvents + " 事件（key/navigation/cursor）",
    inherit: counts.inherit + " 个具体类",
    game: counts.gameMethods + " 方法",
    "class-member": counts.classes + " 类库 / " + counts.classMembers + " 成员（" + counts.classFields + " 字段 + " + counts.classMethods + " 方法）",
    tweenable: counts.tweenable + " 个可补间属性",
    lifecycle: counts.lifecycle + " 个相位",
    "input-enum": counts.inputEnums.key + " + " + counts.inputEnums.cursor + " + " + counts.inputEnums.nav + " = " + counts.inputEnums.total,
    pitfall: counts.pitfalls + " 条",
  };
  for (const kind of KINDS) {
    if (!byKind[kind]) continue;
    add("| " + kindLabel(kind) + " | " + mdCell(kindMembers[kind]) + " | " + byKind[kind] + " |");
  }
  add("| **合计** |  | **" + counts.total + "** |", "");

  add("## 2. 按 tier", "");
  add("| tier | 含义 | case 数 |", "| --- | --- | ---: |");
  for (const tier of TIERS) {
    if (!byTier[tier]) continue;
    add("| " + tier + " | " + mdCell(TIER_LABELS[tier]) + " | " + byTier[tier] + " |");
  }
  add("", "> tier 判据：A=纯脚本；B=测试床控件/属性；C=模板/文本表/动效/音频/服务端信号/全局变量；D=人/设备；E=试玩内不可测。", "");

  add("## 3. 按 owner 分组", "");
  add("| owner | 合计 | kind 分布 |", "| --- | ---: | --- |");
  const owners = Object.keys(byOwner).sort();
  const casesByOwner = new Map();
  for (const c of cases) {
    if (!casesByOwner.has(c.owner)) casesByOwner.set(c.owner, []);
    casesByOwner.get(c.owner).push(c);
  }
  for (const owner of owners) {
    const list = casesByOwner.get(owner) || [];
    const perKind = {};
    for (const c of list) perKind[c.kind] = (perKind[c.kind] || 0) + 1;
    const dist = KINDS.filter((k) => perKind[k])
      .map((k) => k + " " + perKind[k])
      .join(" · ");
    add("| " + mdCell(owner) + " | " + byOwner[owner] + " | " + mdCell(dist) + " |");
  }
  add("");

  add("## 4. 覆盖缺口说明", "");

  add("### 4.1 契约计数与 client-api.json 现版的偏差（未擅自改契约）", "");
  if (gaps.contractDeviations.length === 0) {
    add("无：全部契约计数与数据一致。", "");
  } else {
    add("| id | 范围 | 契约 | 实际 | 差 | 说明 |", "| --- | --- | ---: | ---: | ---: | --- |");
    for (const d of gaps.contractDeviations) {
      add(
        "| " +
          mdCell(d.id) +
          " | " +
          mdCell(d.scope) +
          " | " +
          mdCell(d.expected) +
          " | " +
          mdCell(d.actual) +
          " | " +
          (d.delta > 0 ? "+" : "") +
          d.delta +
          " | " +
          mdCell(d.detail) +
          " |",
      );
    }
    add("");
  }

  add("### 4.2 前提能力缺口（missing/partial 且被 case 引用）", "");
  if (gaps.capabilityGaps.length === 0) {
    add("无（或生成时未传入能力台账）。", "");
  } else {
    add("| 能力 id | 状态 | 标题 | case 数 | 样例 case |", "| --- | --- | --- | ---: | --- |");
    for (const g of gaps.capabilityGaps) {
      const sample = g.cases.slice(0, 5).join(", ") + (g.cases.length > 5 ? " … (+" + (g.cases.length - 5) + ")" : "");
      add("| " + mdCell(g.id) + " | " + mdCell(g.status) + " | " + mdCell(g.title) + " | " + g.caseCount + " | " + mdCell(sample) + " |");
    }
    add("");
    add("> 运行到这些 case 时必须输出 skip=1 reason=cap:<id>（或真机补齐后改 supported），不得写 PASS。", "");
  }

  add("### 4.3 未被任何 case 引用的能力", "");
  if (gaps.unreferencedCapabilities.length === 0) {
    add("无（或生成时未传入能力台账）。", "");
  } else {
    add("| 能力 id | 状态 | 标题 |", "| --- | --- | --- |");
    for (const g of gaps.unreferencedCapabilities) {
      add("| " + mdCell(g.id) + " | " + mdCell(g.status) + " | " + mdCell(g.title) + " |");
    }
    add("");
  }

  add("### 4.4 判据与口径", "");
  for (const note of gaps.notes) add("- " + note);
  add("");
  add("> 覆盖口径：只有「矩阵成员已出现且 pass=1」算覆盖；未出现 = coverage-gap，不等于 skip。", "");

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function main() {
  const api = readJson(API_PATH);
  const capabilities = fs.existsSync(CAP_PATH) ? readJson(CAP_PATH) : null;
  const coverage = buildCoverage(api, capabilities);
  const jsonText = JSON.stringify(coverage, null, 2) + "\n";
  const mdText = renderMarkdown(coverage);

  if (process.argv.includes("--check")) {
    const problems = [];
    if (!fs.existsSync(OUT_JSON)) problems.push("缺少 " + OUT_JSON);
    else if (fs.readFileSync(OUT_JSON, "utf8") !== jsonText) problems.push("api-coverage.json 与重新生成结果不一致");
    if (!fs.existsSync(OUT_MD)) problems.push("缺少 " + OUT_MD);
    else if (fs.readFileSync(OUT_MD, "utf8") !== mdText) problems.push("api-coverage.md 与重新生成结果不一致");
    if (problems.length) {
      console.error("[api-coverage] check failed: " + problems.join("; "));
      process.exitCode = 1;
      return;
    }
    console.log("[api-coverage] check ok: " + coverage.counts.total + " cases");
    return;
  }

  fs.writeFileSync(OUT_JSON, jsonText);
  fs.writeFileSync(OUT_MD, mdText);
  console.log("[api-coverage] wrote " + path.relative(ROOT, OUT_JSON) + " + " + path.relative(ROOT, OUT_MD) + ": " + coverage.counts.total + " cases");
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath && invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  main();
}

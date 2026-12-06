#!/usr/bin/env node
// qianxing/lua/tests/api-sim.mjs — QAX API 套件模拟器闸（队友 B 写域）。
//
// 契约：API-TEST-CONTRACT.md §0.3 / §5.1。
//   1) 从 H:/@home/h/miliastra-beyond-simulator/client/lua-runtime/src/index.js 导入运行时
//      （ESM 绝对路径必须 pathToFileURL；QXQY_LUA_RUNTIME 可覆盖）。
//   2) 建场景：容器根 + 11 类控件 children + registerTemplate。
//   3) mountScript(api-suite.lua)；按 60fps 步进；固定计划注入按键/光标。
//   4) 解析 [qax-test] → report.json / report.md；有 FAIL 退出码 1。
//
// 模拟器只证明脚本自洽，不证明引擎；真机结论必须来自 .gia 的 f23 日志。

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_RUNTIME = "H:/@home/h/miliastra-beyond-simulator/client/lua-runtime/src/index.js";
const DEFAULT_SUITE = path.join(HERE, "api-suite.lua");
const DEFAULT_TESTBED = path.join(HERE, "api-testbed.json");
const DEFAULT_OUT = path.join(process.cwd(), ".qax", "api-sim");

const KIND_TO_CLASS = {
  container: "ClientUIContainerControl",
  textbox: "ClientUITextBoxControl",
  textwindow: "ClientUITextWindowControl",
  image: "ClientUIImageControl",
  button: "ClientUIPresetButtonControl",
  cursor: "ClientUICursorEventAreaControl",
  grid: "ClientUIGridScrollerControl",
  keyhint: "ClientUIKeyHintControl",
  animation: "ClientUIAnimationControl",
  fullscreen: "ClientUIFullscreenAnimationControl",
  fullscreenanimation: "ClientUIFullscreenAnimationControl",
  reference: "ClientUIReferenceControl",
};

const CANONICAL_NAMES = {
  container: "t_container",
  textbox: "t_textbox",
  textwindow: "t_textwindow",
  image: "t_image",
  button: "t_button",
  cursor: "t_cursor",
  grid: "t_grid",
  keyhint: "t_keyhint",
  animation: "t_animation",
  fullscreen: "t_fullscreen",
  reference: "t_reference",
};

const KIND_ORDER = ["container", "textbox", "textwindow", "image", "button", "cursor", "grid", "keyhint", "animation", "fullscreen", "reference"];

const FALLBACK_TESTBED = {
  schemaVersion: 1,
  map: { name: "QAX API 测试台（sim fallback）", sourceMapId: 0 },
  root: { containerName: "qax_root", containerId: 0 },
  controls: KIND_ORDER.map((kind) => ({ name: CANONICAL_NAMES[kind], kind: "client-" + kind, class: KIND_TO_CLASS[kind] })),
  templates: [{ name: "tpl_textbox", kind: "client-textbox", source: "t_textbox" }],
  script: { name: "qax-api-suite", path: "default_import_file/lua/qax-api-suite.lua" },
  scriptVariables: [],
  signals: { clientToServer: ["qax_ping"], serverToClient: ["qax_pong"] },
  customVariables: [
    { scope: "Level", name: "qax_level_var", type: "int", value: 42 },
    { scope: "PlayerSelf", name: "qax_player_var", type: "int", value: 7 },
    { scope: "AvatarSelf", name: "qax_avatar_var", type: "int", value: 9 },
  ],
  audio: [50884, 50883, 50872],
};

const KNOWN_DIFFERENCES = [
  "Fengari 的 Lua 整数是 32 位；超过 2^31-1 的数值会以 float 出现（例如控件 rubric ID）。",
  "跨 VM 的 table 是复制而非引用；比较两个 Lua table 的对象同一性在模拟器里不可靠。",
  "game.GetText 在模拟器里原样返回 textMapId（不读多语言文本表）；api-sim 以 testPlay:false 运行，用例仅在此时允许 id 回退，真机试玩必须返回本地化文本。",
  "服务端节点图不参与模拟：api-sim 装了最小 serverBridge 等价物（qax_ping → qax_pong(value+1)），只证脚本链路自洽，不证真机服务端图。",
  "模拟器没有手柄导航/摇杆输入注入面；ControllerNavigationEventType 与摇杆 case 只能 SKIP（C-CONTROLLER）。",
  "Color 字段读回打包 ARGB 数字；真机可能返回 ColorValue（两者都接受，报告不据此判引擎差异）。",
  "control.id / prefabIndex 由模拟器分配；manifest 没给 prefabIndex 时模板索引为合成值，只证明脚本路径，不证明真机模板索引。",
  "模拟器没有 .gia/f23 通道；[qax-test] 由 print 进入 rt.logs，真机需从 f23 提取后跑 api-report.mjs。",
  "RefreshItems 的模板/网格行为是模拟策略（0..2000、可见范围复用），不是引擎像素级验证。",
  "模拟器 InstantiateClientUIControl 只检查模板索引存在，不限制 parent 必须是模板父节点；pitfall.dynamic-create-limit 在 sim 会 FAIL，真机才验证 parent 限制。",
  "OnDisable/OnDestroy 由 unmountScript 显式触发；真机在退出试玩/容器销毁时触发。",
];

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    if (key === "help" || key === "quiet" || key === "keep-open") {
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

function readJsonIfExists(file) {
  if (!file || !fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, "utf8");
  return { text, data: JSON.parse(text) };
}

function normalizeKind(value) {
  const kind = String(value || "").toLowerCase().replace(/^client-/, "").replace(/-/g, "");
  if (kind === "fullscreenanimation") return "fullscreen";
  return kind;
}

function kindFromClass(className) {
  for (const [kind, klass] of Object.entries(KIND_TO_CLASS)) {
    if (klass === className) return kind;
  }
  return "";
}

function buildControlSpec(kind, name, overrides = {}) {
  const spec = {
    kind,
    name,
    active: true,
    visible: true,
    sizeDeltaX: 200,
    sizeDeltaY: 80,
    ...overrides,
  };
  if (kind === "container") {
    spec.showCursor = true;
    spec.sizeDeltaX = 1600;
    spec.sizeDeltaY = 900;
  } else if (kind === "textbox") {
    spec.text = "qax";
    spec.fontSize = 20;
  } else if (kind === "textwindow") {
    spec.text = "qax";
    spec.fontSize = 20;
  } else if (kind === "image") {
    spec.imageId = 0;
    spec.imageColor = 0xffffffff;
    spec.fillAmount = 1;
  } else if (kind === "button") {
    spec.clickAudioId = 0;
    spec.raycastTarget = true;
  } else if (kind === "cursor") {
    spec.raycastTarget = true;
  } else if (kind === "grid") {
    spec.itemCount = 0;
    spec.itemPrefabIndex = 0;
    spec.layoutConstraintFixedCount = 1;
    spec.raycastTarget = true;
  } else if (kind === "keyhint") {
    spec.keyboardKeyCode = "None";
    spec.controllerKeyCode = "None";
  } else if (kind === "animation" || kind === "fullscreen") {
    spec.animationId = 0;
    spec.playSoundEffect = false;
  } else if (kind === "reference") {
    spec.referencedPrefabIndex = 0;
  }
  return spec;
}

function buildScenario(testbed) {
  const controls = Array.isArray(testbed.controls) ? testbed.controls : [];
  const byKind = new Map();
  let nextPrefab = 1000;
  for (const entry of controls) {
    const rawKind = String(entry.kind || "").toLowerCase().replace(/^client-/, "");
    const kind = normalizeKind(entry.kind || kindFromClass(entry.class));
    if (!kind || !KIND_TO_CLASS[kind]) continue;
    if (byKind.has(kind)) continue;
    const name = entry.name || CANONICAL_NAMES[kind];
    const prefabIndex = Number.isSafeInteger(Number(entry.prefabIndex)) ? Number(entry.prefabIndex) : nextPrefab++;
    byKind.set(kind, buildControlSpec(kind, name, { ...entry, prefabIndex, kind, name }));
    void rawKind;
  }
  for (const kind of KIND_ORDER) {
    if (!byKind.has(kind)) {
      byKind.set(kind, buildControlSpec(kind, CANONICAL_NAMES[kind], { prefabIndex: nextPrefab++ }));
    }
  }
  const rootName = testbed.root?.containerName || "qax_root";
  const rootSpec = buildControlSpec("container", rootName, {
    prefabIndex: testbed.root?.prefabIndex ?? 900,
    showCursor: true,
    sizeDeltaX: 1600,
    sizeDeltaY: 900,
  });
  const childSpecs = [];
  for (const kind of KIND_ORDER) {
    if (kind === "container") continue;
    const spec = byKind.get(kind);
    childSpecs.push({ ...spec, active: true, visible: true });
  }
  // 容器类：根之外再建一个 t_container 子控件，满足「11 控件 children」并让测试床有可寻址容器。
  const containerChild = { ...byKind.get("container") };
  if (containerChild.name === rootName) containerChild.name = "t_container";
  childSpecs.unshift(containerChild);
  rootSpec.children = childSpecs;

  const templates = [];
  const templateParams = {};
  let syntheticTemplates = 0;
  const templateEntries = Array.isArray(testbed.templates) ? testbed.templates : [];
  templateEntries.forEach((entry, index) => {
    const kind = normalizeKind(entry.kind || kindFromClass(entry.class));
    if (!KIND_TO_CLASS[kind]) return;
    let prefabIndex = Number(entry.prefabIndex ?? entry.index);
    if (!Number.isSafeInteger(prefabIndex) || prefabIndex <= 0) {
      prefabIndex = 900000 + index;
      syntheticTemplates += 1;
    }
    const sourceName = entry.source;
    const sourceSpec = sourceName ? byKind.get(kind) : null;
    const spec = buildControlSpec(kind, entry.name || "tpl_" + kind, {
      ...(sourceSpec ? { sizeDeltaX: sourceSpec.sizeDeltaX, sizeDeltaY: sourceSpec.sizeDeltaY } : {}),
    });
    templates.push({ name: entry.name || spec.name, prefabIndex, kind, spec });
    templateParams["tpl_" + (entry.name || spec.name)] = prefabIndex;
    templateParams[entry.name || spec.name] = prefabIndex;
  });

  const params = { ...templateParams };
  for (const variable of testbed.scriptVariables || []) {
    if (!variable || !variable.name) continue;
    const control = rootSpec.children.find((child) => child.name === variable.control);
    if (control) params[variable.name] = control.prefabIndex;
    else if (Number.isSafeInteger(Number(variable.prefabIndex))) params[variable.name] = Number(variable.prefabIndex);
  }
  return { rootSpec, templates, templateParams, params, syntheticTemplates, rootName };
}

function parseLine(line, time) {
  const caseMatch = /^\[qax-test\] case=(\S+) (pass=1|pass=0|skip=1)(.*)$/.exec(line);
  if (caseMatch) {
    const rest = caseMatch[3] || "";
    const expect = /expect=(\S*)/.exec(rest);
    const actual = /actual=(\S*)/.exec(rest);
    const err = /err=(.*)$/.exec(rest);
    const reason = /reason=(\S*)/.exec(rest);
    return {
      type: "case",
      id: caseMatch[1],
      status: caseMatch[2] === "pass=1" ? "pass" : caseMatch[2] === "pass=0" ? "fail" : "skip",
      expect: expect ? expect[1] : "",
      actual: actual ? actual[1] : "",
      err: err ? err[1].trim() : "",
      reason: reason ? reason[1] : "",
      time,
      raw: line,
    };
  }
  const summary = /^\[qax-test\] summary total=(\d+) pass=(\d+) fail=(\d+) skip=(\d+)(?: suite=(\S+))?/.exec(line);
  if (summary) {
    return { type: "summary", total: Number(summary[1]), pass: Number(summary[2]), fail: Number(summary[3]), skip: Number(summary[4]), suite: summary[5] || "", time, raw: line };
  }
  const phase = /^\[qax-test\] phase=(\w+) ready(?: suite=(\S+))?/.exec(line);
  if (phase) return { type: "phase", phase: phase[1], suite: phase[2] || "", time, raw: line };
  const note = /^\[qax-test\] note case=(\S+) msg=(.*)$/.exec(line);
  if (note) return { type: "note", id: note[1], message: note[2], time, raw: line };
  if (line.includes("[qax-test]")) return { type: "meta", time, raw: line };
  return null;
}

function writeReport(outDir, report) {
  fs.mkdirSync(outDir, { recursive: true });
  const jsonFile = path.join(outDir, "report.json");
  const mdFile = path.join(outDir, "report.md");
  const rawFile = path.join(outDir, "raw.log");
  fs.writeFileSync(jsonFile, JSON.stringify(report, null, 2) + "\n", "utf8");
  fs.writeFileSync(rawFile, report.rawLines.join("\n") + (report.rawLines.length ? "\n" : ""), "utf8");

  const lines = [];
  lines.push("# QAX API suite · 模拟器报告");
  lines.push("");
  lines.push("- 结论：" + (report.verdict === "pass" ? "**PASS**（模拟器自洽；不是真机结论）" : "**FAIL**"));
  lines.push("- 运行时：" + report.run.runtimePath + " sha256=" + report.run.runtimeSha);
  lines.push("- 测试床：" + (report.run.testbedPath || "(builtin fallback)"));
  lines.push("- 步进：" + report.run.steps + " steps @ " + report.run.fps + "fps / " + report.run.seconds + "s");
  lines.push("- 挂载脚本：" + report.run.scripts.length + " 个");
  for (const script of report.run.scripts) {
    lines.push("  - " + path.basename(script.path) + " sha256=" + script.sha + " cases=" + (script.summary ? script.summary.total : "?") + (script.mountError ? " MOUNT-ERROR" : ""));
  }
  lines.push("- 合并 case：" + report.counts.total + " pass=" + report.counts.pass + " fail=" + report.counts.fail + " skip=" + report.counts.skip);
  lines.push("- summary：" + (report.summary.seen ? "total=" + report.summary.total + " pass=" + report.summary.pass + " fail=" + report.summary.fail + " skip=" + report.summary.skip : "**未全部出现**"));
  for (const item of report.summaries) lines.push("  - suite=" + (item.suite || "?") + " total=" + item.total + " pass=" + item.pass + " fail=" + item.fail + " skip=" + item.skip);
  lines.push("");
  if (report.failures.length > 0) {
    lines.push("## FAIL 明细");
    lines.push("");
    lines.push("| id | expect | actual | err |");
    lines.push("|---|---|---|---|");
    for (const item of report.failures) {
      lines.push("| " + item.id + " | " + (item.expect || "-") + " | " + (item.actual || "-") + " | " + (item.err || "-") + " |");
    }
    lines.push("");
  }
  if (report.skips.length > 0) {
    lines.push("## SKIP 明细");
    lines.push("");
    lines.push("| id | reason |");
    lines.push("|---|---|");
    for (const item of report.skips) lines.push("| " + item.id + " | " + (item.reason || "-") + " |");
    lines.push("");
  }
  if (report.duplicates.length > 0) {
    lines.push("## 重复 case（跨脚本 id 冲突）");
    lines.push("");
    for (const item of report.duplicates) lines.push("- " + item.id);
    lines.push("");
  }
  if (report.phases.length > 0) {
    lines.push("## 相位");
    lines.push("");
    lines.push(report.phases.map((item) => (item.suite ? item.suite + ":" : "") + item.phase + "@" + item.time.toFixed(2) + "s").join(" · "));
    lines.push("");
  }
  if (report.errors.mount.length > 0 || report.errors.lua.length > 0) {
    lines.push("## 运行时错误");
    lines.push("");
    for (const text of report.errors.mount) lines.push("- mount: " + text);
    for (const text of report.errors.lua) lines.push("- lua: " + text);
    lines.push("");
  }
  lines.push("## 模拟器已知差异");
  lines.push("");
  for (const text of KNOWN_DIFFERENCES) lines.push("- " + text);
  lines.push("");
  fs.writeFileSync(mdFile, lines.join("\n"), "utf8");
  return { jsonFile, mdFile, rawFile };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("usage: node api-sim.mjs [--suite f[,f2]] [--suite-behavior f[,f2]] [--testbed f] [--out dir] [--seconds 3] [--fps 60] [--runtime f] [--quiet]");
    return 0;
  }
  const primary = path.resolve(args.suite || DEFAULT_SUITE);
  if (!fs.existsSync(primary)) throw new Error("suite 不存在: " + primary + "（先跑 node qianxing/lua/tests/api-suite.mjs）");
  let behaviorPaths = [];
  if (args["suite-behavior"]) {
    behaviorPaths = String(args["suite-behavior"]).split(",").map((item) => path.resolve(item.trim())).filter(Boolean);
  } else {
    const dir = path.dirname(primary);
    behaviorPaths = fs.readdirSync(dir)
      .filter((name) => /^api-suite-behavior\d*\.lua$/.test(name))
      .sort((a, b) => (Number((a.match(/(\d+)\.lua$/) || [])[1] || 1)) - (Number((b.match(/(\d+)\.lua$/) || [])[1] || 1)))
      .map((name) => path.join(dir, name));
  }
  const suitePaths = [primary, ...behaviorPaths];
  for (const suitePath of suitePaths) {
    if (!fs.existsSync(suitePath)) throw new Error("suite 不存在: " + suitePath);
  }
  const testbedPath = path.resolve(args.testbed || DEFAULT_TESTBED);
  const outDir = path.resolve(args.out || DEFAULT_OUT);
  const seconds = Number(args.seconds ?? 3);
  const fps = Number(args.fps ?? 60);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("--seconds must be > 0");
  if (!Number.isFinite(fps) || fps <= 0) throw new Error("--fps must be > 0");

  const suiteInfos = suitePaths.map((suitePath, index) => {
    const source = fs.readFileSync(suitePath, "utf8");
    return {
      path: suitePath,
      source,
      sha: sha256(source),
      index,
      name: index === 0 ? "auto" : index === 1 ? "behavior" : "behavior" + index,
      summary: null,
      mountError: null,
    };
  });
  const testbedRead = readJsonIfExists(testbedPath);
  const testbed = testbedRead ? { ...FALLBACK_TESTBED, ...testbedRead.data } : FALLBACK_TESTBED;

  const runtimePath = path.resolve(args.runtime || process.env.QXQY_LUA_RUNTIME || DEFAULT_RUNTIME);
  if (!fs.existsSync(runtimePath)) throw new Error("模拟器运行时不存在: " + runtimePath + "（QXQY_LUA_RUNTIME 可覆盖）");
  const runtime = await import(pathToFileURL(runtimePath).href);

  const scenario = buildScenario(testbed);
  const rt = runtime.createRuntime({
    canvasWidth: 1600,
    canvasHeight: 900,
    device: "KeyboardAndMouse",
    language: "LanguageChs",
    stageMode: "Classic",
    // 模拟器 = 非试玩环境：GetText 原样返回 textMapId（已知差异），只在 IsTestPlay=false 时
    // 允许用例回退；真机试玩 IsTestPlay=true，GetText 必须返回本地化文本本身。
    testPlay: false,
    canSelectImageType: () => true,
    audioDuration: () => 1,
  });
  // 服务端节点图模拟：真机里 qax_ping 由服务端图 onSignal → sendSignalToClientScript(qax_pong, +1) 回环；
  // 模拟器没有服务端，这里装上最小 serverBridge 等价物（只在模拟器生效，不掩盖真机行为）。
  rt.serverBridge = {
    receiveFromClient(name, packed) {
      if (name !== "qax_ping") return;
      const first = Array.isArray(packed) && packed.length > 0 ? packed[0] : null;
      const value = first && typeof first.value === "number" ? first.value : null;
      if (value === null) return;
      rt.sendClientSignal("qax_pong", [value + 1]);
    },
  };
  // 全局自定义变量（Level/PlayerSelf/AvatarSelf）：manifest 声明 → 注入模拟器 serverVars，
  // 否则 GetGlobalCustomVariableValue 只能 skip；真机值由地图内模板声明提供，与这里同源。
  for (const variable of testbed.customVariables || []) {
    if (variable && variable.name && variable.scope) rt.setVar(variable.scope, variable.name, variable.value);
  }
  const root = rt.addRoot(scenario.rootSpec);
  for (const child of root.children) {
    if (typeof child.SetControllerNavigation === "function") {
      for (const dir of ["Up", "Down", "Left", "Right"]) child.SetControllerNavigation(dir, "None", null);
    }
  }
  for (const template of scenario.templates) rt.registerTemplate(template.prefabIndex, template.spec);

  const baseScriptPath = testbed.script?.path || "default_import_file/lua/qax-api-suite.lua";
  const mounted = [];
  const mountErrors = [];
  for (const info of suiteInfos) {
    const mountPath = info.index === 0 ? baseScriptPath : baseScriptPath.replace(/\.lua$/i, "") + "-" + info.name + ".lua";
    try {
      const rec = rt.mountScript({
        path: mountPath,
        source: info.source,
        control: root,
        params: scenario.params,
        scriptMappingId: 1073741825 + info.index,
      });
      mounted.push({ info, rec });
    } catch (error) {
      info.mountError = error && error.message ? error.message : String(error);
      mountErrors.push(path.basename(info.path) + ": " + info.mountError);
    }
  }

  const inputControl = root.children.find((child) => child.name === CANONICAL_NAMES.cursor) || root.children.find((child) => child.kind === "cursor");
  const inputPlan = [
    { at: 0.35, run: () => rt.injectKey("KeyboardInteractKeyDown") },
    { at: 0.40, run: () => rt.injectKey("KeyboardInteractKeyUp") },
    { at: 0.50, run: () => inputControl && rt.injectCursor(inputControl, "CursorDown", { x: 120, y: 90 }) },
    { at: 0.52, run: () => inputControl && rt.injectCursor(inputControl, "CursorUp", { x: 120, y: 90 }) },
    { at: 0.54, run: () => inputControl && rt.injectCursor(inputControl, "CursorClick", { x: 120, y: 90 }) },
    { at: 0.65, run: () => inputControl && rt.injectCursor(inputControl, "CursorEnter", { x: 120, y: 90 }) },
    { at: 0.68, run: () => inputControl && rt.injectCursor(inputControl, "CursorExit", { x: 120, y: 90 }) },
  ];
  const dt = 1 / fps;
  const steps = Math.max(1, Math.round(seconds * fps));
  const startedAt = new Date();
  const startClock = Date.now();
  let planned = 0;
  try {
    for (let step = 1; step <= steps; step += 1) {
      rt.step(dt);
      const elapsed = step * dt;
      while (planned < inputPlan.length && elapsed + 1e-9 >= inputPlan[planned].at) {
        try {
          inputPlan[planned].run();
        } catch (error) {
          rt.log("lua-error", "input-plan: " + (error && error.message ? error.message : String(error)));
        }
        planned += 1;
      }
    }
  } finally {
    for (const item of [...mounted].reverse()) {
      if (item.rec && item.rec.alive) {
        try {
          rt.unmountScript(item.rec);
        } catch (error) {
          rt.log("lua-error", "unmount " + item.info.name + ": " + (error && error.message ? error.message : String(error)));
        }
      }
    }
  }
  const wallMs = Date.now() - startClock;

  const logs = Array.isArray(rt.logs) ? rt.logs : [];
  const rawLines = [];
  const parsed = [];
  const seen = new Set();
  const duplicates = [];
  for (const entry of logs) {
    const text = String(entry.text ?? "");
    for (const line of text.split(/\r?\n/)) {
      if (!line.includes("[qax-test]")) continue;
      rawLines.push(line);
      const node = parseLine(line, Number(entry.time ?? 0));
      if (!node) continue;
      if (node.type === "case") {
        if (seen.has(node.id)) duplicates.push({ id: node.id, raw: line });
        else {
          seen.add(node.id);
          parsed.push(node);
        }
      } else {
        parsed.push(node);
      }
    }
  }
  const cases = parsed.filter((node) => node.type === "case");
  const summaries = parsed.filter((node) => node.type === "summary");
  const phases = parsed.filter((node) => node.type === "phase");
  const notes = parsed.filter((node) => node.type === "note");
  const failures = cases.filter((node) => node.status === "fail");
  const skips = cases.filter((node) => node.status === "skip");
  const counts = {
    total: cases.length,
    pass: cases.filter((node) => node.status === "pass").length,
    fail: failures.length,
    skip: skips.length,
  };
  for (const info of suiteInfos) {
    info.summary = summaries.find((node) => node.suite === info.name) || null;
  }
  const aggregate = { seen: summaries.length > 0, total: 0, pass: 0, fail: 0, skip: 0, raw: "" };
  for (const node of summaries) {
    aggregate.total += node.total;
    aggregate.pass += node.pass;
    aggregate.fail += node.fail;
    aggregate.skip += node.skip;
  }
  const luaErrors = logs
    .filter((entry) => entry.level === "error" || entry.level === "lua-error" || String(entry.text || "").startsWith("lua-error"))
    .map((entry) => String(entry.text ?? ""));
  const allMountedSummary = mounted.every((item) => Boolean(item.info.summary));
  const verdict = mountErrors.length === 0
    && duplicates.length === 0
    && counts.fail === 0
    && allMountedSummary
    && aggregate.fail === 0
    && aggregate.total === counts.total
    ? "pass"
    : "fail";
  const runtimeSource = fs.readFileSync(runtimePath, "utf8");
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    verdict,
    run: {
      startedAt: startedAt.toISOString(),
      wallMs,
      seconds,
      fps,
      steps,
      device: "KeyboardAndMouse",
      canvas: { width: 1600, height: 900 },
      runtimePath,
      runtimeSha: sha256(runtimeSource),
      suitePaths,
      scripts: suiteInfos.map((info) => ({
        path: info.path,
        sha: info.sha,
        bytes: Buffer.byteLength(info.source, "utf8"),
        summary: info.summary ? { total: info.summary.total, pass: info.summary.pass, fail: info.summary.fail, skip: info.summary.skip } : null,
        mountError: info.mountError,
      })),
      testbedPath: testbedRead ? testbedPath : null,
      testbedSha: testbedRead ? sha256(testbedRead.text) : null,
      rootName: scenario.rootName,
      controls: scenario.rootSpec.children.map((child) => ({ name: child.name, kind: child.kind })),
      templates: scenario.templates.map((template) => ({ name: template.name, prefabIndex: template.prefabIndex, kind: template.kind })),
      syntheticTemplates: scenario.syntheticTemplates,
      scriptPath: baseScriptPath,
      params: scenario.params,
      inputPlan: inputPlan.map((item) => item.at),
    },
    summaries: summaries.map((node) => ({ suite: node.suite, total: node.total, pass: node.pass, fail: node.fail, skip: node.skip, raw: node.raw })),
    summary: aggregate,
    counts,
    phases,
    notes,
    failures,
    skips,
    duplicates,
    errors: { mount: mountErrors, lua: luaErrors },
    knownDifferences: KNOWN_DIFFERENCES,
    rawLines,
  };
  const files = writeReport(outDir, report);
  if (!args.quiet) {
    console.log("[qax-sim] scripts=" + suiteInfos.length + " cases=" + counts.total + " pass=" + counts.pass + " fail=" + counts.fail + " skip=" + counts.skip + " summaries=" + summaries.length + "/" + mounted.length + " verdict=" + verdict);
    console.log("[qax-sim] out=" + files.jsonFile + " md=" + files.mdFile + " raw=" + files.rawFile);
    if (failures.length > 0) {
      for (const item of failures.slice(0, 12)) console.log("[qax-sim] FAIL " + item.id + " expect=" + item.expect + " actual=" + item.actual + (item.err ? " err=" + item.err : ""));
      if (failures.length > 12) console.log("[qax-sim] ... " + (failures.length - 12) + " more FAIL (see report.json)");
    }
    if (mountErrors.length > 0) console.log("[qax-sim] mount-errors=" + mountErrors.length + " first=" + mountErrors[0]);
  }
  if (verdict !== "pass") return 1;
  return 0;
}

main().then((code) => {
  process.exitCode = code;
}).catch((error) => {
  console.error("[qax-sim] " + (error && error.stack ? error.stack : String(error)));
  process.exitCode = 2;
});

// scripts/foundation/l0-cases.mjs — L0 负例夹具（契约 docs/foundation/L0-CONTRACT.md §4.6；composition 层，供 scripts/foundation/l0.mjs 与 test 共用）
//
// 两类负例：
// - kind:"real"：变异 demo 蓝图（examples/qianxing/demo/blueprint.json）的 ui 控件 props，
//   交给 Lead 的集成命令真实 build → save → playStart → PNG → audit，由 audit 判红；
// - kind:"evidence"：变异证据包，由 qianxing/verify/perception-gate.mjs 直接判红。
//
// 纪律：变异只基于结构定位（panel.id → controls[].children[]），不覆盖整个 blueprint；
// 找不到目标 / 字段形状不符时抛明确错误，绝不返回 null 静默通过。
// 变异函数接收 applyCase 克隆后的对象，不修改调用方入参。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// 相对仓库根的 posix 路径（对外导出的确定性标识；读文件时才解析绝对路径）。
export const BASE_BLUEPRINT_PATH = "examples/qianxing/demo/blueprint.json";
export const BASE_CANVAS_ID = "pc-16-9";
export const BASE_CANVAS_WIDTH = 1600;
export const BASE_CANVAS_HEIGHT = 900;

const REPO_ROOT_URL = new URL("../../", import.meta.url);
const BASE_BLUEPRINT_URL = new URL(BASE_BLUEPRINT_PATH, REPO_ROOT_URL);

const TEXT_CONTROL_TYPES = new Set(["ClientUITextBoxControl", "ClientUITextWindowControl"]);
const INVISIBLE_TEXT_COLOR = "#FFFFFFFF"; // 不透明白：文本色 == 背景色 → text.ink 像素差 0
const OCCLUDER_ID = "l0-occluder-image";
const OCCLUDER_IMAGE_ID = 100001; // 模拟器内置白色 rect 占位图（studio/constants.js）
const OCCLUDER_COLOR = "#FFFFFFFF"; // 不透明
// §2.2 负例构造：posX = canvasWidth + 200（pc-16-9 基准）
const OFFSCREEN_X = BASE_CANVAS_WIDTH + 200;

// 契约 §1 画布尺寸的本地副本（fixtures 不 import verify/，避免跨层依赖；gate 侧以 perception-gate.mjs 为准）。
const CANVAS_SIZES = Object.freeze({
  "pc-16-9": { width: 1600, height: 900 },
  "pc-21-9": { width: 2100, height: 900 },
  "mobile-16-9": { width: 1280, height: 720 },
  "mobile-19.5-9": { width: 1560, height: 720 },
  "mobile-4-3": { width: 1280, height: 960 },
});

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function deepClone(value) {
  return structuredClone(value);
}

function findPanelIndex(blueprint, panelId, caseId) {
  const panels = isObject(blueprint) && Array.isArray(blueprint.ui) ? blueprint.ui : [];
  const index = panels.findIndex((panel) => isObject(panel) && panel.id === panelId);
  if (index < 0) {
    throw new Error(
      caseId + "：基础蓝图的 ui[] 里找不到面板 " + panelId + "（" + BASE_BLUEPRINT_PATH + " 结构可能变了）"
    );
  }
  return index;
}

// 定位控件，并返回它所在的兄弟数组与下标（遮挡负例需要"插在它前面"）。
function locateControl(blueprint, { panelId, controlId, caseId }) {
  const panel = blueprint.ui[findPanelIndex(blueprint, panelId, caseId)];
  const search = (controls) => {
    for (let index = 0; index < controls.length; index += 1) {
      const control = controls[index];
      if (!isObject(control)) continue;
      if (control.id === controlId) {
        return { panel, control, siblings: controls, index };
      }
      const children = Array.isArray(control.children) ? control.children : [];
      const hit = search(children);
      if (hit) return hit;
    }
    return null;
  };
  const hit = search(Array.isArray(panel.controls) ? panel.controls : []);
  if (!hit) {
    throw new Error(
      caseId + "：在面板 " + panelId + " 的控件树里找不到控件 " + controlId + "（" + BASE_BLUEPRINT_PATH + " 结构可能变了）"
    );
  }
  return hit;
}

// 真实负例都基于"有非空文本的文本控件"构造；没有它就构造不出可观察的感知红。
function locateTextField(blueprint, { caseId, panelId = "hud", controlId = "score-text" }) {
  const located = locateControl(blueprint, { panelId, controlId, caseId });
  const { control } = located;
  if (!TEXT_CONTROL_TYPES.has(control.type)) {
    throw new Error(
      caseId + "：目标控件 " + controlId + " 不是文本控件（type=" + String(control.type) + "），无法构造文本感知负例"
    );
  }
  if (!isObject(control.props)) {
    throw new Error(caseId + "：目标控件 " + controlId + " 缺少 props 对象，无法构造负例");
  }
  if (typeof control.props.text !== "string" || control.props.text.length === 0) {
    throw new Error(caseId + "：目标控件 " + controlId + " 的 props.text 为空，无法构造发射文本的负例");
  }
  return located;
}

function requireEvidenceObject(evidence, caseId) {
  if (!isObject(evidence)) {
    throw new Error(caseId + "：evidence 必须是对象（先跑一次正例拿契约 §3 证据包）");
  }
  return evidence;
}

function requirePlay(evidence, caseId) {
  requireEvidenceObject(evidence, caseId);
  if (!isObject(evidence.play)) {
    throw new Error(caseId + "：evidence.play 缺失，无法构造证据负例（先跑一次 playStart 拿到 play 段）");
  }
  return evidence.play;
}

function requireSave(evidence, caseId) {
  requireEvidenceObject(evidence, caseId);
  if (!isObject(evidence.save)) {
    throw new Error(caseId + "：evidence.save 缺失，无法构造 save 新鲜度负例");
  }
  return evidence.save;
}

function luaMtimesOf(evidence) {
  const source = isObject(evidence?.source) ? evidence.source : {};
  const times = [];
  for (const value of Array.isArray(source.luaMtimes) ? source.luaMtimes : []) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) times.push(value);
  }
  if (times.length === 0 && typeof source.luaLatestMtimeMs === "number" && Number.isFinite(source.luaLatestMtimeMs)) {
    times.push(source.luaLatestMtimeMs);
  }
  return times;
}

function findCanvasSize(canvasId) {
  return Object.prototype.hasOwnProperty.call(CANVAS_SIZES, canvasId) ? CANVAS_SIZES[canvasId] : null;
}

// ---------------------------------------------------------------------------
// 负例矩阵
// ---------------------------------------------------------------------------
export const L0_CASES = [
  // ---- 真实负例：蓝图变异 → 真实构建渲染 → audit 判红（§2.2） ----
  {
    id: "neg-low-box",
    kind: "real",
    description: "文本框 height=18 / fontSize=18（height < 1.5×fontSize）→ text.fits 拟合失败（FN-001 低框高）",
    expect: { audit: ["text.fits"] },
    mutateBlueprint(blueprint) {
      const { control } = locateTextField(blueprint, { caseId: "neg-low-box" });
      const props = control.props;
      const width = isObject(props.size) && typeof props.size.x === "number" ? props.size.x : 360;
      props.size = { x: width, y: 18 };
      props.fontSize = 18;
      return blueprint;
    },
  },
  {
    id: "neg-invisible-text",
    kind: "real",
    description: "文本框 fontColor == bgColor 且关闭描边 → text.ink 矩形内像素与背景色差异为 0（文本不可见）",
    expect: { audit: ["text.ink"] },
    mutateBlueprint(blueprint) {
      const { control } = locateTextField(blueprint, { caseId: "neg-invisible-text" });
      const props = control.props;
      props.fontColor = INVISIBLE_TEXT_COLOR;
      props.bgColor = INVISIBLE_TEXT_COLOR;
      // 模拟器默认 enableOutline=true，描边像素会留下色差；必须显式关掉才真的不可见。
      props.enableOutline = false;
      return blueprint;
    },
  },
  {
    id: "neg-offscreen",
    kind: "real",
    description: "文本框 x 移到画布右侧外（pc-16-9 的 canvasWidth+200=1800）→ layout.bounds AABB 与画布交集为 0",
    expect: { audit: ["layout.bounds"] },
    mutateBlueprint(blueprint) {
      const { control } = locateTextField(blueprint, { caseId: "neg-offscreen" });
      const props = control.props;
      const position = isObject(props.position) ? props.position : {};
      const y = typeof position.y === "number" && Number.isFinite(position.y) ? position.y : 0;
      props.position = { x: OFFSCREEN_X, y };
      return blueprint;
    },
  },
  {
    id: "neg-occluded",
    kind: "real",
    description: "文本控件前一个兄弟位插入同尺寸不透明 image（先出现的兄弟盖住后面的兄弟）→ layout.occlusion 覆盖≥95%",
    expect: { audit: ["layout.occlusion"] },
    mutateBlueprint(blueprint) {
      const located = locateTextField(blueprint, { caseId: "neg-occluded" });
      const { control, siblings, index } = located;
      const props = control.props;
      if (!isObject(props.position) || !isObject(props.size)) {
        throw new Error("neg-occluded：目标文本框缺少 position/size，无法构造同尺寸遮挡图");
      }
      if (siblings.some((sibling) => isObject(sibling) && sibling.id === OCCLUDER_ID)) {
        throw new Error("neg-occluded：控件树里已存在 " + OCCLUDER_ID + "，夹具重复应用");
      }
      const occluder = {
        id: OCCLUDER_ID,
        name: "L0 遮挡负例图",
        type: "ClientUIImageControl",
        props: {
          position: { x: props.position.x, y: props.position.y },
          size: { x: props.size.x, y: props.size.y },
          imageId: OCCLUDER_IMAGE_ID,
          imageColor: OCCLUDER_COLOR,
        },
      };
      // 插在文本前一个兄弟位：同级先出现者渲染在上层（§1 z 语义）。
      siblings.splice(index, 0, occluder);
      return blueprint;
    },
  },

  // ---- 证据负例：证据包变异 → gate 直接判红（§2.1，每个 code 至少一条） ----
  {
    id: "neg-no-shot",
    kind: "evidence",
    description: "删掉 screenshot 段 → E_NO_SCREENSHOT",
    expect: { gate: ["E_NO_SCREENSHOT"] },
    mutateEvidence(evidence) {
      requireEvidenceObject(evidence, "neg-no-shot");
      delete evidence.screenshot;
    },
  },
  {
    id: "neg-shot-invalid",
    kind: "evidence",
    description: "截图被换成 1×1 PNG → 宽高与画布 1600×900 不符 → E_SCREENSHOT_INVALID",
    expect: { gate: ["E_SCREENSHOT_INVALID"] },
    mutateEvidence(evidence) {
      requireEvidenceObject(evidence, "neg-shot-invalid");
      if (!isObject(evidence.screenshot)) {
        throw new Error("neg-shot-invalid：evidence.screenshot 缺失，先跑正例拿到截图段");
      }
      evidence.screenshot = { ...evidence.screenshot, width: 1, height: 1, bytes: 68 };
    },
  },
  {
    id: "neg-no-log",
    kind: "evidence",
    description: "清空客户端日志（logs.total=0, tail=[], text=\"\"）→ E_NO_CLIENT_LOG",
    expect: { gate: ["E_NO_CLIENT_LOG"] },
    mutateEvidence(evidence) {
      const play = requirePlay(evidence, "neg-no-log");
      play.logs = { total: 0, tail: [], text: "" };
    },
  },
  {
    id: "neg-marker-missing",
    kind: "evidence",
    description: "日志仍有条数但没有 [qax] module=bind（Lua 没跑到 OnStart / 没做控件绑定）→ E_LOG_MARKER_MISSING",
    expect: { gate: ["E_LOG_MARKER_MISSING"] },
    mutateEvidence(evidence) {
      const play = requirePlay(evidence, "neg-marker-missing");
      const logs = isObject(play.logs) ? play.logs : {};
      const total = typeof logs.total === "number" && Number.isFinite(logs.total) && logs.total > 0 ? logs.total : 40;
      play.logs = { total, tail: [], text: "[qax] module=hud op=start ok=1" };
    },
  },
  {
    id: "neg-play-not-started",
    kind: "evidence",
    description: "play.started=false / running=false → E_PLAY_NOT_STARTED",
    expect: { gate: ["E_PLAY_NOT_STARTED"] },
    mutateEvidence(evidence) {
      const play = requirePlay(evidence, "neg-play-not-started");
      play.started = false;
      play.running = false;
    },
  },
  {
    id: "neg-build-failed",
    kind: "evidence",
    description: "build.ok=false（编译失败）→ E_BUILD_FAILED",
    expect: { gate: ["E_BUILD_FAILED"] },
    mutateEvidence(evidence) {
      requireEvidenceObject(evidence, "neg-build-failed");
      if (!isObject(evidence.build)) {
        throw new Error("neg-build-failed：evidence.build 缺失，先跑正例拿到 build 段");
      }
      evidence.build = { ...evidence.build, ok: false, reason: "compile failed (neg-build-failed fixture)" };
    },
  },
  {
    id: "neg-no-host-commit",
    kind: "evidence",
    description: "删掉 hostCommit → E_NO_HOST_COMMIT",
    expect: { gate: ["E_NO_HOST_COMMIT"] },
    mutateEvidence(evidence) {
      requireEvidenceObject(evidence, "neg-no-host-commit");
      delete evidence.hostCommit;
    },
  },
  {
    id: "neg-no-audit",
    kind: "evidence",
    description: "删掉 audit 段 → E_NO_AUDIT",
    expect: { gate: ["E_NO_AUDIT"] },
    mutateEvidence(evidence) {
      requireEvidenceObject(evidence, "neg-no-audit");
      delete evidence.audit;
    },
  },
  {
    id: "neg-audit-failed",
    kind: "evidence",
    description: "注入一条 status=fail 的 text.fits check 且 audit.ok=false → E_AUDIT_FAILED",
    expect: { gate: ["E_AUDIT_FAILED"] },
    mutateEvidence(evidence) {
      requireEvidenceObject(evidence, "neg-audit-failed");
      if (!isObject(evidence.audit)) {
        throw new Error("neg-audit-failed：evidence.audit 缺失，先跑正例拿到 audit 段");
      }
      const checks = Array.isArray(evidence.audit.checks) ? evidence.audit.checks.slice() : [];
      checks.push({ id: "text.fits", status: "fail", detail: "requiredHeight 30.1 > height 18（fixture）" });
      evidence.audit = { ...evidence.audit, ok: false, checks };
    },
  },
  {
    id: "neg-stale-save",
    kind: "evidence",
    description: "save.mtimeMs 改到早于最晚 Lua 源文件 → E_SAVE_STALE（改完 Lua 没重跑=测旧代码）",
    expect: { gate: ["E_SAVE_STALE"] },
    mutateEvidence(evidence) {
      const save = requireSave(evidence, "neg-stale-save");
      const luaTimes = luaMtimesOf(evidence);
      if (luaTimes.length === 0) {
        throw new Error("neg-stale-save：证据缺少 source.luaMtimes / luaLatestMtimeMs，无法构造 save 过期");
      }
      const luaLatest = Math.max(...luaTimes);
      if (typeof save.mtimeMs !== "number" || !Number.isFinite(save.mtimeMs)) {
        throw new Error("neg-stale-save：证据缺少 save.mtimeMs，无法构造 save 过期");
      }
      save.mtimeMs = luaLatest - 60000;
    },
  },
  {
    id: "neg-canvas-mismatch",
    kind: "evidence",
    description: "请求画布与快照/截图 canvasId 不一致（env 请求 A，play/截图换成另一档）→ E_CANVAS_MISMATCH",
    expect: { gate: ["E_CANVAS_MISMATCH"] },
    mutateEvidence(evidence) {
      const play = requirePlay(evidence, "neg-canvas-mismatch");
      requireEvidenceObject(evidence, "neg-canvas-mismatch");
      if (!isObject(evidence.screenshot)) {
        throw new Error("neg-canvas-mismatch：evidence.screenshot 缺失，先跑正例拿到截图段");
      }
      const requested =
        isObject(evidence.env) && typeof evidence.env.canvasId === "string" && evidence.env.canvasId.length > 0
          ? evidence.env.canvasId
          : BASE_CANVAS_ID;
      const otherCanvasId = requested === "pc-21-9" ? "pc-16-9" : "pc-21-9";
      const size = findCanvasSize(otherCanvasId);
      play.canvasId = otherCanvasId;
      play.width = size.width;
      play.height = size.height;
      evidence.screenshot = { ...evidence.screenshot, width: size.width, height: size.height };
    },
  },
];

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
export function loadBaseBlueprint() {
  const file = fileURLToPath(BASE_BLUEPRINT_URL);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error("读取基础蓝图失败：" + BASE_BLUEPRINT_PATH + "（" + error.message + "）");
  }
  if (!isObject(parsed) || !Array.isArray(parsed.ui) || parsed.ui.length === 0) {
    throw new Error("基础蓝图缺少 ui[] 面板：" + BASE_BLUEPRINT_PATH);
  }
  return parsed;
}

/**
 * 应用负例：深拷贝入参 → 只变异对应一侧（real 改 blueprint / evidence 改 evidence）→ 返回新对象。
 * @param {string} caseId L0_CASES[].id
 * @param {{blueprint?:object, evidence?:object}} fixtures
 * @returns {{blueprint:object|undefined, evidence:object|undefined}}
 */
export function applyCase(caseId, fixtures = {}) {
  const entry = L0_CASES.find((item) => item.id === caseId);
  if (!entry) {
    throw new Error("未知负例 case：" + String(caseId) + "（可用：" + L0_CASES.map((item) => item.id).join(", ") + "）");
  }
  const input = isObject(fixtures) ? fixtures : {};
  const out = {
    blueprint: input.blueprint === undefined ? undefined : deepClone(input.blueprint),
    evidence: input.evidence === undefined ? undefined : deepClone(input.evidence),
  };
  if (entry.kind === "real") {
    if (out.blueprint === undefined) {
      throw new Error("case " + caseId + " 是 real 负例，需要传入 blueprint（先 loadBaseBlueprint()）");
    }
    if (!isObject(out.blueprint)) {
      throw new Error("case " + caseId + "：blueprint 必须是对象");
    }
    if (typeof entry.mutateBlueprint !== "function") {
      throw new Error("case " + caseId + "：real 负例缺少 mutateBlueprint（夹具定义损坏）");
    }
    entry.mutateBlueprint(out.blueprint);
    return out;
  }
  if (out.evidence === undefined) {
    throw new Error("case " + caseId + " 是 evidence 负例，需要传入 evidence（先跑一次正例拿证据包）");
  }
  if (!isObject(out.evidence)) {
    throw new Error("case " + caseId + "：evidence 必须是对象");
  }
  if (typeof entry.mutateEvidence !== "function") {
    throw new Error("case " + caseId + "：evidence 负例缺少 mutateEvidence（夹具定义损坏）");
  }
  entry.mutateEvidence(out.evidence);
  return out;
}

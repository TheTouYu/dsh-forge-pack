// qianxing/verify/perception-gate.mjs — L0 感知门禁（契约 docs/foundation/L0-CONTRACT.md §2.1 / §4.5）
//
// 纯函数：只读传入的 evidence 对象，不读文件系统 / 时钟 / 进程状态，保证可单测、可复跑。
// fail-closed：字段缺失或类型不对一律判红，禁止 `?? true` / `|| []` 把缺失洗成通过；
// 不读取 evidence.gate（自指字段），避免"证据自己判自己绿"。
// 每条 failure.message 写清"怎么修"，detail 给机器可读细节；checks 固定覆盖 §2.1 全部 11 个 code。

export const PERCEPTION_GATE_CODES = Object.freeze({
  E_NO_SCREENSHOT: "E_NO_SCREENSHOT",
  E_SCREENSHOT_INVALID: "E_SCREENSHOT_INVALID",
  E_NO_CLIENT_LOG: "E_NO_CLIENT_LOG",
  E_LOG_MARKER_MISSING: "E_LOG_MARKER_MISSING",
  E_PLAY_NOT_STARTED: "E_PLAY_NOT_STARTED",
  E_BUILD_FAILED: "E_BUILD_FAILED",
  E_NO_HOST_COMMIT: "E_NO_HOST_COMMIT",
  E_NO_AUDIT: "E_NO_AUDIT",
  E_AUDIT_FAILED: "E_AUDIT_FAILED",
  E_SAVE_STALE: "E_SAVE_STALE",
  E_CANVAS_MISMATCH: "E_CANVAS_MISMATCH",
});

// 契约 §1 画布 → 尺寸。E_SCREENSHOT_INVALID 用它判断 PNG 是否与画布一致。
export const L0_CANVAS_SIZES = Object.freeze({
  "pc-16-9": Object.freeze({ width: 1600, height: 900 }),
  "pc-21-9": Object.freeze({ width: 2100, height: 900 }),
  "pc-3440-1440": Object.freeze({ width: 3440, height: 1440 }),
  "mobile-16-9": Object.freeze({ width: 1280, height: 720 }),
  "mobile-19.5-9": Object.freeze({ width: 1560, height: 720 }),
  "mobile-2400-1080": Object.freeze({ width: 2400, height: 1080 }),
  "mobile-4-3": Object.freeze({ width: 1280, height: 960 }),
});

// 契约 §2.1/§3（2026-12-07 定稿）：默认 marker 是 QAX bind 行，含义 = 生成的 Lua 真在模拟器里
// 跑了 OnStart 并做了控件绑定；生成 Lua 目前不调 QAX.boot.enter，boot marker 是 L2 债。
const DEFAULT_REQUIRED_MARKERS = Object.freeze(["[qax] module=bind"]);
// §3：screenshot.magic 写 MIME（"image/png"）；兼容十六进制 magic 写法，两者都可。
const PNG_MAGIC_VALUES = Object.freeze(["image/png", "89504e47", "png"]);

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isPositiveNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function arrayOf(value) {
  return Array.isArray(value) ? value : [];
}

// 契约 §2.1/§3：marker 在 play.logs.text（全部客户端日志拼接，≤20000 字符）里搜。
// text 缺失/为空 = 无法证明 marker 存在 → fail-closed 判红；tail 只用于 detail，不参与判定。
function logTextOf(play) {
  if (!isObject(play) || !isObject(play.logs)) return { text: null, total: null, tailEntries: 0 };
  const logs = play.logs;
  const total = typeof logs.total === "number" && Number.isFinite(logs.total) ? logs.total : null;
  const text = typeof logs.text === "string" ? logs.text : null;
  return { text, total, tailEntries: arrayOf(logs.tail).length };
}

// 契约 §1.2：证据必须给 source.luaMtimes:number[]；luaLatestMtimeMs 保留可用（兼容只给最新的写法）。
function luaMtimesOf(source) {
  if (!isObject(source)) return [];
  const times = [];
  for (const value of arrayOf(source.luaMtimes)) {
    if (isPositiveNumber(value)) times.push(value);
  }
  // §3：luaLatestMtimeMs = 数组最大值；一并纳入比较（最大者说了算，缺数组也还有下限）。
  if (isPositiveNumber(source.luaLatestMtimeMs)) times.push(source.luaLatestMtimeMs);
  return times;
}

function expectedCanvasSize(play) {
  if (!isObject(play)) return null;
  // §2.1/§3：优先用 play.width/height（实际快照尺寸），再退回 §1 画布表。
  if (isPositiveNumber(play.width) && isPositiveNumber(play.height)) {
    return { width: play.width, height: play.height };
  }
  const known = isNonEmptyString(play.canvasId) ? L0_CANVAS_SIZES[play.canvasId] : null;
  if (known) return { width: known.width, height: known.height };
  return null;
}

function checkBuild(evidence, fail) {
  const build = isObject(evidence.build) ? evidence.build : null;
  if (build && build.ok === true) return;
  const reason =
    build && typeof build.reason === "string" && build.reason.trim().length > 0
      ? build.reason
      : "build.ok 缺失或不为 true";
  fail(
    PERCEPTION_GATE_CODES.E_BUILD_FAILED,
    "构建未成功（" + reason + "）：先跑 forge qianxing build 并把 {ok:true,files,warnings} 写入 evidence.build；构建失败/宿主未构建时不要继续取截图和日志。",
    { build: build ? { ok: build.ok ?? null, reason } : null }
  );
}

function checkPlay(evidence, fail) {
  const play = isObject(evidence.play) ? evidence.play : null;
  const started = play !== null && play.started === true;
  const stopped = play !== null && play.running === false;
  if (started && !stopped) return;
  fail(
    PERCEPTION_GATE_CODES.E_PLAY_NOT_STARTED,
    "play 未启动：调用 startPlay() 并用返回的 started:true 写入 evidence.play，running 不得为 false；取 get/截图必须发生在 start 之后。",
    { started: play ? play.started ?? null : null, running: play ? play.running ?? null : null }
  );
}

function checkLogs(evidence, requireMarkers, fail) {
  const play = isObject(evidence.play) ? evidence.play : {};
  const { text, total, tailEntries } = logTextOf(play);
  if (!isPositiveNumber(total)) {
    fail(
      PERCEPTION_GATE_CODES.E_NO_CLIENT_LOG,
      "客户端日志为空（logs.total 缺失或为 0）：startPlay 后用 playGet 取 logs，并把 {total,tail,text} 写入 evidence.play.logs；text 是客户端日志全文拼接。",
      { total, tailEntries }
    );
  }
  const missing = [];
  if (text === null || text.trim().length === 0) {
    missing.push(...requireMarkers);
  } else {
    for (const marker of requireMarkers) {
      if (!text.includes(marker)) missing.push(marker);
    }
  }
  if (missing.length > 0) {
    fail(
      PERCEPTION_GATE_CODES.E_LOG_MARKER_MISSING,
      "日志缺少必需 marker：" + missing.join(", ") + "。确认生成的 QAX Lua 真在模拟器里跑了 OnStart（marker 形如 [qax] module=boot op=enter ok=1），并把完整客户端日志拼接进 evidence.play.logs.text；不要用空日志占位。",
      { missing, requireMarkers, tailEntries }
    );
  }
}

function checkScreenshot(evidence, fail) {
  const screenshot = isObject(evidence.screenshot) ? evidence.screenshot : null;
  const path = screenshot && typeof screenshot.path === "string" ? screenshot.path : null;
  const missing =
    !screenshot ||
    screenshot.exists === false ||
    !isNonEmptyString(path) ||
    !isPositiveNumber(screenshot.bytes);
  if (missing) {
    fail(
      PERCEPTION_GATE_CODES.E_NO_SCREENSHOT,
      "缺少截图或截图 0 字节（文件不存在：" + (path || "<未提供 path>") + "）：用 playScreenshot() 取 PNG 落盘，并把 {path,width,height,bytes,sha256} 写入 evidence.screenshot。",
      { path, bytes: screenshot ? screenshot.bytes ?? null : null }
    );
    return;
  }
  if (!isPositiveNumber(screenshot.width) || !isPositiveNumber(screenshot.height)) {
    fail(
      PERCEPTION_GATE_CODES.E_SCREENSHOT_INVALID,
      "截图宽高缺失或非法（文件可能被截断 / 不是 PNG）：重新 playScreenshot 并解码 PNG 后把 width/height 写入 evidence.screenshot。",
      { path, width: screenshot.width ?? null, height: screenshot.height ?? null }
    );
    return;
  }
  const magic = screenshot.magic === undefined ? null : String(screenshot.magic).toLowerCase().replace(/^0x/, "");
  if (magic === null) {
    fail(
      PERCEPTION_GATE_CODES.E_SCREENSHOT_INVALID,
      "截图缺少 magic 字段（期望 image/png）：解码 PNG 后把 magic 写入 evidence.screenshot；字段缺失按 fail-closed 判红，不默认它是 PNG。",
      { path }
    );
    return;
  }
  if (!PNG_MAGIC_VALUES.includes(magic)) {
    fail(
      PERCEPTION_GATE_CODES.E_SCREENSHOT_INVALID,
      "截图不是 PNG（magic=" + magic + "，期望 image/png）：重新用 playScreenshot() 取 PNG，不要用 JPEG/raw 截图冒充。",
      { path, magic }
    );
    return;
  }
  const expected = expectedCanvasSize(isObject(evidence.play) ? evidence.play : null);
  if (!expected) {
    fail(
      PERCEPTION_GATE_CODES.E_SCREENSHOT_INVALID,
      "无法确定画布尺寸（evidence.play.canvasId 不在契约 §1 画布表里，且 play.width/height 缺失）：把实际 canvasId 与宽高写入 evidence.play。",
      { path, canvasId: isObject(evidence.play) ? evidence.play.canvasId ?? null : null }
    );
    return;
  }
  if (screenshot.width !== expected.width || screenshot.height !== expected.height) {
    fail(
      PERCEPTION_GATE_CODES.E_SCREENSHOT_INVALID,
      "截图尺寸 " +
        screenshot.width +
        "×" +
        screenshot.height +
        " 与画布期望 " +
        expected.width +
        "×" +
        expected.height +
        " 不符：确认 playScreenshot 与 startPlay 用的是同一个 canvasId，再重新取证。",
      {
        path,
        actual: { width: screenshot.width, height: screenshot.height },
        expected,
        canvasId: isObject(evidence.play) ? evidence.play.canvasId ?? null : null,
      }
    );
  }
}

function checkHostCommit(evidence, fail) {
  if (isNonEmptyString(evidence.hostCommit)) return;
  fail(
    PERCEPTION_GATE_CODES.E_NO_HOST_COMMIT,
    "hostCommit 缺失：运行 forge qianxing host detect --json，把宿主 commit 写入 evidence.hostCommit；没有宿主版本证据的绿不算绿。",
    { hostCommit: evidence.hostCommit ?? null }
  );
}

function checkAudit(evidence, fail, warnings) {
  const audit = isObject(evidence.audit) ? evidence.audit : null;
  const checks = audit ? arrayOf(audit.checks) : [];
  if (!audit || checks.length === 0) {
    fail(
      PERCEPTION_GATE_CODES.E_NO_AUDIT,
      "evidence.audit 缺失或 checks 为空：把 auditScene() 的报告写入 evidence.audit {ok,checks,counts}；L0 三件套缺审计不算完成。",
      { hasAudit: Boolean(audit), checkCount: checks.length }
    );
    return;
  }
  const failedChecks = checks.filter(
    (check) => isObject(check) && (check.status === "fail" || check.severity === "fail")
  );
  const failedIds = failedChecks.map((check) => String(check.id ?? check.checkId ?? "unknown"));
  if (audit.ok !== true || failedChecks.length > 0) {
    fail(
      PERCEPTION_GATE_CODES.E_AUDIT_FAILED,
      "audit 未通过（" +
        (failedIds.length > 0 ? "失败 check：" + failedIds.join(", ") : "audit.ok 不为 true") +
        "）：按 audit check id 修渲染/布局后重跑；text.fits=低框高、text.ink=文本不可见、layout.bounds=越界、layout.occlusion=错层级。",
      { auditOk: audit.ok === true, failedIds }
    );
  }
  for (const check of checks) {
    if (!isObject(check) || check.status !== "warn") continue;
    warnings.push({
      code: "W_AUDIT_WARN",
      auditId: String(check.id ?? check.checkId ?? "unknown"),
      message: typeof check.detail === "string" ? check.detail : "",
    });
  }
}

function checkSaveFreshness(evidence, fail) {
  const save = isObject(evidence.save) ? evidence.save : null;
  const saveMtime = save && isPositiveNumber(save.mtimeMs) ? save.mtimeMs : null;
  const luaTimes = luaMtimesOf(evidence.source);
  if (saveMtime === null) {
    fail(
      PERCEPTION_GATE_CODES.E_SAVE_STALE,
      "evidence.save.mtimeMs 缺失：save 新鲜度无法证明；save 落盘后把 fs.stat 的 mtimeMs 写入 evidence.save。",
      { saveMtime: null, luaTimes }
    );
    return;
  }
  if (luaTimes.length === 0) {
    fail(
      PERCEPTION_GATE_CODES.E_SAVE_STALE,
      "evidence.source.luaMtimes 缺失：无法证明 save 晚于 Lua 源；把 buildDir/lua/*.lua 的全部 mtimeMs 写成数组 evidence.source.luaMtimes，并给 luaLatestMtimeMs（数组最大值）。",
      { saveMtime, luaTimes: [] }
    );
    return;
  }
  const luaLatest = Math.max(...luaTimes);
  if (saveMtime < luaLatest) {
    fail(
      PERCEPTION_GATE_CODES.E_SAVE_STALE,
      "save 早于 Lua 源（save.mtimeMs=" +
        saveMtime +
        " < lua=" +
        luaLatest +
        "）：改完 Lua 没重跑 build + save，当前测的是旧代码；重跑后再取证。",
      { saveMtime, luaLatest, luaTimes }
    );
  }
}

function checkCanvas(evidence, fail) {
  const env = isObject(evidence.env) ? evidence.env : {};
  const play = isObject(evidence.play) ? evidence.play : {};
  const screenshot = isObject(evidence.screenshot) ? evidence.screenshot : {};
  const scene = isObject(evidence.scene) ? evidence.scene : {};
  const requested = isNonEmptyString(env.canvasId) ? env.canvasId : null;
  const actual = isNonEmptyString(play.canvasId) ? play.canvasId : null;
  const shotCanvas = isNonEmptyString(screenshot.canvasId) ? screenshot.canvasId : null;
  const sceneCanvas = isNonEmptyString(scene.canvasId) ? scene.canvasId : null;
  const problems = [];
  if (!requested) problems.push("evidence.env.canvasId 缺失（请求的画布不明）");
  if (!actual) problems.push("evidence.play.canvasId 缺失（实际渲染画布不明）");
  if (requested && actual && requested !== actual) {
    problems.push("请求 " + requested + " ≠ 实际 " + actual);
  }
  if (shotCanvas && actual && shotCanvas !== actual) {
    problems.push("截图 canvasId " + shotCanvas + " ≠ 实际 " + actual);
  }
  if (sceneCanvas && actual && sceneCanvas !== actual) {
    problems.push("场景 canvasId " + sceneCanvas + " ≠ 实际 " + actual);
  }
  if (problems.length === 0) return;
  fail(
    PERCEPTION_GATE_CODES.E_CANVAS_MISMATCH,
    "画布不一致：" + problems.join("；") + "。用请求的画布重跑 startPlay/playScreenshot，并把 canvasId 写全 evidence.env/play/screenshot。",
    { requested, actual, screenshot: shotCanvas, scene: sceneCanvas }
  );
}

/**
 * 评估 L0 证据包。
 * @param {object} evidence 契约 §3 证据包（可加字段，不读 evidence.gate 自指字段）
 * @param {{requireMarkers?: string[]}} [options] 必需日志 marker，默认 ["game boot ok"]
 * @returns {{ok:boolean, failures:Array<{code:string,message:string,detail:any}>, warnings:Array<object>, checks:Array<{code:string,status:"pass"|"fail"}>}}
 */
export function evaluatePerceptionGate(evidence, options = {}) {
  const ev = isObject(evidence) ? evidence : {};
  const opts = isObject(options) ? options : {};
  const requireMarkers = Array.isArray(opts.requireMarkers)
    ? opts.requireMarkers.map((marker) => String(marker))
    : DEFAULT_REQUIRED_MARKERS.slice();
  const failures = [];
  const warnings = [];
  const fail = (code, message, detail = null) => failures.push({ code, message, detail });

  checkBuild(ev, fail);
  checkPlay(ev, fail);
  checkLogs(ev, requireMarkers, fail);
  checkScreenshot(ev, fail);
  checkHostCommit(ev, fail);
  checkAudit(ev, fail, warnings);
  checkSaveFreshness(ev, fail);
  checkCanvas(ev, fail);

  const failedCodes = new Set(failures.map((failure) => failure.code));
  const checks = Object.values(PERCEPTION_GATE_CODES).map((code) => ({
    code,
    status: failedCodes.has(code) ? "fail" : "pass",
  }));
  return { ok: failures.length === 0, failures, warnings, checks };
}

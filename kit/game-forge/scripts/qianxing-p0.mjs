#!/usr/bin/env node
// qianxing-p0.mjs — P0 取证与定义的生成/校验（零依赖、确定性）
//
// 数据源（唯一事实）：
//   experience/p0/experience-ledger.json        37 条事故 + 关键会话（P0-01）
//   experience/p0/quality-bar.json              套件 + 象棋质量基准（P0-03）
//   experience/p0/failure-cases.json            失败案例库（P0-04）
//   experience/p0/production-capabilities.json  11 项生产链路能力（P0-05）
//   docs/CAPABILITY-CONTRACT.md                   能力合同（P0-02，人工撰写 + 结构门禁）
//
// 用法：
//   node scripts/qianxing-p0.mjs --write   # 从 JSON 生成 4 份文档
//   node scripts/qianxing-p0.mjs --check   # 校验数据 + 文档互锁 + 合同结构，失败 exit 1
//   node scripts/qianxing-p0.mjs --json    # 只打印摘要
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const P0_SCHEMA_VERSION = 1;
export const P0_PATHS = {
  ledger: "experience/p0/experience-ledger.json",
  quality: "experience/p0/quality-bar.json",
  failures: "experience/p0/failure-cases.json",
  capabilities: "experience/p0/production-capabilities.json",
  candidates: "experience/p0/ledger-candidates.json",
  contract: "docs/CAPABILITY-CONTRACT.md",
  docs: {
    ledger: "docs/QIANXING-EXPERIENCE-LEDGER.md",
    quality: "docs/QUALITY-BAR.md",
    failures: "docs/FAILURE-CASES.md",
    capabilities: "docs/QIANXING-PRODUCTION-CAPABILITIES.md",
  },
};

export const REQUIRED_CAPABILITIES = [
  "simulator",
  "gia",
  "map",
  "ui",
  "lua",
  "signal",
  "variable",
  "graph",
  "compile",
  "inject",
  "device",
];
const CAPABILITY_NAMES = {
  simulator: "模拟器（save/playStart/PNG/日志）",
  gia: "GIA/import（控件模板/实例）",
  map: "地图（create/init/resync/回读）",
  ui: "UI 落地（容器/控件树/回读）",
  lua: "Lua（三同步/register/mount）",
  signal: "信号（4 定义/注册/回读）",
  variable: "变量（创建/list 回读）",
  graph: "服务端图（g.server/onSignal/发送）",
  compile: "编译（带 mapId 的 .gia/game.json）",
  inject: "注入（node-graphs/injectProject）",
  device: "真机证据（f22/f23/截图/日志）",
};
export const LEDGER_CATEGORIES = ["sim", "gia", "map", "ui", "lua", "signal", "variable", "graph", "device", "asset", "process"];
export const LEDGER_TARGETS = ["gate", "template", "test", "skill", "knowledge", "tool"];
export const LEDGER_STATUSES = ["machine", "docs-only", "missing"];
export const SEVERITIES = ["P0", "P1", "P2", "P3", "P4"];
export const CAPABILITY_STATUSES = ["verified", "candidate", "unknown"];
export const FAILURE_CATEGORIES = ["target-replacement", "false-green", "docs-only-experience", "demo-first-work", "feedback-incomplete", "sequence-violation"];
const REQUIRED_FAILURE_CATEGORIES = ["target-replacement", "false-green", "docs-only-experience", "demo-first-work"];
const CONTRACT_HEADINGS = [
  "## 1. 输入",
  "## 2. 输出",
  "## 3. 保证",
  "## 4. 边界与不保证",
  "## 5. 失败合同",
  "## 6. 验收",
  "## 7. 变更控制",
];
const TASK_RE = /^(P[0-9]-[0-9]{2}|T-[0-9]{8}-[0-9]{2})$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PERSONAL_PATH_RE = /(?:[A-Za-z]:\\Users\\[^\\\s]+|Users\/[^/\s]+|\/home\/[^/\s]+|[A-Za-z]:\/h\/|H:\/@home\/)/;

function readJson(root, rel) {
  return JSON.parse(readFileSync(path.join(root, rel), "utf8"));
}

function readText(root, rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

function cleanRef(ref) {
  return String(ref)
    .replace(/`/g, "")
    .split(" · ")[0]
    .split("（")[0]
    .trim();
}

function assertRef(root, ref, label, errors) {
  if (typeof ref !== "string" || ref.trim() === "") {
    errors.push(label + "：空证据引用");
    return;
  }
  if (/^https?:\/\//.test(ref)) return;
  const clean = cleanRef(ref);
  if (!existsSync(path.resolve(root, clean))) errors.push(label + "：证据路径不存在 " + clean);
}

function assertDate(value, label, errors) {
  if (typeof value !== "string" || !DATE_RE.test(value)) errors.push(label + "：日期必须是 YYYY-MM-DD");
}

function checkPersonalPaths(value, label, errors) {
  if (typeof value !== "string") return;
  if (PERSONAL_PATH_RE.test(value)) errors.push(label + "：出现个人机器绝对路径（应写成仓库相对路径或 ~）");
}

function isNonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

export function loadP0(root = ROOT) {
  return {
    ledger: readJson(root, P0_PATHS.ledger),
    quality: readJson(root, P0_PATHS.quality),
    failures: readJson(root, P0_PATHS.failures),
    capabilities: readJson(root, P0_PATHS.capabilities),
    candidates: readJson(root, P0_PATHS.candidates),
  };
}

export function summarizeLedger(ledger) {
  const entries = ledger.entries || [];
  const bySeverity = {};
  const byStatus = {};
  const byCategory = {};
  for (const entry of entries) {
    bySeverity[entry.severity] = (bySeverity[entry.severity] || 0) + 1;
    byStatus[entry.status] = (byStatus[entry.status] || 0) + 1;
    byCategory[entry.category] = (byCategory[entry.category] || 0) + 1;
  }
  const p0p1 = entries.filter((entry) => entry.severity === "P0" || entry.severity === "P1");
  return {
    total: entries.length,
    bySeverity,
    byStatus,
    byCategory,
    p0p1: p0p1.length,
    p0p1Machine: p0p1.filter((entry) => entry.status === "machine").length,
    p0p1DocsOnlyWithTask: p0p1.filter((entry) => entry.status === "docs-only" && entry.taskId).length,
  };
}

export function validateLedger(ledger, root, errors) {
  if (ledger.schemaVersion !== P0_SCHEMA_VERSION) errors.push("ledger.schemaVersion 必须是 1");
  if (ledger.kind !== "qianxing-experience-ledger") errors.push("ledger.kind 非法");
  if (!Array.isArray(ledger.entries)) {
    errors.push("ledger.entries 必须是数组");
    return;
  }
  const notes = readJson(root, "qianxing/knowledge/field-notes.json").notes;
  const noteIds = new Set(notes.map((note) => note.id));
  const covered = new Map();
  const ids = new Set();
  for (const entry of ledger.entries) {
    const label = "ledger " + (entry.id || "(no id)");
    if (!/^L-\d{4}$/.test(entry.id || "")) errors.push(label + "：id 必须是 L-0001 形式");
    if (ids.has(entry.id)) errors.push(label + "：重复 id");
    ids.add(entry.id);
    if (!isNonEmpty(entry.title)) errors.push(label + "：缺 title");
    if (!SEVERITIES.includes(entry.severity)) errors.push(label + "：severity 非法");
    if (!LEDGER_CATEGORIES.includes(entry.category)) errors.push(label + "：category 非法");
    if (!LEDGER_TARGETS.includes(entry.target)) errors.push(label + "：target 非法");
    if (!LEDGER_STATUSES.includes(entry.status)) errors.push(label + "：status 非法");
    if (!isNonEmpty(entry.landing)) errors.push(label + "：缺 landing（落点）");
    if (!isNonEmpty(entry.verification)) errors.push(label + "：缺 verification");
    if (!Array.isArray(entry.evidence) || entry.evidence.length === 0) errors.push(label + "：evidence 不能为空");
    for (const ref of entry.evidence || []) assertRef(root, ref, label, errors);
    assertDate(entry.source && entry.source.date, label + ".source.date", errors);
    if (!entry.source || entry.source.kind !== "field-note") {
      errors.push(label + "：source.kind 必须是 field-note");
    } else {
      if (!noteIds.has(entry.source.ref)) errors.push(label + "：source.ref 不在 field-notes：" + entry.source.ref);
      covered.set(entry.source.ref, (covered.get(entry.source.ref) || 0) + 1);
      if (!/^[0-9a-f]{8}$/.test(String(entry.source.session || ""))) errors.push(label + "：source.session 必须是 8 位短 id");
    }
    if (entry.status === "machine") {
      const refs = [...String(entry.verification).matchAll(/((?:test|scripts|qianxing)\/[\w./-]+\.(?:test\.js|mjs|js|json|sh|md))/g)].map((m) => m[1]);
      if (refs.length === 0 && !/^npm run [\w:-]+/.test(entry.verification)) {
        errors.push(label + "：machine 状态必须给可执行验证命令或测试路径");
      }
      for (const ref of refs) if (!existsSync(path.resolve(root, ref))) errors.push(label + "：verification 引用的文件不存在 " + ref);
    }
    if ((entry.severity === "P0" || entry.severity === "P1") && entry.status === "docs-only" && !entry.taskId) {
      errors.push(label + "：P0/P1 是 docs-only，必须挂 taskId");
    }
    if (entry.status === "missing" && !entry.taskId) errors.push(label + "：missing 状态必须挂 taskId");
    if (entry.taskId && !TASK_RE.test(entry.taskId)) errors.push(label + "：taskId 格式非法（P1-04 / T-YYYYMMDD-01）");
    checkPersonalPaths(entry.verbatim, label + ".verbatim", errors);
  }
  for (const noteId of noteIds) {
    const count = covered.get(noteId) || 0;
    if (count !== 1) errors.push("ledger：事故 " + noteId + " 必须恰好覆盖 1 次（当前 " + count + "）");
  }
  const summary = summarizeLedger(ledger);
  if (!ledger.inventory || typeof ledger.inventory !== "object") {
    errors.push("ledger.inventory 缺失");
  } else {
    for (const key of ["workspaces", "sessionFiles", "decoded", "failed", "rootSessions", "subagentSessions", "keySessions"]) {
      if (!Number.isInteger(ledger.inventory[key]) || ledger.inventory[key] < 0) errors.push("ledger.inventory." + key + " 必须是非负整数");
    }
    if (!isNonEmpty(ledger.inventory.dateRange)) errors.push("ledger.inventory.dateRange 缺失");
    if (!Array.isArray(ledger.inventory.reconciliation) || ledger.inventory.reconciliation.length < 2) {
      errors.push("ledger.inventory.reconciliation 至少 2 条（旧口径 vs 实测）");
    }
    for (const row of ledger.inventory.reconciliation || []) {
      if (!isNonEmpty(row.claim) || !isNonEmpty(row.value) || !isNonEmpty(row.note)) errors.push("ledger.inventory.reconciliation 每行需要 claim/value/note");
    }
  }
  if (!Array.isArray(ledger.keySessions) || ledger.keySessions.length < 7) {
    errors.push("ledger.keySessions 至少 7 条关键会话");
  }
  for (const session of ledger.keySessions || []) {
    const label = "ledger.keySession " + (session.shortId || session.id || "?");
    if (!/^[0-9a-f]{8}$/.test(String(session.shortId || ""))) errors.push(label + "：shortId 必须是 8 位短 id");
    if (!isNonEmpty(session.id)) errors.push(label + "：缺完整 session id");
    assertDate(session.date, label + ".date", errors);
    if (!isNonEmpty(session.ask)) errors.push(label + "：缺 ask（用户在要什么）");
    if (!isNonEmpty(session.outcome)) errors.push(label + "：缺 outcome");
    for (const ref of session.evidence || []) assertRef(root, ref, label, errors);
  }
  return summary;
}

export function validateQuality(quality, root, errors) {
  if (quality.kind !== "qianxing-quality-bar") errors.push("quality.kind 非法");
  if (!Array.isArray(quality.suite) || quality.suite.length !== 7) errors.push("quality.suite 必须有 7 个套件指标");
  if (!Array.isArray(quality.xiangqi) || quality.xiangqi.length !== 9) errors.push("quality.xiangqi 必须有 9 个象棋维度");
  const seen = new Set();
  for (const dimension of [...(quality.suite || []), ...(quality.xiangqi || [])]) {
    const label = "quality " + (dimension.id || "?");
    if (!/^(S|X)-[A-Z-]+$/.test(dimension.id || "")) errors.push(label + "：id 非法");
    if (seen.has(dimension.id)) errors.push(label + "：重复 id");
    seen.add(dimension.id);
    for (const key of ["name", "anchor", "threshold", "metric", "measurement", "evidenceForm", "gate", "current"]) {
      if (!isNonEmpty(dimension[key])) errors.push(label + "：缺 " + key);
    }
    if (dimension.current && !["verified", "candidate", "unknown"].includes(dimension.current)) errors.push(label + "：current 非法");
    if (!TASK_RE.test(String(dimension.gate || ""))) errors.push(label + "：gate 必须是 P0-01…P7-04 或任务 id");
    checkPersonalPaths(dimension.anchor + dimension.threshold + dimension.metric, label, errors);
  }
  if (!Array.isArray(quality.openDecisions) || quality.openDecisions.length < 4) errors.push("quality.openDecisions 至少 4 条");
  for (const decision of quality.openDecisions || []) {
    const label = "quality.openDecision " + (decision.id || "?");
    if (decision.owner !== "user") errors.push(label + "：owner 必须是 user");
    if (decision.status !== "open") errors.push(label + "：status 必须是 open");
    if (!isNonEmpty(decision.question)) errors.push(label + "：缺 question");
    if (!Array.isArray(decision.options) || decision.options.length < 2) errors.push(label + "：至少 2 个选项");
    if (!TASK_RE.test(String(decision.blocks || ""))) errors.push(label + "：blocks 必须是阶段/任务 id");
  }
}

export function validateFailures(failures, root, errors) {
  if (failures.kind !== "qianxing-failure-cases") errors.push("failures.kind 非法");
  if (!Array.isArray(failures.cases)) {
    errors.push("failures.cases 必须是数组");
    return;
  }
  const categories = new Set(failures.cases.map((item) => item.category));
  for (const category of REQUIRED_FAILURE_CATEGORIES) {
    if (!categories.has(category)) errors.push("failures：缺少失败类别 " + category);
  }
  for (const item of failures.cases) {
    const label = "failure " + (item.id || "?");
    if (!/^FC-\d{2}$/.test(item.id || "")) errors.push(label + "：id 必须是 FC-01 形式");
    if (!FAILURE_CATEGORIES.includes(item.category)) errors.push(label + "：category 非法");
    for (const key of ["title", "happened", "rootCause", "lesson", "defense", "defenseLimits", "remainingGap"]) {
      if (!isNonEmpty(item[key])) errors.push(label + "：缺 " + key);
    }
    if (!["gate", "test", "process", "none"].includes(item.defenseStatus)) errors.push(label + "：defenseStatus 非法");
    if (!Array.isArray(item.evidence) || item.evidence.length === 0) errors.push(label + "：evidence 不能为空");
    for (const ref of item.evidence || []) assertRef(root, ref, label, errors);
    if (!Array.isArray(item.sessionRefs) || item.sessionRefs.length === 0) errors.push(label + "：sessionRefs 不能为空");
    for (const ref of item.sessionRefs || []) if (!/^[0-9a-f]{8}$/.test(String(ref))) errors.push(label + "：sessionRef 必须是 8 位短 id");
    if (item.category === "false-green") {
      if (!["gate", "test"].includes(item.defenseStatus)) errors.push(label + "：假绿案例必须是 gate/test 防线");
      if (!isNonEmpty(item.gate)) errors.push(label + "：假绿案例必须给 gate 路径");
      else assertRef(root, item.gate, label + ".gate", errors);
    }
    if (item.defenseStatus === "none" && !item.taskId) errors.push(label + "：none 防线必须挂 taskId");
    checkPersonalPaths(item.happened + item.rootCause + item.defense, label, errors);
  }
}

export function validateCapabilities(capabilities, root, errors) {
  if (capabilities.kind !== "qianxing-production-capabilities") errors.push("capabilities.kind 非法");
  if (!Array.isArray(capabilities.capabilities)) {
    errors.push("capabilities.capabilities 必须是数组");
    return;
  }
  const byId = new Map(capabilities.capabilities.map((item) => [item.id, item]));
  for (const id of REQUIRED_CAPABILITIES) {
    if (!byId.has(id)) errors.push("capabilities：缺少 " + id);
  }
  for (const item of capabilities.capabilities) {
    const label = "capability " + (item.id || "?");
    if (!REQUIRED_CAPABILITIES.includes(item.id)) errors.push(label + "：未知能力 id");
    if (!CAPABILITY_STATUSES.includes(item.status)) errors.push(label + "：status 非法");
    if (!isNonEmpty(item.name)) errors.push(label + "：缺 name");
    assertDate(item.checkedAt, label + ".checkedAt", errors);
    if (!Array.isArray(item.evidence) || item.evidence.length === 0) errors.push(label + "：evidence 不能为空");
    for (const ref of item.evidence || []) assertRef(root, ref, label, errors);
    if (!Array.isArray(item.probe) || item.probe.length === 0) errors.push(label + "：probe 不能为空");
    for (const probe of item.probe || []) {
      if (typeof probe === "string") {
        if (!isNonEmpty(probe)) errors.push(label + "：probe 字符串为空");
      } else if (!isNonEmpty(probe.command) || !isNonEmpty(probe.result)) {
        errors.push(label + "：probe 需要 command/result");
      }
    }
    if (!Array.isArray(item.gaps)) errors.push(label + "：gaps 必须是数组");
    if (item.status === "verified") {
      if (item.blockingGap === true) errors.push(label + "：有阻断缺口不能标 verified");
      if (item.reproducible === false) errors.push(label + "：不可复跑不能标 verified");
    } else {
      if (!Array.isArray(item.gaps) || item.gaps.length === 0) errors.push(label + "：candidate/unknown 必须写 gaps");
      if (!TASK_RE.test(String(item.nextTask || ""))) errors.push(label + "：candidate/unknown 必须写 nextTask");
    }
    if (item.nextTask && !TASK_RE.test(item.nextTask)) errors.push(label + "：nextTask 格式非法");
  }
}

export function validateContract(root, errors) {
  const file = path.join(root, P0_PATHS.contract);
  if (!existsSync(file)) {
    errors.push("contract：缺少 docs/CAPABILITY-CONTRACT.md");
    return;
  }
  const text = readFileSync(file, "utf8");
  for (const heading of CONTRACT_HEADINGS) {
    if (!text.includes(heading)) errors.push("contract：缺少章节 " + heading);
  }
  const guaranteeBlocks = text.split(/^### G-/m).slice(1);
  if (guaranteeBlocks.length < 8) errors.push("contract：至少 8 条保证（当前 " + guaranteeBlocks.length + "）");
  for (const block of guaranteeBlocks) {
    const id = "G-" + block.slice(0, 2);
    if (!block.includes("验证：")) errors.push("contract " + id + "：缺「验证：」");
    if (!block.includes("当前状态：")) errors.push("contract " + id + "：缺「当前状态：」");
    const status = (block.match(/当前状态：\s*(enforced-now|planned-gate|gap-with-task)/) || [])[1];
    if (!status) errors.push("contract " + id + "：当前状态必须是 enforced-now / planned-gate / gap-with-task");
    if (status && status !== "enforced-now" && !/任务：\s*(P[0-9]-[0-9]{2}|T-[0-9]{8}-[0-9]{2})/.test(block)) {
      errors.push("contract " + id + "：" + status + " 必须给任务 id");
    }
  }
  const boundaryBlocks = text.split(/^### B-/m).slice(1);
  if (boundaryBlocks.length < 5) errors.push("contract：至少 5 条边界（当前 " + boundaryBlocks.length + "）");
  for (const block of boundaryBlocks) {
    if (!block.includes("证据：")) errors.push("contract B-：缺「证据：」");
  }
  const failureSection = text.split("## 5. 失败合同")[1]?.split("## 6. 验收")[0] || "";
  for (const keyword of ["停止", "失败证据", "影响", "可选路径", "禁止", "网页", "Canvas", "静默"]) {
    if (!failureSection.includes(keyword)) errors.push("contract §5：失败合同缺关键词「" + keyword + "」");
  }
  const acceptance = text.split("## 6. 验收")[1]?.split("## 7. 变更控制")[0] || "";
  for (const keyword of ["工程轨", "价值轨", "证据包", "playerScore"]) {
    if (!acceptance.includes(keyword)) errors.push("contract §6：验收缺关键词「" + keyword + "」");
  }
  checkPersonalPaths(text, "contract", errors);
}

export function validateCandidates(candidates, root, errors) {
  if (candidates.kind !== "qianxing-ledger-candidates") errors.push("candidates.kind 非法");
  if (!Array.isArray(candidates.candidates) || candidates.candidates.length < 10) {
    errors.push("candidates：至少 10 条待评审候选（当前 " + ((candidates.candidates || []).length) + "）");
    return;
  }
  const ids = new Set();
  for (const item of candidates.candidates) {
    const label = "candidate " + (item.id || "?");
    if (!/^LC-\d{4}$/.test(item.id || "")) errors.push(label + "：id 必须是 LC-0001 形式");
    if (ids.has(item.id)) errors.push(label + "：重复 id");
    ids.add(item.id);
    if (!SEVERITIES.includes(item.severity)) errors.push(label + "：severity 非法");
    if (!LEDGER_CATEGORIES.includes(item.category)) errors.push(label + "：category 非法");
    if (!/^[0-9a-f]{8}$/.test(String(item.session || ""))) errors.push(label + "：session 必须是 8 位短 id");
    assertDate(item.date, label + ".date", errors);
    for (const key of ["title", "verbatim", "rootCause", "proposedLanding"]) {
      if (!isNonEmpty(item[key])) errors.push(label + "：缺 " + key);
    }
    if (!LEDGER_TARGETS.includes(item.proposedTarget)) errors.push(label + "：proposedTarget 非法");
    if (item.status !== "candidate") errors.push(label + "：status 必须是 candidate（待评审）");
    if (!Array.isArray(item.evidence) || item.evidence.length === 0) errors.push(label + "：evidence 不能为空");
    for (const ref of item.evidence || []) assertRef(root, ref, label, errors);
    checkPersonalPaths(item.verbatim, label + ".verbatim", errors);
  }
  const mapping = candidates.fieldNoteSessionMapping;
  if (!Array.isArray(mapping) || mapping.length < 37) errors.push("candidates.fieldNoteSessionMapping 必须覆盖 37 条事故");
  const notes = readJson(root, "qianxing/knowledge/field-notes.json").notes.map((note) => note.id);
  const mapped = new Set((mapping || []).map((row) => row.fnId));
  for (const noteId of notes) {
    if (!mapped.has(noteId)) errors.push("candidates.fieldNoteSessionMapping 缺 " + noteId);
  }
  for (const row of mapping || []) {
    if (row.found !== true) errors.push("candidates.fieldNoteSessionMapping：" + row.fnId + " 未在磁盘找到会话");
    if (!isNonEmpty(row.fullId)) errors.push("candidates.fieldNoteSessionMapping：" + row.fnId + " 缺 fullId");
  }
}

export function validateP0(data, root = ROOT) {
  const errors = [];
  const summary = validateLedger(data.ledger, root, errors);
  validateQuality(data.quality, root, errors);
  validateFailures(data.failures, root, errors);
  validateCapabilities(data.capabilities, root, errors);
  validateCandidates(data.candidates, root, errors);
  validateContract(root, errors);
  return { errors, summary };
}

// ---------- 文档渲染 ----------

function esc(value) {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function bullets(values) {
  const list = Array.isArray(values) ? values : [values];
  return list.filter((item) => item !== undefined && item !== null && String(item).trim() !== "").map((item) => (typeof item === "string" ? item : item.command + " → " + item.result));
}

export function renderLedger(ledger) {
  const summary = summarizeLedger(ledger);
  const inventory = ledger.inventory;
  const lines = [];
  lines.push("# 千星经验账本 v0（Experience Ledger）");
  lines.push("");
  lines.push("> 本文件由 `scripts/qianxing-p0.mjs --write` 从 `experience/p0/experience-ledger.json` 生成，不要手改。");
  lines.push("> 口径：账本不是事故摘要，是「教训 → 落点 → 状态 → 验证」的可执行清单；P0/P1 不允许无任务的 docs-only。");
  lines.push("> 依据：任务书 §7.2/§7.3；事故原文在 [QIANXING-FIELD-NOTES.md](./QIANXING-FIELD-NOTES.md)。");
  lines.push("");
  lines.push("## 1. 盘点口径");
  lines.push("");
  lines.push("| 项 | 实测 |");
  lines.push("| --- | --- |");
  lines.push("| 会话来源 | `" + esc(inventory.source) + "` |");
  lines.push("| 工作区 | " + inventory.workspaces + " |");
  lines.push("| 会话文件 | " + inventory.sessionFiles + " |");
  lines.push("| 可解码 | " + inventory.decoded + " |");
  lines.push("| 解码失败 | " + inventory.failed + " |");
  lines.push("| 根会话 | " + inventory.rootSessions + " |");
  lines.push("| 子代理会话 | " + inventory.subagentSessions + " |");
  lines.push("| 日期范围 | " + esc(inventory.dateRange) + " |");
  if (inventory.messages) {
    const messages = inventory.messages;
    lines.push("| 用户原话 | " + messages.genuineUserMessages + " 条（user/message 记录 " + messages.userMessages + " 条） |");
    lines.push("| 工具调用 / 轮次 | " + messages.toolCalls + " / " + messages.turns + " |");
  }
  lines.push("| 关键会话 | " + inventory.keySessions + " |");
  if (inventory.evidence) lines.push("| 证据文件 | " + inventory.evidence.files + " 个（json " + inventory.evidence.kinds.json + " / bak " + inventory.evidence.kinds.bak + " / txt " + inventory.evidence.kinds.txt + " / md " + inventory.evidence.kinds.md + " …） |");
  lines.push("| 盘点脚本 | `" + (inventory.script || "scripts/qianxing-session-inventory.mjs") + "` → `" + (inventory.inventoryFile || "experience/p0/session-inventory.json") + "` |");
  lines.push("");
  lines.push("口径对账（旧文档 vs 实测）：");
  lines.push("");
  lines.push("| 旧口径 | 值 | 说明 |");
  lines.push("| --- | --- | --- |");
  for (const row of inventory.reconciliation || []) lines.push("| " + esc(row.claim) + " | " + esc(row.value) + " | " + esc(row.note) + " |");
  lines.push("");
  lines.push("## 2. 覆盖与状态");
  lines.push("");
  lines.push("- 条目 " + summary.total + " 条：P0 " + (summary.bySeverity.P0 || 0) + " / P1 " + (summary.bySeverity.P1 || 0) + " / P2 " + (summary.bySeverity.P2 || 0) + " / P3 " + (summary.bySeverity.P3 || 0) + " / P4 " + (summary.bySeverity.P4 || 0));
  lines.push("- 状态：machine " + (summary.byStatus.machine || 0) + " / docs-only " + (summary.byStatus["docs-only"] || 0) + " / missing " + (summary.byStatus.missing || 0));
  lines.push("- P0/P1：共 " + summary.p0p1 + " 条；machine " + summary.p0p1Machine + " 条；docs-only 但挂任务 " + summary.p0p1DocsOnlyWithTask + " 条；未闭合 0 条");
  lines.push("- 类别：" + Object.entries(summary.byCategory).map(([key, value]) => key + " " + value).join(" / "));
  lines.push("");
  lines.push("## 3. 全量条目");
  lines.push("");
  lines.push("| id | 事故 | 级别 | 类别 | 一句话 | 落点 | 状态 | 任务 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const entry of ledger.entries) {
    lines.push("| " + entry.id + " | " + entry.source.ref + " | " + entry.severity + " | " + entry.category + " | " + esc(entry.title) + " | " + esc(entry.landing) + " | " + entry.status + " | " + (entry.taskId || "-") + " |");
  }
  lines.push("");
  lines.push("## 4. P0/P1 明细");
  lines.push("");
  for (const entry of ledger.entries.filter((item) => item.severity === "P0" || item.severity === "P1")) {
    lines.push("### " + entry.id + " · " + entry.source.ref + " · " + entry.severity + " · " + esc(entry.title));
    lines.push("");
    lines.push("- 现象：" + esc(entry.symptom));
    lines.push("- 根因：" + esc(entry.rootCause));
    lines.push("- 修复：" + esc(entry.fix));
    lines.push("- 落点：" + esc(entry.landing));
    lines.push("- 状态：" + entry.status + (entry.taskId ? " · 任务 " + entry.taskId : ""));
    lines.push("- 验证：" + esc(entry.verification));
    lines.push("- 证据：" + (entry.evidence || []).map((ref) => "`" + ref + "`").join(" · "));
    lines.push("");
  }
  lines.push("## 5. 关键会话");
  lines.push("");
  lines.push("| 短 id | 完整 id | 日期 | 用户在要什么 | 产出/教训 |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const session of ledger.keySessions) {
    lines.push("| " + session.shortId + " | " + esc(session.id) + " | " + session.date + " | " + esc(session.ask) + " | " + esc(session.outcome) + " |");
  }
  lines.push("");
  lines.push("## 6. 维护");
  lines.push("");
  lines.push("- 新增事故：先落 `qianxing/knowledge/field-notes.json`，再在账本补条目（source.ref 必须对应）；");
  lines.push("- P0/P1 条目必须 machine 或 docs-only + taskId；禁止只写「已记录」；");
  lines.push("- 复发：同一根因第二次出现，先升级 gate/test/模板，再改项目；");
  lines.push("- 校验：`node scripts/qianxing-p0.mjs --check`（含文档互锁；test/qianxing-p0.test.js 含负例）。");
  return lines.join("\n") + "\n";
}

export function renderQuality(quality) {
  const lines = [];
  lines.push("# 千星质量基准（QUALITY-BAR）");
  lines.push("");
  lines.push("> 本文件由 `scripts/qianxing-p0.mjs --write` 从 `experience/p0/quality-bar.json` 生成，不要手改。");
  lines.push("> 状态：" + quality.version + " · " + quality.status + "；工程口径可执行，创作/质量/降级阈值由用户确认（§4）。");
  lines.push("> 依据：任务书 §8；B0 约束 [XIANGQI-B0-CONSTRAINTS.md](./XIANGQI-B0-CONSTRAINTS.md)。");
  lines.push("");
  lines.push("## 1. 套件指标");
  lines.push("");
  lines.push("| id | 指标 | 锚点 | 门槛 | 度量 | 证据形态 | 门禁 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- |");
  for (const item of quality.suite) {
    lines.push("| " + item.id + " | " + esc(item.name) + " | " + esc(item.anchor) + " | " + esc(item.threshold) + " | " + esc(item.metric) + " | " + esc(item.evidenceForm) + " | " + esc(item.gate) + " |");
  }
  lines.push("");
  lines.push("## 2. 象棋维度");
  lines.push("");
  lines.push("| id | 维度 | 锚点 | 门槛 | 度量 | 证据形态 | 门禁 | 当前 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const item of quality.xiangqi) {
    lines.push("| " + item.id + " | " + esc(item.name) + " | " + esc(item.anchor) + " | " + esc(item.threshold) + " | " + esc(item.metric) + " | " + esc(item.evidenceForm) + " | " + esc(item.gate) + " | " + item.current + " |");
  }
  lines.push("");
  lines.push("## 3. 测量纪律");
  lines.push("");
  lines.push("- `current` 是当前证据状态，不是目标；目标只看 `threshold`。");
  lines.push("- 每个 metric 必须落到文件/命令/截图；无法测量的维度不允许写进 bar。");
  lines.push("- 同一个功能点不允许只报一个证据类型；工程轨（测试/回读/编译）与价值轨（玩家可观察/试玩）分开记。");
  lines.push("- 没有证据时写 unknown，不写「应该没问题」；unknown 是合法状态。");
  lines.push("");
  lines.push("## 4. 待用户确认的决策");
  lines.push("");
  lines.push("| id | 问题 | 选项 | 建议 | 阻塞 |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const decision of quality.openDecisions) {
    lines.push("| " + decision.id + " | " + esc(decision.question) + " | " + esc(decision.options.join(" / ")) + " | " + esc(decision.proposed) + " | " + esc(decision.blocks) + " |");
  }
  lines.push("");
  lines.push("## 5. 维护");
  lines.push("");
  lines.push("- 阈值变化：先改 JSON，再 `--write`；涉及目标/验收的变更要 ADR + 用户确认；");
  lines.push("- 新增维度必须有 anchor/threshold/metric/evidenceForm/gate，否则门禁红；");
  lines.push("- 校验：`node scripts/qianxing-p0.mjs --check` + `node --test test/qianxing-p0.test.js`。");
  return lines.join("\n") + "\n";
}

export function renderFailures(failures) {
  const lines = [];
  lines.push("# 千星失败案例库（FAILURE-CASES）");
  lines.push("");
  lines.push("> 本文件由 `scripts/qianxing-p0.mjs --write` 从 `experience/p0/failure-cases.json` 生成，不要手改。");
  lines.push("> 用途：新会话开工前对照；每个案例必须能指到证据、当前防线和剩余缺口。");
  lines.push("> 依据：任务书 §2（上一版失败复盘）、§7（经验资产化）。");
  lines.push("");
  lines.push("## 1. 分类");
  lines.push("");
  lines.push("| 类别 | 定义 |");
  lines.push("| --- | --- |");
  for (const category of failures.categories) lines.push("| " + esc(category.name) + "（`" + category.id + "`） | " + esc(category.definition) + " |");
  lines.push("");
  lines.push("## 2. 案例");
  lines.push("");
  for (const item of failures.cases) {
    lines.push("### " + item.id + " · " + esc(item.title));
    lines.push("");
    lines.push("- 类别：" + item.category);
    lines.push("- 发生了什么：" + esc(item.happened));
    lines.push("- 根因：" + esc(item.rootCause));
    lines.push("- 教训：" + esc(item.lesson));
    lines.push("- 当前防线：" + esc(item.defense) + "（" + item.defenseStatus + "）");
    lines.push("- 防线边界：" + esc(item.defenseLimits));
    lines.push("- 剩余缺口：" + esc(item.remainingGap));
    lines.push("- 证据：" + (item.evidence || []).map((ref) => "`" + ref + "`").join(" · "));
    lines.push("- 关键会话：" + (item.sessionRefs || []).join(" · "));
    if (item.gate) lines.push("- 门禁：" + "`" + item.gate + "`");
    if (item.taskId) lines.push("- 任务：" + item.taskId);
    lines.push("");
  }
  lines.push("## 3. 使用方式");
  lines.push("");
  lines.push("- 开工前读本文件 + 经验账本，不要从零想；");
  lines.push("- 发现新失败：先补 `failure-cases.json`，再补 gate/test；只写文档视为未落地；");
  lines.push("- 假绿案例必须能指向一个会红的 gate/test；没有就开任务，不能关闭案例；");
  lines.push("- 校验：`node scripts/qianxing-p0.mjs --check`。");
  return lines.join("\n") + "\n";
}

export function renderCapabilities(capabilities) {
  const lines = [];
  lines.push("# 千星生产链路能力矩阵（PRODUCTION CAPABILITIES）");
  lines.push("");
  lines.push("> 本文件由 `scripts/qianxing-p0.mjs --write` 从 `experience/p0/production-capabilities.json` 生成，不要手改。");
  lines.push("> 状态：verified=本轮实际跑通且有可复现证据；candidate=仅有结构/历史证据或有阻断缺口；unknown=无证据。");
  lines.push("> 依据：任务书 §6 生产线、§9 P0-05、附录 B。");
  lines.push("> 原始取证：[capability-probes/REPORT.md](../experience/p0/capability-probes/REPORT.md) · [probes.json](../experience/p0/capability-probes/probes.json)。");
  lines.push("");
  lines.push("## 1. 状态口径");
  lines.push("");
  lines.push("- **verified**：证据路径存在、探测命令可复跑、没有阻断缺口；单测/结构检查不算真机。");
  lines.push("- **candidate**：有测试或历史证据，但缺真机/端到端/本轮探测；必须写缺口与承接任务。");
  lines.push("- **unknown**：没有可用证据，或宿主/模拟器不可达；必须写缺口与承接任务。");
  lines.push("");
  if (capabilities.environment) {
    const env = capabilities.environment;
    lines.push("环境与基线：");
    lines.push("");
    lines.push("| 项 | 值 |");
    lines.push("| --- | --- |");
    if (env.repoHead) lines.push("| 仓库 head | " + esc(env.repoHead) + " |");
    if (env.node) lines.push("| Node | " + esc(env.node) + " |");
    if (env.host) lines.push("| 宿主 | " + esc(env.host.root) + " · " + esc(env.host.commit) + " · built=" + env.host.built + " · " + env.host.commands + " 命令 |");
    if (env.simulator) lines.push("| 模拟器 | " + esc(env.simulator) + " |");
    if (env.probeMap) lines.push("| 探测地图 | " + env.probeMap + " · sha256 " + esc(env.probeMapSha256 || "") + " |");
    if (env.constraints) lines.push("| 约束 | " + esc(env.constraints) + " |");
    lines.push("");
  }
  lines.push("## 2. 矩阵");
  lines.push("");
  lines.push("| id | 能力 | 状态 | 证据 | 缺口 | 承接 | 检查日期 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- |");
  for (const item of capabilities.capabilities) {
    lines.push("| " + item.id + " | " + esc(item.name) + " | " + item.status + " | " + esc((item.evidence || []).join(" · ")) + " | " + esc((item.gaps || []).join("；")) + " | " + (item.nextTask || "-") + " | " + item.checkedAt + " |");
  }
  lines.push("");
  lines.push("## 3. 逐项探测记录");
  lines.push("");
  for (const item of capabilities.capabilities) {
    lines.push("### " + item.id + " · " + esc(item.name));
    lines.push("");
    lines.push("- 状态：" + item.status);
    lines.push("- 检查日期：" + item.checkedAt);
    for (const probe of item.probe || []) {
      if (typeof probe === "string") lines.push("- 探测：" + esc(probe));
      else lines.push("- 探测：`" + esc(probe.command) + "` → " + esc(probe.result));
    }
    lines.push("- 证据：" + ((item.evidence || []).length ? item.evidence.map((ref) => "`" + ref + "`").join(" · ") : "（无）"));
    lines.push("- 缺口：" + ((item.gaps || []).length ? item.gaps.map(esc).join("；") : "（无阻断缺口）"));
    if (item.nextTask) lines.push("- 承接：" + item.nextTask);
    if (item.notes) lines.push("- 说明：" + esc(item.notes));
    lines.push("");
  }
  lines.push("## 4. 维护");
  lines.push("");
  lines.push("- 只有本轮实际跑通或仓库内有可复跑证据时才可标 verified；不得把历史宣称当验证。");
  lines.push("- 宿主 commit 变化后，verified 需要重跑并更新 checkedAt；");
  lines.push("- 校验：`node scripts/qianxing-p0.mjs --check`。");
  lines.push("");
  lines.push("## 5. 勘误与路径级更正（2026-12-07 追加）");
  lines.push("");
  lines.push("- **本文件是 P0-05 只读取证轮（2026-12-07 03:00）的快照**，其中 gia / ui 的「阻断」只对 **GIA CLI 导入（`sim:import --apply`）** 成立（我们的包 62/62 UNSUPPORTED，tetris 官方整合包同样全 UNSUPPORTED）；位置：`../docs/foundation/PATH-MATRIX.md`。");
  lines.push("- 客户端控件模板/容器/控件落地**并非不支持**：2026-12-05 lua 会话已由用户+AI 用「shapefit `import.mjs` 直写 .gil 模板+实例」+「`assets:ui container instantiate`」+「`assets:ui create --on container:<实例节点>`」+「`assets:scripts register/update/mount`」完成并真机试玩（图元交互/按钮/标签）。证据：`../experience/foundation/reference/LUA-SESSION-PATH.md`、`../qianxing/shapefit/examples/runtime-test/README.md`、`../experience/evidence/2026-12-05-shapefit-import/REPORT.md`（八判据 8/8）。");
  lines.push("- 「新建裸 client-container 后直接 `--on container:<id>` 追加」失败（f503 成员表缺失）也只代表这一种目标对象，不代表能力不可用；追加目标是**实例节点**或**模板节点**。");
  lines.push("- 能力终态与证据以 `../experience/foundation/FOUNDATION-MATRIX.json`（F7）与 PATH-MATRIX 为准；本快照的 candidate 状态不代表能力终态。");
  lines.push("");
  return lines.join("\n") + "\n";
}

export function renderP0Docs(data) {
  return {
    ledger: renderLedger(data.ledger),
    quality: renderQuality(data.quality),
    failures: renderFailures(data.failures),
    capabilities: renderCapabilities(data.capabilities),
  };
}

export function checkRenderedDocs(data, root, errors) {
  const rendered = renderP0Docs(data);
  for (const [key, content] of Object.entries(rendered)) {
    const rel = P0_PATHS.docs[key];
    const file = path.join(root, rel);
    if (!existsSync(file)) {
      errors.push("docs：" + rel + " 不存在，请运行 node scripts/qianxing-p0.mjs --write");
      continue;
    }
    const onDisk = readFileSync(file, "utf8");
    if (onDisk !== content) errors.push("docs：" + rel + " 与 JSON 不一致（不要手改，运行 --write）");
  }
}

export function writeP0Docs(data, root = ROOT) {
  const rendered = renderP0Docs(data);
  for (const [key, content] of Object.entries(rendered)) {
    const file = path.join(root, P0_PATHS.docs[key]);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return Object.values(P0_PATHS.docs);
}

function main(argv) {
  const root = process.cwd();
  const write = argv.includes("--write");
  const check = argv.includes("--check");
  const json = argv.includes("--json");
  let data;
  try {
    data = loadP0(root);
  } catch (error) {
    console.error("P0 数据加载失败：" + error.message);
    process.exitCode = 1;
    return;
  }
  if (write) {
    const files = writeP0Docs(data, root);
    console.log("已生成：" + files.join(" · "));
  }
  const { errors, summary } = validateP0(data, root);
  if (check) checkRenderedDocs(data, root, errors);
  if (errors.length > 0) {
    console.error("P0 门禁失败（" + errors.length + "）：");
    for (const error of errors) console.error("  - " + error);
    process.exitCode = 1;
    return;
  }
  if (json) {
    console.log(JSON.stringify({
      ledger: summary,
      quality: { suite: data.quality.suite.length, xiangqi: data.quality.xiangqi.length, openDecisions: data.quality.openDecisions.length },
      failures: { cases: data.failures.cases.length },
      capabilities: data.capabilities.capabilities.reduce((acc, item) => ((acc[item.status] = (acc[item.status] || 0) + 1), acc), {}),
      candidates: { candidates: data.candidates.candidates.length, fieldNotesMapped: data.candidates.fieldNoteSessionMapping.length },
    }, null, 2));
    return;
  }
  console.log("P0 ok · 账本 " + summary.total + " 条（P0/P1 " + summary.p0p1 + "：machine " + summary.p0p1Machine + " / docs-only+task " + summary.p0p1DocsOnlyWithTask + "）");
  console.log("  质量基准 套件 " + data.quality.suite.length + " / 象棋 " + data.quality.xiangqi.length + " · 待定 " + data.quality.openDecisions.length);
  console.log("  失败案例 " + data.failures.cases.length + " · 能力矩阵 " + data.capabilities.capabilities.length + " · 候选 " + data.candidates.candidates.length);
  if (check) console.log("  文档互锁与合同结构通过（--check）");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));

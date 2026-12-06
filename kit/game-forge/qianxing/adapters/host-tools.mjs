// qianxing/adapters/host-tools.mjs — 宿主根 + 宿主工具解析器（零依赖、只读）
//
// 为什么存在（ADR-0010 / docs/QIANXING-ABSORB.md D1）：
//   套件不复制宿主 .gil/.gia 内核，但必须能在「宿主可配置」的前提下找到它。
//   以前默认路径写死在 qianxing/adapters/host.mjs / scripts/qianxing-l0|l1|decode-check.mjs：
//   换机器、宿主升级、CI 无宿主时，错误发生在深处（ERR_MODULE_NOT_FOUND），看不出
//   「缺哪个工具、影响哪条用例、怎么配」。本模块是唯一解析入口，fail-closed 且错误可操作。
//
// 解析顺序（跨仓契约 T-20261206-05，2026-12-06 Lead 对齐）：
//   resolveHostRoot(): env QIANXING_HOST_ROOT（MetaForge 口径）
//                    → env QIANXING_HOST（套件原生名）
//                    → <projectRoot>/qianxing.config.json 的 hostRoot（兼容旧名 qianxing.host.json；
//                      相对路径按项目根解析，不按 shell cwd）
//                    → sources.json.hostRoot（记录值兜底，source=recorded，不是默认值）
//                    → 抛 HostToolError(HOST_ROOT_MISSING)
//   resolveHostTool(name): env QIANXING_HOST_TOOLS 的目录列表
//                    → qianxing/tools/vendor/<name>
//                    → <hostRoot>/tools/<name>
//                    → 抛 HostToolError(HOST_TOOL_MISSING)
//
// 约束：只用 node:fs / node:path / node:url；不探测写死的绝对路径。

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, "..", "..");
export const VENDOR_DIR = path.join(REPO_ROOT, "qianxing", "tools", "vendor");
export const CONFIG_FILE = "qianxing.config.json";
export const LEGACY_CONFIG_FILE = "qianxing.host.json";
export const CONFIG_FILES = [CONFIG_FILE, LEGACY_CONFIG_FILE];
export const SOURCES_FILE = path.join(REPO_ROOT, "qianxing", "knowledge", "sources.json");

const HOST_MARKERS = ["bin/gsts.mjs", "src/cli/gsts.ts", "tools/qax-diff.mjs"];

export const ROOT_REMEDY =
  "设置 QIANXING_HOST_ROOT=<宿主根>（MetaForge 口径）或 QIANXING_HOST=<宿主根>（套件原生名），" +
  "或在项目根 qianxing.config.json 写 {\"schemaVersion\":1,\"hostRoot\":\"<宿主根>\"}；" +
  "sources.json.hostRoot 只是记录值，不是默认值（解析顺序见 qianxing/adapters/host-tools.mjs）";
export const TOOL_REMEDY =
  "把该工具 vendor 到 qianxing/tools/vendor/<name>，或设置 QIANXING_HOST_TOOLS=<含该工具的目录>（可多个，按 " +
  "path.delimiter 分隔），或用 QIANXING_HOST_ROOT / QIANXING_HOST / 项目根 qianxing.config.json 指向完整宿主 checkout";

/** 套件实际依赖的宿主工具清单（CLI 报告与错误里的「影响哪条用例」都读这里）。 */
export const TOOL_CATALOG = [
  { name: "qax-diff.mjs", useCases: ["shapefit GIA → .gil 导入差分", "L1/真机 .gil 差分取证"] },
  { name: "qax-scan.mjs", useCases: ["存量 .gil 证据扫描（先扫再差分）"] },
  { name: "decode-gia.ts", useCases: ["注入产物字节级断言（scripts/qianxing-decode-check.mjs）"] },
  { name: "qax-anim-set.mjs", useCases: ["界面动效 98/99 组件写回候选（宿主写路径）"] },
  { name: "list-gil-node-graphs.ts", useCases: ["节点图清点"] },
  { name: "parse-gil-node-graph.ts", useCases: ["真实图结构/执行流解释"] },
  { name: "explain-gil-node-graph.ts", useCases: ["节点图逻辑解释"] },
  { name: "diff-gil-files.ts", useCases: ["两份 .gil 的节点图/复合差分"] },
  { name: "compare-gil-node-graph.ts", useCases: ["节点图按 blob sha 比较"] },
  { name: "decode-gil-raw.ts", useCases: [".gil 原始 wire 解码"] },
  { name: "scan-gil-signals.ts", useCases: ["信号注册表扫描"] },
  { name: "coverage.ts", useCases: ["宿主能力覆盖/缺口扫描"] },
  { name: "gap-scan.ts", useCases: ["缺口扫描"] },
  { name: "inject-composite-pin.ts", useCases: ["复合节点引脚注入（写）"] },
  { name: "merge-gil-composite.ts", useCases: ["复合图合并（写）"] },
  { name: "gil-ui-diff.mjs", useCases: ["UI/脚本登记表差分（内部 npx tsx 调宿主）"] },
];

const USE_CASES = new Map(TOOL_CATALOG.map((entry) => [entry.name, entry.useCases]));

// 跨仓契约要求错误至少点名 plan / apply / 真机 smoke 三条用例。
const PHASE_USE_CASES = [
  "plan（qianxing/plan.mjs 的宿主步骤排布）",
  "apply（qianxing/apply.mjs 的宿主装配与回读）",
  "真机 smoke（scripts/qianxing-l1.mjs 临时图 / 试玩回路）",
];
const ROOT_USE_CASES = [
  ...PHASE_USE_CASES,
  "shapefit 导入与 .gil 差分（qax-diff/qax-scan）",
  "注入产物字节断言（scripts/qianxing-decode-check.mjs）",
  "L0 只读冒烟（scripts/qianxing-l0.mjs）",
];

/** 带 code / searched / remedy / affectedUseCases 的可操作错误。 */
export class HostToolError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "HostToolError";
    this.code = code;
    this.searched = Array.isArray(details.searched) ? details.searched : [];
    this.remedy = details.remedy ?? "";
    this.affectedUseCases = Array.isArray(details.affectedUseCases) ? details.affectedUseCases : [];
    this.source = details.source ?? null;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      searched: this.searched,
      remedy: this.remedy,
      affectedUseCases: this.affectedUseCases,
      source: this.source,
    };
  }
}

export function isHostToolError(error) {
  return error instanceof HostToolError;
}

function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function isDir(file) {
  try {
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** 宿主 checkout 的判定标记：bin/gsts.mjs、src/cli/gsts.ts、tools/qax-diff.mjs 其一。 */
export function looksLikeHostRoot(root) {
  if (!root || typeof root !== "string" || !isDir(root)) return false;
  return HOST_MARKERS.some((marker) => existsSync(path.join(root, marker)));
}

function rootPathOf(value) {
  if (typeof value === "string" && value.trim()) return path.resolve(value);
  if (value && typeof value === "object" && typeof value.root === "string" && value.root.trim()) return path.resolve(value.root);
  return null;
}

function rootMiss(searched, reason, source) {
  return new HostToolError(
    "HOST_ROOT_MISSING",
    "找不到可用的 genshin-ts 宿主根：" + reason + "。已查找：" +
      (searched.length ? searched.map((item) => item.path + "（" + item.source + "）").join("、") : "（无候选）") +
      "。受影响用例：" + ROOT_USE_CASES.join("；") + "。",
    { searched, remedy: ROOT_REMEDY, affectedUseCases: ROOT_USE_CASES, source: source ?? null },
  );
}

function acceptRoot(root, source, searched, extra = {}) {
  if (!looksLikeHostRoot(root)) {
    throw rootMiss(searched.slice(), source + " 指向 " + root + "，但该目录不存在或缺少宿主标记（bin/gsts.mjs / src/cli/gsts.ts / tools/qax-diff.mjs）", source);
  }
  return { root: root, source: source, searched: searched, ...extra };
}

/**
 * 解析宿主根。显式来源（options.hostRoot / env / qianxing.host.json）配错时 fail-closed；
 * sources.json 只作为「记录值」兜底，命中时 source=recorded。
 * @param {{hostRoot?: string|{root:string}, projectRoot?: string, env?: object, sourcesPath?: string}} [options]
 */
export function resolveHostRoot(options = {}) {
  const env = options.env ?? process.env;
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd());
  const searched = [];
  const remember = (root, source, origin) => {
    searched.push({ path: root, source: source, origin: origin });
  };

  const explicit = rootPathOf(options.hostRoot);
  if (explicit) {
    remember(explicit, "explicit", "options.hostRoot");
    return acceptRoot(explicit, "explicit", searched, { projectRoot });
  }

  // 1) MetaForge 口径
  const envRoot = typeof env.QIANXING_HOST_ROOT === "string" ? env.QIANXING_HOST_ROOT.trim() : "";
  if (envRoot) {
    const root = path.resolve(projectRoot, envRoot);
    remember(root, "env", "QIANXING_HOST_ROOT");
    return acceptRoot(root, "env", searched, { projectRoot });
  }

  // 2) 套件原生名（qianxing/host/detect.mjs 的历史变量）
  const legacyEnvRoot = typeof env.QIANXING_HOST === "string" ? env.QIANXING_HOST.trim() : "";
  if (legacyEnvRoot) {
    const root = path.resolve(projectRoot, legacyEnvRoot);
    remember(root, "env", "QIANXING_HOST");
    return acceptRoot(root, "env", searched, { projectRoot });
  }

  // 3) 项目根配置：qianxing.config.json（新）→ qianxing.host.json（旧名兼容）；相对路径按项目根
  for (const name of CONFIG_FILES) {
    const configPath = path.join(projectRoot, name);
    remember(configPath, "config", name);
    if (!existsSync(configPath)) continue;
    const config = readJson(configPath);
    if (!config || typeof config.hostRoot !== "string" || !config.hostRoot.trim()) {
      throw rootMiss(searched, name + " 缺少 hostRoot 字符串（" + configPath + "）", "config");
    }
    const root = path.resolve(projectRoot, config.hostRoot);
    remember(root, "config", configPath);
    return acceptRoot(root, "config", searched, { projectRoot, configPath });
  }

  // 4) sources.json 记录值兜底（不是默认值；命中时 source=recorded）
  const sourcesPath = options.sourcesPath ? path.resolve(options.sourcesPath) : SOURCES_FILE;
  remember(sourcesPath, "recorded", "sources.json.hostRoot");
  if (existsSync(sourcesPath)) {
    const sources = readJson(sourcesPath);
    if (sources && typeof sources.hostRoot === "string" && sources.hostRoot.trim()) {
      const root = path.resolve(projectRoot, sources.hostRoot);
      remember(root, "recorded", sourcesPath);
      if (looksLikeHostRoot(root)) return { root: root, source: "recorded", searched, projectRoot, sourcesPath };
    }
  }

  throw rootMiss(searched, "QIANXING_HOST_ROOT、QIANXING_HOST、qianxing.config.json（兼容 qianxing.host.json）、sources.json.hostRoot 均未命中可用目录", null);
}

function envToolDirs(value) {
  if (typeof value !== "string" || !value.trim()) return [];
  // 只认平台分隔符：Windows 是 ";"，POSIX 是 ":"。不要把带 / 的单个路径再拆开（C:/x 会被拆坏）。
  return value
    .split(path.delimiter)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * 解析一个宿主工具：env QIANXING_HOST_TOOLS → vendor → <hostRoot>/tools → 抛错。
 * @param {string} name 工具文件名（不含目录；如 qax-diff.mjs）
 * @param {{hostRoot?: string|{root:string}, projectRoot?: string, env?: object, sourcesPath?: string, useCases?: string[]}} [options]
 */
export function resolveHostTool(name, options = {}) {
  const env = options.env ?? process.env;
  const useCases = options.useCases ?? USE_CASES.get(name) ?? ["未登记的宿主工具调用"];
  if (!name || typeof name !== "string" || /[\\/]/.test(name)) {
    throw new HostToolError("HOST_TOOL_MISSING", "工具名非法：" + String(name) + "（必须是 tools/ 下的文件名，不含目录）", {
      sought: name,
      remedy: TOOL_REMEDY,
      affectedUseCases: [...new Set([...useCases, ...PHASE_USE_CASES])],
    });
  }
  const searched = [];

  // 显式配错的宿主根要立刻报错；但只有 vendor 的环境（CI/新机器）不应被宿主缺失拦住。
  const envRootConfigured =
    (typeof env.QIANXING_HOST_ROOT === "string" && env.QIANXING_HOST_ROOT.trim()) ||
    (typeof env.QIANXING_HOST === "string" && env.QIANXING_HOST.trim());
  if (!options.hostRoot && envRootConfigured) {
    resolveHostRoot({ ...options, env });
  }

  for (const dir of envToolDirs(env.QIANXING_HOST_TOOLS)) {
    const file = path.join(dir, name);
    searched.push({ path: file, source: "env" });
    if (isFile(file)) return { name: name, path: file, source: "env", searched: searched };
  }

  const vendor = path.join(VENDOR_DIR, name);
  searched.push({ path: vendor, source: "vendor" });
  if (isFile(vendor)) return { name: name, path: vendor, source: "vendor", searched: searched };

  let host;
  try {
    host = rootPathOf(options.hostRoot)
      ? acceptRoot(rootPathOf(options.hostRoot), "explicit", searched)
      : resolveHostRoot({ ...options, env });
  } catch (error) {
    if (error instanceof HostToolError && error.code === "HOST_ROOT_MISSING") {
      throw new HostToolError(
        "HOST_ROOT_MISSING",
        error.message + " 同时找不到工具 " + name + "（受影响用例：" + useCases.join("；") + "）。",
        { searched: error.searched, remedy: error.remedy, affectedUseCases: [...new Set([...useCases, ...PHASE_USE_CASES])], source: error.source },
      );
    }
    throw error;
  }

  const hostFile = path.join(host.root, "tools", name);
  searched.push({ path: hostFile, source: "host" });
  if (isFile(hostFile)) {
    return { name: name, path: hostFile, source: "host", hostRoot: host.root, hostSource: host.source, searched: searched };
  }

  throw new HostToolError(
    "HOST_TOOL_MISSING",
    "宿主工具缺失：" + name + "。受影响用例：" + useCases.join("；") + "。已查找：" +
      searched.map((item) => item.path + "（" + item.source + "）").join("、") + "。",
    { searched, remedy: TOOL_REMEDY, affectedUseCases: [...new Set([...useCases, ...PHASE_USE_CASES])], source: host.source },
  );
}

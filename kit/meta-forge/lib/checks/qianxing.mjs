// qianxing-host / qianxing-kit / qianxing-task：千星奇域（kind=qianxing）的三个领域检查。
// 定位：L0 只做**文件级**核对（读 qianxing.config.json、看宿主 CLI 是否存在、数任务卡），
// 不 import 套件代码、不猜宿主内部结构、不复刻 plan/build/apply。
// 口径：缺宿主/套件只给 warning 并点名影响与修复——写成 error 会逼人「为绿灯删检查」；
// 只有「hostRoot 真实存在但里面没有宿主 CLI」这种指错目录的情况才是 error。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { validateQianxingConfig } from '../core/schema.mjs';
import { issue } from '../memory/data.mjs';

export const QIANXING_CONFIG_FILE = 'qianxing.config.json';
export const QIANXING_KIT_DIR = 'forge-kit';
export const QIANXING_KIT_ENTRY = 'bin/forge.mjs';
export const HOST_CLI_CANDIDATES = ['bin/gsts.mjs', 'dist/src/cli/gsts.js'];
export const HOST_ROOT_ENV_NAMES = ['QIANXING_HOST_ROOT', 'QIANXING_HOST'];
export const QIANXING_IMPACT = '影响宿主 plan/apply 与真机验收（本地的设计、单测、metaf check 不受影响）';
export const FIX_HOST = 'export QIANXING_HOST_ROOT=<宿主根目录>（套件也认 QIANXING_HOST）；或把 qianxing.config.json 的 hostRoot 填上、hostRootSource 改 config';
export const FIX_KIT = '用 dsh-forge-pack 插件 init 铺 forge-kit/，或把套件 checkout 的 bin/lib 放到 forge-kit/（MetaForge 不 vendor 套件）';

function makeCheck(id, severity) {
  return { id, severity: severity || 'warning', errors: [], warnings: [], detail: '' };
}
function addError(check, path, message) { check.errors.push({ path, message }); }
function addWarning(check, path, message) { check.warnings.push({ path, message }); }
function finish(check, detail) { check.detail = detail || ""; check.ok = check.errors.length === 0; return check; }

function isDir(dir) {
  try { return statSync(dir).isDirectory(); } catch (err) { return false; }
}

function isFile(file) {
  try { return statSync(file).isFile(); } catch (err) { return false; }
}

export function isQianxingProject(config, adapter) {
  const kind = config && config.kind;
  const adapterName = adapter && adapter.name ? adapter.name : null;
  return kind === 'qianxing' || adapterName === 'qianxing';
}

export function readQianxingConfig(root) {
  const file = join(root, QIANXING_CONFIG_FILE);
  if (!isFile(file)) return { exists: false, value: null, invalid: false, path: QIANXING_CONFIG_FILE };
  let text = "";
  try { text = readFileSync(file, "utf8"); } catch (err) {
    return { exists: true, value: null, invalid: true, error: err && err.message ? err.message : String(err), path: QIANXING_CONFIG_FILE };
  }
  try {
    return { exists: true, value: JSON.parse(text), invalid: false, path: QIANXING_CONFIG_FILE };
  } catch (err) {
    return { exists: true, value: null, invalid: true, error: err && err.message ? err.message : String(err), path: QIANXING_CONFIG_FILE };
  }
}

// 宿主根目录来源优先级：env（QIANXING_HOST_ROOT → QIANXING_HOST）> qianxing.config.json 的 hostRoot。
// 相对路径按项目根解析（不按 shell cwd，避免同一配置在不同 shell 里指到不同地方）。
export function resolveHostRoot(root, config, env) {
  const source = env && typeof env === 'object' ? env : process.env;
  for (const name of HOST_ROOT_ENV_NAMES) {
    const raw = source && typeof source[name] === "string" ? source[name].trim() : "";
    if (raw) return { raw, root: resolve(root, raw), source: "env", envName: name };
  }
  const fromConfig = config && typeof config.hostRoot === "string" ? config.hostRoot.trim() : "";
  if (fromConfig) return { raw: fromConfig, root: resolve(root, fromConfig), source: "config", envName: null };
  return { raw: "", root: "", source: "unset", envName: null };
}

export function listTaskCards(root) {
  try {
    return readdirSync(join(root, "project", "tasks")).filter((name) => /^T-\d{8}-\d{2}\.json$/.test(name)).sort();
  } catch (err) {
    return [];
  }
}

// 一次性盘点：check 三项与 doctor 共用（进度一致，不各读一套）。
export function inspectQianxing(root, options = {}) {
  const loaded = readQianxingConfig(root);
  const config = loaded.value || null;
  const host = resolveHostRoot(root, config, options.env);
  const hostExists = host.root ? isDir(host.root) : false;
  const hostCli = hostExists ? (HOST_CLI_CANDIDATES.find((rel) => isFile(join(host.root, rel))) || null) : null;
  const rawKit = config && typeof config.suiteKit === "string" && config.suiteKit.trim() ? config.suiteKit.trim() : QIANXING_KIT_DIR;
  const kitDir = resolve(root, rawKit);
  const kit = { name: rawKit, dir: kitDir, exists: isDir(kitDir), entry: isFile(join(kitDir, QIANXING_KIT_ENTRY)) };
  return { config: loaded, value: config, host: { ...host, exists: hostExists, cli: hostCli }, kit, tasks: listTaskCards(root) };
}

const NOT_APPLICABLE = "不适用（adapter=";

export function checkQianxingHost(ctx) {
  const check = makeCheck("qianxing-host");
  const adapterName = ctx.adapter && ctx.adapter.name ? ctx.adapter.name : "generic";
  if (!isQianxingProject(ctx.config, ctx.adapter)) return finish(check, NOT_APPLICABLE + adapterName + "）");
  const info = inspectQianxing(ctx.root);
  if (!info.config.exists) {
    addWarning(check, QIANXING_CONFIG_FILE, issue("缺少 " + QIANXING_CONFIG_FILE + "（宿主/套件配置无处可读，" + QIANXING_IMPACT + "）", "metaf init --kind qianxing 会生成该文件；字段见 adapters/qianxing/ADAPTER.md §4"));
    return finish(check, "缺配置（warning）");
  }
  if (info.config.invalid) {
    addError(check, QIANXING_CONFIG_FILE, issue("JSON 解析失败：" + info.config.error, "修正 JSON 语法（2 空格缩进、结尾换行）"));
    return finish(check, "配置损坏");
  }
  const validation = validateQianxingConfig(info.value, QIANXING_CONFIG_FILE);
  for (const item of validation.errors) addError(check, QIANXING_CONFIG_FILE, item.path + "：" + item.message);
  if (!info.host.root) {
    addWarning(check, QIANXING_CONFIG_FILE, issue("宿主未配置（hostRoot 为空，且没有 QIANXING_HOST_ROOT/QIANXING_HOST）：" + QIANXING_IMPACT, FIX_HOST));
    return finish(check, "宿主未配置（warning）");
  }
  if (!info.host.exists) {
    addWarning(check, QIANXING_CONFIG_FILE, issue("hostRoot 不存在（" + info.host.source + "：" + info.host.raw + "）：" + QIANXING_IMPACT, "确认宿主目录后重配：" + FIX_HOST));
    return finish(check, "hostRoot 不存在（" + info.host.source + " · warning）");
  }
  if (!info.host.cli) {
    addError(check, QIANXING_CONFIG_FILE, issue("hostRoot 里找不到宿主 CLI（" + HOST_CLI_CANDIDATES.join(" 或 ") + "）：目录指错了，或这不是千星宿主仓库", "把 hostRoot 改成宿主仓库根目录（应含 bin/gsts.mjs 或 dist/src/cli/gsts.js）后重跑"));
    return finish(check, "hostRoot 缺宿主 CLI");
  }
  return finish(check, "hostRoot=" + info.host.source + " · CLI " + info.host.cli + " · 宿主可装配");
}

export function checkQianxingKit(ctx) {
  const check = makeCheck("qianxing-kit");
  const adapterName = ctx.adapter && ctx.adapter.name ? ctx.adapter.name : "generic";
  if (!isQianxingProject(ctx.config, ctx.adapter)) return finish(check, NOT_APPLICABLE + adapterName + "）");
  const info = inspectQianxing(ctx.root);
  if (!info.kit.exists) {
    addWarning(check, info.kit.name + "/", issue("套件 kit 未铺设：" + QIANXING_IMPACT + "，build 与知识库查询也不可用", FIX_KIT));
    return finish(check, "kit 未铺（warning）");
  }
  if (!info.kit.entry) {
    addError(check, info.kit.name + "/" + QIANXING_KIT_ENTRY, issue("kit 目录存在但缺入口 " + QIANXING_KIT_ENTRY + "（forge qianxing 无法运行）", "重铺套件 kit（删掉 " + info.kit.name + "/ 后用插件 init 重铺），或确认套件版本包含 bin/forge.mjs"));
    return finish(check, "kit 缺入口");
  }
  return finish(check, info.kit.name + "/" + QIANXING_KIT_ENTRY + " 可用");
}

export function checkQianxingTask(ctx) {
  const check = makeCheck("qianxing-task");
  const adapterName = ctx.adapter && ctx.adapter.name ? ctx.adapter.name : "generic";
  if (!isQianxingProject(ctx.config, ctx.adapter)) return finish(check, NOT_APPLICABLE + adapterName + "）");
  const info = inspectQianxing(ctx.root);
  if (!info.tasks.length) {
    addWarning(check, "project/tasks", issue("没有任务卡（写域、验收、交接都没有载体）", "npm run metaf -- task new --title \"...\"（或在 MetaForge 仓库跑 node bin/metaf.mjs task new）"));
    return finish(check, "0 张任务卡（warning）");
  }
  return finish(check, info.tasks.length + " 张任务卡（最新 " + info.tasks[info.tasks.length - 1] + "）");
}

// 给 metaf doctor 用的 findings（与 check 同一口径：缺宿主/套件只 warn）。
export function qianxingFindings(root, env) {
  const info = inspectQianxing(root, { env });
  const findings = [];
  if (!info.config.exists) {
    findings.push({ severity: "warn", id: "qianxing-config", path: QIANXING_CONFIG_FILE, message: "缺少 " + QIANXING_CONFIG_FILE + "（kind=qianxing 必须有宿主/套件配置）", action: FIX_HOST });
    return findings;
  }
  if (info.config.invalid) {
    findings.push({ severity: "error", id: "qianxing-config", path: QIANXING_CONFIG_FILE, message: "JSON 解析失败：" + info.config.error, action: "修正 JSON 后重跑 metaf doctor" });
    return findings;
  }
  const validation = validateQianxingConfig(info.value, QIANXING_CONFIG_FILE);
  for (const item of validation.errors) findings.push({ severity: "error", id: "qianxing-config", path: item.path, message: item.message, action: "按 adapters/qianxing/ADAPTER.md §4 修正 qianxing.config.json" });
  if (!info.host.root) {
    findings.push({ severity: "warn", id: "qianxing-host", path: QIANXING_CONFIG_FILE, message: "宿主未配置：" + QIANXING_IMPACT, action: FIX_HOST });
  } else if (!info.host.exists) {
    findings.push({ severity: "warn", id: "qianxing-host", path: QIANXING_CONFIG_FILE, message: "hostRoot 不存在（" + info.host.source + "：" + info.host.raw + "）", action: "确认宿主目录后重配：" + FIX_HOST });
  } else if (!info.host.cli) {
    findings.push({ severity: "error", id: "qianxing-host", path: QIANXING_CONFIG_FILE, message: "hostRoot 缺宿主 CLI（" + HOST_CLI_CANDIDATES.join(" 或 ") + "）", action: "把 hostRoot 改成宿主仓库根目录后重跑" });
  } else {
    findings.push({ severity: "info", id: "qianxing-host", path: QIANXING_CONFIG_FILE, message: "宿主已接（" + info.host.source + " · " + info.host.cli + "）", action: "" });
  }
  if (!info.kit.exists) {
    findings.push({ severity: "warn", id: "qianxing-kit", path: info.kit.name + "/", message: "套件 kit 未铺设（build/plan/apply 与知识库不可用）", action: FIX_KIT });
  } else if (!info.kit.entry) {
    findings.push({ severity: "error", id: "qianxing-kit", path: info.kit.name + "/" + QIANXING_KIT_ENTRY, message: "kit 缺入口 " + QIANXING_KIT_ENTRY, action: "重铺套件 kit" });
  }
  return findings;
}

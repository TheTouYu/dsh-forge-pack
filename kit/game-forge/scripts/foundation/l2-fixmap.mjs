#!/usr/bin/env node
// scripts/foundation/l2-fixmap.mjs — 把 L2 主体的「引擎需要的字段」落到一张已装配好的地图上（宿主写盘串行入口）
//
// 为什么需要这一步（2026-12-07 真机取证）：
//   宿主 `assets:ui create --type client-image` 的 donor 默认素材是 assetId=100005（宿主 src/image-editor/types.ts:
//   100005=five_point_star）⇒ 真机 161 个图元全是五角星；而文本/颜色/图片素材/锚点都没有 CLI 写面。
//   所以主体字段必须由「单一写者」直写 .gil：几何/文本/图片色由 l2-gilfix（→ gilpatch）写，
//   新 Lua 由宿主 assets:scripts update 写（三同步：inline f5 = external = Temp），最后 maps:resync。
//
// 链路（每一步都有回读断言，任一步红即 exit 1）：
//   1) l2-gilfix --dry-run  → spec.json + 图片三字段（imageColor/assetId/imageType）对当前 .gil 的只读断言
//   2) gilpatch --config <cfg> --write  → 写 .gil + maps:resync + 自身回读
//   3) assets:scripts update（新 Lua，--write）→ inline f5 + external + Temp 三同步
//   4) maps:resync → Save/Temp 同源
//   5) l2-gilfix --dry-run 再跑一次 → 证明脚本更新重写 .gil 之后图片三字段仍在、assetId 仍等于规格
//   6) Lua 三同步对账：源文件 sha == Save 内联 f5 sha == external（去 BOM）sha == Temp 内联 f5 sha
//
// 用法：
//   node scripts/foundation/l2-fixmap.mjs --map-id 1073741884 [--ui-evidence <evidence.json>]
//        [--player-id 110170759] [--write] [--record experience/foundation/l2] [--json]
// 默认 dry-run（只跑第 1 步，不写盘）。--write 才写宿主。
//
// 纪律：写盘前要求 .gil 最后修改时间 age ≥ --min-age-ms（默认 2000，防与编辑器保存撞车）；
//       gilpatch 自己会备份。退出码 0 全绿 / 1 断言红 / 2 参数或环境错。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { REPO_ROOT, resolveHostRoot } from "../../qianxing/adapters/host-tools.mjs";
import {
  buildUiConfigSource,
  extractScriptEntries,
  judgeLuaSync,
  sha256OfBuffer,
  stripUtf8Bom,
} from "./l2-ui.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULTS = Object.freeze({ mapId: 1073741884, playerId: 110170759, minAgeMs: 2000 });
const LUA_SCRIPT_NAME = "l2-subject";
const LUA_SOURCE_PATH = "qianxing/lua/l2-subject.lua";
const UI_EVIDENCE_ROOT = path.join("qianxing", "out", "foundation-l2-ui");
export const FIXMAP_SCHEMA_VERSION = 1;
export const FIXMAP_KIND = "foundation-l2-fixmap";

function parseArgs(argv) {
  const out = { mapId: DEFAULTS.mapId, playerId: DEFAULTS.playerId, write: false, json: false, record: null, uiEvidence: null, out: null, minAgeMs: DEFAULTS.minAgeMs };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw Object.assign(new Error(arg + " 缺值"), { code: "ARGS_INVALID" });
      return value;
    };
    if (arg === "--map-id") out.mapId = Number(next());
    else if (arg === "--player-id") out.playerId = Number(next());
    else if (arg === "--ui-evidence") out.uiEvidence = next();
    else if (arg === "--out") out.out = next();
    else if (arg === "--record") out.record = next();
    else if (arg === "--min-age-ms") out.minAgeMs = Number(next());
    else if (arg === "--write") out.write = true;
    else if (arg === "--dry-run") out.write = false;
    else if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  if (!Number.isSafeInteger(out.mapId) || out.mapId <= 0) throw Object.assign(new Error("--map-id 非法"), { code: "ARGS_INVALID" });
  if (!Number.isSafeInteger(out.playerId) || out.playerId <= 0) throw Object.assign(new Error("--player-id 非法"), { code: "ARGS_INVALID" });
  return out;
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function runNode(args, { timeoutMs = 600000 } = {}) {
  const result = spawnSync(process.execPath, args, { cwd: REPO_ROOT, encoding: "utf8", timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  return {
    ok: result.status === 0 && !result.error,
    exitCode: typeof result.status === "number" ? result.status : null,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
    error: result.error ? String(result.error.message ?? result.error) : null,
  };
}

function parseJsonTail(text) {
  const raw = String(text ?? "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** LocalLow/<region>/<playerId>/BeyondLocal/... 下的地图 .gil（与宿主同口径）。 */
function gilPathFor({ playerId, mapId }) {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const localLow = path.join(path.dirname(localAppData), "LocalLow");
  for (const [region, name] of [["China", "原神"], ["Global", "Genshin Impact"]]) {
    const file = path.join(localLow, "miHoYo", name, "BeyondLocal", String(playerId), "Beyond_Local_Save_Level", String(mapId), mapId + ".gil");
    if (existsSync(file)) return { file, region };
  }
  return { file: null, region: null };
}

/** Temp 是 Save_Level 的兄弟目录（宿主 tempDirOf 同口径）。 */
function tempGilPathFor(gilPath, mapId) {
  const marker = String(gilPath).includes("BeyondLocal") ? "BeyondLocal" : null;
  if (!marker) return null;
  const at = String(gilPath).indexOf(marker) + marker.length;
  const root = String(gilPath).slice(0, at);
  const playerId = String(gilPath).slice(at).split(/[\\/]+/).filter(Boolean)[0];
  return path.join(root, playerId, "Temp", mapId + ".gil");
}

function mapDirOf(gilPath) {
  return path.dirname(gilPath);
}

/** 找最新的 l2-ui 证据（map.mapId 命中）。 */
function findLatestUiEvidence(mapId) {
  const root = path.join(REPO_ROOT, UI_EVIDENCE_ROOT);
  if (!existsSync(root)) return null;
  const candidates = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(root, entry.name, "evidence.json");
    if (!existsSync(file)) continue;
    try {
      const json = JSON.parse(readFileSync(file, "utf8"));
      const evidenceMapId = Number(json?.map?.mapId ?? 0);
      candidates.push({ file, generatedAt: String(json?.generatedAt ?? ""), mapId: evidenceMapId, name: json?.map?.name ?? null, mtime: statSync(file).mtimeMs });
    } catch {
      // 坏文件跳过（不猜）
    }
  }
  const hit = candidates.filter((item) => item.mapId === mapId).sort((a, b) => b.mtime - a.mtime)[0];
  return hit ?? null;
}

function redact(text, { beyondLocal, hostRoot, outDir }) {
  let value = String(text ?? "");
  const replacements = [
    [beyondLocal, "<BeyondLocal>"],
    [hostRoot, "<hostRoot>"],
    [outDir, "<out>"],
    [REPO_ROOT, "<repo>"],
    [os.homedir(), "<home>"],
  ];
  for (const [from, to] of replacements) {
    if (!from) continue;
    value = value.split(from).join(to);
    value = value.split(String(from).replaceAll("\\", "/")).join(to);
  }
  return value;
}

/** 一次 l2-gilfix dry-run：产 spec.json + 图片三字段只读统计。 */
function runGilfix({ mapId, uiEvidence, outDir, json }) {
  const args = [
    path.join(HERE, "l2-gilfix.mjs"),
    "--map-id", String(mapId),
    "--ui-evidence", String(uiEvidence),
    "--out", outDir,
    "--dry-run",
  ];
  if (json) args.push("--json");
  const run = runNode(args, { timeoutMs: 300000 });
  const parsed = parseJsonTail(run.stdout);
  return {
    ok: run.ok && Boolean(parsed && parsed.ok !== false),
    exitCode: run.exitCode,
    specPath: path.join(outDir, "spec.json"),
    spec: parsed ? parsed.spec ?? null : null,
    images: parsed ? parsed.images ?? null : null,
    // 文本三字段（text/textSize/textColor）自读：与图片三字段同形，缺一个就是"白字"假绿（D-036）。
    texts: parsed ? parsed.texts ?? null : null,
    stderr: run.stderr.slice(-1500),
    stdout: parsed,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write([
      "L2 主体字段落地（宿主写盘串行入口）",
      "用法：node scripts/foundation/l2-fixmap.mjs --map-id <id> [--ui-evidence <json>] [--player-id <id>] [--write] [--record <dir>] [--json]",
      "  默认 dry-run：只跑 l2-gilfix 产 spec + 图片字段只读断言，不写宿主。",
      "  退出码：0 全绿 / 1 断言红 / 2 参数或环境错",
    ].join("\n") + "\n");
    return 0;
  }
  const stamp = new Date().toISOString().replace(/[:-]/g, "").slice(0, 15);
  const outDir = path.resolve(options.out ?? path.join(REPO_ROOT, "qianxing", "out", "foundation-l2-fixmap", String(options.mapId) + "-" + stamp));
  mkdirSync(outDir, { recursive: true });

  // ---- 0) 环境 ----
  let hostRoot = null;
  let hostSource = null;
  try {
    const resolved = resolveHostRoot({ projectRoot: REPO_ROOT });
    hostRoot = resolved?.root ?? null;
    hostSource = resolved?.source ?? null;
  } catch (error) {
    process.stderr.write("l2-fixmap: 解析不出宿主根：" + String(error?.message || error) + "\n");
    return 2;
  }
  if (!hostRoot) { process.stderr.write("l2-fixmap: 没有宿主根（QIANXING_HOST_ROOT / qianxing.config.json / sources.json）\n"); return 2; }
  const located = gilPathFor(options);
  if (!located.file || !existsSync(located.file)) { process.stderr.write("l2-fixmap: 找不到地图 .gil（map " + options.mapId + "）\n"); return 2; }
  const gilPath = located.file;
  const tempGil = tempGilPathFor(gilPath, options.mapId);
  const mapDir = mapDirOf(gilPath);
  const beyondLocal = gilPath.includes("BeyondLocal") ? gilPath.slice(0, gilPath.indexOf("BeyondLocal") + "BeyondLocal".length) : null;
  const redactOptions = { beyondLocal, hostRoot, outDir };
  const luaSourceFile = path.join(REPO_ROOT, LUA_SOURCE_PATH);
  if (!existsSync(luaSourceFile)) { process.stderr.write("l2-fixmap: 缺 Lua 源文件 " + LUA_SOURCE_PATH + "\n"); return 2; }

  // ---- ui evidence ----
  let uiEvidence = options.uiEvidence;
  if (!uiEvidence) {
    const found = findLatestUiEvidence(options.mapId);
    if (!found) { process.stderr.write("l2-fixmap: 找不到 map " + options.mapId + " 的 l2-ui 证据（用 --ui-evidence 指定）\n"); return 2; }
    uiEvidence = found.file;
  }
  uiEvidence = path.resolve(uiEvidence);
  if (!existsSync(uiEvidence)) { process.stderr.write("l2-fixmap: ui evidence 不存在：" + uiEvidence + "\n"); return 2; }

  // ---- 配置（多账号：map/scripts/resync 都靠 inject.playerId 解析目录）----
  const configPath = path.join(outDir, "gsts.l2fixmap.config.mjs");
  writeFileSync(configPath, buildUiConfigSource({ playerId: options.playerId, region: located.region, mapId: options.mapId }));

  const shaBefore = sha256(readFileSync(gilPath));
  const sourceSha = sha256(readFileSync(luaSourceFile));
  const evidence = {
    schemaVersion: FIXMAP_SCHEMA_VERSION,
    kind: FIXMAP_KIND,
    generatedAt: new Date().toISOString(),
    mode: options.write ? "write" : "dry-run",
    mapId: options.mapId,
    playerId: options.playerId,
    host: { root: redact(hostRoot, redactOptions), source: hostSource },
    gil: { path: redact(gilPath, redactOptions), bytes: readFileSync(gilPath).length, sha256Before: shaBefore, mtime: new Date(statSync(gilPath).mtimeMs).toISOString() },
    uiEvidence: { path: redact(uiEvidence, redactOptions) },
    steps: {},
    images: null,
    lua: { sourceSha, inlineSha: null, externalSha: null, tempSha: null },
    ok: false,
    checks: [],
  };
  const check = (id, ok, detail, extra = null) => {
    evidence.checks.push({ id, ok: Boolean(ok), detail, ...(extra ?? {}) });
    return Boolean(ok);
  };

  // ---- 1) l2-gilfix dry-run：spec + 图片三字段只读断言 ----
  const gilfixDir = path.join(outDir, "gilfix");
  mkdirSync(gilfixDir, { recursive: true });
  let gilfix = runGilfix({ mapId: options.mapId, uiEvidence, outDir: gilfixDir, json: true });
  evidence.steps.gilfix = {
    ok: gilfix.ok,
    exitCode: gilfix.exitCode,
    spec: gilfix.spec,
    images: gilfix.images,
    texts: gilfix.texts,
    specPath: redact(gilfix.specPath, redactOptions),
    stderr: gilfix.stderr,
  };
  // 写前图片三字段 = 基线读数（旧图必然红：宿主 donor 默认 100005=五角星，D-033 现场）。
  // 这一读数**不阻断** --write：本工具的职责就是把它补上；硬门禁在写后（images.after-*）。
  evidence.imagesBefore = gilfix.images;
  const specOk = Boolean(gilfix.spec && Number(gilfix.spec.controls) > 0);
  check("gilfix.spec", specOk, "spec 控件数 " + String(gilfix.spec?.controls ?? "?") + "（文本 " + String(gilfix.spec?.text ?? "?") + " / 图片 " + String(gilfix.spec?.imageColor ?? "?") + "）");
  const imagesBefore = gilfix.images ?? {};
  const imagesBeforeOk = Number(imagesBefore.expected) > 0 && Number(imagesBefore.mismatch?.length ?? 0) === 0 && Number(imagesBefore.none?.length ?? 0) === 0 && Number(imagesBefore.withAssetId) === Number(imagesBefore.expected) && Number(imagesBefore.withImageType) === Number(imagesBefore.expected) && Number(imagesBefore.withColor) === Number(imagesBefore.expected);
  evidence.imagesBeforeOk = imagesBeforeOk;
  evidence.imagesBeforeNote = "expected=" + String(imagesBefore.expected ?? "?") + " withColor=" + String(imagesBefore.withColor ?? "?") + " withAssetId=" + String(imagesBefore.withAssetId ?? "?") + " withImageType=" + String(imagesBefore.withImageType ?? "?") + " mismatch=" + String(imagesBefore.mismatch?.length ?? "?") + " none=" + String(imagesBefore.none?.length ?? "?");
  if (!specOk) {
    evidence.failReason = "l2-gilfix 产不出可用 spec（exit " + gilfix.exitCode + "）";
    writeEvidence(evidence, options, outDir, redactOptions);
    return finish(options, evidence);
  }

  // ---- dry-run 到此为止（只做诊断，不写宿主；图片字段基线由 imagesBefore 提供）----
  if (!options.write) {
    evidence.ok = specOk;
    evidence.note = "dry-run：未写宿主；图片三字段写前状态=" + evidence.imagesBeforeNote + "（旧图必然红，--write 会补）";
    writeEvidence(evidence, options, outDir, redactOptions);
    return finish(options, evidence);
  }

  // ---- 2) 防撞车：.gil 必须已静置 ≥ minAgeMs ----
  const ageMs = Date.now() - statSync(gilPath).mtimeMs;
  if (!check("gil.quiescent", ageMs >= options.minAgeMs, ".gil 距上次修改 " + Math.round(ageMs) + "ms（阈 " + options.minAgeMs + "ms；编辑器正在写就停）")) {
    evidence.failReason = "目标 .gil 正在被写（age < " + options.minAgeMs + "ms）";
    writeEvidence(evidence, options, outDir, redactOptions);
    return finish(options, evidence);
  }

  // ---- 3) gilpatch --write（带 --config：多账号下 resync 要靠 inject.playerId）----
  const patchArgs = [
    path.join(REPO_ROOT, "qianxing", "ui", "gilpatch.mjs"),
    "--gil", gilPath,
    "--spec", gilfix.specPath,
    "--map-id", String(options.mapId),
    "--config", configPath,
    "--min-age-ms", String(options.minAgeMs),
    "--write",
    "--json",
  ];
  const patchRun = runNode(patchArgs, { timeoutMs: 600000 });
  const patchReport = parseJsonTail(patchRun.stdout);
  evidence.steps.gilpatch = {
    ok: patchRun.ok && Boolean(patchReport && patchReport.ok !== false),
    exitCode: patchRun.exitCode,
    patched: patchReport?.patched ?? null,
    readbackOk: patchReport?.readbackOk ?? null,
    mismatchCount: Array.isArray(patchReport?.mismatches) ? patchReport.mismatches.length : null,
    inCanvas: patchReport?.inCanvas ?? patchReport?.inCanvasPct ?? null,
    resync: patchReport?.resync ? { ok: patchReport.resync.ok, stdout: String(patchReport.resync.stdout ?? "").slice(0, 300) } : null,
    backup: patchReport?.backup ? redact(patchReport.backup, redactOptions) : null,
    stderr: patchRun.stderr.slice(-1200),
  };
  if (!evidence.steps.gilpatch.ok) {
    evidence.failReason = "gilpatch --write 失败（exit " + patchRun.exitCode + "）";
    writeEvidence(evidence, options, outDir, redactOptions);
    return finish(options, evidence);
  }

  // ---- 4) 宿主 assets:scripts update（新 Lua；三同步）----
  const scriptUpdate = runNode([
    path.join(hostRoot, "bin", "gsts.mjs"),
    "--config", configPath,
    "assets:scripts", "update",
    "--name", LUA_SCRIPT_NAME,
    "--source-file", luaSourceFile,
    "--map-id", String(options.mapId),
    "--write",
    "--format", "json",
  ], { timeoutMs: 300000 });
  const scriptJson = parseJsonTail(scriptUpdate.stdout);
  evidence.steps.scriptUpdate = {
    ok: scriptUpdate.ok && Boolean(scriptJson && scriptJson.writePerformed === true),
    exitCode: scriptUpdate.exitCode,
    writePerformed: scriptJson?.writePerformed ?? null,
    candidateSha256: scriptJson?.candidateSha256 ?? null,
    tempSync: scriptJson?.tempSync ? redact(scriptJson.tempSync, redactOptions) : null,
    stderr: scriptUpdate.stderr.slice(-1200),
  };
  check("lua.script-update", evidence.steps.scriptUpdate.ok, "assets:scripts update writePerformed=" + String(scriptJson?.writePerformed ?? "?"));
  if (!evidence.steps.scriptUpdate.ok) {
    evidence.failReason = "宿主 assets:scripts update 失败（exit " + scriptUpdate.exitCode + "）";
    writeEvidence(evidence, options, outDir, redactOptions);
    return finish(options, evidence);
  }

  // ---- 5) maps:resync ----
  const resync = runNode([
    path.join(hostRoot, "bin", "gsts.mjs"),
    "--config", configPath,
    "maps:resync",
    "--map-id", String(options.mapId),
  ], { timeoutMs: 180000 });
  evidence.steps.resync = {
    ok: resync.ok && /resynced map\s+\d+/.test(resync.stdout),
    exitCode: resync.exitCode,
    stdout: resync.stdout.trim().slice(0, 400),
    stderr: resync.stderr.trim().slice(0, 800),
  };
  check("map.resync", evidence.steps.resync.ok, evidence.steps.resync.ok ? "resync 回显命中" : "resync 未命中 resynced map");
  if (!evidence.steps.resync.ok) {
    evidence.failReason = "maps:resync 失败";
    writeEvidence(evidence, options, outDir, redactOptions);
    return finish(options, evidence);
  }

  // ---- 6) Lua 三同步对账（Save 内联 / external / Temp 内联）----
  const saveBytes = readFileSync(gilPath);
  const saveEntries = extractScriptEntries(saveBytes);
  const saveEntry = saveEntries.find((entry) => entry.name === LUA_SCRIPT_NAME) ?? null;
  const tempBytes = tempGil && existsSync(tempGil) ? readFileSync(tempGil) : null;
  const tempEntry = tempBytes ? extractScriptEntries(tempBytes).find((entry) => entry.name === LUA_SCRIPT_NAME) ?? null : null;
  const externalPath = saveEntry && saveEntry.filePath ? path.join(mapDir, "external_lua_file", saveEntry.filePath) : null;
  const externalBytes = externalPath && existsSync(externalPath) ? stripUtf8Bom(readFileSync(externalPath)) : null;
  const inlineSha = saveEntry && saveEntry.source ? sha256(saveEntry.source) : null;
  const tempSha = tempEntry && tempEntry.source ? sha256(tempEntry.source) : null;
  const externalSha = externalBytes ? sha256(externalBytes) : null;
  const sync = judgeLuaSync({ inlineSha, externalSha, tempSha });
  evidence.lua = { sourceSha, inlineSha, externalSha, tempSha, syncOk: sync.ok, detail: sync.detail, externalPath: externalPath ? redact(externalPath, redactOptions) : null, tempGil: tempGil ? redact(tempGil, redactOptions) : null };
  check("lua.three-sync", sync.ok && sourceSha === inlineSha, sync.ok ? sync.detail + (sourceSha === inlineSha ? "；等于仓库源文件" : "；但与仓库源文件不一致") : sync.detail);

  // ---- 7) 写后再跑一次 l2-gilfix dry-run：脚本更新重写 .gil 后图片三字段仍在 ----
  const gilfixAfter = runGilfix({ mapId: options.mapId, uiEvidence, outDir: path.join(outDir, "gilfix-after"), json: true });
  const imagesAfter = gilfixAfter.images ?? {};
  const imagesAfterOk = Boolean(gilfixAfter.ok) && Number(imagesAfter.mismatch?.length ?? 0) === 0 && Number(imagesAfter.none?.length ?? 0) === 0 && Number(imagesAfter.withAssetId) === Number(imagesAfter.expected) && Number(imagesAfter.withImageType) === Number(imagesAfter.expected);
  const textsAfter = gilfixAfter.texts ?? {};
  const textsAfterOk = Boolean(gilfixAfter.ok) && Number(textsAfter.mismatch?.length ?? 0) === 0 && Number(textsAfter.withColor) === Number(textsAfter.expected);
  evidence.steps.gilfixAfter = { ok: gilfixAfter.ok, exitCode: gilfixAfter.exitCode, images: gilfixAfter.images, texts: gilfixAfter.texts };
  evidence.images = gilfixAfter.images;
  evidence.texts = gilfixAfter.texts;
  check("texts.after-script-update", textsAfterOk,
    "写后文本三字段：expected=" + String(textsAfter.expected ?? "?") + " withText=" + String(textsAfter.withText ?? "?") +
      " withFontSize=" + String(textsAfter.withFontSize ?? "?") + " withColor=" + String(textsAfter.withColor ?? "?") +
      " mismatch=" + String(textsAfter.mismatch?.length ?? "?"));
  check("images.after-script-update", imagesAfterOk, "写后图片三字段：expected=" + String(imagesAfter.expected ?? "?") + " withColor=" + String(imagesAfter.withColor ?? "?") + " withAssetId=" + String(imagesAfter.withAssetId ?? "?") + " withImageType=" + String(imagesAfter.withImageType ?? "?") + " mismatch=" + String(imagesAfter.mismatch?.length ?? "?"));

  // ---- 8) 收口 ----
  const shaAfter = sha256(readFileSync(gilPath));
  const tempAfter = tempGil && existsSync(tempGil) ? sha256(readFileSync(tempGil)) : null;
  evidence.gil.sha256After = shaAfter;
  evidence.gil.bytesAfter = readFileSync(gilPath).length;
  evidence.gil.tempShaAfter = tempAfter;
  check("save.temp-same-sha", tempAfter !== null && tempAfter === shaAfter, tempAfter === null ? "Temp 副本不存在" : tempAfter === shaAfter ? "Save = Temp（sha " + shaAfter.slice(0, 12) + "）" : "Save ≠ Temp（" + shaAfter.slice(0, 12) + " vs " + String(tempAfter).slice(0, 12) + "）");

  evidence.ok = evidence.checks.every((item) => item.ok);
  if (!evidence.ok) evidence.failReason = evidence.failReason ?? "有断言未通过：" + evidence.checks.filter((item) => item.ok === false).map((item) => item.id).join(",");
  writeEvidence(evidence, options, outDir, redactOptions);
  return finish(options, evidence);
}

function writeEvidence(evidence, options, outDir, redactOptions) {
  const json = JSON.stringify(evidence, null, 2) + "\n";
  writeFileSync(path.join(outDir, "L2-FIXMAP-EVIDENCE.json"), json);
  if (options.record) {
    const recordDir = path.resolve(REPO_ROOT, options.record);
    mkdirSync(recordDir, { recursive: true });
    writeFileSync(path.join(recordDir, "L2-FIXMAP-EVIDENCE.json"), json);
  }
  evidence.outDir = path.relative(REPO_ROOT, outDir).split(path.sep).join("/");
  evidence.recorded = options.record ? String(options.record) : null;
}

function finish(options, evidence) {
  const code = evidence.ok ? 0 : 1;
  if (options.json) process.stdout.write(JSON.stringify(evidence, null, 2) + "\n");
  else {
    const lines = [
      "L2 fixmap（" + evidence.mode + "）：" + (evidence.ok ? "全绿" : "未通过") + " map=" + evidence.mapId,
      "  host=" + evidence.host.root + "（" + String(evidence.host.source) + "）",
      "  gilfix spec=" + String(evidence.steps.gilfix?.spec?.controls ?? "?") + " 控件 / 图片 " + String(evidence.steps.gilfix?.spec?.imageColor ?? "?") + " 条",
      "  images(写前基线): " + String(evidence.imagesBeforeNote ?? "-"),
      "  images(写后): " + JSON.stringify(evidence.images ?? null).slice(0, 220),
      "  lua: source=" + String(evidence.lua.sourceSha).slice(0, 12) + " inline=" + String(evidence.lua.inlineSha).slice(0, 12) + " external=" + String(evidence.lua.externalSha).slice(0, 12) + " temp=" + String(evidence.lua.tempSha).slice(0, 12),
      "  checks: " + evidence.checks.map((item) => (item.ok ? "✓" : "✗") + item.id).join(" "),
      "  证据 " + String(evidence.outDir ?? ""),
    ];
    if (!evidence.ok) lines.push("  failReason: " + String(evidence.failReason ?? ""));
    process.stdout.write(lines.join("\n") + "\n");
  }
  return code;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      process.stderr.write("l2-fixmap: " + (error?.stack || String(error)) + "\n");
      process.exit(error?.code === "ARGS_INVALID" ? 2 : 1);
    });
}

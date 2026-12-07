#!/usr/bin/env node
/**
 * qianxing/ui/gilpatch.mjs — .gil 字段补丁 CLI（ADR-0016 单一写者）
 *
 * 用法：
 *   node qianxing/ui/gilpatch.mjs --gil <map.gil> --spec <spec.json|-> [--write] [--json]
 *        [--map-id <id>] [--config <gsts 配置>] [--host-root <宿主根>]
 *        [--record <证据目录>] [--tree-json <宿主 list --tree 输出>]
 *
 * spec（与 gilfields.writeControlFields 同一形状）：
 *   {
 *     "container": { "id": 1073742503, "anchorMin": [0,0], "anchorMax": [1,1], "sizeDelta": [0,0] },
 *     "controls":  [ { "id": 1073742504, "text": "L2 字段自证", "fontSize": 24,
 *                      "position": [800,450], "size": [420,60], "imageColor": "#FF3366CC",
 *                      "assetId": 100001, "imageType": 1 } ],
 *     "placeholders": [ { "parentId": 1073742505, "name": "gsts_anchor",
 *                         "position": [-2000,-2000], "size": [1,1] } ]
 *   }
 *
 * --write 时执行：备份 → 写 .gil → maps:resync --map-id → 回读（gilfields + 宿主 list --tree）
 *   → 输出 {patched, readbackOk, mismatches, inCanvas, ...}；任一步失败即 fail-closed（exit 1）。
 * 不给 --write 时只做 dry-run：打印将写入字段的 before→after 与将新增的占位件，不落盘。
 *
 * 为什么需要这个 CLI：宿主 assets:ui update 没有 anchor/sizeDelta/anchoredPosition 面
 * （L2-REDO-PLAN §4.1），容器铺满与父子坐标链只能直写 .gil；本 CLI 是唯一写者入口。
 *
 * 字段白名单/类型校验/写后回读比对统一在 gilfields.writeControlFields 里（含 imageColor/assetId/
 * imageType）；本 CLI 不另维护一份 spec 字段表，避免两处漂移。resync 后的 sameFields 比的是解析后的
 * image 对象整体，因此 imageType 读写自动纳入回读判据。
 *
 * 防手滑：1073741883 是用户正在看的参考图，写它需要显式 --allow-protected-map。
 * 写前还要求目标文件最后修改时间 ≥ --min-age-ms（默认 2000），避免与编辑器保存撞车。
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { HostToolError, REPO_ROOT, resolveHostRoot } from "../adapters/host-tools.mjs";
import {
  CANVAS,
  GilFieldError,
  computeRects,
  crossCheckHostTree,
  readControlFields,
  rectsWithinCanvas,
  subtreeIds,
  writeControlFields,
} from "./gilfields.mjs";

export const GILPATCH_SCHEMA_VERSION = 1;
export const GILPATCH_KIND = "gilpatch-report";
export const DEFAULT_MIN_AGE_MS = 2000;
/** 用户正在看的参考图：默认只读（写它需要显式 override） */
export const PROTECTED_MAP_IDS = Object.freeze([1073741883]);

const USAGE = [
  "usage: node qianxing/ui/gilpatch.mjs --gil <map.gil> --spec <spec.json|-> [--write] [--json]",
  "         [--map-id <id>] [--config <gsts.config.mjs>] [--host-root <dir>]",
  "         [--record <dir>] [--tree-json <file>] [--min-age-ms <n>] [--allow-protected-map]",
].join("\n");

function parseArgv(argv) {
  const args = { _: [] };
  const takesValue = new Set([
    "gil",
    "spec",
    "map-id",
    "config",
    "host-root",
    "record",
    "tree-json",
    "min-age-ms",
  ]);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    if (key === "write" || key === "json" || key === "keep" || key === "help" || key === "allow-protected-map" || key === "require-in-canvas" || key === "quiet") {
      args[key] = true;
      continue;
    }
    if (!takesValue.has(key)) throw new UsageError("未知参数 --" + key);
    const value = argv[i + 1];
    if (value === undefined) throw new UsageError("--" + key + " 需要值");
    args[key] = value;
    i += 1;
  }
  return args;
}

class UsageError extends Error {}

function stampNow(date = new Date()) {
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return (
    date.getFullYear() +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    "-" +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}

function hashOf(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function readJsonInput(specArg) {
  const text = specArg === "-" ? readFileSync(0, "utf8") : readFileSync(path.resolve(specArg), "utf8");
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new UsageError("--spec 不是合法 JSON：" + String(error.message ?? error));
  }
}

function runHost(hostRoot, argv, { cwd = hostRoot, timeout = 180000 } = {}) {
  const bin = path.join(hostRoot, "bin", "gsts.mjs");
  if (!existsSync(bin)) throw new GilFieldError("E_GILPATCH_HOST", "宿主 CLI 不存在：" + bin);
  const started = Date.now();
  const result = spawnSync(process.execPath, [bin, ...argv], {
    cwd,
    encoding: "utf8",
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return {
    argv: ["gsts", ...argv],
    ok: result.status === 0 && !result.error,
    exitCode: typeof result.status === "number" ? result.status : null,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
    error: result.error ? String(result.error.message ?? result.error) : null,
    timedOut: Boolean(result.error && (result.error.code === "ETIMEDOUT" || result.signal === "SIGTERM")),
    durationMs: Date.now() - started,
  };
}

function inferMapId(gilPath) {
  const base = path.basename(gilPath, path.extname(gilPath));
  if (/^\d+$/.test(base)) return Number(base);
  const parent = path.basename(path.dirname(gilPath));
  if (/^\d+$/.test(parent)) return Number(parent);
  return null;
}

function ensureQuietTarget(gilPath, minAgeMs) {
  if (!existsSync(gilPath)) throw new GilFieldError("E_GILPATCH_IO", "目标 .gil 不存在：" + gilPath);
  const stat = statSync(gilPath);
  const age = Date.now() - stat.mtimeMs;
  if (age < minAgeMs) {
    throw new GilFieldError("E_GILPATCH_BUSY", "目标 .gil 在 " + age + "ms 前刚被改过（< --min-age-ms " + minAgeMs + "），" +
      "可能是编辑器正在保存；等它稳定后重试，或显式调小 --min-age-ms");
  }
  return { size: stat.size, mtimeMs: stat.mtimeMs, ageMs: age };
}

function backupPathFor(gilPath, stamp) {
  // 放在同目录，便于编辑器/用户看到；扩展名仍以 .gil 结尾，避免被当成正式图
  return gilPath + ".gilpatch-" + stamp + ".bak";
}

function writeAtomic(gilPath, bytes) {
  const tmp = gilPath + ".gilpatch-tmp-" + process.pid;
  writeFileSync(tmp, bytes);
  renameSync(tmp, gilPath);
}

function redact(value, ctx) {
  if (typeof value === "string") {
    let out = value;
    for (const [needle, replacement] of ctx.replacements) {
      if (!needle) continue;
      out = out.split(needle).join(replacement);
      out = out.split(needle.replaceAll("\\", "/")).join(replacement);
    }
    return out;
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, ctx));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = redact(item, ctx);
    return out;
  }
  return value;
}

function redactionContext(gilPath, hostRoot) {
  const replacements = [];
  const marker = "BeyondLocal";
  const idx = gilPath.replaceAll("\\", "/").indexOf("/" + marker + "/");
  if (idx >= 0) {
    const prefix = gilPath.replaceAll("\\", "/").slice(0, idx + marker.length + 1);
    replacements.push([prefix, "<BeyondLocal>" + path.sep]);
    replacements.push([prefix.replaceAll("/", "\\"), "<BeyondLocal>\\"]);
  }
  if (hostRoot) replacements.push([hostRoot, "<hostRoot>"]);
  replacements.push([REPO_ROOT, "<repo>"]);
  return { replacements };
}

function summarizeValue(value) {
  if (Array.isArray(value)) return value.map((n) => (typeof n === "number" ? Math.round(n * 1000) / 1000 : n));
  return value;
}

function publicChanges(changes) {
  return changes.map((change) => ({
    id: change.id,
    field: change.field,
    before: summarizeValue(change.before),
    after: summarizeValue(change.after),
    ...(change.requested !== undefined ? { requested: summarizeValue(change.requested) } : {}),
  }));
}

/**
 * 主流程（可被 selfproof 以函数方式复用）。
 * @param {{argv:string[], env?:Record<string,string|undefined>, cwd?:string}} options
 */
export async function runGilpatch(options) {
  try {
    return await runGilpatchInner(options);
  } catch (error) {
    const argv = options?.argv ?? [];
    const cwd = options?.cwd ?? process.cwd();
    const args = (() => { try { return parseArgv(argv); } catch { return {}; } })();
    const gilPath = args.gil ? path.resolve(cwd, args.gil) : "";
    const report = {
      schemaVersion: GILPATCH_SCHEMA_VERSION,
      kind: GILPATCH_KIND,
      generatedAt: new Date().toISOString(),
      ok: false,
      mode: args.write ? "write" : "dry-run",
      gil: gilPath,
      patched: 0,
      readbackOk: false,
      mismatches: [],
      error: {
        code: error instanceof GilFieldError || error instanceof HostToolError ? error.code : error instanceof UsageError ? "E_GILPATCH_USAGE" : "E_GILPATCH_INTERNAL",
        message: String(error?.message ?? error),
        ...(error instanceof GilFieldError ? { details: error.details } : {}),
      },
    };
    if (error instanceof GilFieldError && error.details?.mismatches) report.mismatches = error.details.mismatches;
    if (args.json && !args.quiet) process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    else if (!args.quiet) console.error("[gilpatch] FAILED: " + report.error.code + " " + report.error.message);
    return { exitCode: error instanceof UsageError ? 2 : 1, report };
  }
}

async function runGilpatchInner({ argv, env = process.env, cwd = process.cwd() }) {
  const args = parseArgv(argv);
  if (args.help) {
    console.log(USAGE);
    return { exitCode: 0, report: null };
  }
  if (!args.gil || !args.spec) {
    console.error(USAGE);
    return { exitCode: 2, report: { ok: false, error: { code: "E_GILPATCH_USAGE", message: "缺 --gil 或 --spec" } } };
  }
  const gilPath = path.resolve(cwd, args.gil);
  const mapId = args["map-id"] !== undefined ? Number(args["map-id"]) : inferMapId(gilPath);
  // dry-run 不需要 map-id（只读 diff）；--write 必须能确定 id（resync 要它）
  if (args.write && (!Number.isSafeInteger(mapId) || mapId <= 0)) {
    return { exitCode: 2, report: { ok: false, error: { code: "E_GILPATCH_USAGE", message: "无法确定 map-id（既没给 --map-id，路径里也没有数字 id）；--write 必须给 --map-id" } } };
  }
  if (Number.isSafeInteger(mapId) && PROTECTED_MAP_IDS.includes(mapId) && !args["allow-protected-map"]) {
    return {
      exitCode: 1,
      report: {
        ok: false,
        error: {
          code: "E_GILPATCH_PROTECTED_MAP",
          message: "地图 " + mapId + " 是用户正在看的参考图，默认只读；确需写入请加 --allow-protected-map（并确认编辑器未打开该图）",
        },
      },
    };
  }
  const spec = readJsonInput(args.spec);
  const minAgeMs = args["min-age-ms"] !== undefined ? Number(args["min-age-ms"]) : DEFAULT_MIN_AGE_MS;

  const originalBytes = readFileSync(gilPath);
  const beforeRead = readControlFields(originalBytes);
  const result = writeControlFields(originalBytes, spec);
  const afterRead = result.readback;
  const patchedIds = new Set();
  if (spec && typeof spec === "object" && !Array.isArray(spec)) {
    if (spec.container) patchedIds.add(spec.container.id);
    for (const patch of spec.controls ?? []) patchedIds.add(patch.id);
  } else if (Array.isArray(spec)) {
    for (const patch of spec) patchedIds.add(patch.id);
  }
  const report = {
    schemaVersion: GILPATCH_SCHEMA_VERSION,
    kind: GILPATCH_KIND,
    generatedAt: new Date().toISOString(),
    ok: true,
    mode: args.write ? "write" : "dry-run",
    gil: gilPath,
    mapId,
    canvas: { width: CANVAS.width, height: CANVAS.height },
    patched: patchedIds.size,
    changed: publicChanges(result.changes),
    added: result.added,
    readbackOk: true,
    mismatches: [],
    bytes: { before: originalBytes.length, after: result.bytes.length },
  };

  // 占位件落盘前的校验：模板节点与实例节点都必须有子控件（空节点会被编辑器保存时剪掉）
  const childGuardIds = new Set();
  if (spec && typeof spec === "object" && !Array.isArray(spec)) {
    if (spec.container && afterRead.records.get(spec.container.id)?.kind === "client-container-node") childGuardIds.add(spec.container.id);
    for (const item of spec.placeholders ?? []) childGuardIds.add(item.parentId);
  }
  const children = [];
  for (const id of childGuardIds) {
    const control = afterRead.records.get(id);
    if (!control) continue;
    children.push({ id, name: control.name, kind: control.kind, childCount: control.childIds.length, ok: control.childIds.length >= 1 });
  }
  report.children = children;
  if (children.some((item) => !item.ok)) {
    report.ok = false;
    report.error = {
      code: "E_GILPATCH_EMPTY_NODE",
      message: "容器节点没有子控件（编辑器保存时会剪掉整棵子树 + 脚本挂载）：" + children.filter((i) => !i.ok).map((i) => i.id).join(", "),
    };
  }

  // in-canvas：以 spec.container 的子树为口径（没有 container 就看全部被改控件）
  let scope = [];
  if (spec && !Array.isArray(spec) && spec.container) scope = subtreeIds(afterRead, spec.container.id);
  else scope = [...patchedIds];
  let inCanvas = null;
  try {
    const rects = computeRects(afterRead, { ids: scope });
    const stats = rectsWithinCanvas(rects);
    inCanvas = {
      scopeId: spec && !Array.isArray(spec) && spec.container ? spec.container.id : null,
      total: stats.total,
      inside: stats.inside,
      pct: stats.pct,
      outside: stats.outside.slice(0, 20).map((item) => ({ id: item.id, rect: {
        left: Math.round(item.rect.left * 1000) / 1000,
        bottom: Math.round(item.rect.bottom * 1000) / 1000,
        right: Math.round(item.rect.right * 1000) / 1000,
        top: Math.round(item.rect.top * 1000) / 1000,
      } })),
    };
    report.inCanvas = inCanvas;
    inCanvas.ok = stats.outside.length === 0;
    if (stats.outside.length > 0) {
      if (args["require-in-canvas"]) {
        report.ok = false;
        report.error = report.error ?? {
          code: "E_GILPATCH_OUT_OF_CANVAS",
          message: "有 " + stats.outside.length + "/" + stats.total + " 个控件矩形不在画布内（" + CANVAS.width + "×" + CANVAS.height + "）",
        };
      } else {
        report.warnings = report.warnings ?? [];
        report.warnings.push({ code: "E_GILPATCH_OUT_OF_CANVAS", message: "有 " + stats.outside.length + "/" + stats.total + " 个控件矩形不在画布内（未加 --require-in-canvas，仅报告）" });
      }
    }
  } catch (error) {
    report.ok = false;
    report.inCanvas = { error: error instanceof GilFieldError ? error.code : "E_GILPATCH_CANVAS", message: String(error.message ?? error) };
    report.error = report.error ?? { code: "E_GILPATCH_CANVAS", message: String(error.message ?? error) };
  }

  // 可选：离线宿主 tree 交叉校验（--tree-json；只读）
  if (args["tree-json"]) {
    const treeJson = JSON.parse(readFileSync(path.resolve(cwd, args["tree-json"]), "utf8"));
    const check = crossCheckHostTree(afterRead, treeJson);
    report.treeCrossCheck = { comparable: check.comparable, matched: check.matched, mismatches: check.mismatches.length, sample: check.mismatches.slice(0, 10) };
    if (check.mismatches.length > 0) {
      report.ok = false;
      report.error = report.error ?? { code: "E_GILPATCH_TREE_MISMATCH", message: "回读与宿主 list --tree 不一致：" + check.mismatches.length + " 处" };
    }
  }

  if (!args.write) {
    report.readbackOk = null;
    report.note = "dry-run：未落盘，readbackOk=null；加 --write 才会备份/写盘/maps:resync/回读";
    return finish(report, { json: args.json, quiet: args.quiet, record: args.record, gilPath, hostRoot: null, exitCode: report.ok ? 0 : 1 });
  }

  // ---- 真写 ----
  const quiet = ensureQuietTarget(gilPath, minAgeMs);
  report.target = { sizeBefore: quiet.size, mtimeAgeMs: quiet.ageMs };
  const stamp = stampNow();
  const backup = backupPathFor(gilPath, stamp);
  copyFileSync(gilPath, backup);
  writeAtomic(gilPath, result.bytes);
  report.backup = backup;
  report.wroteSha256 = hashOf(result.bytes);

  // resync：写 .gil 之后必须 maps:resync（编辑器列表读 Temp/<id>.gil + gip 注册；L2 铁律）
  let hostRoot = null;
  try {
    const resolved = resolveHostRoot({
      env,
      projectRoot: cwd,
      ...(args["host-root"] ? { hostRoot: path.resolve(cwd, args["host-root"]) } : {}),
    });
    hostRoot = resolved.root;
  } catch (error) {
    report.ok = false;
    report.error = {
      code: error instanceof HostToolError ? error.code : "E_GILPATCH_HOST",
      message: error instanceof HostToolError ? error.message : String(error.message ?? error),
      remedy: error?.remedy ?? null,
    };
  }
  if (hostRoot) {
    const baseArgv = args.config ? ["--config", path.resolve(cwd, args.config)] : [];
    const resync = runHost(hostRoot, [...baseArgv, "maps:resync", "--map-id", String(mapId)], { cwd: hostRoot });
    report.resync = {
      ok: resync.ok && /resynced map\s+\d+/.test(resync.stdout),
      argv: resync.argv,
      exitCode: resync.exitCode,
      stdout: resync.stdout.trim().slice(0, 2000),
      stderr: resync.stderr.trim().slice(0, 2000),
      durationMs: resync.durationMs,
    };
    if (!report.resync.ok) {
      report.ok = false;
      report.error = report.error ?? {
        code: "E_GILPATCH_RESYNC",
        message: "maps:resync 失败（宿主逐字输出见 resync.stdout/stderr）；磁盘已写入，备份在 " + backup,
      };
    } else {
      // 回读：Save 与 Temp 同源
      const saveNow = readFileSync(gilPath);
      const readback = readControlFields(saveNow);
      report.readbackOk = sameFields(afterRead, readback, patchedIds);
      const tempPath = tempGilPathFor(gilPath, mapId);
      report.tempSync = tempPath
        ? {
            temp: tempPath,
            saveSha256: hashOf(saveNow),
            tempSha256: existsSync(tempPath) ? hashOf(readFileSync(tempPath)) : null,
            same: existsSync(tempPath) ? hashOf(saveNow) === hashOf(readFileSync(tempPath)) : false,
          }
        : null;
      // 宿主 tree 回读（anchor 不在宿主命令面，position/size 可比）
      const treeArgv = [...baseArgv, "assets:ui", "list", "--gil", gilPath, "--tree", "--format", "json"];
      const treeRun = runHost(hostRoot, treeArgv, { cwd: cwd });
      report.treeReadback = { ok: treeRun.ok, exitCode: treeRun.exitCode, stderr: treeRun.stderr.trim().slice(0, 1000) };
      if (treeRun.ok) {
        try {
          const treeJson = JSON.parse(treeRun.stdout);
          const check = crossCheckHostTree(readback, treeJson);
          report.treeCrossCheck = { comparable: check.comparable, matched: check.matched, mismatches: check.mismatches.length, sample: check.mismatches.slice(0, 10) };
          if (check.mismatches.length > 0) {
            report.mismatches.push(...check.mismatches.slice(0, 20).map((m) => ({ source: "host-tree", ...m })));
            report.ok = false;
            report.error = report.error ?? { code: "E_GILPATCH_TREE_MISMATCH", message: "回读与宿主 list --tree 不一致：" + check.mismatches.length + " 处" };
          }
        } catch (error) {
          report.mismatches.push({ source: "host-tree", id: null, field: "parse", expected: "json", actual: String(error.message ?? error) });
          report.ok = false;
        }
      }
      if (!report.readbackOk) {
        report.ok = false;
        report.mismatches.push({ source: "gilfields", id: null, field: "readback", expected: "与写入后内存回读一致", actual: "不一致" });
        report.error = report.error ?? { code: "E_GILPATCH_READBACK", message: "resync 后磁盘回读与写入结果不一致" };
      }
    }
  }

  return finish(report, { json: args.json, quiet: args.quiet, record: args.record, gilPath, hostRoot, exitCode: report.ok ? 0 : 1 });
}

function sameFields(expected, actual, ids) {
  for (const id of ids) {
    const a = expected.records.get(id);
    const b = actual.records.get(id);
    if (!a || !b) return false;
    if (JSON.stringify(a.geometry) !== JSON.stringify(b.geometry)) return false;
    if (JSON.stringify(a.text) !== JSON.stringify(b.text)) return false;
    if (JSON.stringify(a.image) !== JSON.stringify(b.image)) return false;
    if (JSON.stringify(a.childIds) !== JSON.stringify(b.childIds)) return false;
  }
  return true;
}

function tempGilPathFor(gilPath, mapId) {
  const normalized = gilPath.replaceAll("\\", "/");
  const marker = "/Beyond_Local_Save_Level/";
  const at = normalized.indexOf(marker);
  if (at < 0) return null;
  const root = normalized.slice(0, at); // <BeyondLocal>/<playerId>
  const sep = process.platform === "win32" ? "\\" : "/";
  return [root, "Temp", mapId + ".gil"].join(sep);
}

function finish(report, { json, quiet, record, gilPath, hostRoot, exitCode }) {
  const redacted = redact(report, redactionContext(gilPath, hostRoot));
  if (record) {
    const dir = path.resolve(record);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "gilpatch-" + stampNow() + ".json");
    writeFileSync(file, JSON.stringify(redacted, null, 2) + "\n");
    report.recordPath = file;
  }
  if (json) {
    if (!quiet) process.stdout.write(JSON.stringify(redacted, null, 2) + "\n");
  } else if (quiet) {
    // 供 selfproof 复用：不打印任何东西，只看返回值
  } else if (exitCode === 0) {
    const lines = [];
    lines.push("[gilpatch] " + redacted.mode + " map=" + redacted.mapId + " patched=" + redacted.patched +
      " bytes " + redacted.bytes.before + "→" + redacted.bytes.after);
    for (const change of redacted.changed) {
      lines.push("  " + change.id + " " + change.field + ": " + JSON.stringify(change.before) + " → " + JSON.stringify(change.after));
    }
    for (const item of redacted.added ?? []) lines.push("  + placeholder " + item.id + " @ parent " + item.parentId + (item.added ? "" : "（已存在，跳过）"));
    if (redacted.inCanvas) lines.push("  in-canvas=" + redacted.inCanvas.pct + "% (" + redacted.inCanvas.inside + "/" + redacted.inCanvas.total + ")");
    if (redacted.children?.length) lines.push("  children=" + redacted.children.map((c) => c.id + ":" + c.childCount).join(" "));
    if (redacted.resync) lines.push("  resync=" + (redacted.resync.ok ? "ok" : "FAILED"));
    if (redacted.backup) lines.push("  backup=" + redacted.backup);
    if (redacted.recordPath) lines.push("  report=" + redacted.recordPath);
    console.log(lines.join("\n"));
  } else {
    console.error("[gilpatch] FAILED: " + (redacted.error?.code ?? "UNKNOWN") + " " + (redacted.error?.message ?? ""));
    if (redacted.mismatches?.length) console.error("  mismatches: " + JSON.stringify(redacted.mismatches.slice(0, 5)));
  }
  return { exitCode, report: redacted };
}

// ============================ 入口 ============================

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  const result = await runGilpatch({ argv: process.argv.slice(2), env: process.env, cwd: process.cwd() });
  process.exitCode = result.exitCode;
}

export default { runGilpatch };

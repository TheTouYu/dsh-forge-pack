#!/usr/bin/env node
/**
 * qianxing/ui/selfproof.mjs — gilpatch 真机自证（临时图，宿主写盘串行）
 *
 * 做什么（T-20261207-15 验收）：
 *   maps:create GF-F2-PATCH-<stamp> → maps:init --write → resync
 *   → host create client-container + client-textbox + client-image
 *   → 读前后字段快照（子控件 anchor/pivot 是重点，见 Lead 2026-12-07 补充）
 *   → gilpatch --write（容器铺满 + 文本"L2 字段自证"/24 号 + 图片 #FF3366CC
 *      + 模板节点占位件 gsts_anchor 1×1 @ -2000,-2000）
 *   → 回读：容器 anchor=(0,0)/(1,1)/sizeDelta 0,0；文本非空；颜色正确；
 *     用「父容器矩形 + 子控件 anchor/pivot + offset」算每个控件绝对矩形，断言 in-canvas=100%
 *   → 证据落 experience/foundation/l2/gilpatch/<stamp>/evidence.json（脱敏）
 *   → 默认删临时图（逐项 unlink/rmdir）；--keep 保留
 *
 * 用法：
 *   node qianxing/ui/selfproof.mjs [--keep] [--record [dir]] [--json]
 *        [--player-id 110170759] [--beyond-local <dir>] [--host <dir>] [--stamp <s>]
 *
 * 为什么不用 l2-ui.mjs 的 helper：那是 Lead 的写域（scripts/foundation），
 * qianxing 层不反向 import 脚本层；这里用同一套宿主命令与判据，读回读值。
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { HostToolError, REPO_ROOT, resolveHostRoot } from "../adapters/host-tools.mjs";
import { readControlFields, computeRects, rectsWithinCanvas, subtreeIds } from "./gilfields.mjs";
import { runGilpatch } from "./gilpatch.mjs";

export const SELF_PROOF_SCHEMA_VERSION = 1;
export const SELF_PROOF_KIND = "foundation-l2-gilpatch-evidence";
export const MAP_PREFIX = "GF-F2-PATCH-";
export const DEFAULT_PLAYER_ID = 110170759;
export const DEFAULT_RECORD_DIR = path.join("experience", "foundation", "l2", "gilpatch");

const HOST_TIMEOUT_MS = 180000;

function stampNow(date = new Date()) {
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) + "-" + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
}

function rel(from, to) {
  return path.relative(from, to).replaceAll("\\", "/");
}

function parseArgs(argv) {
  const args = { keep: false, json: false, record: undefined, "player-id": DEFAULT_PLAYER_ID, stamp: stampNow() };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error("未知位置参数 " + token);
    const key = token.slice(2);
    if (key === "keep" || key === "json") {
      args[key] = true;
      continue;
    }
    if (key === "record") {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        args.record = next;
        i += 1;
      } else {
        args.record = "";
      }
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined) throw new Error("--" + key + " 需要值");
    args[key] = value;
    i += 1;
  }
  return args;
}

function runHost(hostRoot, argv) {
  const bin = path.join(hostRoot, "bin", "gsts.mjs");
  const started = Date.now();
  const result = spawnSync(process.execPath, [bin, ...argv], {
    cwd: hostRoot,
    encoding: "utf8",
    timeout: HOST_TIMEOUT_MS,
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
    durationMs: Date.now() - started,
  };
}

function hostErrorLines(run) {
  const text = String(run.stdout ?? "") + "\n" + String(run.stderr ?? "");
  return text.split(/\r?\n/).filter((line) => /\[error\]/.test(line)).map((line) => line.trim());
}

function requireOk(run, label) {
  const errors = hostErrorLines(run);
  if (!run.ok || errors.length > 0) {
    throw new Error(label + " 失败：exit=" + run.exitCode + " " + (errors[0] ?? run.error ?? run.stderr.trim().slice(0, 300)));
  }
  return run;
}

function parseJsonStdout(stdout, label) {
  const text = String(stdout ?? "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error(label + " 没有 JSON 输出：" + text.slice(0, 200));
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch (error) {
    throw new Error(label + " JSON 解析失败：" + String(error.message ?? error));
  }
}

function mapPaths(beyondLocal, mapId) {
  const saveLevelDir = path.join(beyondLocal, "Beyond_Local_Save_Level");
  const id = String(mapId);
  return {
    saveLevelDir,
    mapDir: path.join(saveLevelDir, id),
    saveNested: path.join(saveLevelDir, id, id + ".gil"),
    saveFlat: path.join(saveLevelDir, id + ".gil"),
    editorTemp: path.join(path.dirname(saveLevelDir), "Temp", id + ".gil"),
    quirkTemp: path.join(saveLevelDir, "Temp", id + ".gil"),
  };
}

function removeTree(target) {
  // 逐项删（rmSync 递归在这套环境会静默不删，L2 的教训）
  if (!existsSync(target)) return;
  const stat = statSync(target);
  if (!stat.isDirectory()) {
    unlinkSync(target);
    return;
  }
  for (const entry of readdirSync(target)) removeTree(path.join(target, entry));
  rmdirSync(target);
}

function cleanupMap(beyondLocal, mapId) {
  const candidates = mapPaths(beyondLocal, mapId);
  const removed = [];
  if (existsSync(candidates.mapDir)) {
    removeTree(candidates.mapDir);
    removed.push(candidates.mapDir);
  }
  for (const file of [candidates.saveFlat, candidates.editorTemp, candidates.quirkTemp]) {
    if (existsSync(file)) {
      unlinkSync(file);
      removed.push(file);
    }
  }
  return { status: "removed", removed };
}

function redactEvidence(value, { beyondLocal, hostRoot, outDir }) {
  const rules = [
    [beyondLocal, "<BeyondLocal>"],
    [beyondLocal.replaceAll("\\", "/"), "<BeyondLocal>"],
    [hostRoot, "<hostRoot>"],
    [String(hostRoot).replaceAll("\\", "/"), "<hostRoot>"],
    [REPO_ROOT, "<repo>"],
    [REPO_ROOT.replaceAll("\\", "/"), "<repo>"],
    [os.homedir(), "<userHome>"],
  ];
  const walk = (item) => {
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, walk(inner)]));
    if (typeof item !== "string") return item;
    let out = item;
    for (const [from, to] of rules) if (from) out = out.split(from).join(to);
    return out;
  };
  return walk(value);
}

function snap(control) {
  if (!control) return null;
  return {
    id: control.id,
    name: control.name,
    kind: control.kind,
    parentId: control.parentId,
    childCount: control.childIds.length,
    geometry: control.geometry
      ? {
          anchorMin: control.geometry.anchorMin,
          anchorMax: control.geometry.anchorMax,
          pivot: control.geometry.pivot,
          sizeDelta: control.geometry.sizeDelta,
          anchoredPosition: control.geometry.anchoredPosition,
        }
      : null,
    text: control.text ? { value: control.text.value, fontSize: control.text.fontSize, color: control.text.color } : null,
    image: control.image ? { color: control.image.color, assetId: control.image.assetId } : null,
  };
}

async function main(argv) {
  const args = parseArgs(argv);
  const playerId = Number(args["player-id"]);
  if (!Number.isSafeInteger(playerId) || playerId <= 0) throw new Error("--player-id 非法");
  const stamp = args.stamp ?? stampNow();
  if (!/^[0-9]{8}-[0-9]{6}$/.test(stamp)) throw new Error("--stamp 形如 20261207-162400");
  const mapName = MAP_PREFIX + stamp;
  const outDir = path.join(REPO_ROOT, "qianxing", "out", "l2-gilpatch", stamp);
  mkdirSync(outDir, { recursive: true });

  let hostRoot;
  try {
    hostRoot = resolveHostRoot({ env: process.env, projectRoot: REPO_ROOT, ...(args.host ? { hostRoot: args.host } : {}) }).root;
  } catch (error) {
    throw new Error(error instanceof HostToolError ? "[" + error.code + "] " + error.message + "；补救：" + error.remedy : String(error.message ?? error));
  }
  const beyondLocal = path.resolve(args["beyond-local"] ?? path.join(os.homedir(), "AppData", "LocalLow", "miHoYo", "原神", "BeyondLocal", String(playerId)));
  if (!existsSync(beyondLocal)) throw new Error("找不到 BeyondLocal 玩家目录：" + beyondLocal + "（用 --beyond-local 指定）");

  const configPath = path.join(outDir, "gsts.selfproof.config.mjs");
  writeFileSync(configPath, "// selfproof 临时配置（playerId 由 CLI 参数注入）\nexport default { inject: { playerId: " + playerId + " } };\n");

  const evidence = {
    schemaVersion: SELF_PROOF_SCHEMA_VERSION,
    kind: SELF_PROOF_KIND,
    generatedAt: new Date().toISOString(),
    stamp,
    mapName,
    playerId,
    hostRoot: relRegex(hostRoot),
    steps: [],
    checks: [],
    ok: false,
  };
  const checks = [];
  const check = (id, pass, detail, extra = {}) => {
    checks.push({ id, pass: Boolean(pass), detail: String(detail), ...extra });
    return pass;
  };

  let mapId = null;
  let paths = null;
  let report = null;
  let before = null;
  let spec = null;
  let templateNodeId = null;
  let instanceNodeId = null;
  let textboxId = null;
  let imageId = null;

  try {
    // 1. 建图 + 骨架 + resync
    const created = requireOk(runHost(hostRoot, ["--config", configPath, "maps:create", "--name", mapName]), "maps:create");
    const match = /created map (\d+):/.exec(created.stdout);
    if (!match) throw new Error("maps:create 输出里没有 created map <id>：" + created.stdout.trim().slice(0, 200));
    mapId = Number(match[1]);
    paths = mapPaths(beyondLocal, mapId);
    evidence.mapId = mapId;
    evidence.steps.push({ id: "maps.create", detail: created.stdout.trim().slice(0, 400) });

    requireOk(runHost(hostRoot, ["--config", configPath, "maps:init", "--map-id", String(mapId), "--write"]), "maps:init");
    requireOk(runHost(hostRoot, ["--config", configPath, "maps:resync", "--map-id", String(mapId)]), "maps:resync(initial)");
    check("map.created", existsSync(paths.saveNested) || existsSync(paths.saveFlat), "地图 .gil 已生成 " + path.relative(beyondLocal, existsSync(paths.saveNested) ? paths.saveNested : paths.saveFlat).replaceAll("\\", "/"));

    const saveGil = existsSync(paths.saveNested) ? paths.saveNested : paths.saveFlat;

    // 2. 布局 id（回读解析）
    const tree0 = requireOk(runHost(hostRoot, ["--config", configPath, "assets:ui", "list", "--gil", saveGil, "--tree", "--format", "json"]), "assets:ui list");
    const tree0Json = parseJsonStdout(tree0.stdout, "assets:ui list");
    const flat0 = Array.isArray(tree0Json.flat) ? tree0Json.flat : [];
    const layout = flat0.find((node) => node.kind === "layout" && node.name === "默认布局") ?? flat0.find((node) => node.kind === "layout");
    if (!layout) throw new Error("回读里没有 layout 记录");
    check("ui.layout", Boolean(layout.id), "默认布局 id=" + layout.id);

    // 3. host create：容器 + 文本框 + 图片
    const containerJson = parseJsonStdout(
      requireOk(runHost(hostRoot, ["--config", configPath, "assets:ui", "create", "--type", "client-container", "--on", "layout:" + layout.id, "--name", "L2-PATCH-PANEL", "--gil", saveGil, "--write", "--yes", "--format", "json"]), "create client-container").stdout,
      "create client-container"
    );
    instanceNodeId = Number(containerJson.childId);
    templateNodeId = Number(containerJson.templateChildId);
    check("container.created", Number.isSafeInteger(instanceNodeId) && Number.isSafeInteger(templateNodeId), "实例节点=" + instanceNodeId + " 模板节点=" + templateNodeId);
    evidence.container = { instanceNodeId, templateNodeId, containerId: Number(containerJson.containerId), templateGroupId: Number(containerJson.templateGroupId) };

    const textboxJson = parseJsonStdout(
      requireOk(runHost(hostRoot, ["--config", configPath, "assets:ui", "create", "--type", "client-textbox", "--on", "container:" + instanceNodeId, "--name", "l2-patch-text", "--gil", saveGil, "--write", "--yes", "--format", "json"]), "create client-textbox").stdout,
      "create client-textbox"
    );
    textboxId = Number(textboxJson.newId);
    check("textbox.created", Number.isSafeInteger(textboxId), "文本框 id=" + textboxId);

    const imageJson = parseJsonStdout(
      requireOk(runHost(hostRoot, ["--config", configPath, "assets:ui", "create", "--type", "client-image", "--on", "container:" + instanceNodeId, "--name", "l2-patch-image", "--gil", saveGil, "--write", "--yes", "--format", "json"]), "create client-image").stdout,
      "create client-image"
    );
    imageId = Number(imageJson.newId);
    check("image.created", Number.isSafeInteger(imageId), "图片 id=" + imageId);

    // 3b. 先试宿主 CLI（Lead 2026-12-07 口径：它最懂怎么建 TextConfig/ImageSlotConfig）。
    //     失败不算红：记录逐字输出；成败由随后 gilfields 回读判定，直写 wire 仍由 gilpatch 兜底。
    const hostCli = [];
    for (const attempt of [
      { id: "textbox.text", argv: ["--config", configPath, "assets:ui", "update", String(textboxId), "--text", "宿主CLI试写", "--gil", saveGil, "--write", "--format", "json"] },
      { id: "image.color", argv: ["--config", configPath, "assets:ui", "update", String(imageId), "--color", "#00FF00", "--gil", saveGil, "--write", "--format", "json"] },
      { id: "image.asset", argv: ["--config", configPath, "assets:ui", "update", String(imageId), "--asset", "100001", "--gil", saveGil, "--write", "--format", "json"] },
    ]) {
      const run = runHost(hostRoot, attempt.argv);
      hostCli.push({
        id: attempt.id,
        exitCode: run.exitCode,
        ok: run.ok && hostErrorLines(run).length === 0,
        errors: hostErrorLines(run),
        stdout: run.stdout.trim().slice(0, 400),
        stderr: run.stderr.trim().slice(0, 400),
      });
    }
    for (const item of hostCli) {
      const control = readControlFields(readFileSync(saveGil)).records.get(item.id === "textbox.text" ? textboxId : imageId);
      item.observed = item.id === "textbox.text"
        ? { text: control?.text?.value ?? null, fontSize: control?.text?.fontSize ?? null }
        : { color: control?.image?.color ?? null };
    }
    evidence.hostCli = hostCli;
    check("host-cli.recorded", hostCli.length === 3, "宿主 CLI --text/--color/--asset 尝试已记录：" + hostCli.map((item) => item.id + "=" + (item.ok ? "ok" : "err")).join(" "));

    // 4. 写前快照（子控件 anchor/pivot 是 Lead 点名要的读数）
    const beforeRead = readControlFields(readFileSync(saveGil));
    before = {
      container: snap(beforeRead.records.get(instanceNodeId)),
      template: snap(beforeRead.records.get(templateNodeId)),
      textbox: snap(beforeRead.records.get(textboxId)),
      image: snap(beforeRead.records.get(imageId)),
    };
    evidence.before = before;
    check("before.snapshot", Boolean(before.container && before.textbox && before.image), "写前几何/文本快照完成");

    // 5. spec：容器铺满 + 子控件锚点 (0.5,0.5)/pivot 0.5 + 文本 + 颜色 + 模板占位件
    spec = {
      container: { id: instanceNodeId, anchorMin: [0, 0], anchorMax: [1, 1], sizeDelta: [0, 0], anchoredPosition: [0, 0] },
      controls: [
        {
          id: textboxId,
          anchorMin: [0.5, 0.5],
          anchorMax: [0.5, 0.5],
          pivot: [0.5, 0.5],
          position: [800, 520],
          size: [520, 80],
          text: "L2 字段自证",
          fontSize: 24,
        },
        {
          id: imageId,
          anchorMin: [0.5, 0.5],
          anchorMax: [0.5, 0.5],
          pivot: [0.5, 0.5],
          position: [800, 380],
          size: [160, 160],
          imageColor: "#FF3366CC",
        },
      ],
      placeholders: [{ parentId: templateNodeId, name: "gsts_anchor", position: [-2000, -2000], size: [1, 1], imageColor: "#00000000" }],
    };
    const specPath = path.join(outDir, "spec.json");
    writeFileSync(specPath, JSON.stringify(spec, null, 2) + "\n");
    evidence.spec = spec;

    // 5b. 等目标文件稳定（宿主 create 刚写完时会触发 gilpatch 的 E_GILPATCH_BUSY 保护；
    //     不调小 --min-age-ms，而是等它自己满足——这样自证同时验证了并发保护是活的）
    for (let waited = 0; waited < 15000; waited += 250) {
      if (Date.now() - statSync(saveGil).mtimeMs >= 2200) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    check("target.quiet", Date.now() - statSync(saveGil).mtimeMs >= 2000, "目标 .gil 已稳定 " + Math.round(Date.now() - statSync(saveGil).mtimeMs) + "ms（>2s 保护）");

    // 6. gilpatch --write（备份→写→resync→回读/宿主 tree 交叉校验）
    const recordDir = args.record !== undefined ? path.resolve(REPO_ROOT, args.record === "" ? DEFAULT_RECORD_DIR : args.record) : null;
    const gilpatchResult = await runGilpatch({
      argv: [
        "--gil", saveGil,
        "--spec", specPath,
        "--map-id", String(mapId),
        "--config", configPath,
        "--write",
        "--require-in-canvas",
        "--json",
        "--quiet",
        ...(recordDir ? ["--record", path.join(recordDir, stamp)] : []),
      ],
      env: process.env,
      cwd: REPO_ROOT,
    });
    report = gilpatchResult.report;
    evidence.gilpatch = {
      exitCode: gilpatchResult.exitCode,
      ok: Boolean(report?.ok),
      patched: report?.patched ?? 0,
      changed: (report?.changed ?? []).map((change) => ({ id: change.id, field: change.field, before: change.before, after: change.after })),
      added: report?.added ?? [],
      inCanvas: report?.inCanvas ?? null,
      children: report?.children ?? [],
      treeCrossCheck: report?.treeCrossCheck ?? null,
      resync: report?.resync ?? null,
      tempSync: report?.tempSync ?? null,
      backup: report?.backup ?? null,
      error: report?.error ?? null,
      mismatches: report?.mismatches ?? [],
    };
    check("gilpatch.write", gilpatchResult.exitCode === 0 && report?.ok === true, "gilpatch --write exit=" + gilpatchResult.exitCode + (report?.error ? " err=" + report.error.code : ""));
    if (gilpatchResult.exitCode !== 0) throw new Error("gilpatch 失败：" + JSON.stringify(report?.error ?? {}));

    // 7. 回读自证（Save 与 Temp 都要看）
    const afterRead = readControlFields(readFileSync(saveGil));
    const after = {
      container: snap(afterRead.records.get(instanceNodeId)),
      template: snap(afterRead.records.get(templateNodeId)),
      textbox: snap(afterRead.records.get(textboxId)),
      image: snap(afterRead.records.get(imageId)),
    };
    evidence.after = after;

    const c = after.container;
    check(
      "readback.container-stretch",
      c && c.geometry && sameVec(c.geometry.anchorMin, [0, 0]) && sameVec(c.geometry.anchorMax, [1, 1]) && sameVec(c.geometry.sizeDelta, [0, 0]),
      "容器 anchor=" + JSON.stringify(c?.geometry?.anchorMin) + "/" + JSON.stringify(c?.geometry?.anchorMax) + " sizeDelta=" + JSON.stringify(c?.geometry?.sizeDelta)
    );
    const t = after.textbox;
    check("readback.textbox-text", Boolean(t && t.text && t.text.value === "L2 字段自证" && t.text.fontSize === 24), "文本框 text=" + JSON.stringify(t?.text?.value) + " fontSize=" + t?.text?.fontSize);
    const i = after.image;
    check("readback.image-color", Boolean(i && i.image && (i.image.color >>> 0) === 0xff3366cc), "图片 color=0x" + ((i?.image?.color ?? 0) >>> 0).toString(16).padStart(8, "0"));
    const anchorsOf = (snapshot) => snapshot?.geometry ? { anchorMin: snapshot.geometry.anchorMin, anchorMax: snapshot.geometry.anchorMax, pivot: snapshot.geometry.pivot, anchoredPosition: snapshot.geometry.anchoredPosition } : null;
    evidence.childAnchor = {
      before: { textbox: anchorsOf(before.textbox), image: anchorsOf(before.image) },
      after: { textbox: anchorsOf(after.textbox), image: anchorsOf(after.image) },
    };
    check(
      "readback.child-anchors",
      Boolean(
        t?.geometry && i?.geometry &&
        sameVec(t.geometry.anchorMin, [0.5, 0.5]) && sameVec(t.geometry.anchorMax, [0.5, 0.5]) && sameVec(t.geometry.pivot, [0.5, 0.5]) &&
        sameVec(i.geometry.anchorMin, [0.5, 0.5]) && sameVec(i.geometry.anchorMax, [0.5, 0.5]) && sameVec(i.geometry.pivot, [0.5, 0.5])
      ),
      "子控件 anchor/pivot 写后：文本框 " + JSON.stringify(anchorsOf(after.textbox)) + " / 图片 " + JSON.stringify(anchorsOf(after.image))
    );

    // 8. in-canvas：父容器矩形 + 子控件 anchor/pivot + offset 逐控件算矩形
    const scope = [instanceNodeId, textboxId, imageId];
    const rects = computeRects(afterRead, { ids: scope });
    const inside = rectsWithinCanvas(rects);
    evidence.rects = ["instance", "textbox", "image"].map((key, index) => {
      const rect = rects.get(scope[index]);
      return { id: scope[index], left: round(rect.left), bottom: round(rect.bottom), right: round(rect.right), top: round(rect.top), width: round(rect.width), height: round(rect.height) };
    });
    check("in-canvas.100", inside.pct === 100 && inside.total === 3, "自证 3 个控件矩形 in-canvas=" + inside.pct + "%（" + inside.inside + "/" + inside.total + "）");

    // 9. 模板节点 / 实例节点各自 ≥1 子控件（空节点会被编辑器保存时剪掉）
    check("children.template-node", Boolean(after.template && after.template.childCount >= 1), "模板节点 " + templateNodeId + " 子控件=" + after.template?.childCount);
    check("children.instance-node", Boolean(after.container && after.container.childCount >= 1), "实例节点 " + instanceNodeId + " 子控件=" + after.container?.childCount);

    // 10. 宿主 tree 交叉校验 + Temp/Save 同源
    check("host-tree.crosscheck", Boolean(report.treeCrossCheck && report.treeCrossCheck.mismatches === 0), "宿主 list --tree 交叉校验 matched=" + report.treeCrossCheck?.matched + "/" + report.treeCrossCheck?.comparable + " mismatches=" + report.treeCrossCheck?.mismatches);
    check("temp-save.same", Boolean(report.tempSync && report.tempSync.same), "Save/Temp 同源=" + (report.tempSync?.same ?? "null") + " sha=" + String(report.tempSync?.saveSha256 ?? "").slice(0, 12));

    evidence.ok = checks.every((item) => item.pass);
  } finally {
    // 11. 收尾：默认删图（--keep 保留）
    evidence.cleanup = { status: "skipped" };
    if (mapId && !args.keep) {
      try {
        const cleanup = cleanupMap(beyondLocal, mapId);
        evidence.cleanup = cleanup;
        const gone = !existsSync(paths.mapDir) && !existsSync(paths.editorTemp);
        check("cleanup.removed", gone, gone ? "临时图逐项删除完成（Save/Temp 均已消失）" : "删除后仍残留");
      } catch (error) {
        evidence.cleanup = { status: "failed", error: String(error.message ?? error) };
        check("cleanup.removed", false, "删除失败：" + String(error.message ?? error));
      }
    } else if (mapId) {
      evidence.cleanup = { status: "kept", mapId, name: mapName, note: "--keep：保留临时图给用户核验" };
    }
    // 删除临时备份（失败自证的 dump 另说；正常收尾只留 evidence）
    if (paths && report?.backup && existsSync(report.backup) && !args.keep) {
      try { unlinkSync(report.backup); } catch {}
    }
    evidence.checks = checks;
    evidence.ok = checks.every((item) => item.pass);
    evidence.generatedAt = new Date().toISOString();

    const portable = redactEvidence(evidence, { beyondLocal, hostRoot, outDir });
    const recordDir = args.record !== undefined ? path.resolve(REPO_ROOT, args.record === "" ? DEFAULT_RECORD_DIR : args.record) : null;
    if (recordDir) {
      const dir = path.join(recordDir, stamp);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "evidence.json"), JSON.stringify(portable, null, 2) + "\n");
      if (spec) writeFileSync(path.join(dir, "spec.json"), JSON.stringify(spec, null, 2) + "\n");
      evidence.recordPath = dir;
      if (report) writeFileSync(path.join(dir, "gilpatch-report.json"), JSON.stringify(portable.gilpatch, null, 2) + "\n");
    }
    writeFileSync(path.join(outDir, "evidence.json"), JSON.stringify(portable, null, 2) + "\n");
    evidence.outDir = outDir;
  }

  const summary = {
    ok: evidence.ok,
    mapId,
    name: mapName,
    checks: checks.map((item) => ({ id: item.id, pass: item.pass, detail: item.detail })),
    inCanvas: report?.inCanvas ?? null,
    before,
    after: evidence.after,
    cleanup: evidence.cleanup?.status,
    outDir: rel(REPO_ROOT, outDir),
    recordPath: evidence.recordPath ? rel(REPO_ROOT, evidence.recordPath) : null,
  };
  if (args.json) process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
  else {
    const lines = ["[selfproof] " + (evidence.ok ? "PASS" : "FAIL") + " map=" + mapId + " " + mapName];
    for (const item of checks) lines.push("  " + (item.pass ? "✓" : "✗") + " " + item.id + "：" + item.detail);
    if (report?.inCanvas) lines.push("  in-canvas=" + report.inCanvas.pct + "%");
    lines.push("  证据=" + rel(REPO_ROOT, path.join(outDir, "evidence.json")));
    console.log(lines.join("\n"));
  }
  return { exitCode: evidence.ok ? 0 : 1, evidence: summary };
}

function sameVec(a, b) {
  return Array.isArray(a) && a.length === b.length && a.every((n, i) => Math.abs(n - b[i]) <= 0.001);
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}

function relRegex(p) {
  return path.relative(REPO_ROOT, p).replaceAll("\\", "/") || ".";
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main(process.argv.slice(2))
    .then((result) => {
      process.exitCode = result.exitCode;
    })
    .catch((error) => {
      console.error("[selfproof] FAILED: " + String(error?.stack ?? error));
      process.exitCode = 1;
    });
}

export { main as runSelfProof };

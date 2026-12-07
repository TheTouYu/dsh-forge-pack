#!/usr/bin/env node
/**
 * qianxing/ui/audit.mjs — .gil 客户端控件只读审计（cross-check 宿主 list --tree）
 *
 * 用法：
 *   node qianxing/ui/audit.mjs --gil <map.gil> [--scope <容器节点 id>]
 *        [--tree-json <宿主 list --tree 输出>] [--expect-names <evidence.json>]
 *        [--host <dir>] [--config <gsts 配置>] [--record <out.json>] [--json]
 *
 * 判据（只读，fail-closed 只在这两条）：
 *   1. 宿主 list --tree 的 position/size 与 gilfields 读出的 offset(+画布中心)/sizeDelta 逐条一致；
 *   2. --expect-names 给的名单（兼容 experience/foundation/l2/ui/evidence.json 的 tree.names）
 *      在 scope 直接子控件里逐名存在。
 * 其余（kind 计数、in-canvas）只报告，不判绿：参考图 1073741883 的子控件坐标系本来就是
 * 以 0 为中心的旧问题（in-canvas 29.58%），审计的作用是把读数摆出来。
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { HostToolError, REPO_ROOT, resolveHostRoot } from "../adapters/host-tools.mjs";
import { CANVAS, computeRects, crossCheckHostTree, readControlFields, rectsWithinCanvas, subtreeIds } from "./gilfields.mjs";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error("未知位置参数 " + token);
    const key = token.slice(2);
    if (key === "json") {
      args[key] = true;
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
  const result = spawnSync(process.execPath, [path.join(hostRoot, "bin", "gsts.mjs"), ...argv], {
    cwd: hostRoot,
    encoding: "utf8",
    timeout: 180000,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return {
    ok: result.status === 0 && !result.error,
    exitCode: typeof result.status === "number" ? result.status : null,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
    error: result.error ? String(result.error.message ?? result.error) : null,
  };
}

function redact(value, gilPath, hostRoot) {
  const rules = [[REPO_ROOT, "<repo>"], [REPO_ROOT.replaceAll("\\", "/"), "<repo>"], [os.homedir(), "<userHome>"]];
  const normalized = String(gilPath).replaceAll("\\", "/");
  const idx = normalized.indexOf("/BeyondLocal/");
  if (idx >= 0) {
    const prefix = normalized.slice(0, idx + "/BeyondLocal".length);
    rules.unshift([prefix, "<BeyondLocal>"]);
    rules.unshift([prefix.replaceAll("/", "\\"), "<BeyondLocal>"]);
  }
  if (hostRoot) rules.push([hostRoot, "<hostRoot>"], [String(hostRoot).replaceAll("\\", "/"), "<hostRoot>"]);
  const walk = (item) => {
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, walk(inner)]));
    if (typeof item !== "string") return item;
    return rules.reduce((text, [from, to]) => (from ? text.split(from).join(to) : text), item);
  };
  return walk(value);
}

async function main(argv) {
  const args = parseArgs(argv);
  if (!args.gil) throw new Error("用法：node qianxing/ui/audit.mjs --gil <map.gil> [--scope <id>] [--tree-json <file>] [--expect-names <file>]");
  const gilPath = path.resolve(args.gil);
  if (!existsSync(gilPath)) throw new Error("目标 .gil 不存在：" + gilPath);
  const read = readControlFields(readFileSync(gilPath));

  let treeJson = null;
  let treeSource = null;
  if (args["tree-json"]) {
    treeJson = JSON.parse(readFileSync(path.resolve(args["tree-json"]), "utf8"));
    treeSource = "file:" + path.relative(REPO_ROOT, path.resolve(args["tree-json"]));
  } else {
    const hostRoot = resolveHostRoot({ env: process.env, projectRoot: REPO_ROOT, ...(args.host ? { hostRoot: args.host } : {}) }).root;
    const baseArgv = args.config ? ["--config", path.resolve(args.config)] : [];
    const run = runHost(hostRoot, [...baseArgv, "assets:ui", "list", "--gil", gilPath, "--tree", "--format", "json"]);
    if (!run.ok) throw new Error("宿主 assets:ui list 失败：" + (run.stderr.trim() || run.error || "exit=" + run.exitCode));
    const text = run.stdout.trim();
    treeJson = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    treeSource = "host:assets:ui list --tree";
  }

  const check = crossCheckHostTree(read, treeJson);
  const counts = { ...read.counts };
  const audit = {
    schemaVersion: 1,
    kind: "gil-audit",
    generatedAt: new Date().toISOString(),
    gil: gilPath,
    sha256: read.sha256,
    records: read.records.size,
    controls: read.controls.length,
    clientControls: read.controls.filter((control) => control.kind.startsWith("client-")).length,
    counts,
    treeSource,
    treeCrossCheck: { comparable: check.comparable, matched: check.matched, mismatches: check.mismatches.length, sample: check.mismatches.slice(0, 20) },
  };

  const scopeId = args.scope !== undefined ? Number(args.scope) : null;
  if (scopeId) {
    const control = read.records.get(scopeId);
    if (!control) throw new Error("--scope " + scopeId + " 在图里不存在");
    const children = control.childIds.map((id) => read.records.get(id)).filter(Boolean);
    const perKind = {};
    for (const child of children) perKind[child.kind] = (perKind[child.kind] ?? 0) + 1;
    audit.scope = { id: scopeId, name: control.name, kind: control.kind, directChildren: children.length, childrenByKind: perKind };
    const ids = subtreeIds(read, scopeId);
    const rects = computeRects(read, { ids });
    audit.scope.subtree = rectsWithinCanvas(rects);
    audit.scope.subtree.outside = audit.scope.subtree.outside.slice(0, 10);
    audit.scope.rect = rects.get(scopeId);
  }

  if (args["expect-names"]) {
    const file = path.resolve(args["expect-names"]);
    const evidence = JSON.parse(readFileSync(file, "utf8"));
    const names = Array.isArray(evidence?.tree?.names) ? evidence.tree.names : Array.isArray(evidence?.names) ? evidence.names : [];
    const scopeChildren = scopeId
      ? read.records.get(scopeId).childIds.map((id) => read.records.get(id)).filter(Boolean)
      : read.controls;
    const present = new Set(scopeChildren.map((child) => child.name));
    const missing = names.filter((name) => !present.has(name));
    audit.nameCoverage = { source: path.relative(REPO_ROOT, file), expected: names.length, matched: names.length - missing.length, missing };
  }

  audit.ok = audit.treeCrossCheck.mismatches === 0 && (!audit.nameCoverage || audit.nameCoverage.missing.length === 0);

  if (args.record) {
    const out = path.resolve(args.record);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(redact(audit, gilPath, null), null, 2) + "\n");
    audit.recordPath = path.relative(REPO_ROOT, out);
  }
  const portable = redact(audit, gilPath, null);
  if (args.json) process.stdout.write(JSON.stringify(portable, null, 2) + "\n");
  else {
    console.log("[audit] " + (audit.ok ? "OK" : "FAIL") + " " + path.basename(gilPath) + " records=" + audit.records + " clientControls=" + audit.clientControls);
    console.log("  treeCrossCheck matched=" + audit.treeCrossCheck.matched + "/" + audit.treeCrossCheck.comparable + " mismatches=" + audit.treeCrossCheck.mismatches);
    if (audit.scope) console.log("  scope " + audit.scope.id + " children=" + audit.scope.directChildren + " in-canvas=" + audit.scope.subtree.pct + "%");
    if (audit.nameCoverage) console.log("  names " + audit.nameCoverage.matched + "/" + audit.nameCoverage.expected + (audit.nameCoverage.missing.length ? " missing=" + audit.nameCoverage.missing.join(",") : ""));
  }
  return { exitCode: audit.ok ? 0 : 1, audit: portable };
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main(process.argv.slice(2))
    .then((result) => { process.exitCode = result.exitCode; })
    .catch((error) => {
      console.error("[audit] FAILED: " + String(error?.message ?? error));
      process.exitCode = 2;
    });
}

export { main as runAudit };

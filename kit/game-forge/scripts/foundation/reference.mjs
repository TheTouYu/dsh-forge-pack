#!/usr/bin/env node
// scripts/foundation/reference.mjs — 参考作品渲染与差分基线（ADR-0015 / docs/foundation/TETRIS-REFERENCE.md）
//
// 做什么：把参考作品（默认 tetris-win11 的模拟器存档）用**我们的模拟器适配器**渲染出来，产出：
//   1) 参考渲染 PNG + scene 读数（nodes/kinds/logs）+ 色彩丰富度指标；
//   2) 与我们生成物（默认 L0 demo 截图）的并排对比图；
//   3) 指标 JSON（供 L2 参考差分断言与 U3 用户差分）。
//
// 用法：
//   node scripts/foundation/reference.mjs                        # 渲染参考 + 并排 + 指标（默认产物 qianxing/out/foundation-reference/<ts>/）
//   node scripts/foundation/reference.mjs --record experience/foundation/reference
//   node scripts/foundation/reference.mjs --tetris-save <path>   # 显式指定参考存档
//   node scripts/foundation/reference.mjs --demo-png <path>      # 显式指定我们生成物截图（用于并排/差值）
//   node scripts/foundation/reference.mjs --canvas pc-16-9 --json
// 退出码：0 成功；1 渲染/断言失败；2 环境错误（模拟器/参考存档不可用）。
//
// 纪律：参考作品只读（save 只复制进 gitignored 工作区，不修改）；本脚本不写任何游戏存档目录。
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { decodePng, encodePng } from "../../qianxing/shapefit/png.mjs";
import { resolveHostRoot } from "../../qianxing/adapters/host-tools.mjs";
import { disposeSimulator, loadSave, openSimulator, playGet, playScreenshot, resolveSimulator, startPlay } from "../../qianxing/sim/session.mjs";

const DEFAULT_CANVAS = "pc-16-9";
const DEFAULT_DEMO_PNG = "experience/foundation/l0/shots/base.png";
const RECORD_DIR = "experience/foundation/reference";

function usage() {
  return [
    "参考作品渲染与差分基线（ADR-0015）：node scripts/foundation/reference.mjs [--tetris-save <path>] [--demo-png <path>]",
    "  [--canvas pc-16-9] [--out <dir>] [--record <dir>] [--json]",
    "默认参考存档：<hostRoot>/workspace/tetris/tetris.save.json（hostRoot 由 resolveHostRoot 解析，脚本不硬编码绝对路径）。",
  ].join("\n");
}

function parseArgs(argv) {
  const out = { tetrisSave: null, demoPng: DEFAULT_DEMO_PNG, canvas: DEFAULT_CANVAS, out: null, record: null, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--tetris-save") out.tetrisSave = next();
    else if (arg === "--demo-png") out.demoPng = next();
    else if (arg === "--canvas") out.canvas = String(next() || DEFAULT_CANVAS);
    else if (arg === "--out") out.out = next();
    else if (arg === "--record") out.record = next();
    else if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  return out;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function rel(from, to) {
  return path.relative(from, to).replaceAll("\\", "/");
}

function defaultReferenceSave() {
  const host = resolveHostRoot({});
  const root = host.root || host;
  const candidate = path.join(root, "workspace", "tetris", "tetris.save.json");
  if (existsSync(candidate)) return candidate;
  const fallback = path.join(root, "workspace", "tetris", "tetris.save.json");
  return existsSync(fallback) ? fallback : candidate;
}

/** PNG 丰富度指标（用在本仓已有的 decodePng，零新依赖）。 */
export function pngMetrics(buffer) {
  const img = decodePng(buffer);
  const { width, height, data } = img;
  const colors = new Set();
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    total += 1;
  }
  return { width, height, bytes: buffer.length, distinctColors: colors.size, pixels: total };
}

/** 场景结构统计。 */
export function sceneMetrics(scene) {
  const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];
  const kinds = {};
  for (const node of nodes) kinds[node.kind] = (kinds[node.kind] || 0) + 1;
  return { nodes: nodes.length, kinds, textNodes: (kinds.textbox || 0) + (kinds.textwindow || 0), imageNodes: kinds.image || 0 };
}

/** 并排对比图（左=参考，右=生成物；两图放宽 20px 白边）。 */
export function composeSideBySide(leftBuffer, rightBuffer) {
  const left = decodePng(leftBuffer);
  const right = decodePng(rightBuffer);
  const gap = 20;
  const width = left.width + gap + right.width;
  const height = Math.max(left.height, right.height);
  const data = Buffer.alloc(width * height * 4, 255);
  const put = (img, ox, oy) => {
    for (let y = 0; y < img.height; y += 1) {
      for (let x = 0; x < img.width; x += 1) {
        const si = (y * img.width + x) * 4;
        const di = ((y + oy) * width + (x + ox)) * 4;
        data[di] = img.data[si];
        data[di + 1] = img.data[si + 1];
        data[di + 2] = img.data[si + 2];
        data[di + 3] = 255;
      }
    }
  };
  put(left, 0, 0);
  put(right, left.width + gap, 0);
  return encodePng({ width, height, data });
}

async function renderReference(savePath, workspacePath, canvasId) {
  const open = await openSimulator({ workspacePath });
  if (!open || open.ok !== true) {
    const error = new Error("模拟器不可用：" + ((open && open.reason) || "unknown"));
    error.environment = true;
    throw error;
  }
  const controller = open.controller;
  try {
    const loaded = await loadSave(controller, savePath);
    if (!loaded || loaded.ok !== true) throw new Error("参考存档加载失败：" + ((loaded && loaded.reason) || "unknown"));
    const started = await startPlay(controller, { canvasId });
    if (!started || started.ok !== true) throw new Error("参考作品 playStart 失败：" + ((started && started.reason) || "unknown"));
    const got = await playGet(controller, { view: true, inspect: true });
    if (!got || got.ok !== true) throw new Error("参考作品 playGet 失败：" + ((got && got.reason) || "unknown"));
    const shot = await playScreenshot(controller);
    if (!shot || shot.ok !== true) throw new Error("参考作品 playScreenshot 失败：" + ((shot && shot.reason) || "unknown"));
    return { started, got, shot, root: open.root };
  } finally {
    await disposeSimulator(controller);
  }
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(usage() + "\n");
    return 0;
  }
  const outDir = path.resolve(options.out || path.join("qianxing", "out", "foundation-reference", stamp()));
  mkdirSync(outDir, { recursive: true });
  const sim = resolveSimulator({});
  if (!sim || sim.found !== true) {
    process.stderr.write("foundation-reference: 模拟器不可用（resolveSimulator.found=false）\n");
    return 2;
  }
  const saveSrc = path.resolve(options.tetrisSave || defaultReferenceSave());
  if (!existsSync(saveSrc)) {
    process.stderr.write("foundation-reference: 参考存档不存在：" + saveSrc + "（用 --tetris-save 指定）\n");
    return 2;
  }
  const archive = JSON.parse(readFileSync(saveSrc, "utf8"));
  const scripts = (archive.assets && archive.assets.scripts) || [];
  const saveCopy = path.join(outDir, "reference.save.json");
  copyFileSync(saveSrc, saveCopy);

  const rendered = await renderReference(saveCopy, outDir, options.canvas);
  const refPng = Buffer.isBuffer(rendered.shot.png) ? rendered.shot.png : Buffer.from(rendered.shot.png || []);
  const refPngPath = path.join(outDir, "reference-render.png");
  writeFileSync(refPngPath, refPng);
  const refMetrics = pngMetrics(refPng);
  const refScene = sceneMetrics(rendered.got.snapshot?.scene);
  const logs = rendered.got.logs?.total ?? rendered.started.logs?.total ?? 0;

  // 生成物截图（可选）：存在才做并排与差值基线。
  const demoPath = path.resolve(options.demoPng);
  let demo = null;
  let sideBySidePath = null;
  if (existsSync(demoPath)) {
    const demoPng = readFileSync(demoPath);
    demo = { path: rel(process.cwd(), demoPath), png: pngMetrics(demoPng) };
    const side = composeSideBySide(refPng, demoPng);
    sideBySidePath = path.join(outDir, "reference-vs-demo.png");
    writeFileSync(sideBySidePath, side);
  }

  const result = {
    schemaVersion: 1,
    kind: "foundation-reference-render",
    generatedAt: new Date().toISOString(),
    env: { node: process.version, simRoot: sim.root, canvasId: options.canvas },
    reference: {
      save: saveSrc,
      saveBytes: readFileSync(saveCopy).length,
      revision: archive.version ?? null,
      name: archive.meta?.name ?? null,
      scripts: scripts.length,
      png: rel(outDir, refPngPath),
      pngBytes: refMetrics.bytes,
      distinctColors: refMetrics.distinctColors,
      scene: refScene,
      logs,
    },
    demo,
    sideBySide: sideBySidePath ? rel(outDir, sideBySidePath) : null,
    thresholds: {
      minSceneNodes: Math.ceil(refScene.nodes * 0.5),
      minDistinctColors: Math.ceil(refMetrics.distinctColors * 0.5),
      minClientTemplates: 3,
      placeholderImages: 0,
    },
    note: "L2 参考差分口径见 docs/foundation/TETRIS-REFERENCE.md §6 / ADR-0015；生成物达标需 scene nodes / distinctColors 分别 ≥ 参考的 50%，且 0 个占位白块。",
  };
  const resultPath = path.join(outDir, "reference-render.json");
  writeFileSync(resultPath, JSON.stringify(result, null, 2) + "\n");

  if (options.record) {
    const recordDir = path.resolve(options.record);
    mkdirSync(recordDir, { recursive: true });
    copyFileSync(refPngPath, path.join(recordDir, "tetris-ref-render-pc.png"));
    if (sideBySidePath) copyFileSync(sideBySidePath, path.join(recordDir, "ref-vs-demo-side-by-side.png"));
    writeFileSync(path.join(recordDir, "REFERENCE-RENDER.json"), JSON.stringify(result, null, 2) + "\n");
  }

  if (options.json) process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  else {
    const lines = [];
    lines.push("参考作品渲染：" + (result.reference.name || "?") + "（" + result.reference.scripts + " 脚本 / " + result.reference.saveBytes + "B save）");
    lines.push("  参考：" + result.reference.scene.nodes + " nodes（image " + result.reference.scene.imageNodes + " / text " + result.reference.scene.textNodes + "）· " + result.reference.pngBytes + "B · " + result.reference.distinctColors + " 色 · " + result.reference.logs + " 日志");
    if (result.demo) lines.push("  生成物：" + result.demo.png.bytes + "B · " + result.demo.png.distinctColors + " 色（" + result.demo.path + "）");
    lines.push("  L2 阈值：nodes ≥ " + result.thresholds.minSceneNodes + " · distinctColors ≥ " + result.thresholds.minDistinctColors + " · 占位白块 = " + result.thresholds.placeholderImages);
    lines.push("  输出：" + rel(process.cwd(), outDir));
    process.stdout.write(lines.join("\n") + "\n");
  }
  return 0;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write("foundation-reference: " + (error && error.message ? error.message : String(error)) + "\n");
      process.exit(error && error.environment ? 2 : 1);
    }
  );
}

export { main };

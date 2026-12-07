#!/usr/bin/env node
// scripts/foundation/l2-gilfix.mjs — 把 L2 主体的「编辑器语义字段」写进 .gil（ADR-0016 落地步）
//
// 为什么需要这一步：宿主 CLI 逐字拒绝 client-* 的文本/颜色写入
//   （--text →「client-* 控件文本由容器模板定义，当前 CLI 不可写」；--color →「记录 X 不是素材容器」），
//   而锚点/坐标根本没有 CLI 面；同时宿主 --position 吃的是**编辑器绝对坐标**（1600×900，中心=800,450），
//   我们之前把中心系设计坐标直接当编辑器坐标传，wire 里被减掉 (800,450) ⇒ 控件整体左移下移到画布外
//   （2026-12-07 用户截图；device-run 取证：标题设计 (0,326) → 实存 (-800,-124)）。
//
// 本步做法：按规格把每个控件写成「编辑器绝对坐标 + anchor 0.5/pivot 0.5」，容器写成铺满，
// 文本/图片色/图片素材（assetId + imageType）直写字段；写后 resync 并回读，断言
// in-canvas=100% 且本 spec 点名的图片控件 imageColor/assetId/imageType 三字段齐全。
//
// 用法：
//   node scripts/foundation/l2-gilfix.mjs --map-id <id> --ui-evidence <l2-ui evidence.json> [--write] [--json]
//   node scripts/foundation/l2-gilfix.mjs --map-id <id> --ui-evidence <...> --dry-run --json
// 退出码：0 全过；1 断言红；2 参数/环境错误。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildL2Subject, L2_DESIGN_CANVAS } from "./l2-subject.mjs";
import { resolveHostRoot } from "../../qianxing/adapters/host-tools.mjs";
// 写后自读用同一套 wire 解析（qianxing/ui/gilfields.mjs）：本步的图片字段判据不靠 gilpatch 的
// 自我回读，而是重新从磁盘 .gil 读一遍，避免"写者自证"。
import { readControlFields, readGilFile } from "../../qianxing/ui/gilfields.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const DEFAULT_PLAYER_ID = 110170759;
/** 编辑器绝对坐标的画布（宿主 ui/src/types.ts:147：1600×900 中心 = 800,450）。 */
export const EDITOR_CANVAS = Object.freeze({ width: 1600, height: 900 });
export const SIM_ONLY_TYPES = Object.freeze(["ClientUICursorEventAreaControl"]);

function parseArgs(argv) {
  const out = { mapId: null, uiEvidence: null, write: false, json: false, playerId: DEFAULT_PLAYER_ID, out: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--map-id") out.mapId = Number(next());
    else if (arg === "--ui-evidence") out.uiEvidence = next();
    else if (arg === "--write") out.write = true;
    else if (arg === "--dry-run") out.write = false;
    else if (arg === "--json") out.json = true;
    else if (arg === "--player-id") out.playerId = Number(next());
    else if (arg === "--out") out.out = next();
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw Object.assign(new Error("未知参数：" + arg), { code: "ARGS_INVALID" });
  }
  return out;
}

function run(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
  return { code: r.status, out: String(r.stdout ?? ""), err: String(r.stderr ?? "") };
}

function flatten(records) {
  const out = [];
  const walk = (n, parent) => {
    if (!n || typeof n !== "object") return;
    out.push({ id: n.id, name: n.name, kind: n.kind, parentId: parent, geometry: n.geometry ?? null });
    for (const c of Array.isArray(n.children) ? n.children : []) walk(c, n.id);
  };
  for (const n of Array.isArray(records) ? records : []) walk(n, null);
  return out;
}

/** 设计坐标（中心系，向前兼容）→ 编辑器绝对坐标（原点左下、y 向上）。 */
export function toEditorCoords(position) {
  return [
    Math.round(position[0] + EDITOR_CANVAS.width / 2),
    Math.round(position[1] + EDITOR_CANVAS.height / 2),
  ];
}

/** 图片控件素材字段的默认值：宿主 donor 默认 100005=五角星，L2 口径缺省必须是矩形。 */
const DEFAULT_IMAGE_ASSET_ID = 100001;
/**
 * 规格的 #AARRGGBB / #RRGGBB → wire uint32（f504 textColor 是 varint uint32）。
 * 为什么必须写：宿主 client-textbox 的 donor 文本色是 0xFFFFFFFF（白），
 * 不写 textColor ⇒ 真机/派生渲染全是白字（2026-12-07 派生渲染抓到：40 个文本框 color 全白、
 * 色彩密度 2094 < 2369 阈值、纯白 1.26%）。这是 D-033 同类"只写了部分字段"的坑。
 */
export function textColorOf(props, label) {
  const raw = props.fontColor;
  if (raw === undefined || raw === null || raw === "") return null;
  const text = String(raw).trim();
  const hex = text.startsWith("#") ? text.slice(1) : text;
  if (!/^[0-9a-fA-F]{6}$/.test(hex) && !/^[0-9a-fA-F]{8}$/.test(hex)) {
    specFail(label + " 的 fontColor 非法（要 #RRGGBB 或 #AARRGGBB，wire f504 uint32），收到 " + JSON.stringify(raw));
  }
  const value = hex.length === 6 ? "FF" + hex : hex;
  return Number.parseInt(value, 16) >>> 0;
}

/** 宿主 image_mode.ts 的 imageType 枚举：1=Basic / 2=Stretch。 */
const IMAGE_TYPE_BASIC = 1;
const IMAGE_TYPE_STRETCH = 2;

function specFail(message) {
  throw Object.assign(new Error("l2-gilfix: " + message), { code: "SPEC_INVALID" });
}

/** props.imageId → wire f84.f503 assetId（缺省 100001；非法 fail-closed，不兜底猜）。 */
function imageAssetIdOf(props, label) {
  const raw = props.imageId ?? DEFAULT_IMAGE_ASSET_ID;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > 0x7fffffff) {
    specFail(label + " 的 imageId 非法（需 1..2^31-1 的整数，wire f84.f503），收到 " + JSON.stringify(raw));
  }
  return value;
}

/** props.imageType → wire f84.f504 imageType（缺省 1=Basic；只接受 1/2，其余 fail-closed）。 */
function imageTypeOf(props, label) {
  const raw = props.imageType ?? IMAGE_TYPE_BASIC;
  const value = Number(raw);
  if (value !== IMAGE_TYPE_BASIC && value !== IMAGE_TYPE_STRETCH) {
    specFail(label + " 的 imageType 非法（只接受 " + IMAGE_TYPE_BASIC + "=Basic / " + IMAGE_TYPE_STRETCH + "=Stretch，wire f84.f504），收到 " + JSON.stringify(raw));
  }
  return value;
}

/** 规格 → gilpatch spec（纯函数，可单测）。 */
export function buildSpec({ blueprint, instanceNodeId, idByName }) {
  const panel = blueprint.ui[0];
  const root = panel.controls[0];
  const children = Array.isArray(root.children) ? root.children : [];
  const controls = [];
  const missing = [];
  for (const child of children) {
    if (SIM_ONLY_TYPES.includes(child.type)) continue;
    const id = idByName.get(child.name);
    if (!id) {
      missing.push(child.name);
      continue;
    }
    const props = child.props ?? {};
    const entry = {
      id,
      anchorMin: [0.5, 0.5],
      anchorMax: [0.5, 0.5],
      pivot: [0.5, 0.5],
      position: toEditorCoords([Number(props.position?.x ?? 0), Number(props.position?.y ?? 0)]),
      size: [Math.round(Number(props.size?.x ?? 0)), Math.round(Number(props.size?.y ?? 0))],
    };
    if (child.type === "ClientUITextBoxControl") {
      entry.text = String(props.text ?? "");
      if (Number.isFinite(Number(props.fontSize))) entry.fontSize = Number(props.fontSize);
      // 文本色（f504）：不写就沿用 donor 的白色（真机白字、派生渲染色彩密度掉到 2094）。
      const textColor = textColorOf(props, child.name);
      if (textColor !== null) entry.textColor = textColor;
    } else if (child.type === "ClientUIImageControl") {
      // 素材字段三件套：颜色 + 素材 id + imageType。只写 imageColor 时引擎用宿主默认素材
      // （100005=五角星）⇒ 真机 161 个图元全是星星（2026-12-07 用户截图）。
      entry.imageColor = String(props.imageColor ?? "#FF808080");
      entry.assetId = imageAssetIdOf(props, child.name);
      entry.imageType = imageTypeOf(props, child.name);
    }
    controls.push(entry);
  }
  return {
    spec: {
      container: { id: instanceNodeId, anchorMin: [0, 0], anchorMax: [1, 1], sizeDelta: [0, 0] },
      controls,
    },
    missing,
  };
}

/**
 * 写后自读判据：只对本 spec 点名的图片控件断言 imageColor/assetId/imageType 齐全，
 * 且 assetId/imageType 等于规格。模板里的历史图片记录（如 100005 的模板图）不在 spec 里，不参与判红。
 * 纯函数（只吃 readControlFields 的结果），单测可直接用假 records 验判据。
 */
export function verifyImageSpecControls(read, controls) {
  const named = (Array.isArray(controls) ? controls : []).filter((item) => item.assetId !== undefined || item.imageType !== undefined);
  const out = {
    expected: named.length,
    total: 0,
    withColor: 0,
    withAssetId: 0,
    withImageType: 0,
    mismatch: [],
    none: [],
    ok: true,
  };
  for (const item of named) {
    const expected = { imageColor: item.imageColor ?? null, assetId: item.assetId, imageType: item.imageType };
    const record = read?.records instanceof Map ? read.records.get(item.id) : read?.records?.[item.id];
    if (!record) {
      out.mismatch.push({ id: item.id, name: null, expected, actual: "记录不存在" });
      continue;
    }
    out.total += 1;
    const image = record.image ?? null;
    if (!image) {
      out.none.push(item.id);
      out.mismatch.push({ id: item.id, name: record.name ?? null, expected, actual: null });
      continue;
    }
    if (image.color !== null && image.color !== undefined) out.withColor += 1;
    if (image.assetId !== null && image.assetId !== undefined) out.withAssetId += 1;
    if (image.imageType !== null && image.imageType !== undefined) out.withImageType += 1;
    const problems = [];
    if (image.color === null || image.color === undefined) problems.push("imageColor");
    if (image.assetId !== item.assetId) problems.push("assetId");
    if (image.imageType !== item.imageType) problems.push("imageType");
    if (problems.length) {
      out.mismatch.push({
        id: item.id,
        name: record.name ?? null,
        expected,
        actual: { color: image.color ?? null, assetId: image.assetId ?? null, imageType: image.imageType ?? null },
        fields: problems,
      });
    }
  }
  out.ok = out.mismatch.length === 0;
  return out;
}

/**
 * 文本三字段自读判据（与图片三字段同形）：spec 点名的文本框，text / fontSize / textColor 必须等于规格。
 * 为什么不靠 gilpatch 的自报：写者自证会在"只写了一部分字段"时照样绿（D-033 就是只写 imageColor）。
 */
export function verifyTextSpecControls(read, controls) {
  const named = (Array.isArray(controls) ? controls : []).filter((item) => item.text !== undefined);
  const out = { expected: named.length, withText: 0, withFontSize: 0, withColor: 0, mismatch: [], ok: true };
  for (const item of named) {
    const expected = { text: item.text, fontSize: item.fontSize ?? null, textColor: item.textColor ?? null };
    const record = read?.records instanceof Map ? read.records.get(item.id) : read?.records?.[item.id];
    if (!record) {
      out.mismatch.push({ id: item.id, name: null, expected, actual: "记录不存在" });
      continue;
    }
    const text = record.text ?? null;
    const problems = [];
    if (!text) problems.push("text");
    else {
      if (typeof text.value === "string" && text.value.length) out.withText += 1;
      if (text.fontSize !== null && text.fontSize !== undefined) out.withFontSize += 1;
      if (text.color !== null && text.color !== undefined) out.withColor += 1;
      if (text.value !== item.text) problems.push("text");
      if (item.fontSize !== undefined && text.fontSize !== item.fontSize) problems.push("fontSize");
      if (item.textColor !== undefined && text.color !== item.textColor) problems.push("textColor");
    }
    if (problems.length) {
      out.mismatch.push({
        id: item.id,
        name: record.name ?? null,
        expected,
        actual: text ? { text: String(text.value ?? "").slice(0, 40), fontSize: text.fontSize ?? null, color: text.color ?? null } : null,
        fields: problems,
      });
    }
  }
  out.ok = out.mismatch.length === 0;
  return out;
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help || !options.mapId) {
    process.stdout.write([
      "L2 主体字段落地（gilpatch 包装）：编辑器绝对坐标 + anchor 0.5 + 文本/图片色/图片素材(assetId+imageType) + 容器铺满",
      "用法：node scripts/foundation/l2-gilfix.mjs --map-id <id> --ui-evidence <l2-ui evidence.json> [--write|--dry-run] [--json]",
    ].join("\n") + "\n");
    return options.help ? 0 : 2;
  }
  if (!options.uiEvidence || !existsSync(path.resolve(options.uiEvidence))) {
    process.stderr.write("l2-gilfix: 缺 --ui-evidence（l2-ui 产出的 evidence.json）\n");
    return 2;
  }
  const uiEvidence = JSON.parse(readFileSync(path.resolve(options.uiEvidence), "utf8"));
  const instanceNodeId = Number(uiEvidence?.paths?.p3?.instanceNode ?? 0);
  if (!Number.isSafeInteger(instanceNodeId) || instanceNodeId <= 0) {
    process.stderr.write("l2-gilfix: ui evidence 里没有 paths.p3.instanceNode\n");
    return 2;
  }
  const gilPath = String(uiEvidence?.map?.saveGil ?? "");
  if (!existsSync(gilPath)) {
    process.stderr.write("l2-gilfix: ui evidence 里的 saveGil 不存在：" + gilPath + "\n");
    return 2;
  }

  // 名字 → .gil 控件 id（宿主 tree 回读；名字在主体规格里唯一）。
  // 宿主根从 qianxing.config.json / sources.json 解析，不硬编码（硬编码门禁 + 换机器会炸）。
  // 路径优先级：evidence 里的实采绝对路径 → resolveHostRoot()（env/配置/记录值，不硬编码）
  const hostRoot = String(uiEvidence?.host?.root ?? "") || String(resolveHostRoot().root ?? "");
  if (!hostRoot || hostRoot.startsWith("<")) {
    const resolved = resolveHostRoot();
    if (!resolved || resolved.found === false || !resolved.root) {
      process.stderr.write("l2-gilfix: 解析不出宿主根（qianxing.config.json / sources.json / QIANXING_HOST_ROOT）\n");
      return 2;
    }
    process.env.QIANXING_HOST_ROOT = String(resolved.root);
  }
  const tree = run(process.execPath, [
    path.join(hostRoot, "bin", "gsts.mjs"),
    "assets:ui", "list", "--tree", "--gil", gilPath, "--format", "json",
  ], { cwd: hostRoot });
  let parsedTree = null;
  try {
    parsedTree = JSON.parse(tree.out.slice(tree.out.indexOf("{"), tree.out.lastIndexOf("}") + 1));
  } catch {
    parsedTree = null;
  }
  if (!parsedTree) {
    process.stderr.write("l2-gilfix: 宿主 tree 回读失败：" + (tree.err || tree.out).slice(0, 300) + "\n");
    return 2;
  }
  const flat = flatten(parsedTree.tree);
  const idByName = new Map(flat.map((n) => [n.name, n.id]));
  const { blueprint } = buildL2Subject();
  const { spec, missing } = buildSpec({ blueprint, instanceNodeId, idByName });

  const outDir = path.resolve(options.out || path.join("qianxing", "out", "foundation-l2-gilfix", String(options.mapId)));
  mkdirSync(outDir, { recursive: true });
  const specPath = path.join(outDir, "spec.json");
  writeFileSync(specPath, JSON.stringify(spec, null, 2) + "\n");

  const args = ["qianxing/ui/gilpatch.mjs", "--gil", gilPath, "--spec", specPath, "--json", "--map-id", String(options.mapId)];
  if (options.write) args.push("--write");
  const patch = run(process.execPath, args);
  let report = null;
  try {
    report = JSON.parse(patch.out.slice(patch.out.indexOf("{"), patch.out.lastIndexOf("}") + 1));
  } catch {
    report = null;
  }
  // 图片字段自读：读者就是磁盘上的 .gil 本身，所以 dry-run 与 --write 两种模式都算。
  //   dry-run = 对"当前 .gil"的只读断言（写盘链末尾用它复核 assets:scripts update / resync 之后的最终图）；
  //   --write = 写后自证（不吃 gilpatch 的自报回读，重新从磁盘读一遍）。
  // 只对本 spec 点名的图片控件判 imageColor/assetId/imageType 三字段（模板历史图不在 spec 里，不判红）。
  const imageSpecCount = spec.controls.filter((item) => item.assetId !== undefined || item.imageType !== undefined).length;
  let images = null;
  let texts = null;
  try {
    const selfRead = readControlFields(readGilFile(gilPath).bytes);
    images = verifyImageSpecControls(selfRead, spec.controls);
    texts = verifyTextSpecControls(selfRead, spec.controls);
  } catch (error) {
    images = {
      expected: imageSpecCount,
      total: 0,
      withColor: 0,
      withAssetId: 0,
      withImageType: 0,
      mismatch: [],
      none: [],
      ok: false,
      error: { code: error?.code ?? "E_GILFIX_SELFREAD", message: String(error?.message ?? error) },
    };
  }
  const imageOk = Boolean(images && images.ok === true);
  const textOk = texts === null ? true : Boolean(texts && texts.ok === true);
  const result = {
    schemaVersion: 1,
    kind: "foundation-l2-gilfix",
    generatedAt: new Date().toISOString(),
    mapId: options.mapId,
    gil: gilPath,
    instanceNodeId,
    mode: options.write ? "write" : "dry-run",
    spec: {
      container: spec.container.id,
      controls: spec.controls.length,
      text: spec.controls.filter((c) => c.text !== undefined).length,
      imageColor: spec.controls.filter((c) => c.imageColor !== undefined).length,
      image: spec.controls.filter((c) => c.assetId !== undefined).length,
    },
    missingNames: missing.slice(0, 8),
    images,
    texts,
    gilpatch: report ? { ok: report.ok, inCanvasPct: report.inCanvas?.pct ?? report.inCanvasPct ?? null, patched: report.patched ?? null } : null,
    ok: Boolean(report && report.ok !== false && missing.length === 0 && imageOk && textOk),
    exitCode: patch.code,
    stderr: patch.err.slice(-1200),
  };
  writeFileSync(path.join(outDir, "L2-GILFIX-EVIDENCE.json"), JSON.stringify(result, null, 2) + "\n");
  const lines = [
    "L2 gilfix：" + (result.ok ? "通过" : "未通过"),
    "  控件 " + spec.controls.length + "（文本 " + result.spec.text + " / 颜色 " + result.spec.imageColor + " / 图片 " + result.spec.image + "）",
    "  in-canvas " + (result.gilpatch?.inCanvasPct ?? "?") + "%",
  ];
  if (images) {
    const selfReadNote = images.error ? "，自读失败 " + images.error.code : "";
    lines.push("  图片字段（自读）：应到 " + images.expected + " 张，color " + images.withColor + " / assetId " + images.withAssetId + " / imageType " + images.withImageType + "，mismatch " + images.mismatch.length + selfReadNote);
    if (images.mismatch.length) lines.push("  图片 mismatch 前几条：" + JSON.stringify(images.mismatch.slice(0, 5)));
  }
  if (texts) {
    lines.push("  文本字段（自读）：应到 " + texts.expected + " 个，text " + texts.withText + " / fontSize " + texts.withFontSize + " / textColor " + texts.withColor + "，mismatch " + texts.mismatch.length);
    if (texts.mismatch.length) lines.push("  文本 mismatch 前几条：" + JSON.stringify(texts.mismatch.slice(0, 5)));
  }
  lines.push("  证据 " + path.relative(ROOT, outDir));
  if (options.json) process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  else process.stdout.write(lines.join("\n") + "\n");
  return result.ok ? 0 : 1;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    process.stderr.write("l2-gilfix: " + (error && error.message ? error.message : String(error)) + "\n");
    process.exit(error && error.code === "ARGS_INVALID" ? 2 : 1);
  }
}

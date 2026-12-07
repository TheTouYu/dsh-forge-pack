#!/usr/bin/env node
// scripts/foundation/l2-subject.mjs — L2 主体规格（单一真源；契约 docs/foundation/L2-CONTRACT.md §1）
//
// 为什么单独一个模块：L2 要产出**两个**产物（真机 .gil + 模拟器存档），两边都从这一份规格派生，
// 才能做交叉回读（控件数/名字/几何一致）。规格改这里，两边同时变；不许各自手抄一份。
//
// 设计口径（2026-12-07 模拟器实测，见契约 §1.1）：
//   - **绘制顺序**：先出现的兄弟盖住后出现的兄弟（实测 bg-first 61 色 / bg-last 332 色）
//     ⇒ 背板最后 push；同组内上层元素先 push（文字先于底、填充先于条底）。
//   - **色彩密度来自文字抗锯齿**（12 个 CJK 文本框 ≈ 709 色；12 文本 + 120 色块 = 2,031 色）。
//     ⇒ 主体必须文案密度高（多标签/多数值/多状态行）；半透明叠加与 softEdge 在模拟器**不产生过渡色**。
//   - **FN-001 框高**：文本框 h ≥ fontSize×1.45+4，否则引擎整行不画（实测 34px/52 高整行消失）。
//     本模块在构造时自检，违反直接抛错（不靠人记）。
//   - 静态图形资产只有 100001 矩形 / 100002 椭圆 / 100003 三角形；每个 image 控件必须显式 imageColor，
//     不留默认白（0 占位白块的判据）。
//   - 布局基准 1280×720、中心原点、y 向上为正（qianxing/sim/save.mjs 契约 §1.2）。
//   - 不含任何游戏玩法内容（基础建设期间冻结游戏内容，见 FOUNDATION-COMPLETION-PLAN §6）。
//
// 用法：
//   import { buildL2Subject } from "./l2-subject.mjs";
//   const { blueprint, expect } = buildL2Subject();
//   node scripts/foundation/l2-subject.mjs --json     # 自检：打印规格统计（不写盘、不起模拟器）

export const L2_SUBJECT_ID = "l2-subject";
export const L2_SUBJECT_NAME = "L2 基础建设验收台";
export const L2_DESIGN_CANVAS = Object.freeze({ width: 1280, height: 720 });
export const STATIC_IMAGE_ASSETS = Object.freeze({ rect: 100001, ellipse: 100002, triangle: 100003 });
/** FN-001：文本框最小框高 = ceil(fontSize × 1.45 + 4)。 */
export const minTextBoxHeight = (fontSize) => Math.ceil(fontSize * 1.45 + 4);

/** 确定性配色：按索引取色相（不用随机，保证两次构建 byte-identical）。 */
export function hueColor(index, { s = 0.62, l = 0.52, alpha = "FF" } = {}) {
  const h = (index * 137.508) % 360;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    return Math.round(255 * c).toString(16).padStart(2, "0");
  };
  return "#" + alpha + f(0) + f(8) + f(4);
}

function makeText(id, name, x, y, w, h, value, opts = {}) {
  const fontSize = opts.fontSize ?? 26;
  const need = minTextBoxHeight(fontSize);
  if (h < need) throw new Error("FN-001 违反：" + id + " 框高 " + h + " < " + need + "（fontSize " + fontSize + "）");
  return {
    id, name, type: "ClientUITextBoxControl",
    props: {
      position: { x, y }, size: { x: w, y: h },
      text: value,
      fontSize,
      fontColor: opts.fontColor ?? "#FFEAF2FF",
      bgColor: opts.bgColor ?? "#00141E28",
      enableOutline: opts.outline === false ? false : true,
      outlineColor: opts.outlineColor ?? "#FF000000",
      horizontalAlignment: opts.align ?? "Left",
      verticalAlignment: "Middle",
    },
  };
}

function makeImage(id, name, x, y, w, h, color, opts = {}) {
  return {
    id, name, type: "ClientUIImageControl",
    props: {
      position: { x, y }, size: { x: w, y: h },
      imageId: opts.imageId ?? STATIC_IMAGE_ASSETS.rect,
      imageType: 1,
      imageColor: color,
    },
  };
}

/**
 * 构造 L2 主体：单个验收面板，控件数 ≥ 参考作品 329 nodes 的 50%（165）。
 * 布局：标题区 → 4 张数值卡 → 12×12 图元网格 → 左列状态行 → 右列进度条 + 指标表 → 底部按钮 → 底注。
 */
export function buildL2Subject() {
  const children = [];
  const textNodes = [];
  // 交互档绑定：光标点击 / 交互键按下 → 发客户端信号（正控实证：这两条会让客户端日志命中）。
  // 生成器（qianxing/generate/lua.mjs）按 event=cursor-* / key 生成 QAX.input.on_cursor / on_key。
  const bindings = [
    { event: "cursor-click", control: "l2-probe-cursor", action: "send-signal", signal: "l2_subject_click" },
    { event: "key", control: "l2-probe-cursor", key: "InteractKey", phase: "down", action: "send-signal", signal: "l2_subject_key" },
  ];
  const push = (c) => {
    children.push(c);
    if (c.type === "ClientUITextBoxControl") textNodes.push(c);
    return c;
  };

  // ---- 1) 标题区（顶部，y 322 / 286） ----
  push(makeText("l2-title", "标题", 0, 326, 1180, 56, L2_SUBJECT_NAME + " · Foundation L2", { fontSize: 34, fontColor: "#FF7FD4FF" }));
  push(makeText("l2-subtitle", "副标题", 0, 286, 1180, 34,
    "P2 直写 .gil · P3 CLI 装配 · P5 tetris 配方 —— 控件树可回读、脚本可挂载、图可注入", { fontSize: 20, fontColor: "#FFB9C7D6" }));

  // ---- 2) 四张数值卡（y 232；值/名/底 的 z 顺序：值 → 名 → 底） ----
  const cards = [
    { name: "控件数", value: "198" },
    { name: "模板数", value: "3" },
    { name: "脚本", value: "mounted" },
    { name: "图元网格", value: "12 × 12" },
  ];
  cards.forEach((card, i) => {
    const x = -465 + i * 310;
    push(makeText(`l2-card-${i}-value`, `数值卡${i} 值`, x + 64, 232, 180, 52, card.value, { fontSize: 30, fontColor: hueColor(i + 3, { l: 0.68 }) }));
    push(makeText(`l2-card-${i}-name`, `数值卡${i} 名`, x - 96, 232, 100, 32, card.name, { fontSize: 18, fontColor: "#FF8FA6BC" }));
    push(makeImage(`l2-card-${i}-bg`, `数值卡${i} 底`, x, 232, 290, 64, "#FF1B2836"));
  });

  // ---- 3) 12×12 图元网格（中心 y 20；24px 单元 + 3px 间隙 = 321 见方） ----
  const COLS = 12;
  const ROWS = 12;
  const CELL = 24;
  const GAP = 3;
  const gridW = COLS * (CELL + GAP) - GAP;
  const gridH = ROWS * (CELL + GAP) - GAP;
  const gridCenterY = 20;
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const i = r * COLS + c;
      const cx = -gridW / 2 + c * (CELL + GAP) + CELL / 2;
      const cy = gridCenterY + gridH / 2 - r * (CELL + GAP) - CELL / 2;
      push(makeImage(`l2-cell-${i}`, `图元${i}`, cx, cy, CELL, CELL,
        hueColor(i, { l: 0.46 + ((i % 5) * 0.055) }), { imageId: i % 7 === 0 ? STATIC_IMAGE_ASSETS.ellipse : STATIC_IMAGE_ASSETS.rect }));
    }
  }

  // ---- 4) 左列六条状态行（x -360 / w 520；y 150 → -30 步长 36） ----
  const status = [
    "地图 GF-F2-….gil 已 resync：Save / Temp sha 一致",
    "控件树回读 198 / 198，模板 3 个，无悬空挂载",
    "Lua 三同步：inline = external = Temp（字节相等）",
    "服务端图已注入并挂关卡实体，f22 回传就绪",
    "渲染：0 占位白块 · 文字 fits 全绿 · 色数达标",
    "参考差分：结构 / 渲染 / 交互 三档待并排核验",
  ];
  status.forEach((line, i) => {
    push(makeText(`l2-status-${i}`, `状态行${i}`, -360, 150 - i * 36, 520, 32, line, { fontSize: 18, fontColor: "#FFC7E3D6" }));
  });

  // ---- 5) 右列三组进度条（x 430 / w 300；填充先于条底） ----
  const bars = [
    { label: "控件树回读", ratio: 0.86, color: "#FF52D6A0" },
    { label: "Lua 三同步", ratio: 0.62, color: "#FF62A8FF" },
    { label: "参考差分", ratio: 0.41, color: "#FFFFC65C" },
  ];
  bars.forEach((bar, i) => {
    const by = 150 - i * 46;
    const fillW = Math.max(8, Math.round(300 * bar.ratio));
    push(makeText(`l2-bar-${i}-label`, `进度条${i} 名`, 430, by + 32, 300, 30, bar.label + " · " + Math.round(bar.ratio * 100) + "%", { fontSize: 17, fontColor: "#FF9FB3C8" }));
    push(makeImage(`l2-bar-${i}-fill`, `进度条${i} 填充`, 430 - 150 + fillW / 2, by, fillW, 16, bar.color));
    push(makeImage(`l2-bar-${i}-bg`, `进度条${i} 底`, 430, by, 300, 16, "#FF1A2430"));
  });

  // ---- 6) 右列指标表（6 行 × 名/值；y -10 → -160） ----
  const table = [
    ["场景节点", "198"],
    ["模板数", "3"],
    ["脚本挂载", "1 / 1"],
    ["服务端图", "injected"],
    ["f22 回传", "ready"],
    ["占位白块", "0"],
  ];
  table.forEach((row, i) => {
    const ty = -10 - i * 30;
    push(makeText(`l2-stat-${i}-value`, `指标${i} 值`, 470, ty, 150, 30, row[1], { fontSize: 17, align: "Right", fontColor: hueColor(i + 11, { l: 0.7 }) }));
    push(makeText(`l2-stat-${i}-name`, `指标${i} 名`, 340, ty, 120, 30, row[0], { fontSize: 17, fontColor: "#FF8FA6BC" }));
  });

  // ---- 7) 底部六个按钮（y -230；文案先于底） ----
  const buttons = ["开始装配", "回读控件树", "挂载脚本", "注入节点图", "渲染差分", "导出证据"];
  buttons.forEach((label, i) => {
    const x = -480 + i * 192;
    push(makeText(`l2-btn-${i}-text`, `按钮${i} 文案`, x, -230, 168, 40, label, { fontSize: 22, align: "Center" }));
    push(makeImage(`l2-btn-${i}-bg`, `按钮${i} 底`, x, -230, 176, 48, "#FF24405C"));
  });

  // ---- 8) 底注三条（y -286 → -342） ----
  const footer = [
    "绘制顺序：先出现的兄弟盖住后出现的兄弟 → 背板最后 push（实测 bg-first 61 色 / bg-last 332 色）",
    "色彩密度：文字抗锯齿（12 个 CJK 文本框 ≈ 709 色）；半透明与 softEdge 在模拟器不产生过渡色",
    "阈值来源：参考作品 329 nodes / 4,737 色 → L2 出口 nodes ≥ 165、色 ≥ 2,369、占位白块 = 0",
  ];
  footer.forEach((line, i) => {
    push(makeText(`l2-footer-${i}`, `底注${i}`, 0, -286 - i * 26, 1180, 30, line, { fontSize: 17, fontColor: "#FF6E8194", outline: false }));
  });

  // ---- 8.5) 交互热区（光标事件区域；**模拟器/引擎侧控件，宿主 CLI 无创建入口**） ----
  // 为什么单列：宿主 assets:ui create 只支持 textbox|image|custom-button|input-box|message-queue，
  // 没有「光标事件区域」类型（真实项目靠编辑器手工加或 GIA 导入）。所以它只进模拟器产物，
  // 交叉回读按「可创建子集」比（expect.gilControls = controls - 1），不许静默忽略。
  push({
    id: "l2-probe-cursor",
    name: "交互热区",
    type: "ClientUICursorEventAreaControl",
    props: { position: { x: 0, y: 0 }, size: { x: 400, y: 200 }, raycastTarget: true },
  });

  // ---- 9) 背板最后 push（z 最低，衬托全部前景；见 §0 绘制顺序铁律） ----
  push(makeImage("l2-backdrop", "验收台背板", 0, 0, 1280, 720, "#FF10161F"));

  const panels = 1;
  const controls = children.length;
  // 模拟器/引擎侧控件（宿主 CLI 无创建入口，见 §8.5）：交叉回读按可创建子集比。
  const simulatorOnly = children.filter((c) => c.type === "ClientUICursorEventAreaControl").map((c) => c.id);
  const expect = {
    panels,
    controls,
    gilControls: controls - simulatorOnly.length,
    simulatorOnlyControls: simulatorOnly,
    bindings: bindings.length,
    templates: 3,
    scripts: 1,
    gridCells: COLS * ROWS,
    textNodes: textNodes.length,
    imageNodes: children.length - textNodes.length,
    // 结构阈值：参考 329 nodes 的 50%
    minSceneNodes: 165,
    designCanvas: { ...L2_DESIGN_CANVAS },
    staticAssets: { ...STATIC_IMAGE_ASSETS },
  };
  if (expect.controls + 2 < expect.minSceneNodes) {
    throw new Error("L2 主体控件数不足：" + expect.controls + "（需 ≥" + (expect.minSceneNodes - 2) + "）");
  }
  if (expect.textNodes < 24) {
    throw new Error("L2 主体文本框太少（" + expect.textNodes + "）：色彩密度靠文字抗锯齿，需 ≥24");
  }

  const blueprint = {
    schemaVersion: 1,
    game: {
      id: L2_SUBJECT_ID,
      name: L2_SUBJECT_NAME,
      description: "基础建设 L2 验收主体：同一份规格派生真机 .gil 与模拟器存档，用于结构/渲染/交互三档差分；不含游戏玩法。",
      source: { dir: "scripts/foundation", kind: "foundation-l2", specFile: "scripts/foundation/l2-subject.mjs" },
    },
    target: { platform: "qianxing", mode: "超限模式", players: 1 },
    ui: [
      {
        id: L2_SUBJECT_ID,
        name: L2_SUBJECT_NAME,
        template: "l2-subject-panel",
        layoutId: "默认布局",
        surface: "layout",
        clientScript: {
          id: "l2-subject",
          path: "lua/l2-subject.lua",
          entry: "OnStart",
          hooks: ["OnUpdate"],
          requires: [],
          sequence: [],
        },
        bindings,
        controls: [
          {
            id: "l2-root",
            name: "验收台根容器",
            type: "ClientUIContainerControl",
            props: { position: { x: 0, y: 0 }, size: { x: L2_DESIGN_CANVAS.width, y: L2_DESIGN_CANVAS.height }, showCursor: false },
            children,
          },
        ],
      },
    ],
  };
  return { blueprint, expect };
}

const invokedDirectly = process.argv[1] && /l2-subject\.mjs$/.test(process.argv[1]);
if (invokedDirectly) {
  const { blueprint, expect } = buildL2Subject();
  if (process.argv.includes("--json")) process.stdout.write(JSON.stringify({ blueprint, expect }, null, 2) + "\n");
  else {
    process.stdout.write([
      "L2 主体规格（" + L2_SUBJECT_NAME + "）",
      "  面板 " + expect.panels + " · 控件 " + expect.controls + "（文本 " + expect.textNodes + " / 图形 " + expect.imageNodes + "，网格 " + expect.gridCells + "）",
      "  模板 " + expect.templates + " · 脚本 " + expect.scripts + " · 结构阈值 scene nodes ≥ " + expect.minSceneNodes,
    ].join("\n") + "\n");
  }
}

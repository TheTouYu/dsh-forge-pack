// qianxing/verify/checklist.mjs — 真机试玩清单生成器（把「每个功能点都要亲自玩到」变成可勾选清单）
//
// 来源（真实事故）：FN-010 API 全绿 ≠ 看见；FN-019 用户报 N 个问题要全屏巡检；
// FN-020 一次试玩覆盖多项修复；FN-024 修复后自检出图；FN-025 素材必须用；FN-026 手机+PC 双端。
// 输出：结构化 JSON + Markdown 勾选表；每个控件/素材/宿主前置都有检查项与证据槽。
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const CHECKLIST_SCHEMA_VERSION = 1;
export const CHECKLIST_KIND = "qianxing-playtest-checklist";

const TEXT_FIT_MIN = (fontSize) => Number(fontSize) * 1.45 + 4;

function controlChecks(control) {
  const type = control?.type || "";
  const checks = [];
  const add = (id, label) => checks.push({ id, label });
  if (/TextBoxControl/.test(type)) {
    add("visible", "文字真的出现在屏幕上（不是 active/visible=ok 的读数）");
    add("fit", "框高 ≥ 1.45×字号+4；框宽按最长文案；valign=Middle");
    add("contrast", "文字与背景有对比（截图可读）");
    add("overflow", "最长/最短文案都不溢出、不裁行");
  } else if (/TextWindowControl/.test(type)) {
    add("visible", "长文本可见、可滚动到底");
    add("fit", "框高/行高、滚动条不遮挡");
  } else if (/PresetButtonControl/.test(type)) {
    add("visual", "有可见形状（图/底色）+ 文字/键帽，不是只有热区");
    add("states", "normal/hover/down 三态可区分");
    add("hit", "点一次有真实作用（状态变化或 actionLog），不是假按钮");
    add("size-stable", "点击前后控件尺寸不变（移动端历史 bug）");
    add("audio", "点击音/反馈音可听（若配置）");
  } else if (/ImageControl/.test(type)) {
    add("visible", "图片可见；fillType/fillAmount 生效");
    add("layout", "不遮挡文字/按钮；手机与 PC 布局都不重叠");
  } else if (/AnimationControl/.test(type)) {
    add("play", "动效能播放/停止；层级正确");
  } else if (/KeyHintControl/.test(type)) {
    add("keymap", "键位与 PC/手柄/移动端实际一致（F 交互不是 E）");
  } else if (/GridScrollerControl/.test(type)) {
    add("scroll", "列表可滚动/刷新；项数与数据一致");
  } else if (/CursorEventAreaControl/.test(type)) {
    add("cursor", "进入/离开/按下/抬起/点击/拖拽都触发；多点触控可用");
  } else if (/ReferenceControl/.test(type)) {
    add("instance", "模板实例化成功；子控件可访问");
  } else if (/ContainerControl/.test(type)) {
    add("layout", "容器/子控件层级正确；整体移动/缩放/隐藏可用");
  } else {
    add("visible", "控件可见且行为符合蓝图");
  }
  return checks;
}

function collectControls(controls, panelId, depth, out) {
  for (const control of Array.isArray(controls) ? controls : []) {
    if (!control || typeof control !== "object") continue;
    out.push({ panelId, depth, control });
    collectControls(control.children, panelId, depth + 1, out);
  }
}

export function buildChecklist(blueprint, options = {}) {
  if (!blueprint || typeof blueprint !== "object") throw new Error("blueprint 必须是对象");
  const game = blueprint.game?.name || blueprint.game?.id || "未命名游戏";
  const items = [];
  const textFitViolations = [];
  const panels = Array.isArray(blueprint.ui) ? blueprint.ui : [];
  for (const panel of panels) {
    const panelId = panel?.id || "panel";
    items.push({
      id: "panel:" + panelId,
      kind: "panel",
      panel: panelId,
      title: "面板 " + (panel?.name || panelId) + "（" + (panel?.surface || "screen") + "）",
      checks: [
        { id: "visible", label: "面板能打开/关闭，默认状态符合设计" },
        { id: "mobile", label: "手机布局（390×844 或目标机型）无重叠/裁切" },
        { id: "pc", label: "PC 布局（≥1280×720）无重叠/裁切" },
        { id: "layer", label: "浮层/按钮/文字层级不互相遮挡" },
      ],
      evidence: { screenshotMobile: null, screenshotPc: null, log: null, result: null },
    });
    const controls = [];
    collectControls(panel?.controls, panelId, 0, controls);
    for (const row of controls) {
      const control = row.control;
      const type = control?.type || "?";
      const checks = controlChecks(control);
      const props = control?.props || {};
      if (type === "ClientUITextBoxControl") {
        const fontSize = Number(props.fontSize);
        const height = Number(props.size?.y);
        if (Number.isFinite(fontSize) && fontSize > 0 && Number.isFinite(height) && height > 0 && height + 0.001 < TEXT_FIT_MIN(fontSize)) {
          textFitViolations.push({ panel: panelId, control: control.id, height, fontSize, minHeight: Number(TEXT_FIT_MIN(fontSize).toFixed(1)) });
          checks.unshift({ id: "fit-blocker", label: "【阻断】框高 " + height + " < 字号 " + fontSize + " 的最小可见高 " + TEXT_FIT_MIN(fontSize).toFixed(1) + "（FN-001，先修蓝图）" });
        }
      }
      items.push({
        id: "control:" + panelId + "/" + (control?.id || "?"),
        kind: "control",
        panel: panelId,
        control: control?.id || null,
        type,
        title: (control?.name || control?.id || "控件") + " · " + type,
        checks,
        evidence: { screenshot: null, log: null, result: null },
      });
    }
  }

  const assets = Array.isArray(blueprint.assets) ? blueprint.assets : [];
  for (const asset of assets) {
    items.push({
      id: "asset:" + (asset.id || "?"),
      kind: "asset",
      title: "素材 " + (asset.id || "?") + " · " + (asset.kind || "") + " · " + (asset.status || ""),
      checks: [
        { id: "used", label: "用户/设计给的素材真的用上（不是近似图形替代；FN-025）" },
        { id: "id", label: "运行时 id 来自资源目录/选型清单，不是列表下标（FN-006）" },
        { id: "visible", label: "在真机里可见/可听，且位置正确" },
      ],
      evidence: { screenshot: null, log: null, result: null },
    });
  }

  const audioRefs = Array.isArray(options.audioRefs) ? options.audioRefs : [];
  for (const ref of audioRefs) {
    items.push({
      id: "audio:" + (ref.id || "?"),
      kind: "audio",
      title: "音频 " + (ref.id || "?") + " · " + (ref.kind || "") + " · " + (ref.title || ""),
      checks: [
        { id: "route", label: ref.kind === "bgm" ? "BGM 走服务端图 597；客户端只发信号（FN-005/007）" : "音效走 PlayAudio2D；id 来自目录" },
        { id: "audible", label: "真机可听；音量/循环/结束符合预期" },
        { id: "duration", label: ref.kind === "bgm" ? "end=曲长；顺序播放用计时器（FN-008）" : "时长/衰减符合预期" },
      ],
      evidence: { screenshot: null, log: null, result: null },
    });
  }

  const mapId = blueprint.host?.inject?.mapId ?? null;
  items.push({
    id: "host:map",
    kind: "host",
    title: "宿主地图与写域",
    checks: [
      { id: "ownership", label: "只写本项目自己的地图；生产图只读（FN-022）" },
      { id: "map-id", label: "地图 id/名称与计划一致（当前蓝图 mapId=" + (mapId ?? "未设置") + "）" },
      { id: "reload", label: "只改 Lua 可热更；控件/资产/图改动已重新注入（FN-021）" },
    ],
    evidence: { screenshot: null, log: null, result: null },
  });

  const controlsCount = items.filter((item) => item.kind === "control").length;
  const buttons = items.filter((item) => item.kind === "control" && /PresetButton/.test(item.type || "")).length;
  const textboxes = items.filter((item) => item.kind === "control" && /TextBox/.test(item.type || "")).length;
  return {
    schemaVersion: CHECKLIST_SCHEMA_VERSION,
    kind: CHECKLIST_KIND,
    game,
    mapId,
    textFitViolations,
    summary: { items: items.length, panels: panels.length, controls: controlsCount, buttons, textboxes, assets: assets.length, audio: audioRefs.length },
    items,
  };
}

export function renderChecklistMarkdown(checklist) {
  const lines = [];
  lines.push("# 真机试玩清单 · " + checklist.game);
  lines.push("");
  lines.push("> 由 `forge qianxing verify` 从蓝图生成。逐项在千星客户端点过再勾选；截图/日志路径写进证据槽。");
  lines.push("> 规则：API 通过不算；玩家看见/听见/点得动才算（ADR-0007）。");
  lines.push("");
  lines.push("- 地图 id：" + (checklist.mapId ?? "未设置") + "（先确认写域；生产图只读）");
  lines.push("- 汇总：" + JSON.stringify(checklist.summary));
  if (checklist.textFitViolations.length > 0) {
    lines.push("- **阻断**：文本框高度不足 " + checklist.textFitViolations.length + " 处（FN-001），先修蓝图再试玩");
    for (const violation of checklist.textFitViolations) lines.push("  - " + violation.panel + "/" + violation.control + "：height=" + violation.height + " < " + violation.minHeight);
  }
  lines.push("");
  let lastPanel = null;
  for (const item of checklist.items) {
    if (item.panel && item.panel !== lastPanel) {
      lines.push("## 面板 " + item.panel);
      lines.push("");
      lastPanel = item.panel;
    }
    lines.push("### " + item.title);
    lines.push("");
    for (const check of item.checks) lines.push("- [ ] " + check.id + "：" + check.label);
    lines.push("- 证据：截图 `________` · 日志 `________` · 结果 `________`");
    lines.push("");
  }
  return lines.join("\n");
}

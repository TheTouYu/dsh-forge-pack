// qianxing/generate/asset-plan.mjs — 视觉资产适配计划（2D 像素 → 千星资产）
//
// 边界：不承诺像素资产自动转 3D 模型；输出「需求清单 + 2D 图标可用 + 白盒原型路径」。
// 数据来源：适配蓝图 assets 段（Q5 转换时从 GameForge assetkit/atlas 推断）。
import { asObject, asString, ensureArray, mdTable } from "./util.mjs";

export const ASSET_DOC = { entry: "mh29wpicgvh0" };

const KIND_STRATEGY = {
  图标: { strategy: "reuse-icon", label: "2D 图标沿用/重绘", note: "像素图标可先按千星图片控件/道具图标尺寸重绘导入；客户端控件图片可静态引用图片资产" },
  贴图: { strategy: "reuse-texture", label: "贴图沿用/重采样", note: "像素贴图需按千星材质规范重采样，避免直接拉伸放大" },
  模型: { strategy: "whitebox-model", label: "白盒优先 + 3D 模型需求", note: "先用千星白盒/基础元件搭形状验收玩法，再排 3D 建模；不自动转换" },
  特效: { strategy: "asset-todo", label: "特效需编辑器内配置", note: "千星特效为编辑器资源；先占位，验收后再配" },
  音效: { strategy: "audio-reuse", label: "音效沿用（2D 音效接口）", note: "客户端可用 game.PlayAudio2D(audioId)；需先在编辑器配置音效 ID" },
  动画: { strategy: "animation-editor", label: "动画需编辑器内配置", note: "界面动效/全屏动效为编辑器资源，脚本只控制播放" },
  其它: { strategy: "manual", label: "人工确认", note: "未分类资产需人工确认千星对应资源类型" },
};

function normalizedEntry(need, index) {
  const kind = asString(need.kind, "其它");
  const strategy = KIND_STRATEGY[kind] || KIND_STRATEGY["其它"];
  return {
    id: asString(need.id, "asset-" + (index + 1)),
    kind,
    status: asString(need.status, "todo"),
    strategy: strategy.strategy,
    strategyLabel: strategy.label,
    source: asString(need.source, ""),
    gfSource: asString(need.gfSource, ""),
    qianxingTarget: asString(need.qianxingTarget, ""),
    notes: asString(need.notes, strategy.note),
    doc: ASSET_DOC.entry,
  };
}

export function buildAssetPlan(blueprint) {
  const blue = asObject(blueprint);
  const entries = ensureArray(blue.assets).map(normalizedEntry);
  const byKind = {};
  const byStatus = {};
  for (const entry of entries) {
    byKind[entry.kind] = (byKind[entry.kind] || 0) + 1;
    byStatus[entry.status] = (byStatus[entry.status] || 0) + 1;
  }
  const models = entries.filter((entry) => entry.kind === "模型");
  const icons = entries.filter((entry) => entry.kind === "图标");
  return {
    schemaVersion: 1,
    generatedBy: "qianxing/generate/asset-plan.mjs",
    doc: ASSET_DOC,
    game: { id: asString(asObject(blue.game).id), name: asString(asObject(blue.game).name) },
    whiteboxFirst: true,
    summary: {
      total: entries.length,
      byKind,
      byStatus,
      iconsReusable: icons.length,
      modelNeeds: models.length,
      todo: entries.filter((entry) => entry.status === "todo").length,
      ready: entries.filter((entry) => entry.status === "ready").length,
      manual: entries.filter((entry) => entry.status === "manual").length,
      dropped: entries.filter((entry) => entry.status === "dropped").length,
    },
    entries,
    editor: {
      icons: "道具/技能/单位状态图标：编辑器对应配置处引用图片资产；客户端控件图片可引用图片库自定义素材",
      models: "元件/造物/角色：先用白盒或官方基础元件验收玩法，再按需求单建模替换",
      audio: "音效/音乐：编辑器内配置音效 ID，客户端用 game.PlayAudio2D(audioId)",
    },
    notes: [
      "不承诺像素资产自动转 3D 模型：模型类产出需求单与白盒路径。",
      "2D 像素图标可沿用/重绘，尺寸与风格对齐千星 UI 素材库规范后再导入。",
      "客户端控件图片只能引用图片库自定义素材（素材库里拼的不可用）。",
      "资产验收以真机试玩画面为准，模拟器/截图不能替代真机。",
    ],
  };
}

export function renderAssetPlanMarkdown(plan) {
  const lines = [];
  lines.push("# 资产适配计划（2D 像素 → 千星资产）");
  lines.push("");
  lines.push("由 qianxing/generate/asset-plan.mjs 生成。官方入口：https://act.mihoyo.com/ys/ugc/tutorial/detail/" + ASSET_DOC.entry);
  lines.push("");
  lines.push(mdTable(["项", "值"], [
    ["资产需求总数", plan.summary.total],
    ["可沿用 2D 图标", plan.summary.iconsReusable],
    ["3D 模型需求", plan.summary.modelNeeds],
    ["ready / todo / manual / dropped", plan.summary.ready + " / " + plan.summary.todo + " / " + plan.summary.manual + " / " + plan.summary.dropped],
    ["白盒优先", plan.whiteboxFirst ? "是" : "否"],
  ]));
  lines.push("");
  lines.push("## 策略映射");
  lines.push("");
  lines.push(mdTable(
    ["类型", "策略", "做法"],
    Object.keys(KIND_STRATEGY).map((kind) => [kind, KIND_STRATEGY[kind].label, KIND_STRATEGY[kind].note])
  ));
  lines.push("");
  lines.push("## 需求清单");
  lines.push("");
  lines.push(mdTable(
    ["id", "类型", "状态", "策略", "GF 来源", "千星目标", "备注"],
    plan.entries.map((entry) => [
      entry.id,
      entry.kind,
      entry.status,
      entry.strategyLabel,
      entry.gfSource || entry.source || "-",
      entry.qianxingTarget || "-",
      entry.notes,
    ])
  ));
  lines.push("");
  lines.push("## 编辑器落点");
  lines.push("");
  for (const key of Object.keys(plan.editor)) lines.push("- " + plan.editor[key]);
  lines.push("");
  lines.push("## 风险与限制");
  lines.push("");
  for (const note of plan.notes) lines.push("- " + note);
  lines.push("");
  return lines.join("\n");
}

export function generateAssetPlan(blueprint, outDir, ctx) {
  const plan = buildAssetPlan(blueprint);
  const files = [];
  files.push(ctx.writeJson("assets/asset-plan.json", plan));
  files.push(ctx.write("assets/asset-plan.md", renderAssetPlanMarkdown(plan)));
  ctx.models.assets = { plan, summary: plan.summary };
  return { files, warnings: [], plan };
}

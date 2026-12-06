// qianxing/index.mjs — 千星适配层公开 API（零依赖 ESM）
export { OUT_REL, SPEC_REL, buildGame, detectHost, outDirOf, readSpec, scaffoldGame, specPathOf, validateGame } from "./pipeline.mjs";
// 图元拟合 → 客户端图片控件模板（qianxing/shapefit）。命名空间导出避免与 pipeline 名字冲突。
export * as shapefit from "./shapefit/index.mjs";
// 千星资源目录 + 选型清单（qianxing/assets）。
export * as assets from "./assets/index.mjs";

export const QIANXING_VERSION = "0.1.0";

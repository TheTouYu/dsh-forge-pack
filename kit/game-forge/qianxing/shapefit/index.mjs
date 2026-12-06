// qianxing/shapefit/index.mjs — shapefit 公开 API 汇总（core + export），零依赖 ESM。
//
// 约定：本文件是稳定入口，只做 re-export，不写实现、不做 I/O。
// 合同 API（CONTRACT.md §3）之外，同步导出各模块的公开常量与测试缝（Lead 决策：全量 re-export），
// 让下游只依赖本入口即可拿到全部能力；内部辅助函数（marker/temp/私有）不导出。
// 并行开发期若某子模块尚未落地，import 本模块会直接报 ERR_MODULE_NOT_FOUND（这是 ESM 静态
// 依赖的固有行为）；需要「模块未就绪」的友好报错时用 cli.mjs（它按需动态 import 并给退出码 3）。
export { decodePng, encodePng } from "./png.mjs";
export {
  loadPngFile,
  savePngFile,
  resizeImage,
  compositeOnBackground,
  psnr,
  rmse,
  diffImage,
} from "./image.mjs";
export { SHAPE_TYPES, normalizePrimitive, angleDeg, triangleBoxCenter } from "./model.mjs";
export {
  SUPPORTED_MODES,
  primitiveInstallHint,
  findPrimitiveBinary,
  probePrimitive,
  runPrimitiveFit,
  parsePrimitiveSvg,
} from "./backend.mjs";
export { rasterizePrimitives, rasterizeCoverage } from "./raster.mjs";
export { evaluateFit } from "./metrics.mjs";
export { fitImage } from "./fit.mjs";
export {
  buildContainerNodeGia,
  validateContainerNodeGia,
  buildContainerRootObject,
  encodeRootObject,
  SHAPEFIT_GIA_GAME_VERSION,
  DEFAULT_GUID_BASE,
  DEFAULT_ASSET_INDEX_BASE,
  GUID_MIN,
  GUID_MAX,
  MAX_SAFE_CONTROL_COUNT,
  STATIC_IMAGE_ASSET,
} from "./export/gia.mjs";
export {
  decodeGia,
  readGiaEnvelope,
  decodeGiaPayload,
  decodeContentWrapper,
  decodeGraphUnit,
  readVarint,
  readFields,
  GiaReadError,
  GIA_HEADER_BYTES,
  GIA_TAIL_BYTES,
  GIA_HEAD_TAG,
  GIA_TAIL_TAG,
  GIA_ENVELOPE_BYTES,
} from "./export/gia-read.mjs";
export { buildLuaScript, LUA_STATIC_IMAGE } from "./export/lua.mjs";
export { buildPrimitivesJson, buildEditorSceneJson, PRIMITIVES_JSON_VERSION } from "./export/scene.mjs";
export { buildSvg } from "./export/svg.mjs";
export { SHAPEFIT_VERSION } from "./cli.mjs";

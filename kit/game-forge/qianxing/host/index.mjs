// qianxing/host/index.mjs — 宿主适配公开入口（detect / 工程 / 编译注入 / 产物校验 / 命令规划）
export {
  CLIENT_CONTROL_KINDS,
  FALLBACK_COMMANDS,
  HOST_CANDIDATES,
  HOST_MARKERS,
  detect,
  detectHost,
  detectHostSync,
  extractCommands,
  hostCandidates,
  inspectClientControls,
} from './detect.mjs'
export {
  compileProject,
  createProject,
  injectProject,
  kindOfControlClass,
  planClientUiCommands,
  planScriptCommands,
  validateArtifacts,
} from './xgenshin.mjs'
export { expectedStubArtifacts, runStub, stubEnabled, stubRootDir } from './stub.mjs'

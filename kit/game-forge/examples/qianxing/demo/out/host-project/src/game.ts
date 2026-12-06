// ==========================================================================
// 千星服务端节点图骨架 — 由 GameForge qianxing 生成（qianxing/generate/project.mjs）
// 宿主：xgenshin-ts（g.server 链式 API）；节点图编译/注入由宿主承担。
// 图逻辑规格：nodegraph/*.dsl.md；映射表：host-project/logic-mapping.md
// ==========================================================================
import { g } from "genshin-ts/runtime/core";

// 图：刷怪与胜负（实体节点图）— 挂载：挂到守护水晶实体（wave-spawn）
// 规格：nodegraph/wave-spawn.dsl.md（节点 3 / 连线 2）
export const wave_spawn = g.server({
  id: 1073741825,
  variables: { wave: 0n, coreHp: 100n, gameOver: false },
});
// TODO(节点图): 按 DSL 执行流补链式事件处理，例如
//   wave_spawn.on("whenEntityIsCreated", (event, f) => { /* 逻辑移植 */ });

// --------------------------------------------------------------------------
// 客户端节点图（不在本 TS 骨架内：由宿主/编辑器侧处理；客户端玩法优先用 lua/*.lua）
// - hud-score（实体节点图）— 挂载：客户端节点图：读取 wave/coreHp 并推给客户端脚本；规格：nodegraph/hud-score.dsl.md
// --------------------------------------------------------------------------

export default wave_spawn;

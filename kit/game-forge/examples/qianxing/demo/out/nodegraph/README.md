# 节点图 → 宿主工程映射

由 qianxing/generate/nodegraph.mjs 生成；TS 骨架见 host-project/src/game.ts。

| 图 id | 名称 | 类型 | 端 | 挂载 | 节点/连线 | DSL | TS 符号 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| wave-spawn | 刷怪与胜负 | 实体节点图 | server | 挂到守护水晶实体（wave-spawn） | 3/2 | nodegraph/wave-spawn.dsl.md | wave_spawn |
| hud-score | HUD 数据同步 | 实体节点图 | client | 客户端节点图：读取 wave/coreHp 并推给客户端脚本 | 0/0 | nodegraph/hud-score.dsl.md | -（客户端图由宿主/编辑器处理） |

## 待办

- 图 wave-spawn：按 DSL 执行流把事件节点改写为 g.server(...).on(...) 处理函数。
- 图 hud-score 为空：在宿主编译前补齐节点（参考 DSL）。
- 图 hud-score：客户端图不在 TS 骨架内，优先映射到 lua/*.lua 或按宿主客户端图流程处理。

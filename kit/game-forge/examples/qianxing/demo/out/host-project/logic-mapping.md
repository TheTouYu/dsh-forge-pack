# 节点图 ↔ 宿主工程映射

由 qianxing/generate/project.mjs 生成。

| 图 | 类型 | 端 | 挂载 | DSL | TS 符号 |
| --- | --- | --- | --- | --- | --- |
| wave-spawn（刷怪与胜负） | 实体节点图 | server | 挂到守护水晶实体（wave-spawn） | nodegraph/wave-spawn.dsl.md | src/game.ts → wave_spawn |
| hud-score（HUD 数据同步） | 实体节点图 | client | 客户端节点图：读取 wave/coreHp 并推给客户端脚本 | nodegraph/hud-score.dsl.md | 编辑器/宿主侧 |

## 后续动作

1. 按各图 DSL 的执行流把节点逻辑改写为 g.server(...).on(...) 处理函数。
2. 需要地图创建/节点图注入时走宿主：node <host>/bin/gsts.mjs -c gsts.config.ts（去掉 --noinject 才会写回）。
3. .gia/.gil 编解码、地图创建、assets:* CLI 一律由宿主承担，本工程不重复实现。

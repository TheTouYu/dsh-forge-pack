# src · 千星游戏源码落点

本目录默认是空的：**先出设计再写 Lua**（M0 立项门禁通过前不落玩法代码）。

## 计划结构（设计确认后按需创建）

| 路径 | 作用 |
| --- | --- |
| `src/lua/` | 客户端 Lua：绑定（prefabIndex/runtime id）、UI 文本与填充、tween、输入、信号、音频 |
| `src/graph/` | 宿主节点图草案（JSON 或套件可消费的中间格式），由 `plan/apply` 落到宿主 |
| `src/assets/` | 资源选型清单（assetId/kind/预览），不在仓库里存二进制资源 |

## 约束

- 只用套件知识库里存在的方法/节点/控件类（`docs/QIANXING-KNOWLEDGE.md` 是索引；完整 JSON 在 `forge-kit/`）。
- 客户端 Lua 不读绝对路径、不直连宿主私货；需要宿主能力时走套件 `plan/apply` 与宿主 CLI。
- 每个 `.lua` 至少被一个 `test/*.test.js` 的静态门覆盖（语法 + 禁用 API 清单）。

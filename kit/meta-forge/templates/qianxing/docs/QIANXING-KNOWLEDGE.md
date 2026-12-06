# QIANXING-KNOWLEDGE · 套件知识索引（快照）

> 用途：让新会话不读套件源码也知道**千星有哪些机器事实可查、在哪、有多少条**。
> 本文件是 `metaf init` 时的**索引快照**，不是全量数据：**完整 JSON 随套件 kit（forge-kit/）分发**，以套件 JSON 为准。
> 快照口径：宿主 commit `4b2e262d` / 宿主仓库头 `93957ae5`（与 `qianxing.config.json` 的 `knowledgeSnapshot` 一致）。

## 1. 八个知识文件

| 文件（套件内） | 内容 | 条数（快照） | 用途 |
| --- | --- | --- | --- |
| `capabilities.json` | 能力目录：模式/实体/组件/战斗/内容/界面/外围/逻辑/编辑器 + 客户端控件能力面 + 已知缺口 | 272 | 判断「这个玩法在千星做得到吗」；查条目 id/doc 回源 |
| `limits.json` | 限制与预算：限制语义原句、编辑项范围限制、area 预算、未公布值缺口 | 162 | 设计前先对上限；超标要显性告知，不静默放过 |
| `nodes.json` | 节点目录：identifier/ID/端/引脚/说明，图类与事件 | 558 | 节点图草案只能引用真实节点，禁止编节点名 |
| `client-api.json` | 客户端控件类、Lua 运行时 API/方法/枚举、tweenable 属性、生命周期、坑 | 12 类控件 | 写客户端 Lua 前核对方法与属性（如文本走 control.text） |
| `ui-controls.json` | 客户端控件 11 类与服务器控件映射、绑定流程与规则 | 11 类 | 设计界面清单：控件选型与绑定方式 |
| `lua-recipes.json` | 千星 Lua 配方（绑定/UI/输入/信号/音频等可复用写法）+ 反幻觉规则 | 18 条配方 | 先抄配方再改，减少自创 API |
| `host-capabilities.json` | 宿主命令面与客户端控件支持矩阵（宿主口径，非官方） | 40 条命令 | 判断 plan/apply 能不能做；看宿主支持面与缺口 |
| `command-catalog.json` | 宿主命令机器目录（name/sourceLine/参数面） | 40 条（快照口径） | plan/apply 消费的机器目录；查命令参数面 |

## 2. 使用规则

1. **机器事实只认知识库**：节点 identifier、控件类名/code、Lua API、宿主命令都从上面的 JSON 查；文档与聊天记忆只能当线索。
2. **戳要对齐**：知识库带 `hostCommit`（当前 `4b2e262d`）；宿主升级后重新核对，条数以套件 JSON 为准。
3. **官方与宿主分开**：`capabilities`/`limits`/`nodes`/`client-api`/`ui-controls` 是官方口径；`host-capabilities`/`command-catalog` 是宿主口径（非官方），不许混用。
4. **未公布值仍是 null**：`limits.json` 里 value 为 null 的项表示官方未公布，禁止推导成具体数字。

## 3. 套件未就绪时

- `forge-kit/` 不存在（插件 init 还没铺）：以上索引仍可用于**设计阶段**，但无法 `build/plan/apply`；`metaf check` 的 `qianxing-kit` 会给 warning 并给出修复建议。
- 需要读完整 JSON 时：先在 `qianxing.config.json` 确认 `suiteKit`，再让插件铺 kit，或用 `--source` 指向本机套件 checkout。

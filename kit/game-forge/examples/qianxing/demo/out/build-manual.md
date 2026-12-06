# 千星奇域构建手册：像素守塔人

> 由 GameForge qianxing 生成（qianxing/generate/manual.mjs）。按阶段顺序在千星沙箱编辑器中执行；
> 每步都有编辑器路径与验证点。CLI 路径优先（宿主 xgenshin-ts），失败时按「编辑器路径」手工兜底。
> 官方入口：https://act.mihoyo.com/ys/ugc/tutorial/detail/mh29wpicgvh0；客户端 API：mhtakr07vej4。

## 0. 产物与蓝图摘要

| 项 | 值 |
| --- | --- |
| 游戏 | 像素守塔人（pixel-tower-guard） |
| 目标平台 | 千星奇域（qianxing） |
| 编辑器版本 | 7.2（2026-11-04 更新） |
| 模式 / 人数 | 超限模式 / 1 人 |
| 场景 / 实体 | 1 / 3 |
| 实体元件 | 2 |
| 战斗：能力/状态/技能/阵营 | 2 / 1 / 1 / 2 |
| 节点图（服务端/客户端） | 2（1/1） |
| 客户端控件面板/控件 | 2 / 14 |
| Lua 脚本（静态校验） | 2 个（通过 2，失败 0） |
| 数据表行数 | 13 |
| 资产需求（图标/模型） | 6（2/2） |
| 覆盖率得分 | 82 |
| 宿主工程 | qianxing/host createProject（宿主接入） |

本包产物：

```text
assets/asset-plan.json
assets/asset-plan.md
client-ui/controls.json
client-ui/host-commands.json
client-ui/mapping.md
client-ui/script-commands.json
data/README.md
data/abilities.csv
data/factions.csv
data/items.csv
data/localization.csv
data/localization.md
data/skills.csv
data/unit-states.csv
host-project/README.md
host-project/gsts.compile.config.ts
host-project/gsts.config.ts
host-project/logic-mapping.md
host-project/logic-plan.json
host-project/qianxing-project.json
host-project/resources.json
host-project/src/README.md
host-project/src/game.ts
host-project/src/index.ts
lua/hud.lua
lua/lua-check.json
lua/result.lua
nodegraph/README.md
nodegraph/hud-score.dsl.md
nodegraph/logic-plan.json
nodegraph/wave-spawn.dsl.md
```

## 1 准备（环境 / 宿主 / 地图）

- 目标：确认编辑器版本、宿主可用、地图与 inject 配置就绪，并完成备份。
- 预计：15 分钟

| # | 动作 | 编辑器路径 / 命令 | 详情 | 验证点 |
| --- | --- | --- | --- | --- |
| 1 | 确认编辑器版本 | 千星沙箱 → 帮助/版本信息 | 官方 7.2 与 7.1 客户端控件差异以正式服文档为准；版本不一致时先核对客户端控件 API 变更。 | 版本号 = 7.2（2026-11-04 更新） |
| 2 | 探测宿主 | 命令行（宿主仓库） | 在 GameForge 仓库执行：forge qianxing host detect --host <xgenshin-ts 仓库路径> | 输出 found=true、built=true；否则先在宿主仓库 npm ci && npm run build |
| 3 | 准备地图与注入参数 | 千星沙箱 → 地图管理 / host-project/gsts.config.ts | 创建/打开地图，把 mapId、nodeGraphId、playerId 写入 host-project/gsts.config.ts 的 inject 段（由蓝图 host.inject 生成，需按实际地图修正）。 | gsts.config.ts 的 inject.mapId 与地图槽 ID 一致 |
| 4 | 备份存档 | 文件 → 打开存档目录 → 复制备份 | 协作模式下存档拆 64 分片，编辑他人分片的资产归属不变；改动前备份存档目录。 | 备份文件存在且可回滚 |

## 2 地形白盒

- 目标：用白盒地形先验收空间/可达性/镜头，避免等美术阻塞玩法。
- 预计：40 分钟

| # | 动作 | 编辑器路径 / 命令 | 详情 | 验证点 |
| --- | --- | --- | --- | --- |
| 1 | 白盒场景：试炼场 | 千星沙箱 → 场景编辑 → 地形（白盒优先） | 地形样式=白盒；实体 3 个，出生点 2 个。先用白盒验收可达性与镜头，再换地形资产。 | 试玩可达所有关键区域；镜头不穿模；尺寸与蓝图 terrain.size 一致 |

## 3 实体元件

- 目标：把 GameForge 实体/预制体映射为千星实体与元件，先跑通布设。
- 预计：55 分钟

| # | 动作 | 编辑器路径 / 命令 | 详情 | 验证点 |
| --- | --- | --- | --- | --- |
| 1 | 实体元件：敌人·小兵 | 千星沙箱 → 实体/元件管理 | 类别=造物；组件 2；节点图 wave-spawn。波次刷怪用的最小近战敌人；先用白盒胶囊模型验收。 | 元件可放置且组件生效；引用的节点图/变量存在 |
| 2 | 实体元件：守护水晶元件 | 千星沙箱 → 实体/元件管理 | 类别=物件；组件 1；节点图 wave-spawn。白盒优先：3D 模型未定前用官方基础元件占位。 | 元件可放置且组件生效；引用的节点图/变量存在 |
| 3 | 布设实体：守护水晶 | 千星沙箱 → 场景编辑 → 实体放置 | 场景=arena-01；类别=物件；位置={"x":0,"y":2,"z":0}；组件 2。 | 实体出现在蓝图坐标，组件/变量与蓝图一致 |
| 4 | 布设实体：刷怪点 | 千星沙箱 → 场景编辑 → 实体放置 | 场景=arena-01；类别=造物；位置={"x":0,"y":0,"z":24}；组件 1。 | 实体出现在蓝图坐标，组件/变量与蓝图一致 |
| 5 | 布设实体：玩家出生点 | 千星沙箱 → 场景编辑 → 实体放置 | 场景=arena-01；类别=玩家；位置={"x":0,"y":0,"z":-24}；组件 0。 | 实体出现在蓝图坐标，组件/变量与蓝图一致 |

## 4 战斗预设

- 目标：把能力单元/单位状态/技能/阵营按数据表落进编辑器。
- 预计：39 分钟

| # | 动作 | 编辑器路径 / 命令 | 详情 | 验证点 |
| --- | --- | --- | --- | --- |
| 1 | 能力单元（2） | 战斗预设 → 能力单元 | 按 data/abilities.csv 配置：id/name/kind/params/effects。 | 逐行对照 CSV；模板试放无报错 |
| 2 | 单位状态（1） | 战斗预设 → 单位状态 | 按 data/unit-states.csv 配置持续时间/可叠加/修饰器。 | 状态可施加/移除 |
| 3 | 技能（1） | 战斗预设 → 技能 | 按 data/skills.csv 配置拥有者类型/冷却/节点图挂载。 | 技能可释放且冷却正确 |
| 4 | 阵营关系（2） | 战斗预设 → 阵营 | 按 data/factions.csv 配置敌对/中立/友好。 | 攻击判定符合关系表 |

## 5 节点图编译注入

- 目标：服务端逻辑经宿主 xgenshin-ts 编译并注入；本包只出 DSL 与 TS 骨架。
- 预计：50 分钟

| # | 动作 | 编辑器路径 / 命令 | 详情 | 验证点 |
| --- | --- | --- | --- | --- |
| 1 | 生成/补齐 TS 骨架 | host-project/src/game.ts | host-project/src/game.ts 已按服务端图生成 g.server 骨架；按 DSL 执行流补 .on 处理函数。 | tsc/宿主编译无类型错误（宿主依赖就绪时） |
| 2 | 宿主编译（只校验） | 命令行（宿主仓库） | node <host>/bin/gsts.mjs -c host-project/gsts.config.ts --noinject | 退出码 0，host-project/dist 出现产物 |
| 3 | 注入地图（写回） | 命令行（宿主仓库） | 去掉 --noinject 执行；宿主会备份并写回 .gil。 | assets:mounts list 能看到对应图挂载 |
| 4 | 节点图：刷怪与胜负（wave-spawn） | 宿主编译 → 千星沙箱 → 节点图编辑器（挂载点按 DSL「挂载」） | 类型=实体节点图；端=server；挂载=挂到守护水晶实体（wave-spawn）；规格=nodegraph/wave-spawn.dsl.md；节点/连线=3/2。 | 节点图可打开且节点/连线与 DSL 一致；编译产物存在于 host-project/dist |
| 5 | 节点图：HUD 数据同步（hud-score） | 宿主编译 → 千星沙箱 → 节点图编辑器（挂载点按 DSL「挂载」） | 类型=实体节点图；端=client；挂载=客户端节点图：读取 wave/coreHp 并推给客户端脚本；规格=nodegraph/hud-score.dsl.md；节点/连线=0/0。 | 节点图可打开且节点/连线与 DSL 一致；编译产物存在于 host-project/dist |

## 6 客户端控件 + Lua（7.1 缺口主战场）

- 目标：把蓝图 ui 面板落成客户端控件容器 + 客户端 Lua，并完成索引映射与信号桥接线。
- 预计：87 分钟

| # | 动作 | 编辑器路径 / 命令 | 详情 | 验证点 |
| --- | --- | --- | --- | --- |
| 1 | 创建客户端控件容器 | 界面控件组管理 → 界面布局 | 每个面板一个容器（服务器控件）；CLI 见 host-commands.json，手工走界面布局。 | 布局中出现容器控件 |
| 2 | 添加客户端控件并排层级 | 容器 → 画布设置 → 前往编辑 | 按 client-ui/controls.json 的树与 placement 顺序添加 11 类控件；父子层级=索引映射表的 parentId。 | 控件树完全一致 |
| 3 | 登记 Lua 脚本映射 | 客户端脚本资源管理器 → 客户端脚本映射 | 客户端脚本资源管理器 → 脚本映射；关联本地 lua/*.lua（CLI：assets:scripts register）。 | 每个 lua 文件存在映射且显示本地关联 |
| 4 | 填写控件索引变量 | 客户端脚本资源管理器 → 编辑脚本变量 | 脚本变量里为每个控件建变量（客户端控件ID 类型），填入控件模板索引；蓝图已给数值的可跳过。 | client-ui/controls.json 的 indexIds 全部有值 |
| 5 | 挂载脚本到容器节点 | 客户端控件容器节点 → 脚本页签 | 容器节点 → 脚本页签 → 添加主脚本（如 lua/hud.lua）。 | 脚本挂载记录出现 |
| 6 | Lua 静态校验复查 | 命令行 / 本包文件 | 查看 lua/lua-check.json：括号/块配对、禁用库、控件引用、生命周期、枚举名。 | summary.failed = 0（本包当前：0） |
| 7 | 客户端面板：战斗 HUD（hud） | 界面控件组管理 → 界面布局 → 添加客户端控件容器 → 画布设置 → 前往编辑 | 控件 11 个；容器 hud-root；脚本 lua/hud.lua；索引待填 10 个。 | 控控件树与 client-ui/controls.json 一致；容器 active+visible；映射见 client-ui/mapping.md |
| 8 | 客户端面板：结算面板（result） | 界面控件组管理 → 界面布局 → 添加客户端控件容器 → 画布设置 → 前往编辑 | 控件 3 个；容器 result-root；脚本 lua/result.lua；索引待填 2 个。 | 控控件树与 client-ui/controls.json 一致；容器 active+visible；映射见 client-ui/mapping.md |

## 7 内容 / 多语言 / 任务 / 成就

- 目标：把内容层数据落库，并保证文本可本地化。
- 预计：38 分钟

| # | 动作 | 编辑器路径 / 命令 | 详情 | 验证点 |
| --- | --- | --- | --- | --- |
| 1 | 道具（2） | 内容 → 道具/背包 | 按 data/items.csv 配置道具/背包；图标引用见 assets/asset-plan.json。 | 道具可获得/可使用 |
| 2 | 任务（1） | 内容 → 任务 | 按蓝图 quests 配置任务目标与奖励。 | 任务可接取/完成 |
| 3 | 成就（1） | 内容 → 成就 | 按蓝图 achievements 配置。 | 成就可达成 |
| 4 | 多语言文本（5） | 多语言文本管理 | 按 data/localization.csv 导入/录入多语言文本；脚本用 game.GetText(key) 读取。 | 切换语言后文本正确；脚本 key 无缺失 |

## 8 试玩验收

- 目标：以试玩/真机为准验收客户端控件与玩法闭环；不要用「接线了」代替「看得见」。
- 预计：30 分钟

| # | 动作 | 编辑器路径 / 命令 | 详情 | 验证点 |
| --- | --- | --- | --- | --- |
| 1 | 首次试玩 | 编辑器 → 试玩 | 进入关卡，确认容器 active+visible、控件显示、脚本日志无报错。 | 主屏显示全部客户端控件；日志「客户端脚本」页签无报错 |
| 2 | 交互回归 | 试玩画面 | 逐个点击预设按钮/光标区域/按键提示/网格视窗，验证事件与补间。 | 点击/拖拽/滚动/手柄聚焦均符合预期 |
| 3 | 信号桥回归 | 试玩 + 节点图日志 | 客户端→服务器：触发信号，服务器节点图结算/存档；服务器→客户端：信号到达后界面刷新。 | 双向信号各至少一条到达；联机延迟 ≥100ms 属正常 |
| 4 | 重连/传送恢复 | 试玩 | 传送或断线重连后客户端控件回到初始状态；如需保留界面，执行自行恢复逻辑。 | 恢复逻辑生效或确认可接受 |
| 5 | 真机验收 | 真机千星奇域 | 模拟器/截图不能替代真机：在真机试玩并截图对比。 | 画面/交互与编辑器内一致 |

## 9 风险检查 / 负载

- 目标：对照蓝图 limits 与知识库 limits.json 做上线前风险收口。
- 预计：24 分钟

| # | 动作 | 编辑器路径 / 命令 | 详情 | 验证点 |
| --- | --- | --- | --- | --- |
| 1 | 负载估算核对 | 关卡设置 → 风险检查 / 负载 | 蓝图估算：entityCount=4，loadScore=2.4，nodeGraphCount=2，uiControlCount=15。在编辑器负载/风险检查里核对实际值。 | 实际值不超过蓝图估算数量级 |
| 2 | 风险规则核对 | 关卡设置 → 风险检查 | 已检查规则 2 条，其中未通过 0 条；警告 2 条。 | 未通过规则全部有处置（降级/移除/说明） |
| 3 | 资产与性能 | 试玩性能观察 | 模型需求多时先白盒；客户端控件数量大时注意逐帧逻辑与列表刷新频率。 | 帧率稳定，无明显卡顿/内存增长 |
| 4 | 风险项：UI-CONTROL-COUNT | 关卡设置 → 风险检查 | [info] 客户端控件 15 个；逐帧逻辑与网格刷新需要节制 | 已处置并记录；来源 doc=mhtakr07vej4 |
| 5 | 风险项：CLIENT-NO-SAVE | 关卡设置 → 风险检查 | [high] 客户端脚本无存档能力：结算/存档必须回服务器节点图 | 已处置并记录；来源 doc=mhbgxf0nynww |

## 10 发布

- 目标：完成存档/协作/发布前检查。
- 预计：15 分钟

| # | 动作 | 编辑器路径 / 命令 | 详情 | 验证点 |
| --- | --- | --- | --- | --- |
| 1 | 资产导入导出 | 千星沙箱 → 资产导入导出 | 按宿主/编辑器支持的资产导入导出能力备份关卡设置、存档模板、存档数据。 | 导出包可回导 |
| 2 | 版本与协作 | 协作模式 / 存档目录 | 协作模式确认当前编辑分片与资产归属；提交前同步。 | 无归属冲突，64 分片同步完成 |
| 3 | 发布清单 | 本包产物 | 核对 build-manual 与 client-ui/mapping.md 验收清单；保留 host-report 与 report.json。 | 全部验收项打勾 |

## 附：蓝图自定义阶段

### 0 产物预检

- 目标：生成后先核对产物完整性再进编辑器

| # | 动作 | 编辑器路径 / 命令 | 详情 | 验证点 |
| --- | --- | --- | --- | --- |
| 1 | 复核产物清单 | examples/qianxing/demo/out/report.json | 对照 report.json 的 files 与 counts | files 数量与 report.counts 一致 |
| 2 | 复核 Lua 静态校验 | examples/qianxing/demo/out/lua/lua-check.json | lua/lua-check.json summary.failed 应为 0 | failed = 0 |

## 验收清单（全局）

- [ ] 宿主探测/构建状态记录在 host-report.json
- [ ] 节点图编译产物可回读，挂载与 DSL 一致
- [ ] 客户端控件容器 active + visible，控件树与 controls.json 一致
- [ ] 所有 Lua 索引变量已填模板索引，lua/lua-check.json 无错误
- [ ] 信号桥双向各一条实测通过
- [ ] 多语言 key 全部可在编辑器内映射
- [ ] 风险检查未通过项全部处置
- [ ] 真机试玩截图存档

## 覆盖率与缺口

| 类别 | 数量 | 明细 |
| --- | --- | --- |
| supported | 5 | 实体/元件布设；服务端节点图；客户端控件容器 + 客户端 Lua；补间动画/动画序列；数据表与多语言 |
| approximated | 2 | 像素美术：2D 像素贴图→千星 3D 资产/图片控件；界面 HUD：Canvas 2D HUD→客户端控件树 + Lua |
| unsupported | 2 | 浏览器 DOM / CSS 动画（千星无 DOM）；本地存档 localStorage（客户端脚本无存档能力） |

## 待办 / 开放问题

- [ ] 是否要做联机双人？联机下服务器→客户端信号延迟最低 100ms，HUD 刷新需要节流。
- [ ] 3D 模型是否复用千星官方元件库，还是单独建模（影响资产排期）。
- [ ] [info] UI-CONTROL-COUNT：客户端控件 15 个；逐帧逻辑与网格刷新需要节制
- [ ] [high] CLIENT-NO-SAVE：客户端脚本无存档能力：结算/存档必须回服务器节点图

---

来源：官方入口 mh29wpicgvh0；客户端控件 API mhtakr07vej4；客户端控件教程 mhbgxf0nynww。
生成器：qianxing/generate/manual.mjs（与 clientui/lua/project/nodegraph/tables/asset-plan 同源产物联动）。

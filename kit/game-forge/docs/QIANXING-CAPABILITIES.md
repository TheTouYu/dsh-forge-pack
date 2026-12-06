# 千星能力知识库（Q1 · 能力目录）

> 数据源：`qianxing/knowledge/capabilities.json`（机器可读，schemaVersion=1）
> 官方来源：综合指南入口 `mh29wpicgvh0`；语料快照 Miliastra-knowledge `0973567aa4b517cba51a4141decc0cb053c9dfad`；编辑器版本 7.2（2026-11-04 更新）
> 宿主对齐：xgenshin-ts master@4b2e262d（E:/h/genshin-ts，2026-12-02）；官方条目沿用 7.2 快照（legacy），宿主能力面以 host-capabilities.json 为准
> 读者：GameForge 千星适配器（adapt/convert）与校验器（validate/coverage）开发者
> 边界：本文只做能力面的总览与口径说明；宿主命令面见 Q4，客户端控件/Lua 细节见 Q3

## 1. 怎么用

- 加载：`loadKnowledge()`（qianxing/knowledge/index.mjs）返回 capabilities/limits/nodes/clientApi/uiControls/luaRecipes；`findCapability(k, idOrDoc)` 按 id 或 doc 查条目。
- 引用：适配器只从本目录取能力名与限制值，不把未登记能力写进 blueprint；校验器用 `limits` 字段与 `limits.json` 预算做预警。
- 追溯：每条能力都带 `doc` + 官方 `url`，可回源核对；所有 doc id 已与本地语料交叉校验。

## 2. 条目结构（每个 section 内的 item）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | string | 条目 id；默认等于 doc id，同一文档派生多条时追加 -2/-3 去重 |
| name | string | 官方指南标题（中文名） |
| category | string | 基线分类（来源文档在指南索引中的章节） |
| group | string | Q1 归并分组（组件/战斗/界面等内部子类） |
| scope | string | guide / tutorial / faq / client |
| summary | string | 一句话摘要（官方指南索引描述派生） |
| keyProps | string[] | 关键属性/关键词（基线 keywords 的别名，便于适配器取词） |
| keywords | string[] | 基线关键词（保留兼容） |
| doc | string | 官方文档 doc id（必填，可回源） |
| url | string | 官方 URL：https://act.mihoyo.com/ys/ugc/tutorial/detail/<doc> |
| limits? | object[] | 条目级上限：limitRef/name/value/unit/note，指向 limits.json.editItemLimits |
| limitsDoc? / limitsUrl? | string | 条目级上限来源（默认 mh74ae9fsg8i 编辑项范围限制） |
| sides? | string[] | 能力作用侧，仅官方明确时填写（如客户端控件侧=客户端） |

顶层还保留 `entries`（272 条全量文档目录）、`counts`、`source`、`upgrade` 与 `knownGaps`；`workflow` 是 8 步构建流水线，不是文档条目。

## 3. sections 总览

| section | 条目 | 内容 |
| --- | --- | --- |
| modes | 2 + 20 行矩阵 | 超限/经典模式对象、差异矩阵、gil/gia 互通限制 |
| entityTypes | 24 | 核心实体 14 / 实体属性 8 / 场景标记 2 |
| components | 36 | 实体组件，按基础/运动/碰撞/计时/表现/信息/交互/资源/状态/扰动/数据分组 |
| combat | 18 | 战斗数值、能力与效果、技能、职业与状态 |
| content | 7 | 物品、容器与掉落、交易、资源系统 |
| ui | 25 | 服务器界面控件（基础/复合/动效/布局管理） |
| periphery | 12 | 排行与段位、成长、流程、社交、环境、场景生成 |
| logicSystem | 44 | 节点图系统 37 + 高级概念与数据结构 7 |
| editorFeatures | 51 | 编辑器功能与教程附录（导读与界面 15 / 教程与附录 34 / 其它 2） |
| clientControls | 11 | 7.1 客户端控件类型登记 + 3 条影响面（细节给 Q3） |
| knownGaps | 7 | 版本缺口/设计缺口/未公布数值/域边界 |

合计能力条目 217（不含 entries 文档目录），满足「实体/组件/系统 ≥120 条」的验收线；另有 63 条条目带条目级 limits。

以上计数与 JSON 实际长度一致（由 `test/qianxing-knowledge.test.js` 用数组长度反算，不在文档里硬编码未来值）；entries、knownGaps、differenceMatrix、clientControls 同理。

## 4. 模式差异矩阵（capabilities.modes.differenceMatrix，20 行）

| # | 能力 | 超限模式 | 经典模式 |
| --- | --- | --- | --- |
| 1 | 玩家数上限 | 8 | 4 |
| 2 | 可进入关卡的玩家角色 | 奇偶 | 提瓦特角色 + 奇偶 |
| 3 | 可出战角色数量配置 | 不支持 | 支持（单玩家最多 4，多人递减） |
| 4 | 角色限制（指定可用角色） | 不支持 | 支持 |
| 5 | 职业 | 支持 | 不支持 |
| 6 | 角色技能 | 支持 | 不支持 |
| 7 | 自定义仇恨 | 支持 | 不支持 |
| 8 | 负载优化 | 支持 | 不支持 |
| 9 | 护盾 | 支持 | 不支持 |
| 10 | 奇域礼盒 | 支持 | 不支持 |
| 11 | 角色等级 | 支持 | 不支持 |
| 12 | 扫描标签 | 支持 | 不支持 |
| 13 | 主镜头管理 | 支持 | 不支持 |
| 14 | 技能资源管理 | 支持 | 不支持 |
| 15 | 局内存档管理 | 支持 | 不支持 |
| 16 | 角色扰动装置 | 支持 | 不支持 |
| 17 | 新建阵营 | 允许 | 不允许 |
| 18 | 阵营动态修改 | 允许 | 不允许 |
| 19 | 存档（.gil）互转 | 两模式存档无法互相转换 | 同左 |
| 20 | 资产（.gia）互导 | 两模式导出资产无法互相导入 | 同左 |

官方补充：除以上差异与正文特别说明外，指南内容在两种模式均可使用（`mh29wpicgvh0`）；第 2/3/4/19/20 行来自经典模式教程 `mhvoc3rviq32`。模式在 scaffold 阶段固定，不能事后迁移。

## 5. 实体类型（24）

- 核心实体（14）：单位、玩家、复苏、角色、造物、复杂造物、物件、白盒物件、水物件、本地投射物、关卡、功能、特化配置、常规设置。
- 实体属性（8）：基础信息、变换/原生碰撞/可见性和创建设置、模型、阵营、单位标签、实体布设组、负载优化、数据复制粘贴。
- 场景标记（2）：预设点、路径（从组件目录归位）。

## 6. 组件（36，实体可挂载）

| 分组 | 组件 |
| --- | --- |
| 基础(1) | 通用组件（组件仅编辑时可增删，运行时不可动态增删，部分可节点图开关） |
| 运动(4) | 基础运动器、投射运动器、跟随运动器、操控运动器 |
| 碰撞与命中(7) | 碰撞触发器、碰撞触发源、命中检测、额外碰撞、光标碰撞盒、额外推挤碰撞*、寻路阻挡 |
| 计时(2) | 全局计时器、定时器 |
| 表现(9) | 特效播放、特效器、音效播放器、预设状态、技能动画、自定义挂接点、光源、描边与透视、物件镜头 |
| 信息展示(4) | 铭牌、文本气泡、扫描标签、小地图标识 |
| 交互(1) | 选项卡 |
| 资源(3) | 背包组件、战利品、商店组件 |
| 状态(1) | 单位状态组件 |
| 物理扰动(2) | 角色扰动装置、造物扰动装置* |
| 数据(1) | 自定义变量 |
| 战斗辅助(1) | 战斗文字提示过滤器* |

\* 为 7.2 新增组件（语料标注）；「描边与透视」在指南中只有教程文档，登记为教程来源。

## 7. 战斗与技能（18）

- 战斗数值(4)：基础战斗属性、战斗设置、仇恨配置、受击盒设置。
- 能力与效果(3)：能力单元、能力单元效果、护盾。
- 技能(8)：技能、角色操控技能、复杂造物技能、技能预瞄准、技能资源、技能变量、技能属性组、关键行为。
- 职业与状态(3)：职业、单位状态、单位状态效果池。
- 职业/护盾/自定义仇恨/角色等级/技能资源管理等在经典模式不可用（见矩阵 5/7/9/11/14 行）。

## 8. 内容与经济（7）

物品(3)：道具、装备、货币；容器与掉落(2)：背包、掉落物；交易(1)：商店；资源(1)：资源系统。

## 9. 界面控件（25，服务器控件体系）

- 基础控件(12)：界面控件、交互按钮、文本框、图片、弹窗、图文输入框、进度条、计时器、特殊数字、自定义按钮、自定义开关、道具展示。
- 复合控件(5)：卡牌选择器、悬浮交互页、状态显示区、消息队列、计分板。
- 动效(3)：界面动效、全屏界面动效、自定义小地图。
- 布局管理(5)：界面布局、界面控件组、界面控件组管理、素材库、主镜头。
- 控件字段与模板细节不在本目录展开（Q3 的 ui-controls.json 为权威）。

## 10. 外围系统（12）

- 排行与段位(2)：排行榜、竞技段位；总述(1)：外围系统。
- 成长(2)：成就、奇域任务。
- 流程(4)：关卡结算、奇域礼盒、先行体验、奇匠订阅。
- 社交(1)：语音和文字聊天；环境(1)：背景音乐；场景(1)：场景生成模板。

## 11. 逻辑与数据结构（44）

- 节点图系统(37)：节点图总述/基础概念/编辑指引/节点介绍/服务器节点/客户端节点/执行·事件·流程控制·查询·运算·其它节点/各挂载类型节点图（角色技能、造物技能、造物状态/状态决策、过滤器等）。
- 高级概念与数据结构(7)：高级概念、信号、字典、结构体、局内存档、多语言文本、其它概念。
- 节点级目录（identifier/ID/端/引脚）在 Q2 的 nodes.json，本目录只登记系统能力。

## 12. 编辑器与构建工作流（51 + 8）

- 导读与界面(15)：界面介绍、整体界面、地形编辑、实体摆放、元件库/元件组、战斗预设、关卡设置、试玩/多人试玩、资产导入导出、奇域资产中心、ID 修改、协作编辑、撤销与还原等。
- 教程与附录(34)：官方教程与附录类文档（含经典模式角色编号、造物行为模式、7.2 组件说明等），保留 doc 追溯。
- 编辑与排障(1)：关卡编辑 FAQ；其它(1)：外围系统。
- workflow(8)：scaffold → spec → blueprint → 产物 → 宿主编译 → 校验 → 手册 → 验收的构建流水线（流程定义，不是文档条目）。

## 13. 7.1 客户端控件时代（只登记，细节给 Q3）

客户端 11 类控件（`mhtakr07vej4`，ui-controls.json.clientControls）：

| 控件 | 类名 | code |
| --- | --- | --- |
| 容器节点 | ClientUIContainerControl | 91 |
| 文本框 | ClientUITextBoxControl | 84 |
| 文本视窗 | ClientUITextWindowControl | 94 |
| 图片 | ClientUIImageControl | 96 |
| 界面动效 | ClientUIAnimationControl | 98 |
| 全屏动效 | ClientUIFullscreenAnimationControl | 99 |
| 预设按钮 | ClientUIPresetButtonControl | 93 |
| 按键提示 | ClientUIKeyHintControl | 95 |
| 光标检测区域 | ClientUICursorEventAreaControl | 85 |
| 网格视窗 | ClientUIGridScrollerControl | 92 |
| 模板引用控件 | ClientUIReferenceControl | 89 |

能力面影响（3 条）：客户端控件容器（`mhlz2lrly3dq`，平行于服务器控件体系的新载体）、客户端 Lua 脚本（`mhbgxf0nynww`，官方第三种逻辑载体，.lua + 控件索引映射）、补间/序列与缓动（`mhtakr07vej4`，客户端 API 面）。控件字段/Lua API/配方分别见 Q3 的 ui-controls.json / client-api.json / lua-recipes.json，本目录不重复登记。

## 14. knownGaps（7）

| id | 缺口 | 状态 | 来源 |
| --- | --- | --- | --- |
| GAP-CLIENT-UI | 7.1 客户端控件容器与 11 类控件 | 部分支持：4b2e262d 已支持 11 类 create / 容器子树 / which=70 模板导入；结构化属性写回与脚本映射待补 | mhtakr07vej4 |
| GAP-CLIENT-LUA | 客户端 Lua 脚本资产 | 宿主可登记/直写，设计→Lua 生成由本模块补 | mhbgxf0nynww |
| GAP-TWEEN | 补间动画/序列/31 缓动 | 本模块补（宿主无对应） | mhtakr07vej4 |
| GAP-7.1-NODES | 7.1 新节点/属性（7 项） | 待正式服 definitions 重生成 | mh29wpicgvh0 |
| GAP-LIMITS-UNSTATED | 部分上限官方未公布数值 | limits.json 以 null+note 登记，禁止编造 | mho2hirgodxi |
| GAP-CLASSIC-CONVERSION | 经典/超限模式 .gil/.gia 不互通 | 不可规避：scaffold 阶段固定模式 | mhvoc3rviq32 |
| GAP-UI-CONTROL-DETAILS | 控件/Lua 细节不在本目录 | Q3/Q4 域，见对应知识库文件 | mhtakr07vej4 |

## 15. 校验与维护

- 解析自检：`node -e "JSON.parse(require('fs').readFileSync('qianxing/knowledge/capabilities.json','utf8')); console.log('ok')"`
- 回源自检：对每个条目检查 `url === 'https://act.mihoyo.com/ys/ugc/tutorial/detail/' + doc`，且 doc id 在官方语料文件名中存在。
- 目标测试：`node --test test/qianxing-knowledge.test.js`（Lead 维护；如文件未合入则以 JSON.parse 自检为准）。
- 改库规则：见 `qianxing/knowledge/README.md`（基线生成器 + Q1 后处理规则 + 禁止手改数值 + 新条目必须回源）。

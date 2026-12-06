# 千星适配产物生成指南（QIANXING-GUIDE）

> 面向使用者：从 GameForge 游戏 / 适配蓝图，生成可导入千星奇域的工程包（客户端控件树 / Lua / xgenshin-ts 工程 / 数据表 / 构建手册 / 资产计划）。
> 对应任务：Q6 产物生成器（qianxing/generate/），分支 feat/qianxing-generate。
> 官方依据：千星教程入口 mh29wpicgvh0（https://act.mihoyo.com/ys/ugc/tutorial/detail/mh29wpicgvh0）；
> 客户端控件 API mhtakr07vej4（https://act.mihoyo.com/ys/ugc/tutorial/detail/mhtakr07vej4）；
> 客户端控件和客户端脚本教程 mhbgxf0nynww。

## 0. 一句话流程

    适配蓝图 blueprint.json → generatePackage(blueprint, outDir) → 千星工程包 out/ → 按 build-manual.md 在千星沙箱导入/挂载/验收

生成器零运行时依赖（Node >= 20），输出确定（无时间戳、无绝对路径），可提交、可 diff、可复现。

## 1. 前置条件

| 项 | 要求 | 检查方式 |
| --- | --- | --- |
| Node.js | >= 20（仓库 engines 约束） | node --version |
| GameForge 仓库 | 已包含 qianxing/ 适配层（本分支或集成分支 feat/qianxing） | ls qianxing/generate/index.mjs |
| 千星编辑器 | 7.1+（本指南按 7.2 客户端控件文档） | 游戏内千星沙箱版本信息 |
| 宿主编译（可选） | xgenshin-ts 仓库已 npm ci && npm run build | forge qianxing host detect --host <xgenshin-ts 仓库路径> |
| 知识库（建议） | qianxing/knowledge/*.json 存在；缺失会降级并警告 | ls qianxing/knowledge/ |

宿主与生成器分工（不要重造）：.gia/.gil 编解码、地图创建写回、节点图编译注入、assets:* CLI 由 xgenshin-ts 承担；
本生成器只补宿主缺口——7.1 客户端控件容器（11 类）+ 客户端 Lua 脚本 + 补间/序列。

## 2. 快速开始（demo，一条命令）

```bash
node examples/qianxing/demo/build.mjs
# 可选参数：--out <目录> 指定产物目录；--compile 宿主已构建时尝试编译
```

demo 蓝图：examples/qianxing/demo/blueprint.json（手写 fixture，游戏「像素守塔人」）。
已提交产物：examples/qianxing/demo/out/。预期数字（以当前提交为准）：

| 指标 | 数值 |
| --- | --- |
| 产物文件 | 34 个（含宿主 Q4 createProject 附加文件） |
| 客户端面板 / 控件 | 2 / 14（11 类控件全覆盖） |
| Lua 脚本 / 静态校验 | 2 个，失败 0 |
| 节点图（服务端/客户端） | 2（1/1） |
| 数据表行数 | 13 |
| 资产需求 | 6（图标 2 / 模型 2） |
| 知识库 | 7 个 JSON 全部加载，交叉校验通过 |
| 宿主工程 | qianxing/host createProject（宿主接入） |

验证命令：

```bash
node --test test/qianxing-generate.test.js
```

测试覆盖：全部文件存在、Lua 静态校验、生成确定性、已提交产物可复现、知识库缺失不崩、最小蓝图容错、控件索引映射完整。

## 3. 在真实游戏上使用（四个命令）

```bash
# 1) 探测宿主（可选，决定是否能编译注入）
node bin/forge.mjs qianxing host detect --host <xgenshin-ts 仓库路径>

# 2) 生成适配 spec（从游戏数据/资产推断，含 TODO）
node bin/forge.mjs qianxing scaffold <game-dir> --write

# 3) 人工补全 <game-dir>/qianxing/spec.json 后编译蓝图
node bin/forge.mjs qianxing build <game-dir> --out qianxing/out

# 4) 校验（结构/能力/限制/产物）
node bin/forge.mjs qianxing validate <game-dir> --gate
```

说明：scaffold/build/validate 由集成分支的 Q5/Q4 模块提供；若对应模块尚未合并，会给出「千星模块缺失」的结构化错误。
只产蓝图不跑流水线时，也可以直接调用函数式 API（见第 6 节）。

## 4. 产物怎么用（按目录）

### 4.1 client-ui/ —— 客户端控件树与挂载

- client-ui/controls.json：11 类客户端控件树、surface、父子层级、控件解析（FD-0001）↔ Lua 引用映射、信号桥。
- client-ui/mapping.md：人读挂载手册（CLI 优先 + 编辑器手工兜底 + 控件名/路径/索引回退对照表）。
- client-ui/host-commands.json：xgenshin-ts assets:ui 命令面（宿主 planClientUiCommands 存在时优先；fallbackCommands 为内置明细）。
- client-ui/script-commands.json：assets:scripts register/mount 命令面。

CLI 挂载（宿主已构建，写回默认 dry-run；确认后加 --write --yes）：

```bash
# 1) 客户端控件容器（服务器控件）挂到界面布局
gsts assets:ui create --type client-container --on layout:默认布局 --name HUD容器 --write --yes
# 2) 容器画布内逐控件创建（父容器 = 客户端控件容器 ID）
gsts assets:ui create --type client-textbox --on client-container:<容器ID> --name 分数 --write --yes
# 3) 登记 Lua 脚本（f50）+ 提取外部文件
gsts assets:scripts register --name hud --path lua/hud.lua --write --yes
# 4) 把脚本挂到容器节点（需要编辑器内 GUID）
gsts assets:scripts mount --host <容器节点GUID> --script <脚本GUID> --write --yes
```

编辑器手工路径（官方教程顺序，CLI 不可用时兜底）：

| 步骤 | 编辑器路径 | 动作 | 验证 |
| --- | --- | --- | --- |
| 1 | 界面控件组管理 → 界面控件组库 | 确认「客户端控件模板」；11 类控件从这里添加 | 能看到客户端控件模板库 |
| 2 | 界面控件组管理 → 界面布局 | 添加界面控件 → 「客户端控件容器」 | 布局中出现容器控件 |
| 3 | 选中容器 → 画布设置 → 前往编辑 | 按 controls.json 添加控件、设父子层级 | 控件树一致 |
| 4 | 客户端脚本资源管理器 | 新建脚本映射并关联本地 lua/*.lua | 映射显示已关联本地文件 |
| 5 | 容器节点 → 脚本页签 | 添加主脚本（如 lua/hud.lua） | 挂载记录出现 |
| 6 | 试玩 | 容器 active 且 visible；看日志「客户端脚本」页签 | 控件显示、日志无报错 |

控件索引 id 两种来源：

1. 蓝图 ui[].indexIds 已给数值 → controls.json 直接写数字，Lua 用字面量。
2. 未给 → Lua 保留 script:GetParam("<key>")；在「客户端脚本资源管理器 → 编辑脚本变量」为每个控件建变量（客户端控件ID 类型），填入编辑器控件模板索引。

### 4.2 lua/ —— 客户端脚本

- lua/<panel>.lua：每个 ui 面板一个脚本。官方 API：OnInit/OnStart/OnEnable/OnDisable/OnUpdate/OnLevelUpdate/OnDestroy；
  按索引 id 找控件（game.GetClientUIControl）、Tween/TweenSequence（31 缓动）、预设按钮/光标区域事件、网格刷新、按键提示、
  手柄聚焦（game.SetControllerFocus）、键盘事件（AddKeyEventListener）、i18n（game.GetText）、2D 音效（game.PlayAudio2D）、
  服务器信号桥（game.ServerSignal / script:RegisterServerSignalHandler）。
- lua/lua-check.json：静态校验报告。规则：括号/块配对、禁用库（io.* / coroutine.* / string.dump；os/debug 白名单）、
  生命周期齐全、控件索引引用必须存在、Enum.EaseType 必须是官方 31 种之一。

调试：试玩时在日志面板勾选「客户端脚本」，双击报错条目看详情；循环调用等日志报不出的问题看本地 ErrorLog.txt（与脚本存储路径同目录）。

### 4.3 host-project/ —— xgenshin-ts 工程源码

- gsts.config.ts：工程配置（inject 段来自蓝图 host.inject，mapId 需按实际地图修正）。
- src/game.ts：服务端节点图骨架（每个 server 图一个 g.server 导出，变量按类型字面量化）。
- logic-plan.json / logic-mapping.md：节点图中间契约与 TS 符号映射。
- 宿主编译注入（宿主仓库已构建）：

```bash
node <host>/bin/gsts.mjs -c host-project/gsts.config.ts --noinject   # 只编译校验
node <host>/bin/gsts.mjs -c host-project/gsts.config.ts              # 编译并写回 .gil（会备份）
```

宿主缺失/未构建时生成器只产源码并给 warnings，不阻断其它产物。

### 4.4 nodegraph/ —— 节点图逻辑规格

每张图一个 nodegraph/<id>.dsl.md：类型/端/挂载/变量/节点表/flow 与 data 连线/自动推导执行流/引脚值/知识校验。
该文件是人读规格与可 diff 的中间层；节点图真正的编译注入由宿主编译完成。

### 4.5 data/ —— 数据表

- abilities.csv / unit-states.csv / skills.csv / factions.csv / items.csv：按编辑器对应界面逐表配置/复核。
- localization.csv / localization.md：多语言文本（key + zh_cn + 其它语言列自动并集），脚本用 game.GetText(key) 读取。
数值只来自蓝图；缺失字段留空表示需人工补。

### 4.6 build-manual.md —— 分阶段构建手册

10 个阶段：准备 / 地形白盒 / 实体元件 / 战斗预设 / 节点图编译注入 / 客户端控件+Lua / 内容多语言任务成就 /
试玩验收 / 风险检查负载 / 发布。每步都有编辑器路径与验证点；头部含本包产物清单、宿主 CLI 速查、覆盖率与缺口。
按阶段顺序执行即可，不需要另外查文档拼装流程。

### 4.7 assets/ —— 资产适配计划

- asset-plan.json：2D 像素 → 千星资产需求（图标沿用/重绘、3D 模型需求、白盒优先、音效/特效落点、状态与策略）。
- asset-plan.md：策略映射表 + 需求清单 + 编辑器落点。
不承诺像素资产自动转 3D 模型；模型类一律「白盒先验收玩法，再按需求单建模」。

## 5. 蓝图字段约定（ui 面板扩展）

契约：contracts/qianxing-blueprint.schema.json（v0.1）。ui 面板新增扩展字段（additionalProperties 允许）：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| surface | layout / floating-page / library / container | 放置面（默认 layout） |
| layoutId | string | CLI 容器命令的挂载布局（默认「默认布局」） |
| template / containerId / containerName | string | 容器标识与命名 |
| luaModule / clientScript | string / object | Lua 路径与入口/hooks/requires/sequence |
| clientScript.sequence | array | 动画序列步骤（tween / wait / callback / play-animation） |
| indexIds | object | 控件 id → 控件模板索引（数值） |
| bindings | array | 事件绑定（见下） |
| bridge.scriptToServer | array | 客户端→服务器信号（signal + params[type,value]） |
| bridge.serverToScript | array | 服务器→客户端信号（signal + handler {action,control,paramIndex,prefix}） |

bindings 事件与动作（生成器支持子集；未支持动作会在 Lua 内留 TODO 并报告 warning）：

| event | 说明 | 支持 action |
| --- | --- | --- |
| cursor-click / cursor-down / cursor-up / cursor-enter / cursor-exit / cursor-drag / begin-drag / end-drag | 光标检测区域/预设按钮事件 | send-signal / set-text / set-visible / play-animation / stop-animation / refresh-grid / config-keyhint / tween / focus-controller / play-audio / set-fill / text-i18n |
| key | 键鼠/手柄按键（需 key + 可选 device/phase） | 同上 |
| start / init | OnStart 时执行一次 | 同上 |
| server-signal | 服务器信号接收（建议用 bridge.serverToScript 描述） | set-text / set-visible / play-animation / callback |

## 6. 生成器 API 与模块

```js
import { generatePackage } from "./qianxing/generate/index.mjs";
const result = await generatePackage(blueprint, outDir, {
  compile: false,          // true 时宿主已构建才调用 compileProject
  knowledgeDir: undefined, // 默认 qianxing/knowledge/；可指向空目录验证降级
});
// result → { ok, outDir, files: string[], warnings: string[], report }
```

| 模块 | 职责 |
| --- | --- |
| index.mjs | generatePackage 编排、知识库加载/交叉校验、report/摘要 |
| clientui.mjs | 11 类控件树 → controls.json / mapping.md / host-commands.json |
| lua.mjs | 面板/脚本/信号桥 → lua/*.lua + 静态校验 + script-commands.json |
| nodegraph.mjs | 节点图 → nodegraph/*.dsl.md + logic-plan.json |
| project.mjs | 宿主工程（优先 Q4 createProject；缺失 fallback）+ 服务端 TS 骨架 + 可选编译 |
| tables.mjs | 能力/状态/技能/道具/多语言 CSV + MD |
| manual.mjs | 10 阶段构建手册（editorPath + verify） |
| asset-plan.mjs | 资产需求清单与策略 |
| util.mjs | 零依赖工具（确定性写盘、CSV/Markdown/JSON） |

## 7. 确定性与校验

- 确定性：不写时间戳/绝对路径；同蓝图两次生成逐文件一致（测试覆盖）；示例产物 out/ 可提交复现。
- 报告：report.json 含覆盖（coverage）、限制（limits）、待办（todos）、知识库校验（knowledge.checks）、宿主/编译状态。
- 知识库：qianxing/knowledge/*.json 存在则交叉校验（生命周期/11 类控件/tweenable/Lua 配方/节点目录/能力条目/宿主 commit）；
  缺失目录时按内置官方基线生成并给警告，不崩溃。

## 8. 验收清单（上线前逐项打勾）

- [ ] report.json 的 files 与实际产物一致，todos 已清
- [ ] client-ui/controls.json 控件树与编辑器一致，11 类控件数量对得上
- [ ] 所有 Lua 索引变量已填模板索引；lua/lua-check.json summary.failed = 0
- [ ] 容器 active 且 visible；客户端控件容器隐藏/销毁时控件随之销毁属预期
- [ ] 脚本映射已关联本地 lua 文件（只建本地文件不建映射不会被上传）
- [ ] 信号桥双向各有一条实测通过（联机服务器→客户端延迟最低 100ms）
- [ ] 节点图编译/注入成功，assets:mounts list 能看到挂载
- [ ] 多语言 key 全部可映射；数据表逐行核对
- [ ] 风险检查未通过项全部处置；真机试玩截图存档
- [ ] 传送/断线重连后的界面恢复逻辑已确认（客户端控件会回初始状态）

## 9. 常见问题

**Q1 客户端控件不显示？** 检查容器是否 active 且 visible；客户端控件只能在容器画布或客户端控件模板中添加。

**Q2 点击/拖拽没反应？** 光标区域/预设按钮需容器节点 showCursor = true（CursorEvent 相关方法都依赖常驻光标）；
事件按控件渲染顺序传递，层级靠前的控件优先响应，必要时用 AddKeyEventListener/层级调整。

**Q3 运行时提示控件索引未命中？** 脚本变量没填模板索引，或蓝图 indexIds 与编辑器实际索引不一致；
看 lua/lua-check.json 与 controls.json 的 indexIds。

**Q4 脚本改了但试玩没变化？** 客户端脚本必须经「客户端脚本映射」关联本地文件才会打包上传；确认映射路径正确。

**Q5 Tween 没效果或瞬间跳变？** 目标字段必须是官方 tweenable（anchorPositionX/Y、localScaleX/Y、sizeDeltaX/Y、
localRotationZ、imageColor、fillAmount、fontSize 等）；控制实例而非模板；回弹/弹性可能越过目标值，预留空间。

**Q6 进度条/水位不动？** 先写 fillType（+方向）再写 fillAmount（真机实证，否则可能整图照画）；
水位=Vertical/Bottom，进度环=Radial360。

**Q7 手柄导航不生效？** 仅当界面存在已聚焦控件时手柄导航事件才会触发；在 OnStart 用 game.SetControllerFocus 指定默认聚焦。

**Q8 结算/存档怎么做？** 客户端脚本无存档能力：客户端发信号（game.ServerSignal + SendSignal）→ 服务器节点图结算/存档；
服务器→客户端用「发送客户端脚本信号」，客户端 RegisterServerSignalHandler 接收。

**Q9 CLI 报 client-container 只能挂布局？** 嵌套容器节点当前宿主 CLI 不支持，请在容器画布手工添加；见 host-commands.json 的 note。

**Q10 生成时警告知识库缺失 / 宿主未构建？** 属预期降级：按内置官方基线继续或只产工程源码；补齐 qianxing/knowledge/ 或在宿主仓库 npm ci && npm run build 后重跑。

## 10. 已知限制与后续

- 客户端控件索引 id 最终值只能由编辑器分配：生成器给占位与脚本变量路径，需人工回填（已给数值的蓝图可直接用）。
- 嵌套客户端控件容器的 CLI 创建未支持（宿主按官方差分逐步补），当前给手工路径。
- 节点图由宿主编译注入；本包 DSL 是规格与映射，不会直接产出 .gia（宿主职责）。
- 3D 模型不自动生成：资产层输出需求单 + 白盒路径。
- 客户端节点图（side=client）只给 DSL 与说明，TS 骨架只覆盖服务端图。
- 生成物需在真实编辑器导入/挂载验收；模拟器/截图不能替代真机。

## 11. 相关文件与来源

| 文件 | 用途 |
| --- | --- |
| qianxing/README.md | 适配层总览与写域边界 |
| contracts/qianxing-blueprint.schema.json | 蓝图契约 v0.1 |
| qianxing/generate/index.mjs | 生成器入口 generatePackage |
| qianxing/host/xgenshin.mjs | 宿主适配器（createProject/compileProject/planClientUiCommands） |
| examples/qianxing/demo/blueprint.json | 示例蓝图 |
| examples/qianxing/demo/out/ | 示例产物（34 文件） |
| test/qianxing-generate.test.js | 生成器测试 |
| qianxing/knowledge/client-api.json | 客户端 Lua API 知识库 |
| qianxing/knowledge/ui-controls.json | 11 类客户端控件知识库 |

官方文档 doc id：入口 mh29wpicgvh0；客户端控件 API mhtakr07vej4；客户端控件和客户端脚本 mhbgxf0nynww。
画布设置/前往编辑、脚本映射、日志面板等操作路径均来自官方教程原文（镜像快照见 qianxing/knowledge/sources.json）。

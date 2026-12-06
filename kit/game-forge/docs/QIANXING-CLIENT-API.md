# 千星奇域 · 客户端控件与 Lua API（生成器向）

> 适用：GameForge → 千星 7.1 客户端控件/Lua 产物生成。权威来源：官方文档 `mhtakr07vej4`（客户端控件API文档）、`mhbgxf0nynww`（客户端控件和客户端脚本）、11 个控件详情页与官方课程 `mh47p30a87qo`。
> 机器可读数据：`qianxing/knowledge/client-api.json`（运行时/生命周期/全局/类/game/12 控件类/27 枚举/补间/输入/信号/坑）、`ui-controls.json`（客户端 11 类 + 服务器控件体系）、`lua-recipes.json`（18 条可套用代码）。本文只讲生成器怎么用、哪里会错。
> 宿主对齐：xgenshin-ts master@4b2e262d（E:/h/genshin-ts）；宿主侧能力/缺口逐条见 client-api.json.hostSurface 与 host-capabilities.json，本文不复制矩阵。

## 1. 生成器如何消费这四份产物

| 产物 | 用途 | 关键读取路径 |
| --- | --- | --- |
| client-api.json | Lua 代码生成唯一 API 真源 | `controls[].effectiveFields/effectiveMethods`、`enums[]`、`game.groups`、`tween.tweenableProperties`、`signals`、`pitfalls` |
| ui-controls.json | 控件树描述/校验/索引映射 | `clientControls[]`（class/字段/方法/事件/placement）、`bindingWorkflow`、`distinction` |
| lua-recipes.json | 代码骨架与禁例 | `recipes[].code/forbidden/checks`、`antiHallucination[]` |
| 本文 | 人工/Agent 规则与坑 | —— |

生成原则：**先出控件树（编辑器事实），再出索引映射，最后按 recipe 拼 Lua**；控件名、模板索引、脚本变量名、信号名、textmapId 必须来自适配蓝图，不得由生成器臆造。

## 2. 运行环境（Lua 5.3 裁剪版）

- 运行时 **Lua 5.3**；不可用：`string.dump`、`io.*`、`coroutine.*`、`os.*`（仅 `os.time/os.date/os.clock/os.difftime` 可用）、`debug.*`（仅 `debug.traceback` 可用）。
- 补充：`math.isnan(n)` / `math.isinf(n)`，用于摇杆轴、坐标、补间参数等外部数值的有限性校验。
- 基础 `print` / `printerr` / `pcall` / `table.*` / `string.*`（除 dump）可用。
- 日志：`print`=普通级别；`printerr`=错误级别（不抛错）；`debug.traceback` 只返回文本；`game.PrintClientUITree()` 打印控件树。真机日志面板勾选“客户端脚本”，勾选“试玩时清除其他日志”；循环调用等异常写脚本同目录的 `ErrorLog.txt`（仅异常时生成）。

## 3. 控件树 → Lua 绑定（最容易错的一层）

**3.1 两套控件体系，不能混用**

| 体系 | 数量 | 控制者 | 放置位置 | Lua 可访问 |
| --- | --- | --- | --- | --- |
| 客户端控件（7.1 新） | 11 类（容器节点/文本框/文本视窗/图片/界面动效/全屏动效/预设按钮/按键提示/光标检测区域/网格视窗/模板引用） | 客户端 Lua 脚本 | 客户端控件容器的画布，或客户端控件模板 | ✅ |
| 服务器控件（7.1 前） | 20 类（预制 19 + 客户端控件容器 1，见 `ui-controls.json serverControls`）；另固有 13 类见 `intrinsicControls`（口径详见 `serverCountClaim`） | 服务器节点图 | 界面布局/界面控件组库/悬浮交互页 | ❌（其模板索引客户端拿不到） |

客户端控件**必须**放在服务器控件「客户端控件容器」的画布设置里（或存为客户端控件模板）才能显示与运行；容器未激活/不可见 → 控件与脚本都不生效。容器隐藏/销毁 → 内部客户端控件销毁。

**3.2 两种身份，别搞混**

- **控件模板索引 `prefabIndex`**：编辑器里客户端控件模板的整数索引；用于实例化、脚本变量登记。
- **运行时 ID `controlId`**：运行时按控件实例生成；`game.GetClientUIControl(controlId)` 取控件。
- 客户端脚本变量「客户端控件ID」：编辑时填模板索引，运行时通过 `script:GetParam("变量名")` 拿到对应**运行时 ID**。这是“生成器不知道运行时序号”时的正解。

**3.3 取控件的三条路（按优先级）**

1. `script.object:GetChild("名称")` / `FindChild("路径/名称")` —— 固定 UI，名称来自控件树（生成器输出控件树时同时输出名称表）。
2. `game.GetClientUIControl(script:GetParam("xxxId"))` —— 索引驱动/动态控件。
3. `game.FindClientUIRoot(name)` / `game.GetClientUIRoots()` —— 按根控件名查。
所有路径都要判 `nil`、判 `alive`，失败 `printerr` 带上下文；不要静默降级。

**3.4 动态创建边界**

- 仅**存为模板的客户端控件的父节点**支持 `game.InstantiateClientUIControl(prefabIndex, parent)` 动态创建；挂载在主屏的控件、模板子节点都不支持。
- 销毁用 `game.DestroyClientUIControl(control)`；销毁后判 `alive` 再使用。
- 传送/断线重连会销毁全部客户端控件并回到初始状态：需保留的界面状态放服务器（自定义变量/存档），重连后按服务器状态重建。

**3.5 挂载与上传**

脚本挂到客户端控件（通常容器节点）的「脚本」页签；`script.object` = 所挂载控件。**只有千星沙箱里建立映射的 .lua 会被打包上传**；仅本地建文件不建映射 = 运行时无效果。

## 4. 生命周期（固定名称全局函数）

| 回调 | 触发 | 生成器注意 |
| --- | --- | --- |
| `OnInit()` | 脚本初始化 | 只做轻量初始化；控件树就绪度官方未承诺，**取控件统一放 OnStart**（官方课程示例在脚本顶层取） |
| `OnStart()` | 脚本启动 | **控件缓存、默认聚焦、注册监听**放这里 |
| `OnEnable()` / `OnDisable()` | 脚本启用/停用 | 用 `script:EnableUpdate(bool)` 开关逐帧；停用时 Kill 无限循环补间 |
| `OnUpdate(dt)` | 逐帧（默认开启，可 `script:EnableUpdate(false)` 关闭） | **不受关卡时停影响**；UI 动画/界面计时用这里 |
| `OnLevelUpdate(dt)` | 关卡逐帧 | **受关卡时停影响**；关卡逻辑用这里 |
| `OnDestroy()` | 脚本销毁 | 移除监听/注销信号/停止音频/复位时停 |

## 5. 11 类客户端控件速查（字段全量见 client-api.json）

| className | 用途 | 关键字段 | 关键方法 | 事件 |
| --- | --- | --- | --- | --- |
| ClientUIContainerControl | 父子挂点/整体显隐/事件穿透 | `showCursor` `isolateNavigation` `disableKeyEventPassthrough` `disableCursorEventPassthrough` | 继承基类 | 键鼠/手柄导航 |
| ClientUITextBoxControl | 文本 | `text` `fontSize` `fontColor` `bgColor` `enableOutline` `outlineColor` `horizontalAlignment` `verticalAlignment` `adaptiveFontSize` `minimumFontSize` | 继承基类 | 键鼠/手柄导航 |
| ClientUITextWindowControl | 可滚动文本/日志 | `text` `interactable` `showScrollBar` + 文本字段 | 继承基类 | 键鼠/手柄导航 |
| ClientUIImageControl | 图片/遮罩/羽化/填充 | `imageColor` `imageSource` `imageId` `fillType` `fillAmount` `softEdge*/`horizontalSoftRange` | `SetImage` `SetFillUnused/Horizontal/Vertical/Radial90/180/360` `SetSoftEdgeWidth` | 键鼠/手柄导航 |
| ClientUIPresetButtonControl | 四态按钮 | `interactable` `clickAudioId` `raycastTarget` | `AddCursorEventListener` `SimulateCursorClick` | **光标** + 键鼠/导航 |
| ClientUICursorEventAreaControl | 光标/触摸检测区 | `raycastTarget` | 光标监听同上 | **光标** + 键鼠/导航 |
| ClientUIGridScrollerControl | 复用列表 | `itemCount` `itemPrefabIndex` `scrollDirection` `layoutConstraint` `scrollProgress` | `RefreshItems` `GetItemIndex` `ScrollToItemAt` `GetContentLength` | 键鼠/手柄导航 |
| ClientUIKeyHintControl | 按键提示 | `keyboardKeyCode` `controllerKeyCode` | 继承基类 | 键鼠/手柄导航 |
| ClientUIAnimationControl | 界面动效 | `animationId` `playSoundEffect` `layer` | `PlayAnimation` `StopAnimation` | 键鼠/手柄导航 |
| ClientUIFullscreenAnimationControl | 全屏动效 | `animationId` `playSoundEffect` | （API 未给播放方法，勿臆造） | 键鼠/手柄导航 |
| ClientUIReferenceControl | 模板引用 | `referencedPrefabIndex` | 子节点用 GetChild/FindChild | 键鼠/手柄导航 |

> 基类 `ClientUIBaseControl` 提供 25 字段 + 36 方法（层级/布局/脚本访问/键鼠/导航/导航配置），所有控件继承；生成器必须合并 `inherits`。常用：`SetVisible`（只改可见）/ `SetActive`（连脚本逻辑一起停）、`SetAnchoredPosition/SetSizeDelta/SetPivot/SetLocalScale`、`GetScripts`。

## 6. 补间（Tween）与序列（TweenSequence）

```lua
local tw = game.Tween(control, { anchoredPositionX = 0, localScaleX = 1.2 }, 0.25)
tw:SetEase(Enum.EaseType.OutCubic):SetRelative(false):Play()
```

- **目标属性全集（28 个，官方标注 Tweenable）**：基类 `anchoredPositionX/Y`、`sizeDeltaX/Y`、`anchorMinX/Y`、`anchorMaxX/Y`、`pivotX/Y`、`localScaleX/Y/Z`、`localRotationX/Y/Z`；图片 `imageColor`（RGBA 0-255）、`softEdgeWidthX/Y`、`horizontalSoftRange`、`verticalSoftRange`、`fillAmount`；文本 `fontSize`、`fontColor`、`bgColor`、`outlineColor`、`minimumFontSize`；网格 `scrollProgress`。
- **不是 Tweenable（禁例）**：`fillType`、`text`、`active`、`visible`、`imageSource`、`itemCount` 等。
- **31 种缓动** `Enum.EaseType`：`Linear` + `In/Out/InOut × Sine/Quad/Cubic/Quart/Quint/Expo/Circ/Back/Elastic/Bounce`；回弹/弹性会越过目标值，布局要预留空间。
- **Tween 方法**：`SetEase` `SetRelative` `Play` `Pause` `Resume` `Restart` `Complete` `Kill(complete)` `SetOnComplete` `SetOnStepComplete` `SetLoops(times, 负数=无限)`。
- **TweenSequence**：`game.TweenSequence()` → `Append`（顺序）、`Join`（与队尾并行）、`Insert(time, tween)`、`InsertCallback(time, cb)`、`AppendInterval`、`AppendCallback`、`SetOnComplete`、`SetLoops`、`Play/Pause/Resume/Restart/Complete/Kill`。
- 目标值是**最终值**（默认绝对）；`SetRelative(true)` 才是相对增量。第一个参数是运行时控件实例，不是模板索引。

## 7. 输入事件（三套，全部要“前置条件”）

**键鼠/手柄按键**：`control:AddKeyEventListener(Enum.KeyEventType.<X>, callback)`，回调返回 boolean，`true`=已处理（同一容器内其他按键不再响应）。移除需同一回调引用，或 `RemoveKeyEventListeners(eventType)`/`RemoveAllKeyEventListeners()`。按键事件按控件渲染顺序传递，层级/排序靠前者优先。枚举 `KeyEventType` 164 项（Keyboard/Controller × Down/Up）。

**光标/触摸**：前置 = 容器节点 `showCursor=true` + 目标控件 `raycastTarget=true`。`control:AddCursorEventListener(Enum.CursorEventType.CursorClick, cb)`；事件：`CursorDown/Up/Enter/Exit/Drag/BeginDrag/EndDrag/Click`。回调收到 `CursorEventData`：`dragging`、`touchId`、`GetUIPos()`、`GetPressUIPos()`、`GetUIPosDelta()`。拖拽用 `GetUIPosDelta()` 增量叠加当前位置，避免坐标系换算；按 `touchId` 区分多指。`SimulateCursorClick()` 可程序化点击。

**手柄导航**：仅当界面存在已聚焦控件时事件才触发——`game.SetControllerFocus(control)` 设默认聚焦；控件 `canControllerFocus=true` 才可被摇杆选中。四向用 `control:SetControllerNavigation(Enum.ControllerNavigationDir.Up, Enum.ControllerNavigationMode.NearestControl, nil)`，指定目标用 `Specified` + 目标控件。摇杆轴 `game.GetControllerLeftStickAxis()/GetControllerRightStickAxis()` 读后做有限数/死区/钳制。

## 8. 信号桥、自定义变量、本地化、音频

- **客户端 → 服务器**：`local s = game.ServerSignal("name")` → `s:AddInt(v)`（或 `AddParam(Enum.ParamType.Int, v)`、AddFloat/AddString/AddBool/AddVector3/AddEntity/AddGuid/AddConfigId…）→ `s:SendSignal()`。`Add*` 返回 nil，**不能链式**；无参信号可 `game.ServerSignal("name"):SendSignal()`。
- **服务器 → 客户端**：服务器节点图用【发送客户端脚本信号】；脚本 `script:RegisterServerSignalHandler(signalName, function(signalName, signalParams) end)`，`OnDestroy` 里 `UnregisterServerSignalHandler`。联机延迟约 ≥100ms，不要假设同帧到达。
- **全局自定义变量**：`game.GetGlobalCustomVariableValue(entityType, name)` 读；`script:RegisterCustomVariableChangedHandler(entityType, name, cb)` 监听（回调只给类型与名称，值需再读）；`Unregister...` 注销。实体类型 `Enum.CustomVariableEntityType`：`Level/PlayerSelf/AvatarSelf`。
- **客户端无存档/结算能力**：存档、结算、跨局状态必须走信号桥交给服务器节点图。
- **本地化**：`game.GetText(textMapId)`；语言 `game.GetLanguageType()`（16 语言）。textmapId 来自多语言文本管理-脚本文本变量；禁止内联玩家文案。
- **音频**：`game.PlayAudio2D(audioId)` → 实例 ID；`game.StopAudio(id)`、`game.IsAudioAlive(id)`。关卡时停：`game.PauseLevelTime(bool)` / `game.IsLevelTimePaused()`（单人模式，不暂停脚本自身）。
- **其它**：`game.GetUICanvasSize()`、`game.GetCursorUIPos()`、`game.GetStageMode()`、`game.IsTestPlay()`、`game.GetDevice()`（`KeyboardAndMouse/Mobile/Controller/MobileController`）、`game.FindClientUIRoot(name)`。

## 9. 真机坑（生成器必须规避）

1. **fillType 必须先定再写 fillAmount**：优先用 `SetFillHorizontal/Vertical/Radial90/180/360` 一次性设置（方式+进度），避免字段写入顺序问题；`fillType` 非 Tweenable，补间只补 `fillAmount`；进度语义 0-1。
2. **控件索引 id 只能来自客户端控件模板**：服务器控件模板索引对客户端脚本不可见；运行时 ID 用 `GetClientUIControl`。
3. **动态创建限制**：只有模板父节点可 `InstantiateClientUIControl`；主屏控件与模板子节点不行。
4. **容器前置**：容器未激活/不可见 → 控件不显示、脚本不跑；容器隐藏/销毁 → 控件销毁。
5. **光标前置**：`showCursor` + `raycastTarget` 缺一不可；`SetFill*`/光标接口只对客户端控件有效。
6. **手柄前置**：无聚焦控件时导航事件不触发；默认聚焦必须脚本设置；`isolateNavigation` 隔离内外穿透。
7. **按键消费**：回调返回 `true` 会吃掉同容器后续响应；多控件需要同一按键时在容器节点统一监听再分发。
8. **网格复用**：只加载可见列表项，滚动必须 `RefreshItems(itemCount, callback(control, index))` 按索引重填；不要在刷新回调里再次 RefreshItems。
9. **断线重连**：全部客户端控件销毁回初始态；状态放服务器，重连后重建。
10. **脚本上传**：只有沙箱里建了映射的 .lua 才会打包；改了本地文件先在资源管理器确认映射。
11. **调试**：日志面板勾选客户端脚本 + “试玩时清除其他日志”；双击条目看错误；异常循环看 `ErrorLog.txt`；控件树用 `game.PrintClientUITree()`；`OnUpdate` 里禁止每帧 print。
12. **Lua 5.3 裁剪**：不要生成 `io/coroutine/string.dump/debug.*/os.*` 代码；数值校验用 `math.isnan/isinf`。

## 10. 生成器工作流（建议）

1. 读适配蓝图 → 产出**控件树描述**（客户端控件类型/名称/父子/placement/模板索引/初始属性），先过 ui-controls.json 校验（每控件必须有 className/placement/surface）。
2. 产出**索引映射表**：控件名称 ↔ 模板索引 ↔ 脚本变量名 ↔ 用途（供 `GetChild`/脚本变量/实例化使用）。
3. 按需求选 recipe（lua-recipes.json）：lifecycle-bootstrap 打底，再叠加 signal-bridge / fill-progress / tween 系列 / cursor-drag / grid-list-refresh 等；只替换参数与控件名。
4. 生成后自检（lua-recipes.json `generationRules.checklist`）：控件引用存在、监听有注销、无限补间有 Kill、无每帧打印、玩家文案走 GetText、无幻觉 API。
5. 产物：控件树 JSON + 索引映射 Markdown + .lua；真机挂载步骤见 `qianxing/generate/clientui.mjs` §挂载手册（由生成器产出）。

## 11. 宿主 CLI 能落地什么 / 本模块补什么

- 宿主 xgenshin-ts（4b2e262d）已具备客户端控件 CLI（`assets:ui`：client-container + 11 kinds + update 通用分支）、容器子树（`assets:ui container` discover/instantiate/save-template）、GIA which=70 模板导入（`sim:import --apply`）与客户端脚本登记 CLI（`assets:scripts`）。**控件实例的创建优先走宿主**，本模块不重造 .gia/.gil 编解码。
- 宿主**仍缺**：client-* 结构化属性参数（文本样式/四态/行列/动效资源/键位；--font-size/--align 只放行服务端 textbox/input-box/message-queue）、Tween 生成/校验、脚本映射与脚本变量自动登记；属性写回在真机验收前按 mapping.md 手工步骤处理。
- 前置：目标图必须已有 ClientUI 层级根（fam 87/88）。maps:init 会自动补根；client-container create 与 sim:import --apply 缺根 fail-closed（create 可用 --system-donor，apply 用 --root-donor）；container instantiate 缺根 fail-closed（--allow-missing-roots 才继续）。新建 root9 记录 ID >= 1073742500，空容器必须带 gsts_anchor 占位子控件（详见 docs/QIANXING-HOST.md §8.2）。
- 宿主**不提供**的部分由本模块与知识库补齐：控件字段/方法/事件语义、Tween/TweenSequence 目标属性与 31 缓动、输入与信号桥的运行时用法、Lua 代码生成、真机坑规则——即 client-api.json / lua-recipes.json / 本文。
- 宿主能力矩阵以 `qianxing/knowledge/host-capabilities.json` 为准（由 Q-host 产出；缺失时以 `qianxing/host/detect.mjs` 的探测结果与 warnings 为准，不要复制矩阵进本文档）。

## 12. 幻觉 API 对照（高频错误 → 官方写法）

| 错误写法 | 正确写法 |
| --- | --- |
| `game.tween.Tween(...)` / `Tween.new(...)` | `game.Tween(object, tweenTable, duration)` |
| `TweenSequence.new()` | `game.TweenSequence()` |
| `anchorPositionX` / `anchorPositionY` | `anchoredPositionX` / `anchoredPositionY` |
| `Enum.EaseType.EaseOut` | `Enum.EaseType.OutQuad` 等 31 成员之一 |
| `game.ui.FindControl(id)` | `game.GetClientUIControl(controlId)` 或 `script.object:GetChild(name)` |
| `area:OnCursorEvent(...)` | `area:AddCursorEventListener(Enum.CursorEventType.CursorClick, cb)` |
| `data:GetPosition()` | `data:GetUIPos()` / `GetPressUIPos()` / `GetUIPosDelta()` |
| `grid:SetItemCount(n)` / `OnItemRender(cb)` | `grid:RefreshItems(itemCount, cb)` |
| `btn:SetImageState(...)` / `btn.enable` | 编辑器配置四态；脚本用 `interactable`/`raycastTarget`/`AddCursorEventListener` |
| `game.localization.GetText(key)` / `GetCurrentLanguage()` | `game.GetText(textMapId)` / `game.GetLanguageType()` |
| `sig:AddInt(v):SendSignal()` | `sig:AddInt(v)` 后单独 `sig:SendSignal()`（Add* 返回 nil） |
| 服务器→客户端节点「发送脚本信号」 | 官方教程节点名【发送客户端脚本信号】（社区口径差异已登记） |
| `OnStart` 里取控件但未判空 | 取控件判 nil/alive；缺失 `printerr` 上下文 |

## 13. 来源

- 官方 API 文档：`mhtakr07vej4`（客户端控件API文档）— 运行时/生命周期/全局/Color/Script/game/Tween/TweenSequence/ServerSignal/EnumItem/27 枚举/12 控件类/按键输入。
- 官方教程：`mhbgxf0nynww`（客户端控件和客户端脚本）— 两套体系、容器前置、挂载与上传、信号规则、断线重连、按键顺序、手柄导航、本地化/音频/日志。
- 官方课程：`mh47p30a87qo`（3.21 客户端脚本——制作点击收集玩法）— 取控件、画布边界、光标点击、执行流程。
- 控件详情页：`mhlz2lrly3dq` `mh3qqq9xc102` `mhnltrr3g966` `mhv38jig94kk` `mh2oih9jou22` `mhdbkf04v6y8` `mhd4fxr5v6la` `mhfkrr0i7gds` `mh265urgupye` `mh2iyk9fa4gy` `mhbn4i09l5ns` `mhucb6reudwm`；服务器控件体系 `mhnapxrumtzy` `mhewyi0fjfvs`。
- 宿主差异与社区实证：xgenshin-ts `research/千星知识图谱/learn-lua71/能力缺口.md`、`知识提炼.md`（信号节点命名口径差异；“客户端无存档能力”为社区实证，官方教程未逐字表述）。

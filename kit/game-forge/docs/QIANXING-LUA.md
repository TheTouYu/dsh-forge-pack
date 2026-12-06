# 千星客户端 Lua 运行时（QAX / M4.1–M4.2）

> 定位：GameForge 千星适配层的**客户端 Lua 薄运行时**。只做官方 API 的 1:1 封装与失败可读化，
> 不移植 qxqy-ui 四层框架，不新增 npm 运行时依赖，Lua 侧零第三方库。
>
> 唯一契约：[qianxing/lua/CONTRACT.md](../qianxing/lua/CONTRACT.md) ·
> API 映射表：[qianxing/lua/README.md](../qianxing/lua/README.md) ·
> 官方锚：`mhtakr07vej4`（客户端控件 API）/ `mhbgxf0nynww`（客户端控件和客户端脚本）

## 1. 范围与状态

M4.1 交付的是**骨架 + 测试门 + 打包器 + 文档**，不是“真机已通过”的成品：

| 层 | 当前证据 | 结论 |
| --- | --- | --- |
| 结构层 | 本机 Lua 5.3.6 跑 `qianxing/lua/tests/*_test.lua`；Node 静态门 | 可回归 |
| 生成层 | `qianxing/generate/lua.mjs` 按面板生成内联 QAX 运行时脚本（`build.mjs --mode inline`） | 已有 |
| 真机层 | FD-0001 日志 + 2026-12-04 16:03 GF验收01 smoke（八模块 / 脚本变量 / 64KB 生成物） | **八模块 API 层已确认**；文本可见性待复核 |
| 模板实例化 | `pending-template-diff` | **未验证，不假装通过** |

模块：`diag / boot / bind / ui / tween / input / signal / audio`。
每个模块是 `local M = {}; function M.new(deps) ... return api end; return M`，
模块之间不 `require`、不继承，只通过 `deps` 注入的 table 交互。

## 2. 运行时形态

### 2.1 C · 生成期内联（默认）

`qianxing/generate/lua.mjs` 把每个 UI 面板编译成一份完整 Lua：内联 QAX 运行时（8 模块，
由 `build.mjs --mode inline` 复制进来）+ 控件解析表（`SPEC`）+ 生命周期函数。
生成物不依赖 `require`、不需要建立模块映射；控件解析遵循 FD-0001
（`script.object` → GetChild/FindChild → prefabIndex 回退）。宿主把文件登记进 f50 并挂到客户端控件容器。

这是部署主路径：没有“模块映射缺失导致半套运行时”的风险，适合直接进地图试玩。

### 2.2 B · 单 bundle（可选）

需要模块 API 时用 `build.mjs`：

~~~bash
node qianxing/lua/build.mjs --check
node qianxing/lua/build.mjs --mode bundle --out build/qax.bundle.lua
node qianxing/lua/build.mjs --mode inline --out build/qax.inline.lua
~~~

- `bundle`：IIFE 内建工厂表 + 伪 `require`，返回 `QAX` 表；单文件可独立登记。
- `inline`：扁平内联，不含 `require` 调用。
- 只有 8 个模块都存在时才产出；缺一个即失败并列出缺口，不输出半截 bundle。
- 拒绝覆盖 `qianxing/lua/qax.lua`（Lead 所有），除非显式 `--force`。

### 2.3 可选 · require 入口

`qax.lua` 用 `require("diag")` 等装配 `QAX`。它要求每个模块都建立客户端脚本映射；
官方只打包已映射的 `.lua`，且 **require 不触发 `OnInit`/`OnStart`**（`mhbgxf0nynww`）。
因此它适合工具/库形态，不作为默认部署。

## 3. 用法

### 3.1 装配与生命周期

~~~lua
-- QAX 由 bundle 注入；require 形态则 local QAX = require("qax")
local QAX = ...

function OnInit()
  QAX.boot.enter("OnInit")
  -- 真机：OnInit 禁止 InstantiateClientUIControl（官方 API 返回 nil；can_instantiate() 为 false）
  -- if QAX.boot.can_instantiate() then ... end
end

function OnStart()
  QAX.boot.enter("OnStart")
  local score = QAX.bind.resolve("hud_score", { path = "HUD/Score" })
  if score ~= nil then
    QAX.ui.set_text(score, "0")
  end
end

function OnEnable()  QAX.boot.enter("OnEnable")  end
function OnDisable() QAX.boot.enter("OnDisable") end
function OnDestroy()
  QAX.boot.enter("OnDestroy")
  QAX.tween.cancel_all()
  QAX.input.clear()
  QAX.signal.clear()
  QAX.audio.stop_all()
end
~~~

生命周期函数由运行时按固定名称调用（官方文档 §1）。每个入口第一行先 `boot.enter(phase)`，
这样 `can_instantiate()` 与日志相位才是真实的；require 不会替你调用任何生命周期。

### 3.2 控件解析（FD-0001）

~~~lua
local bind = QAX.bind

-- 1) 静态控件：名字/路径优先
local title  = bind.child("Title")             -- script.object:GetChild("Title")
local button = bind.find("Panel/Buttons/Start")-- script.object:FindChild("Panel/Buttons/Start")

-- 2) 客户端脚本变量：GetParam 只返回 prefabIndex，不是运行时 ID
local byIndex = bind.resolve("hud_score")      -- GetParam -> by_prefab(prefabIndex)
local same    = bind.by_prefab(1073742504)     -- 子树遍历匹配 c.prefabIndex

-- 3) 只有拿到真实 control.id 才走 game.GetClientUIControl
local runtimeId = bind.runtime_id(title)       -- control.id（小写）
local byId      = bind.by_id(runtimeId)
~~~

不要写 `game.GetClientUIControl(script:GetParam("x"))`：真机上 `GetParam` 返回编辑器模板索引，
`GetClientUIControl` 只接受运行时 `control.id`，两者混用会得到 nil。

### 3.2.1 脚本变量写进地图（宿主 CLI）

名字/层级解析失败时，生成物的最后回退是 `QAX.bind.param(key)`（`key` = SPEC 的 indexKey）。
这个变量在编辑器里叫「客户端控件ID」，wire 是 f50 条目的 f7/f8 两份（f3=3，f4.f102.f1=prefabIndex）。
宿主 `assets:scripts` 可直接读写，不用手点编辑器：

~~~bash
# 列出脚本变量（f50 f7/f8）
gsts assets:scripts variables list --map-id <地图ID>

# 替换变量（--var 可重复；--clear 清空）
gsts assets:scripts variables set --map-id <地图ID> --name hud \
  --var hud_score_text=100001 --var hud_wave_banner=1073742504 --write --yes

# 登记脚本时一并写变量
gsts assets:scripts register --map-id <地图ID> --name hud --path lua/hud.lua \
  --source-file lua/hud.lua --var hud_score_text=100001 --write --yes
~~~

- 变量名必须是生成物的 SPEC key / indexKey（例如 `hud_score_text`），不是编辑器显示名。
- 单变量写入与编辑器保存的字节逐字节一致；多变量的 f7/f8 排列还没有编辑器样本
  （现有快照只有单变量），写入按「每个变量 f7+f8 相邻」。
- 变量只解决「索引回退」；能按名字命中时不要依赖变量。

### 3.3 UI / 补间

~~~lua
QAX.ui.set_visible(title, true)
QAX.ui.set_image(icon, Enum.ImageSource.Prefab, prefabId)
QAX.ui.fill(bar, "h", 0.42)                    -- SetFillHorizontal(Left, 0.42)
QAX.tween.play(badge, { localScaleX = 1.2, localScaleY = 1.2 }, 0.15, "OutBack", {
  relative = false,
  on_complete = function() QAX.diag.log("hud", "badge-pop", true) end,
})
~~~

`fields` 只接受官方 Tweenable 字段；`text/active/visible/fillType` 不能补间。
未知缓动名直接失败且不创建补间，避免半截状态。

### 3.4 输入 / 信号 / 音效

~~~lua
QAX.input.on_cursor(button, "CursorClick", function(data)
  QAX.signal.send("start_game", { { type = "int", value = 1 } })
  QAX.audio.play(10001, { throttle_ms = 200 })
end)

QAX.signal.on_server("hud_update", function(name, params)
  QAX.ui.set_text(score, tostring(params[1] or 0))
end)
~~~

- 光标前置：容器 `showCursor = true`、控件 `raycastTarget = true`；按键回调返回 `true` 表示已处理。
- 信号参数先全量校验；未知 type/缺 value 时不创建 `ServerSignal`、不发送半截信号。
- `signal.send` 返回 `true` 或 `nil, err`；`audio.play` 被节流时返回 `nil, "throttled"`。

## 4. 相位语义

| 相位 | `boot.can_instantiate()` | 要求 |
| --- | --- | --- |
| `load` | false | 模块装配阶段；控件通常尚不可用 |
| `OnInit` | **false** | 禁止 `InstantiateClientUIControl`（真机返回 nil） |
| `OnEnable` | **false** | 容器激活/可见时调用；不要实例化模板 |
| `OnStart` | true | 常规绑定/监听/首次渲染入口 |
| `OnUpdate` | true | 逐帧；需先 `script:EnableUpdate(true)` |
| `OnLevelUpdate` | true | 受关卡时停影响 |
| `OnDisable` | false | 移除监听、停音效、取消补间 |
| `OnDestroy` | false | 兜底清理；控件随容器销毁 |

`boot.enter(phase)` 对未知相位返回 `nil, err` 并写 `diag.err`；成功返回 `true`。
`boot.guard(op, fn)` 等价 `diag.try`：pcall、日志、返回 `false, err`。

## 5. 失败语义

### 5.1 统一约定

- 外部调用（官方方法/字段/方法读取）一律 `pcall`，失败不向调用方抛 Lua error。
- 成败返回：
  - 查询/构造：成功返回值；失败 `nil, err`。
  - 布尔动作：成功 `true`；失败 `nil, err` 或 `false, err`（模块内遵循契约；调用方只判真值）。
- 每次失败写 `diag.err(module, op, err)`，日志形如：

~~~text
[qax] module=bind op=by_id ok=0 err=no control for runtime id 2 (GetParam returns prefabIndex, not a runtime id)
[qax] module=ui op=fill ok=0 err=unknown fill mode x
[qax] module=audio op=play ok=0 err=game is not available
~~~

- 不吞 nil：`bind.child` 找不到子节点、`bind.param` 缺变量、`ui.grid_refresh` 缺回调都会显式失败。
- 失败不打挂业务：`diag` 的 sink 自身在 `pcall` 内；网格刷新回调、补间完成回调也在 `pcall` 内。

### 5.2 部分操作的回滚边界

| 场景 | 行为 |
| --- | --- |
| `signal.send` 参数非法 | 全量预校验后才创建 `ServerSignal`；不会发半截信号 |
| `tween.play` 缓动未知 | 不创建/不 Play，直接 `nil, err` |
| `input.on_key` 事件名未知 | 不注册监听，直接 `nil, err` |
| `audio.play` 被节流 | 返回 `nil, "throttled"`，不算错误（`diag.log` ok=1） |
| `ui.grid_refresh` 回调内重入 | 拒绝第二次刷新，避免 RefreshItems 递归 |
| `on_complete` 回调抛错 | 被 pcall 捕获并 `diag.err`，不影响补间 Kill |

### 5.3 构建 / 测试失败

- `build.mjs --check`：任一模块 `missing/empty` → 退出码 1；全就绪 → 0。
- `build.mjs` 默认构建：不完整不产出，退出码 1。
- `node --test test/qianxing-lua.test.js`：任一 Lua 用例非 0 退出、缺 `PASS`、静态门违规 → 退出码 1；
  解释器缺失或无测试文件时 skip 并打印原因，不伪造通过。

## 6. FD-0001（真机已确认，必须内建）

| 项 | 内容 |
| --- | --- |
| API | `Script:GetParam` / `game.GetClientUIControl` / `ClientUIBaseControl.id` |
| docId | `mhbgxf0nynww`、`mhtakr07vej4` |
| 当前（错误假设） | 运行时/生成器假设 `GetParam` 返回运行时 ID，直接 `game.GetClientUIControl(v)` |
| 期望（真机） | `GetParam` 返回控件 **prefabIndex**（编辑器索引）；运行时 ID 是小写 `control.id`；`GetClientUIControl` 只接受 `control.id` |
| 定案 | 静态控件走 `script.object:GetChild/FindChild`；只有索引时遍历子树匹配 `c.prefabIndex == idx`；运行时 ID = `control.id`；`GetParam` 只当模板索引，不当运行时句柄 |
| 状态 | `device-confirmed`（结构层 + 生成器已内建；真机回归待挂验证清单） |

真机证据（2026-12-04，GF验收01，日志 sha `dee7dc84…`，rec22/28/29）：

- `GetParam("probe_text") = 1073742504`（number，等于 `child.prefabIndex`）；`GetClientUIControl(1073742504) = nil`。
- `GetClientUIControl(2) = ClientUITextBoxControl:2`；`GetClientUIControl(1) = ClientUIContainerControl:1`。
- `control.id` 小写可读；`Id`/`controlId`/`ControlId` 均为 nil。
- f50 变量 wire：f7/f8 各 44B，f3=3，f4.f102.f1=1073742504（编辑器写两份相同字段）。

回归要求（每个 FD ≥1 用例）：`bind_test.lua` 至少覆盖
“`GetParam` 返回 prefabIndex 时 `by_id(该值)` 失败 / `by_prefab` 命中 / `runtime_id` 读小写 `id`”
三种形态；mock 用 `prefabIndex ≠ id` 的控件，禁止把两者设成同一个数。

生成器（M4.2）：`qianxing/generate/lua.mjs` 输出的 `findControl` 走
`QAX.bind.self/child/find → param(key) → by_prefab` 链；静态门
`lua-fd0001-runtime-id` 拒绝 `game.GetClientUIControl(GetParam/IDX/prefabIndex)`。
`test/qianxing-lua-generate.test.js` 生成脚本后用 Lua 5.3 + mock 实际执行，断言
名字命中、FindChild 路径命中、脚本变量回退、字面量索引回退四条路径，且
`game.GetClientUIControl` 调用次数为 0（模拟真机传 prefabIndex 得 nil）。

模板实例化（`InstantiateClientUIControl`）不在 FD-0001 内：M4.1 只留显式注释
`pending-template-diff`，并用 `boot.can_instantiate()` 限制相位，不宣称真机可用。

## 7. 已知限制

1. **`GetParam` = prefabIndex，不是运行时 ID**；运行时 ID 只来自小写 `control.id`。
2. **`control.id` 小写**；大写 `Id`/`controlId`/`ControlId` 真机 nil，禁止使用。
3. **`game.GetClientUIControl` 只接受 `control.id`**；传 prefabIndex 得到 nil。静态控件走 child/find。
4. **`GetClientUIRoots()` / `PrintClientUITree()` 对本图布局容器返回 0**；它们不是子树枚举器，
   不要用返回的 0 判断“没有控件”。
5. **模板实例化未验证**（`pending-template-diff`）：`OnInit/OnEnable` 禁止；即使 `OnStart` 后，
   M4.1 也不保证真机成功。
6. **填充顺序**：必须先定 `fillType`/方向再写 `fillAmount`；运行时 `ui.fill` 走 `SetFill*` 一次性方法。
   生成器的 `set-fill` 仍按真机实证的字段顺序（`fillType` → 方向 → `fillAmount`）输出，两条路径待统一。
   手写字段顺序错误可能整图照画（pitfall `fill-order`）。
7. **Lua 5.3 裁剪**：无 `io.*`、`coroutine.*`、`string.dump`；`os.*` 仅 `time/date/clock/difftime`；
   `debug.*` 仅 `traceback`。不得引第三方库。
8. **require 不跑生命周期**：客户端只打包已映射脚本；require 只适合库形态。部署优先 C 内联或 B bundle。
9. **B bundle 与 C 生成器二选一**：bundle 不会替换 `generate/lua.mjs` 的面板脚本；混挂同一容器会出现两套入口。
10. **容器前置**：客户端控件容器必须激活且可见；控件 `active` 默认 false。光标事件还需
    `showCursor = true` 与控件 `raycastTarget = true`。
11. **本地 mock ≠ 真机**：结构层通过不代表控件可见、模板可实例化、信号按序到达；真机读数才算行为证据。
12. **日志节律**：只在单次 op 打日志；逐帧路径不要每帧 print，否则客户端日志会被刷爆。

### 7.1 模块语义细节（实现取舍）

- **diag**：`get(key)` 对未知键返回 `0`（不报错）；`sample` 默认 `cap=10`，环形表满后 `count` 固定为 10，新样本覆盖最旧。
- **bind**：`by_prefab(idx)` 的根节点也参与匹配；递归到 `depth=64` 的节点可以命中，但不再向下展开；缓存命中不重复打 `ok=1`，只有首次解析打。
- **boot**：`enter(phase)` 成功返回 `true`，未知相位返回 `nil, err`；`can_instantiate()` 是布尔值，`OnInit/OnEnable` 返回 **false**（不是 nil）。
- **ui.fill**：缺省方向为 `r90=BottomLeft`、`r180/r360=Bottom`；**真机渲染未验**，当前测试对 r90 显式传 `dir`。填充只走 `SetFill*` 一次性方法，不散写 `fillType`/`fillAmount`。
- **audio**：节流用注入的 `clock`（默认 `os.clock`）。`os.clock` 是 CPU 时间，待机/低帧时同一 `throttle_ms` 窗口会比墙钟更长；**真机未验**，需要墙钟语义时注入自定义 `clock`。
- **tween**：`play` 通过 `SetOnComplete` 安装“完成即脱表”的包装；调用方若在返回后自行覆盖 `SetOnComplete`，完成时不再自动脱表（`cancel_all` 兜底）。
- **input / ui**：`ui.grid_refresh` 对同一控件的回调内重入会拒绝（`nil, "reentrant ..."`）；`input.clear()` 遇到已销毁控件会返回 `nil, err`，`OnDestroy` 调用方要容忍并在报错后继续清理其余资源。
- **FD 表述**：FD-0001 与 `pending-template-diff` 的结论保持第 6 节不变；本节只补实现取舍，不改真机证据。

## 8. 测试与验收

~~~bash
node --test test/qianxing-lua.test.js
node --test test/qianxing-lua-generate.test.js
node qianxing/lua/build.mjs --check
~~~

测试运行器：

1. 找 `QIANXING_LUA` 或 `E:/tools/lua53/lua5.3.exe`（或 PATH `lua5.3`），校验是 Lua 5.3；
2. 对每个 `qianxing/lua/tests/*_test.lua` spawn：
   `-e "package.path='<lua根>/?.lua;<lua根>/tests/?.lua;'..package.path" -e "dofile('<测试>')"`；
3. 断言退出码 0 且 stdout 含 `PASS`；
4. 静态门：模块不得 require 第三方（仅 `qax.lua` 可 require 本库模块）、禁 `SetText(`、
   `OnInit` 内禁 `InstantiateClientUIControl`、日志锚点 `[qax]`、测试文件含 `assert` 与 `PASS`；
5. 对每个模块做 `loadfile` 语法编译（不执行）。

验收分三层，不混用：

| 层 | 证据 | 能证明什么 |
| --- | --- | --- |
| 结构 | Node/Lua 用例 + 静态门 | 模块契约、错误路径、无禁用 API |
| 生成 | `lua-check.json` / bundle 编译 | 生成物语法与 API 白名单 |
| 真机 | 客户端日志 `[qax] … ok=1` + 控件可见/交互 | 真实行为；FD 票才可标 verified |

### 8.1 真机 smoke 结果（2026-12-04 16:03，GF验收01）

测试床：容器节点 1073742503 ← qax-smoke（60KB）/ hud（64KB 生成物）；文本框 probe_text、
图片 smoke_bar。日志 `2026-12-04_16-03-08_3607_110170759.gia`（16,164B，sha256 `4564375d…`）。

- **通过**：生命周期六相位；`bind.child/find/param/by_prefab/runtime_id/by_id`；
  `ui.set_text/get_text/set_visible/set_active`；`tween.play/sequence`（回调实跑）；
  `input.on_key`；`signal.on_server/send`；`audio.play`；`ui.fill(image)`（SetFill* 真机可用）。
- **脚本变量闭环**：宿主写入的 f7/f8（`probe_text=1073742504`）被真机 `GetParam` 读到（`bind.param ok=1`）。
- **64KB 生成物**：hud.lua 加载并跑完生命周期；14 个 demo 控件名未命中（预期），key/score_changed 注册成功。
- **可读失败**：`ui.fill` 在文本框上返回 `control has no SetFillHorizontal`（预期）；
  文本框没有 `AddCursorEventListener`（光标事件属 CursorEventArea，边界记录）。
- **注意**：文本框在设计里没有位置（`geometry` 无 position）时真机看不到文字 —— 可以先给控件设
  `--position/--size`（GIL，需重载地图），或在脚本里改 `control.anchoredPositionX/Y`（Lua-only，试玩不用重载）。
- **热更边界**：只改 Lua 源码（f50 f5 / external_lua_file / Temp）→ 试玩不需要重载；
  改 GIL 结构（控件位置、挂载、脚本变量）→ 需要重载地图（编辑器内存不感知盘外写入）。
- client-* 的 `--text/--color/--font-size` 宿主 CLI 当前 fail-closed（文本由容器模板定义）。

## 9. 开放问题（M4.1–M4.2）

1. ~~首批真机验证先做哪批 API~~ → 2026-12-04 smoke 已覆盖八模块（见 §8.1）；剩光标事件正向路径（CursorEventArea）未测。
2. 生成器内联脚本与 QAX 模块是否最终合并成同一形态（当前 C/B 两条路）？
3. 模板实例化（`InstantiateClientUIControl`）的真机差分何时能补？
4. 需要跟随 qxqy 命名，还是坚持官方 API 的 snake_case 薄封装？
5. 真机验证节奏：每次改动都上真机，还是模拟器回归 + 关键节点真机？
6. `GetClientUIRoots` 在本图返回 0，是否存在其他稳定根入口需要另开 FD？
7. 脚本变量多变量的 f7/f8 排列（f7,f7,f8,f8 或 f7,f8,f7,f8）还没有编辑器样本，
   需要一次「给同一脚本加第二个客户端控件ID变量并保存」的最小差分。
8. ~~64KB 上限~~ → hud.lua（64,202B）真机可加载运行；更大体积仍未测。
9. 文本可见性：真机 smoke 里 `control.text` 读写成功但画面曾看不到文字，根因是控件无位置；
   已修正，待复核。client-* 控件的文本/字号/颜色需要容器模板侧编辑（宿主 CLI fail-closed）。

## 10. 来源

- `qianxing/lua/CONTRACT.md`（Lead，v1）
- `qianxing/knowledge/client-api.json`（官方 API 解析，revision 2）
- `qianxing/lua/diffs/FD-0001.json`（真机差分票）
- `docs/QIANXING-ASSEMBLY.md` §5、`project/decisions/ADR-0004-assembly-and-lua-runtime.md`
- 官方文档：`mhtakr07vej4` / `mhbgxf0nynww`

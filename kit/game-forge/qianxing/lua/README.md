# QAX Lua 运行时（qianxing/lua）

千星奇域客户端 Lua 的**官方 API 薄封装**：每个函数只映射 `client-api.json` 里已有的官方方法/字段，
不引入框架语义，不凭记忆造 API。本目录是 M4.1 骨架；结构层可在本机 Lua 5.3 跑，真机行为另以 FD 票为准。

- 唯一契约：[CONTRACT.md](CONTRACT.md)（Lead 所有）
- 官方锚：客户端控件 API `mhtakr07vej4` · 客户端控件/脚本教程 `mhbgxf0nynww`
- 机器可读面：[../knowledge/client-api.json](../knowledge/client-api.json)
- 真机差分：[diffs/FD-0001.json](diffs/FD-0001.json)（GetParam / control.id / Roots 0）

## 1. 文件地图

| 文件 | 角色 | 所有权 |
| --- | --- | --- |
| `CONTRACT.md` | 唯一契约（模块 API/写域/硬约束） | Lead |
| `qax.lua` | 可选 require 入口；把 8 模块装配成 `QAX` 表 | Lead |
| `diag.lua` | 日志、错误、计数器、采样 | core |
| `boot.lua` | 生命周期相位机、实例化守卫、错误边界 | core |
| `bind.lua` | 控件解析（FD-0001 内建） | core |
| `ui.lua` | 文本/可见/图片/填充/网格 | ui |
| `tween.lua` | Tween / TweenSequence / 缓动 | ui |
| `input.lua` | 光标/按键监听 | ui |
| `signal.lua` | 客户端→服务器信号、服务器→客户端监听 | signal |
| `audio.lua` | 2D 音效 + 节流 | signal |
| `tests/mock.lua` | 共享桩（`game`/`script`/`Enum`） | Lead |
| `tests/*_test.lua` | 每模块 ≥2 条；成功打印 `PASS <name>` | 模块负责人 |
| `build.mjs` | 单 bundle / inline 打包器 | harness |
| `../../test/qianxing-lua.test.js` | Node 测试 + 静态门 | harness |
| `../../test/qianxing-lua-generate.test.js` | 生成脚本 ↔ QAX/FD-0001 回归（Lua mock 执行） | Lead |
| `tests/fixtures/*.lua` | 生成脚本 fixture runner（非自动套件） | Lead |
| `../../docs/QIANXING-LUA.md` | 用法/相位/失败语义/限制 | harness |

## 2. 运行时形态：C 内联为主，B 单 bundle 可选

### C · 生成期内联（主路径）

`qianxing/generate/lua.mjs` 按 UI 面板生成**一份完整 Lua 脚本**：内联 `build.mjs --mode inline`
产出的 8 模块 QAX 运行时 + `SPEC` 控件解析表 + 生命周期函数。生成物不依赖 `require`、
也不需要脚本映射；控件解析遵守 FD-0001（`script.object` → GetChild/FindChild → prefabIndex 回退）。
宿主把它登记进地图脚本表（f50）并挂到客户端控件容器即可。

~~~bash
node bin/forge.mjs qianxing build <game-dir>
# 产物：<out>/lua/<panel>.lua + client-ui/script-commands.json
gsts assets:scripts register --name <script> --path lua/<panel>.lua --write --yes
gsts assets:scripts mount --host <容器节点GUID> --script <脚本GUID> --write --yes
~~~

这是当前**默认部署形态**：零额外映射，不存在“某个模块没上传”的半套运行时。

### B · 单 bundle（可选）

`build.mjs` 把 8 个模块合成一份独立 chunk，导出 `QAX` 表；适合手写脚本或确实需要模块 API 的场景：

~~~bash
node qianxing/lua/build.mjs --check                 # 先看 8 个模块是否就绪（missing => exit 1）
node qianxing/lua/build.mjs > qax.bundle.lua        # 默认 stdout，IIFE + 内部工厂表
node qianxing/lua/build.mjs --mode inline --out build/qax.inline.lua
~~~

- `bundle`：`local QAX = (function() ... end)()`，内部伪 `require` 只解析本库 8 个模块；chunk 末尾 `return QAX`。
- `inline`：模块工厂平铺 + 直接实例化，不含 `require` 调用，适合内联进已有脚本；
  生成器的 C 形态就复用这份源（`inlineRuntime({ withReturn: false })`，不带尾部 `return QAX`）。
- 不再依赖宿主 `require`；每个模块仍是 `local M = {} ... return M` 形态。
- 入口装配与 `qax.lua` 一致：`bind`/`signal` 注入全局 `script`，`audio` 注入 `os.clock`。
- **不会**自动写 `qax.lua`（Lead 所有）；`--out` 指向它会被拒绝（除非显式 `--force`）。
- 模块未全部就绪时构建失败并列出 `missing/empty`，**不产出半截 bundle**。

### 可选 · require 入口

`qax.lua` 是 require 形态的参考入口：

~~~lua
local QAX = require("qax")
QAX.ui.set_text(control, "42")
~~~

使用它需要每个模块都在客户端脚本资源管理器里建立脚本映射，且 `package.path`/映射路径一致；
官方只打包已建立映射的 `.lua`，且 **require 不会触发 `OnInit`/`OnStart`**（`mhbgxf0nynww`）。
因此 require 形态适合库/工具，不替代 C 内联的部署主路径。

## 3. 快速用法

~~~lua
-- 前提：QAX 已由 bundle 注入（或 require("qax")）。
local diag = QAX.diag
local boot = QAX.boot
local bind = QAX.bind

local function OnInit()
  boot.enter("OnInit")
  -- 真机：OnInit 里不要 InstantiateClientUIControl；用 can_instantiate() 判断。
  if boot.can_instantiate() then
    -- 模板实例化仍待真机差分（pending-template-diff），M4.1 不假装可用。
  end
end

local function OnStart()
  boot.enter("OnStart")
  local score = bind.resolve("hud_score", { path = "HUD/Score" })
  if score == nil then return end
  QAX.ui.set_text(score, "0")
  QAX.tween.play(score, { localScaleX = 1.15, localScaleY = 1.15 }, 0.15, "OutBack", {
    on_complete = function() diag.log("hud", "pop", true) end,
  })
end
~~~

失败语义：所有外部调用 `pcall`，失败返回 `nil, err` 或 `false, err`，并写一条
`[qax] module=<mod> op=<op> ok=0 err=<...>`；不会把 nil 静默当成功。

## 4. API 映射表（代码 ↔ 官方 API ↔ docId）

> 以 `qianxing/lua/*.lua` 的实际实现为准；官方名以 `client-api.json` 为准。下表只列公开函数。
> `docId` 均为 `mhtakr07vej4`（客户端控件 API），另有 `mhbgxf0nynww`（教程）时单列。

### 4.1 diag

| 模块函数 | 官方 API / 依据 | docId |
| --- | --- | --- |
| `diag.log(module, op, ok, extra?)` | `print(...)`（默认 sink；统一 `[qax] module=… op=… ok=1` 锚点） | `mhtakr07vej4` §3.(2) |
| `diag.err(module, op, err)` | `printerr(...)`（默认 error_sink） | `mhtakr07vej4` §3.(2) |
| `diag.try(module, op, fn)` | Lua `pcall` + 成功/失败日志 | Lua 5.3 |
| `diag.count(key, delta?)` / `get(key)` / `sample(key, value, max?)` | 纯 Lua 计数器/环形采样，不改官方状态 | — |

### 4.2 boot

| 模块函数 | 官方 API / 依据 | docId |
| --- | --- | --- |
| `boot.enter(phase)` / `phase()` / `is(phase)` | 生命周期 `OnInit / OnStart / OnEnable / OnDisable / OnUpdate / OnLevelUpdate / OnDestroy` | `mhtakr07vej4` §1 |
| `boot.can_instantiate()` | 仅 `OnStart / OnUpdate / OnLevelUpdate` 允许实例化；`OnInit` 返回 **false** | `mhbgxf0nynww` |
| `boot.guard(op, fn)` | `diag.try`（pcall + 可读 err） | Lua 5.3 |

### 4.3 bind（FD-0001 内建）

| 模块函数 | 官方 API / 字段 | docId |
| --- | --- | --- |
| `bind.child(name)` | `script.object:GetChild(name)` | `mhtakr07vej4` · Script / ClientUIBaseControl |
| `bind.find(path)` | `script.object:FindChild("a/b")` | 同上 |
| `bind.children()` | `script.object:GetChildren()`；失败回 `{}` | 同上 |
| `bind.param(key)` | `script:GetParam(key)` → **prefabIndex**（不是运行时 ID） | `mhtakr07vej4`；FD-0001 |
| `bind.runtime_id(control)` | `control.id`（小写字段；`Id/controlId/ControlId` 真机 nil） | `mhtakr07vej4` §13.(1)；FD-0001 |
| `bind.by_prefab(idx, root?)` | 深度优先遍历，匹配 `c.prefabIndex == idx`；`visited` 防环，深度 64 | `mhtakr07vej4`；FD-0001 |
| `bind.by_id(id)` | `game.GetClientUIControl(id)`（只接受 `control.id`） | `mhtakr07vej4`；FD-0001 |
| `bind.resolve(key, opts?)` | `opts.name/path` 优先；否则 `GetParam` → `by_prefab` | `mhtakr07vej4`；FD-0001 |
| `bind.clear()` | 清本模块缓存（命中前判 `alive ~= false`） | — |

### 4.4 ui

| 模块函数 | 官方 API / 字段 | docId |
| --- | --- | --- |
| `ui.set_text(control, text)` | `control.text = tostring(text)`（官方无 `SetText`） | `mhtakr07vej4` · ClientUITextBoxControl |
| `ui.get_text(control)` | 读 `control.text` | 同上 |
| `ui.set_visible(control, visible)` | `control:SetVisible(bool)` | `mhtakr07vej4` · ClientUIBaseControl |
| `ui.set_active(control, active)` | `control:SetActive(bool)` | 同上 |
| `ui.set_image(control, source, imageId)` | `control:SetImage(Enum.ImageSource, id)` | `mhtakr07vej4` §11.(17) |
| `ui.fill(control, mode, amount, dir?)` | 对应 `SetFillHorizontal/Vertical/Radial90/Radial180/Radial360`；amount 钳 0..1 | `mhtakr07vej4` §11.(18)–(22) |
| `ui.grid_refresh(control, count, cb)` | `control:RefreshItems(count, cb)`；回调 `(item, index)` | `mhtakr07vej4` · ClientUIGridScrollerControl |

`ui.fill` 的 `mode` / 方法 / 方向枚举：

| mode | 官方方法 | 方向枚举（默认） |
| --- | --- | --- |
| `h` | `SetFillHorizontal(dir, amount)` | `Enum.ImageFillHorizontalType`（`Left`） |
| `v` | `SetFillVertical(dir, amount)` | `Enum.ImageFillVerticalType`（`Top`） |
| `r90` | `SetFillRadial90(dir, amount)` | `Enum.ImageFillRadial90Type`（`BottomLeft`） |
| `r180` | `SetFillRadial180(dir, amount)` | `Enum.ImageFillRadialType`（`Bottom`） |
| `r360` | `SetFillRadial360(dir, amount)` | `Enum.ImageFillRadialType`（`Bottom`） |

### 4.5 tween

| 模块函数 | 官方 API / 字段 | docId |
| --- | --- | --- |
| `tween.play(control, fields, duration, easeName?, opts?)` | `game.Tween(control, fields, duration)` + `SetEase` / `SetRelative` / `SetLoops` / `SetOnComplete` / `Play` | `mhtakr07vej4` §6.(3)、Tween |
| `tween.sequence()` | `game.TweenSequence()` + `SetOnComplete` | 同上 |
| `tween.cancel(node, complete?)` | `Tween/TweenSequence:Kill(complete and true or false)` | 同上 |
| `tween.cancel_all()` | 遍历本模块创建的实例逐个 `Kill(false)` | 同上 |
| `tween.ease(name)` | `Enum.EaseType[name]`（31 种，未知名回 nil） | `mhtakr07vej4` §11.(1) |

`opts`：`relative`（`SetRelative`）、`loops`（整数，`SetLoops`）、`on_complete`（`SetOnComplete`，完成后移出跟踪表）。
`fields` 只放官方 Tweenable 字段；`text/active/visible/fillType` 不是可补间字段。

### 4.6 input

| 模块函数 | 官方 API | docId |
| --- | --- | --- |
| `input.on_cursor(control, eventName, cb)` | `AddCursorEventListener(Enum.CursorEventType, cb)` | `mhtakr07vej4` §18.(2) |
| `input.off_cursor(control, eventName, cb?)` | 有 `cb` → `RemoveCursorEventListener`；无 `cb` → `RemoveCursorEventListeners(event)` | 同上 |
| `input.off_all_cursor(control)` | `RemoveAllCursorEventListeners()` | 同上 |
| `input.on_key(control, eventName, cb)` | `AddKeyEventListener(Enum.KeyEventType, cb)` | `mhtakr07vej4` §13.(5) |
| `input.off_key(control, eventName, cb?)` | `RemoveKeyEventListener` / `RemoveKeyEventListeners(event)` | 同上 |
| `input.off_all_key(control)` | `RemoveAllKeyEventListeners()` | 同上 |
| `input.clear()` | 移除本模块记录的全部监听 | — |

光标事件前置条件（官方）：容器 `showCursor = true`、接收控件 `raycastTarget = true`；按键回调返回 `true` 表示已处理。

### 4.7 signal

| 模块函数 | 官方 API | docId |
| --- | --- | --- |
| `signal.send(name, params)` | `game.ServerSignal(name)` + `AddInt/AddFloat/AddString/AddBool/AddVector3/AddGuid/AddEntity/AddPrefabId/AddConfigId` + `SendSignal()` | `mhtakr07vej4` · ServerSignal；`mhbgxf0nynww` |
| `signal.on_server(name, cb)` | `script:RegisterServerSignalHandler(name, cb)` | 同上 |
| `signal.off_server(name)` | `script:UnregisterServerSignalHandler(name)` | 同上 |
| `signal.clear()` | 注销本模块注册过的全部监听 | 同上 |

`params = { {type="int", value=1}, ... }`；type 只接受上表 `Add*` 对应值。先校验全部参数，未知 type/缺 value
**不创建 ServerSignal、不发送半截信号**。

### 4.8 audio

| 模块函数 | 官方 API | docId |
| --- | --- | --- |
| `audio.play(audioId, opts?)` | `game.PlayAudio2D(audioId)` → 实例 id；`opts.throttle_ms` 为同 id 节流窗口 | `mhtakr07vej4` §6.(4) |
| `audio.stop(instance)` | `game.StopAudio(instance)` | 同上 |
| `audio.is_alive(instance)` | `game.IsAudioAlive(instance)` | 同上 |
| `audio.stop_all()` | 遍历本模块跟踪的实例逐个 `StopAudio` | 同上 |

### 4.9 实现语义细节（取舍）

- `diag.get(key)` 对未知键返回 `0`；`diag.sample` 默认 `cap=10`，满了以后 `count` 固定为 10（新样本覆盖最旧）。
- `bind.by_prefab` 从根开始匹配（根节点也参与），深度 64 的节点可以命中但不再向下展开；缓存命中不会重复打 `ok=1`（只有首次解析打）。
- `boot.enter(phase)` 成功返回 `true`；未知相位返回 `nil, err`。`boot.can_instantiate()` 在 `OnInit/OnEnable` 返回 **false**（不是 nil）。
- `ui.fill` 缺省方向：`r90=BottomLeft`、`r180/r360=Bottom`；**真机渲染未验**（当前测试对 r90 显式传 `dir`）。填充只走 `SetFill*` 一次性方法，不散写 `fillType`/`fillAmount`。
- `audio` 的节流用注入的 `clock`（默认 `os.clock`）。`os.clock` 是 CPU 时间，待机/低帧时窗口会偏长；**真机未验**，需要时注入墙钟。
- `tween.play` 通过 `SetOnComplete` 安装“完成即脱表”的包装；调用方若在之后自行覆盖 `SetOnComplete`，完成时不再自动脱表（`cancel_all` 兜底）。
- `ui.grid_refresh` 对同一控件的回调内重入会拒绝（`nil, "reentrant ..."`）；`input.clear()` 遇到已销毁控件会返回 `nil, err`（`OnDestroy` 调用方要容忍，必要时 pcall/判错后继续）。
- FD-0001 与 `pending-template-diff` 的表述保持第 6 节不变。

## 5. 部署与测试命令

### 5.1 测试（本机 Lua 5.3）

~~~bash
# 全量：Lua 用例 + 静态门（require 边界 / SetText / OnInit 实例化 / [qax] 锚点 / 测试文件质量）
node --test test/qianxing-lua.test.js

# 覆盖解释器路径（默认 E:/tools/lua53/lua5.3.exe）
QIANXING_LUA=/path/to/lua5.3 node --test test/qianxing-lua.test.js
~~~

测试运行器逐个 spawn `lua5.3`，参数为 `-e` 设置
`qianxing/lua/?.lua;qianxing/lua/tests/?.lua`，再 `-e dofile(<测试文件>)`；
断言退出码 0 且 stdout 至少一条 `PASS <name>`（契约 §11）。解释器缺失时 skip 并打印原因；
`tests/` 没有 `*_test.lua` 时同样 skip，不伪造通过。静态门失败或任一 Lua 用例失败时 Node 退出码为 1。

手动单跑：

~~~bash
E:/tools/lua53/lua5.3.exe \
  -e "package.path='qianxing/lua/?.lua;qianxing/lua/tests/?.lua;'..package.path" \
  qianxing/lua/tests/diag_test.lua
~~~

### 5.2 打包

~~~bash
node qianxing/lua/build.mjs --check                         # ok/missing/empty + entry 状态
node qianxing/lua/build.mjs --mode bundle > qax.bundle.lua
node qianxing/lua/build.mjs --mode inline --out build/qax.inline.lua
~~~

### 5.3 进地图（脚本三同步）

无论 C 内联还是 B bundle，客户端脚本都要满足**三同步**：

1. `root50` 内联（脚本内容进地图）；
2. `external_lua_file`（外部 Lua 文件字节）；
3. Temp 存档（Save=Temp）。

缺一不生效。流程：

~~~bash
# C：生成并登记每个面板脚本
node bin/forge.mjs qianxing build <game-dir>
gsts assets:scripts register --name <script> --path lua/<panel>.lua --write --yes
gsts assets:scripts mount --host <容器节点GUID> --script <脚本GUID> --write --yes

# B：bundle 是自包含单文件，登记/挂载一次即可（不要写进 qax.lua）
node qianxing/lua/build.mjs --out build/qax.bundle.lua
gsts assets:scripts register --name qax_bundle --path build/qax.bundle.lua --write --yes
gsts assets:scripts mount --host <容器节点GUID> --script <脚本GUID> --write --yes
~~~

编辑器往返后重查 `external_lua_file` 字节数与挂载记录；容器 `active` 且 `visible` 时脚本才运行。

## 6. 已知限制

1. **`GetParam` 返回 prefabIndex，不是运行时 ID**（FD-0001）。`bind.param` 只把它当模板索引；
   `bind.by_id` 只接受 `control.id`。把两者混用会拿到 nil。
2. **`control.id` 是小写字段**；`Id`/`controlId`/`ControlId` 真机均为 nil。运行时 ID 只来自 `control.id`。
3. **`game.GetClientUIControl` 只接受 `control.id`**；传 prefabIndex 返回 nil。静态控件走
   `script.object:GetChild/FindChild`，只有索引时用 `bind.by_prefab` 遍历 `prefabIndex`。
4. **`GetClientUIRoots()` / `PrintClientUITree()` 对本图布局容器返回 0**，不是子树探针；不要拿它枚举控件。
5. **模板实例化（`InstantiateClientUIControl`）尚未真机验证**（`pending-template-diff`）；
   `boot.can_instantiate()` 只放行 `OnStart/OnUpdate/OnLevelUpdate`，M4.1 不假装通过。
6. **填充必须先定方向再定进度**：用 `ui.fill` 的 `SetFill*` 一次性方法；手写 `fillType` 后再写 `fillAmount`
   可能整图照画（`client-api.json` pitfalls `fill-order`）。
7. **Lua 5.3 裁剪环境**：`io.*`、`coroutine.*`、`string.dump` 不可用；`os.*` 仅 `time/date/clock/difftime`；
   `debug.*` 仅 `traceback`。不要引入第三方库。
8. **require 形态有映射成本**：只有建立脚本映射的 `.lua` 才会打包；`require` 不会触发生命周期。
   需要“开箱即用”时用 C 内联或 B 单 bundle。
9. **B bundle 与 C 生成器是两条入口**：生成器内联的运行时源与 `build.mjs` 相同，但两者仍是
   独立脚本；同一容器不要同时挂 C 面板脚本和 B bundle（两套 QAX 实例与生命周期）。
10. **本地测试 ≠ 真机通过**：mock 只验证结构/相位/错误路径；真机日志、控件可见性、模板实例化仍需 FD 票与真机读数。
11. **容器前置条件**：客户端控件容器必须激活且可见，控件才显示、脚本才运行；`active` 默认为 false。
12. **日志节律**：模块只在单次 op 打日志；逐帧逻辑由调用方控制，不要在 `OnUpdate` 每帧 `diag.log`。

## 7. FD-0001

| 项 | 内容 |
| --- | --- |
| 票 | [diffs/FD-0001.json](diffs/FD-0001.json) |
| 现状 | 生成器/运行时曾假设 `GetParam` 返回运行时 ID，直接喂 `GetClientUIControl` |
| 真机期望 | `GetParam` = prefabIndex；运行时 ID = 小写 `control.id`；`GetClientUIControl` 只吃 `control.id` |
| 定案 | `bind`：`name/path → GetChild/FindChild`；`prefabIndex → by_prefab`；运行时 id = `control.id`；`GetParam` 只当模板索引 |
| 状态 | `device-confirmed`（结构层已内建；真机回归仍需挂到验证清单） |

详见 [docs/QIANXING-LUA.md](../../docs/QIANXING-LUA.md)。

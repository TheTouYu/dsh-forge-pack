# QAX Lua runtime · M4.1/M4.2 contract (Lead-owned v2)

本文件是队友并行工作的唯一契约。先读它和 `tests/mock.lua`，再动笔。
官方锚：`mhtakr07vej4`（客户端控件 API）、`mhbgxf0nynww`（客户端控件和客户端脚本）。
机器可读面：`qianxing/knowledge/client-api.json`。**不许凭记忆发明 API 名。**

## 0. 写域（越界即返工）
- Lead：`CONTRACT.md`、`tests/mock.lua`、`qax.lua`、`diffs/**`、集成/提交。
- 队友 A（core）：`diag.lua`、`boot.lua`、`bind.lua`、`tests/diag_test.lua`、`tests/boot_test.lua`、`tests/bind_test.lua`。
- 队友 B（ui）：`ui.lua`、`tween.lua`、`input.lua`、`tests/ui_test.lua`、`tests/tween_test.lua`、`tests/input_test.lua`。
- 队友 C（signal）：`signal.lua`、`audio.lua`、`tests/signal_test.lua`、`tests/audio_test.lua`。
- 队友 D（harness）：`test/qianxing-lua.test.js`、`build.mjs`、`README.md`、`docs/QIANXING-LUA.md`。
- 不要改别人文件；不要 git commit；不要写 memo。
- M4.2（生成器衔接）由 Lead 集成：`generate/lua.mjs`、`generate/clientui.mjs`、`lua/build.mjs`、
  `lua/tests/mock.lua`、`test/qianxing-lua-generate.test.js` 与 fixtures；运行时模块仍按上表写域。

## 1. 模块形态（硬约束）
每个模块：

```lua
local M = {}
function M.new(deps)
  -- deps.diag 必需（diag 自己除外）；bind 还需 deps.script
  local api = {}
  -- ...
  return api
end
return M
```

- 模块之间**不 require**；只通过 deps 注入的 table 交互，不做继承。
- 只用全局 `game` / `script` / `Enum` / `print` / `printerr`；不读环境/文件/网络。
- 外部调用一律 `pcall`；失败回 `nil, err` 或 `false, err`，并 `diag.err`。
- 禁止：`SetText`（文本是字段 `control.text`）、`fillType` 后再写 `fillAmount` 的散写（用 `SetFill*` 一次性方法）、`control.Id` 大写（真机 nil）、把 `GetParam` 当运行时 ID。
- 日志锚点：`[qax] module=<mod> op=<op> ok=1`，失败 `ok=0 err=<...>`。

## 2. FD-0001（真机已确认，必须内建）
- `script:GetParam(key)` 返回 **prefabIndex**（编辑器索引），不是运行时 ID。
- 运行时 ID 是 **`control.id`（小写）**；`Id`/`controlId`/`ControlId` 真机为 nil。
- `game.GetClientUIControl(controlId)` 只接受 `control.id`；传 prefabIndex 返回 nil。
- 静态控件用 `script.object:GetChild(name)` 或 `FindChild(path)`；只有索引时遍历子树匹配 `c.prefabIndex == idx`。
- `GetClientUIRoots()`/`PrintClientUITree()` 对本图布局容器返回 0，**不是**子树探针。
- 生成器与运行时同一套规则（见 §13）：名字/路径优先，索引只用于 prefabIndex 子树遍历。
- 模板实例化（`InstantiateClientUIControl`）尚未真机验证，M4.1 只留显式 API 注释 `pending-template-diff`，不假装通过。

## 3. diag API
```lua
local d = require("diag").new({ sink = print, error_sink = printerr, tag = "[qax]", enabled = true })
d.log(module, op, ok, extra?)   -- ok 转 1/0；extra 原样追加在末尾
d.err(module, op, err)          -- ok=0 err=...
d.try(module, op, fn)           -- pcall；成功 log ok=1，失败 err；返回 ok, result
d.count(key, delta?)            -- 计数器，返回新值
d.get(key)                      -- 读计数器
d.sample(key, value, max?)      -- 采样环形表，返回当前样本数
```

## 4. boot API
```lua
local b = require("boot").new({ diag = d })
b.enter(phase)      -- load/OnInit/OnEnable/OnStart/OnUpdate/OnLevelUpdate/OnDisable/OnDestroy
b.phase()           -- 当前相位字符串
b.is(phase)         -- boolean
b.can_instantiate() -- 仅 OnStart/OnUpdate/OnLevelUpdate 为 true；OnInit/OnEnable 为 false
b.guard(op, fn)     -- pcall + d.err；返回 ok, result
```

## 5. bind API（FD-0001）
```lua
local b = require("bind").new({ diag = d, script = s })
b.child(name)                 -- script.object:GetChild；nil + err
b.find(path)                  -- FindChild("a/b")
b.children()                  -- GetChildren；失败返回 {}
b.param(key)                  -- script:GetParam；nil + err（缺变量）
b.by_prefab(idx, root?)       -- 深度优先遍历，匹配 c.prefabIndex == idx；visited 防环，max depth 64
b.runtime_id(control)         -- control.id（小写）
b.by_id(id)                   -- game.GetClientUIControl(id)
b.resolve(key, opts?)         -- opts.name/path 优先；否则 param(key) -> by_prefab
b.clear()                     -- 清缓存
```
缓存命中前判 `alive ~= false`。

## 6. ui API
```lua
local u = require("ui").new({ diag = d })
u.set_text(control, text)                  -- control.text = tostring(text)
u.get_text(control)                        -- control.text
u.set_visible(control, visible)            -- control:SetVisible(bool)
u.set_active(control, active)              -- control:SetActive(bool)
u.set_image(control, source, imageId)      -- control:SetImage(Enum.ImageSource, id)
u.fill(control, mode, amount, dir?)        -- mode h/v/r90/r180/r360；调 SetFill* 一次性方法；amount 钳 0..1
u.grid_refresh(control, count, cb)         -- control:RefreshItems(count, cb)
```

## 7. tween API
```lua
local t = require("tween").new({ diag = d })
t.play(control, fields, duration, easeName, opts?) -- game.Tween；Enum.EaseType[easeName]；opts.relative/loops；返回 tween
t.sequence()                       -- game.TweenSequence()
t.cancel(tweenOrSeq, complete?)    -- Kill(complete and true or false)；从跟踪表移除
t.cancel_all()
t.ease(name)                       -- Enum.EaseType[name]；未知返回 nil
```

## 8. input API
```lua
local i = require("input").new({ diag = d })
i.on_cursor(control, eventName, cb)     -- AddCursorEventListener(Enum.CursorEventType[...], cb)
i.off_cursor(control, eventName, cb?)   -- 有 cb 用 RemoveCursorEventListener（同一引用）；无 cb 用 RemoveCursorEventListeners(event)
i.off_all_cursor(control)               -- RemoveAllCursorEventListeners
i.on_key(control, eventName, cb)        -- AddKeyEventListener(Enum.KeyEventType[...], cb)
i.off_key(control, eventName, cb?)
i.off_all_key(control)
i.clear()
```

## 9. signal API
```lua
local s = require("signal").new({ diag = d, script = script })
s.send(name, params)     -- params = { {type="int", value=1}, ... }；types: int/float/string/bool/vector3/guid/entity/prefab_id/config_id
s.on_server(name, cb)    -- script:RegisterServerSignalHandler
s.off_server(name)       -- script:UnregisterServerSignalHandler
s.clear()
```
`Add*` 返回 nil，不能链式；未知 type 直接失败，不发送半截信号。

## 10. audio API
```lua
local a = require("audio").new({ diag = d, clock = os.clock })
a.play(audioId, opts?)   -- opts.throttle_ms；game.PlayAudio2D；返回实例 id 或 nil
a.stop(instance)
a.is_alive(instance)
a.stop_all()
```

## 11. 测试约定
- 文件：`qianxing/lua/tests/<module>_test.lua`；每个模块 ≥2 条（正常 + 错误/相位）。
- 开头：
  ```lua
  local mock = require("mock")
  local diag = require("diag").new({ sink = function() end, error_sink = function() end })
  ```
- 用 `mock.install{ controls = {...}, script = mock.script{...} }` 设全局 `game/script/Enum`。
- 断言用 `assert`；成功打印 `PASS <name>`；退出码 0。
- 手动跑：
  ```bash
  E:/tools/lua53/lua5.3.exe -e "package.path='<lua根>/?.lua;<lua根>/tests/?.lua;'..package.path" qianxing/lua/tests/<m>_test.lua
  ```
- 语法门：`luac5.3 -p <file>`。

## 12. 质量门
- 每个公开函数 pcall + 可读 err；nil 不静默。
- 不做每帧 print；高频路径由调用方控制，模块只做单次 op 日志。
- 不引入第三方库；Lua 5.3 裁剪环境（无 io/coroutine/string.dump；os.time/date/clock/difftime 可用）。
- README 的 API 表必须与代码一致；不一致以代码为准并回写契约。

## 13. M4.2 生成器衔接（Lead 集成）

### 13.1 生成物形态（硬约束）
- 每个面板脚本 = `build.mjs` 的 inline 运行时（8 模块，默认不带尾部 `return QAX`）
  + `SPEC` 控件解析表 + 生命周期函数；`QAX` 是 chunk 级 local，不 require、不依赖脚本映射。
- 生成器不得再维护第二套 findControl/setText/setVisible/tweenTo/refreshGrid/sendSignal 实现；
  这些 helper 只做控件解析与 QAX 模块委托。
- set-fill 绑定统一走 `QAX.ui.fill(control, mode, amount, dir)`（SetFill* 一次性方法）；
  禁止生成 `control.fillType = ...` 字段写。静态门：`validateLua` 的 `lua-fill-oneshot`。
- 模块缺失时生成失败并列出缺口（`inlineRuntime` 抛错），不产出半截运行时。

### 13.2 FD-0001 解析顺序（生成物）
1. 根控件（脚本挂载容器）：`script.object`（`SPEC[key].self = true`）。
2. 直接子控件：`QAX.bind.child(编辑器控件名)`（`GetChild`）。
3. 更深层控件：`QAX.bind.find(层级路径)`（`FindChild`）。
4. 名字/路径未命中：蓝图字面量 `index` → `QAX.bind.by_prefab`；
   再回退脚本变量 `QAX.bind.param(key)`（`GetParam` = prefabIndex）→ `QAX.bind.by_prefab`。
- 禁止 `game.GetClientUIControl(GetParam/IDX/prefabIndex)`；运行时 ID 只来自 `control.id`。
- 静态门：`validateLua` 的 `lua-fd0001-runtime-id`（生成物 + 手写脚本共用）。

### 13.3 构建 API
- `build.mjs` 导出 `loadModules()`、`renderInline(modules, { withReturn })`、`inlineRuntime({ withReturn })`；
  CLI 行为不变（`--check` / `--mode bundle|inline` / `--out` / `--force`）。
- `generate/lua.mjs` 只经 `inlineRuntime` 取运行时源；不复制模块源码。

### 13.4 脚本变量（客户端控件ID）命令面
- `client-ui/script-commands.json`：`commands[].variables`（name=SPEC key/indexKey、controlId、prefabIndex 或 null）；
  蓝图已给数值的变量同时进 `register --var name=<prefabIndex>`。
- `variableCommands`：`assets:scripts variables set --name <脚本> --var <indexKey>=<prefabIndex>` 模板
  （编辑器分配的索引先 `assets:ui list --tree` 查，回填 `<prefabIndex>`）。
- 宿主 wire：f50 条目 f7/f8 两份（f3=3，f4.f102.f1=prefabIndex）；单变量写入与编辑器逐字节一致，
  多变量顺序待二次差分。

### 13.5 回归与可复现
- `test/qianxing-lua-generate.test.js`：生成 → 静态门 → Lua 5.3 + mock 执行
  （名字 / FindChild 路径 / 脚本变量回退 / 字面量索引回退，且 `GetClientUIControl` 调用数为 0）。
- fixtures：`qianxing/lua/tests/fixtures/generated_fd0001.lua`、`generated_demo_hud.lua`；
  它们不是 `*_test.lua`，由 Node 测试按需调用。
- 示例产物必须重生成：`node examples/qianxing/demo/build.mjs`（`out/` 可复现测试会逐文件比对）。

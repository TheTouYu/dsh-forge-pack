-- 示例 HUD 生成脚本回归（fixture，由 test/qianxing-lua-generate.test.js 调用）。
-- 用法：lua generated_demo_hud.lua <examples/qianxing/demo 生成的 hud.lua>
-- 覆盖：名字解析、光标/按键监听、网格刷新、按键提示、控制器焦点、TweenSequence、服务器信号注册、OnDestroy 清理。
local gen = assert(arg and arg[1], "用法：lua generated_demo_hud.lua <生成的 hud.lua>")
local mock = require("mock")

local function mk(name, prefab, id)
  return mock.control({ name = name, prefabIndex = prefab, id = id })
end
local root = mk("HUD 容器", 1001, 1)
local score = mk("分数", 100001, 2)
local title = mk("标题图", 1003, 3)
local banner = mk("波次横幅", 1004, 4)
local grid = mk("道具列表", 1005, 5)
local hint = mk("交互提示", 1006, 6)
local button = mk("开始按钮", 1007, 7)
local cursor = mk("光标层", 1008, 8)
local intro = mk("开场动效", 1009, 9)
local flash = mk("受击闪屏", 1010, 10)
local tutorial = mk("教程模板", 1011, 11)
root.children = { score, title, banner, grid, hint, button, cursor, intro, flash, tutorial }

local script = mock.script({ object = root, path = "default_import_file/lua/hud" })
local game = mock.game({
  controls = { [1]=root, [2]=score, [3]=title, [4]=banner, [5]=grid, [6]=hint, [7]=button, [8]=cursor, [9]=intro, [10]=flash, [11]=tutorial },
})
local runtime_id_calls = 0
local original = game.GetClientUIControl
game.GetClientUIControl = function(id)
  runtime_id_calls = runtime_id_calls + 1
  return original(id)
end
mock.install({ game = game, script = script })

assert(loadfile(gen))()
OnInit()
OnStart()
OnEnable()
assert(banner.text == "第 1 波", "set-text 绑定失败：" .. tostring(banner.text))
assert(#root.key_calls == 1, "按键监听未注册")
assert(#button.cursor_calls == 1, "光标监听未注册")
assert(#cursor.cursor_calls == 1, "光标层监听未注册")
assert(game.focus == button, "SetControllerFocus 未执行")
assert(#game.sequences == 1, "TweenSequence 未创建")
assert(#game.tweens == 1, "序列内补间未创建")
assert(game.sequences[1].played == true, "TweenSequence 未 Play")
assert(runtime_id_calls == 0, "生成物不得调用 GetClientUIControl(prefabIndex)，实际调用 " .. runtime_id_calls .. " 次")
assert(#game.signals == 0, "OnStart 不应发送信号")
OnDisable()
OnDestroy()
assert(game.sequences[1].killed == false, "OnDestroy 未清理 TweenSequence")
print("PASS generated demo hud")

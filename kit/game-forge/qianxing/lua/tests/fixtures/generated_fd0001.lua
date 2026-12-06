-- FD-0001 生成脚本回归（fixture，由 test/qianxing-lua-generate.test.js 调用）。
-- 用法：lua generated_fd0001.lua <生成的 lua 文件>
-- 场景：
--   1) 名字命中：script.object:GetChild("名字控件")
--   2) 名字未命中 → 脚本变量 fd_renamed=1003 → by_prefab 子树遍历
--   3) 深层控件 → FindChild("内层容器/深层文本")
--   4) 蓝图字面量索引 900002 → by_prefab（编辑器里控件名已改）
--   5) 全程不得调用 game.GetClientUIControl(prefabIndex)
local gen = assert(arg and arg[1], "用法：lua generated_fd0001.lua <生成的 lua 文件>")
local mock = require("mock")

local root = mock.control({ name = "FD 容器", prefabIndex = 1001, id = 1 })
local named = mock.control({ name = "名字控件", prefabIndex = 1002, id = 2 })
local renamed = mock.control({ name = "编辑器改名", prefabIndex = 1003, id = 3 })
local inner = mock.control({ name = "内层容器", prefabIndex = 1004, id = 4 })
local deep = mock.control({ name = "深层文本", prefabIndex = 1005, id = 5 })
local indexOnly = mock.control({ name = "编辑器改名2", prefabIndex = 900002, id = 6 })
inner.children = { deep }
root.children = { named, renamed, inner, indexOnly }

local script = mock.script({
  object = root,
  path = "default_import_file/lua/fd",
  params = { fd_renamed = 1003 },
})
local game = mock.game({
  controls = { [1] = root, [2] = named, [3] = renamed, [4] = inner, [5] = deep, [6] = indexOnly },
})
local runtime_id_calls = 0
local original = game.GetClientUIControl
game.GetClientUIControl = function(id)
  runtime_id_calls = runtime_id_calls + 1
  return original(id)
end
mock.install({ game = game, script = script })

assert(loadfile(gen))()
assert(type(OnInit) == "function", "缺少 OnInit")
assert(type(OnStart) == "function", "缺少 OnStart")
OnInit()
OnStart()
assert(named.text == "hello", "名字解析失败：" .. tostring(named.text))
assert(renamed.text == "fallback", "脚本变量→prefabIndex 回退失败：" .. tostring(renamed.text))
assert(deep.text == "deep", "FindChild 路径解析失败：" .. tostring(deep.text))
assert(indexOnly.visible == false, "字面量索引回退失败")
assert(runtime_id_calls == 0, "生成物不得调用 GetClientUIControl(prefabIndex)，实际调用 " .. runtime_id_calls .. " 次")
OnDestroy()
print("PASS generated fd0001")

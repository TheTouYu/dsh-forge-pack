-- qianxing/lua/tests/input_test.lua — input 模块：正常路径 + 错误路径（契约 §11）。
-- 覆盖：光标/按键注册与移除（同一回调引用）、Remove*EventListeners、RemoveAll、clear 精确移除、未知事件失败。
local mock = require("mock")
local diag = require("diag").new({ sink = function() end, error_sink = function() end })
local input = require("input")

-- 1) 正常：光标 Add/Remove（有 cb 精确移除，无 cb 清整个事件）。
do
  local c = mock.control({})
  mock.install({ controls = { c } })
  local api = input.new({ diag = diag })
  local cb1 = function() return true end
  local cb2 = function() return true end
  assert(api.on_cursor(c, "CursorClick", cb1) == true)
  assert(#c.cursor_calls == 1)
  assert(c.cursor_calls[1].ev == mock.Enum.CursorEventType.CursorClick)
  assert(c.cursor_calls[1].cb == cb1)
  assert(api.on_cursor(c, "CursorClick", cb2) == true)
  assert(#c.cursor_calls == 2)
  assert(api.off_cursor(c, "CursorClick", cb1) == true)
  assert(#c.cursor_calls == 1)
  assert(c.cursor_calls[1].cb == cb2)
  assert(api.off_cursor(c, "CursorClick") == true)
  assert(#c.cursor_calls == 0)
  print("PASS input.cursor_on_off")
end

-- 2) 正常：按键 Add/Remove。
do
  local c = mock.control({})
  mock.install({ controls = { c } })
  local api = input.new({ diag = diag })
  local cb = function() return true end
  assert(api.on_key(c, "MenuConfirmKey", cb) == true)
  assert(#c.key_calls == 1)
  assert(c.key_calls[1].ev == mock.Enum.KeyEventType.MenuConfirmKey)
  assert(c.key_calls[1].cb == cb)
  assert(api.on_key(c, "JumpKey", cb) == true)
  assert(#c.key_calls == 2)
  assert(api.off_key(c, "MenuConfirmKey", cb) == true)
  assert(#c.key_calls == 1)
  assert(c.key_calls[1].ev == mock.Enum.KeyEventType.JumpKey)
  assert(api.off_key(c, "JumpKey") == true)
  assert(#c.key_calls == 0)
  print("PASS input.key_on_off")
end

-- 3) 正常：off_all_* 清空该控件全部监听（只影响本控件）。
do
  local c = mock.control({ id = 1 })
  local other = mock.control({ id = 2 })
  mock.install({ controls = { c, other } })
  local api = input.new({ diag = diag })
  local cb = function() end
  api.on_cursor(c, "CursorDown", cb)
  api.on_cursor(c, "CursorUp", cb)
  api.on_cursor(other, "CursorClick", cb)
  api.on_key(c, "JumpKey", cb)
  api.on_key(c, "InteractKey", cb)
  assert(#c.cursor_calls == 2 and #c.key_calls == 2)
  assert(api.off_all_cursor(c) == true)
  assert(#c.cursor_calls == 0)
  assert(#other.cursor_calls == 1) -- 别的控件不受影响
  assert(#c.key_calls == 2)
  assert(api.off_all_key(c) == true)
  assert(#c.key_calls == 0)
  print("PASS input.off_all")
end

-- 4) 正常：clear 精确移除本模块注册的全部监听（跨控件），可重复调用。
do
  local c1 = mock.control({ id = 1 })
  local c2 = mock.control({ id = 2 })
  mock.install({ controls = { c1, c2 } })
  local api = input.new({ diag = diag })
  local cb = function() end
  api.on_cursor(c1, "CursorClick", cb)
  api.on_cursor(c2, "CursorEnter", cb)
  api.on_key(c1, "MenuConfirmKey", cb)
  assert(#c1.cursor_calls == 1 and #c2.cursor_calls == 1 and #c1.key_calls == 1)
  assert(api.clear() == true)
  assert(#c1.cursor_calls == 0 and #c2.cursor_calls == 0 and #c1.key_calls == 0)
  assert(api.clear() == true) -- 幂等
  print("PASS input.clear")
end

-- 5) 错误：未知事件/非法回调/缺控件全部在注册前拒绝，不留监听。
do
  local c = mock.control({})
  mock.install({ controls = { c } })
  local api = input.new({ diag = diag })
  local cb = function() end
  local ok, err = api.on_cursor(c, "CursorHover", cb)
  assert(ok == nil and type(err) == "string" and err:find("unknown CursorEventType") ~= nil)
  ok, err = api.on_key(c, "NotAKey", cb)
  assert(ok == nil and type(err) == "string" and err:find("unknown KeyEventType") ~= nil)
  ok, err = api.on_cursor(c, "CursorClick", nil)
  assert(ok == nil and type(err) == "string")
  ok, err = api.on_cursor(c, "CursorClick", "not-a-function")
  assert(ok == nil and type(err) == "string")
  ok, err = api.on_cursor(nil, "CursorClick", cb)
  assert(ok == nil and type(err) == "string")
  ok, err = api.on_key(nil, "JumpKey", cb)
  assert(ok == nil and type(err) == "string")
  ok, err = api.on_cursor(c, 123, cb)
  assert(ok == nil and type(err) == "string")
  ok, err = api.off_cursor(c, "CursorHover", cb)
  assert(ok == nil and type(err) == "string")
  ok, err = api.off_key(c, "CursorClick", cb)
  assert(ok == nil and type(err) == "string")
  ok, err = api.off_all_cursor(nil)
  assert(ok == nil and type(err) == "string")
  assert(#c.cursor_calls == 0 and #c.key_calls == 0)
  assert(not pcall(input.new, {}), "input.new without deps.diag must fail")
  print("PASS input.errors")
end

-- 6) 错误：Add 抛错时报出可读 err 且不记录；clear 遇到已销毁控件回 nil, err。
do
  local c = mock.control({})
  mock.install({ controls = { c } })
  local api = input.new({ diag = diag })
  local cb = function() end
  c.AddCursorEventListener = function() error("showCursor=false") end
  local ok, err = api.on_cursor(c, "CursorClick", cb)
  assert(ok == nil and type(err) == "string" and err:find("showCursor") ~= nil)

  local dead = mock.control({})
  mock.install({ controls = { dead } })
  local api2 = input.new({ diag = diag })
  assert(api2.on_cursor(dead, "CursorClick", cb) == true)
  dead.RemoveCursorEventListener = function() error("control destroyed") end
  ok, err = api2.clear()
  assert(ok == nil and type(err) == "string" and err:find("clear") ~= nil)
  print("PASS input.registration_errors")
end

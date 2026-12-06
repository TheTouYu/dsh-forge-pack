-- qianxing/lua/tests/ui_test.lua — ui 模块：正常路径 + 错误路径（契约 §11）。
-- 覆盖：text 字段读写（无 SetText）、visible/active、image、fill 一次性方法 + 钳制、grid RefreshItems。
local mock = require("mock")
local diag = require("diag").new({ sink = function() end, error_sink = function() end })
local ui = require("ui")

-- 1) 正常：文本走字段 control.text；数字 tostring 归一；get_text 读回。
do
  local c = mock.control({ text = "" })
  mock.install({ controls = { c } })
  local api = ui.new({ diag = diag })
  assert(api.set_text(c, "hello") == true)
  assert(c.text == "hello")
  assert(api.set_text(c, 42) == true)
  assert(c.text == "42")
  assert(api.get_text(c) == "42")
  print("PASS ui.text_field_roundtrip")
end

-- 2) 正常：可见/激活走 SetVisible/SetActive；图片走 SetImage(source, id)。
do
  local c = mock.control({})
  mock.install({ controls = { c } })
  local api = ui.new({ diag = diag })
  assert(api.set_visible(c, false) == true)
  assert(c.visible == false)
  assert(api.set_visible(c, true) == true)
  assert(c.visible == true)
  assert(api.set_active(c, false) == true)
  assert(c.active == false)
  assert(api.set_active(c, 1) == true) -- 真值归一为 boolean
  assert(c.active == true)
  assert(api.set_image(c, "ImageSource.Item", 123) == true)
  assert(c.image.source == "ImageSource.Item")
  assert(c.image.id == 123)
  print("PASS ui.visible_active_image")
end

-- 3) 正常：fill 五种 mode 都落到对应一次性方法；amount 钳 0..1；dir 缺省/显式。
do
  local c = mock.control({})
  mock.install({ controls = { c } })
  local api = ui.new({ diag = diag })
  assert(api.fill(c, "h", 0.5) == true)
  assert(c.fill_calls[1].mode == "h")
  assert(c.fill_calls[1].dir == mock.Enum.ImageFillHorizontalType.Left)
  assert(c.fill_calls[1].amount == 0.5)
  assert(api.fill(c, "v", 2, "Bottom") == true)
  assert(c.fill_calls[2].mode == "v")
  assert(c.fill_calls[2].dir == mock.Enum.ImageFillVerticalType.Bottom)
  assert(c.fill_calls[2].amount == 1)
  assert(api.fill(c, "r90", -3, "Top") == true)
  assert(c.fill_calls[3].mode == "r90")
  assert(c.fill_calls[3].amount == 0)
  assert(api.fill(c, "r180", 0.25) == true)
  assert(c.fill_calls[4].mode == "r180")
  assert(c.fill_calls[4].dir == mock.Enum.ImageFillRadialType.Bottom)
  assert(api.fill(c, "r360", 0.75, "Left") == true)
  assert(c.fill_calls[5].mode == "r360")
  assert(c.fill_calls[5].dir == mock.Enum.ImageFillRadialType.Left)
  assert(#c.fill_calls == 5)
  print("PASS ui.fill_modes")
end

-- 4) 错误：未知 mode / NaN / 未知 dir / 缺控件 / 非数字 amount 全部失败且不调用填充方法。
do
  local c = mock.control({})
  mock.install({ controls = { c } })
  local api = ui.new({ diag = diag })
  local ok, err = api.fill(c, "diag", 0.5)
  assert(ok == nil and type(err) == "string" and err:find("unknown fill mode") ~= nil)
  ok, err = api.fill(c, "h", 0 / 0)
  assert(ok == nil and type(err) == "string")
  ok, err = api.fill(c, "h", 0.5, "Nope")
  assert(ok == nil and type(err) == "string")
  ok, err = api.fill(nil, "h", 0.5)
  assert(ok == nil and type(err) == "string")
  ok, err = api.fill(c, "h", "half")
  assert(ok == nil and type(err) == "string")
  assert(#c.fill_calls == 0)
  print("PASS ui.fill_errors")
end

-- 5) 正常：grid 刷新用 RefreshItems(count, cb)，回调拿到 (item, index)。
do
  local c = mock.control({})
  mock.install({ controls = { c } })
  local api = ui.new({ diag = diag })
  local seen = {}
  assert(api.grid_refresh(c, 3, function(item, index)
    seen[#seen + 1] = { item = item, index = index }
  end) == true)
  assert(#c.grid_calls == 1)
  assert(c.grid_calls[1].count == 3)
  assert(type(c.grid_calls[1].cb) == "function")
  c.grid_calls[1].cb("item-1", 1)
  assert(seen[1].item == "item-1" and seen[1].index == 1)
  print("PASS ui.grid_refresh")
end

-- 6) 错误/边界：count 非法、缺回调、回调内重入、回调自身报错不打断刷新。
do
  local c = mock.control({})
  mock.install({ controls = { c } })
  local api = ui.new({ diag = diag })
  local ok, err = api.grid_refresh(c, -1, function() end)
  assert(ok == nil and type(err) == "string")
  ok, err = api.grid_refresh(c, 1.5, function() end)
  assert(ok == nil and type(err) == "string")
  ok, err = api.grid_refresh(c, 2, nil)
  assert(ok == nil and type(err) == "string")
  ok, err = api.grid_refresh(nil, 2, function() end)
  assert(ok == nil and type(err) == "string")
  assert(#c.grid_calls == 0)

  -- 回调在 RefreshItems 内同步触发时，回调里再调 grid_refresh 必须被拦（真机就是同步回调）。
  local sync = mock.control({})
  sync.RefreshItems = function(_, count, cb) cb("item", 1) end
  local inner_ok, inner_err
  assert(api.grid_refresh(sync, 2, function()
    inner_ok, inner_err = api.grid_refresh(sync, 1, function() end)
  end) == true)
  assert(inner_ok == nil and type(inner_err) == "string" and inner_err:find("reentrant") ~= nil)

  -- 回调自身报错被 pcall 吞掉，不向调用方抛错。
  local boom = mock.control({})
  boom.RefreshItems = function(_, count, cb) cb("item", 1) end
  assert(api.grid_refresh(boom, 1, function() error("boom") end) == true)
  print("PASS ui.grid_refresh_errors")
end

-- 7) 错误：缺控件 / 缺 text 字段 / 缺 diag 构造。
do
  mock.install({ controls = {} })
  local api = ui.new({ diag = diag })
  local ok, err = api.set_text(nil, "x")
  assert(ok == nil and type(err) == "string")
  ok, err = api.get_text(nil)
  assert(ok == nil and type(err) == "string")
  ok, err = api.get_text({})
  assert(ok == nil and type(err) == "string" and err:find("not a string") ~= nil)
  ok, err = api.set_visible(nil, true)
  assert(ok == nil and type(err) == "string")
  ok, err = api.set_image(nil, "ImageSource.Item", 1)
  assert(ok == nil and type(err) == "string")
  ok, err = api.set_image(mock.control({}), nil, 1)
  assert(ok == nil and type(err) == "string")
  assert(not pcall(ui.new, {}), "ui.new without deps.diag must fail")
  print("PASS ui.missing_input_errors")
end

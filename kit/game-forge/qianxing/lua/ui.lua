-- qianxing/lua/ui.lua — ClientUI 控件操作封装（M4.1，写域 B）。
-- 契约：CONTRACT.md §6；官方锚 mhtakr07vej4（客户端控件 API）/ mhbgxf0nynww（客户端脚本）。
-- 红线：① 官方没有 SetText，文本只走字段 control.text；
--       ② 填充走 SetFill* 一次性方法（先定方向再定进度），不手写 fillType 后再写 fillAmount
--          （client-api.json pitfalls.fill-order：字段顺序错会不显示或从错误方向填充）。
-- 所有外部调用 pcall；失败 diag.err 并回 nil, err（nil 不静默）。

local M = {}

local MODULE = "ui"

-- mode -> 一次性填充方法 / 方向枚举表 / 缺省方向
-- 缺省方向取自 client-api.json enums[]：h=Left、v=Top、r90=BottomLeft、r180/r360=Bottom。
-- r90 的真机枚举是四角（BottomLeft/TopLeft/TopRight/BottomRight），不要传 Top。
local FILL_MODES = {
  h    = { method = "SetFillHorizontal", enum = "ImageFillHorizontalType", default = "Left" },
  v    = { method = "SetFillVertical",   enum = "ImageFillVerticalType",   default = "Top" },
  r90  = { method = "SetFillRadial90",   enum = "ImageFillRadial90Type",   default = "BottomLeft" },
  r180 = { method = "SetFillRadial180",  enum = "ImageFillRadialType",     default = "Bottom" },
  r360 = { method = "SetFillRadial360",  enum = "ImageFillRadialType",     default = "Bottom" },
}

local function isnan(v)
  local f = math.isnan
  if f ~= nil then return f(v) end
  return v ~= v
end

function M.new(deps)
  assert(type(deps) == "table", "ui.new: deps table required")
  local diag = deps.diag
  assert(diag ~= nil, "ui.new: deps.diag required")

  local api = {}
  local refreshing = {} -- control -> true：RefreshItems 回调内重入闸门

  local function log_ok(op, extra)
    if diag.log == nil then return end
    -- 不把 nil 当 vararg 传：diag.log 会把每个尾参拼进日志（select("#", ...) 计入 nil）。
    if extra ~= nil then
      pcall(diag.log, MODULE, op, true, extra)
    else
      pcall(diag.log, MODULE, op, true)
    end
  end

  local function log_err(op, message)
    local text = tostring(message)
    if diag.err ~= nil then pcall(diag.err, MODULE, op, text) end
    return text
  end

  local function check_control(op, control)
    local t = type(control)
    if t ~= "table" and t ~= "userdata" then
      return nil, log_err(op, "control is " .. t .. ", expected a client UI control")
    end
    return true, nil
  end

  local function resolve_fill_dir(op, spec, mode, dir)
    if dir ~= nil and type(dir) ~= "string" then
      return dir, nil -- 调用方直接给了 EnumItem，原样透传
    end
    local enum_table
    if Enum ~= nil then enum_table = Enum[spec.enum] end
    if type(enum_table) ~= "table" then
      return nil, log_err(op, "Enum." .. spec.enum .. " unavailable")
    end
    local name = dir or spec.default
    local item = enum_table[name]
    if item == nil then
      return nil, log_err(op, "unknown fill dir " .. tostring(name) .. " for mode " .. mode)
    end
    return item, nil
  end

  -- 文本：官方没有 SetText；写字段 control.text（tostring 归一，契约 §6）。
  function api.set_text(control, text)
    local ok, err = check_control("set_text", control)
    if not ok then return nil, err end
    local value = tostring(text)
    local pok, perr = pcall(function() control.text = value end)
    if not pok then return nil, log_err("set_text", perr) end
    log_ok("set_text")
    return true
  end

  function api.get_text(control)
    local ok, err = check_control("get_text", control)
    if not ok then return nil, err end
    local pok, value = pcall(function() return control.text end)
    if not pok then return nil, log_err("get_text", value) end
    if type(value) ~= "string" then
      return nil, log_err("get_text", "control.text is " .. type(value) .. ", not a string (text control?)")
    end
    log_ok("get_text")
    return value
  end

  function api.set_visible(control, visible)
    local ok, err = check_control("set_visible", control)
    if not ok then return nil, err end
    local flag = visible and true or false
    local pok, perr = pcall(function() control:SetVisible(flag) end)
    if not pok then return nil, log_err("set_visible", perr) end
    log_ok("set_visible", "visible=" .. tostring(flag))
    return true
  end

  function api.set_active(control, active)
    local ok, err = check_control("set_active", control)
    if not ok then return nil, err end
    local flag = active and true or false
    local pok, perr = pcall(function() control:SetActive(flag) end)
    if not pok then return nil, log_err("set_active", perr) end
    log_ok("set_active", "active=" .. tostring(flag))
    return true
  end

  function api.set_image(control, source, imageId)
    local ok, err = check_control("set_image", control)
    if not ok then return nil, err end
    if source == nil then return nil, log_err("set_image", "image source required (Enum.ImageSource)") end
    if imageId == nil then return nil, log_err("set_image", "image id required") end
    local pok, perr = pcall(function() control:SetImage(source, imageId) end)
    if not pok then return nil, log_err("set_image", perr) end
    log_ok("set_image")
    return true
  end

  -- 填充：mode h/v/r90/r180/r360，amount 钳 0..1，dir 可省（用枚举缺省方向）。
  function api.fill(control, mode, amount, dir)
    local ok, err = check_control("fill", control)
    if not ok then return nil, err end
    local spec = FILL_MODES[mode]
    if spec == nil then
      return nil, log_err("fill", "unknown fill mode " .. tostring(mode) .. " (h/v/r90/r180/r360)")
    end
    if type(amount) ~= "number" then
      return nil, log_err("fill", "amount must be a number, got " .. type(amount))
    end
    if isnan(amount) then return nil, log_err("fill", "amount is NaN") end
    local value = amount
    if value < 0 then
      value = 0
    elseif value > 1 then
      value = 1
    end
    local dir_item, derr = resolve_fill_dir("fill", spec, mode, dir)
    if dir_item == nil then return nil, derr end
    local mok, method = pcall(function() return control[spec.method] end)
    if not mok then return nil, log_err("fill", method) end
    if type(method) ~= "function" then
      return nil, log_err("fill", "control has no " .. spec.method .. " (not an image control?)")
    end
    local pok, perr = pcall(method, control, dir_item, value)
    if not pok then return nil, log_err("fill", perr) end
    log_ok("fill", "mode=" .. mode .. " amount=" .. tostring(value))
    return true
  end

  -- 网格：RefreshItems(count, cb)；cb(control, index)。回调内再调本函数视为重入并失败。
  function api.grid_refresh(control, count, cb)
    local ok, err = check_control("grid_refresh", control)
    if not ok then return nil, err end
    if type(count) ~= "number" or isnan(count) or count == math.huge or count == -math.huge
      or count < 0 or count ~= math.floor(count) then
      return nil, log_err("grid_refresh", "count must be a non-negative integer, got " .. tostring(count))
    end
    if type(cb) ~= "function" then
      return nil, log_err("grid_refresh", "refresh callback required: RefreshItems(count, cb)")
    end
    if refreshing[control] then
      return nil, log_err("grid_refresh", "reentrant refresh: grid_refresh called inside its own RefreshItems callback")
    end
    local mok, method = pcall(function() return control.RefreshItems end)
    if not mok then return nil, log_err("grid_refresh", method) end
    if type(method) ~= "function" then
      return nil, log_err("grid_refresh", "control has no RefreshItems (not a grid scroller?)")
    end
    local function on_item(item, index)
      local pok, perr = pcall(cb, item, index)
      if not pok then log_err("grid_refresh.item", perr) end
    end
    refreshing[control] = true
    local rok, rerr = pcall(method, control, count, on_item)
    refreshing[control] = nil
    if not rok then return nil, log_err("grid_refresh", rerr) end
    log_ok("grid_refresh", "count=" .. tostring(count))
    return true
  end

  return api
end

return M

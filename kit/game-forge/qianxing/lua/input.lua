-- qianxing/lua/input.lua — 光标 / 按键事件监听封装（M4.1，写域 B）。
-- 契约：CONTRACT.md §8；官方锚 mhtakr07vej4（输入事件 13.(5) / 18.(2)）。
-- 语义：事件名先查 Enum.CursorEventType / Enum.KeyEventType，未知直接失败（不注册半截监听）；
--       移除单条监听必须用注册时的同一回调引用；无回调时用 Remove*EventListeners(event)；
--       本模块记录自己注册的监听，clear() 精确移除并清空记录（OnDisable/OnDestroy 兜底）。
-- 所有外部调用 pcall；失败 diag.err 并回 nil, err。

local M = {}

local MODULE = "input"

function M.new(deps)
  assert(type(deps) == "table", "input.new: deps table required")
  local diag = deps.diag
  assert(diag ~= nil, "input.new: deps.diag required")

  local api = {}
  local cursor_regs = {} -- { control, ev, cb }
  local key_regs = {}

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

  local function event_type(enum_name, name)
    if type(name) ~= "string" or name == "" then
      return nil, "event name must be a non-empty string, got " .. type(name)
    end
    local enum_table
    if Enum ~= nil then enum_table = Enum[enum_name] end
    if type(enum_table) ~= "table" then
      return nil, "Enum." .. enum_name .. " unavailable"
    end
    local item = enum_table[name]
    if item == nil then
      return nil, "unknown " .. enum_name .. ": " .. name
    end
    return item, nil
  end

  local function call(node, method, ...)
    local gok, fn = pcall(function() return node[method] end)
    if not gok then return false, tostring(fn) end
    if type(fn) ~= "function" then return false, "missing " .. method .. " method" end
    return pcall(fn, node, ...)
  end

  local function add(list, control, ev, cb)
    list[#list + 1] = { control = control, ev = ev, cb = cb }
  end

  local function drop(list, control, ev, cb)
    local n = 0
    for i = #list, 1, -1 do
      local entry = list[i]
      if entry.control == control and entry.ev == ev and (cb == nil or entry.cb == cb) then
        table.remove(list, i)
        n = n + 1
      end
    end
    return n
  end

  local function drop_control(list, control)
    local n = 0
    for i = #list, 1, -1 do
      if list[i].control == control then
        table.remove(list, i)
        n = n + 1
      end
    end
    return n
  end

  function api.on_cursor(control, eventName, cb)
    local ok, err = check_control("on_cursor", control)
    if not ok then return nil, err end
    if type(cb) ~= "function" then
      return nil, log_err("on_cursor", "callback must be a function (same reference is required by off_cursor)")
    end
    local ev, eerr = event_type("CursorEventType", eventName)
    if ev == nil then return nil, log_err("on_cursor", eerr) end
    local pok, perr = call(control, "AddCursorEventListener", ev, cb)
    if not pok then return nil, log_err("on_cursor", perr) end
    add(cursor_regs, control, ev, cb)
    log_ok("on_cursor", "event=" .. tostring(eventName))
    return true
  end

  function api.off_cursor(control, eventName, cb)
    local ok, err = check_control("off_cursor", control)
    if not ok then return nil, err end
    if cb ~= nil and type(cb) ~= "function" then
      return nil, log_err("off_cursor", "callback must be a function when given, got " .. type(cb))
    end
    local ev, eerr = event_type("CursorEventType", eventName)
    if ev == nil then return nil, log_err("off_cursor", eerr) end
    local pok, perr
    if cb ~= nil then
      pok, perr = call(control, "RemoveCursorEventListener", ev, cb)
    else
      pok, perr = call(control, "RemoveCursorEventListeners", ev)
    end
    local dropped = drop(cursor_regs, control, ev, cb)
    if not pok then return nil, log_err("off_cursor", perr) end
    log_ok("off_cursor", "dropped=" .. tostring(dropped))
    return true
  end

  function api.off_all_cursor(control)
    local ok, err = check_control("off_all_cursor", control)
    if not ok then return nil, err end
    local pok, perr = call(control, "RemoveAllCursorEventListeners")
    local dropped = drop_control(cursor_regs, control)
    if not pok then return nil, log_err("off_all_cursor", perr) end
    log_ok("off_all_cursor", "dropped=" .. tostring(dropped))
    return true
  end

  function api.on_key(control, eventName, cb)
    local ok, err = check_control("on_key", control)
    if not ok then return nil, err end
    if type(cb) ~= "function" then
      return nil, log_err("on_key", "callback must be a function (same reference is required by off_key)")
    end
    local ev, eerr = event_type("KeyEventType", eventName)
    if ev == nil then return nil, log_err("on_key", eerr) end
    local pok, perr = call(control, "AddKeyEventListener", ev, cb)
    if not pok then return nil, log_err("on_key", perr) end
    add(key_regs, control, ev, cb)
    log_ok("on_key", "event=" .. tostring(eventName))
    return true
  end

  function api.off_key(control, eventName, cb)
    local ok, err = check_control("off_key", control)
    if not ok then return nil, err end
    if cb ~= nil and type(cb) ~= "function" then
      return nil, log_err("off_key", "callback must be a function when given, got " .. type(cb))
    end
    local ev, eerr = event_type("KeyEventType", eventName)
    if ev == nil then return nil, log_err("off_key", eerr) end
    local pok, perr
    if cb ~= nil then
      pok, perr = call(control, "RemoveKeyEventListener", ev, cb)
    else
      pok, perr = call(control, "RemoveKeyEventListeners", ev)
    end
    local dropped = drop(key_regs, control, ev, cb)
    if not pok then return nil, log_err("off_key", perr) end
    log_ok("off_key", "dropped=" .. tostring(dropped))
    return true
  end

  function api.off_all_key(control)
    local ok, err = check_control("off_all_key", control)
    if not ok then return nil, err end
    local pok, perr = call(control, "RemoveAllKeyEventListeners")
    local dropped = drop_control(key_regs, control)
    if not pok then return nil, log_err("off_all_key", perr) end
    log_ok("off_all_key", "dropped=" .. tostring(dropped))
    return true
  end

  function api.clear()
    local total = 0
    local failed = 0

    local function drain(list, remove_method)
      for i = 1, #list do
        local entry = list[i]
        total = total + 1
        local pok, perr = call(entry.control, remove_method, entry.ev, entry.cb)
        if not pok then
          failed = failed + 1
          log_err("clear", tostring(perr))
        end
      end
      for i = #list, 1, -1 do table.remove(list, i) end
    end

    drain(cursor_regs, "RemoveCursorEventListener")
    drain(key_regs, "RemoveKeyEventListener")
    if failed > 0 then
      return nil, "clear: " .. failed .. "/" .. total .. " listener removals failed"
    end
    log_ok("clear", "removed=" .. tostring(total))
    return true
  end

  return api
end

return M

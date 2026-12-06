-- qianxing/lua/tween.lua — Tween / TweenSequence 封装（M4.1，写域 B）。
-- 契约：CONTRACT.md §7；官方锚 mhtakr07vej4。
-- 语义：game.Tween(control, fields, duration) 的第一个参数是运行时控件实例（不是模板索引），
--       fields 的键只能是 Tweenable 字段（text/active/visible/fillType 不可补间）。
--       缓动名从 Enum.EaseType 查，未知缓动立即失败且不创建/不 Play，避免半截补间。
--       本模块记录自己创建的补间/序列；完成回调与 cancel 会移除跟踪，cancel_all 兜底清理。
-- 所有外部调用 pcall；失败 diag.err 并回 nil, err。

local M = {}

local MODULE = "tween"

local function isnan(v)
  local f = math.isnan
  if f ~= nil then return f(v) end
  return v ~= v
end

function M.new(deps)
  assert(type(deps) == "table", "tween.new: deps table required")
  local diag = deps.diag
  assert(diag ~= nil, "tween.new: deps.diag required")

  local api = {}
  local tracked = {} -- tweenOrSeq -> true
  local order = {}   -- 创建顺序，cancel_all 用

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

  local function track(node)
    if not tracked[node] then
      tracked[node] = true
      order[#order + 1] = node
    end
  end

  local function untrack(node)
    if tracked[node] then
      tracked[node] = nil
      for i = #order, 1, -1 do
        if order[i] == node then table.remove(order, i) end
      end
    end
  end

  -- 安全调用对象方法：读方法（userdata 可能抛错）+ 调用都在 pcall 内。
  local function call(node, method, ...)
    local gok, fn = pcall(function() return node[method] end)
    if not gok then return false, tostring(fn) end
    if type(fn) ~= "function" then return false, "missing " .. method .. " method" end
    return pcall(fn, node, ...)
  end

  local function resolve_ease(name)
    local enum_table
    if Enum ~= nil then enum_table = Enum.EaseType end
    if type(enum_table) ~= "table" then return nil, "Enum.EaseType unavailable" end
    local item = enum_table[name]
    if item == nil then return nil, "unknown ease: " .. tostring(name) end
    return item, nil
  end

  function api.ease(name)
    if name == nil then return nil, log_err("ease", "ease name required") end
    local item, err = resolve_ease(name)
    if item == nil then return nil, log_err("ease", err) end
    log_ok("ease", "name=" .. tostring(name))
    return item
  end

  function api.play(control, fields, duration, easeName, opts)
    local ct = type(control)
    if ct ~= "table" and ct ~= "userdata" then
      return nil, log_err("play", "control is " .. ct .. ", expected a runtime control instance")
    end
    if type(fields) ~= "table" then
      return nil, log_err("play", "fields table required (Tweenable 字段 -> 目标值)")
    end
    if type(duration) ~= "number" or isnan(duration) or duration == math.huge or duration < 0 then
      return nil, log_err("play", "duration must be a non-negative number (秒), got " .. tostring(duration))
    end
    if opts ~= nil and type(opts) ~= "table" then
      return nil, log_err("play", "opts must be a table, got " .. type(opts))
    end
    opts = opts or {}

    local loops = opts.loops
    if loops ~= nil and (type(loops) ~= "number" or isnan(loops) or loops ~= math.floor(loops)) then
      return nil, log_err("play", "loops must be an integer, got " .. tostring(loops))
    end
    if opts.on_complete ~= nil and type(opts.on_complete) ~= "function" then
      return nil, log_err("play", "opts.on_complete must be a function, got " .. type(opts.on_complete))
    end

    local ease_item
    if easeName ~= nil then
      local eerr
      ease_item, eerr = resolve_ease(easeName)
      if ease_item == nil then
        return nil, log_err("play", "ease rejected, tween not created: " .. tostring(eerr))
      end
    end

    local g = game
    if type(g) ~= "table" or type(g.Tween) ~= "function" then
      return nil, log_err("play", "game.Tween unavailable")
    end
    local cok, tw = pcall(g.Tween, control, fields, duration)
    if not cok then return nil, log_err("play", tw) end
    local tt = type(tw)
    if tt ~= "table" and tt ~= "userdata" then
      return nil, log_err("play", "game.Tween returned " .. tt)
    end

    if ease_item ~= nil then
      local ok, err = call(tw, "SetEase", ease_item)
      if not ok then return nil, log_err("play", "SetEase failed: " .. tostring(err)) end
    end
    if opts.relative ~= nil then
      local ok, err = call(tw, "SetRelative", opts.relative and true or false)
      if not ok then return nil, log_err("play", "SetRelative failed: " .. tostring(err)) end
    end
    if loops ~= nil then
      local ok, err = call(tw, "SetLoops", loops)
      if not ok then return nil, log_err("play", "SetLoops failed: " .. tostring(err)) end
    end

    local on_complete = opts.on_complete
    local function finish()
      untrack(tw)
      if type(on_complete) == "function" then
        local ok, err = pcall(on_complete)
        if not ok then log_err("play.on_complete", err) end
      end
    end
    local hok, herr = call(tw, "SetOnComplete", finish)
    if not hok then return nil, log_err("play", "SetOnComplete failed: " .. tostring(herr)) end

    local pok, perr = call(tw, "Play")
    if not pok then return nil, log_err("play", "Play failed: " .. tostring(perr)) end

    track(tw)
    log_ok("play", "duration=" .. tostring(duration) .. " ease=" .. tostring(easeName))
    return tw
  end

  function api.sequence()
    local g = game
    if type(g) ~= "table" or type(g.TweenSequence) ~= "function" then
      return nil, log_err("sequence", "game.TweenSequence unavailable")
    end
    local cok, seq = pcall(g.TweenSequence)
    if not cok then return nil, log_err("sequence", seq) end
    local st = type(seq)
    if st ~= "table" and st ~= "userdata" then
      return nil, log_err("sequence", "game.TweenSequence returned " .. st)
    end
    local function finish() untrack(seq) end
    local hok, herr = call(seq, "SetOnComplete", finish)
    if not hok then return nil, log_err("sequence", "SetOnComplete failed: " .. tostring(herr)) end
    track(seq)
    log_ok("sequence")
    return seq
  end

  function api.cancel(node, complete)
    local nt = type(node)
    if nt ~= "table" and nt ~= "userdata" then
      return nil, log_err("cancel", "tween/sequence is " .. nt)
    end
    local flag = complete and true or false
    local ok, err = call(node, "Kill", flag)
    untrack(node) -- Kill 失败也要移除跟踪，避免泄漏
    if not ok then return nil, log_err("cancel", "Kill failed: " .. tostring(err)) end
    log_ok("cancel", "complete=" .. tostring(flag))
    return true
  end

  function api.cancel_all()
    local total = 0
    local failed = 0
    for i = 1, #order do
      local node = order[i]
      total = total + 1
      local ok, err = call(node, "Kill", false)
      if not ok then
        failed = failed + 1
        log_err("cancel_all", "Kill failed: " .. tostring(err))
      end
    end
    tracked = {}
    order = {}
    if failed > 0 then
      return nil, "cancel_all: " .. failed .. "/" .. total .. " Kill failed"
    end
    log_ok("cancel_all", "killed=" .. tostring(total))
    return true
  end

  return api
end

return M

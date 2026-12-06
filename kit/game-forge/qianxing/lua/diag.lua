-- qianxing/lua/diag.lua — 诊断/日志/计数器/采样环形表（契约 §3）。
-- 形态：local M = {}; function M.new(opts) ... return api end; return M
-- 约束：单次 op 日志；sink 自身失败吞掉，日志绝不打挂业务。

local M = {}

local DEFAULT_TAG = "[qax]"
local DEFAULT_SAMPLE_MAX = 10

local function to_str(value)
  if type(value) == "string" then
    return value
  end
  if value == nil then
    return "nil"
  end
  if type(value) == "number" or type(value) == "boolean" then
    return tostring(value)
  end
  local ok, text = pcall(tostring, value)
  if ok then
    return text
  end
  return "<" .. type(value) .. ">"
end

local function valid_key(key)
  return type(key) == "string" and key ~= ""
end

-- 环形表：cap 固定，next_pos 指向下一次写入位；满时覆盖最旧样本。
local function ring_push(rec, value)
  if rec.count < rec.cap then
    rec.count = rec.count + 1
  end
  rec.values[rec.next_pos] = value
  rec.next_pos = rec.next_pos % rec.cap + 1
  return rec.count
end

local function ring_ordered(rec)
  local out = {}
  if rec.count == 0 then
    return out
  end
  local start = 1
  if rec.count == rec.cap then
    start = rec.next_pos -- 满时 next_pos 即最旧样本
  end
  for i = 0, rec.count - 1 do
    out[#out + 1] = rec.values[(start - 1 + i) % rec.cap + 1]
  end
  return out
end

local function ring_resize(rec, cap)
  local old = ring_ordered(rec)
  local fresh = { cap = cap, values = {}, next_pos = 1, count = 0 }
  local first = #old - cap + 1
  if first < 1 then
    first = 1
  end
  for i = first, #old do
    ring_push(fresh, old[i])
  end
  return fresh
end

function M.new(opts)
  if opts ~= nil and type(opts) ~= "table" then
    error("diag.new: opts must be a table", 2)
  end
  opts = opts or {}

  local sink = opts.sink
  if sink == nil then
    sink = print
  end
  if type(sink) ~= "function" then
    error("diag.new: sink must be a function", 2)
  end

  local error_sink = opts.error_sink
  if error_sink == nil then
    -- 真机有 printerr；纯 Lua 测试环境没有时退回 print，保证 new() 可用。
    if type(printerr) == "function" then
      error_sink = printerr
    else
      error_sink = print
    end
  end
  if type(error_sink) ~= "function" then
    error("diag.new: error_sink must be a function", 2)
  end

  local tag = opts.tag
  if tag == nil then
    tag = DEFAULT_TAG
  end

  local state = {
    tag = to_str(tag),
    enabled = opts.enabled ~= false,
    sink = sink,
    error_sink = error_sink,
    counters = {},
    samples = {},
  }

  local api = {}

  local function emit(is_error, module, op, ok, tail)
    if not state.enabled then
      return
    end
    local parts = {
      state.tag,
      "module=" .. to_str(module),
      "op=" .. to_str(op),
      "ok=" .. (ok and "1" or "0"),
    }
    if tail ~= nil and tail ~= "" then
      parts[#parts + 1] = tail
    end
    local target = is_error and state.error_sink or state.sink
    pcall(target, table.concat(parts, " "))
  end

  function api.log(module, op, ok, ...)
    if not state.enabled then
      return
    end
    local extras = {}
    local n = select("#", ...)
    for i = 1, n do
      extras[#extras + 1] = to_str((select(i, ...)))
    end
    local tail = nil
    if #extras > 0 then
      tail = table.concat(extras, " ")
    end
    emit(false, module, op, ok and true or false, tail)
  end

  function api.err(module, op, err)
    emit(true, module, op, false, "err=" .. to_str(err))
  end

  function api.try(module, op, fn)
    if type(fn) ~= "function" then
      local err = "fn must be a function"
      api.err(module, op, err)
      return false, err
    end
    local ok, result = pcall(fn)
    if ok then
      api.log(module, op, true)
      return true, result
    end
    api.err(module, op, result)
    return false, result
  end

  function api.count(key, delta)
    if not valid_key(key) then
      local err = "count key must be a non-empty string"
      api.err("diag", "count", err)
      return nil, err
    end
    if delta == nil then
      delta = 1
    end
    if type(delta) ~= "number" then
      local err = "count delta must be a number"
      api.err("diag", "count", err)
      return nil, err
    end
    local value = (state.counters[key] or 0) + delta
    state.counters[key] = value
    return value
  end

  function api.get(key)
    if not valid_key(key) then
      local err = "get key must be a non-empty string"
      api.err("diag", "get", err)
      return nil, err
    end
    local value = state.counters[key]
    if value == nil then
      return 0
    end
    return value
  end

  function api.sample(key, value, max)
    if not valid_key(key) then
      local err = "sample key must be a non-empty string"
      api.err("diag", "sample", err)
      return nil, err
    end
    if max ~= nil and (type(max) ~= "number" or max < 1 or max % 1 ~= 0) then
      local err = "sample max must be a positive integer"
      api.err("diag", "sample", err)
      return nil, err
    end

    local rec = state.samples[key]
    if rec == nil then
      rec = { cap = max or DEFAULT_SAMPLE_MAX, values = {}, next_pos = 1, count = 0 }
      state.samples[key] = rec
    elseif max ~= nil and max ~= rec.cap then
      rec = ring_resize(rec, max)
      state.samples[key] = rec
    end
    return ring_push(rec, value)
  end

  return api
end

return M

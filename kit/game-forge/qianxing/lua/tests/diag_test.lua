-- qianxing/lua/tests/diag_test.lua — diag 模块（正常 + 错误/降级）。
local mock = require("mock") -- 契约 §11：测试先 require mock（本模块不需要 game/script）

local diag = require("diag")

local function test(name, fn)
  local ok, err = pcall(fn)
  if not ok then
    error(name .. ": " .. tostring(err), 0)
  end
  print("PASS " .. name)
end

local function make(opts)
  opts = opts or {}
  local logs, errs = {}, {}
  local d = diag.new({
    sink = function(line)
      logs[#logs + 1] = line
    end,
    error_sink = function(line)
      errs[#errs + 1] = line
    end,
    tag = opts.tag,
    enabled = opts.enabled,
  })
  return d, logs, errs
end

local function has(list, needle)
  for i = 1, #list do
    if string.find(list[i], needle, 1, true) then
      return true
    end
  end
  return false
end

test("diag.log/err use the [qax] anchor and append extras", function()
  local d, logs, errs = make()
  d.log("boot", "enter", true, "OnStart")
  assert(logs[#logs] == "[qax] module=boot op=enter ok=1 OnStart")
  d.log("bind", "param", false)
  assert(logs[#logs] == "[qax] module=bind op=param ok=0")
  d.err("bind", "child", "missing")
  assert(errs[#errs] == "[qax] module=bind op=child ok=0 err=missing")

  local d2, logs2 = make({ tag = "[qax-test]" })
  d2.log("m", "o", true, 42, "x")
  assert(logs2[#logs2] == "[qax-test] module=m op=o ok=1 42 x")
end)

test("diag.try returns ok/result and logs failures", function()
  local d, logs, errs = make()
  local ok, value = d.try("boot", "guard", function()
    return 7
  end)
  assert(ok == true)
  assert(value == 7)
  assert(has(logs, "module=boot op=guard ok=1"))

  local ok2, err2 = d.try("boot", "boom", function()
    error("kaboom")
  end)
  assert(ok2 == false)
  assert(type(err2) == "string" and string.find(err2, "kaboom", 1, true))
  assert(has(errs, "module=boot op=boom ok=0 err="))
  assert(has(errs, "kaboom"))

  local ok3, err3 = d.try("boot", "nofn", nil)
  assert(ok3 == false)
  assert(type(err3) == "string" and string.find(err3, "function", 1, true))
  assert(has(errs, "op=nofn ok=0"))
end)

test("diag.count/get track per-key counters and reject bad keys", function()
  local d, _, errs = make()
  assert(d.count("k") == 1)
  assert(d.count("k") == 2)
  assert(d.count("k", 5) == 7)
  assert(d.get("k") == 7)
  assert(d.get("never") == 0)
  assert(d.count("k", -2) == 5)

  local bad, bad_err = d.count(nil)
  assert(bad == nil and type(bad_err) == "string")
  local empty, empty_err = d.get("")
  assert(empty == nil and type(empty_err) == "string")
  local delta, delta_err = d.count("k", "x")
  assert(delta == nil and type(delta_err) == "string")
  assert(has(errs, "module=diag op=count ok=0"))
  assert(has(errs, "module=diag op=get ok=0"))
end)

test("diag.sample keeps a bounded ring and rejects bad max", function()
  local d, _, errs = make()
  assert(d.sample("s", 1, 3) == 1)
  assert(d.sample("s", 2, 3) == 2)
  assert(d.sample("s", 3, 3) == 3)
  assert(d.sample("s", 4, 3) == 3)
  assert(d.sample("s", 5, 3) == 3)
  assert(d.sample("s", 6, 2) == 2) -- 显式换容量后仍只保留最新

  local zero, zero_err = d.sample("s2", 1, 0)
  assert(zero == nil and type(zero_err) == "string")
  local frac, frac_err = d.sample("s2", 1, 2.5)
  assert(frac == nil and type(frac_err) == "string")
  local nokey, nokey_err = d.sample(nil, 1)
  assert(nokey == nil and type(nokey_err) == "string")
  assert(has(errs, "module=diag op=sample ok=0"))
end)

test("diag.enabled=false silences output but keeps counters", function()
  local d, logs, errs = make({ enabled = false })
  d.log("boot", "enter", true, "OnStart")
  d.err("boot", "enter", "nope")
  local ok = d.try("boot", "guard", function()
    return 1
  end)
  assert(ok == true)
  assert(d.count("x") == 1)
  assert(d.sample("s", 1, 3) == 1)
  local bad = d.count(nil)
  assert(bad == nil)
  assert(#logs == 0)
  assert(#errs == 0)
end)

test("diag never throws when a sink itself fails", function()
  local d = diag.new({
    sink = function()
      error("sink down")
    end,
    error_sink = function()
      error("error sink down")
    end,
  })
  local ok = pcall(function()
    d.log("m", "o", true)
    d.err("m", "o", "boom")
    local try_ok, value = d.try("m", "ok", function()
      return 1
    end)
    assert(try_ok == true and value == 1)
    d.try("m", "bad", function()
      error("bad")
    end)
  end)
  assert(ok == true)
end)

test("diag.new() defaults are usable", function()
  local d = diag.new()
  assert(d.count("boot") == 1)
  assert(d.get("missing") == 0)
  assert(d.sample("s", 1, 2) == 1)
end)

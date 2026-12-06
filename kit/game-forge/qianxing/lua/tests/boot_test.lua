-- qianxing/lua/tests/boot_test.lua — boot 相位机（正常 + 未知相位/guard 失败/缺依赖）。
local mock = require("mock") -- 契约 §11：测试先 require mock

local diag = require("diag")
local boot = require("boot")

local function test(name, fn)
  local ok, err = pcall(fn)
  if not ok then
    error(name .. ": " .. tostring(err), 0)
  end
  print("PASS " .. name)
end

local function make()
  local logs, errs = {}, {}
  local d = diag.new({
    sink = function(line)
      logs[#logs + 1] = line
    end,
    error_sink = function(line)
      errs[#errs + 1] = line
    end,
  })
  return boot.new({ diag = d }), logs, errs
end

local function has(list, needle)
  for i = 1, #list do
    if string.find(list[i], needle, 1, true) then
      return true
    end
  end
  return false
end

test("boot starts in load with instantiation disabled", function()
  local b = make()
  assert(b.phase() == "load")
  assert(b.is("load") == true)
  assert(b.is("OnStart") == false)
  assert(b.can_instantiate() == false)
end)

test("boot enters every phase and gates instantiation", function()
  local b, logs = make()
  local expected = {
    OnInit = false,
    OnEnable = false,
    OnStart = true,
    OnUpdate = true,
    OnLevelUpdate = true,
    OnDisable = false,
    OnDestroy = false,
  }
  for _, phase in ipairs({ "OnInit", "OnEnable", "OnStart", "OnUpdate", "OnLevelUpdate", "OnDisable", "OnDestroy" }) do
    assert(b.enter(phase) == true)
    assert(b.phase() == phase)
    assert(b.is(phase) == true)
    assert(b.can_instantiate() == expected[phase])
  end
  assert(has(logs, "module=boot op=enter ok=1 OnStart"))
  assert(has(logs, "module=boot op=enter ok=1 OnUpdate"))
end)

test("boot rejects unknown phases without changing state", function()
  local b, _, errs = make()
  assert(b.enter("OnStart") == true)
  local ok, err = b.enter("Bogus")
  assert(ok == nil)
  assert(type(err) == "string" and string.find(err, "unknown phase", 1, true))
  assert(b.phase() == "OnStart")
  local ok2, err2 = b.enter(nil)
  assert(ok2 == nil and type(err2) == "string")
  local ok3, err3 = b.enter(1)
  assert(ok3 == nil and type(err3) == "string")
  assert(has(errs, "module=boot op=enter ok=0 err=unknown phase"))
end)

test("boot.guard pcall-wraps success and failure", function()
  local b, logs, errs = make()
  local ok, value = b.guard("init", function()
    return 42
  end)
  assert(ok == true and value == 42)
  assert(has(logs, "module=boot op=init ok=1"))

  local ok2, err2 = b.guard("boom", function()
    error("kaboom")
  end)
  assert(ok2 == false)
  assert(type(err2) == "string" and string.find(err2, "kaboom", 1, true))
  assert(has(errs, "module=boot op=boom ok=0 err="))

  local ok3, err3 = b.guard("nofn")
  assert(ok3 == false)
  assert(type(err3) == "string" and string.find(err3, "function", 1, true))
  assert(has(errs, "module=boot op=nofn ok=0"))

  local ok4, value4 = b.guard(nil, function()
    return "x"
  end)
  assert(ok4 == true and value4 == "x")
  assert(has(logs, "module=boot op=guard ok=1"))
end)

test("boot.new requires deps.diag", function()
  local ok1, err1 = pcall(boot.new, nil)
  assert(ok1 == false and string.find(tostring(err1), "deps table", 1, true))
  local ok2, err2 = pcall(boot.new, {})
  assert(ok2 == false and string.find(tostring(err2), "diag", 1, true))
  local ok3, err3 = pcall(boot.new, { diag = {} })
  assert(ok3 == false and string.find(tostring(err3), "diag", 1, true))
end)

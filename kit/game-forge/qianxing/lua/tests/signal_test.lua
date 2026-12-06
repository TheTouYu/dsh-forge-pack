-- qianxing/lua/tests/signal_test.lua — signal 模块：正常路径 + 错误路径。
local mock = require("mock")
local log_lines, error_lines = {}, {}
local diag = require("diag").new({
  sink = function(line) log_lines[#log_lines + 1] = line end,
  error_sink = function(line) error_lines[#error_lines + 1] = line end,
})
local signal = require("signal")

local function has_line(lines, needle)
  for _, line in ipairs(lines) do
    if string.find(line, needle, 1, true) ~= nil then return true end
  end
  return false
end

local function fresh()
  local g = mock.game({})
  local s = mock.script({})
  mock.install({ game = g, script = s })
  return g, s
end

-- 1) 正常：9 种参数类型全部按顺序 Add*，SendSignal 恰好一次。
do
  local g, s = fresh()
  local send_count = 0
  local orig_signal = g.ServerSignal
  g.ServerSignal = function(name)
    local sig = orig_signal(name)
    local orig_send = sig.SendSignal
    function sig:SendSignal()
      send_count = send_count + 1
      return orig_send(self)
    end
    return sig
  end

  local api = signal.new({ diag = diag, script = s })
  local params = {
    { type = "int", value = 7 },
    { type = "float", value = 1.5 },
    { type = "string", value = "hello" },
    { type = "bool", value = false },
    { type = "vector3", value = { x = 1, y = 2, z = 3 } },
    { type = "guid", value = 10001 },
    { type = "entity", value = 20002 },
    { type = "prefab_id", value = 1073742504 },
    { type = "config_id", value = 30003 },
  }
  assert(api.send("score_report", params) == true)
  assert(#g.signals == 1)
  assert(g.signals[1].name == "score_report")
  assert(g.signals[1].sent == true)
  assert(send_count == 1)

  local expect = {
    "AddInt", "AddFloat", "AddString", "AddBool", "AddVector3",
    "AddGuid", "AddEntity", "AddPrefabId", "AddConfigId",
  }
  assert(#g.signals[1].params == #expect)
  for i = 1, #expect do
    assert(g.signals[1].params[i].method == expect[i])
  end
  assert(g.signals[1].params[4].value == false)
  assert(has_line(log_lines, "[qax] module=signal op=send ok=1"))
  print("PASS signal.send_all_param_types")
end

-- 2) 正常：无参数信号也能发（SendSignal 仍只调一次）。
do
  local g, s = fresh()
  local api = signal.new({ diag = diag, script = s })
  assert(api.send("start_game") == true)
  assert(#g.signals == 1)
  assert(g.signals[1].sent == true)
  assert(#g.signals[1].params == 0)
  print("PASS signal.send_without_params")
end

-- 3) 错误：未知 type 在创建 ServerSignal 之前就被拒，不发半截。
do
  local g, s = fresh()
  local api = signal.new({ diag = diag, script = s })
  local ok, err = api.send("bad_signal", {
    { type = "int", value = 1 },
    { type = "not_a_type", value = 2 },
  })
  assert(ok == nil)
  assert(type(err) == "string" and err:find("unknown type") ~= nil)
  assert(#g.signals == 0)
  assert(has_line(error_lines, "[qax] module=signal op=send ok=0"))
  print("PASS signal.unknown_type_rejected_before_signal")
end

-- 4) 错误：value 缺失同样在创建前拒绝。
do
  local g, s = fresh()
  local api = signal.new({ diag = diag, script = s })
  local ok, err = api.send("bad_signal", { { type = "bool" } })
  assert(ok == nil)
  assert(type(err) == "string" and err:find("missing value") ~= nil)
  assert(#g.signals == 0)
  print("PASS signal.missing_value_rejected_before_signal")
end

-- 5) 错误：Add* 中途失败 -> 不调用 SendSignal。
do
  local g, s = fresh()
  local send_count = 0
  g.ServerSignal = function()
    local sig = {}
    function sig:AddInt(value) end
    function sig:AddString(value) error("boom") end
    function sig:SendSignal() send_count = send_count + 1 end
    return sig
  end
  local api = signal.new({ diag = diag, script = s })
  local ok, err = api.send("half", {
    { type = "int", value = 1 },
    { type = "string", value = "x" },
  })
  assert(ok == nil)
  assert(type(err) == "string" and err:find("AddString") ~= nil)
  assert(send_count == 0)
  print("PASS signal.add_failure_does_not_send")
end

-- 6) 正常：服务器信号注册 / 注销 / clear 全部注销。
do
  local g, s = fresh()
  local api = signal.new({ diag = diag, script = s })
  local cb1, cb2 = function() end, function() end
  assert(api.on_server("round_start", cb1) == true)
  assert(s.handlers["round_start"] == cb1)
  assert(api.on_server("round_end", cb2) == true)
  assert(api.off_server("round_start") == true)
  assert(s.handlers["round_start"] == nil)
  assert(s.handlers["round_end"] == cb2)
  assert(s.unregistered[#s.unregistered] == "round_start")
  assert(api.clear() == true)
  assert(next(s.handlers) == nil)
  assert(s.handlers["round_end"] == nil)
  print("PASS signal.server_handlers_register_off_clear")
end

-- 7) 错误：非法回调 / 空名字有可读 err，不改动已注册状态。
do
  local g, s = fresh()
  local api = signal.new({ diag = diag, script = s })
  local ok, err = api.on_server("x", "not-a-function")
  assert(ok == nil and type(err) == "string" and err:find("callback") ~= nil)
  local ok2, err2 = api.off_server("")
  assert(ok2 == nil and type(err2) == "string" and err2:find("non%-empty") ~= nil)
  print("PASS signal.bad_arguments_rejected")
end

-- 8) 错误：没有 script 时监听类操作失败；send 仍可走 game。
do
  fresh()
  local api = signal.new({ diag = diag })
  _G.script = nil
  local ok, err = api.on_server("x", function() end)
  assert(ok == nil and type(err) == "string" and err:find("script") ~= nil)
  assert(api.send("ping") == true)
  print("PASS signal.missing_script_fails_handler_ops")
end

-- qianxing/lua/signal.lua — 客户端→服务器信号 / 服务器→客户端监听。
-- 契约：CONTRACT.md §9。Add* 返回 nil，不能链式调用；先校验全部参数类型，
-- 未知 type 或任一 Add* 失败都不 SendSignal（不发送半截信号）。
local M = {}

-- 与 mock.lua / 官方 client-api.json 对齐的 type -> Add* 方法表。
local ADD_METHOD = {
  int = "AddInt",
  float = "AddFloat",
  string = "AddString",
  bool = "AddBool",
  vector3 = "AddVector3",
  guid = "AddGuid",
  entity = "AddEntity",
  prefab_id = "AddPrefabId",
  config_id = "AddConfigId",
}

function M.new(deps)
  assert(type(deps) == "table", "signal.new: deps table required")
  local diag = deps.diag
  assert(type(diag) == "table", "signal.new: deps.diag required")

  local script_ref = deps.script
  local registered = {} -- signalName -> callback
  local api = {}

  local function get_script()
    return script_ref or script
  end

  local function fail(op, err)
    diag.err("signal", op, err)
    return nil, err
  end

  -- 客户端 -> 服务器：按 params 顺序逐项 Add*，最后只调一次 SendSignal。
  function api.send(name, params)
    if type(name) ~= "string" or name == "" then
      return fail("send", "name must be a non-empty string")
    end
    if params == nil then params = {} end
    if type(params) ~= "table" then
      return fail("send", "params must be an array table")
    end

    -- 先做纯校验：未知 type / 缺 value 时连 ServerSignal 都不创建。
    local count = #params
    for key in pairs(params) do
      if type(key) ~= "number" or key % 1 ~= 0 or key < 1 or key > count then
        return fail("send", "params must be a 1..n array (bad key: " .. tostring(key) .. ")")
      end
    end
    for i = 1, count do
      local p = params[i]
      if type(p) ~= "table" then
        return fail("send", "params[" .. i .. "] must be a table")
      end
      local t = p.type
      if type(t) ~= "string" or ADD_METHOD[t] == nil then
        return fail("send", "params[" .. i .. "] has unknown type: " .. tostring(t))
      end
      if p.value == nil then
        return fail("send", "params[" .. i .. "] (" .. t .. ") is missing value")
      end
    end

    if game == nil then
      return fail("send", "game is not available")
    end
    local ok, sig = pcall(function() return game.ServerSignal(name) end)
    if not ok then
      return fail("send", "ServerSignal(" .. name .. ") failed: " .. tostring(sig))
    end
    if sig == nil then
      return fail("send", "ServerSignal(" .. name .. ") returned nil")
    end

    -- 再确认全部 Add* 存在，避免走到一半才炸。
    for i = 1, count do
      local method = ADD_METHOD[params[i].type]
      if type(sig[method]) ~= "function" then
        return fail("send", "missing method " .. method)
      end
    end

    for i = 1, count do
      local p = params[i]
      local method = ADD_METHOD[p.type]
      local aok, aerr = pcall(sig[method], sig, p.value)
      if not aok then
        return fail("send", method .. " failed: " .. tostring(aerr))
      end
    end

    local sok, serr = pcall(sig.SendSignal, sig)
    if not sok then
      return fail("send", "SendSignal failed: " .. tostring(serr))
    end

    diag.log("signal", "send", true, "name=" .. name .. " params=" .. tostring(count))
    return true
  end

  -- 服务器 -> 客户端：注册/注销服务器脚本信号监听。
  function api.on_server(name, cb)
    if type(name) ~= "string" or name == "" then
      return fail("on_server", "name must be a non-empty string")
    end
    if type(cb) ~= "function" then
      return fail("on_server", "callback must be a function")
    end
    local s = get_script()
    if s == nil then
      return fail("on_server", "script is not available")
    end
    local ok, err = pcall(function() s:RegisterServerSignalHandler(name, cb) end)
    if not ok then
      return fail("on_server", "RegisterServerSignalHandler(" .. name .. ") failed: " .. tostring(err))
    end
    registered[name] = cb
    diag.log("signal", "on_server", true, "name=" .. name)
    return true
  end

  function api.off_server(name)
    if type(name) ~= "string" or name == "" then
      return fail("off_server", "name must be a non-empty string")
    end
    local s = get_script()
    if s == nil then
      return fail("off_server", "script is not available")
    end
    local ok, err = pcall(function() s:UnregisterServerSignalHandler(name) end)
    if not ok then
      return fail("off_server", "UnregisterServerSignalHandler(" .. name .. ") failed: " .. tostring(err))
    end
    registered[name] = nil
    diag.log("signal", "off_server", true, "name=" .. name)
    return true
  end

  -- 注销本模块注册过的全部监听；单个失败不影响其余，最后汇总报错。
  function api.clear()
    local s = get_script()
    local pending = 0
    for _ in pairs(registered) do pending = pending + 1 end
    if s == nil then
      if pending == 0 then
        diag.log("signal", "clear", true)
        return true
      end
      local reason = "signal.clear: script is not available for " .. tostring(pending) .. " handler(s)"
      diag.err("signal", "clear", reason)
      return false, reason
    end

    local failed, first = 0, nil
    for name in pairs(registered) do
      local ok, err = pcall(function() s:UnregisterServerSignalHandler(name) end)
      if not ok then
        failed = failed + 1
        first = first or err
        diag.err("signal", "clear", "UnregisterServerSignalHandler(" .. name .. ") failed: " .. tostring(err))
      end
    end
    registered = {}

    if failed > 0 then
      return false, "signal.clear: " .. tostring(failed) .. " handler(s) failed: " .. tostring(first)
    end
    diag.log("signal", "clear", true)
    return true
  end

  return api
end

return M

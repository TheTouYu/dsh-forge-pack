-- qianxing/lua/bind.lua — 控件绑定（契约 §5 + FD-0001 内建）。
-- 形态：local M = {}; function M.new(deps) ... return api end; return M
-- FD-0001：script:GetParam(key) 返回 prefabIndex（编辑器索引），不是运行时 ID；
--          运行时 ID 是小写 control.id；game.GetClientUIControl 只吃 control.id；
--          静态控件走 script.object:GetChild / FindChild，只有索引时遍历子树按 prefabIndex 匹配。
-- 禁用：control.Id/controlId/ControlId、GetClientUIRoots/PrintClientUITree 当子树探针。

local M = {}

local MAX_DEPTH = 64

function M.new(deps)
  if type(deps) ~= "table" then
    error("bind.new: deps table required", 2)
  end
  local diag = deps.diag
  if type(diag) ~= "table" or type(diag.log) ~= "function" or type(diag.err) ~= "function" then
    error("bind.new: deps.diag with log/err required", 2)
  end
  local script = deps.script
  if script == nil then
    error("bind.new: deps.script required", 2)
  end

  -- 缓存只放控件；命中前判 alive ~= false（契约 §5）。
  local cache = {}
  local api = {}

  local function fail(op, err)
    diag.err("bind", op, err)
    return nil, err
  end

  local function host_object()
    local ok, obj = pcall(function()
      return script.object
    end)
    if not ok then
      return nil, "read script.object failed: " .. tostring(obj)
    end
    if obj == nil then
      return nil, "script.object is nil"
    end
    return obj
  end

  local function invoke(target, method, ...)
    local ok, fn = pcall(function()
      return target[method]
    end)
    if not ok then
      return false, "read " .. method .. " failed: " .. tostring(fn)
    end
    if type(fn) ~= "function" then
      return false, method .. " is not a function"
    end
    local call_ok, result = pcall(fn, target, ...)
    if not call_ok then
      return false, method .. " failed: " .. tostring(result)
    end
    return true, result
  end

  -- game 的方法按点号调用（game.GetClientUIControl(id)），不传 self。
  local function invoke_free(target, method, ...)
    local ok, fn = pcall(function()
      return target[method]
    end)
    if not ok then
      return false, "read " .. method .. " failed: " .. tostring(fn)
    end
    if type(fn) ~= "function" then
      return false, method .. " is not a function"
    end
    local call_ok, result = pcall(fn, ...)
    if not call_ok then
      return false, method .. " failed: " .. tostring(result)
    end
    return true, result
  end

  local function cache_get(key)
    local hit = cache[key]
    if hit == nil then
      return nil
    end
    local ok, alive = pcall(function()
      return hit.alive
    end)
    if not ok then
      cache[key] = nil
      return nil
    end
    if alive == false then
      cache[key] = nil
      return nil
    end
    return hit
  end

  local function node_children(node)
    local ok, result = invoke(node, "GetChildren")
    if not ok then
      return nil, result
    end
    if result == nil then
      return {}
    end
    if type(result) ~= "table" then
      return nil, "GetChildren returned " .. type(result)
    end
    return result
  end

  function api.child(name)
    if type(name) ~= "string" or name == "" then
      return fail("child", "child name must be a non-empty string")
    end
    local key = "child:" .. name
    local hit = cache_get(key)
    if hit ~= nil then
      return hit
    end
    local object, oerr = host_object()
    if object == nil then
      return fail("child", oerr)
    end
    local ok, result = invoke(object, "GetChild", name)
    if not ok then
      return fail("child", result)
    end
    if result == nil then
      return fail("child", "child not found: " .. name)
    end
    cache[key] = result
    diag.log("bind", "child", true)
    return result
  end

  function api.find(path)
    if type(path) ~= "string" or path == "" then
      return fail("find", "find path must be a non-empty string")
    end
    local key = "find:" .. path
    local hit = cache_get(key)
    if hit ~= nil then
      return hit
    end
    local object, oerr = host_object()
    if object == nil then
      return fail("find", oerr)
    end
    local ok, result = invoke(object, "FindChild", path)
    if not ok then
      return fail("find", result)
    end
    if result == nil then
      return fail("find", "child path not found: " .. path)
    end
    cache[key] = result
    diag.log("bind", "find", true)
    return result
  end

  function api.children()
    local object, oerr = host_object()
    if object == nil then
      diag.err("bind", "children", oerr)
      return {}
    end
    local ok, result = invoke(object, "GetChildren")
    if not ok then
      diag.err("bind", "children", result)
      return {}
    end
    if result == nil then
      diag.err("bind", "children", "GetChildren returned nil")
      return {}
    end
    if type(result) ~= "table" then
      diag.err("bind", "children", "GetChildren returned " .. type(result))
      return {}
    end
    diag.log("bind", "children", true)
    return result
  end

  function api.param(key)
    if type(key) ~= "string" or key == "" then
      return fail("param", "param key must be a non-empty string")
    end
    local ok, value = invoke(script, "GetParam", key)
    if not ok then
      return fail("param", value)
    end
    if value == nil then
      return fail("param", "param missing: " .. key)
    end
    diag.log("bind", "param", true)
    return value
  end

  function api.runtime_id(control)
    if control == nil then
      return fail("runtime_id", "control is required")
    end
    local ok, value = pcall(function()
      return control.id
    end)
    if not ok then
      return fail("runtime_id", "read control.id failed: " .. tostring(value))
    end
    if value == nil then
      return fail("runtime_id", "control.id is nil (lowercase id is the runtime id)")
    end
    diag.log("bind", "runtime_id", true)
    return value
  end

  function api.by_prefab(idx, root)
    if type(idx) ~= "number" then
      return fail("by_prefab", "prefabIndex must be a number")
    end
    local base = root
    if base == nil then
      local object, oerr = host_object()
      if object == nil then
        return fail("by_prefab", oerr)
      end
      base = object
    end

    local key = "prefab:" .. tostring(idx) .. ":" .. tostring(base)
    local hit = cache_get(key)
    if hit ~= nil then
      return hit
    end

    local stack = { { node = base, depth = 0 } }
    local visited = {}
    while #stack > 0 do
      local item = table.remove(stack)
      local node = item.node
      if node ~= nil and not visited[node] then
        visited[node] = true
        local ok, prefab = pcall(function()
          return node.prefabIndex
        end)
        if not ok then
          return fail("by_prefab", "read prefabIndex failed: " .. tostring(prefab))
        end
        if prefab == idx then
          cache[key] = node
          diag.log("bind", "by_prefab", true)
          return node
        end
        if item.depth < MAX_DEPTH then
          local children, cerr = node_children(node)
          if children == nil then
            return fail("by_prefab", cerr)
          end
          for i = #children, 1, -1 do
            local child = children[i]
            if child ~= nil then
              stack[#stack + 1] = { node = child, depth = item.depth + 1 }
            end
          end
        end
      end
    end
    return fail("by_prefab", "prefabIndex not found: " .. tostring(idx))
  end

  function api.by_id(id)
    if type(id) ~= "number" then
      return fail("by_id", "runtime id must be a number")
    end
    local key = "id:" .. tostring(id)
    local hit = cache_get(key)
    if hit ~= nil then
      return hit
    end
    local g = game
    if g == nil then
      return fail("by_id", "game global is nil")
    end
    local ok, result = invoke_free(g, "GetClientUIControl", id)
    if not ok then
      return fail("by_id", result)
    end
    if result == nil then
      return fail("by_id", "no control for runtime id " .. tostring(id) .. " (GetParam returns prefabIndex, not a runtime id)")
    end
    cache[key] = result
    diag.log("bind", "by_id", true)
    return result
  end

  function api.resolve(key, opts)
    if opts ~= nil and type(opts) ~= "table" then
      return fail("resolve", "opts must be a table")
    end
    opts = opts or {}
    if opts.name ~= nil then
      local control, cerr = api.child(opts.name)
      if control == nil then
        return nil, cerr
      end
      diag.log("bind", "resolve", true, "name=" .. tostring(opts.name))
      return control
    end
    if opts.path ~= nil then
      local control, cerr = api.find(opts.path)
      if control == nil then
        return nil, cerr
      end
      diag.log("bind", "resolve", true, "path=" .. tostring(opts.path))
      return control
    end
    if type(key) ~= "string" or key == "" then
      return fail("resolve", "key is required when opts.name/path are absent")
    end
    local idx, perr = api.param(key)
    if idx == nil then
      return nil, perr
    end
    local control, berr = api.by_prefab(idx)
    if control == nil then
      return nil, berr
    end
    diag.log("bind", "resolve", true, "key=" .. key)
    return control
  end

  function api.clear()
    cache = {}
    return true
  end

  return api
end

return M

-- qianxing/lua/boot.lua — 生命周期相位机（契约 §4）。
-- 形态：local M = {}; function M.new(deps) ... return api end; return M
-- 相位：load / OnInit / OnEnable / OnStart / OnUpdate / OnLevelUpdate / OnDisable / OnDestroy
-- 只有 OnStart / OnUpdate / OnLevelUpdate 允许实例化控件（FD-0001 的模板实例化前置判据）。

local M = {}

local PHASE_SET = {
  load = true,
  OnInit = true,
  OnEnable = true,
  OnStart = true,
  OnUpdate = true,
  OnLevelUpdate = true,
  OnDisable = true,
  OnDestroy = true,
}

local INSTANTIABLE = {
  OnStart = true,
  OnUpdate = true,
  OnLevelUpdate = true,
}

function M.new(deps)
  if type(deps) ~= "table" then
    error("boot.new: deps table required", 2)
  end
  local diag = deps.diag
  if type(diag) ~= "table" or type(diag.log) ~= "function" or type(diag.err) ~= "function" then
    error("boot.new: deps.diag with log/err required", 2)
  end

  local current = "load"
  local api = {}

  function api.enter(phase)
    if type(phase) ~= "string" or not PHASE_SET[phase] then
      local err = "unknown phase: " .. tostring(phase)
      diag.err("boot", "enter", err)
      return nil, err
    end
    current = phase
    diag.log("boot", "enter", true, phase)
    return true
  end

  function api.phase()
    return current
  end

  function api.is(phase)
    return current == phase
  end

  function api.can_instantiate()
    return INSTANTIABLE[current] == true
  end

  function api.guard(op, fn)
    local label = op
    if label == nil then
      label = "guard"
    end
    if type(fn) ~= "function" then
      local err = "fn must be a function"
      diag.err("boot", label, err)
      return false, err
    end
    return diag.try("boot", label, fn)
  end

  return api
end

return M

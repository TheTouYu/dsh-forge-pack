-- qianxing/lua/tests/api-runner.lua — QAX 官方 API 矩阵 runner 的静态模板。
--
-- 由 api-suite.mjs 读取并内联进 api-suite.lua；本文件自身可被 luac5.3 -p 校验。
-- 生成物形态：
--   local QAXT = (function() <本文件> end)()
--   QAXT.boot(SUITE_DATA, BEHAVIOR)
--
-- 设计约束（API-TEST-CONTRACT.md §3/§5/§9）：
--   * 每条 case 一行 [qax-test]；expect/actual 不含空格；单条失败不中断；
--   * T 上下文：T.ctl/T.root/T.enum/T.after/T.approx/T.cap/T.note/T.template；
--   * OnUpdate 累计 dt 驱动定时队列（模拟器快进也能触发）；
--   * OnDestroy 输出 phase=exit + summary；未返回的 deferred 记 FAIL（不静默丢）。
--   * 生命周期 case 在对应相位进入时自动记 PASS（有 behavior 时改跑 behavior）。
--
-- 注意：本文件用 _ENV 安装生命周期全局函数，不使用 _G（沙箱里 _G 可能是副本）。

local QAXT = {}

local ENV = _ENV or _G

local PHASE_NAME = { i = 'init', s = 'start', f = 'frame', d = 'deferred', n = 'input', x = 'exit' }
local TYPE_ALIAS = {
  n = 'number', i = 'integer', b = 'boolean', s = 'string',
  c = 'ColorValue', f = 'function', a = 'any', o = 'ClientUIBaseControl',
  k = 'callable',
}

local S = {
  data = nil,
  behaviors = {},
  cases = {},
  caseById = {},
  byPhase = {},
  lifeByPhase = {},
  classCtl = {},
  capById = {},
  caps = {},
  templates = {},
  root = nil,
  now = 0,
  firstFrame = false,
  started = false,
  done = false,
  phaseLogged = {},
  lifeDone = {},
  timers = {},
  pending = {},
  deferredResults = {},
  current = nil,
  reported = {},
  counts = { total = 0, pass = 0, fail = 0, skip = 0 },
  instances = {},
  suiteName = 'auto',
}

local function log(line)
  pcall(print, line)
end

local function flat(value, max)
  if value == nil then return '-' end
  local text = tostring(value)
  text = text:gsub('[\r\n\t]+', ' ')
  text = text:gsub('%s+', '_')
  if text == '' then text = '-' end
  if max and #text > max then text = text:sub(1, max) .. '~' end
  return text
end

local function oneLine(value, max)
  if value == nil then return '-' end
  local text = tostring(value)
  text = text:gsub('[\r\n]+', '; ')
  if text == '' then text = '-' end
  if max and #text > max then text = text:sub(1, max) .. '~' end
  return text
end

local function valueText(value)
  local kind = type(value)
  if value == nil then return 'nil' end
  if kind == 'string' then return value end
  if kind == 'number' or kind == 'boolean' then return tostring(value) end
  if kind == 'table' then
    if value.Name then return tostring(value.Name) end
    if value.FullName then return tostring(value.FullName) end
    return 'table'
  end
  local ok, text = pcall(tostring, value)
  if ok then return text end
  return kind
end

local function try(fn, ...)
  local ok, result = pcall(fn, ...)
  if ok then return result end
  return nil
end

local function getScript()
  local scriptValue = ENV.script
  if scriptValue then return scriptValue end
  return nil
end

local function resolveRoot()
  local scriptValue = getScript()
  if scriptValue then
    local object = try(function() return scriptValue.object end)
    if object then return object end
  end
  local gameTable = ENV.game
  if gameTable and type(gameTable.GetClientUIRoots) == 'function' then
    local roots = try(function() return gameTable.GetClientUIRoots() end)
    if type(roots) == 'table' and roots[1] then return roots[1] end
  end
  return nil
end

-- ---------------------------------------------------------------------------
-- T 上下文
-- ---------------------------------------------------------------------------
local T = {}

T.root = nil

function T.ctl(name)
  if type(name) ~= 'string' or name == '' then return nil end
  local root = S.root
  if root then
    local ok, child = pcall(function() return root:GetChild(name) end)
    if ok and child then return child end
    local okChildren, children = pcall(function() return root:GetChildren() end)
    if okChildren and type(children) == 'table' then
      local queue = {}
      for i = 1, #children do queue[#queue + 1] = children[i] end
      local seen = {}
      local visited = 0
      local index = 1
      while index <= #queue and visited < 256 do
        local control = queue[index]
        index = index + 1
        if control and not seen[control] then
          seen[control] = true
          visited = visited + 1
          local okName, controlName = pcall(function() return control.name end)
          if okName and controlName == name then return control end
          local okKids, kids = pcall(function() return control:GetChildren() end)
          if okKids and type(kids) == 'table' then
            for i = 1, #kids do queue[#queue + 1] = kids[i] end
          end
        end
      end
    end
  end
  local gameTable = ENV.game
  if gameTable and type(gameTable.FindClientUIRoot) == 'function' then
    local ok, found = pcall(gameTable.FindClientUIRoot, name)
    if ok and found then return found end
  end
  return nil
end

function T.enum(path)
  if type(path) ~= 'string' or path == '' then return nil end
  local enumType, name = path:match('^([^.]+)%.(.+)$')
  if not enumType then enumType, name = 'EaseType', path end
  local enumLib = ENV.Enum
  if not enumLib or not enumLib[enumType] then return nil end
  return enumLib[enumType][name]
end

function T.after(seconds, fn)
  if type(fn) ~= 'function' then return nil end
  local caseId = S.current
  if not caseId then return nil end
  local delay = tonumber(seconds) or 0
  if delay < 0 then delay = 0 end
  S.pending[caseId] = (S.pending[caseId] or 0) + 1
  S.timers[#S.timers + 1] = { due = S.now + delay, fn = fn, id = caseId }
  return true
end

function T.approx(a, b, eps)
  if type(a) ~= 'number' or type(b) ~= 'number' then return false end
  local tolerance = tonumber(eps) or 1e-6
  return math.abs(a - b) <= tolerance
end

function T.cap(id)
  if type(id) ~= 'string' then return nil end
  return S.capById[id]
end

function T.usable(id)
  local status = S.capById[id]
  return status == 'supported' or status == 'partial'
end

function T.note(message)
  local caseId = S.current or '-'
  local text = oneLine(message, 240)
  log('[qax-test] note case=' .. flat(caseId) .. ' msg=' .. text)
  return true
end

function T.template(name)
  if type(name) ~= 'string' or name == '' then return nil end
  local index = S.templates[name]
  if type(index) == 'number' then return index end
  local scriptValue = getScript()
  if scriptValue then
    local param = try(function() return scriptValue:GetParam('tpl_' .. name) end)
    if type(param) == 'number' then return param end
    param = try(function() return scriptValue:GetParam(name) end)
    if type(param) == 'number' then return param end
  end
  return nil
end

function T.pass(actual)
  return true, actual or 'ok'
end

function T.fail(actual, err)
  return false, actual or '-', err or 'assert-false'
end

function T.skip(reason)
  return 'skip', reason or 'not-applicable'
end

-- ---------------------------------------------------------------------------
-- 结果输出
-- ---------------------------------------------------------------------------
local function defaultExpect(case)
  local kind = case.k
  local expectedType = case.t or 'value'
  if kind == 'e' or kind == 'n' then return 'enumitem' end
  if kind == 'f' then return 'type:' .. expectedType end
  if kind == 'w' then return 'write:' .. expectedType end
  if kind == 'm' or kind == 'g' or kind == 'v' then return 'function' end
  if kind == 'i' then return 'alive+GetChildren' end
  if kind == 'c' then return 'present' end
  if kind == 't' then return 'writable:' .. expectedType end
  if kind == 'l' then return 'entered' end
  if kind == 'p' then return 'checked' end
  return 'ok'
end

local function finish(case, status, actual, err, reason)
  if not case or not case.id then return end
  local id = case.id
  if S.reported[id] then
    log('[qax-test] warn=duplicate case=' .. flat(id))
    return
  end
  S.reported[id] = status
  S.counts.total = S.counts.total + 1
  local expected = flat(case.e or defaultExpect(case), 120)
  if status == 'skip' then
    S.counts.skip = S.counts.skip + 1
    log('[qax-test] case=' .. flat(id) .. ' skip=1 reason=' .. flat(reason or 'not-applicable', 100))
    return
  end
  if status == 'pass' then
    S.counts.pass = S.counts.pass + 1
    log('[qax-test] case=' .. flat(id) .. ' pass=1 expect=' .. expected .. ' actual=' .. flat(actual or 'ok', 200))
    return
  end
  S.counts.fail = S.counts.fail + 1
  log('[qax-test] case=' .. flat(id) .. ' pass=0 expect=' .. expected .. ' actual=' .. flat(actual or '-', 200) .. ' err=' .. oneLine(err or 'assert-false', 240))
end

local function cancelTimers(caseId)
  local kept = {}
  for i = 1, #S.timers do
    if S.timers[i].id ~= caseId then kept[#kept + 1] = S.timers[i] end
  end
  S.timers = kept
  S.pending[caseId] = nil
end

local function applyResult(case, first, second, third)
  if first == true then
    finish(case, 'pass', second or 'ok')
    return
  end
  if first == false then
    finish(case, 'fail', second or '-', third or 'assert-false')
    return
  end
  if first == 'skip' then
    finish(case, 'skip', nil, nil, second or 'not-applicable')
    return
  end
  finish(case, 'fail', '-', 'bad-return:' .. type(first))
end

local function runBehavior(case, fn)
  S.current = case.id
  local ok, first, second, third = pcall(fn, T)
  S.current = nil
  if not ok then
    if S.pending[case.id] then cancelTimers(case.id) end
    finish(case, 'fail', '-', 'lua-error: ' .. oneLine(first, 220))
    return
  end
  local waiting = S.pending[case.id] or 0
  if waiting > 0 then
    if first == 'deferred' or first == nil then return end
    cancelTimers(case.id)
    finish(case, 'fail', '-', 'deferred-required')
    return
  end
  applyResult(case, first, second, third)
end

local runAuto

local function missingCapability(case)
  local pre = case.p
  if type(pre) ~= 'table' then return nil end
  for i = 1, #pre do
    local entry = S.caps[pre[i]]
    if entry and entry[2] == 'missing' then return entry[1] end
  end
  return nil
end

local function runCase(case)
  if S.reported[case.id] then return end
  local missing = missingCapability(case)
  if missing then
    finish(case, 'skip', nil, nil, 'cap:' .. missing)
    return
  end
  local behavior = S.behaviors[case.id]
  if type(behavior) == 'function' then
    runBehavior(case, behavior)
  else
    runAuto(case)
  end
end

local function runPhase(phaseCode)
  local list = S.byPhase[phaseCode]
  if not list or #list == 0 then return end
  local phaseName = PHASE_NAME[phaseCode] or phaseCode
  if not S.phaseLogged[phaseName] then
    S.phaseLogged[phaseName] = true
    log('[qax-test] phase=' .. phaseName .. ' ready suite=' .. S.suiteName)
  end
  for i = 1, #list do
    if not S.reported[list[i].id] then
      pcall(runCase, list[i])
    end
  end
end

-- ---------------------------------------------------------------------------
-- 自动 case
-- ---------------------------------------------------------------------------
local function classControl(className)
  local controlName = S.classCtl[className]
  if controlName and controlName ~= '' then
    local control = T.ctl(controlName)
    if control then return control end
  end
  if className == 'ClientUIBaseControl' or className == 'ClientUIContainerControl' then
    return S.root
  end
  return nil
end

local function typeMatches(value, expectedType)
  if expectedType == nil or expectedType == '' then return true, type(value) end
  local actualType = type(value)
  if expectedType == 'boolean' then return actualType == 'boolean', actualType end
  if expectedType == 'number' then return actualType == 'number', actualType end
  if expectedType == 'integer' then
    if actualType ~= 'number' then return false, actualType end
    local integral = (value == math.floor(value))
    return integral, (integral and 'integer' or 'number')
  end
  if expectedType == 'string' then return actualType == 'string', actualType end
  if expectedType == 'function' then return actualType == 'function', actualType end
  if expectedType == 'ColorValue' then
    if value == nil then return false, 'nil' end
    return true, actualType
  end
  if expectedType == 'ClientUIBaseControl' then
    if value == nil then return true, 'nil' end
    return actualType == 'userdata' or actualType == 'table', actualType
  end
  if expectedType:sub(1, 5) == 'Enum.' then
    if value == nil then return true, 'nil' end
    local itemType = actualType
    if itemType == 'userdata' or itemType == 'table' then
      local name = value.Name
      if name == nil and type(value.FullName) == 'string' then
        name = value.FullName:match('%.([^.]+)$')
      end
      if name == nil then return false, 'no-name', 'enumitem-without-name' end
    end
    return true, 'EnumItem'
  end
  if expectedType == 'any' or expectedType == 'table' then return true, actualType end
  if expectedType == 'callable' then return true, actualType end
  return true, actualType
end

local function firstEnumValue(enumType)
  local enumLib = ENV.Enum
  if not enumLib or not enumLib[enumType] then return nil end
  local group = enumLib[enumType]
  for _, item in pairs(group) do return item end
  return nil
end

local function numericOriginal(original)
  if type(original) == 'number' then return original end
  return 0
end

local function writeTarget(field, expectedType, original)
  if expectedType == 'boolean' then return not (original == true) end
  if expectedType == 'integer' then
    if field == 'fontSize' or field == 'minimumFontSize' then
      return math.floor(numericOriginal(original)) + 1
    end
    return math.floor(numericOriginal(original)) + 1
  end
  if expectedType == 'number' then
    local base = numericOriginal(original)
    if field == 'scrollProgress' or field == 'fillAmount'
      or field == 'anchorMinX' or field == 'anchorMinY'
      or field == 'anchorMaxX' or field == 'anchorMaxY'
      or field == 'pivotX' or field == 'pivotY' then
      if base > 0.5 then return base - 0.25 end
      return base + 0.25
    end
    return base + 1
  end
  if expectedType == 'string' then return 'qax-test' end
  if expectedType == 'ColorValue' then
    local color = ENV.Color
    if type(color) == 'function' or type(color) == 'table' then
      local ok, value = pcall(color, 10, 20, 30, 255)
      if ok then return value end
    end
    return nil
  end
  if expectedType and expectedType:sub(1, 5) == 'Enum.' then
    return firstEnumValue(expectedType:sub(6))
  end
  if expectedType == 'ClientUIBaseControl' then return original end
  return nil
end

local function matchWritten(field, expectedType, original, target, readback)
  if readback == nil then return false, 'nil' end
  if expectedType == 'boolean' or expectedType == 'string' then return readback == target, valueText(readback) end
  if expectedType == 'integer' then return readback == target, valueText(readback) end
  if expectedType == 'number' then return T.approx(readback, target, 1e-4), valueText(readback) end
  if expectedType == 'ColorValue' then
    local color = ENV.Color
    if type(color) == 'table' and type(color.ToRGBA) == 'function' then
      local ok, r, g, b, a = pcall(color.ToRGBA, readback)
      if ok and type(r) == 'number' then
        local matched = (r == 10 and g == 20 and b == 30 and a == 255)
        return matched, 'rgba=' .. tostring(r) .. ',' .. tostring(g) .. ',' .. tostring(b) .. ',' .. tostring(a) .. ';target=10,20,30,255'
      end
    end
    return readback ~= nil, 'weak-color:' .. valueText(readback)
  end
  if expectedType and expectedType:sub(1, 5) == 'Enum.' then
    if type(readback) == 'table' or type(readback) == 'userdata' then
      local name = readback.Name
      local targetName = target and target.Name
      local matched = (name == targetName) or (readback.FullName == (target and target.FullName)) or (readback == target)
      return matched, 'Name=' .. valueText(name)
    end
    return readback == target, valueText(readback)
  end
  return readback == target, valueText(readback)
end

local function fieldWrite(control, field, expectedType)
  if not control then return false, '-', 'no-control' end
  local okOriginal, original = pcall(function() return control[field] end)
  if not okOriginal then return false, '-', 'read-error:' .. oneLine(original, 160) end
  if field == 'parent' and original == nil then
    return 'skip', 'not-applicable'
  end
  local target = writeTarget(field, expectedType, original)
  if target == nil then return 'skip', 'not-applicable' end
  local okSet, setError = pcall(function() control[field] = target end)
  if not okSet then return false, '-', 'write-error:' .. oneLine(setError, 160) end
  local okRead, readback = pcall(function() return control[field] end)
  if not okRead then return false, '-', 'readback-error:' .. oneLine(readback, 160) end
  local matched, detail = matchWritten(field, expectedType, original, target, readback)
  local restoreNote = ''
  local okRestore = pcall(function() control[field] = original end)
  if not okRestore then restoreNote = '|no-restore' end
  return matched, detail .. restoreNote
end

local function enumCase(case)
  local enumType, valueName = case.id:match('^enum%.([^.]+)%.(.+)$')
  if not enumType then return false, '-', 'bad-id' end
  local enumLib = ENV.Enum
  if not enumLib or not enumLib[enumType] then return false, '-', 'enum-missing' end
  local item = enumLib[enumType][valueName]
  if item == nil then return false, '-', 'value-missing' end
  local itemType = type(item)
  if itemType ~= 'userdata' and itemType ~= 'table' then return false, itemType, 'not-enumitem' end
  local itemName = item.Name
  if itemName == nil and type(item.FullName) == 'string' then
    itemName = item.FullName:match('%.([^.]+)$')
  end
  if itemName ~= valueName then return false, 'Name=' .. valueText(itemName), 'name-mismatch' end
  return true, 'Name=' .. valueText(itemName)
end

local function inputEnumCase(case)
  local category, valueName = case.id:match('^input%.([^.]+)%.(.+)$')
  if category ~= 'key' and category ~= 'cursor' and category ~= 'nav' then return false, '-', 'bad-id' end
  local enumType = 'KeyEventType'
  if category == 'cursor' then enumType = 'CursorEventType' end
  if category == 'nav' then enumType = 'ControllerNavigationEventType' end
  local enumLib = ENV.Enum
  if not enumLib or not enumLib[enumType] then return false, '-', 'enum-missing' end
  local item = enumLib[enumType][valueName]
  if item == nil then return false, '-', 'value-missing' end
  local itemType = type(item)
  if itemType ~= 'userdata' and itemType ~= 'table' then return false, itemType, 'not-enumitem' end
  local itemName = item.Name
  if itemName == nil and type(item.FullName) == 'string' then
    itemName = item.FullName:match('%.([^.]+)$')
  end
  if itemName ~= valueName then return false, 'Name=' .. valueText(itemName), 'name-mismatch' end
  return true, 'Name=' .. valueText(itemName)
end

local function fieldReadCase(case)
  local className, field = case.id:match('^([^.]+)%.field%.([^.]+)$')
  if not className then return false, '-', 'bad-id' end
  local control = classControl(className)
  if not control then return false, '-', 'no-control' end
  local ok, value = pcall(function() return control[field] end)
  if not ok then return false, '-', oneLine(value, 160) end
  local matched, actualType = typeMatches(value, case.t)
  if not matched then return false, actualType .. '=' .. valueText(value), 'type-mismatch' end
  return true, actualType .. '=' .. valueText(value)
end

local function fieldWriteCase(case)
  local className, field = case.id:match('^([^.]+)%.field%.([^.]+)%.write$')
  if not className then return false, '-', 'bad-id' end
  return fieldWrite(classControl(className), field, case.t)
end

local function methodCase(case)
  local className, member = case.id:match('^([^.]+)%.method%.(.+)$')
  if not className then return false, '-', 'bad-id' end
  local control = classControl(className)
  if not control then return false, '-', 'no-control' end
  member = member:match('^([%w_]+)') or member
  local ok, value = pcall(function() return control[member] end)
  if not ok then return false, '-', oneLine(value, 160) end
  if type(value) ~= 'function' then return false, type(value), 'not-function' end
  return true, 'function'
end

local function eventCase(case)
  local className, eventName = case.id:match('^([^.]+)%.event%.([^.]+)$')
  if not className then return false, '-', 'bad-id' end
  local control = classControl(className)
  if not control then return false, '-', 'no-control' end
  local enumType, addMethod, removeMethod
  if eventName == 'key' then
    enumType, addMethod, removeMethod = 'KeyEventType', 'AddKeyEventListener', 'RemoveKeyEventListener'
  elseif eventName == 'navigation' then
    enumType, addMethod, removeMethod = 'ControllerNavigationEventType', 'AddNavigationEventListener', 'RemoveNavigationEventListener'
  elseif eventName == 'cursor' then
    enumType, addMethod, removeMethod = 'CursorEventType', 'AddCursorEventListener', 'RemoveCursorEventListener'
  else
    return false, '-', 'unknown-event'
  end
  local enumLib = ENV.Enum
  local group = enumLib and enumLib[enumType]
  if not group then return false, '-', 'enum-missing' end
  local sample = firstEnumValue(enumType)
  if not sample then return false, '-', 'enum-empty' end
  local add = control[addMethod]
  local remove = control[removeMethod]
  if type(add) ~= 'function' then return false, type(add), 'no-add' end
  if type(remove) ~= 'function' then return false, type(remove), 'no-remove' end
  local callback = function() return false end
  local okAdd, addError = pcall(add, control, sample, callback)
  if not okAdd then return false, '-', 'add-error:' .. oneLine(addError, 160) end
  pcall(remove, control, sample, callback)
  return true, eventName .. ':' .. valueText(sample.Name)
end

local function inheritCase(case)
  local className = case.id:match('^inherit%.([^.]+)$')
  if not className then return false, '-', 'bad-id' end
  local control = classControl(className)
  if not control then return false, '-', 'no-control' end
  local okField, alive = pcall(function() return control.alive end)
  local okMethod, getter = pcall(function() return control.GetChildren end)
  if not okField then return false, '-', 'alive-read-error' end
  if alive == nil then return false, 'nil', 'alive-missing' end
  if not okMethod or type(getter) ~= 'function' then return false, type(getter), 'GetChildren-missing' end
  return true, 'alive=' .. valueText(alive) .. ';GetChildren=function'
end

local function gameMethodCase(case)
  local name = case.id:match('^game%.method%.(.+)$')
  if not name then return false, '-', 'bad-id' end
  name = name:match('^([%w_]+)') or name
  local gameTable = ENV.game
  if not gameTable then return false, '-', 'no-game' end
  local ok, value = pcall(function() return gameTable[name] end)
  if not ok then return false, '-', oneLine(value, 160) end
  if type(value) ~= 'function' then return false, type(value), 'not-function' end
  return true, 'function'
end

local function cursorData()
  if S.instances.CursorEventData ~= nil then return S.instances.CursorEventData end
  local control = T.ctl('t_cursor')
  if not control then return nil end
  local enumLib = ENV.Enum
  local cursorEnum = enumLib and enumLib.CursorEventType
  if not cursorEnum or not cursorEnum.CursorDown then return nil end
  local captured = nil
  local callback = function(data) captured = data end
  local okAdd = pcall(function() control:AddCursorEventListener(cursorEnum.CursorDown, callback) end)
  if not okAdd then return nil end
  pcall(function() control:SimulateCursorClick() end)
  pcall(function() control:RemoveCursorEventListener(cursorEnum.CursorDown, callback) end)
  if captured then S.instances.CursorEventData = captured end
  return captured
end

local function classInstance(className)
  if className == 'Script' then return ENV.script end
  if className == 'Color' then return ENV.Color end
  if className == 'EnumItem' then
    local enumLib = ENV.Enum
    if enumLib and enumLib.EaseType then return enumLib.EaseType.Linear end
    return nil
  end
  if className == 'CursorEventData' then return cursorData() end
  if className == 'Tween' or className == 'TweenSequence' or className == 'ServerSignal' then
    if S.instances[className] ~= nil then return S.instances[className] end
    local gameTable = ENV.game
    if not gameTable then return nil end
    local ok, instance
    if className == 'Tween' then
      ok, instance = pcall(gameTable.Tween, T.root, { anchoredPositionX = 0 }, 0.05)
    elseif className == 'TweenSequence' then
      ok, instance = pcall(gameTable.TweenSequence)
    else
      ok, instance = pcall(gameTable.ServerSignal, 'qax_ping')
    end
    if ok and instance then S.instances[className] = instance end
    return ok and instance or nil
  end
  return nil
end

local function classMemberCase(case)
  local className, memberKind, member = case.id:match('^([^.]+)%.([^.]+)%.(.+)$')
  if not className or (memberKind ~= 'field' and memberKind ~= 'method') then return false, '-', 'bad-id' end
  local instance = classInstance(className)
  if instance == nil then return false, '-', 'no-instance' end
  if memberKind == 'method' then
    if className == 'Color' and member == 'Color' then
      local metatable = try(function() return getmetatable(instance) end)
      if metatable and metatable.__call then return true, 'callable' end
      local ok = pcall(function() return instance(1, 2, 3, 255) end)
      if ok then return true, 'callable' end
      return false, type(instance), 'not-callable'
    end
    local ok, value = pcall(function() return instance[member] end)
    if not ok then return false, '-', oneLine(value, 160) end
    if type(value) ~= 'function' then return false, type(value), 'not-function' end
    return true, 'function'
  end
  local ok, value = pcall(function() return instance[member] end)
  if not ok then return false, '-', oneLine(value, 160) end
  if value == nil then return false, 'nil', 'field-missing' end
  local matched, actualType = typeMatches(value, case.t)
  if not matched then return false, actualType .. '=' .. valueText(value), 'type-mismatch' end
  return true, actualType .. '=' .. valueText(value)
end

local function tweenableCase(case)
  local field = case.id:match('^tweenable%.(.+)$')
  if not field then return false, '-', 'bad-id' end
  local className = case.tw or (S.data and S.data.tw and S.data.tw[field]) or 'ClientUIBaseControl'
  local control = classControl(className)
  if not control then
    control = T.ctl('t_image') or S.root
  end
  if not control then return false, '-', 'no-control' end
  return fieldWrite(control, field, case.t)
end

local PITFALL = {}

PITFALL['lua53'] = function()
  local checks = {
    io == nil,
    coroutine == nil,
    string.dump == nil,
    type(os.time) == 'function',
    type(os.date) == 'function',
    type(os.clock) == 'function',
    type(os.difftime) == 'function',
    type(debug.traceback) == 'function',
    type(math.isnan) == 'function',
    type(math.isinf) == 'function',
  }
  for i = 1, #checks do
    if not checks[i] then return false, 'check-' .. i end
  end
  return true, 'sandbox-lua53'
end

PITFALL['hallucinated-api'] = function()
  local gameTable = ENV.game
  if not gameTable then return false, 'no-game' end
  if gameTable.tween ~= nil then return false, 'game.tween-exists' end
  if type(gameTable.TweenSequence) ~= 'function' then return false, 'TweenSequence-missing' end
  if type(gameTable.GetText) ~= 'function' then return false, 'GetText-missing' end
  if type(gameTable.GetClientUIControl) ~= 'function' then return false, 'GetClientUIControl-missing' end
  if type(gameTable.Tween) ~= 'function' then return false, 'Tween-missing' end
  return true, 'no-hallucinated-api'
end

PITFALL['fill-order'] = function()
  local control = T.ctl('t_image')
  if not control then return false, 'no-image' end
  if type(control.SetFillHorizontal) ~= 'function' then return false, 'SetFillHorizontal-missing' end
  local ok, value = pcall(function() return control.fillAmount end)
  if not ok or type(value) ~= 'number' then return false, 'fillAmount-missing' end
  return true, 'oneshot-fill'
end

PITFALL['container-active-visible'] = function()
  local root = S.root
  if not root then return false, 'no-root' end
  local okActive, activeValue = pcall(function() return root.active end)
  local okVisible, visibleValue = pcall(function() return root.visible end)
  if not okActive or type(activeValue) ~= 'boolean' then return false, 'active-missing' end
  if not okVisible or type(visibleValue) ~= 'boolean' then return false, 'visible-missing' end
  return true, 'active=' .. valueText(activeValue) .. ';visible=' .. valueText(visibleValue)
end

PITFALL['control-id-source'] = function()
  local gameTable = ENV.game
  if not gameTable or type(gameTable.GetClientUIControl) ~= 'function' then return false, 'GetClientUIControl-missing' end
  if type(gameTable.FindClientUIRoot) ~= 'function' then return false, 'FindClientUIRoot-missing' end
  return true, 'id-api'
end

PITFALL['dynamic-create-limit'] = function()
  local gameTable = ENV.game
  if not gameTable or type(gameTable.InstantiateClientUIControl) ~= 'function' then return false, 'Instantiate-missing' end
  if type(gameTable.DestroyClientUIControl) ~= 'function' then return false, 'Destroy-missing' end
  return true, 'template-api'
end

PITFALL['cursor-precursor'] = function()
  local root = S.root
  local cursorControl = T.ctl('t_cursor')
  if not root or not cursorControl then return false, 'no-cursor' end
  local okShow, showValue = pcall(function() return root.showCursor end)
  local okRay, rayValue = pcall(function() return cursorControl.raycastTarget end)
  if not okShow or type(showValue) ~= 'boolean' then return false, 'showCursor-missing' end
  if not okRay or type(rayValue) ~= 'boolean' then return false, 'raycastTarget-missing' end
  return true, 'showCursor=' .. valueText(showValue) .. ';raycast=' .. valueText(rayValue)
end

PITFALL['nav-needs-focus'] = function()
  local gameTable = ENV.game
  if not gameTable or type(gameTable.SetControllerFocus) ~= 'function' then return false, 'SetControllerFocus-missing' end
  if type(gameTable.GetControllerFocus) ~= 'function' then return false, 'GetControllerFocus-missing' end
  return true, 'focus-api'
end

PITFALL['key-handled'] = function()
  local control = S.root
  if not control then return false, 'no-root' end
  if type(control.AddKeyEventListener) ~= 'function' then return false, 'AddKeyEventListener-missing' end
  if type(control.RemoveKeyEventListener) ~= 'function' then return false, 'RemoveKeyEventListener-missing' end
  return true, 'key-api'
end

PITFALL['grid-reuse'] = function()
  local control = T.ctl('t_grid')
  if not control then return false, 'no-grid' end
  if type(control.RefreshItems) ~= 'function' then return false, 'RefreshItems-missing' end
  return true, 'refresh-api'
end

local PITFALL_MANUAL = {
  ['per-frame-print'] = 'not-in-playtest',
  ['script-upload'] = 'not-in-playtest',
  ['log-debug'] = 'not-in-playtest',
  ['reconnect-destroy'] = 'not-in-playtest',
}

local function pitfallCase(case)
  local pitfallId = case.id:match('^pitfall%.(.+)$')
  if not pitfallId then return false, '-', 'bad-id' end
  local check = PITFALL[pitfallId]
  if not check then
    local reason = PITFALL_MANUAL[pitfallId] or 'not-in-playtest'
    return 'skip', reason
  end
  local ok, pass, actual = pcall(check)
  if not ok then return false, '-', 'pitfall-error:' .. oneLine(pass, 160) end
  if pass then return true, actual or 'ok' end
  return false, actual or 'failed', 'pitfall-check'
end

local AUTO = {
  e = enumCase,
  f = fieldReadCase,
  w = fieldWriteCase,
  m = methodCase,
  v = eventCase,
  i = inheritCase,
  g = gameMethodCase,
  c = classMemberCase,
  t = tweenableCase,
  n = inputEnumCase,
  p = pitfallCase,
}

runAuto = function(case)
  local handler = AUTO[case.k]
  if not handler then
    finish(case, 'skip', nil, nil, 'not-applicable')
    return
  end
  local ok, pass, actual, err = pcall(handler, case)
  if not ok then
    finish(case, 'fail', '-', 'runner-error: ' .. oneLine(pass, 200))
    return
  end
  if pass == 'skip' then
    finish(case, 'skip', nil, nil, actual or 'not-applicable')
  elseif pass == true then
    finish(case, 'pass', actual or 'ok')
  else
    finish(case, 'fail', actual or '-', err or 'assert-false')
  end
end

-- ---------------------------------------------------------------------------
-- 定时队列
-- ---------------------------------------------------------------------------
local function finishDeferred(caseId)
  local case = S.caseById[caseId]
  if not case then return end
  local results = S.deferredResults[caseId] or {}
  local actuals = {}
  local errors = {}
  local skips = {}
  local failed = false
  for i = 1, #results do
    local node = results[i]
    if node[1] == true then
      actuals[#actuals + 1] = valueText(node[2] or 'ok')
    elseif node[1] == 'skip' then
      skips[#skips + 1] = node[2] or 'not-applicable'
    else
      failed = true
      actuals[#actuals + 1] = valueText(node[2] or '-')
      errors[#errors + 1] = oneLine(node[3] or 'assert-false', 160)
    end
  end
  S.deferredResults[caseId] = nil
  if failed then
    finish(case, 'fail', table.concat(actuals, '|'), table.concat(errors, '; '))
  elseif #skips > 0 and #actuals == 0 then
    finish(case, 'skip', nil, nil, skips[1])
  elseif #skips > 0 then
    finish(case, 'fail', table.concat(actuals, '|'), 'mixed-skip-pass')
  else
    finish(case, 'pass', table.concat(actuals, '|'))
  end
end

local function runTimer(timer)
  local caseId = timer.id
  local waiting = S.pending[caseId] or 0
  if waiting <= 0 then return end
  local ok, first, second, third = pcall(timer.fn)
  if not ok then
    S.pending[caseId] = nil
    finish(S.caseById[caseId], 'fail', 'error', 'deferred-error: ' .. oneLine(first, 200))
    return
  end
  if first == 'deferred' then
    S.pending[caseId] = nil
    finish(S.caseById[caseId], 'fail', '-', 'bad-return:deferred')
    return
  end
  local results = S.deferredResults[caseId]
  if not results then
    results = {}
    S.deferredResults[caseId] = results
  end
  results[#results + 1] = { first, second, third }
  waiting = waiting - 1
  S.pending[caseId] = waiting
  if waiting == 0 then finishDeferred(caseId) end
end

local function processTimers()
  if #S.timers == 0 then return end
  local ready = {}
  local keep = {}
  for i = 1, #S.timers do
    local timer = S.timers[i]
    if timer.due <= S.now + 1e-9 then
      ready[#ready + 1] = timer
    else
      keep[#keep + 1] = timer
    end
  end
  S.timers = keep
  for i = 1, #ready do
    pcall(runTimer, ready[i])
  end
end

local function flushPending()
  for caseId, waiting in pairs(S.pending) do
    if waiting and waiting > 0 and not S.reported[caseId] then
      finish(S.caseById[caseId], 'fail', 'pending', 'deferred-timeout')
    end
  end
  S.pending = {}
  S.timers = {}
end

-- ---------------------------------------------------------------------------
-- 生命周期
-- ---------------------------------------------------------------------------
local function markLifecycle(phaseName)
  if S.lifeDone[phaseName] then return end
  S.lifeDone[phaseName] = true
  local list = S.lifeByPhase[phaseName]
  if not list then return end
  for i = 1, #list do
    local case = list[i]
    if not S.reported[case.id] then
      local behavior = S.behaviors[case.id]
      if type(behavior) == 'function' then
        runBehavior(case, behavior)
      else
        finish(case, 'pass', 'entered')
      end
    end
  end
end

local function onInit()
  if S.started then return end
  S.started = true
  markLifecycle('OnInit')
  local scriptValue = getScript()
  if scriptValue and type(scriptValue.EnableUpdate) == 'function' then
    pcall(scriptValue.EnableUpdate, scriptValue, true)
  end
  S.phaseLogged.init = true
  log('[qax-test] phase=init ready suite=' .. S.suiteName)
  runPhase('i')
end

local function onStart()
  if not S.started then onInit() end
  markLifecycle('OnStart')
  S.phaseLogged.start = true
  local showCursor = false
  if T.root then
    pcall(function() T.root.showCursor = true end)
    local ok, value = pcall(function() return T.root.showCursor end)
    if ok and value == true then showCursor = true end
  end
  log('[qax-test] phase=start ready suite=' .. S.suiteName .. ' showCursor=' .. (showCursor and 'true' or 'false'))
  runPhase('s')
  if S.byPhase.n and #S.byPhase.n > 0 then
    S.phaseLogged.input = true
    log('[qax-test] phase=input ready suite=' .. S.suiteName)
    runPhase('n')
  end
  if S.byPhase.d and #S.byPhase.d > 0 then
    S.phaseLogged.deferred = true
    log('[qax-test] phase=deferred ready suite=' .. S.suiteName)
    runPhase('d')
  end
end

local function onUpdate(dt)
  if not S.started then return end
  S.now = S.now + math.max(0, tonumber(dt) or 0)
  markLifecycle('OnUpdate')
  if not S.firstFrame then
    S.firstFrame = true
    S.phaseLogged.frame = true
    log('[qax-test] phase=frame ready suite=' .. S.suiteName)
    runPhase('f')
  end
  processTimers()
end

local function onLevelUpdate(_dt)
  if not S.started then return end
  markLifecycle('OnLevelUpdate')
end

local function onEnable()
  markLifecycle('OnEnable')
end

local function onDisable()
  markLifecycle('OnDisable')
end

local function onDestroy()
  if S.done then return end
  S.done = true
  markLifecycle('OnDestroy')
  S.phaseLogged.exit = true
  log('[qax-test] phase=exit ready suite=' .. S.suiteName)
  runPhase('x')
  processTimers()
  flushPending()
  local counts = S.counts
  log(string.format('[qax-test] summary total=%d pass=%d fail=%d skip=%d suite=%s', counts.total, counts.pass, counts.fail, counts.skip, S.suiteName))
end

local function guard(name, fn)
  return function(...)
    local ok, err = pcall(fn, ...)
    if not ok then
      log('[qax-test] runner-error phase=' .. name .. ' err=' .. oneLine(err, 240))
      if name == 'OnDestroy' and not S.done then
        S.done = true
        local counts = S.counts
        log(string.format('[qax-test] summary total=%d pass=%d fail=%d skip=%d suite=%s', counts.total, counts.pass, counts.fail, counts.skip, S.suiteName))
      end
    end
  end
end

local function installLifecycle()
  ENV.OnInit = guard('OnInit', onInit)
  ENV.OnEnable = guard('OnEnable', onEnable)
  ENV.OnStart = guard('OnStart', onStart)
  ENV.OnUpdate = guard('OnUpdate', onUpdate)
  ENV.OnLevelUpdate = guard('OnLevelUpdate', onLevelUpdate)
  ENV.OnDisable = guard('OnDisable', onDisable)
  ENV.OnDestroy = guard('OnDestroy', onDestroy)
end

-- ---------------------------------------------------------------------------
-- boot
-- ---------------------------------------------------------------------------
local function decodeType(value, code)
  if value == nil or value == '' then
    if code == 'e' or code == 'n' then return 'EnumItem' end
    if code == 'm' or code == 'g' or code == 'v' then return 'function' end
    return ''
  end
  if type(value) == 'string' and value:sub(1, 2) == 'e:' then
    return 'Enum.' .. value:sub(3)
  end
  return TYPE_ALIAS[value] or value
end

local function normalizeCase(raw)
  if type(raw) ~= 'table' then return nil end
  if raw.id ~= nil then return raw end
  local case = {
    id = raw[1],
    k = raw[2],
    t = decodeType(raw[3], raw[2]),
    ph = raw[4] or ((raw[2] == 'e' or raw[2] == 'n') and 'i' or 's'),
    p = raw[5],
    tw = raw[6],
  }
  return case
end

function QAXT.boot(data, behaviors)
  if type(data) ~= 'table' then
    log('[qax-test] runner-error err=missing-suite-data')
    return
  end
  S.data = data
  S.suiteName = data.name or 'auto'
  S.behaviors = (type(behaviors) == 'table') and behaviors or {}
  S.classCtl = {}
  for i = 1, #(data.classes or {}) do
    local entry = data.classes[i]
    S.classCtl[entry[1]] = entry[2]
  end
  S.caps = {}
  for i = 1, #(data.caps or {}) do
    local entry = data.caps[i]
    S.caps[i] = entry
    S.capById[entry[1]] = entry[2]
  end
  S.templates = {}
  for i = 1, #(data.templates or {}) do
    local entry = data.templates[i]
    if type(entry[2]) == 'number' then S.templates[entry[1]] = entry[2] end
  end
  S.root = resolveRoot()
  T.root = S.root
  S.caseById = {}
  S.byPhase = {}
  S.lifeByPhase = {}
  S.cases = {}
  local duplicate = 0
  local behaviorCount = 0
  for i = 1, #(data.cases or {}) do
    local case = normalizeCase(data.cases[i])
    if not case or type(case.id) ~= 'string' then
      duplicate = duplicate + 1
    elseif S.caseById[case.id] then
      duplicate = duplicate + 1
      log('[qax-test] warn=duplicate-data case=' .. flat(case.id))
    else
      S.cases[#S.cases + 1] = case
      S.caseById[case.id] = case
      if case.k == 'l' then
        local phaseName = case.id:match('^lifecycle%.([%w_]+)$') or 'OnStart'
        if not S.lifeByPhase[phaseName] then S.lifeByPhase[phaseName] = {} end
        S.lifeByPhase[phaseName][#S.lifeByPhase[phaseName] + 1] = case
      else
        local phaseCode = case.ph or 's'
        if not S.byPhase[phaseCode] then S.byPhase[phaseCode] = {} end
        S.byPhase[phaseCode][#S.byPhase[phaseCode] + 1] = case
      end
      if type(S.behaviors[case.id]) == 'function' then behaviorCount = behaviorCount + 1 end
    end
  end
  installLifecycle()
  log(string.format('[qax-test] suite name=%s cases=%d behaviors=%d classes=%d caps=%d templates=%d duplicates=%d', S.suiteName, #S.cases, behaviorCount, #(data.classes or {}), #(data.caps or {}), #(data.templates or {}), duplicate))
end

return QAXT

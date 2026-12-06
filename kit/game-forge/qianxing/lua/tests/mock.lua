-- qianxing/lua/tests/mock.lua — test doubles for qax modules (Lead-owned).
local M = {}

local EASE_NAMES = {
  "Linear",
  "InSine","OutSine","InOutSine",
  "InQuad","OutQuad","InOutQuad",
  "InCubic","OutCubic","InOutCubic",
  "InQuart","OutQuart","InOutQuart",
  "InQuint","OutQuint","InOutQuint",
  "InExpo","OutExpo","InOutExpo",
  "InCirc","OutCirc","InOutCirc",
  "InBack","OutBack","InOutBack",
  "InElastic","OutElastic","InOutElastic",
  "InBounce","OutBounce","InOutBounce",
}

M.Enum = {
  EaseType = {},
  ImageFillHorizontalType = { Left = "Left", Right = "Right" },
  ImageFillVerticalType = { Top = "Top", Bottom = "Bottom" },
  ImageFillRadial90Type = { Top = "Top", Right = "Right", Bottom = "Bottom", Left = "Left" },
  ImageFillRadialType = { Top = "Top", Right = "Right", Bottom = "Bottom", Left = "Left" },
  CursorEventType = {
    CursorDown = "CursorDown", CursorUp = "CursorUp",
    CursorEnter = "CursorEnter", CursorExit = "CursorExit",
    CursorDrag = "CursorDrag", CursorBeginDrag = "CursorBeginDrag",
    CursorEndDrag = "CursorEndDrag", CursorClick = "CursorClick",
  },
  KeyEventType = {
    MenuConfirmKey = "MenuConfirmKey", MenuBackKey = "MenuBackKey",
    JumpKey = "JumpKey", InteractKey = "InteractKey",
  },
  ParamType = {
    Int = "Int", Float = "Float", String = "String", Bool = "Bool",
    Vector3 = "Vector3", Guid = "Guid", Entity = "Entity",
    PrefabId = "PrefabId", ConfigId = "ConfigId",
  },
}
for _, name in ipairs(EASE_NAMES) do M.Enum.EaseType[name] = "EaseType." .. name end

-- 官方 KeyEventType 命名（Keyboard<Key>Down/Up、Controller<Key>Down/Up）。
-- 生成器按此命名下发 QAX.input.on_key；旧用例里的短名保留不动。
local KEYBOARD_KEYS = {
  "MoveForwardKey", "MoveBackwardKey", "MoveLeftKey", "MoveRightKey",
  "SwitchToWalkOrRunKey", "SprintKey", "JumpKey", "DropKey",
  "OpenShortcutWheelKey", "InteractKey", "NormalAttackKey",
  "CharacterSkill1Key", "CharacterSkill2Key", "CharacterSkill3Key", "CharacterSkill4Key",
  "MenuConfirmKey", "MenuBackKey",
}
local CONTROLLER_KEYS = {
  "SprintKey", "JumpKey", "InteractKey", "NormalAttackKey",
  "CharacterSkill1Key", "CharacterSkill2Key", "CharacterSkill3Key", "CharacterSkill4Key",
  "MenuConfirmKey", "MenuBackKey",
}
M.Enum.KeyboardKeyCode = {}
M.Enum.ControllerKeyCode = {}
for _, name in ipairs(KEYBOARD_KEYS) do
  M.Enum.KeyboardKeyCode[name] = name
  for _, suffix in ipairs({ "Down", "Up" }) do
    local key = "Keyboard" .. name .. suffix
    M.Enum.KeyEventType[key] = key
  end
end
for _, name in ipairs(CONTROLLER_KEYS) do
  M.Enum.ControllerKeyCode[name] = name
  for _, suffix in ipairs({ "Down", "Up" }) do
    local key = "Controller" .. name .. suffix
    M.Enum.KeyEventType[key] = key
  end
end

local function remove_call(list, ev, cb)
  for i = #list, 1, -1 do
    local item = list[i]
    if item.ev == ev and (cb == nil or item.cb == cb) then
      table.remove(list, i)
    end
  end
end

function M.control(opts)
  opts = opts or {}
  local c = {
    name = opts.name or "control",
    prefabIndex = opts.prefabIndex or 0,
    id = opts.id or 1,
    alive = opts.alive ~= false,
    text = opts.text or "",
    visible = true,
    active = true,
    children = opts.children or {},
    fill_calls = {},
    cursor_calls = {},
    key_calls = {},
    grid_calls = {},
    animation_calls = {},
  }
  function c:GetChildren() return self.children end
  function c:GetChild(name)
    for _, child in ipairs(self.children) do
      if child.name == name then return child end
    end
    return nil
  end
  function c:FindChild(path)
    local node = self
    for part in string.gmatch(path, "[^/]+") do
      node = node:GetChild(part)
      if node == nil then return nil end
    end
    return node
  end
  function c:SetVisible(v) self.visible = v and true or false end
  function c:SetActive(v) self.active = v and true or false end
  function c:SetImage(source, imageId) self.image = { source = source, id = imageId } end
  local function fill(mode)
    return function(self, dir, amount)
      self.fill_calls[#self.fill_calls + 1] = { mode = mode, dir = dir, amount = amount }
    end
  end
  c.SetFillHorizontal = fill("h")
  c.SetFillVertical = fill("v")
  c.SetFillRadial90 = fill("r90")
  c.SetFillRadial180 = fill("r180")
  c.SetFillRadial360 = fill("r360")
  function c:RefreshItems(count, cb) self.grid_calls[#self.grid_calls + 1] = { count = count, cb = cb } end
  function c:PlayAnimation() self.animation_calls[#self.animation_calls + 1] = "play" end
  function c:StopAnimation() self.animation_calls[#self.animation_calls + 1] = "stop" end
  function c:AddCursorEventListener(ev, cb) self.cursor_calls[#self.cursor_calls + 1] = { ev = ev, cb = cb } end
  function c:RemoveCursorEventListener(ev, cb) remove_call(self.cursor_calls, ev, cb) end
  function c:RemoveCursorEventListeners(ev) remove_call(self.cursor_calls, ev, nil) end
  function c:RemoveAllCursorEventListeners() self.cursor_calls = {} end
  function c:AddKeyEventListener(ev, cb) self.key_calls[#self.key_calls + 1] = { ev = ev, cb = cb } end
  function c:RemoveKeyEventListener(ev, cb) remove_call(self.key_calls, ev, cb) end
  function c:RemoveKeyEventListeners(ev) remove_call(self.key_calls, ev, nil) end
  function c:RemoveAllKeyEventListeners() self.key_calls = {} end
  return c
end

function M.script(opts)
  opts = opts or {}
  local s = {
    object = opts.object,
    params = opts.params or {},
    path = opts.path or "default_import_file/lua/test",
    scriptMappingId = opts.scriptMappingId or 1073741825,
    handlers = {},
    unregistered = {},
    updates = {},
  }
  function s:GetParam(name) return self.params[name] end
  function s:RegisterServerSignalHandler(name, cb) self.handlers[name] = cb end
  function s:UnregisterServerSignalHandler(name)
    self.handlers[name] = nil
    self.unregistered[#self.unregistered + 1] = name
  end
  function s:EnableUpdate(v) self.updates[#self.updates + 1] = v end
  return s
end

function M.game(opts)
  opts = opts or {}
  local g = { controls = {}, tweens = {}, sequences = {}, signals = {}, audio = {}, next_audio = 100 }
  for _, c in ipairs(opts.controls or {}) do g.controls[c.id] = c end
  function g.GetClientUIControl(id) return g.controls[id] end
  function g.GetClientUIRoots() return {} end
  function g.PrintClientUITree() end
  function g.SetControllerFocus(control) g.focus = control end
  function g.Tween(control, fields, duration)
    local t = {
      control = control, fields = fields, duration = duration,
      played = false, eased = nil, relative = nil, loops = nil, killed = nil,
    }
    function t:SetEase(e) self.eased = e; return self end
    function t:SetRelative(v) self.relative = v; return self end
    function t:SetLoops(n) self.loops = n; return self end
    function t:SetOnComplete(cb) self.on_complete = cb; return self end
    function t:SetOnStepComplete(cb) self.on_step_complete = cb; return self end
    function t:Play() self.played = true; return self end
    function t:Kill(v) self.killed = v; return nil end
    g.tweens[#g.tweens + 1] = t
    return t
  end
  function g.TweenSequence()
    local s = { steps = {}, played = false, killed = nil }
    function s:Append(t) self.steps[#self.steps + 1] = { kind = "tween", value = t }; return self end
    function s:AppendInterval(n) self.steps[#self.steps + 1] = { kind = "interval", value = n }; return self end
    function s:AppendCallback(cb) self.steps[#self.steps + 1] = { kind = "callback", value = cb }; return self end
    function s:Join(t) self.steps[#self.steps + 1] = { kind = "join", value = t }; return self end
    function s:Insert(t, tw) self.steps[#self.steps + 1] = { kind = "insert", value = t, tween = tw }; return self end
    function s:InsertCallback(t, cb) self.steps[#self.steps + 1] = { kind = "insert_callback", value = t, cb = cb }; return self end
    function s:SetOnComplete(cb) self.on_complete = cb; return self end
    function s:Play() self.played = true; return self end
    function s:Kill(v) self.killed = v; return nil end
    g.sequences[#g.sequences + 1] = s
    return s
  end
  function g.ServerSignal(name)
    local s = { name = name, params = {}, sent = false }
    local methods = {
      AddInt = "int", AddFloat = "float", AddString = "string", AddBool = "bool",
      AddVector3 = "vector3", AddGuid = "guid", AddEntity = "entity",
      AddPrefabId = "prefab_id", AddConfigId = "config_id",
    }
    for method in pairs(methods) do
      s[method] = function(self, value)
        self.params[#self.params + 1] = { method = method, value = value }
      end
    end
    function s:SendSignal() self.sent = true end
    g.signals[#g.signals + 1] = s
    return s
  end
  function g.PlayAudio2D(id)
    local instance = g.next_audio
    g.next_audio = instance + 1
    g.audio[instance] = { id = id, alive = true }
    return instance
  end
  function g.StopAudio(instance)
    if g.audio[instance] then g.audio[instance].alive = false end
  end
  function g.IsAudioAlive(instance)
    return g.audio[instance] ~= nil and g.audio[instance].alive == true
  end
  return g
end

function M.install(opts)
  opts = opts or {}
  local g = opts.game or M.game(opts)
  local s = opts.script
  _G.game = g
  _G.script = s
  _G.Enum = M.Enum
  return g, s
end

return M

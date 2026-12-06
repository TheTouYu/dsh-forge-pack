-- ==========================================================================
-- 千星奇域客户端 Lua 脚本 — 像素守塔人
-- 面板：result（结算面板，surface=floating-page）
-- 由 GameForge qianxing 生成：qianxing/generate/lua.mjs
-- 官方 API：mhtakr07vej4 https://act.mihoyo.com/ys/ugc/tutorial/detail/mhtakr07vej4
-- 运行时禁用：io.* / coroutine.* / string.dump（os/debug 仅白名单，见官方文档「三、运行环境」）
-- 挂载：客户端控件容器节点 → 脚本页签 → 添加本脚本（先建客户端脚本映射关联本地文件）
-- ==========================================================================

-- 控件索引：蓝图给出数值时用字面量；否则运行时从「客户端脚本变量」读取（同名变量填模板索引）
local IDX = {}
IDX.result_result_root = script:GetParam("result_result_root") -- 结算容器 / ClientUIContainerControl
IDX.result_result_title = script:GetParam("result_result_title") -- 结算标题 / ClientUITextBoxControl
IDX.result_retry_button = script:GetParam("result_retry_button") -- 再来一次 / ClientUIPresetButtonControl

local CTRL = {}
local tweens = {}
local sequences = {}

local EASE = {
  Linear = Enum.EaseType.Linear,
  InSine = Enum.EaseType.InSine,
  OutSine = Enum.EaseType.OutSine,
  InOutSine = Enum.EaseType.InOutSine,
  InQuad = Enum.EaseType.InQuad,
  OutQuad = Enum.EaseType.OutQuad,
  InOutQuad = Enum.EaseType.InOutQuad,
  InCubic = Enum.EaseType.InCubic,
  OutCubic = Enum.EaseType.OutCubic,
  InOutCubic = Enum.EaseType.InOutCubic,
  InQuart = Enum.EaseType.InQuart,
  OutQuart = Enum.EaseType.OutQuart,
  InOutQuart = Enum.EaseType.InOutQuart,
  InQuint = Enum.EaseType.InQuint,
  OutQuint = Enum.EaseType.OutQuint,
  InOutQuint = Enum.EaseType.InOutQuint,
  InExpo = Enum.EaseType.InExpo,
  OutExpo = Enum.EaseType.OutExpo,
  InOutExpo = Enum.EaseType.InOutExpo,
  InCirc = Enum.EaseType.InCirc,
  OutCirc = Enum.EaseType.OutCirc,
  InOutCirc = Enum.EaseType.InOutCirc,
  InBack = Enum.EaseType.InBack,
  OutBack = Enum.EaseType.OutBack,
  InOutBack = Enum.EaseType.InOutBack,
  InElastic = Enum.EaseType.InElastic,
  OutElastic = Enum.EaseType.OutElastic,
  InOutElastic = Enum.EaseType.InOutElastic,
  InBounce = Enum.EaseType.InBounce,
  OutBounce = Enum.EaseType.OutBounce,
  InOutBounce = Enum.EaseType.InOutBounce,
}

local TAG = "[" .. script.path .. "]"

local function resolveIndex(key)
  local id = IDX[key]
  if id == nil then
    printerr(TAG .. " 缺少控件索引变量 " .. tostring(key) .. "：请在客户端脚本变量中填入控件模板索引")
  end
  return id
end

local function findControl(key)
  local cached = CTRL[key]
  if cached ~= nil and cached.alive then return cached end
  local id = resolveIndex(key)
  if id == nil then return nil end
  local control = game.GetClientUIControl(id)
  if control == nil then
    printerr(TAG .. " 控件索引未命中：" .. tostring(key))
    return nil
  end
  CTRL[key] = control
  return control
end

local function setText(key, text)
  local control = findControl(key)
  if control ~= nil then control.text = tostring(text) end
end

local function setVisible(key, visible)
  local control = findControl(key)
  if control ~= nil then control:SetVisible(visible and true or false) end
end

local function tweenTo(key, fields, duration, easeName)
  local control = findControl(key)
  if control == nil then return nil end
  local tween = game.Tween(control, fields, duration)
  local ease = easeName ~= nil and EASE[easeName] or nil
  if ease ~= nil then tween:SetEase(ease) end
  tween:Play()
  tweens[#tweens + 1] = tween
  return tween
end

local function refreshGrid(key, rows, labelChild)
  local grid = findControl(key)
  if grid == nil then return end
  rows = rows or {}
  -- 官方文档未标注刷新回调 index 的 0/1 基，这里用闭包计数按调用顺序取行，避免基数差异
  local cursor = 0
  grid:RefreshItems(#rows, function(item, index)
    local childName = labelChild or "label"
    local label = item:GetChild(childName)
    cursor = cursor + 1
    local row = rows[cursor]
    if label ~= nil and row ~= nil then
      label.text = tostring(row.text ~= nil and row.text or row.name or "")
    end
  end)
end

local function sendSignal(name, params)
  local signal = game.ServerSignal(name)
  for _, param in ipairs(params or {}) do
    local kind = param[1]
    if kind == "int" then signal:AddInt(param[2])
    elseif kind == "float" then signal:AddFloat(param[2])
    elseif kind == "string" then signal:AddString(tostring(param[2]))
    elseif kind == "bool" then signal:AddBool(param[2] and true or false)
    elseif kind == "vector3" then signal:AddVector3(param[2])
    elseif kind == "entity" then signal:AddEntity(param[2])
    elseif kind == "guid" then signal:AddGuid(param[2])
    elseif kind == "prefab_id" then signal:AddPrefabId(param[2])
    elseif kind == "config_id" then signal:AddConfigId(param[2])
    else printerr(TAG .. " 未知信号参数类型：" .. tostring(kind))
    end
  end
  signal:SendSignal()
end

-- --------------------------------------------------------------------------
-- 生命周期（官方固定名称：OnInit / OnStart / OnEnable / OnDisable / OnUpdate / OnLevelUpdate / OnDestroy）
-- --------------------------------------------------------------------------
function OnInit()
end

-- --------------------------------------------------------------------------
-- 脚本→服务器信号（官方 ServerSignal:AddX + SendSignal；服务器侧用客户端脚本信号节点接收）
-- --------------------------------------------------------------------------
local function send_retry()
  sendSignal("retry", {  })
end

-- --------------------------------------------------------------------------
-- 服务器→客户端信号处理函数（OnStart 中注册；官方 script:RegisterServerSignalHandler）
-- --------------------------------------------------------------------------
local function handle_result_changed(signalName, signalParams)
  local params = signalParams or {}
  local value = params[1]
  setText("result_result_title", tostring(value))
end

function OnStart()
  -- 缓存 UI 根（客户端控件容器画布中的默认容器节点）
  local roots = game.GetClientUIRoots()
  if roots ~= nil and #roots > 0 then CTRL.root = roots[1] end

  -- 光标事件监听（官方 CursorEventType：CursorDown/Up/Enter/Exit/Drag/BeginDrag/EndDrag/Click）
  local area_result_retry_button = findControl("result_retry_button")
  if area_result_retry_button ~= nil then
    area_result_retry_button:AddCursorEventListener(Enum.CursorEventType.CursorClick, function(data)
      send_retry()
    end)
  end

  -- 服务器→客户端信号监听（服务器节点图：发送客户端脚本信号）
  script:RegisterServerSignalHandler("result_changed", handle_result_changed)

end

function OnEnable()
  -- 容器激活且可见时，客户端控件与脚本才会运行；隐藏/销毁容器会销毁其中控件
end

function OnDisable()
end

function OnUpdate(dt)
  -- 默认不启用逐帧：需要时在 OnStart 调用 script:EnableUpdate(true)
end

function OnLevelUpdate(dt)
  -- 受关卡时停影响的帧更新；本脚本默认不使用
end

function OnDestroy()
  for _, tween in ipairs(tweens) do tween:Kill(false) end
  for _, seq in ipairs(sequences) do seq:Kill(false) end
  script:UnregisterServerSignalHandler("result_changed")
end

-- qianxing/lua/l2-subject.lua — L2 主体客户端脚本（boot + 运行时探针 + 满幅三栏自适应；不含玩法逻辑）
--
-- 三同步验收对象（docs/foundation/L2-CONTRACT.md §1.2 P3 / §2 E_L2_LUA_SYNC_MISMATCH）：
--   同一份字节必须同时出现在三处 ——
--     ① .gil 内联 f50 条目的 f5 source
--     ② external_lua_file/default_import_file/lua/l2-subject.lua（宿主写盘时前置 UTF-8 BOM）
--     ③ maps:resync 之后的 Temp/<mapId>.gil 的 f5 source
--   本文件是这三处的唯一源（--source-file 指向它）；改这里就要重跑 scripts/foundation/l2-ui.mjs。
--
-- ⚠ 入口形态（2026-12-07 真机取证，D-030）：引擎只调用**全局**生命周期函数
--   （OnInit / OnStart / OnEnable / OnDisable / OnUpdate / OnLevelUpdate / OnDestroy）。
--   写成「local 表 + 生命周期挂在表上 + return 表」的模块形态，chunk 能加载成功、
--   但没有任何生命周期被调用 ⇒ 真机 f23 = 0。本文件因此只用全局函数，不 return 模块。
--
-- ⚠ 运行时 API 形态（2026-12-07 真机日志 1073741884 逐字取证）：
--   · game 全局表函数必须**点号**：game.GetUICanvasSize()。冒号调用会把 self 当参数传进去，
--     真机逐字报 `bad argument count to 'GetUICanvasSize' (0 expected, got 1)`。
--     官方《客户端控件API文档》只有 GetUICanvasSize（返回 x, y），没有 GetCanvasSize 别名。
--   · 控件基类方法用**冒号**：GetChildren() / GetChild(name) / FindChild(path)。
--     script.object 的 children 字段在真机永远是 nil（改前 op=tree n=0 / no-child 就是踩这个）。
--   · 控件字段全小写：id / name / parent / active / visible / alive / prefabIndex /
--     anchoredPositionX,Y / sizeDeltaX,Y / anchorMinX,Y / anchorMaxX,Y / pivotX,Y / localScaleX,Y,Z。
--
-- 布局口径（主机技能 06-layout §4 满幅三栏；§5 的等比缩放试过并回退，本文件不做）：
--   画布可用且子控件可数时，按**控件名**把直接子控件重排到实测画布（真机 3080×900；编辑器基准 1600×900）：
--   背板铺满 / 标题副标题居中顶栏 / 数值卡四列均分 / 图元 12×12 网格保持居中原位 /
--   状态行左栏 / 进度条与指标右栏 / 按钮六列铺宽 / 底注通栏。
--   anchor 保持 (0.5, 0.5) 中心系（我们发的 .gil 就是 anchorMin = anchorMax = pivot = (0.5,0.5)），
--   只写 anchoredPositionX/Y 与必要的 sizeDeltaX/Y，整组不缩放，字号/框高一个都不动。
--   注意运行时直接子控件数可能 > ZONES 覆盖数：模拟器实测容器下有 5 条历史遗留产物
--   （l2-shapefit 子容器 / l2-proto-image 等），op=layout 的 matched/unmatched 分开播报，
--   unmatched=5 是正常现象，不是改名漂移（改名漂移看对应分组的 n=0）。
--   控件名清单见下方 ZONES；唯一真源是 scripts/foundation/l2-subject.mjs 的 buildL2Subject()，
--   改蓝图名字必须同步改 ZONES（test/foundation-l2-lua-probe.test.js 交叉对齐，不一致直接红）。
--
-- 日志锚点沿用 qianxing/lua/CONTRACT.md §1：[qax] module=<mod> op=<op> ok=<0|1>
-- 运行时 API 一律 pcall 包裹：错名/缺实现只影响一行日志，不炸生命周期。

local TAG = "[qax] module=l2-subject"

---------------------------------------------------------------------------
-- 0) 设计基准（与 scripts/foundation/l2-subject.mjs 的 props.position/size 一致）
--    中心系、y 向上为正；设计画布 1280×720（06-layout 的编辑器基准 1600×900 由运行时画布读数取代）
---------------------------------------------------------------------------
local MARGIN = 40
local DESIGN_CARD_Y = 232
local DESIGN_STATUS_Y0 = 150
local DESIGN_STATUS_STEP = 36
local DESIGN_STATUS_W = 520
local DESIGN_BAR_Y0 = 150
local DESIGN_BAR_STEP = 46
local DESIGN_BAR_LABEL_DY = 32
local DESIGN_BAR_W = 300
local DESIGN_STAT_Y0 = -10
local DESIGN_STAT_STEP = 30
local DESIGN_STAT_VALUE_DX = 40
local DESIGN_STAT_NAME_DX = -90
local DESIGN_BUTTON_Y = -230
local DESIGN_FOOTER_Y0 = -286
local DESIGN_FOOTER_STEP = 26
local TITLE_TOP = 90
local SUBTITLE_TOP = 132
local TITLE_SIDE = 160
local TITLE_MAX_W = 1600
local GAP = 24
local RIGHT_INSET = MARGIN + DESIGN_BAR_W / 2
local LEFT_INSET = MARGIN + DESIGN_STATUS_W / 2

---------------------------------------------------------------------------
-- 1) 探针小工具（全部 pcall：错名/缺字段只让一行日志变红，不炸生命周期）
---------------------------------------------------------------------------

-- typeof 是引擎全局（Lua 5.3 里没有）；缺失时退回 type。
local function typeOf(value)
  local ok, name = pcall(typeof, value)
  if not ok or name == nil then
    ok, name = pcall(type, value)
  end
  if not ok or name == nil then
    return "unknown"
  end
  return tostring(name)
end

-- 读控件字段：字段不存在 / 读失败 ⇒ nil（不写、不炸）。
local function readField(control, field)
  if control == nil then
    return nil
  end
  local ok, value = pcall(function()
    return control[field]
  end)
  if not ok then
    return nil
  end
  return value
end

local function readNumber(control, field)
  local value = readField(control, field)
  if value == nil then
    return nil
  end
  return tonumber(value)
end

local function readText(control, field)
  local value = readField(control, field)
  if value == nil then
    return nil
  end
  return tostring(value)
end

-- 写数值字段：字段必须存在（存在性检查）且值真的变了；返回 true = 该字段写成功。
local function writeNumber(control, field, value)
  if control == nil or value == nil then
    return false
  end
  local current = readNumber(control, field)
  if current == nil or current == value then
    return false
  end
  local ok = pcall(function()
    control[field] = value
  end)
  return ok
end

-- 直接子控件计数：用 pairs，不信 #（GetChildren 返回的数组表可能稀疏）。
local function countChildren(children)
  if type(children) ~= "table" then
    return 0
  end
  local n = 0
  for _ in pairs(children) do
    n = n + 1
  end
  return n
end

-- 按数字下标顺序取出子控件（GetChildren 数组表不依赖 #，也不依赖 pairs 的遍历顺序）
local function orderedChildren(children)
  local list = {}
  if type(children) ~= "table" then
    return list
  end
  local maxIndex = 0
  for key in pairs(children) do
    if type(key) == "number" and key > maxIndex then
      maxIndex = key
    end
  end
  local n = 0
  for index = 1, maxIndex do
    local control = children[index]
    if control ~= nil then
      n = n + 1
      list[n] = control
    end
  end
  return list
end

local function firstChild(children)
  local list = orderedChildren(children)
  return list[1]
end

-- 名字归一化：首尾空白裁掉、连续空白压成一个半角空格（蓝图名如「数值卡0 底」）。
local function normalizeName(name)
  if type(name) ~= "string" then
    return nil
  end
  local ok, value = pcall(string.gsub, name, "%s+", " ")
  if not ok or type(value) ~= "string" then
    return name
  end
  value = value:gsub("^%s+", "")
  value = value:gsub("%s+$", "")
  return value
end

local function str(value)
  return tostring(value)
end

---------------------------------------------------------------------------
-- 2) 控件名清单（布局分组）—— 与 buildL2Subject() 的控件名一一对应
--    template 里的 %d 是序号（0 起）；count 是该组控件个数。
--    图元 12×12 = 144 个网格单元保持居中原位（rule = gridCell ⇒ 不动，不缩放）。
--    202 个直接子控件里，交互热区（ClientUICursorEventAreaControl）不参与布局，
--    所以本表覆盖 201 个；蓝图改名而这里没跟上时，op=layout.zone 会打出 n=0。
---------------------------------------------------------------------------
local ZONES = {
  { zone = "full",   rule = "backdrop",   template = "验收台背板",    count = 1 },
  { zone = "center", rule = "title",      template = "标题",          count = 1 },
  { zone = "center", rule = "subtitle",   template = "副标题",        count = 1 },
  { zone = "center", rule = "cardBg",     template = "数值卡%d 底",   count = 4 },
  { zone = "center", rule = "cardValue",  template = "数值卡%d 值",   count = 4 },
  { zone = "center", rule = "cardName",   template = "数值卡%d 名",   count = 4 },
  { zone = "center", rule = "gridCell",   template = "图元%d",        count = 144 },
  { zone = "left",   rule = "status",     template = "状态行%d",      count = 6 },
  { zone = "right",  rule = "barLabel",   template = "进度条%d 名",   count = 3 },
  { zone = "right",  rule = "barFill",    template = "进度条%d 填充", count = 3 },
  { zone = "right",  rule = "barBg",      template = "进度条%d 底",   count = 3 },
  { zone = "right",  rule = "statValue",  template = "指标%d 值",     count = 6 },
  { zone = "right",  rule = "statName",   template = "指标%d 名",     count = 6 },
  { zone = "full",   rule = "buttonText", template = "按钮%d 文案",   count = 6 },
  { zone = "full",   rule = "buttonBg",   template = "按钮%d 底",     count = 6 },
  { zone = "full",   rule = "footer",     template = "底注%d",        count = 3 },
}

-- 装配脚手架（P2/P5 路径留下的原型/模板子容器）：它们不是主体规格的一部分，
-- 但会随布局实例节点一起上屏（真机上是白色五角星/三角形/原图块），会把"图片已修好"的判读搅乱。
-- 运行时只隐藏、不删除：.gil 里的装配证据保留（P2/P5 路径仍然可回读），屏幕上只留主体规格。
-- 前缀来自 l2-ui 的 P5 原型与 shapefit fixture 子容器命名（l2-proto-* / l2-shapefit-<ts>）。
local SCAFFOLD_PREFIXES = { "l2-shapefit-", "l2-proto-" }

local function isScaffold(name)
  if type(name) ~= "string" then
    return false
  end
  for _, prefix in ipairs(SCAFFOLD_PREFIXES) do
    if string.sub(name, 1, #prefix) == prefix then
      return true
    end
  end
  return false
end

local function hideScaffolds(children)
  local list = orderedChildren(children)
  local hidden = 0
  local names = ""
  for _, control in ipairs(list) do
    local name = normalizeName(readText(control, "name"))
    if isScaffold(name) then
      local ok = pcall(function()
        control:SetVisible(false)
      end)
      if ok then
        hidden = hidden + 1
        if hidden <= 6 then
          names = names .. (hidden > 1 and "," or "") .. name
        end
      end
    end
  end
  print(TAG .. " op=scaffold ok=1 hidden=" .. str(hidden) .. " names=" .. names)
  return hidden
end

local function zoneControlName(template, index)
  local ok, name = pcall(string.format, template, index)
  if ok and type(name) == "string" then
    return normalizeName(name)
  end
  return normalizeName(template)
end

-- 已知 L2 控件名集合（按 ZONES 展开）；op=first.text 用它跳过历史遗留子控件。
local function buildKnownNames()
  local known = {}
  for _, spec in ipairs(ZONES) do
    for index = 0, spec.count - 1 do
      local name = zoneControlName(spec.template, index)
      if name ~= nil then
        known[name] = true
      end
    end
  end
  return known
end

---------------------------------------------------------------------------
-- 3) 满幅三栏几何：返回 x, y, w, h（nil = 该轴保持设计值 / 整项保持不动）
--    W/H 是**实测画布**；三栏按画布宽度分配（06-layout §4），不做等比缩放（§5 已回退）。
---------------------------------------------------------------------------
local function placeZone(rule, index, W, H, currentW)
  local innerW = W - MARGIN * 2
  local leftX = -W / 2 + MARGIN
  local rightX = W / 2 - RIGHT_INSET
  if rule == "backdrop" then
    -- 背板：居中铺满整块画布（绘制顺序里它最后 push，z 最低）
    return 0, 0, W, H
  elseif rule == "title" then
    return 0, H / 2 - TITLE_TOP, math.max(1, math.min(W - TITLE_SIDE, TITLE_MAX_W)), nil
  elseif rule == "subtitle" then
    return 0, H / 2 - SUBTITLE_TOP, math.max(1, math.min(W - TITLE_SIDE, TITLE_MAX_W)), nil
  elseif rule == "cardBg" then
    -- 数值卡：四列均分整幅内宽，卡宽 = 列宽 - GAP
    return leftX + (index + 0.5) * innerW / 4, DESIGN_CARD_Y, math.max(1, innerW / 4 - GAP), nil
  elseif rule == "cardValue" then
    -- 值/名跟随本卡中心，保留设计相对位（值 +64 / 名 -96）
    return leftX + (index + 0.5) * innerW / 4 + 64, DESIGN_CARD_Y, nil, nil
  elseif rule == "cardName" then
    return leftX + (index + 0.5) * innerW / 4 - 96, DESIGN_CARD_Y, nil, nil
  elseif rule == "gridCell" then
    -- 12×12 图元网格：保持居中原位（不缩放、不重排）
    return nil
  elseif rule == "status" then
    -- 左栏：状态行居中于左栏（栏宽 520）
    return -W / 2 + LEFT_INSET, DESIGN_STATUS_Y0 - index * DESIGN_STATUS_STEP, nil, nil
  elseif rule == "barLabel" then
    -- 右栏：进度条名/条底居中于右栏（栏宽 300）
    return rightX, DESIGN_BAR_Y0 - index * DESIGN_BAR_STEP + DESIGN_BAR_LABEL_DY, nil, nil
  elseif rule == "barBg" then
    return rightX, DESIGN_BAR_Y0 - index * DESIGN_BAR_STEP, nil, nil
  elseif rule == "barFill" then
    -- 填充条同右栏、左对齐于条底，宽度保持设计值（只改 x）
    if currentW == nil or currentW <= 0 then
      return nil
    end
    return rightX - DESIGN_BAR_W / 2 + currentW / 2, DESIGN_BAR_Y0 - index * DESIGN_BAR_STEP, nil, nil
  elseif rule == "statValue" then
    return rightX + DESIGN_STAT_VALUE_DX, DESIGN_STAT_Y0 - index * DESIGN_STAT_STEP, nil, nil
  elseif rule == "statName" then
    return rightX + DESIGN_STAT_NAME_DX, DESIGN_STAT_Y0 - index * DESIGN_STAT_STEP, nil, nil
  elseif rule == "buttonText" or rule == "buttonBg" then
    -- 按钮：沿内宽均分六列，文案与底同宽（底宽 = 列宽 - GAP）
    return leftX + (index + 0.5) * innerW / 6, DESIGN_BUTTON_Y, math.max(1, innerW / 6 - GAP), nil
  elseif rule == "footer" then
    -- 底注：居中通栏
    return 0, DESIGN_FOOTER_Y0 - index * DESIGN_FOOTER_STEP, innerW, nil
  end
  return nil
end

---------------------------------------------------------------------------
-- 4) 应用布局：按控件名匹配直接子控件，逐项写字段并打分组日志
---------------------------------------------------------------------------
local function runLayout(children, W, H)
  local byName = {}
  local order = {}
  for _, control in pairs(children) do
    local name = normalizeName(readText(control, "name"))
    if name ~= nil and byName[name] == nil then
      byName[name] = control
      order[#order + 1] = name
    end
  end
  local matched = 0
  local moved = 0
  for _, spec in ipairs(ZONES) do
    local hit = 0
    for index = 0, spec.count - 1 do
      local control = byName[zoneControlName(spec.template, index)]
      if control ~= nil then
        hit = hit + 1
        local x, y, w, h = placeZone(spec.rule, index, W, H, readNumber(control, "sizeDeltaX"))
        if x ~= nil or y ~= nil or w ~= nil or h ~= nil then
          local changed = false
          if writeNumber(control, "anchoredPositionX", x) then changed = true end
          if writeNumber(control, "anchoredPositionY", y) then changed = true end
          if writeNumber(control, "sizeDeltaX", w) then changed = true end
          if writeNumber(control, "sizeDeltaY", h) then changed = true end
          if changed then moved = moved + 1 end
        end
      end
    end
    matched = matched + hit
    -- 每个分组一行：n=0 就是「蓝图改名漂移」的现场证据；ok=1 让所有日志都能过锚点正则
    print(TAG .. " op=layout.zone ok=1 zone=" .. spec.zone .. " name=" .. spec.template .. " n=" .. str(hit))
  end
  local total = countChildren(children)
  local unmatched = total - matched
  print(TAG .. " op=layout ok=1 W=" .. str(W) .. " H=" .. str(H) .. " mode=three-column moved=" .. str(moved) ..
    " matched=" .. str(matched) .. " unmatched=" .. str(unmatched))
  return matched, moved
end

---------------------------------------------------------------------------
-- 5) 全局生命周期入口（引擎只认全局名；见文件头 D-030）
---------------------------------------------------------------------------
function OnStart()
  print(TAG .. " op=boot ok=1")

  -- 1) 环境三问：typeof(game) / typeof(script) / typeof(script.object)
  local object = nil
  local okObject, objectValue = pcall(function()
    return script.object
  end)
  if okObject then
    object = objectValue
  end
  print(TAG .. " op=env ok=1 game=" .. typeOf(game) .. " script=" .. typeOf(script) .. " object=" .. typeOf(object))

  -- 2) 画布：game 全局表函数用点号（冒号会多传 self ⇒ 真机 bad argument count）
  local canvasW, canvasH = nil, nil
  local okCanvas, sizeW, sizeH = pcall(function()
    return game.GetUICanvasSize()
  end)
  if okCanvas then
    canvasW = tonumber(sizeW)
    canvasH = tonumber(sizeH)
    local device = nil
    local okDevice, deviceValue = pcall(function()
      return game.GetDevice()
    end)
    if okDevice and deviceValue ~= nil then
      device = tostring(deviceValue)
    end
    print(TAG .. " op=canvas ok=1 w=" .. str(canvasW) .. " h=" .. str(canvasH) .. " device=" .. str(device))
  else
    print(TAG .. " op=canvas ok=0 err=" .. tostring(sizeW))
  end

  -- 3) 控件树：GetChildren 方法用冒号（字段 children 在真机永远是 nil）
  local children = nil
  local okTree, treeValue = pcall(function()
    return object:GetChildren()
  end)
  local childCount = 0
  if okTree then
    children = treeValue
    childCount = countChildren(children)
    print(TAG .. " op=tree ok=1 n=" .. str(childCount) .. " type=" .. typeOf(object))
  else
    print(TAG .. " op=tree ok=0 err=" .. tostring(treeValue))
  end

  -- 3b) 装配脚手架不上屏：只隐藏、不删除（.gil 里 P2/P5 证据保留）
  if okTree and childCount > 0 then
    hideScaffolds(children)
  end

  -- 4) 首个子控件运行时几何（证明锚点/尺寸链在引擎侧读得到）
  local head = firstChild(children)
  if head == nil then
    print(TAG .. " op=first ok=0 reason=no-child")
  else
    print(TAG .. " op=first ok=1 id=" .. str(readText(head, "id")) ..
      " name=" .. str(readText(head, "name")) ..
      " apx=" .. str(readNumber(head, "anchoredPositionX")) ..
      " apy=" .. str(readNumber(head, "anchoredPositionY")) ..
      " sd=" .. str(readNumber(head, "sizeDeltaX")) .. "x" .. str(readNumber(head, "sizeDeltaY")) ..
      " aMin=" .. str(readNumber(head, "anchorMinX")) .. "," .. str(readNumber(head, "anchorMinY")) ..
      " amax=" .. str(readNumber(head, "anchorMaxX")) .. "," .. str(readNumber(head, "anchorMaxY")))
  end

  -- 4b) 第一个名字命中 L2 控件清单的子控件（运行时容器可能混着历史遗留产物，op=first 会先撞到它们）
  local list = orderedChildren(children)
  local known = buildKnownNames()
  local firstKnown = nil
  for _, control in ipairs(list) do
    if known[normalizeName(readText(control, "name"))] then
      firstKnown = control
      break
    end
  end
  if firstKnown == nil then
    print(TAG .. " op=first.text ok=0 reason=no-known-child")
  else
    print(TAG .. " op=first.text ok=1 id=" .. str(readText(firstKnown, "id")) ..
      " name=" .. str(readText(firstKnown, "name")) ..
      " apx=" .. str(readNumber(firstKnown, "anchoredPositionX")) ..
      " apy=" .. str(readNumber(firstKnown, "anchoredPositionY")))
  end

  -- 5) GetChild 走名字直取（只一层；更深层用 FindChild）
  local okChild, titleControl = pcall(function()
    return object:GetChild("标题")
  end)
  if okChild and titleControl ~= nil then
    print(TAG .. " op=getchild ok=1 name=" .. str(readText(titleControl, "name")) ..
      " apx=" .. str(readNumber(titleControl, "anchoredPositionX")) ..
      " apy=" .. str(readNumber(titleControl, "anchoredPositionY")))
  else
    local reason = "nil"
    if not okChild then
      reason = tostring(titleControl)
    end
    print(TAG .. " op=getchild ok=0 err=" .. reason)
  end

  -- 6) 满幅三栏自适应：画布可用 + 子控件可数才做
  local canvasReady = canvasW ~= nil and canvasW > 0 and canvasH ~= nil and canvasH > 0
  if not canvasReady then
    print(TAG .. " op=layout ok=0 reason=no-canvas")
  elseif childCount <= 0 then
    print(TAG .. " op=layout ok=0 reason=no-child")
  else
    runLayout(children, canvasW, canvasH)
  end
  return true
end

function OnUpdate(dt)
  return true
end

function OnDestroy()
  print(TAG .. " op=destroy ok=1")
  return true
end

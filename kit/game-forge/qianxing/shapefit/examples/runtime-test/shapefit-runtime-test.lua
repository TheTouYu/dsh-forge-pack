-- shapefit-runtime-test.lua — 图元运行时测试 + 简易音乐播放器（v10，2026-12-06）
--
-- 两件事：
--   A 图元交互：显示/隐藏/反弹/全屏/还原/旋转/缩放/置顶/置底/重建（键 1-9 与点击同源）
--   B 音乐播放器：点绿色 MUSIC 行开/关列表；列表 9 行/页、NEXT PAGE 翻页；点一首 → 发 qax_bgm 信号 →
--     服务端图 597 修改玩家背景音乐；按曲目时长自动播放下一首（TweenSequence 计时，不依赖 OnUpdate）
--
-- 账本（真机事实）：
--   · PlayAudio2D 只吃音效 id，播不了关卡音乐（bgm 与 sound 共用数字 id，10108/10159 只有 bgm）
--   · 音乐切换走节点图：qax_bgm(index:int) → onSignal → Set Player Background Music(597)
--   · OnUpdate 在本机不跑（v6 起弹跳改 TweenSequence），所以计时/探活一律走补间回调
--   · 文本判据：框高 h >= 1.45*size+4、valign=Middle（否则整行不画）

local TAG = "[shapefit-test]"
local VERSION = "v14"
local DEFAULT_TARGET_PREFIX = "girl-400c"
local TEMPLATE_INDEX = 1073742952   -- girl-400c 模板根（重建按钮用）

local panel, target, status
local created
local home = {}
local bounced = false
local rotated, scaled = false, false
local tick = 0
local childCount = 0
local canvasText = "?"

local function log(op, ok, extra)
  local line = TAG .. " op=" .. op .. " ok=" .. (ok and "1" or "0")
  if extra ~= nil then line = line .. " " .. tostring(extra) end
  print(line)
end

local function pc(fn, ...)
  local ok, err = pcall(fn, ...)
  if ok then return true, nil end
  return false, tostring(err)
end

local function num(v)
  if type(v) == "number" then return string.format("%.1f", v) end
  return tostring(v)
end

local function get(c, key)
  local ok, v = pcall(function() return c[key] end)
  if ok then return v end
  return nil
end

local function set_status(text)
  if status ~= nil then pcall(function() status.text = text end) end
  print(TAG .. " status=" .. tostring(text))
end

local function each_child()
  local ok, list = pcall(function() return panel:GetChildren() end)
  if not ok or list == nil then return {} end
  return list
end

local function find_child(name)
  if panel == nil then return nil end
  local ok, child = pcall(function() return panel:GetChild(name) end)
  if ok and child ~= nil then return child end
  for _, item in ipairs(each_child()) do
    local n = item.name
    if type(n) == "string" and string.sub(n, 1, #name) == name then return item end
  end
  return nil
end

local function dump_control(prefix, c)
  if c == nil then log(prefix, false, "nil") return end
  local cls = "?"
  pcall(function() cls = tostring(c) end)
  log(prefix, true, table.concat({
    "cls=" .. cls,
    "act=" .. tostring(get(c, "active")),
    "vis=" .. tostring(get(c, "visible")),
    "x=" .. num(get(c, "anchoredPositionX")),
    "y=" .. num(get(c, "anchoredPositionY")),
    "w=" .. num(get(c, "sizeDeltaX")),
    "h=" .. num(get(c, "sizeDeltaY")),
  }, " "))
end

local function dump_tree(tag)
  if panel == nil then return end
  local ok, cw, ch = pcall(game.GetUICanvasSize)
  if ok and type(cw) == "number" then
    canvasText = num(cw) .. "x" .. num(ch)
    log("canvas", true, "w=" .. num(cw) .. " h=" .. num(ch))
  end
  local list = each_child()
  childCount = #list
  log("tree.count", true, "n=" .. tostring(childCount) .. " tag=" .. tag)
end

local function find_target()
  target = find_child(DEFAULT_TARGET_PREFIX)
  return target
end

local function save_home()
  if target == nil then return end
  home.px, home.py = target.anchoredPositionX, target.anchoredPositionY
  home.sx, home.sy = target.sizeDeltaX, target.sizeDeltaY
  home.ax, home.ay = target.anchorMinX, target.anchorMinY
  home.bx, home.by = target.anchorMaxX, target.anchorMaxY
  home.lx, home.ly = target.localScaleX, target.localScaleY
  home.rz = target.localRotationZ
end

-- ---------- 布局常量 ----------
local STRIP_X = -420
local STRIP_TOP = 280
local STRIP_STEP = 46
local STRIP_W = 320
local STRIP_H = 44
local FONT = 22            -- 44 >= 22*1.45+4

local C_NORMAL = { 30, 42, 60, 225 }
local C_HOVER  = { 56, 78, 108, 235 }
local C_PRESS  = { 16, 22, 34, 245 }
local C_PLAYING = { 24, 78, 52, 240 }
local C_MUSIC  = { 26, 52, 40, 225 }

local function bg(c) return Color.FromRGBA(c[1], c[2], c[3], c[4]) end

-- ---------- 曲库（ugc 资源目录 kind=bgm，release 2026-10-09） ----------
local PLAYLIST = {
  { id = 10001, name = "辉闪驰行", dur = 71 },
  { id = 10002, name = "鲜衣游侠", dur = 223 },
  { id = 10003, name = "激流逐浪", dur = 235 },
  { id = 10004, name = "深壑的煅火", dur = 96 },
  { id = 10005, name = "沉重的恶意", dur = 249 },
  { id = 10006, name = "畅舒的行歌", dur = 86 },
  { id = 10007, name = "黑水晶的远航", dur = 114 },
  { id = 10008, name = "失色的灾厄", dur = 254 },
  { id = 10009, name = "星灭光离", dur = 242 },
  { id = 10010, name = "希望的航程", dur = 170 },
  { id = 10011, name = "流金的烈怒", dur = 255 },
  { id = 10012, name = "壶中洞天", dur = 194 },
  { id = 10013, name = "流金疾驰", dur = 246 },
  { id = 10014, name = "洄映的漩流", dur = 250 },
  { id = 10015, name = "海风细语", dur = 104 },
  { id = 10016, name = "峭岩作歌", dur = 100 },
  { id = 10017, name = "逐火如弦", dur = 104 },
  { id = 10018, name = "海岛精灵", dur = 86 },
  { id = 10019, name = "旧世流光", dur = 82 },
  { id = 10020, name = "炽火之舞", dur = 223 },
  { id = 10021, name = "金珀的回声", dur = 110 },
  { id = 10022, name = "极寒的险地", dur = 99 },
  { id = 10023, name = "谐惬的俚曲", dur = 91 },
  { id = 10024, name = "喧繁之港", dur = 109 },
  { id = 10025, name = "趁生烛尚未殄熄", dur = 251 },
  { id = 10026, name = "浅斟的暇刻", dur = 94 },
  { id = 10027, name = "疾如猛火", dur = 260 },
}
local PER_PAGE = 9

-- ---------- 状态 ----------
local musicMode = false
local page = 0
local trackIdx = -1
local timerSeq = nil
local rows = {}        -- rows[i] = { btn=, lbl=, y= }
local musicRow = { btn = nil, lbl = nil }
local ui = { mode = "idle" }

local function pages() return math.max(1, math.ceil(#PLAYLIST / PER_PAGE)) end

local function track_at(i) return PLAYLIST[i] end

local function label_text_for_row(i)
  if musicMode then
    local gi = page * PER_PAGE + i
    local t = track_at(gi)
    if t == nil then return "(空)" end
    local mark = (gi == trackIdx) and "> " or "  "
    return mark .. t.name
  end
  return nil
end

local function base_text(i)
  local MAP = {
    "1  SHOW", "2  HIDE", "3  BOUNCE", "4  FULLSCREEN", "5  RESET",
    "6  ROTATE", "7  SCALE", "8  SEND TOP", "9  SEND BOTTOM", "-  REBUILD",
  }
  return MAP[i]
end

local function set_row(i, text, color)
  local r = rows[i]
  if r == nil or r.lbl == nil then return end
  if text ~= nil then pc(function() r.lbl.text = text end) end   -- 传 nil 只改色，不碰文本（v10 的坑：lbl.text=nil 直接把字抹掉）
  if color ~= nil then pc(function() r.lbl.bgColor = bg(color) end) end
end

local function row_base_color(i)
  if musicMode then
    local gi = page * PER_PAGE + i
    return (gi == trackIdx) and C_PLAYING or C_NORMAL
  end
  return C_NORMAL
end

local function refresh_ui()
  for i = 1, 10 do
    if musicMode then
      if i <= PER_PAGE then
        local t = label_text_for_row(i)
        local color = ((page * PER_PAGE + i) == trackIdx) and C_PLAYING or C_NORMAL
        set_row(i, t, color)
      else
        set_row(i, ">> NEXT PAGE  " .. (page + 1) .. "/" .. pages(), C_NORMAL)
      end
    else
      set_row(i, base_text(i), C_NORMAL)
    end
  end
  if musicRow.lbl ~= nil then
    if musicMode then
      pc(function() musicRow.lbl.text = "MUSIC  X  CLOSE" end)
      pc(function() musicRow.lbl.bgColor = bg(C_PLAYING) end)
    else
      pc(function() musicRow.lbl.text = "MUSIC  >  OPEN" end)
      pc(function() musicRow.lbl.bgColor = bg(C_MUSIC) end)
    end
  end
end

-- ---------- 发信号 ----------
-- 信号契约（与地图注册表一致）：qax_bgm(index:int, duration:float)
-- index = 关卡音乐列表序号（0 起），duration = 该曲时长（秒），服务端图把它接到 597 的结束时间
local function send_bgm(idx, dur)
  local ok, sig = pcall(game.ServerSignal, "qax_bgm")
  if not ok or sig == nil then return false, "ServerSignal(qax_bgm): " .. tostring(sig) end
  local okAdd, errAdd = pcall(function()
    sig:AddParam(Enum.ParamType.Int, idx)
    sig:AddParam(Enum.ParamType.Float, dur)
  end)
  if not okAdd then return false, "AddParam: " .. tostring(errAdd) end
  local okSend, errSend = pcall(function() sig:SendSignal() end)
  if not okSend then return false, "SendSignal: " .. tostring(errSend) end
  return true, string.format("sent index=%d duration=%.1f", idx, dur)
end

-- ---------- 自动播放 ----------
local function kill_timer()
  if timerSeq ~= nil then pc(function() timerSeq:Kill() end) timerSeq = nil end
end

local function play_track(gi)
  local t = track_at(gi)
  if t == nil then return false, "no track " .. tostring(gi) end
  trackIdx = gi
  -- 关键：597 的「背景音乐索引」是 **bgm 资产 id**（10001…），不是列表序号。
  -- 证据：参考元件的列表显示「索引：10027/04:20」，与 catalog bgm:10027 疾如猛火 260s 完全一致。
  local ok, info = send_bgm(t.id, t.dur)
  if not ok then
    log("music.play", false, "track=" .. tostring(gi) .. " err=" .. tostring(info))
    return false, info
  end
  log("music.play", true, "track=" .. tostring(gi) .. " " .. t.name .. " id=" .. tostring(t.id) .. " " .. tostring(info))
  set_status("MUSIC " .. t.name)
  refresh_ui()
  -- 到点自动下一首（曲目时长来自目录）
  kill_timer()
  local okSeq, seq = pcall(game.TweenSequence)
  if okSeq and seq ~= nil then
    pc(function()
      seq:AppendInterval(math.max(5, t.dur))
      seq:AppendCallback(function()
        if not musicMode then return end
        local nextIdx = (gi % #PLAYLIST) + 1
        log("music.auto", true, "from=" .. tostring(gi) .. " to=" .. tostring(nextIdx))
        play_track(nextIdx)
      end)
      seq:Play()
    end)
    timerSeq = seq
  end
  return true, t.name
end

local function toggle_music()
  musicMode = not musicMode
  if not musicMode then kill_timer() end
  log("music.mode", true, tostring(musicMode) .. " page=" .. tostring(page) .. " track=" .. tostring(trackIdx))
  refresh_ui()
  return true, musicMode and "open" or "close"
end

local function next_page()
  page = (page + 1) % pages()
  log("music.page", true, "page=" .. tostring(page + 1) .. "/" .. tostring(pages()))
  refresh_ui()
  return true, "page " .. (page + 1)
end

-- ---------- 图元动作 ----------
local function do_show()
  if target == nil then return false, "no target" end
  local ok1, e1 = pc(function() target:SetActive(true) end)
  local ok2, e2 = pc(function() target:SetVisible(true) end)
  return ok1 and ok2, (not ok1 and e1) or (not ok2 and e2) or nil
end

local function do_hide()
  if target == nil then return false, "no target" end
  bounced = false
  return pc(function() target:SetVisible(false) end)
end

local function bounds()
  if target == nil then return nil end
  local ok, cw, ch = pcall(game.GetUICanvasSize)
  if not ok or type(cw) ~= "number" or type(ch) ~= "number" or cw <= 0 or ch <= 0 then return nil end
  local sx = target.localScaleX or 1
  local sy = target.localScaleY or 1
  local maxX = cw / 2 - (target.sizeDeltaX or 0) * sx / 2
  local maxY = ch / 2 - (target.sizeDeltaY or 0) * sy / 2
  if maxX < 0 then maxX = 0 end
  if maxY < 0 then maxY = 0 end
  return maxX, maxY
end

local seqX, seqY

local function stop_bounce()
  bounced = false
  if seqX ~= nil then pc(function() seqX:Kill() end) seqX = nil end
  if seqY ~= nil then pc(function() seqY:Kill() end) seqY = nil end
end

local function bounce_axis(axis, from, to, dur)
  local ok, seq = pcall(game.TweenSequence)
  if not ok or seq == nil then return nil, tostring(seq) end
  local okAppend = pcall(function()
    seq:Append(game.Tween(target, { [axis] = to }, dur))
    seq:Append(game.Tween(target, { [axis] = from }, dur))
    seq:AppendCallback(function()
      log("bounce.leg", true, axis .. " x=" .. num(target.anchoredPositionX) .. " y=" .. num(target.anchoredPositionY))
    end)
    seq:SetOnComplete(function() if bounced then pc(function() seq:Restart() end) end end)
  end)
  if not okAppend then return nil, "append failed" end
  local okPlay = pc(function() seq:Play() end)
  if not okPlay then return nil, "play failed" end
  return seq
end

local function do_move()
  if target == nil then return false, "no target" end
  if bounced then stop_bounce() return true, "bounce off" end
  local maxX, maxY = bounds()
  if maxX == nil then return false, "no canvas" end
  local recovered = false
  if maxX <= 0 and maxY <= 0 then
    local ok = pc(function()
      target:SetSizeDelta(home.sx, home.sy)
      target:SetLocalScale(1, 1, 1)
      target:SetLocalRotation(0, 0, 0)
      target:SetAnchoredPosition(0, 0)
      target:SetVisible(true)
    end)
    if not ok then return false, "no room + reset failed" end
    recovered = true
    maxX, maxY = bounds()
    if maxX == nil or (maxX <= 0 and maxY <= 0) then return false, "no room after reset" end
  end
  if target.visible == false then pc(function() target:SetVisible(true) end) end
  pc(function() target:SetAnchoredPosition(-maxX, -maxY) end)
  local speed = 520
  local sx, ex = bounce_axis("anchoredPositionX", -maxX, maxX, math.max(2 * maxX / speed, 0.35))
  local sy, ey = bounce_axis("anchoredPositionY", -maxY, maxY, math.max(2 * maxY / speed, 0.25))
  if sx == nil or sy == nil then return false, "tween: " .. tostring(ex) .. "/" .. tostring(ey) end
  seqX, seqY = sx, sy
  bounced = true
  if recovered then return true, "bounce on (auto reset, tween)" end
  return true, string.format("bounce on (tween x=%.1f y=%.1f)", 2 * maxX, 2 * maxY)
end

local function do_full()
  if target == nil then return false, "no target" end
  local cw, ch = game.GetUICanvasSize()
  local scale = 2.0
  if type(cw) == "number" and cw > 0 and type(ch) == "number" and ch > 0 then
    local pad = ch / 8
    scale = math.max((cw + 2 * pad) / target.sizeDeltaX, (ch + 2 * pad) / target.sizeDeltaY)
  end
  local ok, err = pc(function() target:SetLocalScale(scale, scale, 1) end)
  if not ok then return false, err end
  pc(function() target:SetAnchoredPosition(0, 0) end)
  local rx = target.localScaleX
  if type(rx) ~= "number" or math.abs(rx - scale) > 0.01 then return false, "readback fail" end
  bounced = false
  return true, string.format("scale=%.3f", scale)
end

local function do_home()
  if target == nil then return false, "no target" end
  local ok, err = pc(function()
    target:SetAnchorMin(home.ax, home.ay)
    target:SetAnchorMax(home.bx, home.by)
    target:SetPivot(0.5, 0.5)
    target:SetSizeDelta(home.sx, home.sy)
    target:SetAnchoredPosition(home.px, home.py)
    target:SetLocalScale(1, 1, 1)
    target:SetLocalRotation(0, 0, 0)
    target:SetVisible(true)
  end)
  stop_bounce()
  return ok, err
end

local function do_rot()
  if target == nil then return false, "no target" end
  rotated = not rotated
  local z = rotated and 90 or 0
  local ok = pc(function()
    local tw = game.Tween(target, { localRotationZ = z }, 0.35)
    if tw ~= nil then tw:Play() end
  end)
  if not ok then return pc(function() target:SetLocalRotation(0, 0, z) end) end
  return true, "z=" .. tostring(z)
end

local function do_scale()
  if target == nil then return false, "no target" end
  scaled = not scaled
  local k = scaled and 1.5 or 1.0
  local ok = pc(function()
    local tw = game.Tween(target, { localScaleX = k, localScaleY = k }, 0.3)
    if tw ~= nil then tw:Play() end
  end)
  if not ok then return pc(function() target:SetLocalScale(k, k, 1) end) end
  return true, "scale=" .. tostring(k)
end

local function do_top()
  if target == nil then return false, "no target" end
  return pc(function() target:SetAsLastSibling() end)
end

local function do_bottom()
  if target == nil then return false, "no target" end
  return pc(function() target:SetAsFirstSibling() end)
end

local function do_rebuild()
  if TEMPLATE_INDEX == 0 then return false, "no template" end
  stop_bounce()
  if target ~= nil then pc(function() game.DestroyClientUIControl(target) end) end
  local ok, inst = pcall(game.InstantiateClientUIControl, TEMPLATE_INDEX, panel)
  if not ok or inst == nil then return false, "instantiate: " .. tostring(inst) end
  created = inst
  target = inst
  save_home()
  pc(function()
    target:SetAnchorMin(0.5, 0.5)
    target:SetAnchorMax(0.5, 0.5)
    target:SetPivot(0.5, 0.5)
    target:SetAnchoredPosition(0, 0)
    target:SetVisible(true)
  end)
  return true, "instance=" .. tostring(inst.name)
end

local ACTIONS = {
  { "show", do_show }, { "hide", do_hide }, { "move", do_move }, { "full", do_full },
  { "home", do_home }, { "rot", do_rot }, { "scale", do_scale }, { "top", do_top },
  { "bottom", do_bottom }, { "rebuild", do_rebuild },
}

local function run_action(name, fn, source)
  local ok, info = fn()
  if ok then
    set_status(name .. " ok")
    log(name, true, source .. " " .. tostring(info))
  else
    set_status(name .. " FAIL: " .. tostring(info))
    log(name, false, source .. " err=" .. tostring(info))
  end
end

-- ---------- 行分发 ----------
local function on_row(i, source)
  if musicMode then
    if i <= PER_PAGE then
      local gi = page * PER_PAGE + i
      if track_at(gi) ~= nil then
        local ok, info = play_track(gi)
        log("music.click", ok, "row=" .. tostring(i) .. " " .. tostring(info) .. " " .. source)
      end
    else
      next_page()
    end
    return
  end
  local a = ACTIONS[i]
  if a ~= nil then run_action(a[1], a[2], source) end
end

local function on_music_row(source)
  local ok, info = toggle_music()
  log("music.toggle", ok, tostring(info) .. " " .. source)
end

local function place(c, x, y, w, h)
  if c == nil then return false, "nil" end
  return pc(function()
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetPivot(0.5, 0.5)
    c:SetSizeDelta(w, h)
    c:SetAnchoredPosition(x, y)
    c:SetActive(true)
    c:SetVisible(true)
    c:SetAsFirstSibling()
  end)
end

local function on_cursor(control, kind, fn)
  local enum = nil
  pcall(function() enum = Enum.CursorEventType[kind] end)
  if enum ~= nil then
    local ok = pcall(function() control:AddCursorEventListener(enum, fn) end)
    if ok then return true end
  end
  local ok2 = pcall(function() control:AddCursorEventListener(kind, fn) end)
  if not ok2 then log("cursor.listen", false, kind) end
  return ok2
end

local ROW_BTNS = { "btn_show", "btn_hide", "btn_move", "btn_full", "btn_home", "btn_rot", "btn_scale", "btn_top", "btn_bottom", "btn_rebuild" }
local ROW_LBLS = { "lbl_show", "lbl_hide", "lbl_move", "lbl_full", "lbl_home", "lbl_rot", "lbl_scale", "lbl_top", "lbl_bottom", "lbl_rebuild" }

local LEFTOVERS = { "t_image", "t_textwindow", "t_cursor", "t_grid", "t_keyhint", "t_animation", "t_fsanim", "t_reference" }

local function build_rows()
  for i = 1, 10 do
    local y = STRIP_TOP - (i - 1) * STRIP_STEP
    local btn = find_child(ROW_BTNS[i])
    local lbl = find_child(ROW_LBLS[i])
    rows[i] = { btn = btn, lbl = lbl, y = y }
    if lbl ~= nil then
      place(lbl, STRIP_X, y, STRIP_W, STRIP_H)
      pc(function()
        lbl.text = base_text(i)
        lbl.fontSize = FONT
        lbl.fontColor = Color.FromRGBA(255, 246, 224, 255)
        lbl.bgColor = bg(C_NORMAL)
        lbl.enableOutline = true
        lbl.outlineColor = Color.FromRGBA(0, 0, 0, 255)
        lbl.horizontalAlignment = Enum.TextHorizontalAlignment.Middle
        lbl.verticalAlignment = Enum.TextVerticalAlignment.Middle
      end)
    end
    if btn ~= nil then
      place(btn, STRIP_X, y, STRIP_W, STRIP_H)
      pc(function() btn.raycastTarget = true end)
      on_cursor(btn, "CursorEnter", function() set_row(i, nil, C_HOVER) end)
      on_cursor(btn, "CursorExit", function() set_row(i, nil, row_base_color(i)) end)
      on_cursor(btn, "CursorDown", function() set_row(i, nil, C_PRESS) end)
      on_cursor(btn, "CursorUp", function() set_row(i, nil, C_HOVER) end)
      on_cursor(btn, "CursorClick", function() on_row(i, "cursor") end)
      pc(function() btn:SetAsFirstSibling() end)
    end
  end
  if rows[10].lbl ~= nil then set_row(10, base_text(10), C_NORMAL) end
  log("rows.build", rows[1] ~= nil and rows[10] ~= nil and rows[10].lbl ~= nil, "n=" .. tostring(#rows))
end

local function build_music_row()
  local btn = find_child("t_button")
  local lbl = find_child("t_textbox")
  local y = STRIP_TOP - 10 * STRIP_STEP
  musicRow.btn, musicRow.lbl = btn, lbl
  if lbl ~= nil then
    place(lbl, STRIP_X, y, STRIP_W, STRIP_H)
    pc(function()
      lbl.text = "MUSIC  >  OPEN"
      lbl.fontSize = FONT
      lbl.fontColor = Color.FromRGBA(255, 246, 224, 255)
      lbl.bgColor = bg(C_MUSIC)
      lbl.enableOutline = true
      lbl.outlineColor = Color.FromRGBA(0, 0, 0, 255)
      lbl.horizontalAlignment = Enum.TextHorizontalAlignment.Middle
      lbl.verticalAlignment = Enum.TextVerticalAlignment.Middle
    end)
  end
  if btn ~= nil then
    place(btn, STRIP_X, y, STRIP_W, STRIP_H)
    pc(function() btn.raycastTarget = true end)
    on_cursor(btn, "CursorEnter", function() if lbl then pc(function() lbl.bgColor = bg(C_HOVER) end) end end)
    on_cursor(btn, "CursorExit", function() if lbl then pc(function() lbl.bgColor = bg(musicMode and C_PLAYING or C_MUSIC) end) end end)
    on_cursor(btn, "CursorDown", function() if lbl then pc(function() lbl.bgColor = bg(C_PRESS) end) end end)
    on_cursor(btn, "CursorUp", function() if lbl then pc(function() lbl.bgColor = bg(C_HOVER) end) end end)
    on_cursor(btn, "CursorClick", function() on_music_row("cursor") end)
    pc(function() btn:SetAsFirstSibling() end)
  end
  log("music.row", btn ~= nil and lbl ~= nil, "y=" .. num(y))
end

local function hide_leftovers()
  local n = 0
  for _, name in ipairs(LEFTOVERS) do
    local c = find_child(name)
    if c ~= nil then
      if pc(function() c:SetVisible(false) end) then n = n + 1 end
    end
  end
  log("hide.leftovers", n > 0, "n=" .. tostring(n))
end

local function bind_keys()
  local names = {
    "KeyboardCraftspersonKey1Down", "KeyboardCraftspersonKey2Down", "KeyboardCraftspersonKey3Down",
    "KeyboardCraftspersonKey4Down", "KeyboardCraftspersonKey5Down", "KeyboardCraftspersonKey6Down",
    "KeyboardCraftspersonKey7Down", "KeyboardCraftspersonKey8Down", "KeyboardCraftspersonKey9Down",
  }
  local bound = 0
  for i = 1, 9 do
    local enum = Enum.KeyEventType[names[i]]
    if enum ~= nil then
      local ok = pcall(function()
        panel:AddKeyEventListener(enum, function()
          on_row(i, "key" .. i)
          return true
        end)
      end)
      if ok then bound = bound + 1 end
    end
  end
  log("bind.keys", bound == 9, "n=" .. tostring(bound))
end

function OnUpdate(dt)
  tick = tick + 1
  if tick % 120 == 0 then
    log("tick", true, "n=" .. tostring(tick) .. " music=" .. tostring(musicMode) .. " track=" .. tostring(trackIdx))
  end
end

function OnStart()
  panel = script.object
  if panel == nil then
    printerr(TAG .. " no script.object")
    return
  end
  pcall(function() panel.showCursor = true end)
  status = find_child("txt_status")
  log("boot", true, "version=" .. VERSION .. " panel=" .. tostring(panel) .. " status=" .. tostring(status))

  find_target()
  if target ~= nil then
    pc(function() target:SetAsLastSibling() end)
    save_home()
    dump_control("target", target)
    log("target", true, "name=" .. tostring(target.name))
  else
    log("target", false, "missing")
  end

  dump_tree("start")
  build_rows()
  build_music_row()
  refresh_ui()
  hide_leftovers()
  bind_keys()
  set_status("READY " .. VERSION .. " n=" .. tostring(childCount) .. " " .. canvasText)
end

function OnDestroy()
  stop_bounce()
  kill_timer()
  if created ~= nil then pcall(game.DestroyClientUIControl, created) created = nil end
end

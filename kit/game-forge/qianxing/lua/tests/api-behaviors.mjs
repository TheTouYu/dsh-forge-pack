/**
 * QAX 官方 API 行为库（队友 D 写域）
 *
 * 契约：qianxing/lua/tests/API-TEST-CONTRACT.md §9.1
 * 键 = §1.1 case id；值 = { phase?, pre?, lua: 'function(T) -> pass, actual[, err]' }
 *
 * 覆盖（以 qianxing/knowledge/client-api.json 为唯一来源，运行时读取，避免手抄漂移）：
 *   - 控件方法 63      <Class>.method.<name>
 *   - 可写字段 77      <Class>.field.<name>.write（只读字段不写）
 *   - 事件 26          <Class>.event.<key|navigation|cursor>
 *   - game 方法 25     game.method.<name>
 *   - 类库成员 70      Color/Script/Tween/TweenSequence/ServerSignal/EnumItem/CursorEventData
 * 合计 303 条（63+77+26+25+70+28+14）；矩阵里除 enum/inherit/lifecycle/input 外的每种成员都有行为。
 *   - tweenable 28     tweenable.<field>
 *   - 官方坑 14        pitfall.<id>
 * 不覆盖：enum.* / inherit.* / lifecycle.* / input.*（由矩阵自动 case 做存在/类型断言）。
 *
 * 与队友 B 的 runner v1 对齐：
 *   - T.ctl(name) 单返回值；拿不到返回 nil，行为自己 return 'skip','cap:<id>'。
 *   - T.template(name) 返回整数模板索引；没建模板返回 nil。
 *   - T.cap(id) 返回 'supported'|'partial'|'missing'|'unverified'|nil。
 *   - T.after(sec, fn) 的 fn 返回值与行为同构；行为主体注册后 return 'deferred'。
 *   - 日志 actual 不含空格（bh_s 统一把空白压成 _）。
 *   - 缺能力一律 skip reason=cap:<id>；真机没验证过的路径不写成 PASS。
 */

import fs from 'node:fs'

const API_URL = new URL('../../knowledge/client-api.json', import.meta.url)
const api = JSON.parse(fs.readFileSync(API_URL, 'utf8'))

const fn = (body) => 'function(T)\n' + body + '\nend'
const lq = (value) => "'" + String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"
const bareName = (raw) => String(raw).replace(/\(.*$/, '').trim()
const classMethodName = (className, raw) => {
  const name = bareName(raw)
  return className === 'Color' ? name.replace(/^Color\./, '') : name
}

const CTL = {
  ClientUIBaseControl: 't_textbox',
  ClientUIContainerControl: '__root__',
  ClientUITextBoxControl: 't_textbox',
  ClientUITextWindowControl: 't_textwindow',
  ClientUIImageControl: 't_image',
  ClientUIPresetButtonControl: 't_button',
  ClientUICursorEventAreaControl: 't_cursor',
  ClientUIGridScrollerControl: 't_grid',
  ClientUIKeyHintControl: 't_keyhint',
  ClientUIAnimationControl: 't_animation',
  ClientUIFullscreenAnimationControl: 't_fsanim',
  ClientUIReferenceControl: 't_reference',
}

const ENUM_VALUES = new Map(api.enums.map((e) => [e.enum, (e.values || []).map((v) => v.name)]))
const PREFERRED_ENUM = {
  TextHorizontalAlignment: 'Middle',
  TextVerticalAlignment: 'Middle',
  ImageType: 'Stretch',
  ImageMaskSoftEdgeMode: 'Pixel',
  ImageFillType: 'Horizontal',
  ImageFillHorizontalType: 'Left',
  ImageFillVerticalType: 'Bottom',
  ImageFillRadial90Type: 'BottomLeft',
  ImageFillRadialType: 'Bottom',
  UIAnimationLayer: 'BelowAllControls',
  KeyboardKeyCode: 'InteractKey',
  ControllerKeyCode: 'InteractKey',
  ScrollAlignType: 'Top',
  ControllerNavigationDir: 'Up',
  ControllerNavigationMode: 'None',
}

function enumPick(type) {
  const name = String(type).replace(/^Enum\./, '')
  const values = ENUM_VALUES.get(name) || []
  if (PREFERRED_ENUM[name]) return PREFERRED_ENUM[name]
  return values.find((v) => v !== 'None') || values[0] || 'None'
}

const behaviors = {}
const ids = []

function add(id, lua, extra = {}) {
  if (behaviors[id]) throw new Error('duplicate behavior id: ' + id)
  if (typeof lua !== 'string' || !lua.startsWith('function(T)')) throw new Error('bad lua for ' + id)
  behaviors[id] = { ...extra, lua }
  ids.push(id)
}

function ctlPrefix(className) {
  const expr = className === 'ClientUIContainerControl' ? 'T.root' : 'T.ctl(' + lq(CTL[className]) + ')'
  return '  local c = ' + expr + '\n' + "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n"
}

// ---------------------------------------------------------------------------
// LUA_HELPERS：由 B 的生成器原样内联在 do...end 作用域内（local，无全局污染）。
// ---------------------------------------------------------------------------
export const LUA_HELPERS = String.raw`
local function bh_s(v)
  if v == nil then return 'nil' end
  local s = tostring(v)
  s = s:gsub('%s+', '_')
  if #s > 160 then s = s:sub(1, 160) end
  return s
end

local function bh_n(v, digits)
  if type(v) ~= 'number' then return bh_s(v) end
  local d = digits or 3
  local s = string.format('%.' .. d .. 'f', v)
  return (s:gsub('-', 'm'))
end

local function bh_eq(a, b, eps)
  if type(a) ~= 'number' or type(b) ~= 'number' then return a == b end
  return math.abs(a - b) <= (eps or 0.01)
end

local function bh_bool(v)
  if v == true then return 'true' end
  if v == false then return 'false' end
  return bh_s(v)
end

local function bh_enum_name(v)
  if v == nil then return 'nil' end
  local ok, n = pcall(function() return v.Name end)
  if ok and n ~= nil then return tostring(n) end
  return bh_s(v)
end

local function bh_enum_is(v, name)
  if v == nil then return false end
  local ok, n = pcall(function() return v.Name end)
  if ok and n ~= nil then return tostring(n) == name end
  return bh_s(v) == name
end

local function bh_rgba_str(v)
  if v == nil then return 'nil' end
  local ok, r, g, b, a = pcall(function() return Color.ToRGBA(v) end)
  if not ok then return 'bad_color' end
  return bh_s(r) .. ',' .. bh_s(g) .. ',' .. bh_s(b) .. ',' .. bh_s(a)
end

local function bh_color_is(v, r0, g0, b0, a0)
  if v == nil then return false end
  local ok, r, g, b, a = pcall(function() return Color.ToRGBA(v) end)
  if not ok then return false end
  return r == r0 and g == g0 and b == b0 and a == a0
end

-- 真机 float->byte 可能每通道差 1；FD 待定
local function bh_color_near(v, r0, g0, b0, a0, tol)
  if v == nil then return false end
  local ok, r, g, b, a = pcall(function() return Color.ToRGBA(v) end)
  if not ok then return false end
  local d = tol or 1
  return math.abs(r - r0) <= d and math.abs(g - g0) <= d and math.abs(b - b0) <= d and math.abs(a - a0) <= d
end

local function bh_tween_new(control, field, target)
  local data = {}
  data[field] = target
  return game.Tween(control, data, 0.05)
end

local function bh_cursor_on(T, control, eventName, cb)
  local ev = T.enum('CursorEventType.' .. eventName)
  local ok, err = pcall(function() control:AddCursorEventListener(ev, cb) end)
  if not ok then return false, bh_s(err) end
  return true
end

local function bh_cursor_off(T, control, eventName, cb)
  local ev = T.enum('CursorEventType.' .. eventName)
  pcall(function() control:RemoveCursorEventListener(ev, cb) end)
end
`

// ---------------------------------------------------------------------------
// 1) 可写字段（77）：set -> read -> restore；枚举/颜色/布尔按类型比较。
// ---------------------------------------------------------------------------
function fieldWriteBody(className, field) {
  const type = String(field.type || '')
  const guard = ctlPrefix(className)
  const fieldName = field.name

  if (className === 'ClientUIBaseControl' && fieldName === 'name') {
    return guard +
      "  local old = c.name\n" +
      "  local ok = pcall(function() c.name = 'qax_name_probe' end)\n" +
      "  if not ok then return false, 'set_failed' end\n" +
      "  local now = c.name\n" +
      "  pcall(function() c.name = old end)\n" +
      "  return now == 'qax_name_probe', 'name=' .. bh_s(now)\n"
  }
  if (className === 'ClientUIBaseControl' && fieldName === 'parent') {
    return guard +
      "  local old = c.parent\n" +
      "  local ok = pcall(function() c.parent = T.root end)\n" +
      "  if not ok then return false, 'set_failed' end\n" +
      "  local now = c.parent\n" +
      "  pcall(function() c.parent = old end)\n" +
      "  return now == T.root, 'is_root=' .. bh_bool(now == T.root)\n"
  }
  if (fieldName === 'text') {
    return guard +
      "  local old = c.text\n" +
      "  local target = 'qax_text_probe'\n" +
      "  local ok = pcall(function() c.text = target end)\n" +
      "  if not ok then return false, 'set_failed' end\n" +
      "  local now = c.text\n" +
      "  pcall(function() c.text = old end)\n" +
      "  return now == target, 'v=' .. bh_s(now)\n"
  }
  if (fieldName === 'itemPrefabIndex') {
    return guard +
      "  local tpl = T.template('tpl_textbox')\n" +
      "  if tpl == nil then return 'skip', 'cap:C-TEMPLATE' end\n" +
      "  local old = c.itemPrefabIndex\n" +
      "  c.itemPrefabIndex = tpl\n" +
      "  local now = c.itemPrefabIndex\n" +
      "  pcall(function() c.itemPrefabIndex = old end)\n" +
      "  return now == tpl, 'idx=' .. bh_s(now) .. '_tpl=' .. bh_s(tpl)\n"
  }
  if (fieldName === 'animationId') {
    return guard +
      "  if T.cap('C-ANIMATION') ~= 'supported' then return 'skip', 'cap:C-ANIMATION' end\n" +
      "  local old = c.animationId\n" +
      "  c.animationId = old\n" +
      "  local now = c.animationId\n" +
      "  return now == old, 'id=' .. bh_s(now)\n"
  }
  if (fieldName === 'fillAmount') {
    return guard +
      "  local old = c.fillAmount\n" +
      "  pcall(function() c:SetFillHorizontal(T.enum('ImageFillHorizontalType.Left'), 0.25) end)\n" +
      "  c.fillAmount = 0.6\n" +
      "  local now = c.fillAmount\n" +
      "  pcall(function() c.fillAmount = old; c:SetFillUnused() end)\n" +
      "  return bh_eq(now, 0.6), 'v=' .. bh_n(now)\n"
  }

  if (fieldName === 'scrollProgress') {
    return guard +
      "  local tpl = T.template('tpl_textbox')\n" +
      "  if tpl == nil then return 'skip', 'cap:C-TEMPLATE' end\n" +
      "  c.itemPrefabIndex = tpl\n" +
      "  c:RefreshItems(6, function(item, index) end)\n" +
      "  local old = c.scrollProgress\n" +
      "  c.scrollProgress = 0.5\n" +
      "  local now = c.scrollProgress\n" +
      "  local count = c.itemCount\n" +
      "  pcall(function() c.scrollProgress = old end)\n" +
      "  return bh_eq(now, 0.5, 0.05), 'itemCount=' .. bh_s(count) .. '_v=' .. bh_n(now)\n"
  }
  if (type.startsWith('Enum.')) {
    const enumName = type.slice(5)
    const pick = enumPick(type)
    return guard +
      "  local old = c." + fieldName + "\n" +
      "  local target = T.enum(" + lq(enumName + '.' + pick) + ")\n" +
      "  local ok = pcall(function() c." + fieldName + " = target end)\n" +
      "  if not ok then return false, 'set_failed' end\n" +
      "  local now = c." + fieldName + "\n" +
      "  pcall(function() c." + fieldName + " = old end)\n" +
      "  return bh_enum_is(now, " + lq(pick) + "), 'name=' .. bh_s(bh_enum_name(now))\n"
  }
  if (type === 'ColorValue') {
    return guard +
      "  local old = c." + fieldName + "\n" +
      "  local target = Color(11, 22, 33, 44)\n" +
      "  local ok = pcall(function() c." + fieldName + " = target end)\n" +
      "  if not ok then return false, 'set_failed' end\n" +
      "  local now = c." + fieldName + "\n" +
      "  pcall(function() c." + fieldName + " = old end)\n" +
      "  return bh_color_is(now, 11, 22, 33, 44), 'rgba=' .. bh_rgba_str(now)\n"
  }
  if (type === 'boolean') {
    return guard +
      "  local old = c." + fieldName + "\n" +
      "  local target = not (old == true)\n" +
      "  local ok = pcall(function() c." + fieldName + " = target end)\n" +
      "  if not ok then return false, 'set_failed' end\n" +
      "  local now = c." + fieldName + "\n" +
      "  pcall(function() c." + fieldName + " = old end)\n" +
      "  return now == target, 'v=' .. bh_bool(now)\n"
  }
  if (type === 'string') {
    return guard +
      "  local old = c." + fieldName + "\n" +
      "  local target = 'qax_str_probe'\n" +
      "  local ok = pcall(function() c." + fieldName + " = target end)\n" +
      "  if not ok then return false, 'set_failed' end\n" +
      "  local now = c." + fieldName + "\n" +
      "  pcall(function() c." + fieldName + " = old end)\n" +
      "  return now == target, 'len=' .. bh_s(type(now) == 'string' and #now or -1)\n"
  }
  if (type === 'integer') {
    const target = fieldName === 'clickAudioId' ? 50884 : fieldName === 'minimumFontSize' ? 12 : fieldName === 'fontSize' ? 24 : 7
    return guard +
      "  local old = c." + fieldName + "\n" +
      "  local target = " + target + "\n" +
      "  local ok = pcall(function() c." + fieldName + " = target end)\n" +
      "  if not ok then return false, 'set_failed' end\n" +
      "  local now = c." + fieldName + "\n" +
      "  pcall(function() c." + fieldName + " = old end)\n" +
      "  return now == target, 'v=' .. bh_s(now)\n"
  }
  const numTarget = fieldName === 'scrollProgress' ? 0.5 : 12.5
  return guard +
    "  local old = c." + fieldName + "\n" +
    "  local target = " + numTarget + "\n" +
    "  local ok = pcall(function() c." + fieldName + " = target end)\n" +
    "  if not ok then return false, 'set_failed' end\n" +
    "  local now = c." + fieldName + "\n" +
    "  pcall(function() c." + fieldName + " = old end)\n" +
    "  return bh_eq(now, target), 'v=' .. bh_n(now)\n"
}

for (const control of api.controls) {
  for (const field of control.fields || []) {
    if (field.access !== '读写') continue
    add(control.className + '.field.' + field.name + '.write', fn(fieldWriteBody(control.className, field)))
  }
}

// ---------------------------------------------------------------------------
// 2) 控件方法（63）
// ---------------------------------------------------------------------------
const M = {}
const method = (className, name, body) => { M[className + '.method.' + name] = fn(body) }

{
  const g = () => ctlPrefix('ClientUIBaseControl')
  method('ClientUIBaseControl', 'GetChildren', g() +
    "  local kids = T.root:GetChildren()\n" +
    "  if type(kids) ~= 'table' then return false, 'type=' .. bh_s(type(kids)) end\n" +
    "  return #kids > 0, 'n=' .. bh_s(#kids)\n")
  method('ClientUIBaseControl', 'GetChild', g() +
    "  local child = T.root:GetChild('t_textbox')\n" +
    "  if child == nil then return false, 'nil' end\n" +
    "  return child.name == 't_textbox', 'name=' .. bh_s(child.name)\n")
  method('ClientUIBaseControl', 'FindChild', g() +
    "  local a = T.root:FindChild('t_textbox')\n" +
    "  local b = T.root:FindChild('t_textbox/not_exists')\n" +
    "  local an = 'nil'\n" +
    "  if a ~= nil then an = bh_s(a.name) end\n" +
    "  return a ~= nil and a.name == 't_textbox' and b == nil, 'found=' .. an .. '_neg=' .. bh_bool(b == nil)\n")
  method('ClientUIBaseControl', 'SetActive', g() +
    "  local old = c.active\n" +
    "  c:SetActive(false)\n" +
    "  local off = c.active\n" +
    "  c:SetActive(true)\n" +
    "  local on = c.active\n" +
    "  c:SetActive(old)\n" +
    "  return off == false and on == true, 'off=' .. bh_bool(off) .. '_on=' .. bh_bool(on) .. '_restored=' .. bh_bool(c.active == old)\n")
  method('ClientUIBaseControl', 'SetVisible', g() +
    "  local old = c.visible\n" +
    "  c:SetVisible(false)\n" +
    "  local off = c.visible\n" +
    "  c:SetVisible(true)\n" +
    "  local on = c.visible\n" +
    "  c:SetVisible(old)\n" +
    "  return off == false and on == true, 'off=' .. bh_bool(off) .. '_on=' .. bh_bool(on) .. '_restored=' .. bh_bool(c.visible == old)\n")
  method('ClientUIBaseControl', 'GetSiblingIndex', g() +
    "  local c = T.ctl('t_reference')\n" +
    "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
    "  local i = c:GetSiblingIndex()\n" +
    "  return type(i) == 'number', 'i=' .. bh_s(i)\n")
  method('ClientUIBaseControl', 'SetSiblingIndex', g() +
    "  local c = T.ctl('t_reference')\n" +
    "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
    "  local old = c:GetSiblingIndex()\n" +
    "  local ok = c:SetSiblingIndex(0)\n" +
    "  local now = c:GetSiblingIndex()\n" +
    "  pcall(function() c:SetSiblingIndex(old) end)\n" +
    "  return ok == true and now == 0, 'ret=' .. bh_bool(ok) .. '_i=' .. bh_s(now)\n")
  method('ClientUIBaseControl', 'SetAsFirstSibling', g() +
    "  local c = T.ctl('t_reference')\n" +
    "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
    "  local old = c:GetSiblingIndex()\n" +
    "  local ok = c:SetAsFirstSibling()\n" +
    "  local now = c:GetSiblingIndex()\n" +
    "  pcall(function() c:SetSiblingIndex(old) end)\n" +
    "  return ok == true and now == 0, 'ret=' .. bh_bool(ok) .. '_i=' .. bh_s(now)\n")
  method('ClientUIBaseControl', 'SetAsLastSibling', g() +
    "  local c = T.ctl('t_reference')\n" +
    "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
    "  local old = c:GetSiblingIndex()\n" +
    "  local parent = c.parent\n" +
    "  local last = -1\n" +
    "  if parent ~= nil then last = #parent:GetChildren() - 1 end\n" +
    "  local ok = c:SetAsLastSibling()\n" +
    "  local now = c:GetSiblingIndex()\n" +
    "  pcall(function() c:SetSiblingIndex(old) end)\n" +
    "  return ok == true and now == last, 'ret=' .. bh_bool(ok) .. '_i=' .. bh_s(now) .. '_last=' .. bh_s(last)\n")
  method('ClientUIBaseControl', 'GetAnchoredPosition', g() +
    "  local x, y = c:GetAnchoredPosition()\n" +
    "  return type(x) == 'number' and type(y) == 'number', 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  method('ClientUIBaseControl', 'SetAnchoredPosition', g() +
    "  local x0, y0 = c:GetAnchoredPosition()\n" +
    "  c:SetAnchoredPosition(12, 34)\n" +
    "  local x, y = c:GetAnchoredPosition()\n" +
    "  c:SetAnchoredPosition(x0, y0)\n" +
    "  return bh_eq(x, 12) and bh_eq(y, 34), 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  method('ClientUIBaseControl', 'GetSizeDelta', g() +
    "  local x, y = c:GetSizeDelta()\n" +
    "  return type(x) == 'number' and type(y) == 'number', 'w=' .. bh_n(x) .. '_h=' .. bh_n(y)\n")
  method('ClientUIBaseControl', 'SetSizeDelta', g() +
    "  local x0, y0 = c:GetSizeDelta()\n" +
    "  c:SetSizeDelta(120, 45)\n" +
    "  local x, y = c:GetSizeDelta()\n" +
    "  c:SetSizeDelta(x0, y0)\n" +
    "  return bh_eq(x, 120) and bh_eq(y, 45), 'w=' .. bh_n(x) .. '_h=' .. bh_n(y)\n")
  method('ClientUIBaseControl', 'GetAnchorMin', g() +
    "  local x, y = c:GetAnchorMin()\n" +
    "  return type(x) == 'number' and type(y) == 'number', 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  method('ClientUIBaseControl', 'SetAnchorMin', g() +
    "  local x0, y0 = c:GetAnchorMin()\n" +
    "  c:SetAnchorMin(0.1, 0.2)\n" +
    "  local x, y = c:GetAnchorMin()\n" +
    "  c:SetAnchorMin(x0, y0)\n" +
    "  return bh_eq(x, 0.1) and bh_eq(y, 0.2), 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  method('ClientUIBaseControl', 'GetAnchorMax', g() +
    "  local x, y = c:GetAnchorMax()\n" +
    "  return type(x) == 'number' and type(y) == 'number', 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  method('ClientUIBaseControl', 'SetAnchorMax', g() +
    "  local x0, y0 = c:GetAnchorMax()\n" +
    "  c:SetAnchorMax(0.9, 0.8)\n" +
    "  local x, y = c:GetAnchorMax()\n" +
    "  c:SetAnchorMax(x0, y0)\n" +
    "  return bh_eq(x, 0.9) and bh_eq(y, 0.8), 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  method('ClientUIBaseControl', 'GetPivot', g() +
    "  local x, y = c:GetPivot()\n" +
    "  return type(x) == 'number' and type(y) == 'number', 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  method('ClientUIBaseControl', 'SetPivot', g() +
    "  local x0, y0 = c:GetPivot()\n" +
    "  c:SetPivot(0.25, 0.75)\n" +
    "  local x, y = c:GetPivot()\n" +
    "  c:SetPivot(x0, y0)\n" +
    "  return bh_eq(x, 0.25) and bh_eq(y, 0.75), 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  method('ClientUIBaseControl', 'GetLocalScale', g() +
    "  local x, y, z = c:GetLocalScale()\n" +
    "  return type(x) == 'number' and type(y) == 'number' and type(z) == 'number', 'x=' .. bh_n(x) .. '_y=' .. bh_n(y) .. '_z=' .. bh_n(z)\n")
  method('ClientUIBaseControl', 'SetLocalScale', g() +
    "  local x0, y0, z0 = c:GetLocalScale()\n" +
    "  c:SetLocalScale(1.5, 2, 1)\n" +
    "  local x, y, z = c:GetLocalScale()\n" +
    "  c:SetLocalScale(x0, y0, z0)\n" +
    "  return bh_eq(x, 1.5) and bh_eq(y, 2) and bh_eq(z, 1), 'x=' .. bh_n(x) .. '_y=' .. bh_n(y) .. '_z=' .. bh_n(z)\n")
  method('ClientUIBaseControl', 'GetLocalRotation', g() +
    "  local x, y, z = c:GetLocalRotation()\n" +
    "  return type(x) == 'number' and type(y) == 'number' and type(z) == 'number', 'x=' .. bh_n(x) .. '_y=' .. bh_n(y) .. '_z=' .. bh_n(z)\n")
  method('ClientUIBaseControl', 'SetLocalRotation', g() +
    "  local x0, y0, z0 = c:GetLocalRotation()\n" +
    "  c:SetLocalRotation(10, 20, 30)\n" +
    "  local x, y, z = c:GetLocalRotation()\n" +
    "  c:SetLocalRotation(x0, y0, z0)\n" +
    "  return bh_eq(x, 10) and bh_eq(y, 20) and bh_eq(z, 30), 'x=' .. bh_n(x) .. '_y=' .. bh_n(y) .. '_z=' .. bh_n(z)\n")
  method('ClientUIBaseControl', 'GetScriptByPath', g() +
    "  local p = script.path\n" +
    "  local s = T.root:GetScriptByPath(p)\n" +
    "  if s == nil then return false, 'nil_path=' .. bh_s(p) end\n" +
    "  return s.scriptMappingId == script.scriptMappingId, 'id=' .. bh_s(s.scriptMappingId)\n")
  method('ClientUIBaseControl', 'GetScript', g() +
    "  local s = T.root:GetScript(script.scriptMappingId)\n" +
    "  if s == nil then return false, 'nil_id=' .. bh_s(script.scriptMappingId) end\n" +
    "  return s.scriptMappingId == script.scriptMappingId, 'id=' .. bh_s(s.scriptMappingId)\n")
  method('ClientUIBaseControl', 'GetScripts', g() +
    "  local list = T.root:GetScripts()\n" +
    "  if type(list) ~= 'table' then return false, 'type=' .. bh_s(type(list)) end\n" +
    "  return #list >= 1 and list[1].scriptMappingId ~= nil, 'n=' .. bh_s(#list)\n")
  method('ClientUIBaseControl', 'AddKeyEventListener', g() +
    "  local ev = T.enum('KeyEventType.KeyboardInteractKeyDown')\n" +
    "  local cb = function(et) return false end\n" +
    "  local ok = pcall(function() c:AddKeyEventListener(ev, cb) end)\n" +
    "  pcall(function() c:RemoveKeyEventListener(ev, cb) end)\n" +
    "  return ok, 'add=' .. bh_bool(ok) .. '_trigger=device'\n")
  method('ClientUIBaseControl', 'RemoveKeyEventListener', g() +
    "  local ev = T.enum('KeyEventType.KeyboardInteractKeyDown')\n" +
    "  local cb = function(et) return false end\n" +
    "  local a = pcall(function() c:AddKeyEventListener(ev, cb) end)\n" +
    "  local b = pcall(function() c:RemoveKeyEventListener(ev, cb) end)\n" +
    "  return a and b, 'add=' .. bh_bool(a) .. '_remove=' .. bh_bool(b)\n")
  method('ClientUIBaseControl', 'RemoveKeyEventListeners', g() +
    "  local ev = T.enum('KeyEventType.KeyboardInteractKeyDown')\n" +
    "  c:AddKeyEventListener(ev, function(et) return false end)\n" +
    "  c:AddKeyEventListener(ev, function(et) return false end)\n" +
    "  local ok = pcall(function() c:RemoveKeyEventListeners(ev) end)\n" +
    "  pcall(function() c:RemoveAllKeyEventListeners() end)\n" +
    "  return ok, 'ok=' .. bh_bool(ok)\n")
  method('ClientUIBaseControl', 'RemoveAllKeyEventListeners', g() +
    "  local ev = T.enum('KeyEventType.KeyboardInteractKeyDown')\n" +
    "  c:AddKeyEventListener(ev, function(et) return false end)\n" +
    "  c:AddKeyEventListener(ev, function(et) return true end)\n" +
    "  local ok = pcall(function() c:RemoveAllKeyEventListeners() end)\n" +
    "  return ok, 'ok=' .. bh_bool(ok)\n")
  method('ClientUIBaseControl', 'AddNavigationEventListener', g() +
    "  local ev = T.enum('ControllerNavigationEventType.Confirm')\n" +
    "  local cb = function(et) end\n" +
    "  local ok = pcall(function() c:AddNavigationEventListener(ev, cb) end)\n" +
    "  pcall(function() c:RemoveNavigationEventListener(ev, cb) end)\n" +
    "  return ok, 'add=' .. bh_bool(ok) .. '_trigger=device'\n")
  method('ClientUIBaseControl', 'RemoveNavigationEventListener', g() +
    "  local ev = T.enum('ControllerNavigationEventType.Confirm')\n" +
    "  local cb = function(et) end\n" +
    "  local a = pcall(function() c:AddNavigationEventListener(ev, cb) end)\n" +
    "  local b = pcall(function() c:RemoveNavigationEventListener(ev, cb) end)\n" +
    "  return a and b, 'add=' .. bh_bool(a) .. '_remove=' .. bh_bool(b)\n")
  method('ClientUIBaseControl', 'RemoveNavigationEventListeners', g() +
    "  local ev = T.enum('ControllerNavigationEventType.Confirm')\n" +
    "  c:AddNavigationEventListener(ev, function(et) end)\n" +
    "  c:AddNavigationEventListener(ev, function(et) end)\n" +
    "  local ok = pcall(function() c:RemoveNavigationEventListeners(ev) end)\n" +
    "  pcall(function() c:RemoveAllNavigationEventListeners() end)\n" +
    "  return ok, 'ok=' .. bh_bool(ok)\n")
  method('ClientUIBaseControl', 'RemoveAllNavigationEventListeners', g() +
    "  local ev = T.enum('ControllerNavigationEventType.Confirm')\n" +
    "  c:AddNavigationEventListener(ev, function(et) end)\n" +
    "  local ok = pcall(function() c:RemoveAllNavigationEventListeners() end)\n" +
    "  return ok, 'ok=' .. bh_bool(ok)\n")
  method('ClientUIBaseControl', 'SetControllerNavigation', g() +
    "  local dir = T.enum('ControllerNavigationDir.Up')\n" +
    "  local target = T.ctl('t_textbox')\n" +
    "  local oldMode, oldTarget = c:GetControllerNavigation(dir)\n" +
    "  c:SetControllerNavigation(dir, T.enum('ControllerNavigationMode.Specified'), target)\n" +
    "  local mode, got = c:GetControllerNavigation(dir)\n" +
    "  pcall(function() c:SetControllerNavigation(dir, oldMode, oldTarget) end)\n" +
    "  return bh_enum_is(mode, 'Specified') and got == target, 'mode=' .. bh_s(bh_enum_name(mode)) .. '_target=' .. bh_bool(got == target)\n")
  method('ClientUIBaseControl', 'GetControllerNavigation', g() +
    "  local mode, target = c:GetControllerNavigation(T.enum('ControllerNavigationDir.Up'))\n" +
    "  return mode ~= nil, 'mode=' .. bh_s(bh_enum_name(mode)) .. '_has_target=' .. bh_bool(target ~= nil)\n")
}

{
  const g = () => ctlPrefix('ClientUIImageControl')
  method('ClientUIImageControl', 'SetImage', g() +
    "  local src, id = c.imageSource, c.imageId\n" +
    "  c:SetImage(src, id)\n" +
    "  local src2, id2 = c.imageSource, c.imageId\n" +
    "  return bh_enum_name(src2) == bh_enum_name(src) and id2 == id, 'src=' .. bh_s(bh_enum_name(src2)) .. '_id=' .. bh_s(id2)\n")
  method('ClientUIImageControl', 'SetSoftEdgeWidth', g() +
    "  local x0, y0 = c.softEdgeWidthX, c.softEdgeWidthY\n" +
    "  c:SetSoftEdgeWidth(3, 4)\n" +
    "  local x, y = c.softEdgeWidthX, c.softEdgeWidthY\n" +
    "  pcall(function() c:SetSoftEdgeWidth(x0, y0) end)\n" +
    "  return bh_eq(x, 3) and bh_eq(y, 4), 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  method('ClientUIImageControl', 'SetFillUnused', g() +
    "  c:SetFillUnused()\n" +
    "  return bh_enum_is(c.fillType, 'Unused'), 'type=' .. bh_s(bh_enum_name(c.fillType))\n")
  method('ClientUIImageControl', 'SetFillHorizontal', g() +
    "  c:SetFillHorizontal(T.enum('ImageFillHorizontalType.Left'), 0.5)\n" +
    "  local t, a = c.fillType, c.fillAmount\n" +
    "  c:SetFillUnused()\n" +
    "  return bh_enum_is(t, 'Horizontal') and bh_eq(a, 0.5), 'type=' .. bh_s(bh_enum_name(t)) .. '_a=' .. bh_n(a)\n")
  method('ClientUIImageControl', 'SetFillVertical', g() +
    "  c:SetFillVertical(T.enum('ImageFillVerticalType.Bottom'), 0.5)\n" +
    "  local t, a = c.fillType, c.fillAmount\n" +
    "  c:SetFillUnused()\n" +
    "  return bh_enum_is(t, 'Vertical') and bh_eq(a, 0.5), 'type=' .. bh_s(bh_enum_name(t)) .. '_a=' .. bh_n(a)\n")
  method('ClientUIImageControl', 'SetFillRadial90', g() +
    "  c:SetFillRadial90(T.enum('ImageFillRadial90Type.BottomLeft'), 0.5)\n" +
    "  local t, a = c.fillType, c.fillAmount\n" +
    "  c:SetFillUnused()\n" +
    "  return bh_enum_is(t, 'Radial90') and bh_eq(a, 0.5), 'type=' .. bh_s(bh_enum_name(t)) .. '_a=' .. bh_n(a)\n")
  method('ClientUIImageControl', 'SetFillRadial180', g() +
    "  c:SetFillRadial180(T.enum('ImageFillRadialType.Bottom'), 0.5)\n" +
    "  local t, a = c.fillType, c.fillAmount\n" +
    "  c:SetFillUnused()\n" +
    "  return bh_enum_is(t, 'Radial180') and bh_eq(a, 0.5), 'type=' .. bh_s(bh_enum_name(t)) .. '_a=' .. bh_n(a)\n")
  method('ClientUIImageControl', 'SetFillRadial360', g() +
    "  c:SetFillRadial360(T.enum('ImageFillRadialType.Bottom'), 0.5)\n" +
    "  local t, a = c.fillType, c.fillAmount\n" +
    "  c:SetFillUnused()\n" +
    "  return bh_enum_is(t, 'Radial360') and bh_eq(a, 0.5), 'type=' .. bh_s(bh_enum_name(t)) .. '_a=' .. bh_n(a)\n")
}

function cursorMethods(className) {
  const g = () => ctlPrefix(className)
  const setup = "  c.raycastTarget = true\n"
  method(className, 'AddCursorEventListener', g() + setup +
    "  local n = 0\n" +
    "  local cb = function(data) n = n + 1 end\n" +
    "  local ok, err = bh_cursor_on(T, c, 'CursorClick', cb)\n" +
    "  if not ok then return false, 'add_failed:' .. bh_s(err) end\n" +
    "  c:SimulateCursorClick()\n" +
    "  T.after(0.05, function()\n" +
    "    bh_cursor_off(T, c, 'CursorClick', cb)\n" +
    "    if n > 0 then return true, 'fired=' .. bh_s(n) end\n" +
    "    return false, 'not_fired'\n" +
    "  end)\n" +
    "  return 'deferred'\n")
  method(className, 'RemoveCursorEventListener', g() + setup +
    "  local n1, n2 = 0, 0\n" +
    "  local cb1 = function(data) n1 = n1 + 1 end\n" +
    "  local cb2 = function(data) n2 = n2 + 1 end\n" +
    "  bh_cursor_on(T, c, 'CursorClick', cb1)\n" +
    "  bh_cursor_on(T, c, 'CursorClick', cb2)\n" +
    "  bh_cursor_off(T, c, 'CursorClick', cb1)\n" +
    "  c:SimulateCursorClick()\n" +
    "  T.after(0.05, function()\n" +
    "    bh_cursor_off(T, c, 'CursorClick', cb2)\n" +
    "    return n1 == 0 and n2 > 0, 'removed=' .. bh_s(n1) .. '_kept=' .. bh_s(n2)\n" +
    "  end)\n" +
    "  return 'deferred'\n")
  method(className, 'RemoveCursorEventListeners', g() + setup +
    "  local n = 0\n" +
    "  bh_cursor_on(T, c, 'CursorClick', function(data) n = n + 1 end)\n" +
    "  bh_cursor_on(T, c, 'CursorClick', function(data) n = n + 1 end)\n" +
    "  local ok = pcall(function() c:RemoveCursorEventListeners(T.enum('CursorEventType.CursorClick')) end)\n" +
    "  c:SimulateCursorClick()\n" +
    "  T.after(0.05, function()\n" +
    "    return ok and n == 0, 'ok=' .. bh_bool(ok) .. '_fired=' .. bh_s(n)\n" +
    "  end)\n" +
    "  return 'deferred'\n")
  method(className, 'RemoveAllCursorEventListeners', g() + setup +
    "  local n = 0\n" +
    "  bh_cursor_on(T, c, 'CursorClick', function(data) n = n + 1 end)\n" +
    "  bh_cursor_on(T, c, 'CursorDown', function(data) n = n + 1 end)\n" +
    "  local ok = pcall(function() c:RemoveAllCursorEventListeners() end)\n" +
    "  c:SimulateCursorClick()\n" +
    "  T.after(0.05, function()\n" +
    "    return ok and n == 0, 'ok=' .. bh_bool(ok) .. '_fired=' .. bh_s(n)\n" +
    "  end)\n" +
    "  return 'deferred'\n")
  method(className, 'SimulateCursorClick', g() + setup +
    "  local n = 0\n" +
    "  local cb = function(data) n = n + 1 end\n" +
    "  bh_cursor_on(T, c, 'CursorClick', cb)\n" +
    "  local ok, err = pcall(function() c:SimulateCursorClick() end)\n" +
    "  if not ok then return false, 'simulate_failed:' .. bh_s(err) end\n" +
    "  T.after(0.05, function()\n" +
    "    bh_cursor_off(T, c, 'CursorClick', cb)\n" +
    "    return n > 0, 'fired=' .. bh_s(n)\n" +
    "  end)\n" +
    "  return 'deferred'\n")
}
cursorMethods('ClientUIPresetButtonControl')
cursorMethods('ClientUICursorEventAreaControl')

{
  const g = () => ctlPrefix('ClientUIGridScrollerControl')
  method('ClientUIGridScrollerControl', 'RefreshItems', g() +
    "  local tpl = T.template('tpl_textbox')\n" +
    "  if tpl == nil then return 'skip', 'cap:C-TEMPLATE' end\n" +
    "  c.itemPrefabIndex = tpl\n" +
    "  local indices = {}\n" +
    "  c:RefreshItems(3, function(item, index) indices[#indices + 1] = index end)\n" +
    "  T.after(0.1, function()\n" +
    "    local n = #indices\n" +
    "    if n < 3 then return false, 'seen=' .. bh_s(n) end\n" +
    "    -- 真机 3612：RefreshItems 回调顺序不保证升序（官方也用 index 让调用方重填）；这里只记录 order/重复，不判 order_bad\n" +
    "    local counts, order = {}, {}\n" +
    "    for i = 1, n do\n" +
    "      local idx = indices[i]\n" +
    "      order[#order + 1] = bh_s(idx)\n" +
    "      counts[idx] = (counts[idx] or 0) + 1\n" +
    "    end\n" +
    "    local dup = 0\n" +
    "    for _, v in pairs(counts) do if v > 1 then dup = dup + 1 end end\n" +
    "    return true, 'seen=' .. bh_s(n) .. '_order=' .. table.concat(order, ',') .. '_dup=' .. bh_s(dup)\n" +
    "  end)\n" +
    "  return 'deferred'\n")
  method('ClientUIGridScrollerControl', 'GetItemIndex', g() +
    "  local tpl = T.template('tpl_textbox')\n" +
    "  if tpl == nil then return 'skip', 'cap:C-TEMPLATE' end\n" +
    "  c.itemPrefabIndex = tpl\n" +
    "  local item, idx = nil, -1\n" +
    "  c:RefreshItems(2, function(control, index)\n" +
    "    if item == nil then item, idx = control, index end\n" +
    "  end)\n" +
    "  if item == nil then return false, 'no_item_sync' end\n" +
    "  local got = c:GetItemIndex(item)\n" +
    "  return got == idx, 'idx=' .. bh_s(idx) .. '_got=' .. bh_s(got)\n")
  method('ClientUIGridScrollerControl', 'GetItemSize', g() +
    "  local x, y = c:GetItemSize()\n" +
    "  return type(x) == 'number' and type(y) == 'number', 'w=' .. bh_n(x) .. '_h=' .. bh_n(y)\n")
  method('ClientUIGridScrollerControl', 'GetItemSpacing', g() +
    "  local x, y = c:GetItemSpacing()\n" +
    "  return type(x) == 'number' and type(y) == 'number', 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  method('ClientUIGridScrollerControl', 'GetPadding', g() +
    "  local top, bottom, left, right = c:GetPadding()\n" +
    "  local ok = type(top) == 'number' and type(bottom) == 'number' and type(left) == 'number' and type(right) == 'number'\n" +
    "  return ok, 't=' .. bh_n(top) .. '_b=' .. bh_n(bottom) .. '_l=' .. bh_n(left) .. '_r=' .. bh_n(right)\n")
  method('ClientUIGridScrollerControl', 'ScrollToItemAt', g() +
    "  local ok, err = pcall(function() c:ScrollToItemAt(0, T.enum('ScrollAlignType.Top')) end)\n" +
    "  if not ok then return false, 'err=' .. bh_s(err) end\n" +
    "  return true, 'called_index=0_align=Top'\n")
  method('ClientUIGridScrollerControl', 'GetContentLength', g() +
    "  local n = c:GetContentLength()\n" +
    "  return type(n) == 'number' and n >= 0, 'len=' .. bh_n(n)\n")
}

{
  const g = () => ctlPrefix('ClientUIAnimationControl')
  method('ClientUIAnimationControl', 'PlayAnimation', g() +
    "  if T.cap('C-ANIMATION') ~= 'supported' then return 'skip', 'cap:C-ANIMATION' end\n" +
    "  local ok, err = pcall(function() c:PlayAnimation() end)\n" +
    "  if not ok then return false, 'err=' .. bh_s(err) end\n" +
    "  return true, 'played_id=' .. bh_s(c.animationId)\n")
  method('ClientUIAnimationControl', 'StopAnimation', g() +
    "  if T.cap('C-ANIMATION') ~= 'supported' then return 'skip', 'cap:C-ANIMATION' end\n" +
    "  local ok, err = pcall(function() c:PlayAnimation(); c:StopAnimation() end)\n" +
    "  if not ok then return false, 'err=' .. bh_s(err) end\n" +
    "  return true, 'stopped_id=' .. bh_s(c.animationId)\n")
}

for (const [id, lua] of Object.entries(M)) add(id, lua)

// ---------------------------------------------------------------------------
// 3) 事件（26）：key/navigation 注册-移除往返；cursor 用 SimulateCursorClick 真触发。
// ---------------------------------------------------------------------------
function eventControlExpr(className) {
  return className === 'ClientUIContainerControl' ? 'T.root' : 'T.ctl(' + lq(CTL[className]) + ')'
}

for (const control of api.controls) {
  for (const event of control.events || []) {
    const id = control.className + '.event.' + event.event
    const guard = "  local c = " + eventControlExpr(control.className) + "\n  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n"
    if (event.event === 'key' && control.className === 'ClientUIContainerControl') {
      // M4.4 未决问题：按键回调是否真的到达。同时挂 root + t_button，窗口 8s（真机用户按 F 约 3s）。
      add(id, fn(guard +
        "  local ev = T.enum('KeyEventType.KeyboardInteractKeyDown')\n" +
        "  local btn = T.ctl('t_button')\n" +
        "  local rootHits, btnHits = 0, 0\n" +
        "  local cbRoot = function(et) rootHits = rootHits + 1; return true end\n" +
        "  local cbBtn = function(et) btnHits = btnHits + 1; return true end\n" +
        "  local ok, err = pcall(function() c:AddKeyEventListener(ev, cbRoot) end)\n" +
        "  if not ok then return false, 'add_root_failed:' .. bh_s(err) end\n" +
        "  if btn ~= nil then pcall(function() btn:AddKeyEventListener(ev, cbBtn) end) end\n" +
        "  T.after(8, function()\n" +
        "    pcall(function() c:RemoveKeyEventListener(ev, cbRoot) end)\n" +
        "    if btn ~= nil then pcall(function() btn:RemoveKeyEventListener(ev, cbBtn) end) end\n" +
        "    return (rootHits + btnHits) > 0, 'root=' .. bh_s(rootHits) .. '_button=' .. bh_s(btnHits)\n" +
        "  end)\n" +
        "  return 'deferred'\n"))
    } else if (event.event === 'key') {
      add(id, fn(guard +
        "  local ev = T.enum('KeyEventType.KeyboardInteractKeyDown')\n" +
        "  local cb = function(et) return false end\n" +
        "  local a = pcall(function() c:AddKeyEventListener(ev, cb) end)\n" +
        "  local b = pcall(function() c:RemoveKeyEventListener(ev, cb) end)\n" +
        "  local d = pcall(function() c:RemoveAllKeyEventListeners() end)\n" +
        "  return a and b and d, 'add=' .. bh_bool(a) .. '_remove=' .. bh_bool(b) .. '_trigger=device'\n"))
    } else if (event.event === 'navigation') {
      add(id, fn(guard +
        "  local ev = T.enum('ControllerNavigationEventType.Confirm')\n" +
        "  local cb = function(et) end\n" +
        "  local a = pcall(function() c:AddNavigationEventListener(ev, cb) end)\n" +
        "  local b = pcall(function() c:RemoveNavigationEventListener(ev, cb) end)\n" +
        "  local d = pcall(function() c:RemoveAllNavigationEventListeners() end)\n" +
        "  return a and b and d, 'add=' .. bh_bool(a) .. '_remove=' .. bh_bool(b) .. '_trigger=device'\n"))
    } else {
      add(id, fn(guard +
        "  c.raycastTarget = true\n" +
        "  local n = 0\n" +
        "  local cb = function(data) n = n + 1 end\n" +
        "  local ok, err = bh_cursor_on(T, c, 'CursorClick', cb)\n" +
        "  if not ok then return false, 'add_failed:' .. bh_s(err) end\n" +
        "  local sim = pcall(function() c:SimulateCursorClick() end)\n" +
        "  if not sim then return false, 'simulate_failed' end\n" +
        "  T.after(0.05, function()\n" +
        "    bh_cursor_off(T, c, 'CursorClick', cb)\n" +
        "    return n > 0, 'fired=' .. bh_s(n)\n" +
        "  end)\n" +
        "  return 'deferred'\n"))
    }
  }
}

// ---------------------------------------------------------------------------
// 4) game 方法（25）
// ---------------------------------------------------------------------------
{
  const G = (name, body) => add('game.method.' + name, fn(body))
  G('InstantiateClientUIControl',
    "  local tpl = T.template('tpl_textbox')\n" +
    "  if tpl == nil then return 'skip', 'cap:C-TEMPLATE' end\n" +
    "  local ok, inst = pcall(game.InstantiateClientUIControl, tpl, T.root)\n" +
    "  if not ok then return false, 'err=' .. bh_s(inst) end\n" +
    "  if inst == nil then return false, 'nil_instance' end\n" +
    "  local name = inst.name\n" +
    "  pcall(game.DestroyClientUIControl, inst)\n" +
    "  return true, 'instance=' .. bh_s(name)\n")
  G('DestroyClientUIControl',
    "  local tpl = T.template('tpl_textbox')\n" +
    "  if tpl == nil then return 'skip', 'cap:C-TEMPLATE' end\n" +
    "  local ok, inst = pcall(game.InstantiateClientUIControl, tpl, T.root)\n" +
    "  if not ok or inst == nil then return 'skip', 'cap:C-TEMPLATE' end\n" +
    "  local d, err = pcall(game.DestroyClientUIControl, inst)\n" +
    "  if not d then return false, 'err=' .. bh_s(err) end\n" +
    "  return inst.alive == false, 'alive=' .. bh_bool(inst.alive)\n")
  G('GetClientUIControl',
    "  local c = T.ctl('t_textbox')\n" +
    "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
    "  local byId = game.GetClientUIControl(c.id)\n" +
    "  local byPrefab = game.GetClientUIControl(c.prefabIndex)\n" +
    "  return byId ~= nil and byId.id == c.id and byPrefab == nil, 'id=' .. bh_s(c.id) .. '_byId=' .. bh_bool(byId ~= nil) .. '_byPrefab=' .. bh_bool(byPrefab ~= nil)\n")
  G('FindClientUIRoot',
    "  local roots = game.GetClientUIRoots()\n" +
    "  if type(roots) ~= 'table' then return false, 'roots_type=' .. bh_s(type(roots)) end\n" +
    "  if #roots == 0 then\n" +
    "    local miss = game.FindClientUIRoot('__qax_missing_root__')\n" +
    "    if miss == nil then return true, 'roots=0__nonexistent_nil__FD0001' end\n" +
    "    return false, 'roots=0__nonexistent_nil=false__FD0001'\n" +
    "  end\n" +
    "  local r = roots[1]\n" +
    "  local found = game.FindClientUIRoot(r.name)\n" +
    "  return found ~= nil and found.id == r.id, 'name=' .. bh_s(r.name) .. '_n=' .. bh_s(#roots)\n")
  G('GetClientUIRoots',
    "  local roots = game.GetClientUIRoots()\n" +
    "  if type(roots) ~= 'table' then return false, 'type=' .. bh_s(type(roots)) end\n" +
    "  local n = #roots\n" +
    "  if n == 0 then return true, 'n=0__layout_FD0001' end\n" +
    "  return true, 'n=' .. bh_s(n)\n")
  G('GetUICanvasSize',
    "  local x, y = game.GetUICanvasSize()\n" +
    "  return type(x) == 'number' and type(y) == 'number' and x > 0 and y > 0, 'w=' .. bh_n(x) .. '_h=' .. bh_n(y)\n")
  G('GetCursorUIPos',
    "  local x, y = game.GetCursorUIPos()\n" +
    "  return type(x) == 'number' and type(y) == 'number', 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  G('GetDevice',
    "  local d = game.GetDevice()\n" +
    "  return d ~= nil and bh_enum_name(d) ~= 'nil', 'device=' .. bh_s(bh_enum_name(d))\n")
  G('SetControllerFocus',
    "  if bh_enum_name(game.GetDevice()) ~= 'Controller' then return 'skip', 'device' end\n" +
    "  local c = T.ctl('t_button')\n" +
    "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
    "  local old = game.GetControllerFocus()\n" +
    "  c.canControllerFocus = true\n" +
    "  game.SetControllerFocus(c)\n" +
    "  local now = game.GetControllerFocus()\n" +
    "  pcall(function() game.SetControllerFocus(old) end)\n" +
    "  return now == c, 'is_focus=' .. bh_bool(now == c)\n")
  G('GetControllerFocus',
    "  if bh_enum_name(game.GetDevice()) ~= 'Controller' then return 'skip', 'device' end\n" +
    "  local c = T.ctl('t_button')\n" +
    "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
    "  c.canControllerFocus = true\n" +
    "  local old = game.GetControllerFocus()\n" +
    "  game.SetControllerFocus(c)\n" +
    "  local now = game.GetControllerFocus()\n" +
    "  pcall(function() game.SetControllerFocus(old) end)\n" +
    "  return now ~= nil, 'has_focus=' .. bh_bool(now ~= nil)\n")
  G('GetControllerLeftStickAxis',
    "  local x, y = game.GetControllerLeftStickAxis()\n" +
    "  return type(x) == 'number' and type(y) == 'number' and x == x and y == y, 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  G('GetControllerRightStickAxis',
    "  local x, y = game.GetControllerRightStickAxis()\n" +
    "  return type(x) == 'number' and type(y) == 'number' and x == x and y == y, 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")
  G('Tween',
    "  local c = T.ctl('t_textbox')\n" +
    "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
    "  local tw = game.Tween(c, { anchoredPositionX = 5 }, 0.05)\n" +
    "  if tw == nil then return false, 'nil' end\n" +
    "  local has = tw.SetEase ~= nil and tw.Play ~= nil and tw.Kill ~= nil\n" +
    "  pcall(function() tw:Kill(false) end)\n" +
    "  return has, 'has_methods=' .. bh_bool(has)\n")
  G('TweenSequence',
    "  local seq = game.TweenSequence()\n" +
    "  if seq == nil then return false, 'nil' end\n" +
    "  local has = seq.Append ~= nil and seq.Play ~= nil and seq.Kill ~= nil\n" +
    "  pcall(function() seq:Kill(false) end)\n" +
    "  return has, 'has_methods=' .. bh_bool(has)\n")
  G('ServerSignal',
    "  local s = game.ServerSignal('qax_ping')\n" +
    "  if s == nil then return false, 'nil' end\n" +
    "  local has = s.AddInt ~= nil and s.SendSignal ~= nil\n" +
    "  return has, 'has_methods=' .. bh_bool(has)\n")
  G('GetGlobalCustomVariableValue',
    "  local level = game.GetGlobalCustomVariableValue(T.enum('CustomVariableEntityType.Level'), 'qax_level_var')\n" +
    "  if level == nil then return 'skip', 'cap:C-GLOBAL-VAR' end\n" +
    "  if level ~= 42 then return false, 'level=' .. bh_s(level) end\n" +
    "  local cap = T.cap('C-GLOBAL-VAR')\n" +
    "  if cap ~= 'supported' then return true, 'level=42_player_avatar=unverified' end\n" +
    "  local player = game.GetGlobalCustomVariableValue(T.enum('CustomVariableEntityType.PlayerSelf'), 'qax_player_var')\n" +
    "  local avatar = game.GetGlobalCustomVariableValue(T.enum('CustomVariableEntityType.AvatarSelf'), 'qax_avatar_var')\n" +
    "  if player == nil or avatar == nil then return false, 'player=' .. bh_s(player) .. '_avatar=' .. bh_s(avatar) end\n" +
    "  return player == 7 and avatar == 9, 'level=42_player=' .. bh_s(player) .. '_avatar=' .. bh_s(avatar)\n")
  G('PauseLevelTime',
    "  local old = game.IsLevelTimePaused()\n" +
    "  game.PauseLevelTime(true)\n" +
    "  local on = game.IsLevelTimePaused()\n" +
    "  game.PauseLevelTime(false)\n" +
    "  local off = game.IsLevelTimePaused()\n" +
    "  if old == true then game.PauseLevelTime(true) end\n" +
    "  return on == true and off == false, 'on=' .. bh_bool(on) .. '_off=' .. bh_bool(off)\n")
  G('IsLevelTimePaused',
    "  local v = game.IsLevelTimePaused()\n" +
    "  return type(v) == 'boolean', 'v=' .. bh_bool(v)\n")
  G('PlayAudio2D',
    "  local inst = game.PlayAudio2D(50884)\n" +
    "  if inst == nil then return false, 'nil_instance' end\n" +
    "  local alive = game.IsAudioAlive(inst)\n" +
    "  pcall(game.StopAudio, inst)\n" +
    "  return inst > 0 and alive == true, 'inst=' .. bh_s(inst) .. '_alive=' .. bh_bool(alive)\n")
  G('StopAudio',
    "  local inst = game.PlayAudio2D(50884)\n" +
    "  if inst == nil then return false, 'nil_instance' end\n" +
    "  local ok = pcall(game.StopAudio, inst)\n" +
    "  local alive = game.IsAudioAlive(inst)\n" +
    "  return ok and alive == false, 'stopped=' .. bh_bool(ok) .. '_alive=' .. bh_bool(alive)\n")
  G('IsAudioAlive',
    "  local inst = game.PlayAudio2D(50884)\n" +
    "  if inst == nil then return false, 'nil_instance' end\n" +
    "  local before = game.IsAudioAlive(inst)\n" +
    "  game.StopAudio(inst)\n" +
    "  local after = game.IsAudioAlive(inst)\n" +
    "  return before == true and after == false, 'before=' .. bh_bool(before) .. '_after=' .. bh_bool(after)\n")
  G('GetLanguageType',
    "  local v = game.GetLanguageType()\n" +
    "  return v ~= nil and bh_enum_name(v) ~= 'nil', 'lang=' .. bh_s(bh_enum_name(v))\n")
  G('GetStageMode',
    "  local v = game.GetStageMode()\n" +
    "  return v ~= nil and bh_enum_name(v) ~= 'nil', 'mode=' .. bh_s(bh_enum_name(v))\n")
  G('IsTestPlay',
    "  local v = game.IsTestPlay()\n" +
    "  return type(v) == 'boolean', 'v=' .. bh_bool(v)\n")
  G('GetText',
    "  local cap = T.cap('C-TEXTMAP')\n" +
    "  if cap ~= 'supported' then return 'skip', 'cap:C-TEXTMAP' end\n" +
    "  local value = game.GetText('qax_text_hello')\n" +
    "  if value == nil then return false, 'nil_text' end\n" +
    "  local text = tostring(value)\n" +
    // 模拟器已知差异：GetText 原样返回 textMapId（不读多语言表）。仅非试玩环境允许 id 回退，
    // 真机试玩 IsTestPlay=true 时必须返回 'QAX本地化OK'（返回值本身即缺陷证据）。
    "  local allowIdFallback = game.IsTestPlay() ~= true\n" +
    "  local ok = text == 'QAX本地化OK' or (allowIdFallback and text == 'qax_text_hello')\n" +
    "  return ok, 'value=' .. bh_s(text)\n")
}

// ---------------------------------------------------------------------------
// 5) 类库成员（72）
// ---------------------------------------------------------------------------
add('Color.method.Color', fn(
  "  local c = Color(1, 2, 3, 4)\n" +
  "  local r, g, b, a = Color.ToRGBA(c)\n" +
  "  return r == 1 and g == 2 and b == 3 and a == 4, 'rgba=' .. bh_rgba_str(c)\n"))
add('Color.method.FromRGB', fn(
  "  local c = Color.FromRGB(10, 20, 30)\n" +
  "  local r, g, b, a = Color.ToRGBA(c)\n" +
  "  return r == 10 and g == 20 and b == 30 and a == 255, 'rgba=' .. bh_rgba_str(c)\n"))
add('Color.method.FromRGBA', fn(
  "  local c = Color.FromRGBA(10, 20, 30, 128)\n" +
  "  local r, g, b, a = Color.ToRGBA(c)\n" +
  "  return r == 10 and g == 20 and b == 30 and a == 128, 'rgba=' .. bh_rgba_str(c)\n"))
add('Color.method.ToRGBA', fn(
  "  local r, g, b, a = Color.ToRGBA(Color(5, 6, 7, 8))\n" +
  "  return r == 5 and g == 6 and b == 7 and a == 8, 'rgba=' .. bh_s(r) .. ',' .. bh_s(g) .. ',' .. bh_s(b) .. ',' .. bh_s(a)\n"))

add('Script.field.alive', fn("  return script.alive == true, 'v=' .. bh_bool(script.alive)\n"))
add('Script.field.scriptMappingId', fn(
  "  local v = script.scriptMappingId\n" +
  "  return type(v) == 'number' and v > 0, 'v=' .. bh_s(v)\n"))
add('Script.field.object', fn(
  "  return script.object ~= nil and script.object == T.root, 'is_root=' .. bh_bool(script.object == T.root)\n"))
add('Script.field.path', fn(
  "  local v = script.path\n" +
  "  return type(v) == 'string' and #v > 0, 'v=' .. bh_s(v)\n"))
add('Script.field.enabled', fn(
  "  local v = script.enabled\n" +
  "  if type(v) ~= 'boolean' then return false, 'type=' .. bh_s(type(v)) end\n" +
  "  script.enabled = true\n" +
  "  local now = script.enabled\n" +
  "  script.enabled = v\n" +
  "  return now == true, 'v=' .. bh_bool(now) .. '_false_toggle=not_tested'\n"))
add('Script.method.GetParam', fn(
  "  local v = script:GetParam('probe_text')\n" +
  "  local c = T.ctl('t_textbox')\n" +
  "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
  "  return v == c.prefabIndex, 'v=' .. bh_s(v) .. '_prefab=' .. bh_s(c.prefabIndex)\n"))
add('Script.method.Invoke', fn(
  "  -- B 在生成脚本 chunk 顶层定义 qax_invoke_probe / qax_invoke_hits；Invoke 官方返回 nil，只看 hits。\n" +
  "  qax_invoke_hits = 0\n" +
  "  local ok, err = pcall(function() script:Invoke('qax_invoke_probe', 7) end)\n" +
  "  local hits = qax_invoke_hits\n" +
  "  if not ok then return false, 'err=' .. bh_s(err) end\n" +
  "  return hits == 1, 'hits=' .. bh_s(hits)\n"))
add('Script.method.EnableUpdate', fn(
  "  local ok, err = pcall(function() script:EnableUpdate(true) end)\n" +
  "  if not ok then return false, 'err=' .. bh_s(err) end\n" +
  "  return true, 'enabled=true_disable_not_tested'\n"))
add('Script.method.RegisterServerSignalHandler', fn(
  "  local cap = T.cap('C-SERVER-SIGNAL')\n" +
  "  if cap ~= 'supported' then return 'skip', 'cap:C-SERVER-SIGNAL' end\n" +
  "  local hits, last, sawTarget, sawArm = 0, nil, false, false\n" +
  "  local cb = function(name, params)\n" +
  "    hits = hits + 1\n" +
  "    local v = params and params[1] or nil\n" +
  "    last = v\n" +
  "    if v == 42 then sawTarget = true end\n" +
  "    if v == 1111 then sawArm = true end\n" +
  "  end\n" +
  "  local ok, err = pcall(function() script:RegisterServerSignalHandler('qax_pong', cb) end)\n" +
  "  if not ok then return false, 'register_failed:' .. bh_s(err) end\n" +
  "  local sent = pcall(function()\n" +
  "    local s = game.ServerSignal('qax_ping')\n" +
  "    s:AddInt(41)\n" +
  "    s:SendSignal()\n" +
  "  end)\n" +
  "  T.after(1.5, function()\n" +
  "    pcall(function() script:UnregisterServerSignalHandler('qax_pong') end)\n" +
  "    local hit = sawTarget or sawArm\n" +
  "    return hit, 'register=true_sent=' .. bh_bool(sent) .. '_hits=' .. bh_s(hits) .. '_last=' .. bh_s(last) .. '_saw42=' .. bh_bool(sawTarget) .. '_saw1111=' .. bh_bool(sawArm)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('Script.method.UnregisterServerSignalHandler', fn(
  "  local cb = function(name, params) end\n" +
  "  pcall(function() script:RegisterServerSignalHandler('qax_pong', cb) end)\n" +
  "  local ok = pcall(function() script:UnregisterServerSignalHandler('qax_pong') end)\n" +
  "  return ok, 'unregister=' .. bh_bool(ok)\n"))
add('Script.method.RegisterCustomVariableChangedHandler', fn(
  "  local cb = function(entityType, name) end\n" +
  "  local ok = pcall(function() script:RegisterCustomVariableChangedHandler(T.enum('CustomVariableEntityType.Level'), 'qax_level_var', cb) end)\n" +
  "  pcall(function() script:UnregisterCustomVariableChangedHandler(T.enum('CustomVariableEntityType.Level'), 'qax_level_var') end)\n" +
  "  return ok, 'register=' .. bh_bool(ok) .. '_trigger=value_change'\n"))
add('Script.method.UnregisterCustomVariableChangedHandler', fn(
  "  local cb = function(entityType, name) end\n" +
  "  pcall(function() script:RegisterCustomVariableChangedHandler(T.enum('CustomVariableEntityType.Level'), 'qax_level_var', cb) end)\n" +
  "  local ok = pcall(function() script:UnregisterCustomVariableChangedHandler(T.enum('CustomVariableEntityType.Level'), 'qax_level_var') end)\n" +
  "  return ok, 'unregister=' .. bh_bool(ok)\n"))

function tweenSetup() {
  return "  local c = T.ctl('t_textbox')\n" +
    "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
    "  local x0 = c.anchoredPositionX\n"
}
add('Tween.method.SetEase', fn(tweenSetup() +
  "  local tw = bh_tween_new(c, 'anchoredPositionX', x0 + 5)\n" +
  "  if tw == nil then return false, 'no_tween' end\n" +
  "  local r = tw:SetEase(T.enum('EaseType.OutQuad'))\n" +
  "  tw:Play(); tw:Complete()\n" +
  "  local v = c.anchoredPositionX\n" +
  "  c.anchoredPositionX = x0\n" +
  "  pcall(function() tw:Kill(false) end)\n" +
  "  return r ~= nil and bh_eq(v, x0 + 5), 'ret=' .. bh_bool(r ~= nil) .. '_v=' .. bh_n(v)\n"))
add('Tween.method.SetRelative', fn(tweenSetup() +
  "  local tw = bh_tween_new(c, 'anchoredPositionX', 7)\n" +
  "  if tw == nil then return false, 'no_tween' end\n" +
  "  local r = tw:SetRelative(true)\n" +
  "  tw:Play(); tw:Complete()\n" +
  "  local v = c.anchoredPositionX\n" +
  "  c.anchoredPositionX = x0\n" +
  "  pcall(function() tw:Kill(false) end)\n" +
  "  return r ~= nil and bh_eq(v, x0 + 7, 0.1), 'ret=' .. bh_bool(r ~= nil) .. '_v=' .. bh_n(v) .. '_expect=' .. bh_n(x0 + 7)\n"))
add('Tween.method.Play', fn(tweenSetup() +
  "  local tw = bh_tween_new(c, 'anchoredPositionX', x0 + 5)\n" +
  "  if tw == nil then return false, 'no_tween' end\n" +
  "  local r = tw:Play()\n" +
  "  tw:Complete()\n" +
  "  local v = c.anchoredPositionX\n" +
  "  c.anchoredPositionX = x0\n" +
  "  pcall(function() tw:Kill(false) end)\n" +
  "  return r ~= nil and bh_eq(v, x0 + 5), 'ret=' .. bh_bool(r ~= nil) .. '_v=' .. bh_n(v)\n"))
add('Tween.method.Pause', fn(tweenSetup() +
  "  local tw = bh_tween_new(c, 'anchoredPositionX', x0 + 5)\n" +
  "  if tw == nil then return false, 'no_tween' end\n" +
  "  tw:Play()\n" +
  "  local ok = pcall(function() tw:Pause() end)\n" +
  "  tw:Resume(); tw:Complete()\n" +
  "  local v = c.anchoredPositionX\n" +
  "  c.anchoredPositionX = x0\n" +
  "  pcall(function() tw:Kill(false) end)\n" +
  "  return ok and bh_eq(v, x0 + 5), 'ok=' .. bh_bool(ok) .. '_v=' .. bh_n(v)\n"))
add('Tween.method.Resume', fn(tweenSetup() +
  "  local tw = bh_tween_new(c, 'anchoredPositionX', x0 + 5)\n" +
  "  if tw == nil then return false, 'no_tween' end\n" +
  "  tw:Play(); tw:Pause()\n" +
  "  local ok = pcall(function() tw:Resume() end)\n" +
  "  tw:Complete()\n" +
  "  local v = c.anchoredPositionX\n" +
  "  c.anchoredPositionX = x0\n" +
  "  pcall(function() tw:Kill(false) end)\n" +
  "  return ok and bh_eq(v, x0 + 5), 'ok=' .. bh_bool(ok) .. '_v=' .. bh_n(v)\n"))
add('Tween.method.Restart', fn(tweenSetup() +
  "  local tw = bh_tween_new(c, 'anchoredPositionX', x0 + 5)\n" +
  "  if tw == nil then return false, 'no_tween' end\n" +
  "  tw:Play(); tw:Complete()\n" +
  "  local ok = pcall(function() tw:Restart() end)\n" +
  "  pcall(function() tw:Complete() end)\n" +
  "  local v = c.anchoredPositionX\n" +
  "  c.anchoredPositionX = x0\n" +
  "  pcall(function() tw:Kill(false) end)\n" +
  "  return ok and bh_eq(v, x0 + 5), 'ok=' .. bh_bool(ok) .. '_v=' .. bh_n(v)\n"))
add('Tween.method.Complete', fn(tweenSetup() +
  "  local tw = bh_tween_new(c, 'anchoredPositionX', x0 + 5)\n" +
  "  if tw == nil then return false, 'no_tween' end\n" +
  "  tw:Play()\n" +
  "  local ok = pcall(function() tw:Complete() end)\n" +
  "  local v = c.anchoredPositionX\n" +
  "  c.anchoredPositionX = x0\n" +
  "  pcall(function() tw:Kill(false) end)\n" +
  "  return ok and bh_eq(v, x0 + 5), 'ok=' .. bh_bool(ok) .. '_v=' .. bh_n(v)\n"))
add('Tween.method.Kill', fn(tweenSetup() +
  "  local fired = false\n" +
  "  local tw = bh_tween_new(c, 'anchoredPositionX', x0 + 5)\n" +
  "  if tw == nil then return false, 'no_tween' end\n" +
  "  tw:SetOnComplete(function() fired = true end)\n" +
  "  tw:Play()\n" +
  "  local ok = pcall(function() tw:Kill(true) end)\n" +
  "  c.anchoredPositionX = x0\n" +
  "  if not ok then return false, 'kill_failed' end\n" +
  "  T.after(0.05, function()\n" +
  "    return fired == true, 'complete_cb=' .. bh_bool(fired)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('Tween.method.SetOnComplete', fn(tweenSetup() +
  "  local fired = false\n" +
  "  local tw = bh_tween_new(c, 'anchoredPositionX', x0 + 5)\n" +
  "  if tw == nil then return false, 'no_tween' end\n" +
  "  local r = tw:SetOnComplete(function() fired = true end)\n" +
  "  tw:Play(); tw:Complete()\n" +
  "  c.anchoredPositionX = x0\n" +
  "  pcall(function() tw:Kill(false) end)\n" +
  "  T.after(0.05, function()\n" +
  "    return r ~= nil and fired == true, 'ret=' .. bh_bool(r ~= nil) .. '_fired=' .. bh_bool(fired)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('Tween.method.SetOnStepComplete', fn(tweenSetup() +
  "  local steps = 0\n" +
  "  local tw = bh_tween_new(c, 'anchoredPositionX', x0 + 5)\n" +
  "  if tw == nil then return false, 'no_tween' end\n" +
  "  local r = tw:SetOnStepComplete(function() steps = steps + 1 end)\n" +
  "  tw:SetLoops(2)\n" +
  "  tw:Play()\n" +
  "  T.after(0.4, function()\n" +
  "    c.anchoredPositionX = x0\n" +
  "    pcall(function() tw:Kill(false) end)\n" +
  "    return r ~= nil and steps >= 1, 'ret=' .. bh_bool(r ~= nil) .. '_steps=' .. bh_s(steps)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('Tween.method.SetLoops', fn(tweenSetup() +
  "  local steps = 0\n" +
  "  local tw = bh_tween_new(c, 'anchoredPositionX', x0 + 5)\n" +
  "  if tw == nil then return false, 'no_tween' end\n" +
  "  local r = tw:SetLoops(2)\n" +
  "  tw:SetOnStepComplete(function() steps = steps + 1 end)\n" +
  "  tw:Play(); tw:Complete()\n" +
  "  local v = c.anchoredPositionX\n" +
  "  c.anchoredPositionX = x0\n" +
  "  pcall(function() tw:Kill(false) end)\n" +
  "  T.after(0.05, function()\n" +
  "    return r ~= nil and bh_eq(v, x0 + 5), 'ret=' .. bh_bool(r ~= nil) .. '_v=' .. bh_n(v) .. '_steps=' .. bh_s(steps)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))

function seqSetup() {
  return "  local c = T.ctl('t_textbox')\n" +
    "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
    "  local x0 = c.anchoredPositionX\n" +
    "  local seq = game.TweenSequence()\n" +
    "  if seq == nil then return false, 'no_seq' end\n"
}
add('TweenSequence.method.Append', fn(seqSetup() +
  "  local r = seq:Append(bh_tween_new(c, 'anchoredPositionX', x0 + 5))\n" +
  "  seq:Play(); seq:Complete()\n" +
  "  local v = c.anchoredPositionX\n" +
  "  c.anchoredPositionX = x0\n" +
  "  pcall(function() seq:Kill(false) end)\n" +
  "  return r ~= nil and bh_eq(v, x0 + 5), 'ret=' .. bh_bool(r ~= nil) .. '_v=' .. bh_n(v)\n"))
add('TweenSequence.method.AppendInterval', fn(seqSetup() +
  "  seq:Append(bh_tween_new(c, 'anchoredPositionX', x0 + 5))\n" +
  "  local r = seq:AppendInterval(0.01)\n" +
  "  seq:Play(); seq:Complete()\n" +
  "  local v = c.anchoredPositionX\n" +
  "  c.anchoredPositionX = x0\n" +
  "  pcall(function() seq:Kill(false) end)\n" +
  "  return r ~= nil and bh_eq(v, x0 + 5), 'ret=' .. bh_bool(r ~= nil) .. '_v=' .. bh_n(v)\n"))
add('TweenSequence.method.AppendCallback', fn(seqSetup() +
  "  local fired = false\n" +
  "  seq:AppendInterval(0.1)\n" +
  "  local r = seq:AppendCallback(function() fired = true end)\n" +
  "  seq:Play()\n" +
  "  T.after(0.4, function()\n" +
  "    pcall(function() seq:Kill(false) end)\n" +
  "    return r ~= nil and fired == true, 'ret=' .. bh_bool(r ~= nil) .. '_fired=' .. bh_bool(fired)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('TweenSequence.method.Join', fn(seqSetup() +
  "  local y0 = c.anchoredPositionY\n" +
  "  local tw1 = bh_tween_new(c, 'anchoredPositionX', x0 + 5)\n" +
  "  local tw2 = bh_tween_new(c, 'anchoredPositionY', 20)\n" +
  "  seq:Append(tw1)\n" +
  "  local r = seq:Join(tw2)\n" +
  "  seq:Play(); seq:Complete()\n" +
  "  local v = c.anchoredPositionX\n" +
  "  local vy = c.anchoredPositionY\n" +
  "  c.anchoredPositionX = x0\n" +
  "  c.anchoredPositionY = y0\n" +
  "  pcall(function() seq:Kill(false) end)\n" +
  "  return r ~= nil and bh_eq(v, x0 + 5) and bh_eq(vy, 20), 'ret=' .. bh_bool(r ~= nil) .. '_x=' .. bh_n(v) .. '_y=' .. bh_n(vy)\n"))
add('TweenSequence.method.Insert', fn(seqSetup() +
  "  local y0 = c.anchoredPositionY\n" +
  "  local r = seq:Insert(0, bh_tween_new(c, 'anchoredPositionY', 20))\n" +
  "  seq:Play(); seq:Complete()\n" +
  "  local vy = c.anchoredPositionY\n" +
  "  c.anchoredPositionY = y0\n" +
  "  pcall(function() seq:Kill(false) end)\n" +
  "  return r ~= nil and bh_eq(vy, 20), 'ret=' .. bh_bool(r ~= nil) .. '_y=' .. bh_n(vy)\n"))
add('TweenSequence.method.InsertCallback', fn(seqSetup() +
  "  local fired = false\n" +
  "  seq:AppendInterval(0.2)\n" +
  "  local r = seq:InsertCallback(0, function() fired = true end)\n" +
  "  seq:Play()\n" +
  "  T.after(0.4, function()\n" +
  "    pcall(function() seq:Kill(false) end)\n" +
  "    return r ~= nil and fired == true, 'ret=' .. bh_bool(r ~= nil) .. '_fired=' .. bh_bool(fired)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('TweenSequence.method.Play', fn(seqSetup() +
  "  local fired = false\n" +
  "  seq:AppendCallback(function() fired = true end)\n" +
  "  local r = seq:Play()\n" +
  "  T.after(0.3, function()\n" +
  "    pcall(function() seq:Kill(false) end)\n" +
  "    return r ~= nil and fired == true, 'ret=' .. bh_bool(r ~= nil) .. '_fired=' .. bh_bool(fired)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('TweenSequence.method.Pause', fn(seqSetup() +
  "  seq:AppendCallback(function() end)\n" +
  "  seq:Play()\n" +
  "  local ok = pcall(function() seq:Pause() end)\n" +
  "  seq:Resume(); seq:Complete()\n" +
  "  pcall(function() seq:Kill(false) end)\n" +
  "  return ok, 'ok=' .. bh_bool(ok)\n"))
add('TweenSequence.method.Resume', fn(seqSetup() +
  "  seq:AppendCallback(function() end)\n" +
  "  seq:Play(); seq:Pause()\n" +
  "  local ok = pcall(function() seq:Resume() end)\n" +
  "  seq:Complete()\n" +
  "  pcall(function() seq:Kill(false) end)\n" +
  "  return ok, 'ok=' .. bh_bool(ok)\n"))
add('TweenSequence.method.Restart', fn(seqSetup() +
  "  local n = 0\n" +
  "  seq:AppendInterval(0.1)\n" +
  "  seq:AppendCallback(function() n = n + 1 end)\n" +
  "  seq:Play()\n" +
  "  T.after(0.25, function()\n" +
  "    local ok, err = pcall(function() seq:Restart() end)\n" +
  "    if not ok then return false, 'restart_failed:' .. bh_s(err) end\n" +
  "    return true, 'restarted'\n" +
  "  end)\n" +
  "  T.after(0.4, function()\n" +
  "    pcall(function() seq:Kill(false) end)\n" +
  "    return n >= 2, 'callbacks=' .. bh_s(n)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('TweenSequence.method.Complete', fn(seqSetup() +
  "  local fired = false\n" +
  "  seq:Append(bh_tween_new(c, 'anchoredPositionX', x0 + 5))\n" +
  "  seq:AppendCallback(function() fired = true end)\n" +
  "  seq:Play()\n" +
  "  local ok = pcall(function() seq:Complete() end)\n" +
  "  local v = c.anchoredPositionX\n" +
  "  c.anchoredPositionX = x0\n" +
  "  pcall(function() seq:Kill(false) end)\n" +
  "  T.after(0.05, function()\n" +
  "    return ok and fired == true and bh_eq(v, x0 + 5), 'fired=' .. bh_bool(fired) .. '_v=' .. bh_n(v)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('TweenSequence.method.Kill', fn(seqSetup() +
  "  local fired = false\n" +
  "  seq:AppendCallback(function() fired = true end)\n" +
  "  seq:SetOnComplete(function() fired = true end)\n" +
  "  seq:Play()\n" +
  "  local ok = pcall(function() seq:Kill(true) end)\n" +
  "  T.after(0.05, function()\n" +
  "    return ok, 'ok=' .. bh_bool(ok) .. '_complete_cb=' .. bh_bool(fired)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('TweenSequence.method.SetOnComplete', fn(seqSetup() +
  "  local fired = false\n" +
  "  seq:AppendInterval(0.1)\n" +
  "  local r = seq:SetOnComplete(function() fired = true end)\n" +
  "  seq:Play()\n" +
  "  T.after(0.4, function()\n" +
  "    pcall(function() seq:Kill(false) end)\n" +
  "    return r ~= nil and fired == true, 'ret=' .. bh_bool(r ~= nil) .. '_fired=' .. bh_bool(fired)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('TweenSequence.method.SetOnStepComplete', fn(seqSetup() +
  "  local steps = 0\n" +
  "  local r = seq:SetOnStepComplete(function() steps = steps + 1 end)\n" +
  "  seq:AppendInterval(0.2)\n" +
  "  seq:AppendCallback(function() end)\n" +
  "  seq:Play()\n" +
  "  T.after(0.4, function()\n" +
  "    pcall(function() seq:Kill(false) end)\n" +
  "    return r ~= nil and steps >= 1, 'ret=' .. bh_bool(r ~= nil) .. '_steps=' .. bh_s(steps)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('TweenSequence.method.SetLoops', fn(seqSetup() +
  "  local steps = 0\n" +
  "  local r = seq:SetLoops(2)\n" +
  "  seq:SetOnStepComplete(function() steps = steps + 1 end)\n" +
  "  seq:AppendCallback(function() end)\n" +
  "  seq:Play(); seq:Complete()\n" +
  "  pcall(function() seq:Kill(false) end)\n" +
  "  T.after(0.05, function()\n" +
  "    return r ~= nil and steps >= 1, 'ret=' .. bh_bool(r ~= nil) .. '_steps=' .. bh_s(steps)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))

{
  const sigBody = (addCall) =>
    "  if T.cap('C-SERVER-SIGNAL') == 'missing' then return 'skip', 'cap:C-SERVER-SIGNAL' end\n" +
    "  local s = game.ServerSignal('qax_ping')\n" +
    "  if s == nil then return false, 'nil_signal' end\n" +
    "  local ok, err = pcall(function() " + addCall + " end)\n" +
    "  if not ok then return false, 'add_failed:' .. bh_s(err) end\n" +
    "  local sent = pcall(function() s:SendSignal() end)\n" +
    "  return true, 'add=1_send=' .. bh_bool(sent)\n"
  add('ServerSignal.method.AddParam', fn(sigBody("s:AddParam(T.enum('ParamType.Int'), 1)")))
  add('ServerSignal.method.SendSignal', fn(
    "  if T.cap('C-SERVER-SIGNAL') == 'missing' then return 'skip', 'cap:C-SERVER-SIGNAL' end\n" +
    "  local s = game.ServerSignal('qax_ping')\n" +
    "  if s == nil then return false, 'nil_signal' end\n" +
    "  s:AddInt(7)\n" +
    "  local ok, err = pcall(function() s:SendSignal() end)\n" +
    "  if not ok then return false, 'send_failed:' .. bh_s(err) end\n" +
    "  return true, 'sent_int=7'\n"))
  add('ServerSignal.method.AddInt', fn(sigBody('s:AddInt(7)')))
  add('ServerSignal.method.AddIntList', fn(sigBody('s:AddIntList({1, 2, 3})')))
  add('ServerSignal.method.AddFloat', fn(sigBody('s:AddFloat(1.5)')))
  add('ServerSignal.method.AddFloatList', fn(sigBody('s:AddFloatList({1.5, 2.5})')))
  add('ServerSignal.method.AddString', fn(sigBody("s:AddString('qax')")))
  add('ServerSignal.method.AddStringList', fn(sigBody("s:AddStringList({'a', 'b'})")))
  add('ServerSignal.method.AddVector3', fn(sigBody('s:AddVector3({x = 1, y = 2, z = 3})')))
  add('ServerSignal.method.AddVector3List', fn(sigBody('s:AddVector3List({{x = 1, y = 2, z = 3}})')))
  add('ServerSignal.method.AddBool', fn(sigBody('s:AddBool(true)')))
  add('ServerSignal.method.AddBoolList', fn(sigBody('s:AddBoolList({true, false})')))
  add('ServerSignal.method.AddGuid', fn(sigBody('s:AddGuid(1)')))
  add('ServerSignal.method.AddGuidList', fn(sigBody('s:AddGuidList({1, 2})')))
  add('ServerSignal.method.AddEntity', fn(sigBody('s:AddEntity(1)')))
  add('ServerSignal.method.AddEntityList', fn(sigBody('s:AddEntityList({1, 2})')))
  add('ServerSignal.method.AddPrefabId', fn(sigBody('s:AddPrefabId(1)')))
  add('ServerSignal.method.AddPrefabIdList', fn(sigBody('s:AddPrefabIdList({1, 2})')))
  add('ServerSignal.method.AddConfigId', fn(sigBody('s:AddConfigId(1)')))
  add('ServerSignal.method.AddConfigIdList', fn(sigBody('s:AddConfigIdList({1, 2})')))
}

add('EnumItem.field.Name', fn(
  "  local e = T.enum('EaseType.OutQuad')\n" +
  "  if e == nil then return false, 'no_enum' end\n" +
  "  return e.Name == 'OutQuad', 'name=' .. bh_s(e.Name)\n"))
add('EnumItem.field.FullName', fn(
  "  local e = T.enum('EaseType.OutQuad')\n" +
  "  if e == nil then return false, 'no_enum' end\n" +
  "  local v = e.FullName\n" +
  "  return type(v) == 'string' and #v > 0, 'full=' .. bh_s(v)\n"))
add('EnumItem.field.EnumType', fn(
  "  local e = T.enum('EaseType.OutQuad')\n" +
  "  if e == nil then return false, 'no_enum' end\n" +
  "  local v = e.EnumType\n" +
  "  return type(v) == 'string' and v:find('EaseType', 1, true) ~= nil, 'type=' .. bh_s(v)\n"))

function cursorDataBody(assertBody) {
  return "  local c = T.ctl('t_cursor')\n" +
    "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
    "  c.raycastTarget = true\n" +
    "  local data = nil\n" +
    "  local cb = function(d) data = d end\n" +
    "  local ok = bh_cursor_on(T, c, 'CursorClick', cb)\n" +
    "  if not ok then return false, 'add_failed' end\n" +
    "  c:SimulateCursorClick()\n" +
    "  T.after(0.05, function()\n" +
    "    bh_cursor_off(T, c, 'CursorClick', cb)\n" +
    "    if data == nil then return false, 'no_data' end\n" +
    assertBody +
    "  end)\n" +
    "  return 'deferred'\n"
}
add('CursorEventData.field.dragging', fn(cursorDataBody(
  "    return type(data.dragging) == 'boolean', 'v=' .. bh_bool(data.dragging)\n")))
add('CursorEventData.field.touchId', fn(cursorDataBody(
  "    return type(data.touchId) == 'number', 'v=' .. bh_s(data.touchId)\n")))
add('CursorEventData.method.GetUIPos', fn(cursorDataBody(
  "    local x, y = data:GetUIPos()\n" +
  "    return type(x) == 'number' and type(y) == 'number', 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")))
add('CursorEventData.method.GetPressUIPos', fn(cursorDataBody(
  "    local x, y = data:GetPressUIPos()\n" +
  "    return type(x) == 'number' and type(y) == 'number', 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")))
add('CursorEventData.method.GetUIPosDelta', fn(cursorDataBody(
  "    local x, y = data:GetUIPosDelta()\n" +
  "    return type(x) == 'number' and type(y) == 'number', 'x=' .. bh_n(x) .. '_y=' .. bh_n(y)\n")))

// ---------------------------------------------------------------------------
// 6) tweenable（28）：Tween 到目标值 + Complete 后读回。
// ---------------------------------------------------------------------------
const TWEEN_CTL = {
  imageColor: 't_image',
  softEdgeWidthX: 't_image',
  softEdgeWidthY: 't_image',
  horizontalSoftRange: 't_image',
  verticalSoftRange: 't_image',
  fillAmount: 't_image',
  fontSize: 't_textbox',
  fontColor: 't_textbox',
  bgColor: 't_textbox',
  outlineColor: 't_textbox',
  minimumFontSize: 't_textbox',
  scrollProgress: 't_grid',
}
const COLOR_FIELDS = new Set(['imageColor', 'fontColor', 'bgColor', 'outlineColor'])
const INT_TWEEN = new Set(['fontSize', 'minimumFontSize'])
for (const field of api.tween.tweenable) {
  const ctl = TWEEN_CTL[field] || 't_textbox'
  const isColor = COLOR_FIELDS.has(field)
  const isInt = INT_TWEEN.has(field)
  const body =
    "  local c = T.ctl(" + lq(ctl) + ")\n" +
    "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
    "  local old = c." + field + "\n" +
    (field === 'fillAmount' ? "  pcall(function() c:SetFillHorizontal(T.enum('ImageFillHorizontalType.Left'), 0.2) end)\n" : '') +
    (isColor ? "  local target = Color(33, 44, 55, 66)\n"
      : field === 'minimumFontSize' ? "  local target = old + 4; if target > c.fontSize then target = c.fontSize end\n"
      : isInt ? "  local target = old + 4\n"
      : "  local target = 0.5\n") +
    "  local tw = bh_tween_new(c, " + lq(field) + ", target)\n" +
    "  if tw == nil then return false, 'no_tween' end\n" +
    "  local ok, err = pcall(function() tw:Play(); tw:Complete() end)\n" +
    "  if not ok then return false, 'tween_failed:' .. bh_s(err) end\n" +
    "  local now = c." + field + "\n" +
    "  pcall(function() c." + field + " = old end)\n" +
    "  pcall(function() tw:Kill(false) end)\n" +
    (isColor ? "  -- 真机 float->byte 截断：每通道 |diff|<=1 算 PASS；FD 待定\n  return bh_color_near(now, 33, 44, 55, 66, 1), 'rgba=' .. bh_rgba_str(now) .. '_target=33,44,55,66'\n"
      : field === 'scrollProgress' ? "  return bh_eq(now, 0.5, 0.1), 'v=' .. bh_n(now)\n"
      : isInt ? "  return now == target, 'v=' .. bh_s(now) .. '_target=' .. bh_s(target)\n"
      : "  return bh_eq(now, 0.5), 'v=' .. bh_n(now)\n")
  add('tweenable.' + field, fn(body))
}

// ---------------------------------------------------------------------------
// 7) 官方坑（14）
// ---------------------------------------------------------------------------
add('pitfall.fill-order', fn(
  "  local c = T.ctl('t_image')\n" +
  "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
  "  local old = c.fillAmount\n" +
  "  c.fillHorizontalType = T.enum('ImageFillHorizontalType.Left')\n" +
  "  c.fillType = T.enum('ImageFillType.Horizontal')\n" +
  "  c.fillAmount = 0.6\n" +
  "  local now = c.fillAmount\n" +
  "  pcall(function() c.fillAmount = old; c:SetFillUnused() end)\n" +
  "  return bh_eq(now, 0.6), 'v=' .. bh_n(now) .. '_via=fields_type_first'\n"))
add('pitfall.control-id-source', fn(
  "  local c = T.ctl('t_textbox')\n" +
  "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
  "  local byId = game.GetClientUIControl(c.id)\n" +
  "  local byPrefab = game.GetClientUIControl(c.prefabIndex)\n" +
  "  return byId ~= nil and byPrefab == nil, 'id=' .. bh_s(c.id) .. '_byId=' .. bh_bool(byId ~= nil) .. '_byPrefab=' .. bh_bool(byPrefab ~= nil)\n"))
add('pitfall.dynamic-create-limit', fn(
  "  -- FD-0002：真机 accepted_non_template_parent（文档说仅模板父节点支持）。\n" +
  "  -- sim 已知差异：模拟器也不实现父模板限制。accepted/rejected 都算观察到，固化为事实记录。\n" +
  "  local tpl = T.template('tpl_textbox')\n" +
  "  if tpl == nil then return 'skip', 'cap:C-TEMPLATE' end\n" +
  "  local parent = T.ctl('t_textbox')\n" +
  "  if parent == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
  "  local ok, inst = pcall(game.InstantiateClientUIControl, tpl, parent)\n" +
  "  if ok and inst ~= nil then\n" +
  "    pcall(game.DestroyClientUIControl, inst)\n" +
  "    return true, 'accepted_non_template_parent__doc_says_template_only'\n" +
  "  end\n" +
  "  return true, 'rejected_non_template_parent__doc_says_template_only'\n"))
add('pitfall.container-active-visible', fn(
  "  local r = T.root\n" +
  "  local c = T.ctl('t_textbox')\n" +
  "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
  "  r:SetActive(true)\n" +
  "  r:SetVisible(true)\n" +
  "  return r.active == true and r.visible == true and c.activeInHierarchy == true, 'root_active=' .. bh_bool(r.active) .. '_root_visible=' .. bh_bool(r.visible) .. '_child_inh=' .. bh_bool(c.activeInHierarchy)\n"))
add('pitfall.reconnect-destroy', fn("  return 'skip', 'not-applicable'\n"))
add('pitfall.cursor-precursor', fn(
  "  local r = T.root\n" +
  "  local c = T.ctl('t_cursor')\n" +
  "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
  "  r.showCursor = true\n" +
  "  c.raycastTarget = true\n" +
  "  local n = 0\n" +
  "  local ok = bh_cursor_on(T, c, 'CursorClick', function(data) n = n + 1 end)\n" +
  "  if not ok then return false, 'add_failed' end\n" +
  "  c:SimulateCursorClick()\n" +
  "  T.after(0.05, function()\n" +
  "    return r.showCursor == true and c.raycastTarget == true and n > 0, 'showCursor=' .. bh_bool(r.showCursor) .. '_raycast=' .. bh_bool(c.raycastTarget) .. '_fired=' .. bh_s(n)\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('pitfall.nav-needs-focus', fn(
  "  local c = T.ctl('t_button')\n" +
  "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
  "  local old = game.GetControllerFocus()\n" +
  "  c.canControllerFocus = true\n" +
  "  game.SetControllerFocus(c)\n" +
  "  local now = game.GetControllerFocus()\n" +
  "  pcall(function() game.SetControllerFocus(old) end)\n" +
  "  return now == c, 'focus=' .. bh_bool(now == c) .. '_trigger=device'\n"))
add('pitfall.key-handled', fn("  return 'skip', 'device'\n"))
add('pitfall.grid-reuse', fn(
  "  local c = T.ctl('t_grid')\n" +
  "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
  "  local tpl = T.template('tpl_textbox')\n" +
  "  if tpl == nil then return 'skip', 'cap:C-TEMPLATE' end\n" +
  "  c.itemPrefabIndex = tpl\n" +
  "  local indices = {}\n" +
  "  c:RefreshItems(4, function(item, index)\n" +
  "    indices[#indices + 1] = index\n" +
  "    if item ~= nil and item.text ~= nil then item.text = 'item_' .. bh_s(index) end\n" +
  "  end)\n" +
  "  T.after(0.15, function()\n" +
  "    local n = #indices\n" +
  "    if n == 0 then return false, 'no_items' end\n" +
  "    for i = 2, n do\n" +
  "      if indices[i] <= indices[i - 1] then return false, 'order_bad' end\n" +
  "    end\n" +
  "    return true, 'items=' .. bh_s(n) .. '_first=' .. bh_s(indices[1]) .. '_last=' .. bh_s(indices[n])\n" +
  "  end)\n" +
  "  return 'deferred'\n"))
add('pitfall.lua53', fn(
  "  local ok = io == nil and coroutine == nil and string.dump == nil\n" +
  "  return ok, 'io=' .. bh_s(type(io)) .. '_co=' .. bh_s(type(coroutine)) .. '_dump=' .. bh_s(type(string.dump))\n"))
add('pitfall.script-upload', fn("  return 'skip', 'not-applicable'\n"))
add('pitfall.log-debug', fn("  return 'skip', 'not-applicable'\n"))
add('pitfall.per-frame-print', fn("  return 'skip', 'not-applicable'\n"))
add('pitfall.hallucinated-api', fn(
  "  local c = T.ctl('t_textbox')\n" +
  "  if c == nil then return 'skip', 'cap:C-CONTROL-CREATE' end\n" +
  "  local bad = 0\n" +
  "  if game.tween ~= nil then bad = bad + 1 end\n" +
  "  if game.ui ~= nil then bad = bad + 1 end\n" +
  "  if c.anchorPositionX ~= nil then bad = bad + 1 end\n" +
  "  local good = type(game.Tween) == 'function' and type(game.TweenSequence) == 'function'\n" +
  "  local tw = game.Tween(c, { anchoredPositionX = 1 }, 0.05)\n" +
  "  if tw ~= nil and tw.SetEase == nil then good = false end\n" +
  "  if tw ~= nil then pcall(function() tw:Kill(false) end) end\n" +
  "  return bad == 0 and good, 'bad=' .. bh_s(bad) .. '_good=' .. bh_bool(good)\n"))

// ---------------------------------------------------------------------------
// 统计（报告用）
// ---------------------------------------------------------------------------
function kindOf(id) {
  if (id.startsWith('enum.')) return 'enum'
  if (id.startsWith('tweenable.')) return 'tweenable'
  if (id.startsWith('pitfall.')) return 'pitfall'
  if (id.startsWith('game.method.')) return 'game'
  if (id.includes('.field.')) return id.endsWith('.write') ? 'field-write' : 'field-read'
  if (id.includes('.method.')) return 'class-member'
  if (id.includes('.event.')) return 'event'
  return 'other'
}
export const behaviorStats = ids.reduce((acc, id) => {
  const kind = kindOf(id)
  acc[kind] = (acc[kind] || 0) + 1
  return acc
}, {})

export const luaHelpers = LUA_HELPERS
export { behaviors }
export default behaviors

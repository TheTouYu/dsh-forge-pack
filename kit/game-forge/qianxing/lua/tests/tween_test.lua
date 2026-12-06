-- qianxing/lua/tests/tween_test.lua — tween 模块：正常路径 + 错误路径（契约 §11）。
-- 覆盖：game.Tween + Enum.EaseType、未知 ease 失败且不创建、relative/loops、完成回调移除跟踪、
--       cancel/cancel_all、TweenSequence 包装。
local mock = require("mock")
local diag = require("diag").new({ sink = function() end, error_sink = function() end })
local tween = require("tween")

local function fresh()
  local g = mock.game({})
  mock.install({ game = g })
  return g
end

-- 1) 正常：game.Tween(control, fields, duration) + SetEase + Play，tween 进入跟踪表。
do
  local g = fresh()
  local c = mock.control({})
  local api = tween.new({ diag = diag })
  local tw = api.play(c, { anchoredPositionX = 120 }, 0.4, "OutQuad")
  assert(tw ~= nil)
  assert(#g.tweens == 1 and g.tweens[1] == tw)
  assert(tw.control == c)
  assert(tw.duration == 0.4)
  assert(tw.fields.anchoredPositionX == 120)
  assert(tw.eased == mock.Enum.EaseType.OutQuad)
  assert(tw.played == true)
  assert(tw.relative == nil and tw.loops == nil)
  print("PASS tween.play")
end

-- 2) 正常：opts.relative / opts.loops 下发；不给 ease 就不调 SetEase。
do
  local g = fresh()
  local c = mock.control({})
  local api = tween.new({ diag = diag })
  local tw = api.play(c, { sizeDeltaX = 10, sizeDeltaY = 0 }, 0.2, nil, { relative = true, loops = -1 })
  assert(tw.relative == true)
  assert(tw.loops == -1)
  assert(tw.eased == nil)
  assert(tw.played == true)
  print("PASS tween.play_relative_loops")
end

-- 3) 错误：未知 ease 在创建 tween 之前就失败，不 Play、不留半截对象。
do
  local g = fresh()
  local c = mock.control({})
  local api = tween.new({ diag = diag })
  local ok, err = api.play(c, { anchoredPositionY = 1 }, 0.2, "NopeEase")
  assert(ok == nil)
  assert(type(err) == "string" and err:find("unknown ease") ~= nil)
  assert(#g.tweens == 0)
  assert(api.ease("NopeEase") == nil)
  assert(api.ease("Linear") == mock.Enum.EaseType.Linear)
  assert(api.ease(nil) == nil)
  print("PASS tween.unknown_ease_rejected")
end

-- 4) 错误：参数校验（控件/字段/时长/opts/loops）全部在创建前拒绝。
do
  local g = fresh()
  local c = mock.control({})
  local api = tween.new({ diag = diag })
  local ok, err = api.play(nil, { anchoredPositionX = 1 }, 0.2)
  assert(ok == nil and type(err) == "string")
  ok, err = api.play(c, nil, 0.2)
  assert(ok == nil and type(err) == "string")
  ok, err = api.play(c, { anchoredPositionX = 1 }, "fast")
  assert(ok == nil and type(err) == "string")
  ok, err = api.play(c, { anchoredPositionX = 1 }, 0 / 0)
  assert(ok == nil and type(err) == "string")
  ok, err = api.play(c, { anchoredPositionX = 1 }, 0.2, nil, { loops = 1.5 })
  assert(ok == nil and type(err) == "string")
  ok, err = api.play(c, { anchoredPositionX = 1 }, 0.2, nil, { loops = "many" })
  assert(ok == nil and type(err) == "string")
  ok, err = api.play(c, { anchoredPositionX = 1 }, 0.2, nil, true)
  assert(ok == nil and type(err) == "string")
  ok, err = api.play(c, { anchoredPositionX = 1 }, 0.2, nil, { on_complete = "nope" })
  assert(ok == nil and type(err) == "string" and err:find("on_complete") ~= nil)
  assert(#g.tweens == 0)
  print("PASS tween.play_argument_errors")
end

-- 5) 正常：完成回调先移除跟踪再调用户回调；完成后 cancel_all 不再 Kill 它。
do
  local g = fresh()
  local c = mock.control({})
  local api = tween.new({ diag = diag })
  local done = 0
  local tw = api.play(c, { localScaleX = 1.2 }, 0.1, "Linear", {
    on_complete = function() done = done + 1 end,
  })
  assert(type(tw.on_complete) == "function")
  tw.on_complete()
  assert(done == 1)
  assert(api.cancel_all() == true)
  assert(tw.killed == nil)
  print("PASS tween.on_complete_untracks")
end

-- 6) 正常：没给 on_complete 也装完成钩子，完成后自动脱离跟踪。
do
  local g = fresh()
  local c = mock.control({})
  local api = tween.new({ diag = diag })
  local tw = api.play(c, { anchoredPositionX = 3 }, 0.1)
  assert(type(tw.on_complete) == "function")
  tw.on_complete()
  assert(api.cancel_all() == true)
  assert(tw.killed == nil)
  print("PASS tween.completion_untracks_without_callback")
end

-- 7) 正常：cancel(node, complete) 映射 Kill(true/false) 并移除跟踪。
do
  local g = fresh()
  local c = mock.control({})
  local api = tween.new({ diag = diag })
  local tw = api.play(c, { anchoredPositionX = 3 }, 0.1)
  assert(api.cancel(tw) == true)
  assert(tw.killed == false)
  assert(api.cancel_all() == true)
  assert(tw.killed == false) -- 已移出跟踪表，不会再被 Kill 一次

  local tw2 = api.play(c, { anchoredPositionX = 4 }, 0.1)
  assert(api.cancel(tw2, true) == true)
  assert(tw2.killed == true)
  print("PASS tween.cancel")
end

-- 8) 正常：TweenSequence 包装 + 完成脱离 + cancel。
do
  local g = fresh()
  local c = mock.control({})
  local api = tween.new({ diag = diag })
  local seq = api.sequence()
  assert(seq ~= nil)
  assert(#g.sequences == 1 and g.sequences[1] == seq)
  assert(type(seq.on_complete) == "function")
  local inner = api.play(c, { anchoredPositionX = 9 }, 0.1)
  seq:Append(inner)
  assert(api.cancel(seq) == true)
  assert(seq.killed == false)
  assert(api.cancel_all() == true)
  assert(inner.killed == false)

  local seq2 = api.sequence()
  seq2.on_complete()
  assert(api.cancel_all() == true)
  assert(seq2.killed == nil)
  print("PASS tween.sequence")
end

-- 9) 错误：cancel 参数/缺 Kill/Kill 抛错；game 不可用；缺 diag 构造。
do
  local g = fresh()
  local c = mock.control({})
  local api = tween.new({ diag = diag })
  local ok, err = api.cancel(nil)
  assert(ok == nil and type(err) == "string")
  ok, err = api.cancel({})
  assert(ok == nil and type(err) == "string" and err:find("Kill") ~= nil)

  local tw = api.play(c, { anchoredPositionX = 5 }, 0.1)
  tw.Kill = function() error("control destroyed") end
  ok, err = api.cancel(tw)
  assert(ok == nil and type(err) == "string")
  assert(api.cancel_all() == true)
  assert(tw.killed == nil) -- Kill 失败也已移出跟踪

  local saved = _G.game
  _G.game = nil
  ok, err = api.play(c, { anchoredPositionX = 1 }, 0.1)
  assert(ok == nil and type(err) == "string")
  ok, err = api.sequence()
  assert(ok == nil and type(err) == "string")
  _G.game = saved

  assert(not pcall(tween.new, {}), "tween.new without deps.diag must fail")
  print("PASS tween.errors")
end

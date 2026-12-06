-- qianxing/lua/tests/audio_test.lua — audio 模块：正常路径 + 错误路径。
local mock = require("mock")
local log_lines, error_lines = {}, {}
local diag = require("diag").new({
  sink = function(line) log_lines[#log_lines + 1] = line end,
  error_sink = function(line) error_lines[#error_lines + 1] = line end,
})
local audio = require("audio")

local function has_line(lines, needle)
  for _, line in ipairs(lines) do
    if string.find(line, needle, 1, true) ~= nil then return true end
  end
  return false
end

local function fresh()
  local g = mock.game({})
  mock.install({ game = g, script = mock.script({}) })
  return g
end

-- 1) 正常：播放 -> 存活 -> 停止 -> 不再存活。
do
  local g = fresh()
  local now = 100
  local api = audio.new({ diag = diag, clock = function() return now end })
  local instance = api.play(2001)
  assert(type(instance) == "number")
  assert(g.audio[instance].id == 2001)
  assert(g.audio[instance].alive == true)
  assert(api.is_alive(instance) == true)
  assert(api.stop(instance) == true)
  assert(g.audio[instance].alive == false)
  assert(api.is_alive(instance) == false)
  assert(has_line(log_lines, "[qax] module=audio op=play ok=1"))
  assert(has_line(log_lines, "[qax] module=audio op=stop ok=1"))
  print("PASS audio.play_stop_is_alive")
end

-- 2) 正常：同 id 在 throttle_ms 窗口内跳过；窗口外/不同 id 照常播放。
do
  local g = fresh()
  local now = 10
  local api = audio.new({ diag = diag, clock = function() return now end })
  local plays = 0
  local orig_play = g.PlayAudio2D
  g.PlayAudio2D = function(id)
    plays = plays + 1
    return orig_play(id)
  end

  local first = api.play(2002, { throttle_ms = 500 })
  assert(first ~= nil and plays == 1)

  now = 10.2
  local skipped, reason = api.play(2002, { throttle_ms = 500 })
  assert(skipped == nil and reason == "throttled")
  assert(plays == 1)

  now = 10.6
  local third = api.play(2002, { throttle_ms = 500 })
  assert(third ~= nil and plays == 2)

  local other = api.play(2003, { throttle_ms = 500 })
  assert(other ~= nil and plays == 3)
  print("PASS audio.throttle_same_id_window")
end

-- 3) 错误：PlayAudio2D 抛错 -> nil + err，不记录实例。
do
  local g = fresh()
  g.PlayAudio2D = function() error("device lost") end
  local api = audio.new({ diag = diag, clock = function() return 0 end })
  local instance, err = api.play(2001)
  assert(instance == nil)
  assert(type(err) == "string" and err:find("PlayAudio2D") ~= nil)
  assert(next(g.audio) == nil)
  assert(has_line(error_lines, "[qax] module=audio op=play ok=0"))
  print("PASS audio.play_backend_error")
end

-- 4) 错误：非法参数都有可读 err。
do
  local g = fresh()
  local api = audio.new({ diag = diag, clock = function() return 0 end })
  local id, err = api.play("2001")
  assert(id == nil and type(err) == "string" and err:find("audioId") ~= nil)

  local id2, err2 = api.play(2001, { throttle_ms = -5 })
  assert(id2 == nil and type(err2) == "string" and err2:find("throttle_ms") ~= nil)

  local stopped, serr = api.stop(nil)
  assert(stopped == nil and type(serr) == "string" and serr:find("instance") ~= nil)

  local alive, aerr = api.is_alive("x")
  assert(alive == false and type(aerr) == "string" and aerr:find("instance") ~= nil)
  print("PASS audio.invalid_arguments")
end

-- 5) 正常：stop_all 停掉全部已跟踪实例。
do
  local g = fresh()
  local api = audio.new({ diag = diag, clock = function() return 0 end })
  local a = api.play(11)
  local b = api.play(12)
  assert(a ~= nil and b ~= nil and a ~= b)
  assert(api.is_alive(a) == true and api.is_alive(b) == true)
  assert(api.stop_all() == true)
  assert(g.audio[a].alive == false and g.audio[b].alive == false)
  assert(api.is_alive(a) == false and api.is_alive(b) == false)
  print("PASS audio.stop_all")
end

-- 6) 错误：clock 抛错 -> play 失败且不调 PlayAudio2D。
do
  local g = fresh()
  local api = audio.new({ diag = diag, clock = function() error("bad clock") end })
  local id, err = api.play(2001)
  assert(id == nil and type(err) == "string" and err:find("clock") ~= nil)
  assert(next(g.audio) == nil)
  print("PASS audio.clock_failure_aborts_play")
end

-- qianxing/lua/audio.lua — 2D 音效播放/停止/存活查询 + 同 id 节流。
-- 契约：CONTRACT.md §10。clock 由外部注入（默认 os.clock），节流窗口单位毫秒。
local M = {}

-- 每播放 N 次清一次自然播完的实例，避免长会话里跟踪表无限增长。
local PRUNE_EVERY = 32

function M.new(deps)
  assert(type(deps) == "table", "audio.new: deps table required")
  local diag = deps.diag
  assert(type(diag) == "table", "audio.new: deps.diag required")

  local clock = deps.clock or os.clock
  assert(type(clock) == "function", "audio.new: clock must be a function")

  local last_play = {}  -- audioId -> 上次成功播放的 clock 秒
  local instances = {}  -- audioInstance -> audioId
  local plays = 0
  local api = {}

  local function fail(op, err)
    diag.err("audio", op, err)
    return nil, err
  end

  local function now_seconds()
    local ok, value = pcall(clock)
    if not ok then
      return nil, "clock failed: " .. tostring(value)
    end
    local n = tonumber(value)
    if n == nil then
      return nil, "clock returned a non-number: " .. tostring(value)
    end
    return n
  end

  -- 只清已自然播完的实例；IsAudioAlive 查询失败时保留，stop_all 仍能兜底。
  local function prune()
    if game == nil then return end
    for instance in pairs(instances) do
      local ok, alive = pcall(function() return game.IsAudioAlive(instance) end)
      if not ok then
        diag.err("audio", "prune", "IsAudioAlive(" .. tostring(instance) .. ") failed: " .. tostring(alive))
      elseif alive ~= true then
        instances[instance] = nil
      end
    end
  end

  function api.play(audioId, opts)
    if type(audioId) ~= "number" then
      return fail("play", "audioId must be a number")
    end
    if opts ~= nil and type(opts) ~= "table" then
      return fail("play", "opts must be a table")
    end

    local throttle_ms = 0
    if opts ~= nil and opts.throttle_ms ~= nil then
      if type(opts.throttle_ms) ~= "number" or opts.throttle_ms < 0 then
        return fail("play", "opts.throttle_ms must be a non-negative number")
      end
      throttle_ms = opts.throttle_ms
    end

    if game == nil then
      return fail("play", "game is not available")
    end

    local now, terr = now_seconds()
    if now == nil then
      return fail("play", terr)
    end

    if throttle_ms > 0 then
      local last = last_play[audioId]
      if last ~= nil and (now - last) < throttle_ms / 1000 then
        diag.log("audio", "play", true, "throttled id=" .. tostring(audioId))
        return nil, "throttled"
      end
    end

    local ok, instance = pcall(function() return game.PlayAudio2D(audioId) end)
    if not ok then
      return fail("play", "PlayAudio2D(" .. tostring(audioId) .. ") failed: " .. tostring(instance))
    end
    if instance == nil then
      return fail("play", "PlayAudio2D(" .. tostring(audioId) .. ") returned nil")
    end
    if type(instance) ~= "number" then
      return fail("play", "PlayAudio2D(" .. tostring(audioId) .. ") returned non-number instance: " .. tostring(instance))
    end

    last_play[audioId] = now
    instances[instance] = audioId
    plays = plays + 1
    if plays % PRUNE_EVERY == 0 then prune() end

    diag.log("audio", "play", true, "id=" .. tostring(audioId) .. " instance=" .. tostring(instance))
    return instance
  end

  function api.stop(instance)
    if type(instance) ~= "number" then
      return fail("stop", "instance must be a number")
    end
    if game == nil then
      return fail("stop", "game is not available")
    end
    local ok, err = pcall(function() game.StopAudio(instance) end)
    if not ok then
      return fail("stop", "StopAudio(" .. tostring(instance) .. ") failed: " .. tostring(err))
    end
    instances[instance] = nil
    diag.log("audio", "stop", true, "instance=" .. tostring(instance))
    return true
  end

  function api.is_alive(instance)
    if type(instance) ~= "number" then
      diag.err("audio", "is_alive", "instance must be a number")
      return false, "instance must be a number"
    end
    if game == nil then
      diag.err("audio", "is_alive", "game is not available")
      return false, "game is not available"
    end
    local ok, alive = pcall(function() return game.IsAudioAlive(instance) end)
    if not ok then
      diag.err("audio", "is_alive", "IsAudioAlive(" .. tostring(instance) .. ") failed: " .. tostring(alive))
      return false, "IsAudioAlive failed: " .. tostring(alive)
    end
    local result = alive == true
    if not result then instances[instance] = nil end
    diag.log("audio", "is_alive", true, "instance=" .. tostring(instance) .. " alive=" .. tostring(result))
    return result
  end

  -- 停止本模块播放过且仍被跟踪的全部实例。
  function api.stop_all()
    local pending = 0
    for _ in pairs(instances) do pending = pending + 1 end
    if game == nil then
      if pending == 0 then
        diag.log("audio", "stop_all", true, "instances=0")
        return true
      end
      local reason = "audio.stop_all: game is not available for " .. tostring(pending) .. " instance(s)"
      diag.err("audio", "stop_all", reason)
      return false, reason
    end

    local list = {}
    for instance in pairs(instances) do list[#list + 1] = instance end
    table.sort(list)

    local failed, first = 0, nil
    for _, instance in ipairs(list) do
      local ok, err = pcall(function() game.StopAudio(instance) end)
      if not ok then
        failed = failed + 1
        first = first or err
        diag.err("audio", "stop_all", "StopAudio(" .. tostring(instance) .. ") failed: " .. tostring(err))
      end
      instances[instance] = nil
    end

    if failed > 0 then
      return false, "audio.stop_all: " .. tostring(failed) .. " instance(s) failed: " .. tostring(first)
    end
    diag.log("audio", "stop_all", true, "instances=" .. tostring(#list))
    return true
  end

  return api
end

return M

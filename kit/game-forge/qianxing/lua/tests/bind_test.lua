-- qianxing/lua/tests/bind_test.lua — bind 控件绑定（FD-0001：GetParam=prefabIndex / 运行时 ID=control.id）。
local mock = require("mock") -- 契约 §11：用 mock.install 设全局 game/script/Enum

local diag = require("diag")
local bind = require("bind")

local function test(name, fn)
  local ok, err = pcall(fn)
  if not ok then
    error(name .. ": " .. tostring(err), 0)
  end
  print("PASS " .. name)
end

local function make_diag()
  local logs, errs = {}, {}
  local d = diag.new({
    sink = function(line)
      logs[#logs + 1] = line
    end,
    error_sink = function(line)
      errs[#errs + 1] = line
    end,
  })
  return d, logs, errs
end

local function has(list, needle)
  for i = 1, #list do
    if string.find(list[i], needle, 1, true) then
      return true
    end
  end
  return false
end

local function scenario()
  local title = mock.control({ name = "title", prefabIndex = 102, id = 3 })
  local count = mock.control({ name = "count", prefabIndex = 103, id = 4 })
  local panel = mock.control({ name = "panel", prefabIndex = 101, id = 2, children = { title, count } })
  local close = mock.control({ name = "close", prefabIndex = 104, id = 5 })
  local root = mock.control({ name = "root", prefabIndex = 100, id = 1, children = { panel, close } })
  local s = mock.script({
    object = root,
    params = {
      title_idx = 102,
      count_idx = 103,
      panel_idx = 101,
      probe_text = 1073742504,
      bad_idx = 999,
    },
  })
  local g = mock.install({
    controls = { root, panel, title, count, close },
    script = s,
  })
  local d, logs, errs = make_diag()
  local bd = bind.new({ diag = d, script = s })
  return {
    root = root,
    panel = panel,
    title = title,
    count = count,
    close = close,
    script = s,
    game = g,
    bind = bd,
    diag = d,
    logs = logs,
    errs = errs,
  }
end

test("bind resolves static controls by name and path", function()
  local sc = scenario()
  local bd = sc.bind
  assert(bd.child("panel") == sc.panel)
  assert(bd.find("panel/title") == sc.title)
  assert(bd.children() == sc.root.children)
  assert(#bd.children() == 2)
  assert(has(sc.logs, "module=bind op=child ok=1"))
  assert(has(sc.logs, "module=bind op=find ok=1"))
  assert(has(sc.logs, "module=bind op=children ok=1"))
end)

test("bind returns readable errors for missing controls/object", function()
  local sc = scenario()
  local bd = sc.bind

  local child, child_err = bd.child("missing")
  assert(child == nil)
  assert(type(child_err) == "string" and string.find(child_err, "not found", 1, true))
  local found, find_err = bd.find("panel/missing")
  assert(found == nil and type(find_err) == "string")
  local bad_name, bad_name_err = bd.child(nil)
  assert(bad_name == nil and type(bad_name_err) == "string")
  local bad_path, bad_path_err = bd.find("")
  assert(bad_path == nil and type(bad_path_err) == "string")
  assert(has(sc.errs, "module=bind op=child ok=0 err="))
  assert(has(sc.errs, "module=bind op=find ok=0 err="))

  local s2 = mock.script({ object = nil })
  mock.install({ controls = {}, script = s2 })
  local d2, _, errs2 = make_diag()
  local bd2 = bind.new({ diag = d2, script = s2 })
  local none, none_err = bd2.child("x")
  assert(none == nil and type(none_err) == "string")
  assert(#bd2.children() == 0)
  local by_prefab, prefab_err = bd2.by_prefab(1)
  assert(by_prefab == nil and type(prefab_err) == "string")
  assert(has(errs2, "script.object is nil"))
end)

test("bind.param returns prefabIndex, never a runtime id (FD-0001)", function()
  local sc = scenario()
  local bd = sc.bind
  assert(bd.param("probe_text") == 1073742504)

  -- FD-0001 核心：GetParam 的值交给 GetClientUIControl 取不到控件。
  local control, id_err = bd.by_id(1073742504)
  assert(control == nil)
  assert(type(id_err) == "string" and string.find(id_err, "runtime id", 1, true))

  local missing, param_err = bd.param("missing")
  assert(missing == nil)
  assert(type(param_err) == "string" and string.find(param_err, "missing", 1, true))
  assert(has(sc.logs, "module=bind op=param ok=1"))
  assert(has(sc.errs, "module=bind op=param ok=0 err=param missing: missing"))
end)

test("bind.by_prefab walks the subtree with visited and depth cap", function()
  local sc = scenario()
  local bd = sc.bind
  assert(bd.by_prefab(102) == sc.title)
  assert(bd.by_prefab(100) == sc.root) -- 根节点也参与匹配
  assert(bd.by_prefab(104, sc.close) == sc.close) -- 自定义 root
  local missing, missing_err = bd.by_prefab(999)
  assert(missing == nil and type(missing_err) == "string")

  -- 环：root 与 child 互相引用，必须终止
  local cyc_root = mock.control({ name = "cyc", prefabIndex = 200, id = 20 })
  local cyc_child = mock.control({ name = "cc", prefabIndex = 201, id = 21 })
  cyc_root.children = { cyc_child }
  cyc_child.children = { cyc_root }
  local s2 = mock.script({ object = cyc_root })
  mock.install({ controls = { cyc_root, cyc_child }, script = s2 })
  local d2 = make_diag()
  local bd2 = bind.new({ diag = d2, script = s2 })
  assert(bd2.by_prefab(201) == cyc_child)
  assert(bd2.by_prefab(999) == nil) -- visited 防环，不会死循环

  -- 深链：depth 60 可达；depth 70 超过 max depth 64，找不到
  local nodes = {}
  for i = 0, 70 do
    nodes[i + 1] = mock.control({ name = "d" .. i, prefabIndex = 1000 + i, id = 100 + i })
  end
  for i = 0, 69 do
    nodes[i + 1].children = { nodes[i + 2] }
  end
  local s3 = mock.script({ object = nodes[1] })
  mock.install({ controls = nodes, script = s3 })
  local d3 = make_diag()
  local bd3 = bind.new({ diag = d3, script = s3 })
  assert(bd3.by_prefab(1060) == nodes[61])
  assert(bd3.by_prefab(1070) == nil)
end)

test("bind.runtime_id reads lowercase control.id only", function()
  local sc = scenario()
  local bd = sc.bind
  local c = mock.control({ name = "c", prefabIndex = 500, id = 7 })
  c.Id = 999
  c.controlId = 888
  c.ControlId = 777
  assert(bd.runtime_id(c) == 7)
  assert(bd.runtime_id(nil) == nil)
  local missing, missing_err = bd.runtime_id({})
  assert(missing == nil and type(missing_err) == "string")
  assert(has(sc.errs, "module=bind op=runtime_id ok=0"))
end)

test("bind.by_id takes runtime ids only and honors alive on cache hits", function()
  local sc = scenario()
  local bd = sc.bind
  assert(bd.by_id(3) == sc.title)
  assert(bd.by_id(102) == nil) -- prefabIndex 不是运行时 ID
  local bad, bad_err = bd.by_id("3")
  assert(bad == nil and type(bad_err) == "string")

  -- 第一次 by_id(3) 已缓存 title；标死并移出 game 后必须重新取且失败
  sc.title.alive = false
  sc.game.controls[3] = nil
  local dead, dead_err = bd.by_id(3)
  assert(dead == nil)
  assert(type(dead_err) == "string" and string.find(dead_err, "runtime id", 1, true))
end)

test("bind.resolve prefers name/path over param->prefab", function()
  local sc = scenario()
  local bd = sc.bind
  assert(bd.resolve("title_idx") == sc.title)
  assert(bd.resolve(nil, { name = "panel" }) == sc.panel)
  assert(bd.resolve(nil, { path = "panel/count" }) == sc.count)
  assert(bd.resolve("missing_key", { name = "panel" }) == sc.panel) -- name 优先，key 被忽略

  local no_key, no_key_err = bd.resolve(nil)
  assert(no_key == nil and type(no_key_err) == "string")
  local bad_key, bad_key_err = bd.resolve("missing")
  assert(bad_key == nil and type(bad_key_err) == "string")
  local bad_idx, bad_idx_err = bd.resolve("bad_idx")
  assert(bad_idx == nil and type(bad_idx_err) == "string")
  local bad_opts, bad_opts_err = bd.resolve("x", "nope")
  assert(bad_opts == nil and type(bad_opts_err) == "string")
  local bad_name, bad_name_err = bd.resolve(nil, { name = 123 })
  assert(bad_name == nil and type(bad_name_err) == "string")
  assert(has(sc.logs, "module=bind op=resolve ok=1"))
end)

test("bind caches lookups and clear drops stale entries", function()
  local sc = scenario()
  local bd = sc.bind
  assert(bd.child("panel") == sc.panel)
  local replacement = mock.control({ name = "panel", prefabIndex = 111, id = 12 })
  sc.root.children[1] = replacement
  assert(bd.child("panel") == sc.panel) -- 缓存命中，panel.alive ~= false

  assert(bd.clear() == true)
  assert(bd.child("panel") == replacement) -- 清缓存后重新查树

  -- 缓存存活判断：控件标死并从树里移除后，不得回缓存里的死控件
  replacement.alive = false
  sc.root.children = { sc.close }
  local dead, dead_err = bd.child("panel")
  assert(dead == nil)
  assert(type(dead_err) == "string" and string.find(dead_err, "not found", 1, true))
end)

test("bind.new requires deps.diag and deps.script", function()
  local d = make_diag()
  local ok1, err1 = pcall(bind.new, nil)
  assert(ok1 == false and string.find(tostring(err1), "deps table", 1, true))
  local ok2, err2 = pcall(bind.new, { diag = d })
  assert(ok2 == false and string.find(tostring(err2), "script", 1, true))
  local ok3, err3 = pcall(bind.new, { script = mock.script() })
  assert(ok3 == false and string.find(tostring(err3), "diag", 1, true))
  local ok4, err4 = pcall(bind.new, { diag = {}, script = mock.script() })
  assert(ok4 == false and string.find(tostring(err4), "diag", 1, true))
end)

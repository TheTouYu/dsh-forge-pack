-- qianxing/lua/qax.lua — 可选入口（B 单 bundle / require 形态）。
-- 生成物默认走 build.mjs 的 inline（C：零额外映射）；手写脚本可用本入口，
-- 但每个模块都要在沙箱建立脚本映射，且 require 路径必须与映射路径一致。
-- 官方约束：只有建立映射的 .lua 才会打包上传；require 不跑 OnInit/OnStart（mhbgxf0nynww）。
local diag = require("diag").new()
local qax = { diag = diag }
qax.boot = require("boot").new({ diag = diag })
qax.bind = require("bind").new({ diag = diag, script = script })
qax.ui = require("ui").new({ diag = diag })
qax.tween = require("tween").new({ diag = diag })
qax.input = require("input").new({ diag = diag })
qax.signal = require("signal").new({ diag = diag, script = script })
qax.audio = require("audio").new({ diag = diag, clock = os.clock })
return qax

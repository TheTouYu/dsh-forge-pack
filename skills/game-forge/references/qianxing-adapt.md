# 千星奇域适配（qianxing）

> GameForge 通用游戏 → 千星奇域（原神 UGC）工程形态。宿主工具链 **xgenshin-ts**（/root/workspace/xgenshin-ts）
> 负责 .gia/.gil、地图创建、节点图编译注入、assets:* CLI；本套件补的是 7.1 新客户端控件（11 类）+ 客户端 Lua
> + 设计编译（spec → blueprint → 产物）。完整方法见 docs/QIANXING.md。

## 什么时候读

- 用户说「把游戏转成千星形态 / 上千星 / 千星适配 / 客户端控件 / 千星 Lua / 节点图导出」。
- 要给 GameForge 游戏做千星版本（HUD→客户端控件、玩法→节点图/服务端逻辑、内容→数据表）。

## 命令（不动游戏源码，产物写 <game-dir>/qianxing/out）

    node bin/forge.mjs qianxing host detect [--host <xgenshin-ts>]
    node bin/forge.mjs qianxing scaffold <game-dir> [--write]
    # 人工补全 <game-dir>/qianxing/spec.json
    node bin/forge.mjs qianxing build <game-dir> [--out dir] [--host dir] [--compile]
    node bin/forge.mjs qianxing validate <game-dir> [--gate]

## 分工红线（不重造轮子）

| 能力 | 归属 |
| --- | --- |
| .gia/.gil 编解码、地图创建/写回、节点图编译注入、资产 CLI | xgenshin-ts（子进程） |
| 7.1 客户端控件 11 类 + 客户端 Lua + 控件索引映射 + 信号桥 | 本套件（qianxing/generate/clientui+lua） |
| 能力/限制/节点/客户端 API 知识 | qianxing/knowledge/*.json（每条带 doc id） |

## 文件地图

- qianxing/knowledge/{capabilities,limits,nodes,client-api,ui-controls,lua-recipes,host-capabilities}.json
- qianxing/adapt/*：scaffold（游戏→spec）、map（映射表）、convert（spec→blueprint）、coverage
- qianxing/blueprint/validate.mjs：结构+能力+限制+客户端控件校验
- qianxing/generate/*：clientui / lua / project / tables / manual / asset-plan
- qianxing/host/*：detect / xgenshin / stub（宿主适配，缺失时结构化降级）
- 契约：contracts/qianxing-blueprint.schema.json；ADR：project/decisions/ADR-0003-qianxing-adapter.md

## 验证（必须给证据）

    node --test test/qianxing-*.test.js
    node bin/forge.mjs qianxing host detect        # 宿主 found/built/commands
    node bin/forge.mjs qianxing build <demo> && node bin/forge.mjs qianxing validate <demo> --gate

- 产物检查：client-ui/controls.json（11 类控件、索引映射）、lua/*.lua（官方 API、静态校验通过）、
  build-manual.md（含编辑器路径与验证点）、report.json（覆盖/限制/警告）。
- 真机验收：.gia 导入、客户端脚本映射、控件索引 id 核对；失败降级为手册指引（不伪造通过）。

## 常见坑

- 客户端控件必须通过服务器控件里的「客户端控件容器」生效；索引 id 来自客户端控件模板详情，不是类名。
- Lua 5.3：无 io/coroutine/string.dump；先写 fillType 再写 fillAmount（真机实证）；日志面板先清再复现。
- 客户端无存档能力：结算/存档必须走服务器（发送客户端脚本信号 → 服务器节点图）。
- 宿主未构建（dist/src/cli/gsts.js 缺失）时只产源码+手册；先 cd xgenshin-ts && npm ci && npm run build。
- 不承诺像素资产自动转 3D 模型：资产层只给需求清单 + 2D 图标沿用 + 白盒原型路径。

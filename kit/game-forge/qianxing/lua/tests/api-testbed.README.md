# QAX API 测试台（队友 D）

配套 qianxing/lua/tests/API-TEST-CONTRACT.md §6/§9.1。当前测试床由 Lead 建好，本目录只做 adoption/dry-run，不重复建图。

## 文件

- api-testbed.json：真实 manifest（地图 1073741852 / 容器 1073742503 / 10 个 t_* 控件 / 模板 tpl_textbox=1073742506 / 脚本变量 probe_text / 信号 / Level 变量 / audio）。
- api-testbed.mjs：宿主 CLI 驱动器。默认按名字核对并打印命令；--write 才执行缺失步骤；实际 ID 写 .qax/api-testbed.ids.json。
- api-behaviors.mjs：303 条行为（键=矩阵 case id）。
- api-testbed.README.md：本文件。

## 控件 ID（prefabIndex）

t_textbox=1073742504，t_image=1073742505，t_textwindow=1073742507，t_button=1073742508，t_cursor=1073742509，t_grid=1073742510，t_keyhint=1073742511，t_animation=1073742512，t_fsanim=1073742513，t_reference=1073742514。

模板：逻辑名 tpl_textbox，编辑器名 probe_text_tpl，prefabIndex=1073742506；runner 用 T.template('tpl_textbox') 取索引。

## 用法

~~~bash
node qianxing/lua/tests/api-testbed.mjs --dry-run
node qianxing/lua/tests/api-testbed.mjs --json
node qianxing/lua/tests/api-testbed.mjs --write
node qianxing/lua/tests/api-testbed.mjs --fresh --write
~~~

- 宿主默认 E:/h/genshin-ts，可用 --host / QAX_HOST_REPO 覆盖。
- 存档目录默认官方 Beyond_Local_Save_Level，可用 --save-level-dir / QAX_SAVE_LEVEL_DIR 覆盖。
- 套件默认 qianxing/lua/tests/api-suite.lua，可用 --suite / QAX_SUITE 覆盖。
- --fresh 时若宿主 maps:clone 写成扁平 <id>.gil，builder 会自动移入 <id>/<id>.gil 并 maps:resync。

## 行为库计数

| kind | 条数 |
|---|---|
| method（控件方法） | 63 |
| field-write（可写字段） | 77 |
| event（key/navigation/cursor） | 26 |
| game | 25 |
| class-member（Color/Script/Tween/TweenSequence/ServerSignal/EnumItem/CursorEventData） | 70 |
| tweenable | 28 |
| pitfall | 14 |
| 合计 | 303 |

- 函数形状 function(T) -> pass, actual[, err]；帧等待用 T.after + return 'deferred'。
- LUA_HELPERS 内联在 do...end；helper 全为 local function bh_*；ColorValue 用 Color.ToRGBA 比较（bh_color_is / bh_rgba_str）。
- 语法门：node --check；本会话另用 luac5.3 -p 展开文件验证 303/303。

## 预期 skip（当前能力台账）

- cap:C-ANIMATION（missing）：ClientUIAnimationControl.field.animationId.write、ClientUIFullscreenAnimationControl.field.animationId.write、PlayAnimation、StopAnimation。
- cap:C-TEXTMAP（missing）：game.method.GetText。
- not-applicable：pitfall.reconnect-destroy / script-upload / log-debug / per-frame-print。
- device：pitfall.key-handled（无法注入按键）。

条件 skip：C-TEMPLATE（模板为空时才 skip；当前模板在，Instantiate/Destroy/RefreshItems/grid-reuse 会跑）、C-GLOBAL-VAR（Level 变量读不到才 skip；当前 42）、C-SERVER-SIGNAL（只在 missing 时 skip；当前 partial 会构建并发送 qax_ping，但无服务端图，送达未断言）。

## 未断言

- 容器 key 事件：T.after(2.5s) 断言至少收到一次（sim 0.35s 注入 InteractKeyDown，真机按 F）；textbox 的 key 事件仍只测 add/remove。
- navigation 事件只测 add/remove；真实手柄导航需设备。
- Script.enabled / EnableUpdate 只切 true（切 false 会停 suite 自身）。
- Tween/Sequence 的 Complete/Kill 回调用 0.05s 后断言；无限循环未测。

## Lead 决策缺口

1. 任务书原计划 tpl_textbox + tpl_button 两个模板，实际只有 tpl_textbox；补 tpl_button 需 from-control 1073742508。
2. InstantiateClientUIControl 需要“模板父节点”才能成功，当前测试床没有模板实例父节点；成功路径可能真机失败。
3. C-SERVER-SIGNAL 有注册无最小服务端图；SendSignal 只能验证发送不报错。
4. C-TEXTMAP / C-ANIMATION 仍需编辑器差分拿 id。

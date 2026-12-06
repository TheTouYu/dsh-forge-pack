# 2D UI + Lua 游戏全链路（lua-ui）

> 来源：宿主技能 `lua-2d-ui-game-build`（`SKILL.md` + `references/00-gates.md`、`01-verification.md`、`04-text.md`、
> `05-layer.md`、`12-deploy.md`、`13-device.md`、`17-symptoms.md` @ 93957ae5）吸收；
> 套件侧：`qianxing/lua/`（QAX 八模块）、`qianxing/generate/lua.mjs`、`docs/QIANXING-LUA.md`、`docs/QIANXING-CLIENT-API.md`。

## 何时用

- 「从 0 做一个 2D 游戏」「做个能玩的俄罗斯方块/贪吃蛇/2048/扫雷」（整屏都是界面）。
- 给 3D 游戏加 HUD / 结算面板 / 浮层 / 引导 / 手机热区。
- 真机症状：开局白屏、字被裁/整行不画、按钮看不见、点了没反应、还是旧版、按一下一直走。

## 输入

1. 画布基线：**2D 布局基准 = 手机 16:9（1280×720）**；PC 主画布 1600×900。整屏构图在手机档必须完整可见。
2. 界面清单：标题 / HUD / 结算 / 帮助 / 浮层，每屏的文案与控件。
3. 文案表（中文）：正文最小 19–21 号；`textbox` 与运行时实例可以有不同字号，但要分别过 fits。
4. 部署形态：生成期内联（默认）或单 bundle（可选），见 `qianxing/lua/README.md` §2。

## 阶段门 P0–P7（套件口径）

| 阶段 | 干什么 | 过关判据 |
| --- | --- | --- |
| P0 规则 | 玩法/数值/模式/难度 | 每个数值能手算复现；模式 × 界面 × 文字矩阵建好 |
| P1 画布骨架 | 控件树/画布/帧循环/输入注册 | 日志有 `canvas WxH` / `tpl guid=` / `cellCount=` / `listen ok` / `module ok` |
| P2 最小可玩 | 输入 → 状态 → 渲染闭环 | 一套用例全绿；固定种子可复现 |
| P3 界面成形 | 标题/HUD/结算/帮助 | 每屏出图 + 逐字核对 + 无裁字/遮挡/双份/越界 |
| P4 手感与反馈 | DAS/锁定/音效/动画/三态 | 每键一条断言；三态出图可区分 |
| P5 完整度 | 多模式/AI/文案 | 每模式端到端用例；文案 ≥3 落点 |
| P6 模拟器体感 | 真跑 | 自己每模式玩一局（不是看用例） |
| P7 真机 | 部署 + 日志 | 版本指纹全对 + `module ok` + `lua-error` 零条 |

三条红线：P3 未过不许进 P7；P6 未过不许通知用户真机测试；P7 前所有「完成」必须写明验到第几层。

## 套件命令

```bash
# 1) 生成客户端 Lua + 控件树（不需要宿主）
node bin/forge.mjs qianxing build <game-dir>
# 产物：<out>/lua/<panel>.lua（内联 QAX + SPEC + 生命周期）、client-ui/controls.json、mapping.md

# 2) 静态校验（不需要宿主）
node bin/forge.mjs qianxing validate <game-dir> --gate
node --test test/qianxing-lua.test.js test/qianxing-lua-generate.test.js
node qianxing/lua/build.mjs --check          # 8 模块是否就绪（missing => exit 1）

# 3) 真机部署（宿主）
node <hostRoot>/bin/gsts.mjs assets:scripts list --map-id <id>
node <hostRoot>/bin/gsts.mjs assets:scripts register --name <script> --path lua/<panel>.lua --write --yes
node <hostRoot>/bin/gsts.mjs assets:scripts mount --host <容器节点GUID> --script <脚本GUID> --write --yes
node <hostRoot>/bin/gsts.mjs assets:scripts mounts --map-id <id>   # 查执行中的脚本 guid
```

## 真机坑（每条都有代价，别跳）

### 真实事故索引（先查这里，再改代码）

| 事故 | 症状 | 判据/修复 |
| --- | --- | --- |
| FN-001 | 文本框整行不画、日志全 ok | 框高 ≥ 1.45×字号+4；valign=Middle；pos.x 是框心 |
| FN-002 | 动态图元正常、静态 UI 不出现 | SetActive/SetVisible 显式走；可见性进回读 |
| FN-003 | 按钮能点但看不见 | 六件套：形状+文字+键帽+热区+命中+三态 |
| FN-004 | 弹跳/逐帧动画真机不动 | OnUpdate 不跑；改 TweenSequence |
| FN-021 | 改了控件/资产但重载后没变化 | 只有 Lua 可热更；其他改动重新注入 |
| FN-026 | 手机布局重叠、按钮点后变长 | 手机+PC 双端逐屏出图；点击不改尺寸 |
| FN-028 | 修 A 弄坏 B（颜色发灰） | 同场景前后对比；颜色 ARGB（0xAARRGGBB） |
| FN-029 | 全屏背景边缘留黑 | 按实际画布尺寸/锚点算，四边到边 |

完整 37 条见 [docs/QIANXING-FIELD-NOTES.md](../../../docs/QIANXING-FIELD-NOTES.md)。

### 1. 文本框框高：`h >= 1.45 × 字号 + 4`（整行不画，不是裁一半）

- 32 号字配 50 高框：需 50.4 > 50 → **整行不画**；框高必须按「这个位置实际排的字号」算。
- 会变字号的控件（倒计时弹跳）按**峰值字号**算框高。
- 框宽按最长文案重算；「文本宽恒为 框宽-4」就是内容超宽被夹。
- 必须显式 `valign=Middle`；模板缺省 Top/Left，字会贴顶被削。真机对齐只收枚举，传字符串会被 pcall 吞掉。
- `pos.x` 是框心不是左沿：左对齐要从 L 起，`pos.x = L + W/2`。

### 2. 按钮「无视觉」= 六件套缺件

合格按钮 = 形状 + 文字 + 键帽 + 热区 + 命中注册 + 三态/音效。判据只有一条：
`ctl dump` 里出现 `ctl <名字> px=… py=…`（指针够得到），且 normal/hover/down 三态读数贴得出。
只画胶囊不注册热区（能看不能点）、有热区不回注册表（点了没反应）都是常见违规。

### 3. 真机编译边界

- **`grep -cE "^local "` ≤ 150**：真机 200-local 会整段不编译、白屏、零日志；大函数挂表 `FN.x = function()`。
- 改 Lua 必须先 build 再跑用例；部署是**三处**（注册表 + external + Temp），多模块每个 `require` 都要 register。
- `--source-file` 必须是 build 注入版；判据用数字形态正则，别用模糊字符串。

### 4. 真机 API 差异（模拟器绿 ≠ 真机绿）

| 面 | 模拟器 | 真机 |
| --- | --- | --- |
| `SetFill*` | 自动补 `fillType` | 必须**先写属性** `fillType` 再写 `fillAmount`；用 `QAX.ui.fill` 一次性方法 |
| 字号 | 不执行上下限 | 越界抛「字号超出限制」→ 整条不画；用 `adaptiveFontSize` + 下限 12 |
| 键位 | 收字符串 | 只收 `Enum.KeyEventType.*`；每个注册都 pcall |
| 模板索引 | GIA guid | 编辑器导入后重编号；回读 `assets:ui list` 回写常量 |
| `print` | 控制台 | 落 `.gia` 记录 `f23`（服务端节点图 print 才是 `f22`） |

### 5. 画布出血（全屏界面）

真机 `game.GetUICanvasSize()` 可能小于可见窗口（实测 3080×900 vs 3840×1080）。全屏铺法：
每侧出血 `pad = H/8`，`scale = max((W+2*pad)/baseW, (H+2*pad)/baseH)`，写后回读 `localScaleX`，
误差 > 0.01 判失败（公式出处 `docs/SHAPEFIT.md` §403，对齐宿主 `06-layout` 的 `platform.fillBackdrop`）。

### 6. 层序与双写

- 服务端 textbox **永远在运行时实例之下**；想受语义层号管辖就用运行时控件。
- HUD 常驻文字双写时，隐藏 textbox 份并用 `setText` 单点收口，否则同一信息两份。
- 浮层必须独立 render/清屏；引擎实例上限约 430、常驻约 240。

## 验收断言（可自跑）

```bash
node bin/forge.mjs qianxing validate <game-dir> --gate    # 静态门，0 失败
node qianxing/lua/build.mjs --check                       # 8/8 模块
node --test test/qianxing-lua.test.js                     # QAX 契约 + 静态门
# 真机（host-only）：日志过滤 [qax] / module ok / lua-error，附截图
```

出图核对八项：内容可见、HUD 不挡、文字不裁、无接缝/方框字、三态可区分、无越界、无重复份、文案是中文。

## 宿主不可用时怎么办

| 能本地做 | 必须宿主 |
| --- | --- |
| 生成 `lua/<panel>.lua`、控件树、映射、静态校验、QAX mock 测试 | 脚本 register/mount/update、编译、注入、试玩、日志 |

缺宿主时报告：`assets:scripts register` 未执行 → 脚本未登记（`SCRIPT_NOT_REGISTERED`）；
真机层写「未验」，不要用静态校验代替 `module ok`。

## 已知限制

- 本套件**不移植 qxqy-ui 框架**（ADR-0004）：Lua 只做官方 API 薄封装，框架方法见 `ui.md` 的设计判据。
- 客户端控件属性面（四态/行列/动效资源/键位）仍要编辑器手工步骤。
- 音频只有 `PlayAudio2D`/`StopAudio`，无音量/淡入淡出 API。

## 来源

- 宿主：`lua-2d-ui-game-build`（阶段门、04-text 框高判据、12-deploy 三处部署、13-device 真机差异）@ 93957ae5。
- 套件：`qianxing/lua/CONTRACT.md`（API 与 FD-0001）、`README.md`（C 内联主路径）、`docs/QIANXING-LUA.md`。
- 画布出血公式：`docs/SHAPEFIT.md` §403（运行时交互测试）。

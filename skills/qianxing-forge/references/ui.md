# 声明式 UI 框架与控件树（ui）

> 来源：宿主技能 `qxqy-ui-framework/SKILL.md` @ 93957ae5 吸收；
> 套件侧：`qianxing/lua/ui.lua`（QAX ui 模块）、`qianxing/generate/clientui.mjs`（控件树 → controls.json/mapping.md）、
> `docs/QIANXING-CLIENT-API.md`、`qianxing/knowledge/ui-controls.json`。

## 何时用

- 界面上同一类东西重复很多（棋盘格、列表行、卡片）：声明式 + diff 省样板。
- 有浮层/多屏切换（帮助、结算、档案页）：场景栈 + 覆盖屏隔离。
- 层序对不上、控件被盖住、字被裁、按钮隐形；要在不启动模拟器的前提下复现 UI bug（静态 lint 秒级）。
- 要把一屏手写创建代码改成声明式描述。

只几个静态控件、几乎不变时**不要**上框架：直接建控件更省事。

## 输入

1. 控件树/模板清单：每屏的控件名、父容器、尺寸、文案。
2. 画布：`mobile-16-9` 1280×720（基线）、`pc-16-9` 1600×900。
3. 语义层号表（见下）与每屏的可见性规则。

## 四层与单向依赖（改代码前先定位在哪一层）

| 层 | 职责 | 判据 |
| --- | --- | --- |
| 平台 | 碰 `game.*` / `ctl:*` / `Enum` | 只有这一层能出现 `game.` / `Enum.` / `ctl:` |
| 逻辑 | 纯函数、无控件、无引擎 | 能 `lua5.3` 直接跑单测 |
| 视图 | `state → node 数组` | 不 print、不 require、零全局 |
| 协调 | render / scenes / app | 只做编排，不含业务判断 |

排查顺序永远是：逻辑 → 视图 → 协调 → 平台。跨层推断（「代码看着对所以画面应该对」）是最贵错误来源。

## 语义层号（层序不再靠「谁先建」）

```text
wash 10 → bg 20 → plate 25 → board 30 → frame 35 → hud 40
        → panel 50 → card 60 → touch 70 → modal 80 → debug 99
```

- 拼错层名必须**抛错**（拼错 = 随机层序，不能静默）。
- 引擎事实：没有可靠的 z 重排（`SetAsLastSibling` 在模拟器是空操作）。要让节点沉下去只能重建整棵树。
- 交互控件层号 ≥ panel（L6），否则面板挡住点击。

## 五步写一屏

1. 模块骨架：依赖注入（`layers`/`kit`），不 require。
2. 纯函数 `screen(opts) -> nodes`：形状/文字一律走 kit（胶囊 = 3 块，rrect = 2 矩形 + 4 角圆）。
3. 断言（headless）：`lint(nodes)` 期望 0 issue；再真跑 render + mock 读控件字段。
4. 接线：`render.apply(screen(...))`；覆盖屏用独立 render 实例且先 `clear()`。
5. 出图人眼核对（L2）：字是否被裁、配色、圆角、遮挡。

## L1–L7 静态检查（框架最值钱的部分）

| code | 判据 | 对应真实事故 |
| --- | --- | --- |
| L1 | 同一 parent 下控件名唯一 | `GetChild` 歧义 |
| L2 | 有 tpl、有尺寸 | 0 尺寸死节点（注意：只判字段在不在，不判键可解析） |
| L3 | 半透明/低对比不得压浅底（亮度差 ≥ 24） | 手机结算三键近白压近白 ⇒ 完全隐形 |
| L4 | 文字放得下：引擎 `requiredHeight = 1.2×字号×行数 + (0.25×字号+4)` | 折行 2 行 ⇒ `fits=false` ⇒ 整条一个字都不画 |
| L5 | 交互控件不被上层遮挡 | 结算卡压住触控胶囊 2870px² |
| L6 | 交互控件层号 ≥ panel | 面板挡住点击 |
| L7 | 运行时字号不越界 | 真机整条不画；模拟器不执行该限制 |

**L4 的两个坑**：判据不能留 1px 余量（22.85 vs 22 的边界会漏）；报错文案打浮点尺寸必须 `%.1f`。
**L4 要做两条路线**：描述层 lint 估算 + 引擎层读 `textLayout`（mock 按同一公式实现）。
只做描述层会漏「估算放过、引擎判不画」的边界。

## 正文与按钮使用同一文字合同（2026-11-25 实证）

- 正文统一走 `K.textMinH(font, lines)` / `K.wrapText(text, font, width)`，不得另抄估算公式。
- `K.text` 默认显式 `valign=Middle`；未传高度时按实际换行数计算，显式高度由调用方负责。
- 手机截图正文空白、副标存在 = 代码口径分叉；回归必须同时跑描述层、真实 render、模拟器字体矩阵。

## 覆盖边界（2026-11-17 复盘）

- L1–L7 只作用于视图描述层的节点表；布局函数（对局屏/双盘屏）长期零 lint，四起真机事故恰好发生在那层。
- 布局层补 P1–P5：同屏控件名唯一、两条文字不占同一矩形、文字框高 ≥ 1.45×字号+4、未停靠矩形落在画布内、
  条目带完整数值（nil 会在 center 里炸）。
- 方法论：防线按**事故分布**投，不按层的漂亮程度投。

## 三条硬约束

1. 覆盖屏必须独立 render 实例（共用 key 表会把基础层当「不在列表」销毁 ⇒ 开浮层时棋盘整片消失）。
2. open 覆盖屏先 `clear()` 再 `apply()`（实例上限约 430）。
3. 服务端 textbox 恒在运行时实例之下；想受语义层号管辖必须换成运行时实例。

## 验证台阶（缺一层就会「以为好了」）

| 台阶 | 命令 | 证明什么 | 不证明什么 |
| --- | --- | --- | --- |
| L0 | `lua5.3 tests/run_all.lua` | 结构/层序/几何/lint | 引擎真实行为 |
| L0.5 | 假引擎跑真用例 | 日志与控件断言语义 | 渲染/字体/音频 |
| L1 | 真模拟器 runner | 真实引擎行为 | 观感 |
| L2 | 出图人眼 | 裁字/配色/圆角 | 交互 |
| L2.5 | 与同版本 oracle 帧差分 | 每屏文本/几何/层序净差 | 观感好坏 |
| L3 | 真机日志 | 宿主真执行、字号/模板/键位错误 | 画面像素 |

必知：项目里往往一半用例没有任何控件断言——全绿也不证明画面对。

## 与套件 `qianxing/lua/ui.lua` 的对应（不是框架移植）

套件**不移植 qxqy-ui 框架**（ADR-0004）；`ui.lua` 是官方 API 薄封装，只提供原语：

| 框架概念 | 套件对应（`qianxing/lua/CONTRACT.md` §6） |
| --- | --- |
| 文字合同 | 生成器 + `u.set_text(control, text)`（文本是字段 `control.text`，无 `SetText`） |
| 可见性 | `u.set_visible` / `u.set_active` |
| 图片/图标 | `u.set_image(control, source, imageId)` |
| 填充（水位/进度环/血条） | `u.fill(control, mode, amount, dir)` → 一次性 `SetFill*`，禁止散写 `fillType`+`fillAmount` |
| 列表/网格 | `u.grid_refresh(control, count, cb)` |
| 控件解析 | `bind.child/find/by_prefab/param`（FD-0001：`GetParam` = prefabIndex，运行时 ID 只来自 `control.id`） |
| 补间 | `tween.play(control, fields, duration, easeName, opts)` |

所以：**框架章节用于设计与审查判据，生成物与手写脚本只用 QAX 原语**。

## 套件命令

```bash
node bin/forge.mjs qianxing build <game-dir>       # 控件树 → client-ui/controls.json + mapping.md + lua/
node bin/forge.mjs qianxing validate <game-dir> --gate
node --test test/qianxing-generate.test.js test/qianxing-api-suite.test.js test/qianxing-api-coverage.test.js
```

验收断言：控件树回读（root 9）+ 每条文字 `fits=true` + 交互控件不被遮挡 + 三态可区分。

## 宿主不可用时怎么办

- 本地：全套 lint/估算、控件树生成、mapping 手册、API 矩阵（`qianxing/lua/tests/api-*`）。
- 必须宿主/编辑器：控件实例创建与属性写回（`assets:ui`）、模板与布局（root 9）、真机字号与遮挡验证。
- 缺宿主时报：`UI_CONTAINER_REQUIRED`（控件缺容器）、`UNKNOWN_CONTROL_KIND`（kind 未映射）、`INDEX_ID_MISSING`（索引未回填）。

## 已知限制

- L2 只判 `tpl` 字段存在，不判键可解析；键可用性由单一模板契约测试负责，别在两处各写一份。
- 模拟器 `textWidth/fits` 与真机度量不同；装不装得下用保守估宽 + `adaptiveFontSize`。
- 引擎无可靠 z 重排；跨 apply 的倒序需求只能重建。

## 来源

- 宿主：`qxqy-ui-framework/SKILL.md`（四层、语义层号、L1–L7、三条硬约束、验证台阶）@ 93957ae5。
- 套件：`qianxing/lua/CONTRACT.md` §6、`docs/QIANXING-CLIENT-API.md`、`qianxing/knowledge/ui-controls.json`。

# QAX 官方 API 覆盖矩阵（M4.5）

> 生成物，勿手改：node qianxing/lua/tests/api-coverage.mjs 从 qianxing/knowledge/client-api.json + qianxing/lua/tests/api-capabilities.json 生成。

## 0. 运行信息

| 项 | 值 |
| --- | --- |
| 契约 | qianxing/lua/tests/API-TEST-CONTRACT.md |
| API 源 | qianxing/knowledge/client-api.json（schema 1 / revision 2 / 2026-12-04T10:30:00+08:00） |
| 官方文档 | mhtakr07vej4 |
| 能力台账 | qianxing/lua/tests/api-capabilities.json |
| case 总数 | **989** |
| status | 生成时全部 pending，由 api-report 回填 |

## 1. 总表（按 kind）

| kind | 成员口径 | case 数 |
| --- | --- | ---: |
| 枚举值（enum） | 27 枚举 / 394 值 | 394 |
| 控件字段读（field-read） | 90 字段（12 类，只在声明类） | 90 |
| 控件字段写（field-write） | 77 个读写字段 | 77 |
| 控件方法（method） | 63 控件方法 | 63 |
| 控件事件（event） | 26 事件（key/navigation/cursor） | 26 |
| 继承（inherit） | 11 个具体类 | 11 |
| game 方法（game） | 25 方法 | 25 |
| 类库成员（class-member） | 7 类库 / 70 成员（10 字段 + 60 方法） | 70 |
| 可补间字段（tweenable） | 28 个可补间属性 | 28 |
| 生命周期（lifecycle） | 7 个相位 | 7 |
| 输入枚举（input-enum） | 164 + 8 + 12 = 184 | 184 |
| 官方坑（pitfall） | 14 条 | 14 |
| **合计** |  | **989** |

## 2. 按 tier

| tier | 含义 | case 数 |
| --- | --- | ---: |
| A | 纯脚本可断言 | 639 |
| B | 需要测试床控件/属性 | 271 |
| C | 需要能力台账资源（模板/文本表/动效/音频/信号/全局变量） | 48 |
| D | 需要人/设备输入（键鼠/手柄/重连） | 29 |
| E | 试玩内不可测（仅编辑器/服务端） | 2 |

> tier 判据：A=纯脚本；B=测试床控件/属性；C=模板/文本表/动效/音频/服务端信号/全局变量；D=人/设备；E=试玩内不可测。

## 3. 按 owner 分组

| owner | 合计 | kind 分布 |
| --- | ---: | --- |
| ClientUIAnimationControl | 11 | field-read 3 · field-write 3 · method 2 · event 2 · inherit 1 |
| ClientUIBaseControl | 98 | field-read 25 · field-write 19 · method 36 · event 2 · tweenable 16 |
| ClientUIContainerControl | 11 | field-read 4 · field-write 4 · event 2 · inherit 1 |
| ClientUICursorEventAreaControl | 11 | field-read 1 · field-write 1 · method 5 · event 3 · inherit 1 |
| ClientUIFullscreenAnimationControl | 7 | field-read 2 · field-write 2 · event 2 · inherit 1 |
| ClientUIGridScrollerControl | 25 | field-read 9 · field-write 5 · method 7 · event 2 · inherit 1 · tweenable 1 |
| ClientUIImageControl | 51 | field-read 18 · field-write 16 · method 8 · event 2 · inherit 1 · tweenable 6 |
| ClientUIKeyHintControl | 7 | field-read 2 · field-write 2 · event 2 · inherit 1 |
| ClientUIPresetButtonControl | 15 | field-read 3 · field-write 3 · method 5 · event 3 · inherit 1 |
| ClientUIReferenceControl | 4 | field-read 1 · event 2 · inherit 1 |
| ClientUITextBoxControl | 23 | field-read 10 · field-write 10 · event 2 · inherit 1 |
| ClientUITextBoxControl\|ClientUITextWindowControl | 5 | tweenable 5 |
| ClientUITextWindowControl | 27 | field-read 12 · field-write 12 · event 2 · inherit 1 |
| Color | 4 | class-member 4 |
| ControllerKeyCode | 25 | enum 25 |
| ControllerNavigationDir | 4 | enum 4 |
| ControllerNavigationEventType | 12 | enum 12 |
| ControllerNavigationMode | 3 | enum 3 |
| CursorEventData | 5 | class-member 5 |
| CursorEventType | 8 | enum 8 |
| CustomVariableEntityType | 3 | enum 3 |
| Device | 4 | enum 4 |
| EaseType | 31 | enum 31 |
| EnumItem | 3 | class-member 3 |
| ImageFillHorizontalType | 2 | enum 2 |
| ImageFillRadial90Type | 4 | enum 4 |
| ImageFillRadialType | 4 | enum 4 |
| ImageFillType | 6 | enum 6 |
| ImageFillVerticalType | 2 | enum 2 |
| ImageMaskSoftEdgeMode | 2 | enum 2 |
| ImageSource | 8 | enum 8 |
| ImageType | 2 | enum 2 |
| KeyEventType | 164 | enum 164 |
| KeyboardKeyCode | 59 | enum 59 |
| LanguageType | 16 | enum 16 |
| ParamType | 18 | enum 18 |
| Script | 19 | class-member 12 · lifecycle 7 |
| ScrollAlignType | 3 | enum 3 |
| ScrollDirection | 2 | enum 2 |
| ScrollLayoutConstraint | 2 | enum 2 |
| ServerSignal | 20 | class-member 20 |
| StageMode | 2 | enum 2 |
| TextHorizontalAlignment | 3 | enum 3 |
| TextVerticalAlignment | 3 | enum 3 |
| Tween | 11 | class-member 11 |
| TweenSequence | 15 | class-member 15 |
| UIAnimationLayer | 2 | enum 2 |
| game | 25 | game 25 |
| input | 184 | input-enum 184 |
| pitfall | 14 | pitfall 14 |

## 4. 覆盖缺口说明

### 4.1 契约计数与 client-api.json 现版的偏差（未擅自改契约）

| id | 范围 | 契约 | 实际 | 差 | 说明 |
| --- | --- | ---: | ---: | ---: | --- |
| contract.controlFields | 控件字段 | 88 | 90 | +2 | 契约 §1.3 写 88（25 基类 + 63 派生）；client-api.json 现版为 90（25 基类 + 65 派生，派生多 2 个声明字段）。 |
| contract.controlEvents | 控件事件 | 27 | 26 | -1 | 契约 §1.3 写 27（12 key + 12 navigation + 3 cursor）；client-api.json 只有 26（cursor 仅 ClientUIPresetButtonControl / ClientUICursorEventAreaControl 两处）。 |
| contract.classMembers | 类库成员 | 73 | 70 | -3 | 契约 §1.3 写 73；client-api.json 现版为 70（Script 方法 7 vs 契约 8；ServerSignal 方法 20 vs 契约 22）。差额 3 与 game.Tween / game.TweenSequence / game.ServerSignal 三个工厂方法重合，疑为重复计数。 |

### 4.2 前提能力缺口（missing/partial 且被 case 引用）

| 能力 id | 状态 | 标题 | case 数 | 样例 case |
| --- | --- | --- | ---: | --- |
| C-CONTROLLER | missing | 手柄导航事件/摇杆 | 15 | ClientUIBaseControl.event.navigation, ClientUIContainerControl.event.navigation, ClientUITextBoxControl.event.navigation, ClientUITextWindowControl.event.navigation, ClientUIImageControl.event.navigation … (+10) |

> 运行到这些 case 时必须输出 skip=1 reason=cap:<id>（或真机补齐后改 supported），不得写 PASS。

### 4.3 未被任何 case 引用的能力

| 能力 id | 状态 | 标题 |
| --- | --- | --- |
| C-SCRIPT-VAR-MULTI | missing | 多脚本变量（客户端控件ID）f7/f8 排列 |

### 4.4 判据与口径

- 事件按 client-api.json 每类 events 逐条展开：key/navigation 在 12 个类上都有声明（各 12 条），cursor 只在 ClientUIPresetButtonControl / ClientUICursorEventAreaControl 声明（2 条）；字段/方法按 §1.1 只放在声明类。
- C-SCRIPT-VAR-MULTI 未被任何 case 引用：Script:GetParam 用测试床单变量 probe_text 覆盖（B 档，不 skip）；多变量 f7/f8 排列留 M4.5 后续差分。台账 neededBy 把 GetParam 列进 C-SCRIPT-VAR-MULTI，但该能力标题是「多脚本变量」，建议 Lead 注明仅多变量需要。
- C-CONTROLLER：SetControllerFocus/GetControllerFocus 按「无设备也可脚本测」归 B 档（未声明 pre C-CONTROLLER）；导航事件与摇杆归 D 档并 pre C-CONTROLLER，报告缺口归因到设备。
- C-CURSOR：光标事件与 SimulateCursorClick 可用脚本模拟，归 B 档（pre C-CURSOR）；真机仍建议人工抽验真实鼠标路径。
- C-CONTROL-CREATE / C-AUDIO 为 supported，不计入缺口；C-TEMPLATE/C-SERVER-SIGNAL/C-GLOBAL-VAR 为 partial，按台账在报告中列为缺口。
- 本矩阵的 .write 只覆盖 12 控件类中 access=读写 的字段（77 条）；7 个类库的字段只出读 case（Script.enabled 虽是读写，也不出 Script.field.enabled.write，按契约 §1.3 的控件段口径）。
- 契约 §1.3 的 88 字段 / 27 事件 / 73 类库成员与 client-api.json 现版（90/26/70）不一致；本生成器只按数据展开，未改契约、未补造 API 名。

> 覆盖口径：只有「矩阵成员已出现且 pass=1」算覆盖；未出现 = coverage-gap，不等于 skip。

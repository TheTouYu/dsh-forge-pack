# GUI 采集、标注与状态机（gui）

> 来源：宿主技能 `gui-world-state`、`gui-state-machine`、`gui-annotation`、`gui-text-collect` @ 93957ae5 吸收；
> 套件侧：**本套件没有 GUI 模块**——本篇只保留方法/判据/命令面，全部依赖宿主工具链。

## 何时用

- 读界面状态、判断当前在哪个界面（含原神本体的派蒙菜单/好友/角色/活动页）。
- 按文字找可点对象、验证动作是否真的生效、黑屏/空白帧、窗口在别的虚拟桌面。
- 给界面帧标可交互对象 bbox 真值、造检测训练/评测集、复核 truth JSON。
- 把游戏正文（角色故事/对话/设定页）采集为结构化文档。

## 输入

1. 目标窗口与帧（`ys-wins` / `ys-capture`；干活的窗是原神窗）。
2. 状态包（`packs/*.json`）与目标状态；或标注区域（region xywh）。
3. 屏幕占用授权（动作前才需要）。

## 套件命令（本套件无 GUI 模块）

```bash
# 以下均为宿主工具，缺宿主时不可执行；套件不提供等价命令
python3 .scratch/gui-service/worldsvc.py capabilities
python3 .scratch/gui-service/state_pack.py validate --pack <pack.json>
```

## 感知层（gui-world-state）

三条命令是唯一入口：

```bash
python3 .scratch/gui-service/worldsvc.py capabilities      # 先跑这个：verbs/字段/退出码/已知缺口
python3 .scratch/gui-service/worldsvc.py look --backend daemon-world --summary
python3 .scratch/gui-service/worldsvc.py act --object-id <id> --action '{"type":"click"}' --live \
  --expect '{"type":"state_in","states":["GAME_FRIENDS"]}' --expect-timeout-ms 10000
python3 .scratch/gui-service/worldsvc.py wait --predicate '{"state_in":["GAME_PAIMON"]}' --timeout 10
```

- **`--expect` 必填**：漏了直接 rc=2、stdout 为空；动作后判「世界变没变」，本来也不该省。
- 每次判断要能回答：在哪（`state.state` + `confidence`）、看到什么（`objects.containers/free_text`）、有多确定（`degraded/ambiguous/settled`）。
- 动作返回只说明**注入成功**，不说明世界变了；复验必须落在独立观测上。
- 读不到就说读不到，判不出报 `UNKNOWN`，绝不用手工像素试探代替模块判断。
- 前置断言为假就停：`settled=false` 不动、`attribution` 不过不动、`degraded` 含致命项不动。

## 状态机（gui-state-machine）

判据是数据（状态包），循环是协议（look → 判 → act → 再判），证据是资产（round.json + 帧）。

```bash
SP=.scratch/gui-service/state_pack.py; P=.scratch/gui-service/packs/gn-start-v1.json
python3 $SP list --dir .scratch/gui-service/packs
python3 $SP validate --pack $P
python3 $SP eval --pack $P --look /tmp/look.json --expect-state START
python3 .scratch/gui-service/worldsvc.py look --backend daemon-world --pack $P --summary
```

- 判据类型：`text_present / text_absent`、`object_count`、`region_stat`（mean_luma/std_luma/dark_ratio/bright_ratio）、`pixel_at`。
- 每条判据必须有 `type` + `region`(xywh) + 参数；**至少一条 `text_absent`**（「必须没有什么」才是防误判的门）。
- `rule: all|any|any2` + `precedence` 消歧；多态并列回 `ambiguous`，不猜。
- 改包必须重跑正例 + 负例；只跑正例 = 把误判当成修好了。谓词/区域改动记进包 `notes`。

## 真值标注（gui-annotation）

切块标注法：先按大对象切成 5–8 块（顶栏/左栏/中部网格/右面板/底部条/弹窗），块内标注，
汇总时加偏移、边界按 IoU≥0.5 去重，最后回全图复核 overlay。

| 规则 | 内容 | 依据 |
| --- | --- | --- |
| R1 | 顶栏用右边缘定位，不按文字长度外推 | 用户改 r006：x 偏移 +393~+586px |
| R2 | 列表区逐项，含 39×39 小图标 | 用户补 r006 左栏 4 个对象 |
| R3 | 详情面板/大区整块框，面板内可见行仍单独成框 | 用户补 r006 详情面板 |
| R4 | 四边贴边小件必扫（y>1300、x>2200、四角） | r003 四角三个控件 |
| R5 | 宽度按可见皮肤收；比可见边界宽 78px 以上算错 | 用户改 r006 按钮宽 78~154px |
| R6 | 左侧图标栏是竖向整栏，栏内每图标单独成框 | 用户补 r003 左栏 |
| R8 | 行位置按可见皮肤左右沿量，不按文字起点/长度推 | r003 信息卡统一右偏 63–78px |
| R9 | 竖直错位致命：先判这行属于哪个分区，再量 y | r003 出现 dy=-1010 |

- 验收门槛：`audit_truth.py` 未覆盖文本 < 3；overlay 必须人眼看过；覆盖复核。
- 每帧 `_provenance.rules_applied` 逐条写「这条规则用在哪、依据什么读数」；没适用写「已扫，无对象」。

## 正文采集（gui-text-collect）

七步：查旧产物 → 只读看界面 → 定裁窗（宁宽勿窄）→ 单屏完整性判定 → 行框提取 → 双通道互证 + 像素裁定 → 组装。

- 裁窗右缘放到文字列实测右缘 +50px 以上；`ys-text` 报 `裁窗截断嫌疑 N 处` 必须扩窗重跑。
- 先做一次探针滚动判断是否真的需要滚动；帧间 md5 差异可能来自背景动画。
- 本地 OCR 系统性缺陷：吞/并破折号、行尾标点偶丢；用第二通道 + 像素裁定。
- 行框 `bbox` 是帧坐标（已加回偏移）；段落按行级原文组装，修正登记与 README 一并落盘。

## 常见失败形态（先判读数还是没接上）

| 症状 | 判据 |
| --- | --- |
| 「恒定值 / 空列表」 | 判据是否只写在两条路径之一、结果是否真的透出、条件回退是否被单个假阳性短路 |
| 服务活着但没产帧 | 看 `state.seq` 是否在涨、`last_err` 是否空、守护 stdout 是否有 `stage=grab` |
| 滚动没动 | 回执 `frame_diff` / `moved_confirmed`；`--no-verify` 只注入、不回答动没动 |
| 点了没反应 | 先等 `settled.same_as_prev=true` 再点击；布局漂移时首读 bbox 会点错 |
| ESC 不开菜单 | 先读 free_text；有对话框时 ESC 先关对话，别连续空按 |
| 判态模棱两可 | 面板级状态词 + `PRECEDENCE` 消歧；并列仍 `AMBIGUOUS`，不猜 |
| 列表点错对象 | 坐标不稳定：点前 OCR 断言目标名，点后读确认框原文并同对象读回 |
| 长任务被切断 | 屏凭据与会话续期两层都续；每页增量落盘、槽到期不影响已采数据 |

## 验收断言

- 标注：audit 未覆盖 < 3、overlay 人眼复核、四角/列表/面板无成片漏。
- 状态机：`state` + `evidence[].predicates[]` 可复算；`degraded` 为空或已处理；动作后有独立复验。
- 文本：裁窗无截断告警、双通道分歧已裁定、每条有来源帧号。

## 宿主不可用时怎么办

| 本地可做 | 必须宿主/桌面 |
| --- | --- |
| 方法论、状态包 schema 设计、标注规则复核（离线帧） | `worldsvc.py`、`ys-capture`、`ys-text`、`ys-gui-slot`、`audit_truth.py`、真机取帧 |

- 本套件没有 GUI 模块；缺宿主时不要伪造 `state`/`evidence`。
- 报告写「未接入真机 GUI 工具链」，不要用截图目测冒充模块判据。

## 已知限制

- 桌面环境变化可能让 GUI 注入链整体静默失效（先查焦点/窗口，别先改脚本）。
- 屏幕占用是共享契约：无凭据时槽拒绝执行；失败/超时一律切回默认屏。
- OCR 只是文本通道，不是「读界面」；图标/遮挡/同行关系只在图里。

## 来源

- 宿主：`gui-world-state`（三动词与判断三问）、`gui-state-machine`（状态包/四件套/两条铁律）、
  `gui-annotation`（切块法 + R1–R10）、`gui-text-collect`（七步 + 双通道）@ 93957ae5。
- 套件：无对应模块（本文只吸收方法与判据）。

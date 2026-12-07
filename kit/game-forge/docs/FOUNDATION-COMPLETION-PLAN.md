# 基础建设全量完成计划（Foundation Completion Plan）

> 版本：v1（2026-12-07）
> 依据：用户 2026-12-07 拍板「把基础建设全部好了再继续」+ [ADR-0014](../project/decisions/ADR-0014-foundation-first.md)
> 执行方式：新会话 = 执行 Lead；本计划是唯一进度轴；游戏内容（象棋等）在本计划 §6 退出条件满足前一律不写。
> 参照标准：此前「全量官方 Lua API」的逐条矩阵做法——每条能力有 case、断言、负例、真机/模拟器证据、可复跑命令；不接受 documented-only 当完成。

## 1. 完成定义（DoD）

一项基础能力只有同时满足以下六项，才能从 candidate 升为 verified：

1. **能力条目**：`id`、名称、宿主侧/客户端侧、依赖、边界；
2. **正向用例**：输入、步骤、期望、断言（可执行）；
3. **负例**：违反时 gate 必须红，且能演示一次红；
4. **证据**：P（截图/日志）、S（结构回读）、Q（质量读数）、D（真机/编辑器）至少各一条匹配证据；
5. **可复跑命令**：命令 + exit code + 原始输出 + host commit + 日期；
6. **用户证据槽**：玩家可见项必须有 U 证据（截图/试玩/差分/签字），或用户批准的显式降级。

矩阵行格式（写入 `experience/foundation/FOUNDATION-MATRIX.json`，待 F7 实现）：

```json
{
  "id": "ui.control-tree-landing",
  "capability": "客户端控件树落地",
  "case": "blueprint 10 控件 → apply → container discover",
  "expected": "子控件数 = 10；visible/size/text 回读一致",
  "negative": "缺 f503 时 container 子控件追加必须报错而不是静默成功",
  "command": "node scripts/foundation/verify-ui.mjs --case control-tree",
  "evidence": { "P": "shots/ui-tree.png", "S": "readback/ui-tree.json", "Q": "report/ui-tree.txt", "D": "user-evidence/U-L2-01/" },
  "hostCommit": "93957ae5",
  "status": "verified"
}
```

## 2. 难度阶梯（默认从易到难；依赖优先）

| 级 | 任务卡 | 难度 | 范围 | 退出证据 | 用户参与 |
| --- | --- | --- | --- | --- | --- |
| **L0 感知底座** | T-20261207-06 | 中 | 模拟器适配器、playScreenshot/playGet、textLayout/越界/遮挡、感知门禁 + 负例、设备日志解析 | 1 张可读 PNG + 客户端日志 + 布局审计 0 失败 + gate 负例 | 看一眼截图是否「能读」 |
| **L1 写入/回读底座** | T-20261207-07 | 中 | 地图 create/init/resync、结构体 create/list、信号 4 定义、变量 create/list、编译产物命名 | 地图 mapId + Save/Temp sha + 回读 JSON；结构体/信号/变量回读；`.gia/game.json` 契约 | 打开编辑器确认地图在列表里 |
| **L2 运行时底座** | T-20261207-08（UI/Lua）+ T-20261207-09（图/编译/注入/挂载）+ T-20261207-14（参考差分） | 高 | **tetris CLI 装配配方复刻**（container instantiate --system-donor / template clone --top-level / scripts register/mount / node-graph attach / Temp 同步）、控件树回读、Lua 三同步、f22、**参考差分**（见 ADR-0015 / [TETRIS-REFERENCE.md](./foundation/TETRIS-REFERENCE.md)） | 控件树回读一致；Lua external 字节 + mounts 成对；图存在/0 悬空/挂载行/f22；**参考差分三档：scene nodes ≥165、0 占位白块、交互日志命中**；U3 用户差分 | 真机看 UI、点按钮、看日志；U3 并排差分判可接受度 |
| **L3 状态/体验底座** | T-20261207-10（存档/日期）+ T-20261207-11（资产/音频） | 很高 | 自定义结构体存档/恢复、每日日期、BGM 597、音效/图片映射、手机+PC | 写→退出→重进→读回；声音/图片真机；双端截图 | 存档恢复试玩 + 3–5 分钟试玩 + 差分 |
| **L4 生产线固化/全量验收** | T-20261207-12（一条龙）+ T-20261207-13（全量验收） | 中高 | init --brief、build/sim/plan/apply/verify、模板/技能/插件、11 项 verified、证据包 | 一条命令全链；11 项 verified；假绿 0；用户签字 | 最终验收 |

规则：依赖优先于难度；同依赖内按 L0→L4。若用户要求先攻最难项，只改依赖，不降 DoD。

### 2.1 L2 完成状态（2026-12-07，工程侧绿；用户证据待回收）

- **一条命令**：`npm run foundation:l2 -- --keep --record experience/foundation/l2` → **exit 0 / 0 闸门红**（ui 224s → logic 74s → ref 6.5s）。
- **合并证据**：`experience/foundation/l2/L2-EVIDENCE.json`（ui/logic/ref 三段 + cleanup），段证据 `l2/ui/evidence.json`、`L2-LOGIC-EVIDENCE.json`、`L2-REF-EVIDENCE.json`。
- 读数：临时图 1073741881（`GF-F2-UI-20261207-140508`）· 可创建控件 **201/201** · 模板 **3** · 服务端图 **1073741826/1073741827**（各 2 节点）挂 `target=1094713345 kind=entity` · Lua 三同步同源 · Save/Temp `f8bb6c89…` · 渲染 **203 nodes / 4,333 色 / 纯白 0.0000% / fits 40/40** · 负例 **11/11 真红**。
- 参考差分三档：结构（≥165）/ 渲染（≥2,369 色、0 白块、fits 全绿）/ 交互（真注入 pointer+key+click → `[qax] signal send` 命中）全 PASS；U3 并排图 `experience/foundation/l2/side-by-side.png`。
- **未完成（等用户）**：U-L2-01 编辑器可见性 + 试玩 + `--scan-f22 --marker qax-l2-logic-20261207-140852`（f22 = pending-user，工程侧不伪造）。
- 契约与边界：[L2-CONTRACT.md](./foundation/L2-CONTRACT.md)（§1.1b sim-only 声明、§1.2b P3 两条实测更正、§3.3 交叉口径）；新债 D-025…D-028。

## 3. 全量清单（起点 = P0-05 矩阵，11 项全 candidate）

| # | 基础能力 | P0 现状 | 缺什么 | 承接 |
| --- | --- | --- | --- | --- |
| 1 | 模拟器（save/playStart/PNG/日志） | candidate：模拟器本体可用，无适配器 | blueprint/Lua→save；save 重开；playScreenshot/playGet；日志断言 | F0 |
| 2 | 布局审计（textLayout/越界/遮挡） | candidate：只有 validate TEXTBOX_FIT | 出图后自动审计；负例（低框高/越界/遮挡） | F0 |
| 3 | 地图（create/init/resync/回读） | candidate：历史 L1 有，默认图已消失 | 本轮写路径复跑；Save/Temp sha；编辑器可见 U 证据 | F1 |
| 4 | 结构体（create/list） | candidate：L1_Struct 创建+回读一次 | 类型/长度/数量上限；读回；与存档边界 | F1/F4 |
| 5 | 信号（4 定义/register/回读） | candidate：1852 历史 signals=3 | 注册写路径复跑；缺 client-script 负例 | F1 |
| 6 | 变量（create/list/回读） | candidate：历史临时图三变量 | 本轮复跑；类型/默认值/实体三项 gate | F1 |
| 7 | 编译（带 mapId 的 .gia/game.json） | candidate：手工编译成功，入口假绿/假红 | 修入口；产物命名契约；真实宿主 E2E 默认跑 | F1/F3 |
| 8 | 注入（node-graphs/injectProject） | candidate：历史 L1 15/15，本轮禁跑 | Windows/WSL + 游戏目录；注入后图存在；f22 | F3 |
| 9 | 挂载（mounts attach） | candidate：历史 evidence，本轮禁跑 | 挂载行回读；0 悬空；负例 | F3 |
| 10 | UI 落地（容器/控件树/回读） | candidate：GIA CLI 导入未实现；**直写 .gil / CLI 装配路径已实测可用（2026-12-05 lua 会话），待纳入 L2 门禁**；裸 client-container 直接追加失败（f503 语义） | 按 [PATH-MATRIX](./foundation/PATH-MATRIX.md) 三条路径建门禁；子控件数一致；真机可见；参考差分达标 | F2 |
| 11 | Lua（三同步/register/mount） | candidate：历史 external 6063B | inline/external/Temp 一致；热更/重注入边界 | F2 |
| 12 | 真机证据（f22/f23/截图/日志） | candidate：A6 截图待人工 | 日志解析器；逐功能证据槽；用户验收 | F0/F7 |
| 13 | 存档/恢复（自定义结构体） | **未入 P0 矩阵**：只有 structs create | 客户端不可存档→服务端图桥；写/读/退出重进；上限 | F4 |
| 14 | 每日日期来源 | **未入 P0 矩阵**：只有待确认项 | 客户端/服务器/对局种子；可复现；防改 | F4 |
| 15 | 资源运行时 id 映射 | **未入 P0 矩阵**：verified=false | sound/effect/bgm 真机播放/回读 | F5 |
| 16 | 音频 BGM 597 | 历史真机证据 | 本轮复跑；关卡音乐列表非空；索引=bgm 资产 id | F5 |
| 17 | 图片/GIA 导入运行时 | 历史编辑器导入 41 控件 | 本轮导入+游戏内可见；非幂等处理 | F5 |
| 18 | 手机 + PC 双端 | 历史 FN-026 只有教训 | 当前 build 双端截图/点击/字号 | L3 |
| 19 | 生产线一条龙 | P0-05 未覆盖；任务书 P5 未做 | init --brief；build/sim/plan/apply/verify；每步证据 | F6 |
| 20 | 全量验收/证据包 | P0 只做定义 | foundation:verify；11 项 verified；假绿 0；用户签字 | F7 |

## 4. 用户参与协议（最小化你的操作）

你的角色：**试玩、差分、截图、决策**。工程侧必须先给「操作路径 / 期望现象 / 失败判据 / 证据槽」，你不需要教命令。

| 编号 | 你做什么 | 我给你什么 | 产物落盘 |
| --- | --- | --- | --- |
| U1 真机截图 | 打开指定地图/界面，截一张全屏；发现问题再截一张 | 操作步骤、期望画面、失败判据、地图 id | `experience/foundation/user-evidence/<id>/shots/` |
| U2 试玩 | 按脚本玩 3–5 分钟，给原话 + 评分（0–100） | 试玩脚本、功能清单、评分表 | `.../playtest/` |
| U3 差分 | 给期望/实际两张图或日志差异 | 差分命令、PSNR/像素矩形、差异清单 | `.../diff/` |
| U4 决策 | 对质量/降级项回复「按建议/改成 X」 | 默认值、影响、可选路径 | `project/decisions/` + state |

节奏：L0 后 1 次截图；L1 后 1 次编辑器截图；L2 后 1 次 UI/点击截图+日志；L3 后 1 次存档恢复 + 1 次 3–5 分钟试玩；L4 最终验收。每次不超过 10 分钟；如果失败，按失败判据告诉我「第几步、看到什么」，不需要分析原因。

用户证据与工程证据同等重要：没有 U 证据的玩家可见能力只能标 candidate；U 证据不能替代可复跑命令。

## 5. 执行顺序（新会话按此开工）

1. **准备**（已完成于 2026-12-07）：ADR-0014、本计划、8 张任务卡、用户证据模板。
2. **L0**（T-20261207-06）：先做感知底座；否则后面所有「绿」都不可信。
3. **L1**（T-20261207-07）：写路径 + 回读；地图/结构体/信号/变量/编译契约。
4. **L2**（T-20261207-08 + T-20261207-09）：UI/Lua 与 图/注入/挂载；先跑通最小 UI + 一张服务端图。
5. **L3**（T-20261207-10 + T-20261207-11）：存档/日期、资产/音频/双端；开始需要用户 U 证据。
6. **L4**（T-20261207-12 + T-20261207-13）：一条龙 + 全量验收；用户签字后才回到游戏内容。

每级结束：更新 `experience/foundation/` 证据、能力矩阵、经验账本、HANDOFF；未过门禁不得进下一级。

## 6. 退出条件（硬门禁）

1. 20 项清单全部 verified（或经用户批准的显式降级）；
2. 11 项 P0 能力矩阵全部升级，0 candidate；
3. 每个 gate 至少一条负例且可复现；假绿 0；
4. `npm run foundation:verify` 一条命令产出完整报告（命令/日志/截图/回读/用户证据索引）；
5. 证据包完整、P0/P1 缺陷 0；
6. 用户确认「基础建设完成，可以进入游戏内容」；
7. 降级必须用户批准并写入 debt + 账本，不静默替换。

**在 §6 全部满足前，不写任何象棋/游戏内容代码。**

## 7. 与任务书映射

| 任务书 | 本计划 |
| --- | --- |
| P1 感知闭环 | L0 |
| P2 落地闭环 | L1 + L2 |
| P3 逻辑闭环 | L2 + L3（图/编译/注入/挂载） |
| P4 美术与品质（基础部分） | L2/L3 的 UI/资产/音效/双端 |
| P5 生产线与元套件 | L4 |
| P6 首作象棋 | §6 通过后才开始 |

## 8. 参考差分（ADR-0015，2026-12-07 用户质疑后新增）

- 参考作品：**tetris-win11（方块大战）** 只读参考；同一模拟器适配器渲染读数 329 nodes/309 image/19 textbox/183KB PNG/174 日志。
- 差距事实：我们 demo 8 nodes/2 脚本/920 色；参考 4,737 色。原因=生产形态（客户端模板+Lua 运行时实例化+美术/控件密度），不是适配器。
- 纠偏：**GIA 导入 CLI 未实现（对 tetris 整合包也全 UNSUPPORTED），GIA 只作编辑器交付件；CLI 装配必须复刻 tetris deploy 配方**（container instantiate --system-donor / template clone --top-level / scripts register/mount / node-graph attach / Temp 同步）。
- L2 出口新增参考差分三档：结构（模板≥3、register/mount 成对、实例化后 nodes ≥ 参考 50%≈165）、渲染（0 占位白块、fits 全绿、distinctColors ≥ 参考 50%≈2,368）、交互（点击/按键日志命中）；U3 用户并排差分。
- 路径级事实（命令/参数/目标对象）：**[docs/foundation/PATH-MATRIX.md](./foundation/PATH-MATRIX.md)** —— GIA GUI 导入 / 直写 .gil / CLI 装配 / GIA CLI 导入（不可用）四条路径的状态与证据；P0-05 的「不支持」只对 GIA CLI 导入成立。
- 细节与复跑命令：[docs/foundation/TETRIS-REFERENCE.md](./foundation/TETRIS-REFERENCE.md)；任务卡 T-20261207-14。

## 9. 交接

- 新会话第一句：**「读 HANDOFF.md、AGENTS.md、docs/FOUNDATION-COMPLETION-PLAN.md，从 §5 继续」**
- 每次只拿一个任务卡 pack：`npm run forge -- task pack <id>`。
- 不要通读全仓；不要跳过 L0/L1（已入库）直接做 UI/存档；不要在基础建设期间写游戏内容。

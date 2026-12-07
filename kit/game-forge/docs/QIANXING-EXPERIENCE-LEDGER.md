# 千星经验账本 v0（Experience Ledger）

> 本文件由 `scripts/qianxing-p0.mjs --write` 从 `experience/p0/experience-ledger.json` 生成，不要手改。
> 口径：账本不是事故摘要，是「教训 → 落点 → 状态 → 验证」的可执行清单；P0/P1 不允许无任务的 docs-only。
> 依据：任务书 §7.2/§7.3；事故原文在 [QIANXING-FIELD-NOTES.md](./QIANXING-FIELD-NOTES.md)。

## 1. 盘点口径

| 项 | 实测 |
| --- | --- |
| 会话来源 | `~/.dsh/sessions` |
| 工作区 | 19 |
| 会话文件 | 177 |
| 可解码 | 177 |
| 解码失败 | 0 |
| 根会话 | 93 |
| 子代理会话 | 84 |
| 日期范围 | 2026-11-24 .. 2026-12-07 |
| 用户原话 | 583 条（user/message 记录 4288 条） |
| 工具调用 / 轮次 | 23901 / 567 |
| 关键会话 | 7 |
| 证据文件 | 64 个（json 40 / bak 13 / txt 3 / md 3 …） |
| 盘点脚本 | `scripts/qianxing-session-inventory.mjs` → `experience/p0/session-inventory.json` |

口径对账（旧文档 vs 实测）：

| 旧口径 | 值 | 说明 |
| --- | --- | --- |
| QIANXING-FIELD-NOTES / ADR-0012：17 个工作区 / 168 个会话 / 81 个根会话 | 全量实测 19 个工作区 / 177 个会话 / 93 个根会话；按本地日期 2026-12-06 截止为 17 个工作区 / 168 个会话（与 168 吻合），根会话按 header 口径为 88 | 旧口径是 2026-12-06 快照；2026-12-07 新增 9 个会话（qianxing-xiangqi 3 / meta-forge 2 / game-forge 4）与 2 个工作区，所以今天全量是 19 / 177。根会话 81 与 header 口径 88 的差异见下一行。 |
| 任务书 §7.1：307 个索引会话 / 174 个可解码 / 92 个根会话 | 磁盘实测 177 个 session.v4.jsonl.zstd，解码成功 177、失败 0；根会话 93、子代理会话 84 | 307 无法从 ~/.dsh/sessions 复现（这里只有 177 个会话文件，没有索引库）；174/92 与 12-07 新增会话前的快照接近（12-06 截止 168 / 88）。差异最可能是「索引」口径包含归档/旧格式/远端条目，或任务书写作时只统计了可读快照；不要把 307 当磁盘会话数。 |
| QIANXING-FIELD-NOTES：lua 34 / <host>/genshin-ts 45 / <sim> 17 / game-forge 12 / default-workspace 19 | 按 2026-12-06 截止实测：34（lua） / 45（<host>/genshin-ts） / 17（<sim>/h/genshin-ts） / 12（game-forge） / 19（default-workspace）；全量 game-forge 为 16 | 细分与 12-06 截止逐项一致；game-forge 的增量全部来自 12-07 的 4 个新会话（qianxing-xiangqi 与 meta-forge 是新工作区）。 |
| QIANXING-FIELD-NOTES / ADR-0012：2600 条原始用户消息 / 464 条去系统注入 / 81 个根会话 | 全量实测 user/message 记录 4288 条，其中 data.source.kind=user 的 583 条；仅根会话为 2842 / 493；2026-12-06 截止根会话为 2741 / 475 | 81 这个数只在「排除模型/qwen4-35B-A3B 工作区的 7 个根会话」后吻合：81 个根会话 / 2621 原始 / 461 genuine / 16 个工作区，与 2600/464 仅差 21/3。说明旧口径带相关性过滤，不是 header 全量统计。 |

## 2. 覆盖与状态

- 条目 37 条：P0 9 / P1 2 / P2 7 / P3 16 / P4 3
- 状态：machine 11 / docs-only 26 / missing 0
- P0/P1：共 11 条；machine 3 条；docs-only 但挂任务 8 条；未闭合 0 条
- 类别：ui 7 / lua 1 / signal 2 / asset 3 / graph 3 / process 15 / map 4 / gia 1 / device 1

## 3. 全量条目

| id | 事故 | 级别 | 类别 | 一句话 | 落点 | 状态 | 任务 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L-0001 | FN-001 | P3 | ui | 客户端 UI 容器与文本框在真机里完全不显示；日志无报错，active/visible/text 读数都是 ok。 | validateBlueprint TEXTBOX_FIT：框高 < 1.45×字号+4 → error | machine | - |
| L-0002 | FN-002 | P3 | ui | 动态图元（移动/反弹/全屏/旋转）都正常，静态 UI 控件（按钮/标签）不出现。 | P1-03 布局审计：visible/size/text 真机回读 | docs-only | P1-03 |
| L-0003 | FN-003 | P3 | ui | 按钮终于可点击且有悬浮态；但按钮没有可见形状的问题此前一直存在。 | P6-05 按钮点击巡检：每次点击产生状态变化或 actionLog | docs-only | P6-05 |
| L-0004 | FN-004 | P3 | lua | 同一份脚本，静态 UI 修好后弹跳动画停了；日志里 op=tick 计数为 0。 | P1-01 模拟器纵切：tick 计数 + Tween 完成回调断言 | docs-only | P1-01 |
| L-0005 | FN-005 | P3 | signal | 客户端用 bgm 资产 id 调 PlayAudio2D，静音；用户问 id 来源与曲名。 | P3-01 服务端图 597 路由检查（bgm 资产 id） | docs-only | P3-01 |
| L-0006 | FN-006 | P3 | asset | 服务端 597 收到了信号，仍然没声音；索引是 0..26 的列表下标。 | P2-03 资源引用校验：选型清单 + 目录命中 | docs-only | P2-03 |
| L-0007 | FN-007 | P3 | signal | 音乐切换方案又想走「编辑器差分/改图」；用户直接指出应走节点图信号。 | P3-01 方案评审检查：运行时状态切换优先信号/服务端图 | docs-only | P3-01 |
| L-0008 | FN-008 | P3 | graph | 播放器只支持手动点歌，没有自动下一首；用户追问架构。 | P3-01 播放器闭环图检查：信号→服务端图→计时器→下一事件 | docs-only | P3-01 |
| L-0009 | FN-009 | P3 | ui | 音乐列表显示的中文曲名与目录不一致；缺字时整行异常。 | P4-02 中文字形渲染核验（目标字体） | docs-only | P4-02 |
| L-0010 | FN-010 | P3 | process | 989 条 API 测试全绿，但真实场景（按钮/文本/音乐）连续出问题。 | P1-04 感知门禁：截图/录屏/日志优先于 ok=1 | docs-only | P1-04 |
| L-0011 | FN-011 | P4 | process | 用户要的是「用千星套件做千星里的象棋」，交付却变成了 examples/xiangqi 的浏览器 Canvas 象棋；顺序与载体都错了。 | CAPABILITY-CONTRACT §5 失败合同：禁止网页/Canvas 冒充千星；test/qianxing-p0.test.js 负例 | machine | - |
| L-0012 | FN-012 | P2 | process | 试玩时角色不动、按 E 无反应，被当成客户端控件/输入缺陷。 | P0-04 失败案例库：先落官方语义/日志证据再改代码 | docs-only | P0-04 |
| L-0013 | FN-013 | P2 | map | 新建地图后编辑器里看不到；我们以为要退出重进。 | plan.mjs sync 阶段 map.resync 必须是最后一步且有回读 | machine | - |
| L-0014 | FN-014 | P2 | gia | 生成的 .gia 直接导入编辑器不可见。 | P4-01 shapefit 导出目录 + 导入后回读核验 | docs-only | P4-01 |
| L-0015 | FN-015 | P2 | ui | 客户端控件三个 id（prefabIndex/runtime id/模板 id）混用，查了半天。 | Lua 静态门：GetClientUIControl 收 prefabIndex/GetParam/IDX 即报错 | machine | - |
| L-0016 | FN-016 | P2 | process | API 矩阵里部分用例失败，被误判为 API 不支持。 | API 用例前提能力：缺前提记 skip + coverage-gap 报告 | machine | - |
| L-0017 | FN-017 | P4 | process | 20+ 会话的千星经验散落在会话/技能/文档里，套件没有吸收。 | FN 字段/证据/统计/文档互锁门禁 | machine | - |
| L-0018 | FN-018 | P4 | process | 用户问套件进展，回答在讲 RFC 阶段，没回答「能力有没有变强/能不能做游戏」。 | P0-02 合同验收：先报现在能做什么与证据，再报过程 | docs-only | P0-02 |
| L-0019 | FN-019 | P3 | process | 用户一次报两个 UI 问题+一个播放问题，并给参考元件 GIA 让我们学习结构。 | P1-03 同屏全量巡检清单（不只修 N 个） | docs-only | P1-03 |
| L-0020 | FN-020 | P3 | device | 用户希望一次试玩覆盖多项修复，减少来回。 | P6-05 真机试玩前清单：路径/期望/失败判据 | docs-only | P6-05 |
| L-0021 | FN-021 | P3 | map | 改了 Lua 以外的内容（控件/资产/图）后只重载不重新注入，真机仍是旧界面。 | P2-03 部署说明标明 Lua 热更 vs 重注入/重载 | docs-only | P2-03 |
| L-0022 | FN-022 | P0 | map | 重建任务把内容写进了别人的生产地图 1073741834。 | plan 必须解析并回读地图目标；reuse 缺 mapId 阻断 | machine | - |
| L-0023 | FN-023 | P0 | map | 恢复旧版本后界面消失，连续三次失败；agent 先怪编辑器，还结束了编辑器进程。 | P2-01 回滚门禁：mapId/sha/备份路径先输出再恢复 | docs-only | P2-01 |
| L-0024 | FN-024 | P0 | process | 用户给了两个具体 bug，修复后没有自己出图检查，也没有同类问题清单。 | P1-04 每次修复交付前自检证据 + 同类清单 | docs-only | P1-04 |
| L-0025 | FN-025 | P0 | asset | 用户给了完整素材与状态图，实现却用近似图形；状态变化缺失。 | P4-04 素材对照表：用户给的素材 → 用在哪 | docs-only | P4-04 |
| L-0026 | FN-026 | P0 | ui | 移动端布局重叠；按钮点击后变长；PC 正常。 | P4-02 手机+PC 双端截图；按钮点击前后尺寸不变 | docs-only | P4-02 |
| L-0027 | FN-027 | P0 | graph | 同一成就反复触发/弹出。 | P3-01 成就触发幂等键 + 已解锁判断 | docs-only | P3-01 |
| L-0028 | FN-028 | P0 | asset | 修进度条把拟合/配色弄坏；圆环发灰。 | P4-04 视觉改动同场景前后对比 + ARGB 校验 | docs-only | P4-04 |
| L-0029 | FN-029 | P3 | ui | 全屏图元/背景没有覆盖整屏，边缘留黑。 | P4-02 全屏类控件 16:9 + 手机比例各一张，四边无黑边 | docs-only | P4-02 |
| L-0030 | FN-030 | P2 | graph | 节点图注入了但试玩没有任何日志。 | plan 挂载目标缺失阻断 GRAPH_ID_REQUIRED/ENTITY_NOT_BOUND | machine | - |
| L-0031 | FN-031 | P2 | process | 功能看起来都有，但用户实际只测到 1%；测试覆盖率无法证明。 | 能力账本发布口径：已验证/仅文档两个数，T3=0 不得称玩家可玩 | machine | - |
| L-0032 | FN-032 | P1 | process | 套件如果只是治理层，就回答不了「凭什么比原组合强一个层级」。 | P5-01 一句话 init：新项目按技能 1 个会话产出可玩纵切 | docs-only | P5-01 |
| L-0033 | FN-033 | P1 | process | 交接文档信息密度低，下一会话无法直接开工。 | handoff --check + 新会话 task pack 可开工 | machine | - |
| L-0034 | FN-034 | P0 | process | 技能每次复盘都追加内容，越来越长，模型反而抓不住重点。 | scripts/check.mjs 技能行数上限 + 结构校验 | machine | - |
| L-0035 | FN-035 | P3 | process | 一次测试里三张图/多个控件混在一起，用户不知道看哪个；该出现的标签/按钮没出现。 | P1-03 真机测试前场景/看什么/期望清单 + 分组命名 | docs-only | P1-03 |
| L-0036 | FN-036 | P0 | process | 重建时写了只对当前项目有用的脚本，而不是改进通用技能。 | P0-01 复发计数入经验账本；同类第二次先改套件 | docs-only | P0-01 |
| L-0037 | FN-037 | P3 | process | 遇到全屏/UI 问题重新发明方案，没先查已有技能。 | P0-01 账本覆盖门禁 + 症状索引技能路由 | docs-only | P0-01 |

## 4. P0/P1 明细

### L-0022 · FN-022 · P0 · 重建任务把内容写进了别人的生产地图 1073741834。

- 现象：重建任务把内容写进了别人的生产地图 1073741834。
- 根因：没有「地图归属」概念：只要有 mapId 就写；新项目没有先建自己的图。
- 修复：新任务先 maps:create 自己的图；生产图只许 list/inspect；写前核对 mapId 归属。
- 落点：plan 必须解析并回读地图目标；reuse 缺 mapId 阻断
- 状态：machine
- 验证：node --test test/qianxing-plan.test.js
- 证据：`qianxing/plan.mjs` · `qianxing/apply.mjs` · `skill/qianxing-forge/references/bootstrap.md` · `test/qianxing-plan.test.js`

### L-0023 · FN-023 · P0 · 恢复旧版本后界面消失，连续三次失败；agent 先怪编辑器，还结束了编辑器进程。

- 现象：恢复旧版本后界面消失，连续三次失败；agent 先怪编辑器，还结束了编辑器进程。
- 根因：恢复前没有核对版本/地图 id/sha/备份；失败后没有先证明地图状态，而是甩锅并强杀进程。
- 修复：恢复前核对 mapId + .gil sha + 备份时间；用确认版本恢复；不杀编辑器；恢复后先回读再让人试玩。
- 落点：P2-01 回滚门禁：mapId/sha/备份路径先输出再恢复
- 状态：docs-only · 任务 P2-01
- 验证：P2-01 地图
- 证据：`qianxing/apply.mjs` · `skill/qianxing-forge/references/gil-ops.md`

### L-0024 · FN-024 · P0 · 用户给了两个具体 bug，修复后没有自己出图检查，也没有同类问题清单。

- 现象：用户给了两个具体 bug，修复后没有自己出图检查，也没有同类问题清单。
- 根因：把「改完代码」当交付；缺少自检截图与同类问题巡检。
- 修复：修复后自己先出图/看日志；同类问题一次巡检；再请用户试玩。
- 落点：P1-04 每次修复交付前自检证据 + 同类清单
- 状态：docs-only · 任务 P1-04
- 验证：P1-04 感知门禁
- 证据：`skill/qianxing-forge/references/playtest.md`

### L-0025 · FN-025 · P0 · 用户给了完整素材与状态图，实现却用近似图形；状态变化缺失。

- 现象：用户给了完整素材与状态图，实现却用近似图形；状态变化缺失。
- 根因：没有把「用户提供的素材」当契约；图元拟合被当成随便画。
- 修复：素材全部入库并逐状态实现；拟合只用于没有素材的图；对比图逐张核验。
- 落点：P4-04 素材对照表：用户给的素材 → 用在哪
- 状态：docs-only · 任务 P4-04
- 验证：P4-04 品质审计
- 证据：`docs/QIANXING-ASSETS.md` · `skill/qianxing-forge/references/image.md`

### L-0026 · FN-026 · P0 · 移动端布局重叠；按钮点击后变长；PC 正常。

- 现象：移动端布局重叠；按钮点击后变长；PC 正常。
- 根因：只按 PC 布局验收；点击态改动了尺寸/锚点，移动端缩放后放大。
- 修复：手机+PC 双端逐屏出图；点击态只改颜色/位移，不改变尺寸；重叠用层级/热区检查。
- 落点：P4-02 手机+PC 双端截图；按钮点击前后尺寸不变
- 状态：docs-only · 任务 P4-02
- 验证：P4-02 UI 设计系统
- 证据：`skill/qianxing-forge/references/playtest.md`

### L-0027 · FN-027 · P0 · 同一成就反复触发/弹出。

- 现象：同一成就反复触发/弹出。
- 根因：触发条件没有幂等键/一次性标记；每次满足条件都重新发奖。
- 修复：成就用唯一 id + 一次性状态；触发前查已解锁；跨局持久化。
- 落点：P3-01 成就触发幂等键 + 已解锁判断
- 状态：docs-only · 任务 P3-01
- 验证：P3-01 服务端图
- 证据：`qianxing/knowledge/capabilities.json`

### L-0028 · FN-028 · P0 · 修进度条把拟合/配色弄坏；圆环发灰。

- 现象：修进度条把拟合/配色弄坏；圆环发灰。
- 根因：改动没有同场景前后对照；颜色写成 0xRRGGBBAA 而管线要 0xAARRGGBB，alpha 落到末字节导致 25% 透明。
- 修复：同场景修前/修后各一张图；颜色统一 ARGB；拟合与进度条分开回归。
- 落点：P4-04 视觉改动同场景前后对比 + ARGB 校验
- 状态：docs-only · 任务 P4-04
- 验证：P4-04 品质审计
- 证据：`docs/QIANXING-CLIENT-API.md` · `skill/qianxing-forge/references/lua-ui.md`

### L-0032 · FN-032 · P1 · 套件如果只是治理层，就回答不了「凭什么比原组合强一个层级」。

- 现象：套件如果只是治理层，就回答不了「凭什么比原组合强一个层级」。
- 根因：经验留在会话里，没有固化成模板/判据/资产/技能。
- 修复：吸收宿主能力与技能 → 套件模板/参考/账本；L2 游戏作为验收。
- 落点：P5-01 一句话 init：新项目按技能 1 个会话产出可玩纵切
- 状态：docs-only · 任务 P5-01
- 验证：P5-01 一句话 init
- 证据：`project/decisions/ADR-0010-host-absorb-single-entry.md` · `qianxing/knowledge/host-migration.json`

### L-0033 · FN-033 · P1 · 交接文档信息密度低，下一会话无法直接开工。

- 现象：交接文档信息密度低，下一会话无法直接开工。
- 根因：把 HANDOFF 当摘要，没写决策/证据/下一步/未验证。
- 修复：HANDOFF 由数据生成：阶段/目标/下一步/风险/健康/证据；交接前 --check。
- 落点：handoff --check + 新会话 task pack 可开工
- 状态：machine
- 验证：node --test test/lab-handoff.test.js
- 证据：`HANDOFF.md` · `docs/LAB_OS.md` · `lib/lab/handoff.mjs` · `test/lab-handoff.test.js`

### L-0034 · FN-034 · P0 · 技能每次复盘都追加内容，越来越长，模型反而抓不住重点。

- 现象：技能每次复盘都追加内容，越来越长，模型反而抓不住重点。
- 根因：把复盘当 append；没有分层/索引/裁剪。
- 修复：技能拆成路由 + 参考；只保留判据与入口，细节进 references；定期裁剪。
- 落点：scripts/check.mjs 技能行数上限 + 结构校验
- 状态：machine
- 验证：npm run check
- 证据：`skill/qianxing-forge/SKILL.md` · `scripts/check.mjs`

### L-0036 · FN-036 · P0 · 重建时写了只对当前项目有用的脚本，而不是改进通用技能。

- 现象：重建时写了只对当前项目有用的脚本，而不是改进通用技能。
- 根因：把一次性交付放在可复用能力之前。
- 修复：先改技能/模板，再用它做项目；项目只做配置与内容。
- 落点：P0-01 复发计数入经验账本；同类第二次先改套件
- 状态：docs-only · 任务 P0-01
- 验证：P0-01 经验账本 v0
- 证据：`skill/qianxing-forge/SKILL.md` · `skill/game-forge/SKILL.md`

## 5. 关键会话

| 短 id | 完整 id | 日期 | 用户在要什么 | 产出/教训 |
| --- | --- | --- | --- | --- |
| 02c03b11 | session-02c03b11-3d89-435a-8e99-8a03ee4bc0ab | 2026-12-06 | 回顾 lua 研究，把 meta-forge 变成千星游戏开发套件，怎么做？ | 确认套件使命与吸收/接入主线；形成 R-20261206-05 与 ADR-0010。 |
| a6f438c3 | session-a6f438c3-179f-47d0-aac1-9a35ef5de188 | 2026-12-06 | 从 §2 继续 P0 合流；建团队并派 T-20261206-01/02/03。 | 建立 feat/qianxing-suite 合流线与写域隔离，P0 合流交付。 |
| 8fc631e9 | session-8fc631e9-86ea-4130-aa25-8504316b4904 | 2026-12-06 | 先完成千星套件并接入，再用千星套件开发中国象棋；不是普通象棋开发。 | agent 先做了普通象棋/跑题，用户要求还原并补提示词；形成 FN-011「先网页再接入直接拒绝」红线。 |
| efce3e9e | session-efce3e9e-379e-4cac-a357-a1d75715b11f | 2026-12-06 | A 套件正式化并接入；B 再用套件做 2D 千星象棋；顺序不可反。 | 确立阶段 A/B 与 only-suite 验证；套件吸收/接入交付 v0.8.0。 |
| a6e48100 | session-a6e48100-4902-4e68-b480-f9c79b1433c7 | 2026-12-06 | 开始首个千星游戏开发，token 不限，时间 40 分钟，第一版优先保证质量。 | 189 控件 demo：0 节点图/0 prefabIndex/无地图/无真机证据，validate --gate 仍绿；用户实测不及格（FC-04）。 |
| 0ac1bb57 | session-0ac1bb57-9cf8-4234-8c43-894d6fe21a20 | 2026-12-05 | 继续真机 UI/Lua：图元已动但静态 UI 不显示；按日志/内容/注入顺序排查。 | 定位文本框框高、按钮无视觉、OnUpdate 不跑等根因，落成 FN-001/002/003/004。 |
| 3eec5427 | session-3eec5427-ccf6-4f76-9227-cd7ddbddcac0 | 2026-12-05 | 按 tetris handoff 从真机/模拟器纵切开始，保留风格，不改现有 lua 模块。 | 模拟器出图/日志与 lua 线真机修复的前序证据；后续固化到 shapefit runtime 与套件。 |

## 6. 维护

- 新增事故：先落 `qianxing/knowledge/field-notes.json`，再在账本补条目（source.ref 必须对应）；
- P0/P1 条目必须 machine 或 docs-only + taskId；禁止只写「已记录」；
- 复发：同一根因第二次出现，先升级 gate/test/模板，再改项目；
- 校验：`node scripts/qianxing-p0.mjs --check`（含文档互锁；test/qianxing-p0.test.js 含负例）。

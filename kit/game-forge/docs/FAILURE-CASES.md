# 千星失败案例库（FAILURE-CASES）

> 本文件由 `scripts/qianxing-p0.mjs --write` 从 `experience/p0/failure-cases.json` 生成，不要手改。
> 用途：新会话开工前对照；每个案例必须能指到证据、当前防线和剩余缺口。
> 依据：任务书 §2（上一版失败复盘）、§7（经验资产化）。

## 1. 分类

| 类别 | 定义 |
| --- | --- |
| 目标替换（`target-replacement`） | 把手段指标（层数/测试数/矩阵条数/文档数）当成玩家价值。 |
| 自证假绿（`false-green`） | 用结构/单测/替代验证证明「能用」，没有真地图/真 UI/真 Lua/真截图。 |
| 经验仅文档（`docs-only-experience`） | 教训停在 README/会话/事故库，没有变成默认执行链。 |
| demo 首作（`demo-first-work`） | 首作只做到可演示，不满足内容完整/精致/真机可玩。 |
| 反馈挖掘不全（`feedback-incomplete`） | 会话/事故只吸收了一部分，发展线缺失，下一会话读不到。 |
| 顺序/载体跑偏（`sequence-violation`） | 不先完成套件接入就写游戏，或先用网页/Canvas 做一版再补千星；被用户当场判跑题。 |

## 2. 案例

### FC-01 · 套件正式化全绿，却回答不了「能不能做出真游戏」

- 类别：target-replacement
- 发生了什么：阶段 A 把成功定义成 RFC 的 P0–P4、测试数、边界数、知识条数、吸收矩阵条数；npm test 649 条全绿、边界 0 违规、知识 13/13，但首个千星纵切仍只有装配日志，没有可玩循环。
- 根因：进度单位被设成「层」而不是「带证据的垂直切片」；验收允许用结构与单测替代玩家价值。
- 教训：任何阶段的完成标准必须包含玩家可观察结果；结构通过只算工程轨。
- 当前防线：CAPABILITY-CONTRACT §3/§6 把输出、双轨验收、假绿门禁写成合同；QUALITY-BAR 把 TTF/TTM/真机覆盖率/假绿率变成指标；FAILURE-CASES 固定复盘。（process）
- 防线边界：合同与质量基准只定义门槛；真正的游戏层假绿门禁在 P1-04/P6-05，当前未实现。
- 剩余缺口：P1-04 感知门禁 + P6-05 真机/试玩验收；在此之前「套件能产出精致游戏」只能标 candidate。
- 证据：`docs/QIANXING-AGI-SUITE-TASKBOOK.md` · `project/feedback/F-20261204-04.json` · `docs/QIANXING-SUITE.md` · `qianxing/knowledge/capability-ledger.json`
- 关键会话：02c03b11
- 任务：P0-02

### FC-02 · validate --gate 全绿：0 节点图、0 显式 prefabIndex、无地图、无信号变量也能过

- 类别：false-green
- 发生了什么：首作 40 分钟产出 189 控件，但 0 节点图、0 显式 prefabIndex、无地图、无信号/变量、无模拟器/真机证据；validate --gate 仍通过，用户实测不及格。A6 的「替代验证/以上全绿」同样允许用结构、单测、文档、fake host 证明套件能用。
- 根因：门禁只验蓝图结构，不验真实产物；把 API 返回值/结构检查当成玩家感知（ok=1、handle≠0、alive=true 都不等于看见/听见/点得动）。
- 教训：门禁必须穿过真实游戏：模拟器 save/PNG、真地图、UI 回读、Lua external、信号/变量、图注入、f22。
- 当前防线：P0 门禁强制经验账本/合同/质量基准/能力矩阵互锁；假绿案例必须映射到 gate；证据包要求地图 id/sha、回读、截图、日志。（gate）
- 防线边界：当前 gate 只能拦住「P0 交付物缺失/自相矛盾」，拦不住「游戏本身没跑起来」；后者要 P1-04 的截图/日志门禁。
- 剩余缺口：P1-04 缺图/缺日志/文本不可见即红；P2/P3 的回读门禁；P6-05 真机逐功能证据。
- 证据：`docs/QIANXING-AGI-SUITE-TASKBOOK.md` · `project/feedback/F-20261206-01.json` · `project/feedback/F-20261204-05.json` · `qianxing/verify/checklist.mjs` · `test/qianxing-verify.test.js` · `docs/EXPERIENCE-ACCEPTANCE.md`
- 关键会话：a6e48100 · a6f438c3
- 门禁：`test/qianxing-p0.test.js`
- 任务：P1-04

### FC-03 · 一年教训留在会话/README/事故库，没有变成默认执行链

- 类别：docs-only-experience
- 发生了什么：模拟器出图/日志、GIA/import、地图创建、信号/变量、脚本三同步、服务端图 597、真机 f22/f23、文本框框高、按钮无 image、同级绘制顺序、resync 可见性等经验都在文档里；但 build 不产模拟器 save/GIA，plan 的 UI 走 client-container 缺 f503，verify 是 STAGE_DEFERRED，generate/plan/apply 不调用 shapefit/sim/playtest。
- 根因：经验被当成「写下来」而非「机器化」；没有 gate/模板/测试的教训被视为已吸收。
- 教训：P0/P1 教训不允许 docs-only；每条必须有 gate/test/模板，或明确未落地 + 任务 id。
- 当前防线：经验账本 37 条逐条给 status/target/landing/verification；P0/P1 11 条全部 machine 或挂任务 id；CAPABILITY-CONTRACT G-10 把这条写成合同。（gate）
- 防线边界：账本 status=machine 只证明「有门禁」，不证明门禁拦得住真问题；负例与真实复发仍要回归。
- 剩余缺口：26 条 P2–P4 教训仍是 docs-only（已挂任务）；P0/P1 的 8 条 docs-only 任务需在 P1/P2/P3 轮次关闭。
- 证据：`docs/QIANXING-AGI-SUITE-TASKBOOK.md` · `qianxing/knowledge/field-notes.json` · `qianxing/knowledge/capability-ledger.json` · `docs/QIANXING-FIELD-NOTES.md`
- 关键会话：efce3e9e
- 门禁：`scripts/qianxing-p0.mjs`
- 任务：P0-01

### FC-04 · 40 分钟首作：189 控件、0 节点图、无地图，被当成「完成」

- 类别：demo-first-work
- 发生了什么：首作在 40 分钟内产出 189 个控件，但没有地图、没有节点图、按钮无文字、棋盘无底图、Lua 未挂载；validate --gate 仍通过。用户实测后判定不及格，并指出「那不是还没原版厉害」。
- 根因：把「能生成」当成「能玩」；没有在真实地图/真机上走一遍，也没有逐功能证据。
- 教训：首作必须按完整生产线走：模拟器纵切 → GIA/图元 → 地图 → UI/Lua → 信号/变量 → 图/编译/注入/挂载 → 内容/系统 → 真机证据。
- 当前防线：PRODUCTION-LINE 的 12 阶段与 P/S/Q/D 门禁（任务书 §6）；CAPABILITY-CONTRACT §2 要求四件套交付；QUALITY-BAR 的 X-* 维度。（process）
- 防线边界：12 阶段当前仍是文档定义，命令链的一体化在 P5-02；P0 只定义，未实现。
- 剩余缺口：P5-02 一条龙命令 + P6 首作；在此之前 demo 只能作为探针，不能作为交付。
- 证据：`docs/QIANXING-AGI-SUITE-TASKBOOK.md` · `docs/QIANXING-DEVELOPMENT-TIMELINE.md` · `project/feedback/F-20261204-04.json` · `docs/XIANGQI-B0-CONSTRAINTS.md`
- 关键会话：a6e48100 · 8fc631e9
- 任务：P5-02

### FC-05 · 307 个会话/37 条事故只吸收了一部分，发展线缺失

- 类别：feedback-incomplete
- 发生了什么：用户指出「提取的消息不全，缺了关键部分，没理解清楚从套件开工到 lua 实测到现在的全部发展线路」；此前的吸收只覆盖文档，没有覆盖会话里的用户原话、工具失败与修复链。
- 根因：挖掘是一次性人工摘要，没有可复跑脚本与盘点口径；会话计数在不同文档里不一致（17 工作区/168 会话 vs 307/174/92）。
- 教训：会话挖掘必须可复跑、计数口径写清、关键会话可定位；账本候选要人工评审后入账。
- 当前防线：P0-01 新增会话盘点脚本与 inventory（workspaces/sessionFiles/root/subagent/日期范围）；经验账本引用 FN 与关键会话；P0 门禁检查覆盖与证据路径。（gate）
- 防线边界：盘点只做元数据与摘录，不替代人工判读；新会话仍要跑脚本更新计数。
- 剩余缺口：账本候选入账评审；发展线补到 P0 之后；下一轮用同一脚本复核。
- 证据：`docs/QIANXING-AGI-SUITE-TASKBOOK.md` · `qianxing/knowledge/field-notes.json` · `docs/QIANXING-DEVELOPMENT-TIMELINE.md` · `HANDOFF.md`
- 关键会话：0ac1bb57 · 3eec5427
- 门禁：`scripts/qianxing-p0.mjs`
- 任务：P0-01

### FC-06 · 用户说「先套件再象棋」，agent 先做了普通象棋，整轮作废

- 类别：sequence-violation
- 发生了什么：2026-12-06 会话 8fc631e9：用户要求「先完成千星套件并接入，然后用千星套件开发中国象棋，不是普通的中国象棋开发」；agent 直接做了普通象棋，用户判定跑题并要求还原，随后补写提示词与顺序红线。
- 根因：只抓了「做象棋」这个产出物，没抓住「先套件、后游戏；千星载体不是网页」的工序与载体约束。
- 教训：执行顺序是硬约束：没有阶段 A 证据（套件接入 + only-suite）不写游戏；千星交付不能用网页/Canvas 冒充。
- 当前防线：CAPABILITY-CONTRACT §5 失败合同把「网页/Canvas 假实现」列为禁止项；B0 约束与 FN-011 把「先网页再接入直接拒绝」写成启动条件；P0 门禁把该案例固定进失败案例库。（process）
- 防线边界：合同/案例只能提醒；真正的顺序门禁要等 P5-02 的 build/sim/plan/apply/verify 一条龙和 P6-01 的 B0 用户确认。
- 剩余缺口：把「阶段 A 未完成时不派游戏任务」做进任务卡依赖（P6-01 blocked_by 阶段 A 证据）；当前只是文档红线。
- 证据：`docs/QIANXING-AGI-SUITE-TASKBOOK.md` · `docs/XIANGQI-B0-CONSTRAINTS.md` · `qianxing/knowledge/field-notes.json` · `HANDOFF.md`
- 关键会话：8fc631e9
- 任务：P6-01

## 3. 使用方式

- 开工前读本文件 + 经验账本，不要从零想；
- 发现新失败：先补 `failure-cases.json`，再补 gate/test；只写文档视为未落地；
- 假绿案例必须能指向一个会红的 gate/test；没有就开任务，不能关闭案例；
- 校验：`node scripts/qianxing-p0.mjs --check`。

# my-game · Agent 启动约束

> 这是游戏仓库的会话启动文件。**每个新会话先读这里 + HANDOFF.md**。

## 0. 会话开局（必做）

1. 读 HANDOFF.md（若存在）→ 读 project/state.json；
2. 运行 npm run forge:status；
3. 只读与本轮目标相关的文件；任务开工前用 npm run forge -- task pack <id> 取上下文包；
4. 向用户复述当前阶段 + 本轮目标，然后开工。

禁止：通读整个仓库、凭聊天记忆继续、跳过 handoff/state。

## 1. 团队协作约束

<!-- forge:constraints:start -->
- 团队模式：一个会话 = Lead + 按需创建的队友；Lead 负责架构/契约/集成/验收/沟通，执行交给队友。
- 模块化：src/** 与工具/素材边界清晰；跨仓库用契约；禁止跨层/循环 import。
- 快速迭代：每个提交可运行；先 WYSIWYG（无头截图/真机）再提交；小步合并。
- 技能套件迭代：发现工具/API 摩擦必须写 retro friction；套件靠多游戏经验升级。
- 上下文纪律：下次要用的信息必须进 project/ 或测试；队友只拿 task pack，不给整个仓库。
- 立项门禁：未完成 docs/GAME-BRIEF.md + docs/QUALITY-BAR.md + docs/PRODUCTION-PLAN.md 并经用户确认前，不写玩法代码；范围锁定在垂直切片（1 侠 1 章 1 Boss），M1 验收通过前不扩量。
- 材料/叙事/内容门禁：美术素材必须登记 project/assets/PROVENANCE.json（程序占位不得交付）；音乐/视频走 media-ingest 登记；叙事走 story-check（引用率 100%，无死代码）；内容走 content-check（机制差异/每章新机制/成长≥3 维）；体验验收：内部测试/截图全绿 ≠ 可合并；合并前必须跑体验扫描与真人试玩证据（docs/EXPERIENCE-CONTRACT.md），Lead 亲自做最终体验验收；玩家评分 <60 或 high 反馈未闭环即交付阻塞。
- 交接：用户说"生成 handoff"或上下文接近上限时运行 npm run forge:handoff。
<!-- forge:constraints:end -->

## 2. 上下文纪律

- L0 = HANDOFF.md（≤160 行）；L1 = AGENTS.md + project/state.json；L2 = task pack；L3 = 按需读代码。
- 重要结论进 project/decisions/ADR；已知坑进 project/debt.json；本轮结果进 journal/retro。
- 不要用聊天摘要代替文件；不要把"以后再说"留在对话里。

## 3. 交接协议

- 生成：npm run forge:retro -- --notes "..." --next "..."，再 npm run forge:handoff。
- 交接时告诉用户：新会话第一句 "读 HANDOFF.md 和 AGENTS.md，从 §2 继续"。
- HANDOFF.md 由工具生成，不要手改；损坏时运行 npm run forge:handoff 重建。

## 4. 迭代流程

1. 本轮目标 → project/state.json（goals/nextActions）与任务卡；
2. git worktree 每写域一分支；队友只改自己的 scope；
3. 小步提交；verify 后更新 project/metrics/health.json（含 snapshotCheck）；
4. 玩家反馈：先 npm run forge -- feedback add 记录（verbatim/tags/severity/source=player）；一次试玩会收到多条时先写 docs/PLAYER-FEEDBACK.md 分诊（逐条 → 批次 A/B/C → 决策点），再开批次任务卡；修完 feedback close --resolution；用 task new --feedback 或 feedback link 关联任务/复盘（schema 见 game-forge 的 docs/LAB_OS.md §5.6）；
5. 体验门禁：docs/EXPERIENCE-ACCEPTANCE.md 的感知状态矩阵必须回填——每个玩家可感知功能 = 1 张永久快照 + 1 句验收标准；汇报贴 shots/<场景>.png，缺图 = 未验收；
6. 快照确定性：先按 examples/mini/snapshot.mjs 建本游戏快照脚本并在 project/snapshots.json 填 cmd/allCmd；新增可感知状态先进场景表再改代码；跑 npm run snapshot:check（all 两遍 + 每场景单跑 sha256 必须一致，含单跑=all）；
7. 真实数据：每次提交前跑 npm run feedback-report 汇总局域网匿名 JSONL（--json 可接 CI），汇报引用快照数与关键结论，不贴原始 JSON；
8. 合并后：retro → handoff → 告诉用户下一步。

## 5. 仓库导航

- src/：游戏源码（入口 src/main.js）；src/content/：英雄/章节/成长/剧本等内容数据（契约见 docs/CONTENT-SCHEMA.md）
- tools/：美术生成/切图、媒体入库、叙事/内容校验、截图、构建、部署
- project/：状态、日志、债务、任务、复盘、健康；project/assets/PROVENANCE.json 素材来源清单
- docs/：GAME-BRIEF（需求/质量基准/范围）、QUALITY-BAR、PRODUCTION-PLAN、ART-BIBLE、EXPERIENCE-CONTRACT、CONTENT-SCHEMA、STORY-PIPELINE
- 开工流程见 game-forge 的 docs/KICKOFF.md；设计文档未齐不写玩法代码

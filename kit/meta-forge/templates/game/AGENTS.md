# {{name}} · Agent 启动约束

> 本文件由 metaf init 生成。每个新会话先读这里 + HANDOFF.md，再运行 `npm run metaf:status`。

## 0. 会话开局（必做）

1. 读 HANDOFF.md（若存在）→ 读 project/state.json；
2. 运行 `npm run metaf:status`；
3. 只读与本轮目标相关的文件；任务开工前用 `npm run metaf -- task pack <id>` 取上下文包；
4. 向用户复述当前阶段 + 本轮目标，然后开工。

禁止：通读整个仓库、凭聊天记忆继续、跳过 handoff/state。

## 1. 团队协作约束

<!-- forge:constraints:start -->
- 团队模式：一个会话 = Lead + 按需创建的队友；Lead 负责架构/契约/集成/验收/沟通，执行交给队友。
- 写域隔离：每个队友一个写域、一张任务卡、一个 worktree；跨域需求先消息 Lead，不自行越界。
- 快速迭代：每个提交可运行；小步合并；先证据（测试/截图/数据）再说话。
- 反馈闭环：用户/玩家反馈落 project/feedback/ 并关联任务/复盘。
- 立项门禁：未完成 docs/GAME-BRIEF.md + docs/QUALITY-BAR.md 并经用户确认，不得写玩法代码；阶段按 M0 立项 → M1 垂直切片 → M2 系统扩展 → M3 内容量产 → M4 打磨发布，未过当前门禁不进下一阶段（spec/11）。
- 体验验收：工程全绿 ≠ 玩家满意；acceptance 必须有 kind=validation（玩家评分/试玩证据），玩家 high 反馈未闭环时不得宣称 ok；玩家可见素材须登记 project/assets/PROVENANCE.json。
- 上下文纪律：下次要用的信息必须进 project/、契约或测试；队友只拿任务卡和上下文包。
- 兼容红线：不破坏既有格式与语义；新增字段一律可选。
- 交接：用户说"生成 handoff"或上下文接近上限时运行 npm run metaf:handoff。
<!-- forge:constraints:end -->

## 2. 上下文纪律

- L0 = HANDOFF.md（≤160 行）；L1 = AGENTS.md + project/state.json；L2 = 任务上下文包；L3 = 按需读代码。
- 重要结论进 project/decisions/（ADR）；已知坑进 project/debt.json；本轮结果进 project/retro + project/journal。
- 不要用聊天摘要代替文件；不要把"以后再说"留在对话里。

## 3. 工作流

1. 本轮目标 → project/state.json 与任务卡（`npm run metaf -- task new`）；
2. 小步提交；验收（test/check/doctor）后更新健康快照；
3. 合并后：retro → handoff → 告诉用户下一步。

## 4. 仓库导航

- `src/`：{{kindLabel}}源码；`test/`：测试；`project/`：记忆层；`metaf/`：vendored kit。
- `metaf/` 由 metaf 管理（.metaf/manifest.json 记录 sha256），不要手改；升级用 `node metaf/bin/metaf.mjs upgrade`。

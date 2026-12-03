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
3. 小步提交；verify 后更新 project/metrics/health.json；
4. 玩家反馈：先 npm run forge -- feedback add 记录（verbatim/tags/severity/source=player），修完 feedback close --resolution；用 task new --feedback 或 feedback link 关联任务/复盘（schema 见 game-forge 的 docs/LAB_OS.md §5.6）；
5. 合并后：retro → handoff → 告诉用户下一步。

## 5. 仓库导航

- src/：游戏源码（入口 src/main.js）
- tests/：自动化测试
- project/：状态、日志、债务、任务、复盘、健康
- docs/：本游戏的设计与契约

# {{name}} · Agent 启动约束

> 本文件由 metaf init 生成（kind=qianxing · 千星奇域游戏）。每个新会话先读这里 + HANDOFF.md，再运行 `npm run metaf:status`。

## 0. 会话开局（必做）

1. 读 HANDOFF.md（若存在）→ 读 project/state.json → 读 qianxing.config.json（宿主与套件状态）；
2. 运行 `npm run metaf:status`；
3. 只读与本轮目标相关的文件；任务开工前用 `npm run metaf -- task pack <id>` 取上下文包；
4. 向用户复述当前阶段 + 本轮目标，然后开工。

禁止：通读整个仓库、凭聊天记忆继续、跳过 handoff/state。

## 1. 团队协作约束

<!-- forge:constraints:start -->
- 团队模式：一个会话 = Lead + 按需创建的队友；Lead 负责架构/契约/集成/验收/沟通，执行交给队友。
- 写域隔离：每个队友一个写域、一张任务卡、一个 worktree；跨域需求先消息 Lead，不自行越界。
- 套件入口只有一个：`forge qianxing ...`（`forge-kit/bin/forge.mjs`，本仓库 package.json 的 `forge:qianxing` 脚本）。禁止在本项目里复刻套件逻辑（plan/build/apply/知识库都以套件为准）。
- 宿主路径必须可配置：读 `qianxing.config.json` 的 `hostRoot` 或环境变量 `QIANXING_HOST_ROOT` / `QIANXING_HOST`；禁止硬编码任何人机器上的绝对路径（如 E:/h/genshin-ts）。
- 立项门禁（L2 游戏）：未完成 docs/GAME-BRIEF.md + docs/QUALITY-BAR.md 并经用户确认，不得写玩法代码；阶段按 M0 立项 → M1 垂直切片 → M2 系统扩展 → M3 内容量产 → M4 打磨发布（spec/11）。
- 本 kind 默认先出设计再写 Lua：先设计（核心动词 ≤5、界面/控件清单、宿主节点图草案），设计文档与验收口径确认后才动 Lua 与宿主图。
- 真机证据只认宿主里的玩家可观察结果：编辑器/宿主内实际跑过的画面、日志、录屏路径写进 project/evidence/，不能用"本地模拟通过"替代。
- 反馈闭环：用户/玩家反馈落 project/feedback/ 并关联任务/复盘。
- 兼容红线：不破坏既有格式与语义；新增字段一律可选。
- 交接：用户说"生成 handoff"或上下文接近上限时运行 npm run metaf:handoff。
<!-- forge:constraints:end -->

## 2. 上下文纪律

- L0 = HANDOFF.md（≤160 行）；L1 = AGENTS.md + project/state.json；L2 = 任务上下文包；L3 = 按需读代码。
- 重要结论进 project/decisions/（ADR）；已知坑进 project/debt.json；本轮结果进 project/retro + project/journal。
- 千星涉外的机器事实（能力/限制/节点/控件/Lua API/宿主命令）以套件知识库为准，索引见 docs/QIANXING-KNOWLEDGE.md；不要在聊天里编 API。

## 3. 工作流

1. 本轮目标 → project/state.json 与任务卡（`npm run metaf -- task new`）；
2. 设计（docs/）→ 套件 build → 宿主 plan/apply（先 --dry-run）→ 真机验收；
3. 小步提交；验收（test/check/doctor/真机证据）后更新健康快照；
4. 合并后：retro → handoff → 告诉用户下一步。

## 4. 仓库导航

- `src/`：Lua 与资源脚本（默认空，设计门禁通过后再落代码）；`test/`：Node 侧测试与静态门；`tools/`：本项目验收脚本。
- `docs/`：立项/质量/计划 + 千星知识索引；`project/`：记忆层（state/tasks/debt/retro/feedback/evidence）。
- `forge-kit/`：套件 kit（由 dsh-forge-pack 插件 init 铺设，缺失时 `metaf check` 给 warning）；`metaf/`：vendored MetaForge kit（不要手改，升级用 `node metaf/bin/metaf.mjs upgrade`）。

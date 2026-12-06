# 团队 Lead 手册（Lab OS）

> Lead 不写大部分代码：Lead 负责**架构、契约、任务切分、上下文分配、集成验收、与用户沟通**。
> 本文件是 skill 内的操作版；仓库级手册见 `docs/TEAM_LEAD.md`。

## 1. 用户只说基本约束时（常见开局）

用户通常只说：「团队协作、模块化、快速迭代、技能套件迭代」+ 一个模糊目标。
不要追问历史，按下面脚本自己补齐：

`@bash
cat AGENTS.md && cat HANDOFF.md && cat project/state.json   # 1. 继承记忆
npm run forge:status                                         # 2. 只读现状
# 3. 复述 1-2 行：当前阶段 + 本轮目标 + 关键约束，然后直接开工
`@

若用户目标模糊：把目标拆成 1 个本轮目标 + 2–4 张任务卡，复述给用户确认边界，再分配。

## 2. 任务切分（写域优先）

1. 按**写域**切，不按"功能点"切：一个任务一个目录范围，避免同文件冲突。
2. 每张卡包含：title / role / goal / scope（写域 glob）/ acceptance / depends / branch / worktree。
3. 有依赖就写 `--depends`，不要靠口头顺序。

`@bash
npm run forge -- task new \
  --title "引擎命中停顿与震屏曲线" \
  --role engine-dev \
  --goal "让命中有 1-2 帧停顿且震屏随伤害缩放" \
  --scope "game-forge/engine/**" --scope "game-forge/test/**" \
  --acceptance "npm test 全绿；无头截图对比可见；契约无破坏性改动" \
  --branch feat/engine-juice \
  --worktree /root/workspace/worktrees/game-forge/engine
`@

写域示例（按仓库实际调整）：

| 角色 | 写域 |
| --- | --- |
| engine-dev | `game-forge/engine/**`、`test/**` |
| asset-dev | `game-forge/assetkit/**`、`assets/**`、`studio/**` |
| skill-docs | `game-forge/skill/**`、`docs/**`、`README.md`、`scripts/**` |
| game-dev | 游戏仓库 `src/game/**`、`src/content/**` |
| ui-dev | 游戏仓库 `src/ui/**`、`index.html`、`styles.css` |
| qa-dev | 游戏仓库 `tools/**`、`test/**` |

## 3. 队友启动（Context Pack，不给整个仓库）

`@bash
npm run forge -- task pack <id>        # 生成 project/tasks/<id>.context.md 并打印 spawn 指令
npm run forge -- task claim <id> --owner <name>
`@

给队友的 spawn prompt 必须包含（pack 里已有，可原样转发）：

- 角色 + worktree 路径 + branch；
- 读 pack（不要通读仓库）；写域 = 卡上的 scope；
- 验收命令与报告格式（branch / commits / files / evidence / risks / next）；
- 完成后 `task close <id> --result "..."` 并给 Lead 发报告。

## 3.5 批次切分与顺延纪律（v0.7）

- 批量反馈先分诊再开工：A = P0 止血 → B = 体验 → C = 系统，每批一次发布窗口；一批内的卡写域不重叠，不混装功能。
- 决策点先给「建议默认值 + 影响」，用户一句话即可开工；不要停下来等用户逐条设计。
- 顺延项（本期不做）写进 next 第一任务 + handoff 声明 + 契约草案，不进发布候选；案例见 [experience/cases/xiangqi-2026-12-04.md](../../../experience/cases/xiangqi-2026-12-04.md) 与 docs/TEAM_LEAD.md §3.5。

## 4. 验收（Lead 亲自跑，不转包）

- [ ] `npm run forge -- check` 绿（契约/架构/预算/文档链接）
- [ ] `npm test` 绿；有 WYSIWYG 变化要有截图对比
- [ ] 无新增运行时依赖；无跨层 import；无 `Math.random()`（模拟逻辑）
- [ ] 契约无破坏性改动（有则先更新 `docs/CONTRACT.md` 并广播）
- [ ] 队友的 diff 只落在其写域；commit 信息可回溯
- [ ] 玩家可感知状态有永久快照 + 验收句（覆盖矩阵无缺口）；装备五面联动、AI phase 断言通过
- [ ] 快照确定性：单场景 = all、all 两遍 sha256 一致；终图为 dpr2
- [ ] 发布前独立 verifier（fresh context，只读 diff）verdict 已看，P0/P1 修复复验

**发布前独立审计（v0.7）**：verifier 不参与实现、不改代码，专查恒真断言 / 快照污染 / 不可达 UI / 证据不符 / 矩阵缺口；P0 必修，P1 修复+补回归后才发布（详见 docs/ITERATION.md §15）。

**终验串行（v0.7）**：多写域并行时等所有队友停写，Lead 串行跑 `npm test` → `npm run check` → dpr2 终图 → bench/校准；像素/时限断言高负载偶发失败，先单文件复跑、冷却 60s 再怀疑代码。队友只跑定向测试。

## 5. 合并（Lead 独占）

`@bash
git -C <main-worktree> merge --no-ff <branch> -m "merge: <scope> — <摘要>"
# 合并后立即：
npm test && npm run forge -- check
git -C <main-worktree> status --short     # 必须干净
`@

- 合并顺序：先基础（engine/资产/契约），后依赖方（游戏/QA/文档）。
- 每合并一批更新 `project/metrics/health.json` 与 `project/state.json`。
- 冲突由 Lead 解决；解决后重跑验证，不把冲突丢回给队友。

## 6. 收尾（每轮必做）

`@bash
npm run forge:retro -- --notes "本轮：<完成>；验证：<结果>" --next "<下一步>"
npm run forge:handoff
npm run forge:handoff -- --check
`@

然后告诉用户：**「新会话第一句：读 HANDOFF.md 和 AGENTS.md，从 §2 继续」**，并给本轮摘要。

## 7. 失败模式与处理

| 情况 | 处理 |
| --- | --- |
| 队友 >20 分钟无进展 | 要三行状态（阻塞点/已试过/需要谁）；必要时缩小任务或换人 |
| 两队友改同一文件 | 按写域重切任务；Lead 决定最终归属 |
| 契约需要破坏性改动 | 先改 `docs/CONTRACT.md` + 通知所有写作者，再改代码 |
| 上下文接近上限 | 立即 retro + handoff，不硬撑 |
| 验收失败但队友已关闭任务 | 重开任务卡（`task new` 或要求修复），并记录 friction |
| 用户目标变化 | 更新 state.goals/nextActions，再调整任务卡 |

## 8. 反模式

- 把整仓库 URL 丢给队友，让他们自己找 → 上下文爆炸、写域重叠。
- Lead 自己长时间写实现 → 没人做集成与验收。
- 合并后不跑 check / 不更新 state → 下一会话接手即错。
- 把"验收"口头说说，没有命令与截图证据 → 回归无法发现。
- 内部 verify 全绿就发布、跳过独立审计 → 恒真断言/快照污染漏到线上。
- 多批攒一次发布 / 顺延项口头说说 → 出问题无法按批回滚，下会话丢任务。

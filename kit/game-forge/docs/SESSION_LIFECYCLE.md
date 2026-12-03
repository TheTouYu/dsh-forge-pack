# 会话生命周期（仓库级）

> 目标：任何新会话只读 `AGENTS.md + HANDOFF.md + project/state.json` 就能继续；上下文满了也能无损交接。
> 规格：`docs/LAB_OS.md` §8；技能版：`skill/game-forge/references/session-lifecycle.md`；Lead 操作：`docs/TEAM_LEAD.md`。

## 0. 三条纪律

1. **记忆在仓库，不在聊天**：下次要用的信息写进 `project/` 或测试/契约；聊天摘要不算。
2. **渐进披露**：L0 HANDOFF → L1 AGENTS+state → L2 task pack → L3 按需读代码。不要一上来通读仓库。
3. **生成物不手改**：`HANDOFF.md/JSON`、`project/tasks/*.context.md`、`retro/*.json`、`metrics/health.json` 由工具产生；内容不对就修源数据再重生成。

## 1. 会话开始（复制即用）

`@bash
cd <repo>
cat AGENTS.md          # 约束（forge:constraints 块）
cat HANDOFF.md         # 当前阶段 / 下一步 / 风险
cat project/state.json # 机器可读状态
npm run forge:status   # 只读：脏工作区 / 开放任务 / 下一步 / 健康
`@

有任务卡时再取上下文包：

`@bash
npm run forge -- task list --status open
npm run forge -- task pack <id>     # 生成 project/tasks/<id>.context.md 并打印 spawn prompt
npm run forge -- task claim <id> --owner <name>   # 队友认领
`@

**向用户复述**（1–3 行，然后开工；用户已说清楚就直接干）：

> 当前阶段：<state.phase>；本轮目标：<task.title 或用户要求>；
> 边界：只改 <scope>，验收 <commands>。下一步：<state.nextActions[0]>。

### 用户只说基本约束时怎么办

用户常见开场：「团队协作、模块化、快速迭代、技能套件迭代」+ 一句模糊目标。不要追问历史，执行：

1. 按上面 4 步继承记忆；
2. 把模糊目标拆成 1 个本轮目标 + 2–4 个写域清晰的任务卡（`forge task new`）；
3. 复述目标与边界给用户确认（一句话），然后分配队友（`forge task pack`）；
4. 本轮结束按 §4 收尾。

## 2. 迭代中（任务驱动）

`@bash
# 1) 建卡（Lead）
npm run forge -- task new --title "..." --role engine-dev --goal "..." \
  --scope "game-forge/engine/**" --acceptance "npm test 全绿" \
  --branch feat/engine-xxx --worktree /root/workspace/worktrees/game-forge/engine

# 2) 分配（Lead）→ 队友读 pack、认领
npm run forge -- task pack <id>
npm run forge -- task claim <id> --owner engine-dev

# 3) 队友在 worktree 小步 commit，跑自己的验证
npm test
npm run check
npm run forge -- check

# 4) 关闭任务并给结果
npm run forge -- task close <id> --result "commits: abc1234; test 49/49; 截图 path"
`@

规则：

- 一写域一 worktree 一分支；不跨写域，不直接改 main。
- 每次验证后更新 `project/metrics/health.json`（由工具生成；生成脚本挂 agent 的 verify 阶段）。
- 发现摩擦立即记：`npm run forge:retro -- --friction "tag: 具体描述"`。

## 3. 上下文接近上限 / 用户说「生成 handoff」

触发信号：用户明确要求、客户端提示压缩、你开始需要翻很长的历史才能回答。

`@bash
# ① 写回状态（源数据，不是 HANDOFF）
#    编辑 project/state.json：phase / nextActions（≤6）/ knownRisks

# ② 复盘本轮
npm run forge:retro -- --notes "完成 X；验证 test 49/49、check 绿" --next "下一步 Y"
#    可选摩擦：--friction "context: 说明" / "api: ..." / "docs: ..."（tag 见 LAB_OS §2）

# ③ 生成接手包并校验
npm run forge:handoff
npm run forge:handoff -- --check      # 标题/行数/占位符/HEAD 不一致 => exit 1
npm run forge:handoff -- --prompt     # 只打印 ≤12 行开场白
`@

对用户说：

> 新会话第一句：**「读 HANDOFF.md 和 AGENTS.md，从 §2 继续」**（或粘贴 HANDOFF §0）。

交接前自查：

- [ ] `project/state.json` 的 nextActions ≤6 条、knownRisks 是最新的
- [ ] retro 已写（notes/next），摩擦已记录
- [ ] handoff 生成且 `--check` 通过，无 TBD/TODO/占位符
- [ ] 工作区干净，或明确列出未提交文件与原因
- [ ] 已告诉用户新会话第一句

## 4. 新会话（验收）

1. 读 HANDOFF → AGENTS → state；
2. `npm run forge:status`；
3. 从 §2「目标与下一步」继续；需要细节再 task pack / 读代码；
4. 不走回头路：不要"先讲一遍上一轮发生了什么"，直接复述接下来做什么。

**fresh-session 验收**：新开一个会话，只给「读 HANDOFF.md 和 AGENTS.md，从 §2 继续」，看它 10 分钟内能否说出阶段/下一步/边界并开工。做不到就说明 HANDOFF 不合格。

## 5. 每层写什么、谁写

| 层 | 文件 | 谁写 | 更新时机 |
| --- | --- | --- | --- |
| 约束 | `AGENTS.md`（`forge:constraints` 块） | Lead | 团队规则变化时（少改） |
| 状态 | `project/state.json` | Lead/AI | 每轮开始/结束时 |
| 任务 | `project/tasks/<id>.json` | 工具 | 建卡/认领/关闭 |
| 上下文包 | `project/tasks/<id>.context.md` | 工具 | `task pack` |
| 追加日志 | `project/journal/`、`retro/` | 工具 | 每轮结束 |
| 决策 | `project/decisions/ADR-*.md` | Lead | 架构/契约决策 |
| 技术债 | `project/debt.json` | Lead | 发现即记 |
| 接手包 | `HANDOFF.md/JSON` | 工具 | 每轮/交接前 |
| 健康 | `project/metrics/health.json` | 工具 | 验证后 |

## 6. 常见问题

| 问题 | 处理 |
| --- | --- |
| 新会话不知道下一步 | HANDOFF §2 空/过期：先修 state 再 `forge:handoff` |
| HANDOFF 超行数 | 精简 journal 摘要或减少 keyFiles；上限见 `project/config.json` |
| 任务卡写域重叠 | 拆卡或按目录重切；Lead 决定归属 |
| 上下文快满了还没做完 | 先 retro+handoff 保命；未完成部分写成 nextActions/任务卡，下一会话继续 |
| 只想继续聊不想落盘 | 不接受：结论必须进 project/，否则视为没有结论 |

## 7. 相关文档

- [LAB_OS.md](LAB_OS.md) —— 冻结规格（CLI/JSON/HANDOFF/检查/经验回流）
- [TEAM_LEAD.md](TEAM_LEAD.md) —— Lead 的开局、切卡、分配、验收、合并
- [CONTRIBUTING.md](CONTRIBUTING.md) —— worktree/分支/提交/写域规则
- [ITERATION.md](ITERATION.md) —— WYSIWYG 迭代闭环

# Team Lead 手册（仓库级）

> 适用：GameForge 及其游戏仓库。Lead 负责架构、契约、任务切分、上下文分配、集成验收与用户沟通。
> 规格：`docs/LAB_OS.md` §8–§9；技能版：`skill/game-forge/references/team-lead.md`；会话清单：`docs/SESSION_LIFECYCLE.md`。

## 1. 开局脚本（用户只说基本约束时）

用户常说：「团队协作、模块化、快速迭代、技能套件迭代」，再给一个目标。Lead 自己补全上下文：

`@bash
cat AGENTS.md && cat HANDOFF.md && cat project/state.json
npm run forge:status
npm run forge -- task list --status open
`@

然后一次性回复用户：

> 阶段：<phase>。本轮目标：<1 句>。分工：<2–4 张卡/角色>。
> 边界：只改 <写域>；验收 <命令>。我先建卡并派发，完成后按 retro+handoff 收尾。

若目标模糊：先列 2–3 个候选方向 + 推荐，等用户一句话确认再开工；**不要**在没有任务卡时直接大改。

## 2. 把目标切成任务卡

原则：**按写域切，不按功能点切**；一张卡 = 一个可独立合并的 diff。

`@bash
npm run forge -- task new \
  --title "命中停顿与震屏曲线" \
  --role engine-dev \
  --goal "命中时 1–2 帧停顿，震屏随伤害缩放，不破坏契约" \
  --scope "game-forge/engine/**" --scope "game-forge/test/**" \
  --acceptance "npm test 全绿；无头截图对比；无破坏性 API 改动" \
  --depends <前置卡id> \
  --branch feat/engine-juice \
  --worktree /root/workspace/worktrees/game-forge/engine
`@

检查每张卡：

- scope 是目录 glob，和别人的卡不重叠；
- acceptance 是可执行的命令 + 可验证的证据（截图/数字）；
- depends 用工具表达，不靠口头顺序；
- 有测试/文档要求就写进 acceptance。

## 3. 派发队友（Context Pack）

`@bash
npm run forge -- task pack <id>          # 生成 project/tasks/<id>.context.md
npm run forge -- task claim <id> --owner <name>
`@

spawn prompt 模板（pack 已包含大部分，可直接转发 + 补上下文）：

`@text
角色: <engine-dev>
worktree: <path>   branch: <feat/...>
先读: <repo>/project/tasks/<id>.context.md（不要通读仓库）
写域: <scope globs>
验收: <命令 + 证据要求>
完成后: npm run forge -- task close <id> --result "..."，并给 Lead 发报告
报告格式: branch / commits / files / evidence(命令+结果+截图路径) / risks / next
`@

队友只拿 pack，不拿整个仓库；Lead 自己保留全局视角。

## 3.5 批次切分与顺延纪律（v0.7）

> 来源：象棋一次试玩 10 条反馈 → 11 条 feedback → 9 张卡 → A/B/C 三批 → 两天多次发布（案例 [xiangqi-2026-12-04.md](../experience/cases/xiangqi-2026-12-04.md)）。

- **批次优先级**：A = P0 止血（先发，能独立回滚）→ B = 体验升级 → C = 系统级（改动大，独立验收与发布窗口）。一个批次内的卡写域不重叠。
- **批次内不混功能**：每批只解决同一类问题；混装会导致「不知道哪批引入回归」，也无法按批回滚。
- **决策点先给默认值**：需要用户拍板的事，每条给「建议默认值 + 影响 + 另一选项」，用户一句话即可开工；不要停下来等用户逐条设计。
- **顺延必须留痕**：本会话不做的项写进 `project/state.json` nextActions 第一任务 + handoff 声明 + 契约草案（如横屏 T-08），**不进发布候选**，不静默消失。
- **每批一次终验 + 发布窗口**：批次完成 → 串行终验 → 独立审计 → 发布（见 §4.5/§4.6 与 [DEPLOY.md](DEPLOY.md) §9）。

## 4. 验收（Lead 亲自跑）

- [ ] `npm run forge -- check` 绿（契约快照 / 架构 / 预算 / 链接）
- [ ] `npm test` 绿；游戏仓库跑各自 `npm run verify`
- [ ] WYSIWYG：画面变化有无头截图/真机截图对比
- [ ] 无新增运行时依赖；无跨层/循环 import；模拟逻辑无 `Math.random()`
- [ ] 契约无破坏性改动（有则先改 `docs/CONTRACT.md` 并通知所有写作者）
- [ ] diff 只落在任务卡 scope；提交信息可回溯（`feat(scope): ...`）
- [ ] 关键结论已进 `project/`（不是只在聊天/回复里）
- [ ] 每个玩家可感知状态有永久快照 + 1 句验收标准（[EXPERIENCE-ACCEPTANCE.md](EXPERIENCE-ACCEPTANCE.md) §12），装备五面联动与 AI 文案 phase 断言通过
- [ ] 快照确定性通过：单场景 = all、all 两遍 sha256 一致（[ITERATION.md](ITERATION.md) §11）
- [ ] 发布前独立审计已做，P0/P1 修复并复验（§4.5）

验收不通过：重开任务或要求修复；不要"先合了再说"。

### 4.5 发布前独立 verifier（v0.7）

> 来源：象棋 v1.5-A 内部 verify 81 检查全绿，fresh-context verifier 仍抓出 2 个 P1（恒真断言、快照存档污染），修后才发布（R-20261204-03）。

- **谁**：fresh-context verifier，不参与实现，拿干净上下文；只读 diff + 证据，**不改代码**。
- **查什么**：恒真/恒假断言、快照污染（单跑 vs all）、不可达 UI、证据与描述不符（截图分辨率/dpr2/修复后终验）、覆盖矩阵缺口。
- **verdict**：`pass` / `pass-with-risks` / `fail`；P0 必修，P1 修复 + 补回归 + 复验后才发布，P2 记录顺延。
- **不替代**：独立审计不替代 Lead 自验，也不替代测试；它专门抓「自验抓不到的自欺」。

### 4.6 终验串行与冷却（v0.7）

- 多写域并行时，**全量终验必须等所有队友停写后由 Lead 串行执行**：`npm test` → `npm run check` → dpr2 终图 → bench/校准，一个跑完再跑下一个。
- 像素/时限断言在 CPU 高负载下偶发失败（R-20261205-02）：先单文件复跑 → 停其他任务冷却 60s → 才怀疑代码；冷却是重跑，不是放宽阈值。
- 队友只跑定向测试；并行期间的绿/红都不作为发布依据，以收尾后的串行终验为准。

## 5. 合并（Lead 独占）

`@bash
git -C <main-worktree> fetch --all
git -C <main-worktree> merge --no-ff <branch> -m "merge: <scope> — <摘要>"
# 合并后立即验证
npm test && npm run check && npm run forge -- check
git -C <main-worktree> status --short     # 必须干净
`@

- 顺序：基础层（engine/资产/契约）→ 依赖层（游戏/QA/文档）。
- 冲突 Lead 解决，解决后重跑验证；不把冲突丢回给队友。
- 每合并一批更新 `project/state.json` 与 `project/metrics/health.json`。
- **多批次发布**：每批合并后各自终验、各自一次发布窗口（P0 批先发）；不把多批攒成一次发布，回滚时才能按批定位（[DEPLOY.md](DEPLOY.md) §9）。
- 发布候选必须与 preview 是同一构建产物；promote 前核对 version/builtAt/commit。

## 6. 收尾（每轮必做）

`@bash
npm run forge:retro -- --notes "本轮：<完成>；验证：<命令+结果>" --next "<下一步>"
npm run forge:handoff
npm run forge:handoff -- --check
`@

给用户：

> 本轮完成：<3 行以内>。验证：<命令+结果>。截图：<路径>。风险：<...>。
> 新会话第一句：**「读 HANDOFF.md 和 AGENTS.md，从 §2 继续」**。

## 7. 并发与沟通

- 队友 >20 分钟无进展：要三行状态（阻塞/试过/需要谁），必要时缩小任务或换人。
- 两卡改同一文件：按写域重切；Lead 决定归属，先暂停一方。
- 用户临时插需求：先判断是否改变本轮目标；改变的写进 state.goals/nextActions + 新卡，不塞给正在收尾的队友。
- 队友要改契约/跨域：停下等 Lead 决策，不允许"先改再看"。
- 上下文接近上限：先 retro+handoff，再继续；不要硬撑到断。

## 8. 反模式

| 反模式 | 后果 |
| --- | --- |
| 把整个仓库/长清单丢给队友 | 上下文爆炸、写域重叠 |
| Lead 自己长时间写实现 | 没人在做集成/验收 |
| 无任务卡直接开工 | 无法并行、无法回溯 |
| 合并后不跑 check / 不更新 state | 下一会话接手即错 |
| "验收一下"没有命令/截图 | 回归无法发现 |
| 把结论只留在聊天 | 新会话等于从零开始 |
| 内部 verify 全绿就发布，不做独立审计 | 恒真断言/快照污染漏到线上（v1.5-A 2 个 P1） |
| 多批攒一次发布 / 批次混装 | 出问题无法按批回滚归因 |
| 并行写域时抢跑全量终验 | 计时/像素断言抖动，红绿都不可信 |
| 顺延项口头说说 | 下会话丢失、半成品混进候选 |

## 9. 相关文档

- [LAB_OS.md](LAB_OS.md) —— CLI / JSON / HANDOFF / 检查 / 经验回流规格
- [SESSION_LIFECYCLE.md](SESSION_LIFECYCLE.md) —— 开局、迭代、交接、新会话清单
- [CONTRIBUTING.md](CONTRIBUTING.md) —— worktree、分支、提交、写域
- [ROADMAP.md](ROADMAP.md) —— 版本节奏与方向

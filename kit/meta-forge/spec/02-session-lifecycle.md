# 02 · 会话生命周期（开局 / 迭代 / 交接 / 新会话）

> 落地原则 1/3/4 的流程面。一个会话 = 一个 Lead + 按需队友；上下文会耗尽，**仓库不会**。所有"下次继续"都从这里定义的入口进入。

## 1. 会话的三种形态

| 形态 | 特征 | 入口 |
| --- | --- | --- |
| 冷启动 | 新会话/新队友，零聊天记忆 | 读 AGENTS → HANDOFF → state → status |
| 迭代中 | 有明确目标，多写域并行 | 任务卡 + 上下文包 |
| 交接 | 会话即将结束/用户要求 handoff | retro → handoff → 新会话开场白 |

## 2. 开局协议（Lead，5 步，≤5 分钟）

1. 读 `AGENTS.md`（约束与导航）。
2. 读 `HANDOFF.md` → 读 `project/state.json`（阶段/目标/下一步/风险）。
3. 运行 `metaf status`（或 `node bin/metaf.mjs status`）。
4. 向用户复述：当前阶段 + 本轮目标 + 下一步，等确认后再开工。
5. 需要并行时：先建任务卡/契约，再 spawn 队友。

禁止：通读整个仓库、凭聊天记忆继续、跳过 HANDOFF/state。

## 3. 队友开局协议（更短、更窄）

1. 拿任务上下文包：`metaf task pack <id>`（≤120 行，别读整个仓库）。
2. 读包内：目标 / 角色 / 写域 / 依赖 / 约束块 / 验收标准 / 文件大纲 / 反馈上下文。
3. claim 任务（仓库任务卡 + 共享任务板两个 revision 都要拿最新）。
4. 回 Lead 三行确认：**已读什么 / 先做什么 / 预计多久**。
5. 只读写域内文件；跨域需求先 `send_message` Lead，不自行越界。

## 4. 一轮迭代的标准流程

1. **定目标**：用户原话 → `state.goals/nextActions` + 任务卡（含可验收口径）。
2. **契约先行**：接口/格式/写域先冻结；破坏性改动先改契约里，再改代码。
3. **并行执行**：写域两两不重叠；有先后依赖用 `blockedBy` 串行。
4. **自测与证据**：每条命令真实跑过；先截图/数据/测试，再下结论。
5. **Lead 验收**：final diff review + 全量测试 + `metaf check` + 截图/数字对照。
6. **复盘**：`metaf retro --notes --next --friction`；更新 health/state。
7. **交接**：`metaf handoff`；告诉用户下一句怎么开新会话。

## 5. 交接协议

**触发**：用户说"生成 handoff"；上下文接近上限（约 70%）；一轮里程碑完成；会话即将结束。

**步骤**：

1. `metaf retro --notes "本轮一句话" --next "下一步" --friction "tag: detail"`（commits 自动统计）。
2. 更新 `project/state.json` 的 phase/nextActions/knownRisks/evidence。
3. `metaf handoff` 生成；`metaf handoff --check` 必须 exit 0。
4. 给用户 `metaf handoff --prompt` 的开场白（≤12 行），并说明新会话第一句。
5. 交接完成后不要继续改文件；新会话从 §0/§2 继续。

**质量要求**：

- §0 可以直接粘贴给新会话；§2 的下一步必须可执行（带任务 id/命令）。
- 禁止 TBD/TODO/占位符；head 漂移只 warning，但要在 §9 记录。
- 外部证据（/sdcard、玩家导出）必须带**可读副本路径**，不能只留浏览器缓存 URI。

## 6. 新会话与中断恢复

- 新会话：只信仓库，不信"上次聊天说了什么"；发现信息缺口就修 L0/L1 源头。
- 队友失联：以共享任务板 revision + 任务卡状态判断进度；Lead 重派或接管，不重复已提交工作。
- 崩溃/断电：以最后 commit + state/health 为准；未提交改动先落盘/打 patch，避免重做。
- 交接后信息缺失：补的是源头（ADR/state/契约），不是补一份聊天摘要。

## 7. 阶段与项目生命周期

| 阶段 | 目标 | 退出条件 |
| --- | --- | --- |
| bootstrap/init | 新项目骨架 + vendored kit + 记忆层 | `metaf check` 通过、status 可跑 |
| kickoff/design | 立项：定体验/质量基准/范围（M0，见 [11](11-kickoff-production.md)） | GAME-BRIEF + QUALITY-BAR + PRODUCTION-PLAN 齐 + 用户确认；`metaf check` 的 kickoff-evidence 无 warning |
| adopt | 已有项目只补记忆层，不动源码 | `metaf doctor` 无 error |
| iteration | 一轮目标 → 验收 → retro | retro 落盘 + health 更新 |
| handoff | 交接包可被新会话直接使用 | `handoff --check` exit 0 |
| maintenance | 升级 kit/修复债/补经验 | `upgrade --check` 无漂移或已升级 |

## 8. 检查清单

- [ ] 开局是否先读 HANDOFF/state，再动手。
- [ ] 本轮目标是否同时进了 state 和任务卡，验收口径是否先写。
- [ ] 内容型项目是否先过 M0 立项门禁：GAME-BRIEF / QUALITY-BAR / PRODUCTION-PLAN 齐 + 用户确认，未立项不写玩法代码（详见 [11](11-kickoff-production.md)）。
- [ ] 队友是否只拿任务包，且写域无重叠。
- [ ] 每个里程碑是否有 commit + 验证数字。
- [ ] retro 是否在 handoff 之前完成。
- [ ] `metaf handoff --check` 是否 exit 0，行数是否在预算内。
- [ ] 给用户的最后一条消息是否包含"新会话第一句"。
- [ ] 会话结束时是否还有未落盘的口头结论。

## 9. 反模式

- 开局通读仓库，上下文在第一天就烧掉一半。
- 跳过 handoff，凭聊天记忆开新会话，然后反复返工。
- 会话快满了才开始交接，来不及验证/修检查。
- retro 写成日报流水账，next 为空，下一轮无法开始。
- 交接完不告诉用户怎么续，用户只能重新描述需求。
- 把"正在做"留在聊天里，仓库里没有任何状态。

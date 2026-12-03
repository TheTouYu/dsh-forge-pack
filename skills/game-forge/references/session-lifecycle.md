# 会话生命周期（Lab OS）

> 一个会话 = 一个 Lead + 按需的队友；**会话会结束，仓库才是记忆**。
> 本文是 skill 内的操作版；完整规格见 `docs/LAB_OS.md`，仓库级清单见 `docs/SESSION_LIFECYCLE.md`。

## 1. 为什么这样做

- 上下文会满：聊天历史不可靠、不可迁移、不能给新会话复用。
- 仓库里已有结构化记忆：`HANDOFF.md`（L0）、`AGENTS.md + project/state.json`（L1）、task pack（L2）、代码（L3）。
- 判断标准：**新会话只读 L0+L1 就能知道"现在到哪、下一步做什么、不能做什么"**；否则说明记忆没落盘。

## 2. 会话开始（必做，≤2 分钟）

`@bash
# 1) 读启动文件（顺序固定）
cat AGENTS.md
cat HANDOFF.md
cat project/state.json

# 2) 运行状态（只读，不写文件）
npm run forge:status

# 3) 有任务卡就取 Context Pack（没有就先建卡）
npm run forge -- task pack <id>
`@

然后向用户复述 1–3 行，再开工：

> 当前阶段：<state.phase>。本轮目标：<task.title / 用户要求>。限制：<关键约束>。

规则：

- 不要通读仓库；pack 里没提到的文件，用到再读。
- 不要凭聊天记忆继续上一轮；以上一轮 `journal/` 与 `HANDOFF.md` 为准。
- `HANDOFF.md` 是生成物，**不要手改**；内容不对就修 `state.json` 后重新生成。

## 3. 迭代中（任务驱动）

`@bash
npm run forge -- task list --status open          # 看开放任务
npm run forge -- task claim <id> --owner <name>   # 认领
npm run forge -- task pack <id>                   # 生成/刷新上下文包
# ...在 worktree 里改，小步 commit...
npm test && npm run check                          # 各自的验证命令
npm run forge -- task close <id> --result "..."    # 完成（附 commits/证据/风险）
`@

- 只改任务卡 `scope` 里的文件；跨域先发消息给 Lead。
- 每次验证后更新 `project/metrics/health.json`（由工具生成，不要手写）。
- 发现工具/API 摩擦：当次 `npm run forge:retro -- --friction "tag: 具体描述"`，或记在 journal 里，别留在聊天。

## 4. 上下文接近上限（retro + handoff）

触发：用户说「生成 handoff / 交接」、上下文出现压缩、或你发现开始"记不住前面"。

`@bash
# 1) 先把下一步和风险写回 state.json（人/AI 可读的单一真相源）
#    goals / nextActions（≤6 条）/ knownRisks

# 2) 生成 retro：本轮完成了什么、摩擦是什么、下一步
npm run forge:retro -- --notes "本轮完成 xxx；验证 xxx 全绿" --next "下一步 xxx"
# 可选：记录摩擦（tag: context|api|perf|docs|tooling|content|team）
npm run forge:retro -- --friction "context: task pack 缺少某文件的导出大纲"

# 3) 生成交接包（HANDOFF.md + HANDOFF.json），确认无占位符
npm run forge:handoff
npm run forge:handoff -- --check
`@

交接时告诉用户：

> 新会话第一句：**「读 HANDOFF.md 和 AGENTS.md，从 §2 继续」**（也可以直接粘贴 HANDOFF §0）。

不要把"以后再说"留在对话里；能落盘的落盘，不能落盘的就写进 `project/debt.json`（由工具/Lead 维护）。

## 5. 新会话

1. 读 `HANDOFF.md` → `AGENTS.md` → `project/state.json`；
2. `npm run forge:status`；
3. 从 §2「目标与下一步」接着做；需要细节再 `task pack` / 读代码。

验收标准：新会话在 10 分钟内能说出当前阶段、下一步、不能碰的边界。

## 6. 信息放哪（渐进披露）

| 层 | 文件 | 内容 | 谁写 |
| --- | --- | --- | --- |
| L0 | `HANDOFF.md / HANDOFF.json` | 接手包：状态、下一步、风险、决策、健康 | 工具生成 |
| L1 | `AGENTS.md` + `project/state.json` | 稳定约束 + 当前阶段/目标/风险 | 人 + AI 维护 |
| L2 | `project/tasks/<id>.json + <id>.context.md` | 任务、写域、验收、文件大纲 | 工具生成 |
| L3 | 代码、`docs/`、`contracts/` | 细节 | 按需读 |
| 追加 | `project/journal/`、`retro/`、`decisions/`、`debt.json` | 历史、复盘、决策、债 | 工具/Lead |

## 7. 检查清单

会话开始：

- [ ] 读过 AGENTS.md + HANDOFF.md + state.json
- [ ] 跑过 `npm run forge:status`
- [ ] 有任务卡并取过 task pack（或明确说明为何直接开工）
- [ ] 已向用户复述阶段 + 本轮目标

会话结束 / 交接：

- [ ] state.json 的 nextActions 与 knownRisks 是最新的
- [ ] `npm run forge:retro` 已跑（含 notes/next，必要时 friction）
- [ ] `npm run forge:handoff` 已生成，`--check` 通过
- [ ] 告诉用户新会话第一句
- [ ] 工作区干净（或明确说明未提交文件）

## 8. 反模式

| 反模式 | 后果 | 正确做法 |
| --- | --- | --- |
| 凭聊天记忆继续 | 新会话全丢、重复踩坑 | 先读 HANDOFF/state |
| 手改 HANDOFF.md | 与生成器冲突、校验失败 | 改 state 后重新生成 |
| 把结论只留在回复里 | 下一轮不存在 | 写 state/ADR/journal/debt |
| 通读仓库找方向 | 上下文瞬间烧光 | 只读 pack + 按需文件 |
| 交接时只写"做完了" | 新会话不知道下一步 | notes + next + risks 都写 |

## 9. HITL：人只聊天时怎么用（话术模板）

你不需要记命令；把下面的话发给游戏仓库或套件仓库里的 Agent，它应自动完成对应动作。

### 9.1 游戏仓库里

- **开始做功能**：「继续加/改 <功能>；这是我这轮试玩反馈：<原话>」
  → Agent 先 `feedback add` 记录原话，再 triage/建卡/开工。
- **验证与发布**：「做完了吗？可以发布吗？」
  → Agent 跑 test/check/verify + 截图，给证据后再发布。
- **收尾开会话**：「生成交接，我要开新会话」
  → Agent 写 retro（frictions + feedback）→ 生成 HANDOFF → 给新会话开场白。
- **新会话续接（有交接）**：「读 HANDOFF.md 和 AGENTS.md，运行 npm run forge:status；从 §2 继续」
- **新会话续接（无交接）**：「读 AGENTS.md，运行 npm run forge:status，看开放反馈和 next actions，继续 <任务>」

### 9.2 去套件仓库（game-forge）做升级

- 「基于最近 N 轮 <游戏> 的反馈/retro 升级套件：先读该游戏仓库 project/feedback + project/retro，再 lab sync 看 REPORT；复现≥2 的做 RFC/任务」
  → Agent：只读游戏仓库 → `lab sync` → 看反馈闭环/跨项目复现/TOP5 → 建 RFC/任务 → 改模板·API·检查 → 测试 → 版本 bump。
- 「这次升级前先用元仓库看一下是否值得」
  → Agent（套件会话或元会话）：`metaf lab sync` + `metaf metrics` 只读评估，给 RFC/建议；元仓库不改套件代码，由套件会话执行。

### 9.3 Agent 的硬规则

- 用户给出试玩/反馈描述时：**先落 `project/feedback/`，再谈改动**；verbatim 用原话，不改写。
- 「可以发布吗」之前必须有可复现证据（截图/数据/测试数字），没有就不算完。
- 收尾时 retro 必须写 frictions（现象+影响+建议），它是上游升级的唯一输入。
- 不要把"以后再说"留在聊天：下一步进 `state.nextActions`，坑进 `debt.json`。
# Lab OS 命令速查

> 冻结规格：`docs/LAB_OS.md` §5。**本文只列已冻结命令**，不要发明新子命令。
> 所有命令都支持全局参数 `--repo <dir>`（默认向上找 `project/config.json`）、`--json`、`--quiet`、`--help`。
> 退出码：`0` 成功，`1` 校验失败，`2` 用法错误。

## 1. 状态与交接

| 命令 | 作用 |
| --- | --- |
| `npm run forge:status` | ≤40 行：阶段/脏工作区/开放任务/下一步/健康；只读不写 |
| `npm run forge:handoff` | 生成 `HANDOFF.md + HANDOFF.json`（提交进 git） |
| `npm run forge:handoff -- --check` | 校验标题/行数/占位符/HEAD 是否对得上；失败 exit 1 |
| `npm run forge:handoff -- --prompt` | 只打印新会话开场白（≤12 行） |
| `npm run forge:retro -- --notes s --next s` | 写 retro JSON + journal，更新 state.nextActions |
| `npm run forge:retro -- --friction "tag: detail"` | 追加一条摩擦（tag: `context|api|perf|docs|tooling|content|team`） |
| `npm run forge:retro -- --no-share` | 不参与跨仓库经验回流 |

等价写法：`npm run forge -- <子命令>` 与 `node bin/forge.mjs <子命令>`（参数相同）。

## 2. 任务卡

| 命令 | 作用 |
| --- | --- |
| `npm run forge -- task new --title s --role s --goal s --scope p --acceptance s --branch s --worktree p` | 建任务卡（scope/acceptance/depends 可重复） |
| `npm run forge -- task list --status open` | 列出开放任务（`--status all` 看全部） |
| `npm run forge -- task list --json` | 机器可读 |
| `npm run forge -- task claim <id> --owner <name>` | 认领 |
| `npm run forge -- task close <id> --result "..."` | 关闭并写结果 |
| `npm run forge -- task pack <id>` | 生成 `project/tasks/<id>.context.md` 并打印 spawn prompt（≤120 行） |
| `npm run forge -- task pack <id> --out p` | 指定输出路径 |

Context Pack 固定包含：目标/角色/写域/依赖 → 约束块（AGENTS 原文）→ 验收 → 接手摘要 → 文件大纲（≤20 个）→ 契约摘要 → 验证命令 → 报告格式 → 生成信息。

## 3. 契约与经验

| 命令 | 作用 |
| --- | --- |
| `npm run forge -- check` | 调 `lib/checks`：schema、HANDOFF、契约快照、预算棘轮、现有 check |
| `npm run forge -- check --update-api` | 契约变更后刷新 API 快照（仅在允许变更时用） |
| `npm run forge -- check --update-budgets` | 刷新预算棘轮基线 |
| `npm run forge -- lab sync` | game-forge 专用：同步各游戏 retro 到 `experience/records/` |
| `npm run forge -- lab report` | game-forge 专用：重生成 `experience/REPORT.md` |

文档/技能链接的本地自检：`npm run check`（`scripts/check.mjs`，不是 Lab CLI）。

## 4. 谁写哪些文件

| 文件 | 写者 | 说明 |
| --- | --- | --- |
| `HANDOFF.md / HANDOFF.json` | 工具 | 不要手改；`forge:handoff` 重建 |
| `project/state.json` | 人/AI | 阶段、目标、nextActions、风险 |
| `project/debt.json` | Lead | 技术债台账（id/severity/owner） |
| `project/tasks/<id>.json` | 工具 | `task new/claim/close` |
| `project/tasks/<id>.context.md` | 工具 | `task pack` 生成 |
| `project/journal/`、`retro/` | 工具 | retro 产出 |
| `project/decisions/` | Lead | ADR，编号不复用 |
| `project/metrics/health.json` | 工具 | 验证后生成 |
| `contracts/`、`experience/records/` | 工具/Lead | 仅 game-forge |

## 5. 常见问题

| 现象 | 原因/处理 |
| --- | --- |
| `forge:status` 找不到 | 不在仓库内：`cd` 到含 `project/config.json` 的目录，或 `--repo <dir>` |
| handoff --check 报 HEAD 不一致 | 生成后又提交了；重跑 `npm run forge:handoff` |
| handoff 行数超限 | 精简 `project/journal/` 摘要 / 减少 keyFiles；上限在 `project/config.json` |
| task pack 太长 | 缩小任务写域（scope）或拆分任务卡 |
| 合并后 check 失败 | 先跑 `npm run forge -- check --json` 看具体 check id，再按提示修复 |

## 6. 会话命令顺序（最小版）

`@bash
npm run forge:status
npm run forge -- task list --status open
npm run forge -- task pack <id>
npm run forge -- task claim <id> --owner <name>
# ...干活 + 小步 commit + 验证...
npm run forge -- task close <id> --result "..."
npm run forge:retro -- --notes "..." --next "..."
npm run forge:handoff
npm run forge:handoff -- --check
`@

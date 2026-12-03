# HANDOFF · {{name}} · {{phase}}

## 0. 新会话开场白

读 AGENTS.md 和 HANDOFF.md，运行 `npm run metaf:status`；从 §2 继续。

## 1. 状态一句话

{{kindLabel}}项目 `{{name}}` 已由 `metaf init` 初始化，记忆层与 vendored kit 就位，等待第一轮迭代。

## 2. 目标与下一步

- G1（active）：完成第一个最小可用版本，验收命令见 project/config.json 的 acceptance。
- G2（active）：跑通任务卡 / retro / handoff 流程，让记忆留在仓库。

下一步：
1. 运行 `npm test` 与 `npm run metaf:doctor`，确认脚手架可用；
2. 在 README 写清验收命令与已知风险；
3. 用 `npm run metaf -- task new --title "..."` 建第一张任务卡，开始第一轮迭代。

## 3. 最近迭代

- 初始化：project/ 记忆层、AGENTS.md、HANDOFF、package.json 脚本与 vendored kit（`metaf/`）已生成。

## 4. 风险与技术债

- 暂无记录；遇到工具摩擦用 `npm run metaf -- retro --friction "tag: 描述"` 记录，已知问题进 project/debt.json。

## 5. 关键决策

- ADR-0001：采用 MetaForge 记忆层与 vendored kit（离线、零依赖、可升级）。

## 6. 验证与健康

- 验收：{{acceptanceSummary}}（完整命令见 project/config.json）。
- 健康：首次验收后运行 `npm run metaf:check`，健康快照写 project/metrics/health.json。
- 证据：暂无。

## 7. 仓库地图

- `AGENTS.md`：会话启动约束；`HANDOFF.md`：交接包（本文件）；
- `project/`：config/state/debt/tasks/retro/feedback/journal/decisions/metrics；
- `src/`、`test/`、`README.md`：业务代码与验收；
- `metaf/`：vendored kit；`.metaf/`：kitVersion 与 sha256 清单。

## 8. 协作约束摘要

- 见 AGENTS.md 的 `forge:constraints` 标记块：团队模式 / 写域隔离 / 小步提交 / 证据先行 / 兼容红线 / 交接。

## 9. 交接元数据

- 项目：{{name}}（kind={{kind}} · adapter={{adapter}}）
- 版本：metaf {{kitVersion}}（vendored kit）
- 生成时间：{{generatedAt}}
- git：{{gitInfo}}
- 说明：本文件由 `metaf init` 生成初始版；后续用 `npm run metaf:handoff` 重新生成。

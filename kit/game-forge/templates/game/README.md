# my-game · GameForge 高品质首版脚手架

从 game-forge 的 templates/game 复制出来的新游戏仓库骨架。**先立项，再写玩法代码。**

## 开工顺序（必做）

1. 读 [game-forge 的 KICKOFF 手册](../../docs/KICKOFF.md)（若用 dsh-forge-pack 创建，读 `forge-kit/docs/KICKOFF.md`）。
2. 填 `docs/GAME-BRIEF.md` / `docs/QUALITY-BAR.md` / `docs/PRODUCTION-PLAN.md` / `docs/ART-BIBLE.md` / `docs/EXPERIENCE-CONTRACT.md`，用户确认后开工（M0）。
3. 只做垂直切片：1 侠 / 1 章 / 1 Boss / 15–20 分钟；M1 验收通过前不扩范围。
4. 每步使用对应生产线门禁（见下）。

## 已包含

- `AGENTS.md`：会话启动约束（含 forge:constraints，task pack 会原样抽取）
- `project/`：state / config / debt / journal / metrics / tasks / retro / decisions；`project/assets/PROVENANCE.json` 素材来源清单
- `docs/`：ART-BIBLE、EXPERIENCE-CONTRACT、EXPERIENCE-ACCEPTANCE（感知状态矩阵 + 快照/真实数据门禁）、PLAYER-FEEDBACK（批量反馈分诊）（`/init` 生成的仓库还会有 GAME-BRIEF / QUALITY-BAR / PRODUCTION-PLAN）
- `project/snapshots.json`：快照确定性门禁配置（场景表 / 命令模板 / outDir / ignore）
- `src/content/*.example.js`：英雄 / 章节 / 成长 / 剧本示例（复制改名再填）
- `tools/`：美术生成与切图、媒体入库、叙事/内容校验、截图与确定性检查、局域网服务与匿名反馈、构建、部署
- `package.json`：forge:* 与 art:generate / art:slice / media:ingest / story:check / content:check / experience:check / snapshot:check / feedback-report

## 门禁（合并/发布前）

| 门禁 | 命令 |
| --- | --- |
| 工程 | `npm test` / `npm run check` / `npm run forge:check` |
| 内容契约 | `node tools/content-check.mjs`（发布前 `--strict`） |
| 叙事接线 | `node tools/story-check.mjs` |
| 音频/视频覆盖 | `node tools/media-ingest.mjs --dry-run` |
| 体验/感知 | `npm run experience:check` + `docs/EXPERIENCE-ACCEPTANCE.md` 矩阵回填 + 真人试玩/盲测证据进 `project/experience/ACCEPTANCE.json` |
| 快照确定性 | `npm run snapshot:check`（all 两遍 + 每场景单跑 sha256 一致）；先在 `project/snapshots.json` 填游戏自己的快照命令（参考 `examples/mini/snapshot.mjs`，模板命令是占位） |
| 真实数据 | `npm run feedback-report`（局域网匿名 JSONL 汇总；无数据为空报告） |

## 交接

- 开工：`npm run forge:status` → `task pack <id>`
- 收尾：`npm run forge:retro -- --notes "..." --next "..."` → `npm run forge:handoff` → 新会话第一句

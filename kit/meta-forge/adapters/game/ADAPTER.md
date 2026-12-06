# 适配器 · 游戏（game）

> 注册表：`lib/core/adapters.mjs` 的 `ADAPTERS.game`。适配器是**数据 + 约定**，不是代码插件；新增/修改领域先改注册表再改本文件。

| 字段 | 值 |
| --- | --- |
| name | `game` |
| label | 游戏 |
| requiredProjectFiles | `["docs/CONTRACT.md"]`（建议存在，缺失 warning） |
| checks | `["game-determinism", "game-forge-scripts", "game-no-deep-imports"]` |
| acceptanceHints | `validation, material, test, verify, screenshot, data, perf`（建议维度；material 不是 acceptance.kind） |
| acceptanceRequired | `validation, test`（v0.3 adapter-hints 必填；缺失 warning，可由项目 `checks` 升为 error） |
| productionHints | GAME-BRIEF / QUALITY-BAR / PRODUCTION-PLAN / ART-BIBLE / art-sources / PROVENANCE（v0.3 doctor 提示） |
| templates | `templates/game/` |
| experience | `true` |

## 1. 适用场景

- 游戏/可交互产品：需要确定性、无头截图、手感/性能、难度数据。
- 典型项目：GameForge 体系的两个在线游戏（`xiangqi-master`、`stardust-survivors`）。
- 领域特征：画面/交互是核心交付，玩家反馈与平衡数据必须进闭环。

## 2. 接入清单

1. `metaf adopt --dir <game-repo> --kind game`，确认 `adapter: "game"`。
2. 补 `docs/CONTRACT.md`（引擎/渲染与资源契约；缺失只 warning，不阻塞）。
3. 写 `config.acceptance`：必填 validation/test；建议 verify/screenshot/data/perf 至少各一条（缺失只进 check detail，不产生 warning；接入对应工具后可把 adapter-hints 升为 error）。
4. 接入截图场景脚本（场景清单进任务卡），无头或真机渲染。
5. 健康数据（测试数/bench/场景数/难度指标）写 `project/metrics/health.json`。
6. 玩家/用户反馈当轮进 `project/feedback/`，关联任务与 retro。
7. 材料层：`docs/ART-BIBLE.md`（风格圣经）+ `project/assets/PROVENANCE.json`（素材来源/授权/保真清单）+ `tools/art-sources.json`（原著参考/AI 生图清单）；story IP 必须有源材料输入，程序化占位标 `delivered:false`。见 spec/10 与 game-forge `docs/ART-PIPELINE.md`、`artkit/`。

## 3. 验收建议

- test：规则/引擎确定性（固定 seed、perft/基准局面）。
- verify：构建/导出面/资源清单可复现。
- screenshot：真实渲染截图，**人工查看**中文/溢出/层级/状态；场景脚本入库。
- data：难度校准/平衡数据，口径先定（认真局筛选、样本量、目标胜率带）。
- perf：帧时间/加载时间，达标阈值写进 health。
- 感知验收必做：解锁/成就/成长等要主动呈现（见 spec/04 §6、spec/07 §3）。
- 材料验收：盲测识别（剧情 IP ≥6/7）、风格一致性、来源/授权登记、占位符不得 `delivered:true`（见 spec/10、spec/09）。

## 4. 模板与生成

- init/adopt 使用 `templates/game/**` 作为骨架；缺失时回退通用骨架。
- `project/config.json` 的 `adapter` 字段写 `game`；缺省时由 kind 推断（game→game，toolkit/toolbox→toolkit，app/lib/research→同名，其余 generic）。
- 验收条目写进 `acceptance[]`，每条含 `id/cmd/kind/artifact`；kind 用 `test/verify/screenshot/data/perf`。

## 5. 检查项与门禁

- `adapter-hints`（v0.3）：按 acceptanceHints 中属于 acceptance.kind 枚举的部分检查覆盖——必填 `validation`/`test` 缺失 → warning + 可执行建议；非必填 `verify`/`screenshot`/`data`/`perf` 缺失只进 check.detail（info，不产生 warning）。
- `adapter-required`：docs/CONTRACT.md 必需（缺失 error）；`kickoff-evidence`：GAME-BRIEF/QUALITY-BAR 立项门禁（warning）。
- 门禁覆盖（v0.3）：`project/config.json` 的 `checks: {"<checkId>":"error"|"off"}`。新 game 项目模板默认 `feedback-evidence`/`validation-evidence` = error；`adapter-hints` 保持 warning，项目有截图/数据工具后可自行升 error。契约检查（schema-*/handoff-structure/keyfiles/agents-block/api-snapshot/budgets）不允许 off。
- `metaf doctor` 的 material/production hints（v0.3，只读 info/warn）：缺 GAME-BRIEF/QUALITY-BAR/PRODUCTION-PLAN/ART-BIBLE、存在玩家可见素材却缺 `project/assets/PROVENANCE.json`、缺 `tools/art-sources.json` 时给具体修复命令；不产生 error、不改变 exit 0。
- 领域检查 id（套件/项目提供）：["game-determinism", "game-forge-scripts", "game-no-deep-imports"]（`metaf check` 的 `adapter-required` 校验适配器一致性）。

## 6. 案例与参考

- 案例：`experience/cases/001-xiangqi/`（中国象棋三轮真实玩家反馈 → 感知验收/数据甄别/难度校准等元结论）。
- 案例：`experience/cases/002-qixia-10-100/`（七侠传内部全绿 × 玩家 10/100 → 双轨验收 + 材料与表征层）。
- 参考：game-forge LAB_OS v1 的 retro/health 字段（MetaForge 只读兼容）。
- templates/game/**：AGENTS + project/ + 截图/验证脚本占位。

## 7. 反模式

- 只测逻辑不测画面；或截图不看就宣称验收通过。
- 用程序拼色块/合成音效当美术与音乐交付；没有原著/AI 参考输入；素材无来源、无授权、不可盲测识别（七侠 10/100 案例）。
- 难度调参没有基线/样本量口径，凭手感。
- 把皮肤/成就做完不呈现给玩家（感知缺失）。
- 为通过检查把 health 写成永远 ok。

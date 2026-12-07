# MetaForge · 元锻造

> **对游戏，它是元元优化；对任何构建，它是可安装的心法。**
>
> 状态：**v0.4.0 已交付（2026-12-07）** · 工具调用效率专项（TCE）：`metaf eff` 采集/诊断/结构修复计划/预检/bench + 第 9 指标 `toolEfficiency` + `tool-efficiency` 门禁（opt-in） · 前序 v0.3.1：迭代环路效率（验收证据复用/reentryCost 2.0/测试卫生/L1 快照缓存） · 全量测试 204 项 0 fail、metaf check 28 项 0 error · 只读接入 game-forge / xiangqi-master / stardust-survivors · LAB_OS v1 兼容 0 error。

MetaForge 把 GameForge 两个真实游戏、多轮迭代中验证过的「心法」抽出来，做成**可以装进任何仓库**的零依赖工具链：

- **仓库即记忆**：会话会失忆，仓库不会。`metaf status / handoff / retro / task / pack` 把上下文从聊天迁进仓库。
- **反馈一等公民**：玩家/用户/测试的反馈结构化落盘，关联任务与复盘，闭环可追踪。
- **契约先行 + 可执行门禁**：约束写进契约，再用 `metaf check` 变成可执行的红色。
- **工具调用效率（TCE）**：>5s 阻塞命令从「靠提醒」变成可测量、可门禁：`metaf eff` 采集/诊断/结构修复 + 第 9 指标 + `tool-efficiency` 检查（opt-in，旧项目零迁移）。
- **经验回流**：多个项目 retro → 聚合 → 方法升级；方法本身有**元指标**（迭代速度、回接成本、反馈闭环率、摩擦复现率、工具调用效率），用来优化"优化过程"本身。
- **适配器**：游戏、应用、库、研究……同一套心法，不同领域只换适配器与模板。
- **可升级**：`metaf init / adopt / upgrade / doctor`，零运行时依赖，工具随项目走。

## 三层元迭代

    L0 元方法（本仓库）      MetaForge：记忆/交接/反馈/经验/团队/验收/度量
    L1 领域套件              GameForge：引擎/资产/技能/模板（本项目第一个适配器与案例来源）
    L2 真实产品              《星屑幸存者》《弈境·中国象棋》

L2 的经验喂给 L1，L1 的元经验喂给 L0；L0 的升级又能反向加速 L1/L2。

**完整操作手册**（玩家反馈回来之后，三个仓库之间怎么流转、每步敲什么命令）：[docs/THREE-REPO-LOOP.md](docs/THREE-REPO-LOOP.md)；可执行演练：`bash scripts/demo-three-repo-loop.sh --keep`。
判断归属：**换一个领域还成立吗？** 成立放 L0；只在某领域成立放 L1；只是该产品放 L2。

## v0.4 能力增量（工具调用效率 TCE）

> 触发：大模型执行工具调用经常跑 >5s 命令，靠人盯与提示词提醒无效。把「采集→诊断→结构修复→门禁」做成工程对象：本机 203 个 DSH 会话 / 25,358 次分派实测，8% 的慢调用吃掉 83% 的 shell 阻塞时间，86% 的长进程仍在前台等待。决策 [ADR-0010](project/decisions/ADR-0010-tool-call-efficiency.md)、心法 [spec/12](spec/12-tool-efficiency.md)、格式 [contracts/FORMATS.md §19](contracts/FORMATS.md)、命令 [contracts/CLI.md §3.10](contracts/CLI.md)。

| 能力 | 内容 | 入口 |
| --- | --- | --- |
| 遥测采集 | DSH session（Node≥24 zstd）或通用 JSONL；`blockedMs`/`runtimeMs` 分离、前台/后台区分、按 session 增量 | `metaf eff ingest` |
| 诊断报告 | 11 个具体类 + other 分类、慢调用 top、重复命令家族单列、方向性估算（显式标 estimate） | `metaf eff report` / `eff top` |
| 单命令预检 | 按历史匹配给建议执行模式（前台/后台）与可选更快写法，不执行命令 | `metaf eff advise --cmd "<cmd>"` |
| 结构修复 | finding → plan item（后台优先/范围收窄/证据复用/批处理/工具选择/预算/例外），`--promote` 落 feedback（source=telemetry） | `metaf eff plan [--promote]` |
| 基准与预算 | 串行空闲 bench 实测 median/p95，对照 `config.efficiency.budgets` | `metaf eff bench -- <cmd>` |
| 第 9 指标 | `toolEfficiency`：slowRatio/p95/slowTimeShare/前台长调用/未闭环 finding；数据不足 unknown | `metaf metrics` |
| 门禁 | check 项 `tool-efficiency`：报告缺失/过期、超预算、10 天未闭环 finding、bench 回归；默认 warning，可升级 error | `metaf check` |
| opt-in | `project/config.json` 的 `efficiency` 全字段可选；未启用项目零影响 | [spec/12 §7.2](spec/12-tool-efficiency.md) |

## v0.2 能力增量（经验覆盖与数据闭环）

> 本轮把象棋两天真实迭代（v1.4→v1.7）的经验上浮进 L0：从“测试全绿”推进到“矩阵完整 + 独立审计 + 证据可复跑 + 数据可回归”。

| 能力 | 内容 | 入口 |
| --- | --- | --- |
| 覆盖缺口型假阳性 | 感知状态矩阵（状态 → 场景 → 证据 → 断言），矩阵缺项 = 工程轨未完成、发布阻塞 | [spec/09 §2.5](spec/09-experience-validation.md) |
| 发布前独立审计 | fresh-context verifier 查恒真断言/快照污染/不可达 UI/证据不符，P0/P1 修复后才发布 | [spec/07 §3.6](spec/07-acceptance.md) |
| 确定性证据 | dpr2 终图、单场景=all、固定 deviceId/时钟、场景清单冻结；AI/提示/教练类验收面 | [spec/07 §3/§3.7/§6](spec/07-acceptance.md) |
| 批量反馈分诊 | 一次试玩 → fingerprint 去重 → A/B/C 批次 → 决策点建议默认值 → 每批一次发布窗口 | [spec/04 §7](spec/04-feedback.md) |
| 真实数据闭环 | 上传对局（moves 必选）→ 六步 triage → 回归矩阵 → close(verifiedBy) | [spec/04 §8](spec/04-feedback.md) |
| 批次与顺延纪律 | 可独立验收批次、每批原子发布、顺延留痕、跳过版本声明 | [spec/11 §5.5](spec/11-kickoff-production.md) |
| 第 8 元指标 | validationCoverage / falseGreenRate + 趋势（metrics/history.jsonl） | [spec/08 §2/§3](spec/08-metrics.md)、contracts/FORMATS.md §16 |
| 新案例 | 象棋两天真实迭代：覆盖缺口/独立审计/批次交付/数据闭环 | [experience/cases/003](experience/cases/003-xiangqi-player-data-loop/CASE.md) |

说明：第 8 指标与 `feedback-evidence` 检查由本波实现落地；字段/命令口径以 `contracts/FORMATS.md §16` 与 `metaf check` 清单为准。

## v0.3.1 能力增量（迭代环路效率专项）

> 触发：用户反馈「中国象棋最近几轮迭代明显变慢」。实测先排除游戏运行回归（空闲 bench 4.52ms/帧、aibench PASS；并发时 aibench 9 局面假红），定位到**验证重复执行、回接成本盲区、测试临时目录累积**三类「多次迭代后变慢」问题。证据与 before/after 见 [效率基线](docs/EFFICIENCY-PROFILE-2026-12-05.md)；决策见 [ADR-0009](project/decisions/ADR-0009-iteration-efficiency.md)，L2 迁移清单见 [RFC-20261205-02](experience/rfcs/RFC-20261205-02-iteration-efficiency.md)。

| 能力 | 内容 | 入口 |
| --- | --- | --- |
| 验收 profile | 按改动风险选 fast / full gate；跳过必须写理由；删除「同一测试连续 3 次全绿」旧规则 | [spec/07 §2.5](spec/07-acceptance.md) |
| 一次执行、多处证据复用 | 同一 suite 一轮 ≤1 次；verify/发布只校验证据（test JSON、快照 meta+sha256、bench JSON）与构建绑定；计时类串行 | [spec/07 §6.5](spec/07-acceptance.md) |
| reentryCost 2.0 | HANDOFF+AGENTS+state 全量回接成本 + 三分项 + 阈值 8k/14k；象棋实测 17 645 tok bad（旧指标低估 4.2×） | [spec/08 §2.1](spec/08-metrics.md)、[FORMATS §16](contracts/FORMATS.md) |
| 测试临时目录卫生 | test/.tmp 770 目录/63MB → 0；pretest 白名单清理 + 7 条卫生回归测试；全量测试后残留 0 | `scripts/clean-tmp.mjs` |
| L1 快照门禁增量缓存 | 模板 snapshot-check 构建指纹缓存 + `--force`：无变更热跑 0 渲染（8 场景 fixture 1795ms→17ms，×105） | game-forge `templates/game/tools/snapshot-check.mjs` |
| 效率基线 | 象棋单轮完整验收**同会话实测 464.9s → 227.7s（-51%）**；无变更轮快照门禁 ≈0s；含确定性/计时噪声观测 | [docs/EFFICIENCY-PROFILE](docs/EFFICIENCY-PROFILE-2026-12-05.md) §6 |

## v0.3 能力增量（接入试点与可配置门禁）

> 本轮把「适配器 hints 只写在文档里没人用」「upgrade 只能整文件保留」「只读看接入项目指标会被写文件」三个缺口补成可执行能力；证据见 [案例 004](experience/cases/004-adapter-pilot/CASE.md) 与 [ADR-0008](project/decisions/ADR-0008-v03-gates-adapter-hints-and-merge.md)。

| 能力 | 内容 | 入口 |
| --- | --- | --- |
| 项目可配置硬门禁 | `project/config.json` 的 `checks: {"<checkId>":"error"\|"off"}`：warning 升 error / 跳过非契约检查；旧项目零迁移 | [contracts/FORMATS.md §4/§12](contracts/FORMATS.md) |
| adapter-hints | 按 adapter 的 `acceptanceRequired` 检查验收 kind 覆盖（game/app = validation+test），缺项 warning + 可执行建议 | `metaf check` |
| material/production hints | doctor 只读提示 game/app 缺 GAME-BRIEF/QUALITY-BAR/PRODUCTION-PLAN/ART-BIBLE/PROVENANCE 等材料与制作证据 | `metaf doctor` |
| 新 game 模板硬门禁 | 新 init game 项目默认 `feedback-evidence`/`validation-evidence` = error | `metaf init --kind game` |
| upgrade 三方合并 | `.metaf/base/` 上游快照 + 行级三方合并；冲突保留本地并把上游候选写 `.metaf/conflicts/` | `metaf upgrade` |
| 只读指标观察 | `metrics --readonly` 零写入评估接入项目（第 8 指标回填观察） | [spec/08 §3](spec/08-metrics.md) |
| 真实观察数据 | xiangqi 7/12=0.583 bad（high 无证据 2，待回填 5 条）· game-forge 6/6 ok · stardust unknown | [案例 004](experience/cases/004-adapter-pilot/CASE.md) |

## 快速开始（在本仓库内自举）

    node bin/metaf.mjs status          # 当前阶段/目标/下一步/任务/反馈/健康（≤40 行）
    node bin/metaf.mjs handoff         # 生成 HANDOFF.md（新会话唯一入口）
    node bin/metaf.mjs handoff --check # 校验交接格式/行数/占位符（exit 1 = 不合格）
    node bin/metaf.mjs retro --notes "..." --next "..." --friction "tooling: ..."
    node bin/metaf.mjs task list       # 任务卡；task pack <id> 生成 ≤120 行上下文包
    node bin/metaf.mjs feedback add --summary "..." --source player --tag perception
    node bin/metaf.mjs check           # 契约/格式/交接/适配器检查
    node bin/metaf.mjs metrics         # 元指标：迭代速度/回接成本/反馈闭环/摩擦复现/工具调用效率（9 指标）
    node bin/metaf.mjs metrics --readonly  # 零写入只读评估（观察接入项目用）
    node bin/metaf.mjs eff ingest      # 工具调用遥测采集（默认 DSH session；JSONL 用 --source jsonl --in <file>）
    node bin/metaf.mjs eff report      # 慢调用/重复命令诊断（分类、分位、方向性估算）
    node bin/metaf.mjs eff advise --cmd "npm test"  # 单命令预检：建议前台/后台与更快写法
    node bin/metaf.mjs eff plan --promote           # 结构修复计划 → feedback（source=telemetry）
    node bin/metaf.mjs eff check       # 工具效率门禁（metaf check 的 tool-efficiency 同源）
    node bin/metaf.mjs lab sync        # 跨项目经验聚合 → experience/REPORT.md

## 装进一个新项目 / 接入已有项目

    node bin/metaf.mjs init --kind app --name my-app --dir ../my-app
    node bin/metaf.mjs adopt --kind game --dir ../existing-repo   # 已有仓库只补记忆层，不动源码
    node bin/metaf.mjs upgrade --check                            # 检查版本漂移/可自动合并/冲突
    node bin/metaf.mjs upgrade                                    # 升级 vendored kit（三方合并，冲突留候选）
    node bin/metaf.mjs doctor                                     # 接入健康诊断

适配器：`generic | game | app | lib | research | toolkit`（注册表 `lib/core/adapters.mjs`，
说明 `adapters/<name>/ADAPTER.md`，模板 `templates/<name>/`）。

## 文档地图

| 文件 | 作用 | 什么时候读 |
| --- | --- | --- |
| `AGENTS.md` | 会话启动约束（每个新会话第一个文件） | 开局 |
| `HANDOFF.md` | 交接包：阶段/目标/下一步/风险/决策/健康 | 新会话开工 |
| `spec/00-principles.md` | 心法总纲：七条原则、三层元迭代、反模式 | 理解为什么 |
| `spec/01-memory.md` | 记忆模型 L0-L3、单一真相源、生成物 | 决定"写哪"时 |
| `spec/02-session-lifecycle.md` | 开局/迭代/交接/新会话协议 | 每个会话 |
| `spec/03-contracts.md` | 契约/检查/预算/版本与兼容 | 改接口/格式时 |
| `spec/04-feedback.md` | 反馈闭环与感知验收 | 收到反馈时 |
| `spec/05-experience.md` | 经验回流/RFC/案例库 | 每轮 retro 后 |
| `docs/THREE-REPO-LOOP.md` | **三层仓库实操环路**：L2→L1→L0 的命令清单、升级/回滚、演练与当前状态 | 玩家反馈回来 / 跨仓升级时 |
| `spec/06-team.md` | Lead/队友/写域/worktree/报告格式 | 团队并行前 |
| `spec/07-acceptance.md` | WYSIWYG/截图/数据/难度校准/测试稳定性 | 验收前 |
| `spec/08-metrics.md` | 九个元指标（含 validationCoverage/toolEfficiency）/阈值/动作/趋势/诚实性 | 收尾与复盘 |
| `spec/09-experience-validation.md` | 双轨验收/体验契约/感知状态矩阵/假阳性 | 验收与发布前 |
| `spec/10-material-representation.md` | 素材来源/表征保真/占位纪律 | 内容生产前 |
| `spec/11-kickoff-production.md` | 立项 M0-M4/质量基准/范围与批次纪律 | 立项与阶段门禁 |
| `spec/12-tool-efficiency.md` | 工具调用效率（TCE）：blockedMs 口径/11 个具体类 + other（repeat-family 单列）/修复配方/阈值标定/闭环/opt-in 采用 | 命令慢、效率专项、接 eff 门禁 |
| `contracts/CLI.md` | 命令契约（实现按此） | 用/改 CLI |
| `contracts/FORMATS.md` | 所有 JSON 格式契约（兼容 LAB_OS v1） | 写文件格式 |
| `skill/meta-forge/SKILL.md` | 给 DSH Agent 的使用技能 + 5 篇 references | 让 Agent 接入/迭代 |
| `adapters/*/ADAPTER.md` | 六个领域适配器：接入清单/验收建议/模板/案例 | 选/换适配器 |
| `experience/` | 跨项目经验记录、REPORT、元案例（`cases/001-xiangqi`） | 方法升级 |
| `metrics/` | 元指标快照（由 `metaf metrics` 生成） | 看趋势 |
| `lib/` + `bin/metaf.mjs` | 零依赖实现（本项目自己用自己） | 需要改工具 |
| `project/` | 本项目自己的记忆（state/journal/decisions/debt/tasks/retro/feedback/metrics） | 本项目状态 |

## 元案例

- `experience/cases/001-xiangqi/`：中国象棋三轮真实玩家反馈（感知缺失 / 难度错位 / 数据导出）
  → 元结论：感知验收、口头自评 vs 行为数据、难度硬门禁与真实样本、外部证据可读性、摩擦复现 ≥2 固化。
  含 `CASE.md`、3 条结构化 `feedback/*.json`、`meta-lessons.md`。
- `experience/cases/002-qixia-10-100/`：七侠传 v0.1 内部 10/10 全绿、玩家 10/100 → 双轨验收/体验契约/材料与表征层。
- `experience/cases/003-xiangqi-player-data-loop/`：象棋两天真实迭代（覆盖缺口型假阳性 / 独立审计 / 批次分诊 / 真实数据闭环）
  → 元结论：感知状态矩阵、fresh-context verifier、A/B/C 批次与顺延纪律、moves 数据 triage、第 8 指标量化假阳性风险。
  含 `CASE.md`、5 条原始 `feedback/*.json` 副本、`meta-lessons.md`。
- `experience/cases/004-adapter-pilot/`：adapter 试点（game-forge toolkit + xiangqi game 只读 adopt/doctor/check）
  → 元结论：hints 数据必须有消费者、material 不是 acceptance.kind、doctor 要能发现材料/制作证据缺口、只读观察要零写入。

## 与 game-forge 的关系

- `game-forge` 是 L1 领域套件，也是本项目的**第一个案例来源**与**兼容性基准**（LAB_OS v1 schema/CLI）。
- v0.1 保持两仓独立演进：MetaForge 抽取并推广 game-forge 已验证的 Lab OS；game-forge v0.3 继续自带 CLI（不破坏两个在线游戏）。
- 收敛路径见 `project/decisions/ADR-0001-extract-lab-os.md`：未来 game-forge 通过 `metaf adopt`/适配器接入，MetaForge 成为其记忆/反馈/经验层的上游。

## 原则速记

1. 记忆在仓库，不在聊天。2. 契约先行，可执行优于描述。3. 反馈一等公民。4. 渐进披露（L0 HANDOFF → L1 AGENTS/state → L2 任务包 → L3 代码）。5. 单一真相源，生成物不手写。6. 每个项目可接入、可升级、可移除。7. 方法自己必须可测量。
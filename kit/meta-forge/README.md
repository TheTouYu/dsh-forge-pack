# MetaForge · 元锻造

> **对游戏，它是元元优化；对任何构建，它是可安装的心法。**
>
> 状态：**v0.1.0 已交付（2026-12-03）** · 88/88 测试 · 已只读接入 game-forge / xiangqi-master / stardust-survivors（retro 7 · feedback 6）· LAB_OS v1 兼容 0 error。

MetaForge 把 GameForge 两个真实游戏、多轮迭代中验证过的「心法」抽出来，做成**可以装进任何仓库**的零依赖工具链：

- **仓库即记忆**：会话会失忆，仓库不会。`metaf status / handoff / retro / task / pack` 把上下文从聊天迁进仓库。
- **反馈一等公民**：玩家/用户/测试的反馈结构化落盘，关联任务与复盘，闭环可追踪。
- **契约先行 + 可执行门禁**：约束写进契约，再用 `metaf check` 变成可执行的红色。
- **经验回流**：多个项目 retro → 聚合 → 方法升级；方法本身有**元指标**（迭代速度、回接成本、反馈闭环率、摩擦复现率），用来优化"优化过程"本身。
- **适配器**：游戏、应用、库、研究……同一套心法，不同领域只换适配器与模板。
- **可升级**：`metaf init / adopt / upgrade / doctor`，零运行时依赖，工具随项目走。

## 三层元迭代

    L0 元方法（本仓库）      MetaForge：记忆/交接/反馈/经验/团队/验收/度量
    L1 领域套件              GameForge：引擎/资产/技能/模板（本项目第一个适配器与案例来源）
    L2 真实产品              《星屑幸存者》《弈境·中国象棋》

L2 的经验喂给 L1，L1 的元经验喂给 L0；L0 的升级又能反向加速 L1/L2。

**完整操作手册**（玩家反馈回来之后，三个仓库之间怎么流转、每步敲什么命令）：[docs/THREE-REPO-LOOP.md](docs/THREE-REPO-LOOP.md)；可执行演练：`bash scripts/demo-three-repo-loop.sh --keep`。
判断归属：**换一个领域还成立吗？** 成立放 L0；只在某领域成立放 L1；只是该产品放 L2。

## 快速开始（在本仓库内自举）

    node bin/metaf.mjs status          # 当前阶段/目标/下一步/任务/反馈/健康（≤40 行）
    node bin/metaf.mjs handoff         # 生成 HANDOFF.md（新会话唯一入口）
    node bin/metaf.mjs handoff --check # 校验交接格式/行数/占位符（exit 1 = 不合格）
    node bin/metaf.mjs retro --notes "..." --next "..." --friction "tooling: ..."
    node bin/metaf.mjs task list       # 任务卡；task pack <id> 生成 ≤120 行上下文包
    node bin/metaf.mjs feedback add --summary "..." --source player --tag perception
    node bin/metaf.mjs check           # 契约/格式/交接/适配器检查
    node bin/metaf.mjs metrics         # 元指标：迭代速度/回接成本/反馈闭环/摩擦复现
    node bin/metaf.mjs lab sync        # 跨项目经验聚合 → experience/REPORT.md

## 装进一个新项目 / 接入已有项目

    node bin/metaf.mjs init --kind app --name my-app --dir ../my-app
    node bin/metaf.mjs adopt --kind game --dir ../existing-repo   # 已有仓库只补记忆层，不动源码
    node bin/metaf.mjs upgrade --check                            # 检查工具版本漂移
    node bin/metaf.mjs doctor                                     # 接入健康诊断

适配器：`generic | game | app | lib | research | toolkit | qianxing`（注册表 `lib/core/adapters.mjs`，
说明 `adapters/<name>/ADAPTER.md`，模板 `templates/<name>/`）。

千星奇域（`--kind qianxing`）是第 7 个 kind：不持 canvas 引擎，玩法跑在宿主里，由套件
`forge-kit/` 提供知识库与 build/plan/apply；宿主路径只来自 `qianxing.config.json` 或
`QIANXING_HOST_ROOT`/`QIANXING_HOST`（缺宿主/套件只 warning，不阻塞设计阶段）。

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
| `spec/08-metrics.md` | 元指标定义/阈值/动作/诚实性 | 收尾与复盘 |
| `contracts/CLI.md` | 命令契约（实现按此） | 用/改 CLI |
| `contracts/FORMATS.md` | 所有 JSON 格式契约（兼容 LAB_OS v1） | 写文件格式 |
| `skill/meta-forge/SKILL.md` | 给 DSH Agent 的使用技能 + 5 篇 references | 让 Agent 接入/迭代 |
| `adapters/*/ADAPTER.md` | 七个领域适配器（含千星）：接入清单/验收建议/模板/案例 | 选/换适配器 |
| `experience/` | 跨项目经验记录、REPORT、元案例（`cases/001-xiangqi`） | 方法升级 |
| `metrics/` | 元指标快照（由 `metaf metrics` 生成） | 看趋势 |
| `lib/` + `bin/metaf.mjs` | 零依赖实现（本项目自己用自己） | 需要改工具 |
| `project/` | 本项目自己的记忆（state/journal/decisions/debt/tasks/retro/feedback/metrics） | 本项目状态 |

## 元案例

- `experience/cases/001-xiangqi/`：中国象棋三轮真实玩家反馈（感知缺失 / 难度错位 / 数据导出）
  → 元结论：感知验收、口头自评 vs 行为数据、难度硬门禁与真实样本、外部证据可读性、摩擦复现 ≥2 固化。
  含 `CASE.md`、3 条结构化 `feedback/*.json`、`meta-lessons.md`。

## 与 game-forge 的关系

- `game-forge` 是 L1 领域套件，也是本项目的**第一个案例来源**与**兼容性基准**（LAB_OS v1 schema/CLI）。
- v0.1 保持两仓独立演进：MetaForge 抽取并推广 game-forge 已验证的 Lab OS；game-forge v0.3 继续自带 CLI（不破坏两个在线游戏）。
- 收敛路径见 `project/decisions/ADR-0001-extract-lab-os.md`：未来 game-forge 通过 `metaf adopt`/适配器接入，MetaForge 成为其记忆/反馈/经验层的上游。

## 原则速记

1. 记忆在仓库，不在聊天。2. 契约先行，可执行优于描述。3. 反馈一等公民。4. 渐进披露（L0 HANDOFF → L1 AGENTS/state → L2 任务包 → L3 代码）。5. 单一真相源，生成物不手写。6. 每个项目可接入、可升级、可移除。7. 方法自己必须可测量。
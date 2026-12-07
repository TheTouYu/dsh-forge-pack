# 08 · 元指标（让"优化过程"可测量）

> 落地 ADR-0003 与原则 7「元元优化」。指标只依赖仓库事实（git/文件/JSON），每个指标必须映射一个可执行动作；**数据不足记为 unknown，不许猜**。

## 1. 原则

1. 指标是仪表盘，不是 KPI：不参与产品验收，不因指标好看降低验收标准。
2. 只读：`metaf metrics` 不写项目状态；快照写到 `metrics/`。
3. 可行动：每条输出 value + 阈值 + status（ok/warn/bad/unknown）+ 一句 action。
4. 诚实：样本量、偏差、unknown 都要显式写出。
5. 阈值来自契约/ADR（本项目为 ADR-0003），不临时拍脑袋。

## 2. 九个指标（定义 / 数据源 / 阈值 / 动作）

| # | 指标 | 定义（数据源） | 建议阈值 | 映射动作 |
| --- | --- | --- | --- | --- |
| 1 | iterationVelocity | 每轮 retro 的 commits、平均跨天数、距上次 retro 天数（retro + git） | avgCommits 8-20 且 daysSinceLastRetro ≤2 → ok；<5 或 >25、>3 天 → warn | 拆小/合并任务、缩短迭代、补 retro |
| 2 | reentryCost 2.0 | 全量回接成本 = HANDOFF + AGENTS.md + project/state.json 的 tokenEstimate 总和；保留 HANDOFF 行数/旧 token/head 漂移/年龄字段（HANDOFF + AGENTS.md + state.json + git） | reentryTokens ≤8000、HANDOFF ≤max 行、启动文件齐全 → ok；8000-14000、HANDOFF 超行或缺失启动文件 → warn；>14000 或 HANDOFF 超 max×1.2 → bad；无 HANDOFF → unknown | 压缩最大分项：AGENTS 迁 docs/、state 大字段迁 project/metrics/health.json、重生成 handoff；改完重跑 metaf metrics 复验 |
| 3 | feedbackClosure | open/fixed/highOpen/中位关闭小时（feedback） | highOpen=0 且 median ≤48h → ok；high 久开 → warn/bad | high 升级优先级、本周排任务 |
| 4 | frictionRecurrence | 归一化摩擦的复现次数与项目数（retro + experience） | 最大复现 <2 → ok；=2 → warn；≥3 → bad | 开 RFC、改模板/检查、加测试 |
| 5 | acceptanceCoverage | acceptance 条目数、health 检查通过率、是否落后 HEAD（config/health） | ≥3 条、passing ≥80%、不 stale → ok；stale → warn | 补检查、重跑验收、更新 health |
| 6 | methodDrift | 本项目与已接入项目 kit/schema 版本分布（.metaf + experience） | outdated=0 → ok；1-2 → warn；>2 → bad | `upgrade`/迁移、更新接入项目 |
| 7 | teamThroughput | done/open/claimed/unowned、平均关闭小时（tasks） | unowned=0 且 avg ≤24h → ok；unowned>0 → warn | 立即分配/关闭无主任务 |
| 8 | validationCoverage / falseGreenRate | 只看 `source ∈ {player, user}` 且已关闭的反馈：`withEvidence` = `resolution.verifiedBy` 非空；`coverage = withEvidence / closed`；`falseGreenRate = 1 - coverage`；`highUnverified` = severity=high 且无证据的已关闭数（feedback，本仓库 + 已接入项目聚合） | coverage ≥0.9 且 highUnverified=0 → ok；<0.9 或 highUnverified>0 → warn；<0.6 或 highUnverified≥2 → bad；无玩家反馈 → unknown | 回填可读证据 / 重开反馈 / 通知项目补 verifiedBy |
| 9 | toolEfficiency | 工具调用阻塞效率：`project/efficiency/report.v1.json` 的窗口统计（shellCalls/slowCalls/slowRatio/p95Ms/slowTimeShare/foregroundLongCalls/backgroundedLongCalls/openFindings）（DSH 会话遥测或通用 JSONL；FORMATS §19） | 未启用/无报告 → unknown（opt-in）；shellCalls < minCalls → unknown；slowRatio ≤8% 且 p95 ≤8s 且无前台 >60s → ok；slowRatio >8% 或 p95 >8s 或有前台 >60s → warn；slowRatio >15% 或 p95 >20s 或有前台 >120s → bad；报告过期（> max(2×windowDays,7d)）至少 warn | 运行 `metaf eff ingest && metaf eff report`；按 report 的 top finding 做结构修复（后台优先/范围收窄/证据复用/批处理），`metaf eff plan --promote` 落 feedback，`metaf check` 验证 trend；改完重跑 metrics 复验 |

### 2.1 reentryCost 2.0：全量回接成本（v0.3.1 / ADR-0009）

- 背景：v0.3 及以前 `reentryCost` 只统计 HANDOFF（象棋 4 166 tok），而新会话实际必读 `HANDOFF + AGENTS.md + project/state.json` = 17 645 tok，**低估 4.2×**；象棋 AGENTS.md 21.8KB、state.json 24.6KB（其中 metrics 字段 7.2KB 与 health.json 重复）的膨胀在指标层完全不可见。这是「多次迭代后变慢」的元认知盲区（基线见 [docs/EFFICIENCY-PROFILE-2026-12-05.md](../docs/EFFICIENCY-PROFILE-2026-12-05.md) §2）。
- 口径：`reentryTokens = tokenEstimate(HANDOFF) + tokenEstimate(AGENTS.md) + tokenEstimate(project/state.json)`；`tokenEstimate` 与 HANDOFF.json 同口径（CJK/全角字符 = 1、ASCII = 0.25，见 `lib/core/util.mjs`）。HANDOFF 分项沿用 `HANDOFF.json.stats.tokenEstimate`（与旧 `tokenEstimate` 字段同值）；AGENTS/state 读原始文件文本估算（与 Agent 实际读入一致）。
- 缺失处理：AGENTS.md 或 project/state.json 不存在 → `breakdown` 对应分项 `null`（unknown），`reentryTokens` 只累加已知分项，status 至少 `warn`，action 要求用 `metaf adopt`/`metaf init` 补齐；**没有 HANDOFF → unknown**（无交接包不猜总量）。旧 4 字段 `handoffLines/tokenEstimate/headDrift/ageHours` 语义与取值不变。
- 阈值与理由（2026-12-05 三项目实测，tokenEstimate 同口径）：

| 项目 | HANDOFF | AGENTS.md | state.json | reentryTokens | status |
| --- | --- | --- | --- | --- | --- |
| meta-forge（L0） | 2 855 | 835 | 2 119 | **5 809** | ok |
| game-forge（L1） | 4 079 | 899 | 1 885 | **6 863** | ok |
| xiangqi-master（L2） | 4 166 | 6 491 | 6 988 | **17 645** | bad |

> 口径（verifier P2 收口）：本表是**阈值标定证据**，取自 2026-12-05 交付提交时点；HANDOFF 分项随每次 `metaf handoff` 重生成会小幅漂移（±5%），**不要**为了让表格与当前值逐字相等而反复回填。实时值一律以 `metaf metrics --readonly --json` 复算为准，status 结论按阈值判定不受漂移影响。

  - ok ≤ 8 000 tok：最大健康样本 game-forge 6 863 只占 86%，留 ~14% 增长余量（标定时 6 559/82%，结论一致）；8k 也是新会话能接受的启动上下文预算。
  - warn ≤ 14 000 tok：≈ 2× 基线（允许健康增长），超过即应压缩；14k 是「一次新增必读内容」的容忍上限，不是目标。
  - bad > 14 000 tok：象棋 17 645 实测落入 bad，正好暴露旧指标的 4.2× 低估；把阈值调高到「不再报红」等于再次掩盖膨胀，禁止。
  - HANDOFF 行数超 `config.handoff.maxLines`（1-1.2×）→ warn、超 1.2× → bad（结构性信号，保留）；`headDrift`/`ageHours` 保留为 value 字段但**不再驱动 status**：漂移与新鲜度已由 `metaf check` 的 `handoff-freshness` 门禁负责，指标聚焦「上下文体积」，避免同一事实两处重复告警。
- 动作必须可执行且指向最大分项：AGENTS 膨胀 → 把流程/历史细节迁到 `docs/`，AGENTS 只保留启动约束与导航；state 膨胀 → 把 `metrics`/历史明细迁到 `project/metrics/health.json` 与 `project/` 子文件，state 只留引用；HANDOFF 膨胀 → 重跑 `metaf handoff` 只留 L0；改完 `metaf metrics --readonly --json` 复验。
- 兼容：新增字段为可选扩展（旧读取器忽略），`metrics/history.jsonl` 旧快照行可直接读（缺 `reentryTokens/breakdown` 时对比显示 `—`）；`--readonly` 仍零写入。阈值调整必须记 ADR/retro（本条即 ADR-0009）。

### 2.2 toolEfficiency：工具调用阻塞效率（v0.4 / ADR-0010）

- 背景：工具调用层的低效长期不可见。2026-12-07 本机 203 个 DSH 会话 / 25,358 次工具分派实测：17,127 次 shell 调用中 1,367 次阻塞 ≥5s（8.0%），却占 shell 阻塞时间 83%；长进程只有 14.4% 被正确后台化；重复命令家族 996 个占 29% 阻塞时间（证据见 [docs/TOOL-EFFICIENCY-BASELINE-2026-12-07.md](../docs/TOOL-EFFICIENCY-BASELINE-2026-12-07.md)、ADR-0010）。
- 口径：`blockedMs`=分派开始到结果返回模型（模型被阻塞时间），不是进程运行时间；后台任务的 runtime 不计入慢调用；非 shell 等待（wait_agent/job_output）单列不计入 shell 慢调用率；窗口默认 7 天；数据不足（无报告、样本 < minCalls）→ unknown，不猜。
- 阈值与理由：slowMs=5000 是用户可感知的阻塞阈值；slowRatio 8%/15% 依据本机项目分布（中位 8.8%、p75 14.7%）标定，8% 低于中位、15% 覆盖 p75；p95 8s/20s 对应「常见命令 p95 接近 5s、可接受上限 20s」；单次前台 60s warn / 120s error 级信号（真实长任务应后台化，而不是禁止）。阈值可由项目 `config.efficiency` 覆盖，但不得为变绿调高（ADR/retro 留痕）。
- 数据源与产出：`metaf eff ingest`（DSH session 或 `--source jsonl`）→ `project/efficiency/calls.v1.jsonl`；`metaf eff report` → `report.v1.json` + `REPORT.md`；指标只读报告，不重算、不写项目状态（`metrics --readonly` 语义不变）。报告缺失/过期 → unknown 或 warn；未启用 efficiency 的项目 → unknown + opt-in 动作，不视为失败。
- 动作必须可执行：指向报告 top finding 与复跑命令；warn/bad 必须进 nextActions、任务卡或 `metaf eff plan --promote` 生成的 feedback；只改阈值不改行为视为无效动作（spec/12 §5）。
- 第 9 指标旧快照兼容：history.jsonl 旧行缺少 toolEfficiency 时对比显示 unknown，不阻塞旧读取器（FORMATS §16）。

## 3. 运行与快照

- `metaf metrics` → human 报告；`--json` → `{schemaVersion, generatedAt, project, metrics{}, actions[]}`。
- `--out` 写 `metrics/method.json`，人读报告写 `metrics/METHOD-REPORT.md`。
- `--readonly`（v0.3）：零写入只读评估，不写 method.json/METHOD-REPORT.md/history.jsonl；用于只读观察被接入项目（如 xiangqi/stardust 的 verifiedBy 回填），不改目标仓库。
- **趋势存储**：每次 `metaf metrics` 追加一行到 `metrics/history.jsonl`（`generatedAt` + 各指标 status + 关键值；`--no-history` 可关），报告增“与上次对比”（变好/变坏/持平 + 原因）。历史文件是生成物不手改；关闭趋势只影响下一次写入，不删除已有行。
- 趋势比绝对值重要：每次快照与上次对比；指标改善/恶化都要有解释。
- 报告只列可动作项：warn/bad 的 action 必须有任务卡或命令。

## 4. 诚实性规则（硬约束）

- `unknown` 合法：数据不足（无 retro/无 feedback/样本 <阈值）就报 unknown，不编造。
- 样本量注记：1 个项目/1 轮 retro 的结论标"方向参考"，不能当普遍规律。
- 不做选择性报告：ok 和 bad 一起报；失败/未做项不隐藏。
- 指标永远绿 = 门禁失效：应检查指标本身是否可测量。
- **第 8 指标尤其防自欺**：`verifiedBy` 必须指向可读证据（截图路径/复玩记录/数据/复跑命令）；不许用“已修复”占位，也不许为了让 coverage 变绿删反馈或改分母口径（口径见 [contracts/FORMATS.md §16](../contracts/FORMATS.md) 与 ADR-0007）。
- **第 9 指标同样防自欺**：不许靠缩小窗口/清空 calls/调高阈值让 toolEfficiency 变绿；exceptions 必须写 reason/owner/since；只有真实修复（后台优先、范围收窄、证据复用）与趋势改善才算动作完成（spec/12 §5）。
- 阈值调整必须记 ADR/retro 理由，不能为变绿而调。
- 不把指标写进产品验收，不制造虚荣数字。

## 5. 从指标到动作（示例）

| 信号 | 动作 | 命令/卡 |
| --- | --- | --- |
| frictionRecurrence ≥2 | 开 RFC 或改模板/检查 | `metaf task new` + 05 §4 |
| reentryCost reentryTokens 8k-14k / >14k | 压缩占比最大的启动文件：AGENTS→docs/、state 大字段→project/metrics/health.json | `metaf metrics --readonly --json` 复验 |
| reentryCost head 漂移 | 重生成交接并查原因（check 的 handoff-freshness 同步告警） | `metaf handoff` |
| feedbackClosure high 久开 | 本周排任务并 triage | `metaf feedback triage` |
| teamThroughput unowned>0 | 当场分配/关闭 | `metaf task claim/close` |
| validationCoverage < 0.9 或 highUnverified>0 | 回填 verifiedBy / 重开反馈 / 通知项目 | `metaf feedback close --verified-by <路径或命令>`；`feedback-evidence` 检查定位 |
| acceptanceCoverage stale | 重跑验收、更新 health | `npm test` + health 写入 |
| methodDrift outdated | 升级 vendored kit | `metaf upgrade --check` |
| toolEfficiency warn/bad | 跑 report/plan，按 finding 做结构修复并 promote | `metaf eff ingest && metaf eff report`；`metaf eff plan --promote`；`metaf check` |
| toolEfficiency unknown（启用项目） | 先采集：检查 sessions/JSONL 源与 report 是否生成 | `metaf eff ingest`（DSH）或 `metaf eff ingest --source jsonl --in <file>` |

## 6. 检查清单

- [ ] `metaf metrics --json` 可解析，9 个指标齐全（缺数据为 unknown）；第 8/9 指标口径见 [contracts/FORMATS.md §16](../contracts/FORMATS.md)。
- [ ] toolEfficiency：启用项目有 report 且 status 阈值与 `config.efficiency` 一致；未启用项目 output unknown + opt-in 动作（不误报失败）；报告过期会 warn；warn/bad 已进 nextActions 或 feedback（spec/12）。
- [ ] reentryCost 含 `reentryTokens`=HANDOFF+AGENTS+state 与 `breakdown` 三分项；warn/bad 动作指向最大分项的迁移目标（口径见 FORMATS §16、ADR-0009）。
- [ ] 每个 warn/bad 都有对应动作，已进 nextActions/任务卡。
- [ ] 阈值与 ADR-0003/契约一致，没有临时口径。
- [ ] 本次快照与上次对比有结论（变好/变坏/持平）；`metrics/history.jsonl` 已追加本次一行（或显式 `--no-history`）。
- [ ] 报告中包含样本量与 unknown 说明。
- [ ] 指标没有替代产品验收或感知验收。

## 7. 反模式

- 指标一堆没人看，报告只贴表不写动作。
- 只报好看的数字（selective reporting），bad 消失。
- 阈值随意调整掩盖问题，把 warn 改成 ok。
- 用指标替代验收："指标绿了所以做完了"。
- 数据不足也硬算，把 unknown 写成 ok。
- 把元指标当团队 KPI 排名，制造新的虚荣指标。
- 只看 coverage 数字不看证据质量：`verifiedBy` 填“已修复”或旧截图，比没有更糟。
- 为了让第 8 指标变绿，删反馈/改“已关闭”口径/把 fixed 改 wontfix。

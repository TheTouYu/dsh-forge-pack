# 08 · 元指标（让"优化过程"可测量）

> 落地 ADR-0003 与原则 7「元元优化」。指标只依赖仓库事实（git/文件/JSON），每个指标必须映射一个可执行动作；**数据不足记为 unknown，不许猜**。

## 1. 原则

1. 指标是仪表盘，不是 KPI：不参与产品验收，不因指标好看降低验收标准。
2. 只读：`metaf metrics` 不写项目状态；快照写到 `metrics/`。
3. 可行动：每条输出 value + 阈值 + status（ok/warn/bad/unknown）+ 一句 action。
4. 诚实：样本量、偏差、unknown 都要显式写出。
5. 阈值来自契约/ADR（本项目为 ADR-0003），不临时拍脑袋。

## 2. 七个指标（定义 / 数据源 / 阈值 / 动作）

| # | 指标 | 定义（数据源） | 建议阈值 | 映射动作 |
| --- | --- | --- | --- | --- |
| 1 | iterationVelocity | 每轮 retro 的 commits、平均跨天数、距上次 retro 天数（retro + git） | avgCommits 8-20 且 daysSinceLastRetro ≤2 → ok；<5 或 >25、>3 天 → warn | 拆小/合并任务、缩短迭代、补 retro |
| 2 | reentryCost | HANDOFF 行数/token 估算/head 漂移/年龄（HANDOFF + git） | ≤160 行、无漂移、age ≤24h → ok；漂移或 >48h → warn | 重生成 handoff、移内容到契约 |
| 3 | feedbackClosure | open/fixed/highOpen/中位关闭小时（feedback） | highOpen=0 且 median ≤48h → ok；high 久开 → warn/bad | high 升级优先级、本周排任务 |
| 4 | frictionRecurrence | 归一化摩擦的复现次数与项目数（retro + experience） | 最大复现 <2 → ok；=2 → warn；≥3 → bad | 开 RFC、改模板/检查、加测试 |
| 5 | acceptanceCoverage | acceptance 条目数、health 检查通过率、是否落后 HEAD（config/health） | ≥3 条、passing ≥80%、不 stale → ok；stale → warn | 补检查、重跑验收、更新 health |
| 6 | methodDrift | 本项目与已接入项目 kit/schema 版本分布（.metaf + experience） | outdated=0 → ok；1-2 → warn；>2 → bad | `upgrade`/迁移、更新接入项目 |
| 7 | teamThroughput | done/open/claimed/unowned、平均关闭小时（tasks） | unowned=0 且 avg ≤24h → ok；unowned>0 → warn | 立即分配/关闭无主任务 |

## 3. 运行与快照

- `metaf metrics` → human 报告；`--json` → `{schemaVersion, generatedAt, project, metrics{}, actions[]}`。
- `--out` 写 `metrics/method.json`，人读报告写 `metrics/METHOD-REPORT.md`。
- 趋势比绝对值重要：每次快照与上次对比；指标改善/恶化都要有解释。
- 报告只列可动作项：warn/bad 的 action 必须有任务卡或命令。

## 4. 诚实性规则（硬约束）

- `unknown` 合法：数据不足（无 retro/无 feedback/样本 <阈值）就报 unknown，不编造。
- 样本量注记：1 个项目/1 轮 retro 的结论标"方向参考"，不能当普遍规律。
- 不做选择性报告：ok 和 bad 一起报；失败/未做项不隐藏。
- 指标永远绿 = 门禁失效：应检查指标本身是否可测量。
- 阈值调整必须记 ADR/retro 理由，不能为变绿而调。
- 不把指标写进产品验收，不制造虚荣数字。

## 5. 从指标到动作（示例）

| 信号 | 动作 | 命令/卡 |
| --- | --- | --- |
| frictionRecurrence ≥2 | 开 RFC 或改模板/检查 | `metaf task new` + 05 §4 |
| reentryCost head 漂移 | 重生成交接并查原因 | `metaf handoff` |
| feedbackClosure high 久开 | 本周排任务并 triage | `metaf feedback triage` |
| teamThroughput unowned>0 | 当场分配/关闭 | `metaf task claim/close` |
| acceptanceCoverage stale | 重跑验收、更新 health | `npm test` + health 写入 |
| methodDrift outdated | 升级 vendored kit | `metaf upgrade --check` |

## 6. 检查清单

- [ ] `metaf metrics --json` 可解析，7 个指标齐全（缺数据为 unknown）。
- [ ] 每个 warn/bad 都有对应动作，已进 nextActions/任务卡。
- [ ] 阈值与 ADR-0003/契约一致，没有临时口径。
- [ ] 本次快照与上次对比有结论（变好/变坏/持平）。
- [ ] 报告中包含样本量与 unknown 说明。
- [ ] 指标没有替代产品验收或感知验收。

## 7. 反模式

- 指标一堆没人看，报告只贴表不写动作。
- 只报好看的数字（selective reporting），bad 消失。
- 阈值随意调整掩盖问题，把 warn 改成 ok。
- 用指标替代验收："指标绿了所以做完了"。
- 数据不足也硬算，把 unknown 写成 ok。
- 把元指标当团队 KPI 排名，制造新的虚荣指标。

# reference · metrics：八个元指标、阈值、动作与趋势

> 目标：判断“方法本身有没有变快/变省/更少遗漏”。只读仓库事实；每个指标映射动作；数据不足 = unknown。

## 1. 运行

    node bin/metaf.mjs metrics             # human 报告
    node bin/metaf.mjs metrics --json      # 机器可读
    node bin/metaf.mjs metrics --out <file>  # 默认 metrics/method.json（+ METHOD-REPORT.md）

## 2. 八个指标

| 指标 | 看什么 | ok 参考 | 动作 |
| --- | --- | --- | --- |
| iterationVelocity | avgCommits/avgSpanDays/daysSinceLastRetro | 8-20 commits、≤2 天 | 拆任务/缩短迭代/补 retro |
| reentryCost | handoff 行数/token/漂移/age | ≤160 行、无漂移、≤24h | 重生成 handoff、移内容到契约 |
| feedbackClosure | open/fixed/highOpen/中位关闭 | highOpen=0、≤48h | high 排期、triage |
| frictionRecurrence | 摩擦 fingerprint 复现/项目数 | 最大 <2 | ≥2 开 RFC/改模板 |
| acceptanceCoverage | acceptance 数/health 通过率/stale | ≥3 条、≥80%、不 stale | 补检查、重跑验收 |
| methodDrift | kit/schema 版本分布 | outdated=0 | `upgrade`/迁移 |
| teamThroughput | done/open/claimed/unowned/avgClose | unowned=0、≤24h | 立即分配/关闭 |
| validationCoverage / falseGreenRate | source∈{player,user} 的已关闭反馈里 `resolution.verifiedBy` 非空比例；high 且无证据的已关闭数 | coverage ≥0.9 且 highUnverified=0 | 回填可读证据/重开反馈/通知项目 |

第 8 指标口径：coverage = withEvidence / closed；falseGreenRate = 1 − coverage；<0.9 或 highUnverified>0 → warn；<0.6 或 highUnverified≥2 → bad；无玩家反馈 → unknown。字段与阈值以 ADR-0007、`contracts/FORMATS.md §16` 为准。

## 3. 趋势与快照

- 每次 `metrics` 生成 `metrics/method.json` + 人读 `METHOD-REPORT.md`；报告含“与上次快照对比”。
- 趋势存储：每次快照追加一行 `metrics/history.jsonl`（generatedAt + 各指标 status + 关键值；`--no-history` 可关，见 spec/08 §3）。历史文件是生成物，不手改；清空/损坏不阻塞报告。
- 趋势 > 绝对值：变好变坏都要有原因；只贴表不写动作等于没算。

## 4. 报告纪律

- 只列可动作项：warn/bad 必须有任务卡或命令。
- 数据不足：unknown + 说明缺什么（无 retro/无 feedback/样本不足）。
- 样本量注记：1 项目/1 轮的结论标“方向参考”。
- 第 8 指标防自欺：verifiedBy 必须可读（截图/复玩/数据/复跑命令）；不许填“已修复”，不许为了让 coverage 变绿删反馈/改分母。
- 指标不参与产品验收，不能变成虚荣 KPI。

## 5. 典型动作映射

- frictionRecurrence ≥2 → 开 RFC、改模板、加检查（见 experience.md）。
- reentryCost head 漂移 → `metaf handoff` 重生成并查原因。
- feedbackClosure high 久开 → 本周任务卡 + triage。
- teamThroughput unowned>0 → 当场 `task claim` 或关闭。
- acceptanceCoverage stale → 重跑验收、更新 health。
- methodDrift → `upgrade --check` → 升级 → doctor。
- validationCoverage warn/bad → 回填 verifiedBy、重开反馈、通知接入项目；`feedback-evidence` 检查定位文件。

## 6. 检查清单

- [ ] `metrics --json` 可解析，八指标齐全（缺数据为 unknown）。
- [ ] warn/bad 都有 action 且已进 nextActions/任务卡。
- [ ] 阈值没有临时改动；调整有 ADR/retro 理由。
- [ ] 报告含样本量与 unknown 说明；含与上次快照的对比结论。
- [ ] `metrics/history.jsonl` 追加了本次一行（或显式 `--no-history`）。
- [ ] 指标没有替代验收；第 8 指标的证据可读、不是占位。

## 7. 常见坑

- 只贴表不写动作 → 数字没人用。
- 选择性报告，只报好的。
- 把 warn 阈值调宽掩盖问题。
- unknown 硬写成 ok。
- 指标当 KPI 排名，制造新的形式主义。
- 为了让 validationCoverage 变绿，把 fixed 改 wontfix / 删反馈 / 让 verifiedBy 只写“已修复”。

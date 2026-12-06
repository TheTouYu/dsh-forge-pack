# reference · experience：从 retro 到跨项目经验与 RFC

> 目标：把单项目、单轮的摩擦变成可复用的模板/检查/RFC，让套件“越用越强”。
>
> 三层仓库（L2 游戏 → L1 套件 → L0 元方法）的端到端操作手册见仓库内 docs/THREE-REPO-LOOP.md；可执行演练见 scripts/demo-three-repo-loop.sh。

## 1. 每个项目每轮写 retro

    node bin/metaf.mjs retro --notes "..." --next "..." --friction "tooling: 现象+影响"

- friction 格式：现象 + 触发条件 + 影响 + 建议；tag 从枚举取（tooling/docs/team/context/api/content/balance/perception/data/...）。
- severity：low/med/high；high 必须进 next 或 RFC 候选。
- metrics 放数字：测试 x/y、bench、样本量。
- feedback 关联：`--feedback F-...` 双向引用。

## 2. 聚合（在工具箱/元仓库执行）

    node bin/metaf.mjs lab sync      # 复制各项目 retro/feedback/health → experience/records
    node bin/metaf.mjs lab report    # 生成 experience/REPORT.md

- 输入登记在 `metaf.config.json` 的 projects[]（兼容 `lab.config.json` 的 games[]）。
- sync 幂等、去重、只读被接入项目；缺失项目 warning 跳过。
- REPORT 看四块：项目矩阵、摩擦聚合（tag×severity）、跨项目复现、RFC 候选 + 下一步。

## 3. 判定是否升级

- 复现 ≥2（≥2 项目或 ≥2 轮）→ 升级为模板/API/检查/RFC。
- severity high 或影响多写域 → 优先。
- 单次结论先进案例/RFC 候选，不直接改写心法。
- 层判定：换一个领域还成立？成立 → L0；领域内 → L1；只属产品 → L2。

## 4. RFC 模板（写入 project/decisions/ 或 experience/rfcs/）

    # RFC-YYYYMMDD-NN · <标题>
    ## 问题（现象 + 证据 id/路径）
    ## 影响面（项目/写域/命令）
    ## 方案（最小改动；字段/命令默认可选）
    ## 兼容性（旧 schema/旧行为/版本 bump）
    ## 验收（check id/测试/截图/数据口径）
    ## 回退（如何撤销）

落地顺序：契约先行 → 实现+测试 → 检查/模板更新 → retro 回链 RFC → 案例记录。

## 5. 案例库

`experience/cases/<id>/`：`CASE.md`（≤150 行）+ `feedback/*.json`（真实结构化样例）+ `meta-lessons.md`（≤80 行，方法层）。

- 必须真实：路径、命令、数字、失败与摩擦都保留。
- CASE.md 结构：背景约束 → 多轮真实反馈与迭代 → 元结论 → 对 L0 的输入（已固化/RFC 候选）→ 证据索引。
- 示例：
  - `experience/cases/001-xiangqi/`：中国象棋三轮玩家反馈 → 感知验收/数据甄别/难度校准/导出路径。
  - `experience/cases/002-qixia-10-100/`：内部全绿但玩家 10/100 → 双轨验收/体验契约/材料层。
  - `experience/cases/003-xiangqi-player-data-loop/`：覆盖缺口型假阳性/独立审计/批次分诊/真实数据闭环（本轮新固化的端到端样例，含 5 条原始 feedback 副本）。

## 6. 数据闭环（真实玩家数据 → 缺陷 → 回归）

- 玩家上传/导出数据是外部事实源；声称“可复盘”的快照必须含逐手 `moves`（无 moves 只能作方向线索）。
- 项目侧把上传快照汇总成可读列表（L1 模板提供 feedback-report / telemetry-analyze，命令以实现为准），再按 spec/04 §8 六步 triage：重放 → 最小复现 → 回归用例 → 基线（bench/calibrate/自对弈）→ 校准 → 发布记录。
- 修复后 `feedback close --verified-by <复现命令/数据路径/用例 id>`；数据缺陷在 retro 写 tag=data 的 friction，并保留回归矩阵。
- L0 侧：`lab sync` 聚合后看第 8 指标 validationCoverage / falseGreenRate 与 `feedback-evidence` 检查（口径见 contracts/FORMATS.md §16、spec/08 §2）；跨项目/跨轮复现 ≥2 才升 RFC。
- 隐私红线：本地只读、脱敏、玩家显式选择且仅局域网，不外发原始数据。

## 7. 检查清单

- [ ] 本轮 retro 有 frictions（非空）且带 tag/severity/建议。
- [ ] 每个 friction 有 next 或“不升级”理由。
- [ ] 复现 ≥2 已开 RFC 或已进模板/检查。
- [ ] `lab sync` 后 REPORT 更新，未改被接入项目。
- [ ] fixed 玩家反馈有可读 verifiedBy；真实数据缺陷有回归用例（§6）。
- [ ] 案例引用真实路径与数字，含失败项。

## 8. 常见坑

- retro 只写完成项，摩擦消失 → 下一轮重复踩坑。
- 经验只进 REPORT 不进工具 → 人肉记忆，无法复用。
- 单项目单次结论直接上浮成“通用方法” → 过度抽象。
- 案例删掉失败和返工 → 失去避坑价值。
- 真实数据缺陷只在当轮修掉，不留回归用例 → 下个版本复发。

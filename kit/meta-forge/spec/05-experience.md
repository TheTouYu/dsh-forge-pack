# 05 · 经验回流（retro → 聚合 → RFC → 案例）

> 落地原则 7「经验回流」。核心规则：**同一个摩擦复现 ≥2 次，必须升级为模板/API/检查/RFC，而不是再写一遍**。

## 1. 经验飞轮的四个动作

1. **记录**：每个项目每轮写 retro（含摩擦，不只写完成）。
2. **聚合**：`metaf lab sync` 把多项目 retro/feedback/health 收进 `experience/records/`，生成 `REPORT.md`。
3. **提炼**：跨项目复现 ≥2 的摩擦/反馈 tag → RFC 候选；换一个领域仍成立的结论上浮到 L0。
4. **固化**：RFC → 契约/工具/模板/检查；案例 → `experience/cases/`。

## 2. retro 的最小结构（FORMATS §6）

必须有：`commits`（自动）、`summary`（一句话）、`completed[]`、`frictions[]`、`decisions[]`、`metrics{}`、`next[]`。

- friction 写法：**现象 + 触发条件 + 影响 + 建议**；`tag` 从枚举取（tooling/docs/team/context/api/content/balance/perception/...），`severity` 记 low/med/high。
- 反例：「体验不好」。正例：「module worker 的 top-level await 会丢启动期消息 → 已写入契约红线（tooling, med）」。
- metrics 放可复现数字：`test 128/128`、`bench 3.2ms/frame`、`samples 14`。
- next 必须具体可执行（任务 id、命令、负责人），不能写"继续优化"。

## 3. 聚合（metaf lab）

- 输入：`metaf.config.json`（兼容 `lab.config.json`）登记的 `projects[]`，读各项目 `project/retro/*.json`、`project/feedback/*.json`、`project/metrics/health.json`、`project/state.json`、`package.json`。
- `metaf lab sync`：复制到 `experience/records/<project>/`（去重、原样副本）；生成 `experience/REPORT.md`。
- `metaf lab report`：只重生成 REPORT.md。
- REPORT 结构：项目矩阵（阶段/健康/工具版本/retro 数）、摩擦聚合（tag×severity）、跨项目复现、反馈闭环（open/fixed、未闭环 high）、RFC 候选（复现 ≥2）、方法与下一步。
- 铁律：**不修改被接入项目任何文件**；项目缺失 warning 跳过不失败；sync 幂等。

## 4. RFC 流程（从摩擦到方法升级）

**候选条件**（满足其一）：同类摩擦/反馈在 ≥2 个项目或 ≥2 轮复现；severity high；影响多个写域/多个项目。

**RFC 模板**（存 `project/decisions/` 或 `experience/rfcs/RFC-YYYYMMDD-NN.md`）：

1. 问题：现象 + 证据（retro id / feedback id / 文件路径）。
2. 影响面：哪些项目/写域/命令。
3. 方案：最小可行改动；是否新增字段/命令（默认可选）。
4. 兼容性：LAB_OS v1 / 旧 schema 是否仍可读；版本 bump。
5. 验收：check id / 测试 / 截图 / 数据口径。
6. 回退：如何撤销（`upgrade --force`、备份、迁移回滚）。

**落地**：契约先行 → 实现 + 测试 → 检查项/模板更新 → 在 retro 里回链 RFC 编号 → 案例记录。

## 5. 案例库（experience/cases/）

每个领域案例一个目录：`CASE.md`（≤150 行）+ `feedback/*.json`（真实结构化反馈样例）+ `meta-lessons.md`（方法层教训，≤80 行）。

- 案例必须：真实项目、真实反馈、真实路径/命令/数字；保留失败与摩擦，不只写成功。
- 结构建议：背景与约束 → 三轮反馈与迭代 → 元结论 → 对 L0 的输入（已固化/RFC 候选）→ 证据索引。
- meta-lessons 只写**可迁移**的教训（换领域仍成立），不写产品细节。

## 6. 三层回流与上浮判定

    L2 产品（反馈/数据/复盘） → L1 领域套件（模板/资产/API/检查） → L0 元方法（spec/契约/工具）

- 判定：**换一个领域还成立吗？** 成立 → L0；只在领域内成立 → L1；只属于该产品 → L2。
- 上浮门槛：≥2 个项目或 ≥2 轮复现；单次结论先进案例/RFC 候选，不直接改写心法。
- 下浮：L0 的检查/模板在 L1/L2 不适用时，写成 adapter 差异，不改核心。

## 7. 检查清单

- [ ] 本轮 retro 已落盘，frictions 有 tag/severity，不是空的。
- [ ] 每个 friction 有 next 或已判定 RFC 候选/不升级理由。
- [ ] 复现 ≥2 的摩擦已开 RFC 或已进模板/检查。
- [ ] `metaf lab sync` 后 REPORT.md 更新，且未修改任何被接入项目。
- [ ] 案例引用真实文件路径与数字，含失败/摩擦。
- [ ] 上浮结论通过"换领域仍成立"判定。

## 8. 跨仓库实操手册

本文件讲"为什么/判定规则"；三个仓库之间具体敲什么命令、数据落在哪、怎么升级回滚，见：

- [../docs/THREE-REPO-LOOP.md](../docs/THREE-REPO-LOOP.md)：L2 游戏 → L1 套件 → L0 元方法的完整 Runbook
- [../scripts/demo-three-repo-loop.sh](../scripts/demo-three-repo-loop.sh)：在 /tmp 复现整条环路的可执行演练

## 9. 反模式

- retro 写成日报/功劳簿，只写完成不写摩擦。
- 摩擦只记录不处理：同一坑连续踩三轮。
- 单项目单次结论直接上浮成"通用方法"，过度抽象。
- 经验只进 REPORT，不进工具/契约/模板，下次还得人肉记住。
- 案例只写成功故事，把失败和返工删掉——下一轮无法避坑。
- 聚合时改被接入项目的文件，污染证据。
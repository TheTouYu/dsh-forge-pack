# 01 · 记忆模型（从聊天到仓库）

> 落地原则 1「仓库即记忆」与原则 4「渐进披露」。目标：任何新会话只读 L0 就能开工；任何下次要用的信息都能在仓库里找到、校验、交接。

## 1. 记忆四层

| 层 | 内容 | 载体 | 预算 | 谁读 |
| --- | --- | --- | --- | --- |
| L0 | 交接包：阶段/目标/下一步/风险/决策/健康 | `HANDOFF.md` + `HANDOFF.json`（生成物） | ≤160 行 | 每个新会话第一个读 |
| L1 | 约束 + 当前状态 + 契约入口 | `AGENTS.md` + `project/state.json` + 契约摘要 | 一屏能读完 | 常驻上下文 |
| L2 | 单任务上下文包 | `project/tasks/<id>.context.md`（生成物） | ≤120 行 | 只给接任务的队友 |
| L3 | 代码/文档/历史/外部证据 | `lib/`、`docs/`、`project/` 其余、证据路径 | 按需 | 遇到具体问题才读 |

- 升级规则：L3 的信息如果"下次还要用"，必须上浮到 L2/L1（任务卡、state、ADR、契约或测试）。
- 降级规则：L1 里的长内容移进契约/ADR，HANDOFF 只放指针。

## 2. project/ 文件模型与单一真相源

| 信息 | 唯一落点 | 维护方式 |
| --- | --- | --- |
| 阶段/目标/下一步/约束/已知风险/外部证据 | `project/state.json` | 手写 + 命令更新，每轮收尾刷新 |
| 关键决策 | `project/decisions/ADR-NNNN-*.md` | 手写，拍板即写 |
| 任务 | `project/tasks/T-*.json` | `metaf task new/claim/close` |
| 复盘 | `project/retro/R-*.json` + `project/journal/*.md` | `metaf retro` |
| 反馈 | `project/feedback/F-*.json` | `metaf feedback add/triage/close` |
| 健康/测试数字 | `project/metrics/health.json` | verify/测试脚本写入 |
| 债务 | `project/debt.json` | 手写，retro 时增删 |
| 交接 | `HANDOFF.md/json` | `metaf handoff`（生成物，禁止手改） |
| 跨项目经验 | `experience/records/**` | `metaf lab sync`（副本，不修改来源） |
| 元指标 | `metrics/method.json` + `METHOD-REPORT.md` | `metaf metrics`（生成物） |
| 领域/接口契约 | `contracts/`、`docs/CONTRACT.md` | 冻结后改动走 ADR/RFC |

> 同一信息只允许一个真相源；HANDOFF、REPORT、任务包都是**派生视图**。

## 3. 生成物 vs 手写源

生成物清单：`HANDOFF.md/json`、`project/tasks/*.context.md`、`experience/records/**`、`experience/REPORT.md`、`metrics/method.json`、`metrics/METHOD-REPORT.md`。

规则：

1. 生成物禁止手改——改了也会被下一次生成覆盖；要改就改源文件再重跑命令。
2. 生成物要提交进 git（交接与聚合都靠它），但 commit message 里注明来源命令。
3. `project/journal/*.md` 由 retro 追加，可手写补充；`project/retro/*.json` 才是结构化真相。
4. 从外部仓库只读复制进 `experience/` 的内容保持原样，不做编辑。

## 4. 写入时机（会话触发点）

| 触发 | 必须落盘 | 命令 |
| --- | --- | --- |
| 用户确认方向/拍板取舍 | ADR 或 state.nextActions | 手写 + `metaf task new` |
| 开工一个任务 | 任务卡 claim + 上下文包 | `metaf task claim` / `metaf task pack` |
| 收到反馈（原话） | feedback 文件 | `metaf feedback add` |
| 一轮迭代结束 | retro + journal + state | `metaf retro` |
| 测试/健康数据变化 | health.json 或报告 | verify 脚本 |
| 用户说"记住/以后用" | state、ADR 或测试 | 立即落盘，聊天不算 |
| 会话接近上限/用户说 handoff | HANDOFF | `metaf retro` → `metaf handoff` |

## 5. 预算与压缩

- HANDOFF ≤ `config.handoff.maxLines`（默认 160 行）；status ≤40 行；任务包 ≤120 行；AGENTS 约束块 ≤25 行。
- token 估算：中文 ≈1 token/字，ASCII ≈0.25 token/字符；HANDOFF.json 里带 `stats.tokenEstimate`。
- 超预算时的顺序：删重复 → 移进契约/ADR → 留指针，**不删证据路径与下一步**。
- 压缩不等于丢信息：原文进 retro/feedback/ADR，L0 只留索引。

## 6. 兼容红线（game-forge LAB_OS v1）

- 必须能只读解析：`project/config.json`、`state.json`、`tasks/*.json`、`retro/*.json`、`HANDOFF.*`、`lab.config.json`。
- 新增字段一律可选；未知字段读入写回不丢；旧文件必须仍通过校验。
- 对被接入项目只读：`lab sync` 只复制到本仓库 `experience/`。

## 7. 检查清单

- [ ] 新会话只读 AGENTS + HANDOFF + state，能复述阶段与下一步。
- [ ] 没有"以后再说"留在聊天：未完成项都有任务卡或 nextAction。
- [ ] 每个关键取舍有 ADR 编号或 state 记录。
- [ ] 反馈原话已落 `project/feedback/`，且与任务/retro 有双向引用。
- [ ] HANDOFF 由命令生成、无 TBD/TODO、head 无漂移、行数未超预算。
- [ ] 生成物未被手改；改过的都从源头重新生成。
- [ ] `health.json` 的 gitHead 与当前 HEAD 一致（不一致按 `health-drift` 警告处理）。

## 8. 反模式

- 用聊天摘要代替 HANDOFF；新会话靠"上次说的"继续。
- 重要结论只写在回复里，仓库里查不到。
- 手改 HANDOFF 让它"看起来对"，而不是重跑生成。
- state 与实际任务/健康数据两张皮。
- 为了塞进行数预算删掉验收证据和下一步。
- 把经验副本当源文件改，污染跨项目聚合。

# 07 · 验收（WYSIWYG / 截图 / 数据 / 难度校准 / 测试稳定性）

> 落地原则 3（可执行）与原则 6（感知）。每个交付必须回答三件事：**能用吗？看得见吗？可复现吗？**

## 1. 验收三问

| 问 | 证据 | 不合格的典型 |
| --- | --- | --- |
| 能用吗 | 测试通过、命令可跑、边界正常 | "代码写完了" |
| 看得见吗 | 截图/录屏/端到端操作 | 功能存在但用户找不到 |
| 可复现吗 | 固定命令 + 数字/路径 + 场景脚本 | 只在某人机器上"试过" |

## 2. 验收维度由 adapter 决定

`lib/core/adapters.mjs` 的 `acceptanceHints`：

| adapter | 建议验收维度 |
| --- | --- |
| generic | test · verify |
| game | test · verify · screenshot · data · perf |
| qianxing | design · build · plan · apply · manual（真机） · validation（感知） |
| app | test · verify · screenshot |
| lib | test · verify · data |
| research | test · data · manual |
| toolkit | test · verify · data |

`project/config.json` 的 `acceptance[]` 每条含 `id/cmd/kind/artifact`，`kind` ∈ test|verify|screenshot|data|perf|manual。检查项 `acceptance-cmds` 会验证命令可执行。

## 3. WYSIWYG（感知验收）

- 任何 UI/可视化改动：必须真实渲染并**亲眼看过**截图（无头渲染或真机），不能只看代码。
- 截图场景脚本进仓库（如 `tools/snapshot.mjs --scenario ...`），每次回归跑；场景清单进验收卡。
- 常见检查项：中文是否方框、文字/元素是否溢出、层级遮挡、对比度、状态完整（锁定/解锁/完成/空态）、动效不过度、窄屏适配。
- 证据引用：报告里给截图绝对路径；旧截图不能当新证据。
- 感知类验收见 04 §6：解锁/成长/收益必须主动呈现，且有持久入口。

## 3.5 双轨验收（工程轨 + 体验轨）

- **工程轨**回答"能不能用/可复现"，**价值轨**回答"值不值得用/玩家是否感知"；两轨都过才算验收完成，任一轨失败不得以另一轨全绿冲抵。
- 价值轨证据：`playerScore`、`testers`/`verbatim`、`blindRecognition`、`wiringCoverage`、每章新机制、成长维度、`playtestDate`、可读 `evidence` 路径；格式与诚实性见 [09-experience-validation.md](09-experience-validation.md) §5。
- **内部全绿（test/check/screenshot）≠ 玩家满意**：玩家分 <60 或有 high 负反馈未关闭时，验收阻塞，不得发布（False Green，见 09 §6）。
- 内容资产必须接线（资产 → 玩家可见表面 → 触发时点），`wiringCoverage` 目标 100%；未接线资产视为未交付。
- 发布前由 Lead **亲自**做最终体验验收并写结论；体验负责人按玩家旅程模块切分，不按文件写域（09 §4）。

## 4. 数据验收（数据/平衡）

- **先定口径再调参**：目标胜率带、样本量、筛选规则（如认真局 = 每手 ≥3s）、剔除规则。
- **前后对比**：改前先存基线（bench/calibrate/self-play 快照），改后同口径对比，给差值。
- **可复现**：固定 seed/固定样本；样本不足时写"方向参考"，不写"已验证"。
- **改动写文档**：参数表（改前/改后）、数据、局限；数字进 `health.json` 或项目 metrics。
- 无法量化时（手感/审美）：写人工评估口径 + 截图/录屏证据，不伪造数字。

## 5. 难度校准（游戏/训练类）

- 分级硬约束：`band[i].hi < band[i+1].lo`；等级强度严格单调；同阶最坏状态 < 下一阶最坏状态。
- 校准门禁：calibrate 矩阵 PASS（如 L10 对 L9 必须赢）；自对弈胜率带；高阶小样本需标 WARN。
- 卡点设计：允许高阶难，但要有解释机制（成长可视化/复盘/建议/降低挫败的仪式感）。
- 数据来自真实玩家：认真局胜率、难度票、导出数据；口头自评与实测冲突时以数据为准（见案例 001）。
- 调参只改配置/参数层，不动规则公平性；外观/成长只展示不影响对局。

## 6. 测试稳定性

- 确定性：固定 seed、固定时钟、无网络、禁止 `Math.random`；输出可重复。
- 隔离：时限/性能用例单跑，避免与构建/截图/多 worker 抢 CPU（真实案例：并行跑时 L10 时限用例偶发 depth=6）。
- 稳定标准：同一测试连续跑 3 次全绿才算通过；flake 必须记录（retro friction）并隔离，不能靠重跑混过。
- 断言可定位：失败信息带局面/输入/期望 vs 实际。
- 门禁分层：快速单测（每次提交）+ 慢验收（合并前/发布前），慢的不要塞进每提交钩子。

## 7. 检查清单（交付收尾）

- [ ] 任务卡里每条 `acceptance` 都真实跑过，数字/截图进报告。
- [ ] `npm test` 全绿；关键用例连续 3 次通过。
- [ ] 感知验收：截图/录屏已人工查看，路径可读。
- [ ] 数据验收：基线、口径、样本量、结论齐全。
- [ ] 双轨验收通过：价值轨证据（playerScore/testers/verbatim/blindRecognition/wiringCoverage）真实可读，样本/方法/局限已注明（见 [09](09-experience-validation.md)）。
- [ ] 发布门禁：玩家分 ≥60 且无未闭环 high 负反馈；内容资产接线率 100%（无死代码）；占位素材未进交付。
- [ ] `metaf check` error=0（warning 有解释）。
- [ ] `metaf doctor` 无 error；兼容性（LAB_OS v1 只读）通过。
- [ ] 工作区干净，无未提交改动/无 TBD/无占位符。
- [ ] health.json 与当前 HEAD/测试数字一致。

## 8. 反模式

- 只测"能跑"，不测"感知/数据"，功能上线等于没做。
- 截图不看，凭代码推断"应该没问题"；用旧图当证据。
- 用 1-2 局样本拟合难度，还写"已验证"。
- 测试偶尔绿就合并；flake 不记录，下一轮再踩。
- 验收口径事后补，与任务卡不一致。
- health 永远 ok、检查永远绿——验收形式主义。
- 只报通过项，失败/未做项藏起来。
- 测试/截图全绿就发布，玩家分 <60 或 high 负反馈未处理（False Green，见 [09](09-experience-validation.md)）。

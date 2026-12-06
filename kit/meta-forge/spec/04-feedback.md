# 04 · 反馈闭环与感知验收

> 落地原则 6「反馈一等公民」。一行定义：**闭环不是"代码改了"，而是"用户感知到了，并且我们能证明"**。

## 1. 反馈从哪里来

- `source`：player（玩家）| user（用户）| test（测试）| telemetry（埋点/导出数据）| support（支持）| team（团队内部）。
- `channel`：session（会话原话）| voice（语音转写）| chat | export（数据导出）| issue | review（评审）。
- 采集纪律：**当轮落盘**，不攒到 retro；一条反馈一个文件 `F-YYYYMMDD-NN`；保留原话与上下文（时间/版本/设备/局数）。
- 数据类反馈：留可读副本路径（`/sdcard/Download/...`），不要只留浏览器缓存 URI。

## 2. 结构化（FORMATS §8）

必填：`summary`、`tags[]`、`severity`、`source`、`status`、`fingerprint`。
- `verbatim`：玩家/用户原话（可脱敏，不改意思）；默认取 summary。
- `fingerprint`：归一化 summary（去空白/标点/小写）+ "#" + 首个 tag；重复只 warning 并提示已有 id（`--force` 才允许重复）。
- `tags`：ux | perception | balance | data | liveops | perf | content | ai | team | tooling | docs | api | context | other。
- `severity`：low | med | high（high = 用户明确痛点/阻塞/公平性问题）。

## 3. 生命周期（状态机）

    open → triaged → planned → fixed | wontfix | duplicate

- **triaged**：确认可复现/定优先级/定归属。
- **planned**：建任务卡并双向 link（feedback.relatedTasks ↔ task.relatedFeedback）。
- **fixed**：必须有 `resolution.summary` + 可读的 `verifiedBy`（感知/验证证据：截图路径、复玩记录、数据路径或复跑命令，写具体来源；“已修复”口头结论不算）+ `at` 时间，可选 commit。没有 verifiedBy 的 fixed **不算闭环**，计入第 8 指标 validationCoverage 的假阳性风险（[08 §2](08-metrics.md)），并由 `feedback-evidence` 检查（RFC-20261205-01 P6）在 `metaf check` 提示。
- **wontfix**：必须写原因，避免同一反馈反复争论。
- **duplicate**：指向原反馈 id。

## 4. 闭环操作流程（可执行）

1. 收到：`metaf feedback add --summary s --verbatim-file p --source player --tag perception --severity high`。
2. 每天过一遍：`metaf feedback list --severity high`；每周看 `metaf feedback list --status open`。
3. 分诊：`metaf feedback triage <id> --status planned --task T-...`。
4. 修复后复现，并先做感知验收（见 §6），再关闭：
   `metaf feedback close <id> --resolution "..." --task T-... --verified-by "玩家复玩确认"`。
5. 复盘时关联：`metaf retro --feedback F-...`；进入经验聚合（见 05）。

## 5. 从原话到需求：先甄别再动手

- 原话是**信号**，不是规格：玩家说"AI 太难/太弱/我只有五级水平"，都要先找行为数据。
- 数据口径先定：如对局类项目筛"认真局"（每手 ≥3s），剔除快速局；样本 <30 只作方向参考。
- 自评 vs 实测：真实案例中玩家自评 5-6 阶，导出数据表明其认真水平约在老版 L8 边缘——按自评调参会把梯子拉歪。
- 结论必须进 retro/ADR（"为什么这样调"），不能只体现在代码里。

## 6. 感知验收（Perception First）

功能存在 ≠ 用户感知。解锁/成就/收益/成长/新内容必须**主动呈现**：

- 触发时当场可见：弹层/提示/动效（例：「解锁新皮肤」+「一键装备」）。
- 之后能回看：持久入口/未读标记（例：棋缘页的收藏与荣誉、未读小红点）。
- 呈现不能破坏公平与规则；成长/外观只展示、不改变对局信息（需要披露开关）。
- 三问：**用户会看到吗？在哪看到？以后怎么再找到？**
- 感知检查清单：
  - [ ] 触发时无需用户主动寻找即可见。
  - [ ] 提供"立即使用/装备/挑战"的最短路径。
  - [ ] 有持久入口可回看，且有未读/新标记。
  - [ ] 重复触发不打扰（合并/降噪）。
  - [ ] 公平红线有披露文案或设置开关。
- 证据：截图/录屏/玩家复玩反馈；没有感知证据的 fixed 不算闭环。

## 7. 批量反馈分诊（一次试玩 → 一批交付）

> 一轮试玩常一次带回 10+ 条反馈；逐条串行闭环会拖慢发布，全部混在一批又会互相踩踏。固定按“批次”分诊。

1. **当轮落盘**：每条原话、数据导出、截图按 §1/§2 先写成 feedback 文件；写完再分诊，不在聊天里排队。
2. **Fingerprint 去重**：同问题多原话合并为一条（全部原话保留到 notes/evidence）；重复只 warning，不重复建卡。
3. **划批次**：每条反馈归入可独立验收的批次——**A 止血（P0 缺陷）** / **B 体验（感知/表现升级）** / **C 系统（新系统、大改、需独立验收）**；顺序 A → B → C。
4. **决策点先给建议默认值**：每批开工前列出要用户拍板的点，逐条给建议默认值 + 影响 + 回退；用户拍板记录（原话/日期）进 docs 或 state；未拍板的按“临时默认”标注，不静默替用户决定。
5. **任务卡双向关联**：`feedback.relatedTasks` ↔ `task.relatedFeedback`；同一批的卡共享验收口径与写域。
6. **每批一次发布窗口**：每批独立验收（工程轨 + 价值轨 + 独立审计，见 [07 §3.6](07-acceptance.md)）后发布一次，原子切换并保留回滚版本；不在一批内混入下一批半成品。
7. **回填**：每批发布后逐条 `feedback close`（resolution + verifiedBy 可读证据 + 时间）+ retro 回链 + 更新体验证据；未闭环项进 next 第一任务。

参考量级（案例 003）：2 小时试玩 → 10 条原话 + 2 份上传数据 → 11 条 feedback → 9 张任务卡 → A/B/C 三批 → 2 天 4 次发布；6 个决策点先建议默认值后拍板。**批量分诊 ≠ 合批发布。**

## 8. 真实数据缺陷 triage（玩家上传/导出数据 → 回归矩阵）

> 真实玩家数据是外部事实源：它能反证“内部全绿”（案例 003：上传对局直接定位 L10 根着法排序 P0 与 L9 长将送负）。但数据不是规格，先判“规则内行为”还是“缺陷”。

1. **重放**：用玩家上传/导出数据按同版本复现，记录输入路径、版本、结果；声称“可复盘”的快照必须含逐手 `moves`（无 moves 只能作方向线索，不能当缺陷铁证）。
2. **最小复现**：从真实对局缩到最小 fixture（局面 FEN / 种子 / 场景脚本），确认根因（如 exactRoot=false 时 fail-low 上界 + tie-break 污染 PV）。
3. **回归用例**：先写失败用例再修，进回归矩阵（含反例：旧坏着/旧坏路必须断言不再出现）。
4. **基线**：修前后跑同口径 bench / calibrate / 自对弈，确认只改缺陷不漂移（如 configVersion 不变、相邻档不反转）；样本量写清。
5. **校准**：难度带 / 胜率带 / 相邻档复验，数据不足标“方向参考”；改参数要 ADR/retro 理由（见 [07 §5](07-acceptance.md)）。
6. **发布记录**：`feedback close` 必须给 verifiedBy（复现命令/数据路径/回归用例 id）+ retro + 发布说明；修复回链到数据快照，回归矩阵保留。

数据口径与误判（沿用案例 001/003）：

- 难度票要和胜率带一起看：出现过“输局还投 tooEasy”的错投票 → 需要更清楚的难度沟通。
- 口头抱怨“太难”要拆：是强度错位、卡点缺解释、还是缺乏成长反馈。
- 修复类反馈验证：功能 + 感知 + 数据三件套；数据不足写“方向参考”而不是“已验证”。
- 隐私红线：玩家数据默认本地只读、脱敏（无姓名/设备 id/个人信息）；上传必须玩家显式选择且仅局域网；L0/L1 只读副本，不外发。

## 9. 检查清单

- [ ] 本轮每条用户原话都已落盘，且 source/channel/tags/severity 完整。
- [ ] 没有重复 fingerprint 未合并的反馈。
- [ ] 批量反馈已按 A/B/C 分诊，决策点有建议默认值与拍板记录（§7）。
- [ ] planned 的反馈都有任务卡，双向引用可查。
- [ ] fixed 的反馈都有 resolution + 可读 verifiedBy（截图/复玩/数据/命令）；无证据不算闭环。
- [ ] 真实数据缺陷走完六步 triage，回归用例进矩阵，修复回链数据快照（§8）。
- [ ] wontfix/duplicate 有原因/指向。
- [ ] 关闭的反馈在 retro 里有回链，能进入经验聚合。

## 10. 反模式

- 反馈只记在聊天/记忆里，retro 时才回忆（原话已丢失）。
- 用“已修复/已上线”代替“用户已感知”；fixed 没有 verifiedBy 就算闭环。
- 口头反馈直接当需求，不做数据甄别与样本量说明。
- 一次试玩 10 条反馈逐条串行闭环，或全部合批发布导致半成品混入。
- 只收集不闭环：open 越积越多，high 长期不排期。
- 同一问题反复建卡（fingerprint 去重失效）。
- 真实玩家数据只看不复现：不写回归用例，下个版本同样缺陷复发。
- 感知验收只看代码，不看截图/复玩；旧截图当新证据。

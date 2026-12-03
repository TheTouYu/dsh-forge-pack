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
- **fixed**：必须有 `resolution.summary` + 可验证的 `verifiedBy`（感知验收证据），可选 commit。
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

## 7. 反馈 → 数据 → 校准（案例口径）

- 难度票要和胜率带一起看：出现过"输局还投 tooEasy"的错投票 → 需要更清楚的难度沟通。
- 口头抱怨"太难"要拆：是强度错位、卡点缺解释、还是缺乏成长反馈（如成长可视化）。
- 修复类反馈验证：功能 + 感知 + 数据三件套；数据不足就写"方向参考"而不是"已验证"。

## 8. 检查清单

- [ ] 本轮每条用户原话都已落盘，且 source/channel/tags/severity 完整。
- [ ] 没有重复 fingerprint 未合并的反馈。
- [ ] planned 的反馈都有任务卡，双向引用可查。
- [ ] fixed 的反馈都有 resolution + 感知证据（截图/复玩/数据）。
- [ ] wontfix/duplicate 有原因/指向。
- [ ] 关闭的反馈在 retro 里有回链，能进入经验聚合。

## 9. 反模式

- 反馈只记在聊天/记忆里，retro 时才回忆（原话已丢失）。
- 用"已修复/已上线"代替"用户已感知"。
- 口头反馈直接当需求，不做数据甄别与样本量说明。
- 只收集不闭环：open 越积越多，high 长期不排期。
- 同一问题反复建卡（fingerprint 去重失效）。
- 感知验收只看代码，不看截图/复玩；旧截图当新证据。

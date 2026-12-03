# 体验契约（开局面填，随设计文档一起评审）

> 新游戏脚手架自带。**第一轮就填，不等到验收。** 内部测试/截图全绿 ≠ 玩家满意。
> 方法论：GameForge 仓库 `docs/EXPERIENCE-ACCEPTANCE.md`；案例 `experience/cases/qixia-10-100.md`。
> 规则：每行必须同时有「玩家可见表面」和「触发时点」；写「后续/大概」= 未填。

## 1. 双轨验收

| 轨道 | 回答 | 证据 | owner |
| --- | --- | --- | --- |
| Verification 工程正确性 | 能跑、不崩、契约不破？ | `npm test` / `npm run check` / `forge check` / 截图 | TODO |
| Validation 玩家价值 | 好玩、像 IP、有成长、有叙事？ | 真人试玩评分 + 盲测 + 本文件证据字段 | TODO（体验 owner） |

- 玩家评分 <60 或存在未闭环 high 反馈 → 交付阻塞，先 `forge feedback add` 落原话再 retro。
- Lead 必须亲自玩一局再做最终体验验收，不可委托。

## 2. genre-IP fit 论证（写代码前完成）

- IP 的不可替代体验（3 条以内）：TODO
- 候选玩法与匹配理由：TODO
- 该玩法模板天然缺什么、用什么结构补：TODO

## 3. 体验契约表（每行必填，TODO 全部替换）

| 资产类型 | 玩家可见表面 | 触发时点 | 验收证据 | owner |
| --- | --- | --- | --- | --- |
| 叙事（台词/考据/剧情） | TODO（对话/对峙/分镜/归位卡） | TODO（进 Boss 前 X 秒/章节开场/结算） | 引用率 100% + 截图 | TODO |
| 角色机制（技能/被动/专属资源） | TODO（专属 HUD/动画/选人预览） | TODO（选人/冷却就绪/状态叠层） | 盲测 ≥6/7 + 签名去重 | TODO |
| 关卡机制（机关/QTE/追逐/地形） | TODO | TODO | 每章新机制清单 + 截图 | TODO |
| 成长（局内构筑/局外/联动/挑战） | TODO（三选一/养成面板/解锁仪式） | TODO（升级瞬间/结算/选人） | 维度 ≥3 可见可提升 | TODO |
| 镜头演出（推拉摇移/特写/慢镜/定格） | TODO | TODO（剧本节点） | 镜头 ≥5 种 + 截图/录屏 | TODO |
| 联机（若立项） | TODO（组队/房间/协作） | TODO | 双人实测；无则 N/A | TODO |

## 4. 硬规则（不满足不可交付）

- [ ] 叙事资产引用率 100%，无死代码（`grep` 0 引用 = 未交付）
- [ ] 每个角色 ≥1 专属机制，遮名字盲测识别 ≥6/7
- [ ] 每章 ≥1 新玩法元素（只换背景/数值不算）
- [ ] 成长 ≥3 维度，可见、可提升、可回查
- [ ] 镜头语言 ≥5 种，用在真实剧情节点
- [ ] 每个资产有 owner；owner 按体验模块切，不按文件写域切

## 5. 体验验收证据（`project/experience/ACCEPTANCE.json`）

```json
{
  "schemaVersion": 1,
  "playerScore": 0,
  "testers": 0,
  "verbatim": "TODO 玩家原话（能追到 project/feedback/ 记录）",
  "blindRecognition": "0/7",
  "wiringCoverage": "0/0",
  "newMechanicPerChapter": { "1": "TODO", "2": "TODO" },
  "growthDimensions": 0,
  "playtestDate": "YYYY-MM-DD",
  "evidencePaths": ["shots/TODO.png"]
}
```

- 全部字段必填；不适用写 `"N/A"` 并写理由。
- playerScore<60 / blindRecognition<6/7 / wiringCoverage<100% → 阻塞合并。
- testers ≥1 真人；evidencePaths 必须真实存在；没截图等于没验收。

## 6. 合并前门禁

```bash
npm test
npm run check
npm run forge -- check
npm run forge -- experience scan . --gate     # p0>0 退出码 1，红灯不合并
# 然后人工核对第 5 节 JSON 与真人试玩记录
```

最后更新本文件：填掉 TODO、贴证据路径、写 playtestDate，再交给 Lead 做最终体验验收。

# 体验契约速查（Agent 直接执行）

> 触发：新游戏立项 / 重写立项 / 加完内容准备合并 / 玩家评分低 / 用户说「不好玩」「完全不能用」。
> 完整说明 → [docs/EXPERIENCE-ACCEPTANCE.md](../../../docs/EXPERIENCE-ACCEPTANCE.md)；案例 → [experience/cases/qixia-10-100.md](../../../experience/cases/qixia-10-100.md)。
> 铁律：**内部测试/截图全绿 ≠ 玩家满意**。七侠传 `npm test` 5/5、截图 10/10、forge check 全绿，玩家 10/100。

## 1. 双轨自检（合并前必答）

| 轨道 | 必答 | 证据 |
| --- | --- | --- |
| Verification | 能跑、不崩、契约不破、同 seed 一致？ | `npm test`、`npm run check`、`npm run forge -- check`、截图 |
| Validation | 好玩、像 IP、有成长、有叙事？ | playerScore、盲测、每章新机制、成长维度、引用率 |

- 任一 Validation 项缺证据 → 阻塞交付，不得说「完成」。
- 玩家评分 <60 或存在未闭环 high 反馈 → 假阳性，先 `npm run forge -- feedback add` 落原话，再 retro + 重写任务。

## 2. 体验门禁扫描（可执行）

```bash
npm run forge -- experience scan <game-dir> --gate   # p0>0 退出码 1，红灯不合并
npm run forge -- experience scan <game-dir> --json   # 证据落 experience/evidence/
```

至少看 5 类 finding：叙事死代码（narrative-wiring）、角色机制同质（hero-differentiation）、无成长（growth-loop）、无镜头/演出（narrative-surface）、验收缺玩家证据（validation-evidence）。

## 3. 硬规则（贴进任务卡验收条件）

1. **叙事引用率 100%**：内容资产必须被玩家可见界面消费；`grep` 0 引用 = 死代码 = 未交付。
2. **角色差异**：每角色 ≥1 专属机制（资源/状态/操作），遮名字盲测 ≥6/7。
3. **每章 ≥1 新玩法元素**：机关/新行为/规则变化，只换皮与数值不算。
4. **成长 ≥3 维度**：局内构筑/局外养成/联动/挑战/收集任选，可见可提升可回查。
5. **镜头语言 ≥5 种**：推/拉/摇/特写/慢镜或定格，用在真实剧情节点。
6. **每资产有 owner**：按体验模块切，不按文件写域切；Lead 亲自做最终体验验收。
7. **素材来源**：每个玩家可见资产声明 `sourceType`（原著参考/AI 生成/委托/程序占位）与授权；程序占位符不得进交付；流程见 `docs/ART-PIPELINE.md` + artkit，表征盲测 ≥6/7。

## 4. 体验契约表（立项先填，每行必填）

| 资产类型 | 玩家可见表面 | 触发时点 | 证据 | owner |
| --- | --- | --- | --- | --- |
| 叙事 | 对话/Boss 对峙/开场分镜/归位卡 | 进 Boss 前、每章开场、结算 | 引用率 100% + 截图 | TODO |
| 角色机制 | 专属 HUD/动画/选人预览 | 选人、冷却就绪、状态叠层 | 盲测 6/7 + 签名去重 | TODO |
| 关卡机制 | 机关/QTE/追逐/地形 | 每章第 2 波后、Boss 前 | 每章新玩法清单 + 截图 | TODO |
| 成长 | 三选一/养成面板/解锁仪式 | 升级瞬间、结算、选人 | 维度 ≥3 + 截图 | TODO |
| 镜头演出 | 分镜/Boss 登场/必杀/章末 | 剧本节点 | 镜头 ≥5 种 + 录屏 | TODO |
| 联机（若立项） | 组队/房间/协作 | 房间/战斗 | 双人实测；无则 N/A | TODO |

## 5. 证据 JSON（落 `project/experience/ACCEPTANCE.json`）

```json
{
  "schemaVersion": 1,
  "playerScore": 0,
  "testers": 0,
  "verbatim": "玩家原话",
  "blindRecognition": "0/7",
  "wiringCoverage": "0/0",
  "newMechanicPerChapter": {},
  "growthDimensions": 0,
  "playtestDate": "YYYY-MM-DD",
  "evidencePaths": []
}
```

- testers ≥1 真人；verbatim 必须能追到 feedback 记录；evidencePaths 必须真实存在。
- playerScore<60 / blindRecognition<6/7 / wiringCoverage<100% → 阻塞。

## 6. 反模式（看到就停）

- 内部全绿就汇报「完成」；用截图数量当体验证据。
- 内容写完不接线；「加内容」代替「加机制」。
- 先实现后补设计；时间不够跳体验验收。
- 按文件写域分体验：各交零件，无人对最终体验负责。

## 7. 收尾三问

1. 我新增的每个内容资产，玩家在哪个界面、第几秒能看见？
2. 遮住角色名，玩家能说出这七个角色玩法差异吗（≥6/7）？
3. 除工程证据外，我有没有一条真人试玩证据（原话 + 评分 + 截图路径）？
4. 新增的每个玩家可感知状态，有没有进永久快照矩阵并通过独立审计？

## 8. 覆盖矩阵与独立审计（v0.7）

- **覆盖缺口型假阳性**：玩家可感知状态没有永久快照/验收句/断言 → 即使 `npm test` 全绿也判阻塞（定义见 docs/EXPERIENCE-ACCEPTANCE.md §12）。
- 每个可感知状态 = 1 个永久快照场景 + 1 句验收标准；矩阵模板 `templates/game/docs/EXPERIENCE-ACCEPTANCE.md`，场景名冻结。
- **装备→五面联动**：对局 HUD → 结算 → 选关 → 收藏 → 主菜单，缺一即漏检（v1.4 对局 HUD 头像框反例）。
- **AI 文案 phase 断言**：`phase=endgame` 全文不得出现「开局」；阶段词集中管理。
- **发布前独立审计**：fresh-context verifier 只读 diff，专查恒真断言/快照污染/不可达 UI；P0/P1 修复复验后才发布。
- 快照确定性三规则与 dpr2 证据见 docs/ITERATION.md §11；真实数据缺陷六步见 docs/TELEMETRY.md §8。

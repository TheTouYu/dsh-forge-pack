# 体验验收：双轨验收与体验契约（L1）

> 背景：七侠传 v0.1 内部 `npm test` 5/5、无头截图 10/10、`forge:check` 全绿，玩家评分 **10/100**，「完全不能用，需要重写」。
> 内部全绿只证明「没崩」，不证明「好玩」。本文把那次假阳性固化成 L1 门禁：下一款游戏从立项起就受它约束。
> 输入证据：`/root/workspace/qixia-redesign/docs/00-problems-v0.1.md`；案例 [qixia-10-100.md](../experience/cases/qixia-10-100.md)。
> Agent 直接执行的浓缩版 → [experience-contract.md](../skill/game-forge/references/experience-contract.md)；新游戏脚手架自带 [EXPERIENCE-CONTRACT.md](../templates/game/docs/EXPERIENCE-CONTRACT.md)。

## 1. 双轨验收：Verification 与 Validation 是两件事

| 轨道 | 回答的问题 | 证据 | 谁负责 | 失败处置 |
| --- | --- | --- | --- | --- |
| Verification（工程正确性） | 能不能跑、契约破没破、确定性/性能/无 NaN | `npm test`、`npm run assets:check`、`npm run forge -- check`、无头截图、bench | 实现者 | 修代码，红灯不合并 |
| Validation（玩家价值） | 好不好玩、像不像这个 IP、有没有成长与叙事 | 真人试玩评分、盲测识别、每章新机制清单、叙事引用率、成长维度、证据 JSON | 体验 owner + Lead | **阻塞交付**，开反馈与复盘 |

- 合并门槛：两轨都绿。Validation **不允许**被 Verification 替代，也不允许用「多做几张截图」冒充。
- 七侠教训：10/10 截图全绿 × 玩家 10/100 = 验收假阳性；Lead 在自评里把「用 10/10 全绿向用户汇报」列为验收失职。

## 2. 全绿假阳性判定（硬门禁）

**定义**：内部测试/截图/检查全绿（0 error），同时满足以下任一条 → 判定为假阳性，**交付阻塞**：

- 玩家评分 **< 60/100**；
- 存在 `source` 为 player/user、`severity=high` 且未闭环（open/triaged/planned）的反馈；
- 没有真人试玩证据（只有无头截图 / Agent 自测）；
- 叙事资产引用率 < 100%（仓库里存在没接线的叙事死代码）。

**处置顺序（不可跳步）**：

1. `npm run forge -- feedback add` 落玩家原话（source=player、severity=high、tag=perception）；
2. 开 retro / 诊断书，写根因（不是写安慰）；
3. 建重写或返工任务卡，把本文的硬规则写进验收条件；
4. 禁止向用户宣称 ok / 完成 / 可发布；
5. Lead 亲自复玩一局后重做最终体验验收。

> 七侠实例：`npm test` 5 个用例只测「能启动/数据字段齐全/同 seed 一致/Boss 钩子可用」，`snapshot` 10 个场景只测「能出图」，没有任何一条测「玩家是否觉得好玩/像原著」。

## 3. 体验契约：内容资产 → 玩家可见表面

每个内容资产在写第一行代码前就要声明：**玩家在哪看见它、什么时候看见、用什么证据证明、谁负责**。
没有这一行的资产 = 未交付（七侠 `narrative.js` 就是反例）。

| 资产类型 | 玩家可见表面 | 触发时点 | 验收证据 | owner |
| --- | --- | --- | --- | --- |
| 叙事（台词/考据/剧情） | 对话框、Boss 对峙演出、章节开场分镜、归位卡 | 进 Boss 前 3s、每章开场、通关结算 | grep 引用 ≥1 处 + 截图 + wiringCoverage=100% | 叙事 owner |
| 角色机制（技能/被动/专属资源） | HUD 专属资源条、独特动画、技能描述、选人页玩法预览 | 选人页、技能冷却就绪、专属状态叠层 | 盲测 ≥6/7 + 机制签名去重表 + 截图 | 角色 owner |
| 关卡机制（机关/追逐/QTE/地形） | 关卡内可交互物、地形变化、事件演出 | 每章第 2 波后、Boss 前、章末 | 每章新玩法清单 + 截图/录屏 | 关卡 owner |
| 成长（局内构筑/局外养成/联动/挑战） | 升级三选一、养成面板、解锁仪式、挑战入口 | 升级瞬间、结算、选人页 | growthDimensions ≥3 且可见可提升 + 截图 | 系统 owner |
| 镜头演出（推拉摇移/特写/慢镜/定格/分层） | 开场分镜、Boss 登场、必杀、章末收尾 | 剧本节点（每个节点标镜头类型） | 镜头语言 ≥5 种清单 + 截图/录屏 | 演出 owner |
| 联机（若立项） | 组队入口、房间、协作机制 | 组队/房间/战斗 | 双人实测记录 + 截图；无联机写 N/A 与理由 | 联机 owner |

表格规则：每个资产必须同时有 owner 与触发时点；触发时点写「大概/后续」视为未填。

## 4. 硬规则（不满足即不可交付）

**R1 叙事资产引用率 100%，死代码 = 未交付。**
所有叙事数据必须被至少一个玩家可见界面消费；`grep` 0 引用即死代码。
七侠：`narrative.js` 5 组导出（BOSS_TAUNTS / HERO_UNLOCK_LINES / HERO_SELECT_QUOTES / HEBI_LINES / CHAPTER_LOADING_TIPS）→ 源码与入口 **0 处引用**；211 行原著考据没有进入任何界面。

**R2 每个角色 ≥1 专属机制，盲测识别 ≥6/7。**
专属资源/状态/操作三选一以上，七人互不等价；遮住名字做盲测，玩家要能说出各自玩法差异。
七侠：七人共用同一战斗循环（移动→自动索敌→2 技能→冲刺），技能走 `CASTERS[skill.type]` 通用实现；14 个主动技能中 6 个（43%）是重复原型。

**R3 每章 ≥1 新玩法元素。**
机关/新敌人行为/规则变化/新资源至少一个，且玩家能自己指出来；只换背景和波次数值不算。
七侠：8 章差异只有背景图、波次时间表与数值，全仓库检索「机关/陷阱/追逐/QTE」0 命中。

**R4 成长 ≥3 个维度。**
局内构筑 / 局外养成 / 角色联动 / 挑战 / 收集中任选 3 个，各自可见、可提升、可回查。
七侠：局内局外零成长，存档只有 `unlockedChapter / cleared / best / lastHero` 4 个字段，一局打完即结束。

**R5 镜头语言 ≥5 种。**
推、拉、摇、特写、慢镜或定格、景深分层中至少 5 种，且用在真实叙事节点上，不是 API 里写了算。
七侠：相机只有「横向跟随 + 固定 y」，镜头相关代码 0 命中；没有演出手段，剧情写出来也只能弹字。

**R6 每个资产有 owner，无主资产不可交付。**
owner 按体验模块切，不按文件写域切（见 §8）。

## 5. 体验验收证据格式

合并前落盘到 `project/experience/ACCEPTANCE.json`（新游戏脚手架模板见 [EXPERIENCE-CONTRACT.md](../templates/game/docs/EXPERIENCE-CONTRACT.md)）：

```json
{
  "schemaVersion": 1,
  "playerScore": 42,
  "testers": 3,
  "verbatim": "玩家原话，不是 Agent 转述",
  "blindRecognition": "4/7",
  "wiringCoverage": "8/8",
  "newMechanicPerChapter": { "1": "可破坏地形", "2": "追逐战" },
  "growthDimensions": 2,
  "playtestDate": "2026-12-03",
  "evidencePaths": ["shots/perception-unlock.png", "project/feedback/F-20261203-01.json"]
}
```

- 全部字段必填；不适用写 `"N/A"` 并写理由，不能留空。
- `playerScore < 60`、`blindRecognition < 6/7`、`wiringCoverage < 100%` 任一触发即阻塞合并。
- `testers` 至少 1 名真人；Agent 自测写 0 = 无效证据。
- `verbatim` 必须能追到 `project/feedback/` 的原话记录；没有 feedback 记录 = 没证据。
- `evidencePaths` 必须真实存在，并写进本轮汇报；「没截图等于没验收」。

## 6. 素材来源与表征保真（美术门禁）

七侠 A1/A2 教训：角色「脱离名字就无法辨识」——像素形象是程序化拼色块的占位实现，没有任何原画输入。**占位符一旦进入交付，玩家第一眼就判定「低成本」。**

- 每个玩家可见资产（角色/场景/UI/立绘/特效/Boss）必须在资产清单声明 `sourceType`：`原著参考` / `AI 生成` / `委托` / `程序占位`，并附来源与授权（原作图、生成提示与模型、委托记录或生成代码）。
- 来源缺失或授权不清的资产 = 不可交付；「反正改了颜色」不算参考。
- `程序占位` 只允许存在于开发分支，**不得进入交付版本**；交付前用扫描器/清单核对占位符清零（占位符 = 未交付，与叙事死代码同规则）。
- 表征保真：遮住名字盲测识别 ≥6/7；角色造型语言（比例/轮廓/配色/装备结构）必须来自 IP，不允许七人同模板换色。
- 工具与流程：`docs/ART-PIPELINE.md`（素材来源登记、占位符清单、生成/委托流程）+ artkit 模块（资产来源与占位检查）；每次交付附「素材来源表 + 盲测结果」。
- 证据并入 §5 的 `evidencePaths`（素材来源表、盲测记录、占位扫描输出）。

## 7. 立项前置：genre-IP fit 论证

**先证明「什么玩法才配这个 IP」，再写代码。** 未论证 = 不开工，这一步的成本远低于写完再重写。

1. IP 的不可替代体验是什么：七侠是「七人合璧 / 羁绊 / 宿敌对峙 / 归位成长弧线」，不是「刷怪爽」。
2. 候选玩法各能承载哪几条，为什么其他候选不行；写进设计文档由 Lead 评审。
3. 该玩法模板结构上天然缺什么（survivor-like 缺角色差异、剧情演出、成长构筑），用什么结构补，而不是事后加内容贴皮。
4. 七侠教训：直接套 stardust-survivors 模板 → 七侠被压成「一个角色骨架 × 七套颜色」。若先做 fit 论证，会在写代码前就换玩法或改结构。

## 8. 体验负责人：按体验模块切分，不按文件写域

| 体验模块 | owner | 验收物 |
| --- | --- | --- |
| 叙事 / 镜头演出 | 叙事 owner | 引用率 100%、镜头语言 ≥5、Boss 对峙截图 |
| 角色机制 / 差异 | 角色 owner | 盲测 ≥6/7、机制签名去重表 |
| 成长 / 反馈 | 系统 owner | 成长三面截图、成长维度 ≥3 |
| 关卡 / 玩法 | 关卡 owner | 每章新机制清单 + 截图 |
| 最终体验 | **Lead（不可委托）** | playerScore、试玩结论、是否阻塞 |

- 文件写域可以并行；体验模块必须有唯一 owner，且每个 owner 交付的是「玩家能看见的东西」，不是「文件写完了」。
- Lead 必须亲自玩一局再做最终验收，不得用队友汇报/截图数量替代。
- 七侠教训：按「文件写域」切分工 → 三位队友各交零件，**无人对最终体验负责**。

## 9. 反模式清单

| 反模式 | 后果 | 替代 |
| --- | --- | --- |
| 先实现后补设计 | 结构定型，补不进去（七侠共用同一骨架） | 先 genre-IP fit + 体验契约 |
| 内部全绿就汇报 | 验收假阳性（10/10 × 10/100） | 双轨验收，Validation 缺证据=阻塞 |
| 内容写完不接线 | 死代码（narrative.js 0 引用） | 资产声明呈现表面 + 引用率 100% |
| 用「加内容」代替「加机制」 | 第 2 章开始重复 | 每章 ≥1 新玩法元素 |
| 用截图数量当体验证据 | 画面好看但不好玩 | 真人试玩 + 盲测 + verbatim |
| 无主资产 / 无主体验模块 | 互相以为对方做，实际没人做 | 契约表每行必须写 owner |
| 只看工程指标 | 测「没崩」不是测「好玩」 | Validation 一票否决 |
| 时间不够就跳体验验收 | 交付即失败 | 砍功能，不砍验收 |

## 10. 交付 checklist（合并前逐条勾）

- [ ] genre-IP fit 论证已写、已评审（未论证不开工）
- [ ] 体验契约表填满：每个资产有可见表面、触发时点、证据、owner
- [ ] 每个玩家可见资产有 `sourceType` + 来源授权；无程序占位符进入交付；盲测识别 ≥6/7
- [ ] `npm run forge -- experience scan <game-dir> --gate` 无 p0（叙事接线/角色差异/成长维度）
- [ ] 叙事资产引用率 100%，仓库无叙事死代码
- [ ] 每个角色 ≥1 专属机制；盲测识别 ≥6/7
- [ ] 每章 ≥1 新玩法元素，且有截图/录屏
- [ ] 成长维度 ≥3，全部可见、可提升、可回查
- [ ] 镜头语言 ≥5 种，出现在真实剧情节点的截图里
- [ ] `project/experience/ACCEPTANCE.json` 字段齐全，evidencePaths 真实存在
- [ ] 真人试玩 ≥1 次（Lead 亲自），playerScore ≥60，high 反馈已闭环
- [ ] 合并前跑 [ITERATION.md](./ITERATION.md)「validation 门禁」一节
- [ ] 瞬时状态矩阵无缺口：每个玩家可感知状态有永久快照场景 + 1 句验收标准 + 自动化断言（§12）
- [ ] 装备态五面联动检查通过（对局 HUD → 结算 → 选关 → 收藏 → 主菜单）；AI 文案 phase 断言通过
- [ ] 发布前独立审计 verdict = pass / pass-with-risks，P0/P1 已修复并复验（§12.6）
- [ ] 本轮经验已回流：失败模式进 experience/cases，工具缺口进 retro friction

## 11. 与既有文档的关系

- 本文是**验收门槛**；具体感知/成长验收见 [player-perception.md](../skill/game-forge/references/player-perception.md)、难度见 [DIFFICULTY.md](./DIFFICULTY.md)、玩家数据口径见 [TELEMETRY.md](./TELEMETRY.md)。
- §12 是本文的**覆盖补丁**：§2 判「测了但没测玩家价值」，§12 判「玩家价值测了，但可感知状态没进矩阵」。
- 反馈如何落盘与关联任务/复盘见 [LAB_OS.md](./LAB_OS.md)；团队分工见 [team-lead.md](../skill/game-forge/references/team-lead.md)。
- 新游戏脚手架必须自带 [EXPERIENCE-CONTRACT.md](../templates/game/docs/EXPERIENCE-CONTRACT.md)，第一轮就填，不等到验收。
- 素材来源与表征保真见 `docs/ART-PIPELINE.md` 与 artkit 模块；程序占位符不得进入交付版本。
- 生产线文档（v0.4）：[KICKOFF.md](./KICKOFF.md)（从零开工）、[ART-GENERATION.md](./ART-GENERATION.md)（一图多素材规范/切图/API 接入）、[AUDIO-VIDEO-PIPELINE.md](./AUDIO-VIDEO-PIPELINE.md)、[STORY-PIPELINE.md](./STORY-PIPELINE.md)、[CONTENT-SCHEMA.md](./CONTENT-SCHEMA.md)。
- 内容/叙事/音频/美术门禁命令与示例见 [CONTENT_GUIDE.md](./CONTENT_GUIDE.md) §10、[ITERATION.md](./ITERATION.md) §14。

## 12. 感知状态覆盖（v0.7）

> 来源：象棋 v1.4.0 交付 125 测试 + 26 快照全绿，玩家实测约 2 小时抓到 **2 个 P0**（无悔引导 UI 与页脚重叠、对局 HUD 没接装备头像框）与 3 个感知缺陷（R-20261204-02；F-20261204-01/02/03/04/07）。
> 结论不是「测试写错了」，而是**玩家可感知状态根本没进验收矩阵**——没测的状态当然全绿。

### 12.1 覆盖缺口型假阳性（硬门禁）

**定义**：Verification 全绿，但存在「有玩家可见状态、却无永久快照 / 无一句验收标准 / 无自动化断言」的缺口 → 判**覆盖缺口型假阳性**，交付阻塞。与 §2 的「全绿假阳性」并列，不互相替代。

判定（满足任一条即阻塞）：

- 新增/改动的玩家可感知状态未进瞬时状态矩阵；
- 矩阵已登记但证据缺失：没有截图、没有断言、或截图不是本次终验产物；
- 「装备/外观」只做了某一个场景（如只在菜单生效、对局 HUD 缺失）。

与案例 002 的关系：七侠 10/100 是「只测了没崩」；象棋 v1.4 是「测了玩家价值方向，但瞬时状态覆盖不全」。两次都是**玩家先于我们发现问题**，根因同类：验收矩阵不完整。

### 12.2 瞬时状态矩阵（每个可感知功能一行）

列模板：**状态 | 永久快照场景名 | 视觉验收标准 | 证据路径 | 自动化断言**。

- 至少覆盖：将军 / 被将军、吃子、绝杀、和棋（三次重复 / 自然限着）、长将判负、超时、无悔/特殊规则引导、装备态、低时间告警、AI 提示与推演、复盘、结算与解锁、减弱动态效果。
- 场景名 = 快照工具（如 `tools/snapshot.mjs --scenario <name>`）的 `name`，也是 `shots/<name>.png`；**场景名冻结，不改名**，新增状态先改矩阵再加场景。
- 每个新增可感知功能 = 1 个永久快照场景 + 1 句验收标准；汇报必须贴截图路径，只贴测试输出不算。
- 矩阵模板：[templates/game/docs/EXPERIENCE-ACCEPTANCE.md](../templates/game/docs/EXPERIENCE-ACCEPTANCE.md)；真实样例（只读参考）：xiangqi-master `docs/EXPERIENCE-ACCEPTANCE.md`（65 个场景）。

### 12.3 装备 / 外观 → 五面联动

任何装备/外观（棋盘、棋子、头像框、称号、特效）必须检查 5 类场景：

**对局 HUD → 结算 → 选关 → 收藏 → 主菜单**；不允许只做一处（v1.4 头像框只在菜单/档案生效、对局 HUD 漏检即为反例）。

- 装备状态必须持久化并跨场景一致；默认外观与旧版本 1:1（未装备时行为不变）。
- 图标/头像等小尺寸场景要给简化版（如 28px 迷你框），并单测降级路径。
- 外观准入还要过可读性门禁（§12.5），不能只验证「能用」。

### 12.4 AI 文案 phase 断言

- 阶段词（开局 / 中局 / 残局）集中管理，只由 `phase` 选词；`phase` 必须由真实局面事实推导（以 ply 为主、子力兜底）并透传到分析 worker。
- 断言：`phase=endgame` 时 lesson 全文不得出现「开局」；反之 opening 不得出现「残局」。改文案先补断言——v1.4 残局说「开局」就是漏检（coach.js 用「活子」事实硬编码「开局」；F-20261204-06）。
- 提示/教练类功能另有耗时预算与 phase 断言细则，见 [player-perception.md](../skill/game-forge/references/player-perception.md) §9。

### 12.5 外观准入与可读性（v0.7）

- 新增棋盘/棋子/头像框/称号必须过对比度断言：**文字色 ≥ 4.0、外缘 × 每张底色 ≥ 1.6**，并记录余量最小项。证据：xiangqi R-20261204-01/02 的 `uiSkins` 门禁（字色最低 4.97、外缘最低 1.83）。
- 视觉验收以 **dpr2 终图**为准；dpr1 只作冒烟，不得覆盖 dpr2 证据（见 [ITERATION.md](./ITERATION.md) §11）。
- 动态效果（抖动/闪白/粒子）必须提供「减弱动态效果」开关，关闭后同 seed 可复现为静态。

### 12.6 发布前独立审计

- 每个发布候选必须有 **fresh-context verifier**：不参与实现、只读 diff 与证据，专查恒真断言、快照污染、不可达 UI、证据与描述不符、矩阵缺口。
- verdict = `pass` / `pass-with-risks` / `fail`；P0 必修，P1 修复并补回归后才允许发布。
- verifier 只出报告不改代码；处置记录进发布记录与 retro。方法见 [TEAM_LEAD.md](./TEAM_LEAD.md) §4.5 与 [ITERATION.md](./ITERATION.md) §15。

### 12.7 机器可校验（可选但推荐）

- 快照确定性三规则（固定 deviceId/时钟、每场景重置、单跑 = all sha256）见 [ITERATION.md](./ITERATION.md) §11；工具 `templates/game/tools/snapshot-check.mjs` + `project/snapshots.json`。v0.7.1 起同一 suite 单轮只跑一次：工具默认按构建指纹复用上一轮证据（输入未变 → 0 渲染），发布候选或改确定性相关代码时用 `--force` 全量一次，缓存语义见 ITERATION §11.3。
- 真实数据每次提交前用 `feedback-report` 汇总；批次分诊模板 [templates/game/docs/PLAYER-FEEDBACK.md](../templates/game/docs/PLAYER-FEEDBACK.md)，流程见 [LAB_OS.md](./LAB_OS.md) §5.7。

# 09 · 双轨验收：工程正确性 ≠ 玩家价值

> 落地原则 3（可执行）与原则 6（感知/体验）。一句话：**"测试全绿"只证明系统没崩，不证明玩家还愿意玩；验收必须同时回答"能不能用"和"值不值得用"。**
> 上浮依据：两个不同领域的真实项目复现同一失败模式——象棋“皮肤/成就做了但玩家感知不到”（[案例 001](../experience/cases/001-xiangqi/CASE.md)）、七侠传 v0.1 内部 10/10 全绿但玩家 10/100（[案例 002](../experience/cases/002-qixia-10-100/CASE.md)）。象棋两轮真实迭代进一步暴露第三类假阳性——**覆盖缺口型假阳性**（[案例 003](../experience/cases/003-xiangqi-player-data-loop/CASE.md)）。

## 1. 六个定义

| 术语 | 定义 | 失败长相 |
| --- | --- | --- |
| Verification（工程验证） | 系统是否按规格工作：测试、构建、类型、契约、确定性、性能 | "npm test 5/5、截图 10/10" |
| Validation（价值验证） | 目标用户是否真的获得价值：试玩评分、感知、盲测、留存意愿 | 玩家评分 10/100 |
| Experience Contract（体验契约） | 内容资产 → 玩家可见表面 → 触发时点 的三列映射；每条资产必须声明"在哪个界面、哪一秒被看到" | narrative.js 写好却 0 引用 |
| Wiring Coverage（接线率） | 被呈现层真实引用/触发的体验资产占全部资产的比例，目标 100% | 叙事资产 0/48 |
| False Green（全绿假阳性） | 内部检查全绿但外部价值失败；根因是验收口径只覆盖 Verification | 10/10 截图 × 10/100 玩家分 |
| Coverage False Green（覆盖缺口型假阳性） | 工程轨既有检查真实全绿，但玩家可感知状态未进入固定验收矩阵（矩阵缺项）；根因是覆盖面，不是测试造假 | 125 测试 + 26 快照全绿，玩家 2 小时发现 2 个 P0 |

## 2. 双轨验收表

| 轨 | 回答的问题 | 证据 | 负责人 | 失败处置 |
| --- | --- | --- | --- | --- |
| 工程轨 Verification | 能不能用？可复现吗？ | test / verify / check / screenshot / data / perf（见 [07](07-acceptance.md)） | 实现者 + 集成者 | 修复后重跑，数字写进 health |
| 价值轨 Validation | 值不值得用？玩家感知到了吗？ | playerScore + testers + verbatim + blindRecognition + wiringCoverage + 每章新机制 + 成长维度 + playtestDate | 体验负责人（按体验模块切分）+ Lead 最终验收 | **阻塞**发布；转任务卡；回写 spec/契约 |

规则：两轨都通过才算验收完成；任一轨失败不得用另一轨的全绿冲抵；**价值轨证据缺失 = 未验收，不是"通过"**。

## 2.5 覆盖缺口型假阳性（Coverage False Green）

**定义**：工程轨的既有检查全部真实通过（测试、快照、verify 都不是假的），但**玩家可感知的状态没有进入固定验收矩阵**——矩阵缺项，于是玩家先于团队发现 P0。它不是“没做 Validation”，也不是“资产未接线”，而是**工程轨自身的覆盖面缺口**：测试是对的，缺的是“该测什么”的清单。

| 假阳性类型 | 缺什么 | 典型长相 | 案例 |
| --- | --- | --- | --- |
| 价值轨缺失（False Green） | 没有真实试玩/玩家分 | test 5/5、截图 10/10，玩家 10/100 | 002 七侠传 |
| 接线缺失（Wiring Gap） | 内容资产未进呈现层 | `narrative.js` 写好但 0 引用 | 002 七侠传 |
| **覆盖缺口（Coverage False Green）** | 玩家可感知状态未进验收矩阵 | 全量测试 + 快照全绿，实玩 2 小时发现 2 P0 | 003 象棋 |

**真实证据（案例 003，象棋 v1.4）**：内部 `npm test 125/125`、26 个快照场景、`npm run verify` 全绿；玩家实玩约 2 小时后指出——无悔引导 UI 压页脚、对局 HUD 头像框未装备、和棋无原因无棋谱。前两条有实现但没进快照矩阵（UI 装备态没做“装备→对局”联动检查），第三条“和棋解释”根本没被列成验收状态。根因是**矩阵里没有这些状态**，不是断言写错。

**硬规则**：

1. 有玩家感知面的项目必须维护**感知状态矩阵**（`docs/EXPERIENCE-ACCEPTANCE.md` 或等价文档表）：每行 = 状态 → 固定场景名 → 证据路径 → 自动化断言，四列缺一即视为缺项。
2. **矩阵缺项 = 工程轨未完成**，不得用“测试全绿 / 截图存在 / 功能已实现”冲抵；发布阻塞（见 §6）。
3. 新增玩家可感知状态必须**同批**进矩阵 + 永久快照场景；先实现后补矩阵视为未交付。场景名冻结，改名等于断证据。
4. 发布前由**独立审计**（[07 §3.6](07-acceptance.md)）抽查矩阵完整性：状态是否覆盖本轮改动面、每行断言是否真断言（防恒真断言）、单场景与全量是否一致。
5. 矩阵随项目演进只增不减；删状态要写原因（状态下线/合并），不允许悄悄删行。

两类假阳性相邻但不同：002 要补 Validation 与体验契约；003 要补**状态矩阵 + 独立审计 + 批次分诊**（[04 §7](04-feedback.md)）。互链：[案例 002](../experience/cases/002-qixia-10-100/CASE.md)、[案例 003](../experience/cases/003-xiangqi-player-data-loop/CASE.md)。

## 3. 体验契约（硬规则）

内容型项目必须在 `docs/EXPERIENCE-CONTRACT.md`（模板 `@templates/game/docs/EXPERIENCE-CONTRACT.md`，或等价文档表）逐条声明：

    { "asset": "BOSS_TAUNTS / 猪无戒", "surface": "Boss 战开场字幕", "trigger": "进入 Boss 房 0.8s", "status": "wired" }

硬规则：

1. **未接线 = 未交付**：资产写进仓库不算交付；只有出现在玩家可见表面、且触发时点明确才算。
2. **引用率 100%**：叙事/教程/内容资产未被呈现层引用前不得标记完成；`wiringCoverage < 100%` 视为工程轨未完成。
3. **触发时点可测**：每个表面写清触发条件与验收方式（截图场景名 / 时间戳 / 操作路径），由扫描器或脚本复跑。
4. **删要显式**：不接线的资产要么接线、要么从"本轮交付"移出并写原因，不允许"躺着"。
5. **契约先于实现**：体验契约与内容资产同批冻结；没有契约的内容生产不为实现"做好准备"。

反例（七侠传 v0.1 铁证）：`narrative.js` 含 9 段 Boss 台词、7 段归位台词、7 句选人语录、合璧台词、8 章提示，`grep -rn "narrative" src/ index.html styles.css` → **0 处引用**；玩家可见剧情文字 1-3 章共 12 行。

## 3.5 材料与表征（Material & Representation）

体验从"素材从哪来"开始；没有来源纪律，美术/叙事无法验收，占位符会混进交付（完整心法见 [10-material-representation.md](10-material-representation.md)）。

- **素材来源必须声明 sourceType**：`original-work`（原著/参考图）、`ai-generated`、`commissioned`（委托）、`procedural-placeholder`（程序占位）四类之一；每份玩家可见素材登记到 `project/assets/PROVENANCE.json`（含 license/model/prompt/delivered/updatedAt）。
- **占位符不得进入交付**：`procedural-placeholder` 只能用于开发期，必须标 `delivered:false`；最终验收里 `delivered:true` 的素材不得是占位（程序化素材可当占位，不能当成品）。
- **表征保真盲测**：去掉名字/标识后，玩家能认出角色的比例目标 ≥6/7（七侠传重写约束 R-A2）；盲测题目、样本与结果进体验证据（§5 的 `blindRecognition`）；风格一致性以 `docs/ART-BIBLE.md` 为唯一真相源。
- **不可追溯 = 不可交付**：没有来源与授权的素材不得进入发布包（版权/合规红线）；AI 生成需保留模型/提示词/seed 与人工筛选记录。
- 三个必答问题：素材从哪来（source）？玩家能不能认出来（fidelity）？现在是不是占位（placeholder）？

## 4. 体验负责人按体验模块切分

| 体验模块 | 交付物 | 验收证据 |
| --- | --- | --- |
| 叙事/演出 | 剧情触发点、分镜、Boss 对峙、镜头语言 | 录屏 + 叙事引用率 |
| 角色差异 | 专属机制/资源/操作、盲测可辨识 | 盲测识别率 + 对比截图 |
| 成长与留存 | 局内外成长维度、重复游玩驱动 | 成长维度数 + 次日意图 |
| 关卡节奏 | 每章新机制、难度曲线、卡点解释 | 每章新机制清单 + 试玩数据 |
| 视听/首小时 | 美术输入、反馈语言、加载/开场 | 截图/录屏 + 首小时留存观察 |

- Lead 不得按"文件写域"分工（"你写 src/narrative.js"）就认为交付了体验；**必须按玩家旅程模块分工，并亲自做最终体验验收（有否决权）**。
- 七侠传反例：三位队友各自交齐写域，整体体验无人负责；Lead 用 10/10 截图全绿汇报，是验收失职。

## 5. 体验验收证据格式

证据文件放 `project/experience/ACCEPTANCE.json`（模板 `templates/game/project/experience/ACCEPTANCE.json`，由 `node project/experience/check.mjs` 硬门禁消费）；多轮试玩可用 `EXP-YYYYMMDD-NN.json` 留档。必备与推荐字段：

    {
      "schemaVersion": 1,
      "updatedAt": "2026-12-03T22:00:00+08:00",
      "acceptedBy": "Lead",
      "playerScore": 10,
      "scoreScale": "0-100",
      "participants": 1,
      "verbatim": ["完全不能用，需要重写"],
      "blindRecognition": "1/7",
      "wiringCoverage": "0%",
      "newMechanicPerChapter": [false, false, false],
      "growthDimensions": 0,
      "playtestDate": "2026-12-03",
      "evidence": ["/root/workspace/qixia-redesign/docs/00-problems-v0.1.md"]
    }

上面这组是七侠传 v0.1 的**真实反例**（playerScore 10 / participants 1）：门禁会拒绝，证明证据格式能抓到假阳性。

| 字段 | 口径 |
| --- | --- |
| playerScore / scoreScale | 0-100；自定义量表必须写 scale，不同量表不可比 |
| testers / participants | 独立试玩人数（模板字段名为 participants）；<3 人视为样本不足、不能作为验收证据，<30 不做统计显著结论 |
| acceptedBy | 最终体验验收负责人（Lead），不能是写实现的人自评 |
| verbatim | 玩家/用户原话（可脱敏，不改意思） |
| blindRecognition | 盲测识别率（如去掉名字后认出 6/7 角色） |
| wiringCoverage | 内容资产接线率，目标 100% |
| newMechanicPerChapter | 每章是否新增玩法元素/关卡机制的布尔数组 |
| growthDimensions | 成长维度数：局内构筑/局外养成/角色联动/挑战/收集 |
| evidence | 可读路径：截图/录屏/导出数据/诊断书；缓存 URI 不算 |

该格式由 `metaf check` 的 `validation-evidence` 检查项与 L1 体验扫描器共同消费；硬门禁脚本（模板自带）判据：playerScore < 60 / participants < 3 / 缺 evidence 或 acceptedBy → exit 1。扩展字段为可选，不破坏旧项目。

## 6. 阻塞判据（硬门禁）

内部工程轨全绿 **且** 满足任一条件 → 阻塞，不得发布/交付：

1. `playerScore < 60`（有真实试玩样本时）。
2. 存在未关闭的 high 负反馈（perception / content / balance 类）。
3. `wiringCoverage < 100%`（叙事/内容资产存在死代码）。
4. `newMechanicPerChapter` 含 false（内容型/关卡型项目）。
5. `growthDimensions < 3`（承诺了成长/留存的项目）。
6. 声明了玩家感知面的项目，**感知状态矩阵存在缺项**（新增状态未进矩阵 / 矩阵行无固定场景或无断言；见 §2.5）。

例外：纯内部重构、无玩家接触面的变更可只跑工程轨，但任务卡必须写"无体验面"依据；无法量化时按 [07 §4](07-acceptance.md) 给人工评估口径，不伪造数字。**内部全绿不是豁免理由**。

## 7. 与 04 / 05 / 07 的分工

- [04-feedback.md](04-feedback.md)：反馈怎么收、感知验收三问、闭环状态机（价值轨的原料与证据来源）。
- [05-experience.md](05-experience.md)：经验怎么回流、案例/上浮判定（本篇是上浮产物）。
- [07-acceptance.md](07-acceptance.md)：工程轨怎么验（截图/数据/难度/稳定性），本篇补价值轨与合轨门禁。
- [10-material-representation.md](10-material-representation.md)：素材从哪来、来源登记（PROVENANCE）、表征保真盲测；本篇管"玩家有没有感知到"，10 管"感知到的东西从哪来、保真吗"。
- 09（本篇）：两轨怎么合、体验契约、负责人、证据格式、阻塞判据、诚实性。

## 8. 上浮理由（换领域仍成立）

- 案例 A（[001 象棋](../experience/cases/001-xiangqi/CASE.md)）：皮肤/头像/成就/成长"做了但没弹出"，玩家感知不到——功能交付 ≠ 感知交付。
- 案例 B（[002 七侠传](../experience/cases/002-qixia-10-100/CASE.md)）：内部 test 5/5、无头截图 10/10、forge:check 全绿，玩家 10/100；narrative.js 0 引用、七侠共用骨架、无成长、存档 4 字段。
- 案例 C（[003 象棋玩家数据闭环](../experience/cases/003-xiangqi-player-data-loop/CASE.md)）：v1.4 内部 125 测试 + 26 快照全绿，玩家 2 小时发现 2 个 P0；v1.5 起补感知状态矩阵（40→65 个永久场景）、发布前独立审计、批次化交付与真实数据回归，验证“覆盖缺口可预防”。
- 两个不同领域（棋类 vs 动作闯关）复现同一模式："内部正确性全绿 + 外部价值失败"与"资产存在但未接线"，满足 05 §6 的上浮门槛（≥2 项目复现）。
- 换领域判定：任何有"用户/玩家/读者/客户"的项目都适用（文档产品看引用/阅读覆盖，SaaS 看激活/留存）；不限于游戏，故进 L0 而非停在 L1。

## 9. 检查清单（交付前逐条过）

- [ ] 两轨都有证据：工程轨按 07 清单；价值轨按 §5 格式，缺一不算验收。
- [ ] Experience Contract 覆盖全部内容资产；`wiringCoverage` 数字有命令/扫描器可复现。
- [ ] 真实试玩/用户样本在交付前发生；样本量、方法、局限写明，<3 标"方向参考"。
- [ ] 阻塞判据逐条过；全绿时**特别**检查 playerScore 与 high 负反馈。
- [ ] 感知状态矩阵覆盖本轮改动：新增状态有场景 + 断言；发布前独立审计已抽查（§2.5、[07 §3.6](07-acceptance.md)）。
- [ ] Lead 亲自做最终体验验收并在报告写结论（不是"队友说做完了"）。
- [ ] 证据可读路径写进任务卡 / feedback / retro；旧截图不当新证据。
- [ ] 内部全绿与外部失败同时出现时，先修验收口径，再改产品，否则下一轮仍假阳性。

## 10. 反模式（看到就停下来）

- "内部全绿所以能发布"：把 False Green 当成功信号，是 10/100 的直接原因之一。
- 内容资产写进仓库就标完成，没人负责接线（narrative.js 死代码；考据 211 行未进入游戏）。
- 体验验收靠"我觉得可以"，没有玩家分/原话/样本信息。
- 让写文件的人自评体验；Lead 只看 diff 与截图，不看试玩。
- 用 sample=1 的结论改数值或宣布"验证通过"。
- 只有工程轨门禁，玩家分 <60 时仍然合并/发布。
- 体验证据事后补、旧截图复用、只报通过项（selective reporting）。
- 测试/快照全绿就发布，但矩阵里没有本轮新增状态（Coverage False Green，见 §2.5）。
- 只让写实现的人自测自审，没有 fresh-context 独立审计（[07 §3.6](07-acceptance.md)）。

# PRODUCTION-PLAN · 制作阶段计划（<游戏名>）

> 千星奇域（kind=qianxing）沿用本模板：M1 的产物是「套件 build 可复现 + 宿主内可玩 + 真机证据」，不是本地模拟截图。

> 用途：把 GAME-BRIEF + QUALITY-BAR 落成 M0-M4 阶段门禁与范围锁定。**未通过当前阶段门禁，不得进入下一阶段**（spec/11）。
> 关联：`docs/GAME-BRIEF.md`（立项书）、`docs/QUALITY-BAR.md`（质量基准）、`docs/EXPERIENCE-CONTRACT.md`（体验契约）、`docs/ART-BIBLE.md`（美术圣经）。

## 1. 当前状态

- 当前阶段：TODO（M0 立项 / M1 垂直切片 / M2 系统扩展 / M3 内容量产 / M4 打磨发布）
- 门禁状态：TODO（未开始 / 进行中 / 已通过；阻塞项是什么）
- 下一里程碑：TODO（可执行的一句话）
- 更新日期：TODO

## 2. 阶段总览

| 阶段 | 目标 | 产物 | 退出条件（可执行） |
| --- | --- | --- | --- |
| M0 立项 | 定体验、质量基准、范围 | GAME-BRIEF / QUALITY-BAR / 本文件 / 体验契约 | `node bin/metaf.mjs check` 中 kickoff-evidence 无 warning + 用户确认 |
| M1 垂直切片 | 1 章可玩切片达到质量基准 | 可玩构建 + 体验证据 | `node project/experience/check.mjs` exit 0；M1 门槛全过 |
| M2 系统扩展 | 机制扩成完整系统 | 7 侠差异 / 成长 / 存档 / 关卡框架 | 双轨验收 + 七人盲测 + 成长维度证据 |
| M3 内容量产 | 按管线生产章节与素材 | 章节 / 剧情 / 素材 + PROVENANCE | 资产管线可重跑 + PROVENANCE 100% + wiringCoverage 100% |
| M4 打磨发布 | 修质量、发布 | 发布包 + 试玩报告 | 发布门禁（spec/09 §6 + spec/10 §7）全过 |

## 3. 各阶段门禁详情

### M0 立项（未过不得写玩法代码）

- 目标：把"做什么、凭什么算好、范围多大"写清楚。
- DoD：GAME-BRIEF、QUALITY-BAR、PRODUCTION-PLAN、EXPERIENCE-CONTRACT 齐；3 个待拍板问题有用户答案；质量基准每维度有锚点 + 门槛。
- 可执行验收：`node bin/metaf.mjs check`（kickoff-evidence 无 warning）+ 用户确认记录可读。
- 范围锁定（只允许做）：脚手架、文档、工具链、素材试产；**不写玩法代码**。
- 证据：`project/decisions/` 的确认记录 + 上述文档。

### M1 垂直切片

- 目标：1 章 15-30 分钟可玩切片，把美术 / 音乐 / 剧情 / 玩法四个面都亮出来，达到 QUALITY-BAR 的 M1 列。
- DoD：核心动词全部可操作；2 角色手感有差异；1 场 Boss 对峙演出；切片内素材非占位；盲测 ≥6/7。
- 可执行验收：`node project/experience/check.mjs` exit 0（playerScore ≥70、参与者 ≥3、evidence 可读）；无头截图 / 录屏路径；wiringCoverage 100%。
- 范围锁定：不做第 2 章、不做成长系统、不做其余 5 侠完整内容、不做联机与多周目。
- 证据：`project/experience/ACCEPTANCE.json` + 试玩原话。

### M2 系统扩展

- 目标：把切片验证过的机制扩成完整系统（7 侠差异化、成长、存档、关卡框架）。
- DoD：7 人独有机制与操作差异；成长维度 ≥3（局内构筑 / 局外养成 / 角色联动 / 挑战 / 收集）；存档覆盖设置、进度、解锁；每章有新机制。
- 可执行验收：`npm test` 全绿 + 七人盲测记录 + 成长维度证据 + 双轨验收通过。
- 范围锁定：**不扩内容量**（关卡数冻结，只做系统）；不加新 IP 大改。
- 证据：盲测记录、成长证据、测试数字。

### M3 内容量产

- 目标：按资产管线批量生产章节 / 剧情 / 美术 / 音频。
- DoD：PROVENANCE 100% 登记且 `delivered:true` 无占位；全部素材符合同一 ART-BIBLE；一条命令可重建资产；叙事资产接线 100%。
- 可执行验收：资产管线可重跑（固定清单 / seed）；素材前后对比；wiringCoverage 100%；每批先过首件评审再批量。
- 范围锁定：**不加新系统 / 新机制**；只生产已冻结系统内的内容。
- 证据：PROVENANCE.json、ART-BIBLE 对比图、管线命令输出。

### M4 打磨发布

- 目标：修 bug、难度校准、性能与首小时体验打磨，达到发布质量。
- DoD：playerScore ≥60（≥3 人）；无未闭环 high 负反馈；性能 / 加载过 QUALITY-BAR 门槛；无 TODO / 占位；发布清单齐。
- 可执行验收：全量 `npm test` + `node bin/metaf.mjs check` + `node project/experience/check.mjs` + 发布包自检命令。
- 范围锁定：不新增玩法、不重写素材管线；只修质量与体验。
- 证据：发布包、试玩报告、性能数据。

## 4. 范围锁定（Scope Lock）

| 阶段 | in-scope（本阶段做） | out-of-scope（本阶段禁止） | deferred（顺延清单） |
| --- | --- | --- | --- |
| M1 | 1 章、2 角色、Boss、演出 | 其余 5 侠、成长、多章 | TODO |
| M2 | 7 侠差异、成长、存档 | 新章节内容、新 IP 大改 | TODO |
| M3 | 章节 / 剧情 / 素材量产 | 新系统、新机制 | TODO |
| M4 | 修复、校准、发布 | 新玩法、管线重写 | TODO |

规则：

1. 每阶段开工前填 in/out；新增范围必须"换出"等量（scope trade）或写 ADR + 用户确认。
2. 垂直切片是全量首版的缩影，**不是全量首版**。
3. "顺手做的"一律进 deferred，不进主线；deferred 清单随阶段更新。
4. 范围变更同步 GAME-BRIEF §5/§11 与 `project/state.json`。

## 5. 分工与并行

- Lead：门禁评审、用户沟通、最终体验验收（不能由实现者自评，spec/09 §4）。
- 队友：按玩家旅程模块切分（叙事 / 角色差异 / 关卡节奏 / 视听 / 成长），不按代码文件切。
- 用户：素材筛选、关键拍板、试玩评分。
- 并行前提：写域不重叠 + 契约先冻结；有先后的任务用依赖串行。

## 6. 素材与内容管线节奏

- M0：写 ART-BIBLE 与素材候选清单，试产 1 张图验证管线（AI 生图 → 筛选 → 登记）。
- M1：切片素材走完整管线，并完成一次盲测。
- M3：量产按章节批次，每批先过首件（1 角色 / 1 场景）评审再批量。
- 音乐 / 视频量小：可模型合成或用户直接提供，但同样登记来源与授权（spec/10）。

## 7. 门禁评审记录

| 阶段 | 日期 | 评审人 | 工程轨证据 | 价值轨证据 | 结论（通过 / 阻塞） | 阻塞项 |
| --- | --- | --- | --- | --- | --- | --- |
| M0 | TODO | TODO | TODO | TODO | TODO | TODO |

规则：结论写进 `project/decisions/` 或 `project/state.json`；未通过不得进下一阶段，也不得用"内部全绿"冲抵。

## 8. 风险与回退

| 风险 | 触发信号 | 对策 | 回退点 |
| --- | --- | --- | --- |
| AI 生图风格漂移 | 盲测识别率下降 / 并排不一致 | 锁 ART-BIBLE 提示词模板 + 人工筛选 | 回到参考图管线 |
| 范围膨胀 | 阶段门禁反复延后、deferred 变多 | 门禁 + 换出机制 | 砍回切片范围 |
| 价值轨失败 | playerScore <60 / high 负反馈 | 先修验收口径再改产品（spec/09） | 回 M1 重做体验 |
| 时间不够 | 里程碑滑动 | **缩范围不降门槛**；降门槛要 ADR + 用户确认 | 减章节 / 减角色 |

## 9. 下一步（可执行清单）

- [ ] TODO：填写 GAME-BRIEF / QUALITY-BAR / 本文件 / EXPERIENCE-CONTRACT。
- [ ] TODO：向用户问 GAME-BRIEF §12 的 3 个待拍板问题并记录答案。
- [ ] TODO：`node bin/metaf.mjs check` 通过（kickoff-evidence 无 warning）后进 M1。

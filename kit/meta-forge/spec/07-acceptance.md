# 07 · 验收（WYSIWYG / 截图 / 数据 / 难度校准 / 测试稳定性 / 验收 profile 与证据复用）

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

检查项 `adapter-hints`（v0.3）会按上表检查 `acceptance[]` 的 kind 覆盖，缺项给 warning + 修复建议；adapter 未覆盖的 kind 不得「默认已做」。项目可用 `project/config.json` 的 `checks` 把关键检查升为硬门禁：`"error"` 把 warning 升级为 error，`"off"` 仅允许跳过非契约检查（如 game 新项目模板默认 `adapter-hints`/`feedback-evidence`/`validation-evidence` = error，旧项目零迁移）。material/production 证据（ART-BIBLE / PROVENANCE / GAME-BRIEF / QUALITY-BAR / PRODUCTION-PLAN）由 `adapter-hints` 与 `metaf doctor` 提示，见 [10](10-material-representation.md)、[11](11-kickoff-production.md)。

## 2.5 验收 profile（fast / full gate，v0.3.1）

> 门禁强度不降、成本降：按改动风险选档，同一份验证只执行一次。依据 2026-12-05 本机实测（[效率基线](../docs/EFFICIENCY-PROFILE-2026-12-05.md)）；阶段映射见 [11 §4](11-kickoff-production.md)。

| 档 | 适用改动 | 必跑（按序、串行） | 可跳过（须写理由并记录） |
| --- | --- | --- | --- |
| **fast gate** | 纯文档 / 反馈与 retro 记录 / 注释与配置小改 / 不触碰引擎、UI、计时、快照的改动 | ① 全量 `npm test` 1 次 ② `metaf check`（+ 项目 check） ③ 受影响验收项的证据（改到截图/数据命令时才跑） | 计时/历史 flake 子集 ×3、dpr2 终图、bench/aibench、独立审计；条件是本轮未触碰对应代码且理由进报告/retro |
| **full gate** | 引擎 / AI / 计时或渲染路径 / UI / 快照场景 / 发布与交付候选 | ① 全量 `npm test` 1 次 ② 计时敏感 + 历史 flake 子集串行 3 次 ③ dpr2 终图 ④ verify 只校验已有证据（§6.5） ⑤ bench/aibench（按 adapter） ⑥ 发布前独立审计（§3.6） | 无；环境性缺项（如手机无 GPU）用 `config.checks` note 豁免并写进报告 |

选档规则：

1. 拿不准 → full gate；同轮改动类型混合 → 取最高档；发布候选、涉及计时/性能/快照/持久化的改动一律 full gate。
2. 跳过必须写「跳过什么 / 为什么 / 风险」进交付报告与 retro；无记录的跳过视为未验收。
3. 档位在开工时随任务卡声明（或由 Lead 在集成前确认）；验收报告写「本轮档位 + 执行了哪些 suite × 几次 + 复用了哪些证据」。

**命令示例（adapter=game；具体命令以项目 `acceptance[]` 为准）**：full gate = ① `npm test` ② 计时子集命令（如 `node --test test/*.perf.test.js` 或项目清单命令）串行 ×3 ③ `node tools/snapshot.mjs --scenario all --dpr 2` ④ `node tools/verify.mjs`（只校验证据，不重跑） ⑤ `node tools/bench.mjs && node tools/aibench.mjs` ⑥ fresh-context verifier；fast gate = ① `npm test` ② `node bin/metaf.mjs check`（+ 项目 check） ③ 受影响证据命令。

**成本基线（2026-12-05 本机串行实测）**：

| 规则 | 旧成本 | 新成本 | 每轮节省 |
| --- | --- | --- | --- |
| 全量 `npm test` | ×3 | ×1 | xiangqi 实测 66.5s→18.2s（每轮省 48.3s；meta/game 估算 74.4s/71.4s） |
| L2 `npm run verify` 内部重复跑 test + snapshot dpr1 | 77.6s | 证据结构 + 哈希校验 1.0s | ≈76.6s |
| 快照确定性双跑（dpr2，69 场景） | 188.4s（101.5+86.9） | 单跑 82.6s + sha256 比对（变更轮）/ 缓存复用（无变更轮，L1 实现） | ≈105.8s（无变更轮再省 ≈82.6s） |

实测（2026-12-05 同会话串行，见 [效率基线 §6](../docs/EFFICIENCY-PROFILE-2026-12-05.md)）：L2 单轮完整验收 **464.9s → 227.7s（省 237.2s，-51%）**；docs/反馈轮 fast gate ≈ test×1 + check（meta-forge ≈38s / game-forge ≈36s / xiangqi ≈18s）。

## 3. WYSIWYG（感知验收）

- 任何 UI/可视化改动：必须真实渲染并**亲眼看过**截图（无头渲染或真机），不能只看代码。
- 截图场景脚本进仓库（如 `tools/snapshot.mjs --scenario ...`），每次回归跑；场景清单进验收卡。
- 常见检查项：中文是否方框、文字/元素是否溢出、层级遮挡、对比度、状态完整（锁定/解锁/完成/空态）、动效不过度、窄屏适配。
- 证据引用：报告里给截图绝对路径；旧截图不能当新证据，证据必须与本次构建/commit 对应（写场景名 + 生成命令/时间）。
- **场景清单冻结**：感知状态 → 截图场景名 → 验收标准 的清单在批次开工前冻结（如 `docs/EXPERIENCE-ACCEPTANCE.md`）；新增状态先加清单再实现，场景名不改名（改名 = 断证据链）。矩阵要求见 [09 §2.5](09-experience-validation.md)。
- **证据分辨率与可复跑**：终图固定项目声明口径（默认 dpr2），dpr1 只做冒烟检查，冒烟图不得覆盖/替代终图（真实案例：象棋 verify 的 [4/6] 快照用 dpr1 覆盖了 dpr2 终图证据，R-20261204-03）；每条价值轨/工程轨证据给出可复跑命令，证据与代码版本绑定。
- 感知类验收见 04 §6：解锁/成长/收益必须主动呈现，且有持久入口。

## 3.5 双轨验收（工程轨 + 体验轨）

- **工程轨**回答"能不能用/可复现"，**价值轨**回答"值不值得用/玩家是否感知"；两轨都过才算验收完成，任一轨失败不得以另一轨全绿冲抵。
- 价值轨证据：`playerScore`、`testers`/`verbatim`、`blindRecognition`、`wiringCoverage`、每章新机制、成长维度、`playtestDate`、可读 `evidence` 路径；格式与诚实性见 [09-experience-validation.md](09-experience-validation.md) §5。
- **内部全绿（test/check/screenshot）≠ 玩家满意**：玩家分 <60 或有 high 负反馈未关闭时，验收阻塞，不得发布（False Green，见 09 §6）。
- 内容资产必须接线（资产 → 玩家可见表面 → 触发时点），`wiringCoverage` 目标 100%；未接线资产视为未交付。
- 发布前由 Lead **亲自**做最终体验验收并写结论；体验负责人按玩家旅程模块切分，不按文件写域（09 §4）。

## 3.6 发布前独立审计（fresh-context verifier）

> 内部 verify 全绿仍可能自欺：断言写错、证据被污染、截图与单跑不一致。发布前必须由**没有参与实现的独立视角**只读审计。

- **角色**：fresh-context verifier（新会话 / 另一 Agent / 另一人），只读 diff、证据与可复跑命令，不改代码；写实现的人不能自审。
- **专查四类**：
  1. **恒真断言**：断言与实现共用同一变量或永真条件（真实案例：`checkChip=false` 恒真，UI 再坏也全绿）。
  2. **快照污染 / 非确定性**：单场景与 `--scenario all` 不一致、前序场景脏数据、随机 deviceId/时钟/seed 未固定、dpr1 覆盖 dpr2 证据。
  3. **不可达 UI**：状态组合下入口被遮挡或优先级覆盖（真实案例：第 4 阶起被将页脚被“落子无悔”常驻文案挡住）。
  4. **证据与实现不符**：截图/数字与命令输出/代码路径对不上、旧图当新证据、只报通过项。
- **输出**：`verdict`（pass / pass-with-risks / fail）+ P0/P1/P2 清单（现象 / 证据 / 建议修法）。
- **处置**：P0/P1 必须修复并复验后才可发布；P2 进任务卡/债务或写“不修理由”；verdict 与清单写进 retro / 交接 / 发布记录。
- **证据（案例 003）**：象棋 v1.5-A 发布前 verifier 抓出 2 个 P1（恒真断言、快照存档污染导致单跑≠all）与 6 个 P2，修复后才发布；该角色从“可选”变为发布门禁，见 [案例 003](../experience/cases/003-xiangqi-player-data-loop/CASE.md)。

## 3.7 AI / 提示 / 教练类功能验收面

> 这类“生成建议/文案/推演”的功能，工程全绿仍可能不可用：慢、卡、说错阶段、改变对局。验收固定四条。

- **耗时预算**：交互式提示/教练有明确预算（建议 ≤3s；超预算要有进度反馈/可取消）；预算写进验收卡与 health 数字（真实案例：象棋军师 ≈3.1s，30s 超时兜底）。
- **加载与兜底**：必须真实渲染 loading 态（截图可取证）；超时/失败有可读兜底（降级文案/不可用提示），不得无声卡死或吞错。
- **文案与阶段/状态绑定**：生成内容必须由结构化状态（阶段/局面/等级）驱动；写反例断言（如 `phase=endgame` 时 lesson 全文不得出现「开局」），禁止无关阶段词。
- **推演/建议只读**：提示、推演、复盘不得改变对局结果 / 进度 / 存档 / AI 参数；非法输入返回空或降级，不编造。
- 证据：固定 seed 快照 + 文案断言 + 真机 E2E（真实点击 / 重播），见 [案例 003](../experience/cases/003-xiangqi-player-data-loop/CASE.md)。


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
- 隔离：时限/性能用例单跑，避免与构建/截图/多 worker 抢 CPU（真实案例：并行跑时 L10 时限用例偶发 depth=6；象棋 bench/aibench 并发时出现 9 局面假红，见 §6.5）。
- 稳定标准（v0.3.1 风险分级，档位见 §2.5）：**全量测试每轮只跑 1 次**，1 次全绿即通过（不重复跑求稳）；**计时敏感 / 历史 flake 子集**在**空闲串行**条件下连续跑 3 次全绿。flake 必须记录（retro friction）并隔离（移出默认子集 + 打 known-flake 标记 + 修复任务与期限），不能靠重跑混过。
- 计时子集必须可识别：项目用显式标签或清单维护（测试文件后缀如 `*.perf.test.js`、用例名前缀 `[timing]`，或 `project/config.json` 的清单，如 perf/timeout/depth/timeToMove/深搜节点数与历史 flake 用例）；新增计时/深度/时限用例必须打标签并进子集，未打标签的计时用例按 full gate 处理，不得在 fast gate 静默跳过。
- 时间/日期/版本不得硬编码：id、文件名、快照时间戳一律由注入的假时钟/固定日期生成，版本号从 VERSION/package.json 唯一来源读取；测试断言从输出解析或用常量，不写死字面量。真实反例：任务 id 断言硬编码 `T-20261203-01`、`metaf 0.1.0` 版本断言，跨天/升版必假红（meta-forge 自举 2026-12-05 实测）。
- **快照确定性**：同一场景单跑与 `--scenario all` 产物逐字节一致；固定 seed / deviceId / 时钟（today）；对局与结算类场景开跑前重置存档与全局状态（真实案例：象棋 random deviceId 与累积 game.time 两处非确定性，修复后 sha256 一致）。
- **终验串行**：多写域并行时各写域只跑定向测试；全量测试 / 截图 / 独立审计等**收尾后串行**执行（冷却），避免 CPU 竞争与文件半成品造成 transient。transient 只重跑一次并记录，不把它当回归失败，也不回滚别人正在写的文件；同一 suite 本轮只执行一次，重复执行见 §6.5。
- 断言可定位：失败信息带局面/输入/期望 vs 实际。
- 门禁分层：快速单测（每次提交）+ 慢验收（合并前/发布前），慢的不要塞进每提交钩子。

## 6.5 一次执行、多处证据复用（硬规则，v0.3.1）

> 根因：同一份验证被重复执行、没有复用——象棋 `npm run verify` 63.3s 里 test 24.6s + snapshot dpr1 37.4s 与验收清单已跑内容重复；修复前单轮机器时间 ≈6.9 分钟。硬规则：**同一 suite 在一轮验收中只执行一次，后续门禁只校验证据**。

1. **只跑一次**：`npm test` / 快照套件 / aibench / calibrate / E2E 在验收链中各自最多执行一次；`verify`、发布脚本、CI 收尾**不得**重复执行同一 suite，只读取上一步产物做「结构 + 哈希 + 版本绑定」校验。
2. **证据一次产出、多处复用**：测试机器可读报告（JSON/JUnit/TAP：用例名/通过数/失败数/耗时）、快照 `meta.json`（每场景 sha256 + 场景清单 + dpr）、bench/aibench JSON（固定局面/seed）、截图（路径 + dpr + 构建指纹）。证据必须与 HEAD/构建指纹绑定；旧证据不得当新证据（§3 证据分辨率条款）。
3. **校验而非重跑**：门禁校验「文件存在 + schema 合法 + 数量达标（用例数/场景数）+ hash 与当前输入一致 + 生成命令/时间可读」；只有校验失败才允许补跑该 suite 一次，并在报告记录原因（不得静默回退为双跑）。
4. **确定性检查也走证据**：快照「单跑 ≡ all」由比对产物 sha256 完成，不靠每场景重渲染双跑；输入未变时复用上次 meta/hash（缓存必须提供 `--force`，首跑与变更轮 cold 全量；缓存异常回退全跑，不得假绿）。**迁移后必须用外部门禁（如 game-forge `snapshot-check` 的 all×2 + 每场景单跑）复核全部场景**：项目自证只覆盖它写过的场景，真实案例 xiangqi 迁移后发现 4/69 场景单跑≠all（collection 页签「离开标记已读」的生命周期副作用）。
5. **计时类必须串行**：时限/性能/深度/AI 基准只在空闲、串行条件下执行（禁止与构建/截图/多 worker 并发）；并发下数字只作方向参考、不作门禁依据。真实实例：象棋 bench 与 aibench 并发时 bench 4.52ms→18.26ms（墙钟 3–6×），aibench 在同 depth/nodes 下 **9 局面假红**——是 CPU 争用，不是 AI 回归。
6. **记录复用**：验收报告写明「suite × 次数 + 复用了哪些证据」；重复执行同一 suite 不是保险，是验收纪律违规（写 retro）。

## 7. 检查清单（交付收尾）

- [ ] 任务卡里每条 `acceptance` 都真实跑过，数字/截图进报告。
- [ ] 全量 `npm test` 全绿 1 次；full gate 的计时/历史 flake 子集串行 3 次全绿（fast gate 跳过项已写理由，§2.5）。
- [ ] 同一 suite 未重复执行：test 报告 / 快照 meta+hash / bench JSON 证据可读且绑定本次构建；跳过项与复用的证据已进报告/retro（§6.5）。
- [ ] 感知验收：截图/录屏已人工查看，路径可读。
- [ ] 数据验收：基线、口径、样本量、结论齐全。
- [ ] 双轨验收通过：价值轨证据（playerScore/testers/verbatim/blindRecognition/wiringCoverage）真实可读，样本/方法/局限已注明（见 [09](09-experience-validation.md)）。
- [ ] 发布门禁：玩家分 ≥60 且无未闭环 high 负反馈；内容资产接线率 100%（无死代码）；占位素材未进交付。
- [ ] `metaf check` error=0（warning 有解释）。
- [ ] 项目硬门禁已配置并生效（`project/config.json` 的 `checks`；game 新项目模板默认开启 adapter-hints/feedback-evidence/validation-evidence，旧项目可择机迁移）。
- [ ] 发布前独立审计 verdict 为 pass / pass-with-risks，P0/P1 已修复并复验（§3.6）。
- [ ] 感知状态矩阵覆盖本轮改动；截图终图为声明口径（默认 dpr2）且命令可复跑（[09 §2.5](09-experience-validation.md)、§3）。
- [ ] AI/提示/教练类功能：耗时预算、loading/超时兜底、文案阶段断言、推演只读均通过（§3.7）。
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
- 自己审自己、只跑自己写的断言就宣布通过（缺独立审计，见 §3.6）。
- 用 dpr1 冒烟图当终图、旧图/旧构建当新证据；快照单跑与全量不一致却照发。
- 同一 suite 跑两遍「求稳」、verify 内部再跑一遍 test/快照 → 把重复当保险；一次执行、多处校验证据（§6.5）。
- 计时用例与构建/截图/多 worker 并发跑 → 数字失真、假红（象棋 aibench 并发 9 局假红）；计时类必须串行空跑。
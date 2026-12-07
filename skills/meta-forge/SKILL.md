---
name: meta-forge
description: 元方法工具链 MetaForge（元锻造）：给任何项目接入 Lab OS（记忆/交接/反馈/经验回流/元指标），或把游戏等领域套件升级、bootstrap 新项目、adopt 已有仓库、生成 handoff 交接、聚合跨项目经验、优化工具调用效率/慢命令。用户说「元方法」「把 Lab OS 装进项目」「游戏套件升级」「基于最近反馈升级套件」「这轮升级先让元仓库看一下」「交接 handoff」「经验回流」「元指标」「工具调用效率」「慢命令」时使用。
---

# MetaForge · 元锻造

> 会话会失忆，仓库不会；把每次迭代变成下一次迭代的资产。L0 元方法（本技能）→ L1 领域套件 → L2 真实产品。
>
> **人在环（HITL）**：用户只聊天，不敲命令。听到「基于最近几轮反馈升级套件」→ 先只读聚合 + REPORT/RFC，再动手；听到「先用元仓库看一下」→ `lab sync` + `metrics` 只读评估，不改 L1 代码。完整话术→动作映射见仓库内 `docs/THREE-REPO-LOOP.md` §2.5。

## 何时用这个技能

- 用户问「怎么让新会话不忘事 / 怎么交接 / 怎么生成 HANDOFF」。
- 用户要给任何项目（游戏、应用、库、研究、工具套件）接入记忆层、契约检查、反馈闭环、经验回流。
- 用户要做新项目 bootstrap，或给已有仓库 adopt 记忆层，或升级 vendored kit。
- 用户要跨项目聚合 retro/feedback、算元指标、评估"方法有没有变快"。
- 用户说：元方法、Lab OS、交接、handoff、经验回流、元指标、游戏套件升级。

## 三层坐标系（先判断在哪一层）

    L0 元方法   MetaForge       记忆/交接/反馈/经验/团队/验收/度量/适配器
    L1 领域套件 GameForge 等    引擎/资产/技能/模板
    L2 产品     游戏/应用/研究   用 L1 构建，产生真实反馈

判定：**换一个领域还成立吗？** 成立 → L0；只在该领域成立 → L1；只属于该产品 → L2。

## 命令速查

    node bin/metaf.mjs status                 # 阶段/目标/下一步/任务/反馈/健康（≤40 行）
    node bin/metaf.mjs handoff [--check]      # 生成/校验 HANDOFF.md+json（新会话入口）
    node bin/metaf.mjs handoff --prompt       # 打印新会话开场白（≤12 行）
    node bin/metaf.mjs retro --notes "..." --next "..." --friction "tag: detail"
    node bin/metaf.mjs task new/list/claim/close/pack <id>
    node bin/metaf.mjs feedback add/list/show/triage/close/link
    node bin/metaf.mjs check [--strict]        # 契约/格式/交接/适配器检查（项目可配门禁）
    node bin/metaf.mjs lab sync|report         # 跨项目经验聚合
    node bin/metaf.mjs metrics [--json] [--out <file>] [--readonly]
    node bin/metaf.mjs eff ingest|report|top|plan|advise|bench|check  # 工具调用效率：采集/诊断/计划/预检/基准/门禁（opt-in）
    node bin/metaf.mjs doctor [--json]         # 接入健康诊断（含 material/production hints）
    node bin/metaf.mjs init --kind <kind> --name <n> --dir <dir>
    node bin/metaf.mjs adopt --dir <existing>
    node bin/metaf.mjs upgrade [--check|--dry-run|--force]  # 升级 kit（三方合并/冲突候选）

全局参数：`--project/--repo <dir>`、`--json`（stdout 单个 JSON）、`--quiet`、`-h`、`-v`。
退出码：0 成功 · 1 校验失败 · 2 用法错误 · 3 运行时错误。

## 首次接入（bootstrap / adopt）

新项目：

1. `metaf init --kind app --name my-app --dir ../my-app`（kind：generic|game|app|lib|research|toolbox）。
2. 读生成的 `AGENTS.md`、`project/config.json`、`project/state.json`，把真实目标写进 state。
3. 内容型项目先过 **M0 立项**：填 `docs/GAME-BRIEF.md` + `docs/QUALITY-BAR.md` + `docs/PRODUCTION-PLAN.md`（模板随 init 生成），问用户 3 个待拍板问题并记录确认；**未立项不写玩法代码**（spec/11）。
4. 建第一张任务卡，跑 `metaf status` / `metaf check`（kickoff-evidence 无 warning），全绿后开工。

已有项目：

1. `metaf adopt --dir ../existing`：只补缺失文件，不动源码；AGENTS 约束块追加式。
2. 按 adapter 补验收：`project/config.json` 的 `acceptance[]`、`health`。
3. `metaf doctor` 无 error 后，用 `metaf handoff` 建立交接包。
4. 详见 `references/bootstrap.md`、`references/adopt.md`。

## 开局协议（每个新会话必做）

1. 读 `AGENTS.md`。
2. 读 `HANDOFF.md` → `project/state.json`。
3. 运行 `metaf status`。
4. 向用户复述：当前阶段 + 本轮目标 + 下一步，确认后开工。
5. 需要并行：先建任务卡/契约，再派队友；队友只拿 `metaf task pack <id>`（≤120 行）。

禁止：通读整个仓库、凭聊天记忆继续、跳过 HANDOFF/state。

## 一轮迭代（最小闭环）

定目标（state+任务卡）→ 契约冻结 → 并行执行（写域不重叠）→ 自测与证据 → Lead 验收 → `metaf retro` → `metaf handoff` → 告诉用户新会话第一句。内容型项目每轮先确认自己处于 M0-M4 哪一阶段、当前阶段门禁是否已过（spec/11），未过不得跳阶段。

交接触发：用户说"生成 handoff"、上下文约 70%、一轮里程碑完成。步骤：retro → state 更新 → handoff → `handoff --check` exit 0 → 给用户开场白。详见 `references/iteration.md`。

## 验收档位（fast / full gate，v0.3.1）

- **fast gate**（纯文档/反馈记录/非引擎小改）：全量 `npm test` ×1 + `metaf check`（+ 项目 check）+ 受影响证据。
- **full gate**（引擎/UI/计时/快照/发布）：全量 test ×1 + 计时与历史 flake 子集**串行 ×3** + dpr2 终图 + verify 只校验证据 + 发布前独立审计（spec/07 §2.5）。
- **同一 suite 一轮只跑一次**：test JSON / snapshot meta+sha256 / bench JSON 一次产出，verify/发布只校验证据与哈希、不重跑（spec/07 §6.5）；计时类必须串行（象棋并发 aibench 9 局假红）；跳过项写「跳过什么/为什么/风险」进报告+retro。
- 成本基线（2026-12-05 同会话串行实测）：全量 test ×3→×1 每轮省 meta 74.4s / game 71.4s / xiangqi 48.3s；verify 去重省 ≈76.6s/轮；L2 单轮验收 **464.9s→227.7s（-51%）**；无变更轮快照门禁 ≈0 渲染（L1 缓存）。

## 工具调用效率（TCE，v0.4）

- **触发**：用户问「效率/慢命令/工具调用优化」；或本轮出现 >5s 前台命令、同一命令重复 ≥3 次、轮询等待（sleep/连续查 job_output）、长进程没后台化。
- **默认动作**（先做再答，别只提醒）：
  1. 预计 >5s 的任务先 `run_in_background`，用 `job_output(wait:true)`（或 stop:false 的短暂轮询）收结果；禁止前台干等与 sleep 轮询，服务类用端口探测。
  2. 现场先测：`node bin/metaf.mjs eff advise --cmd "<cmd>"` 得分类与建议执行模式；重复命令查 `eff report` 的 `repeats`/`topSlow`。
  3. 启用项目固定链路：`eff ingest` → `eff report` → `eff plan`（`--promote` 落 feedback，source=telemetry）→ 做结构动作 → 7 天后复测趋势。
  4. 合法长任务（发布门禁/真实构建/训练）登记 `project/efficiency/exceptions.json`（pattern/reason/owner/since），**不许改阈值变绿**。
  5. 门禁与度量：`metaf check` 的 `tool-efficiency`；`metaf metrics --json` 第 9 指标 `toolEfficiency`（opt-in，未启用输出 unknown，不是失败）。
- **禁止**：只提醒不测量；先跑全量再想；同一 suite 重复跑求稳；把 >5s 全当归错误（合法长任务后台化或登记例外）。
- **命令清单**：`node bin/metaf.mjs eff ingest|report|top|plan [--promote]|advise --cmd "<cmd>"|bench -- <cmd>|check`；口径/分类/阈值见 [spec/12](../../spec/12-tool-efficiency.md)，格式见 [FORMATS §19](../../contracts/FORMATS.md)。

### 工具调用卫生（TCE 红线，v0.4.1）

会话开头先跑 `node bin/metaf.mjs eff guide`（12 类，human ≤50 行）；遇 >5s 命令按类查模板，不凭感觉：

- **file-dump**：禁止 `cat` 整份大文件 → 先 `grep -n "关键字" <file> | head -20` 定位，再 `sed -n "A,Bp" <file>`（或 read offset/limit），单次输出 ≤200 行。
- **test-suite**：定向子集 `node --test test/<受影响>.test.js`；全量一轮只跑一次且放后台（`run_in_background` → `job_output(wait:true)`），同一套件不重复跑求稳。
- **wait-poll**：禁止 `sleep N` / `for i in 1 2 3; do … sleep` 轮询 → 长任务后台 + `job_output(wait:true)` 一次收口；确需轮询用短超时 + 退避。
- **network-fetch**：远端结果落盘缓存（时间戳/ETag）供复用；大下载与跨仓 fetch 放后台，前台不干等。
- **powershell**：默认 bash/Node 等价命令（`ls`/`rg`/Node 脚本）；确需 pwsh 加 `-NoProfile` 且只输出必要字段。
- **其他红线**：构建/长 Node/Python 脚本一律后台；扫描限目录/glob/max-count；git 历史固定 `--oneline -n 20`；合法长任务登记 `project/efficiency/exceptions.json`（reason/owner/since），不许改阈值变绿。
- **复测**：7 天后 `node bin/metaf.mjs eff ingest && node bin/metaf.mjs eff report` → `node bin/metaf.mjs eff trend`（raw 同口径；slowRatio ≤8% 且各类按 `targetReduction` 达标）。

## 团队协议（Lead / 队友）

- Lead：架构/契约/拆分/集成/验收/沟通/关键决策；必须亲自跑最终验收。
- 队友：一个写域、一张任务卡、一个 worktree/分支；开工三行确认；卡住 >15-20 分钟报三行状态；完成后报告 branch+commits+文件+验证数字+兼容性+风险。
- 写域隔离：只改自己 worktree 与 scope；禁止 merge/push/checkout main、改主工作区；跨域先 `send_message` Lead。
- 任务分配：scope 是文件/目录前缀，acceptance 可执行，依赖明确；无写域并行 = 事故。

## 验收清单（交付前必须逐条过）

- [ ] 任务卡每条 acceptance 真实跑过，数字/截图路径进报告。
- [ ] 全量 `npm test` 全绿 ×1；full gate 的计时/历史 flake 子集串行 ×3；本轮档位与跳过项理由进报告（spec/07 §2.5/§6.5）。
- [ ] UI/可视化：真实渲染截图并亲眼看过（中文/溢出/层级/状态）。
- [ ] 阶段门禁：M0 立项（GAME-BRIEF/QUALITY-BAR/PRODUCTION-PLAN + 用户确认）与当前阶段 DoD 已过，未用后一阶段产出补前一阶段证据（spec/11）。
- [ ] 双轨验收：工程轨（test/check/screenshot）与价值轨（playerScore/testers/verbatim/盲测/wiringCoverage）都有证据；体验证据格式见 spec/09。
- [ ] 感知状态矩阵：玩家可感知状态 → 固定场景 → 证据路径 → 断言，四列齐全；矩阵缺项 = 工程轨未完成（spec/09 §2.5）。
- [ ] 内容资产接线率 100%（叙事/教程/素材必须出现在玩家可见表面且触发时点明确）；占位素材不得进交付。
- [ ] 证据链：终图口径（默认 dpr2）+ 可复跑命令；旧图/旧构建不作新证据；单场景与 `--scenario all` 产物一致。
- [ ] 发布前独立审计：fresh-context verifier 只读 diff/证据，verdict pass / pass-with-risks；P0/P1 修复复验（spec/07 §3.6）。
- [ ] AI/提示/教练类：耗时预算（≤3s）、loading/超时兜底、文案与阶段绑定、推演只读（spec/07 §3.7）。
- [ ] 第 8 指标 validationCoverage / falseGreenRate 无 bad 且 highUnverified=0；fixed 玩家反馈有可读 verifiedBy（spec/08 §2）。
- [ ] 第 9 指标 toolEfficiency 为 ok/已解释的 warning 或 opt-in unknown；>5s 前台长任务已后台化或登记 exceptions（spec/12）。
- [ ] 数据/难度：口径、基线、样本量、结论齐全；不足写"方向参考"。
- [ ] `metaf check` error=0；`metaf doctor` 无 error；项目硬门禁已按成熟度配置（`project/config.json` 的 `checks`，新 game 模板默认 feedback-evidence/validation-evidence=error）。
- [ ] adapter-hints：adapter 必填验收 kind（game/app = validation+test）已覆盖；material/production 证据（ART-BIBLE/PROVENANCE/GAME-BRIEF/QUALITY-BAR）doctor 无未解释 warn。
- [ ] 兼容性：LAB_OS v1 / 旧 schema 只读解析通过；新增字段可选。
- [ ] 生成物由命令生成（HANDOFF/REPORT/快照），未手改。
- [ ] 工作区干净，无 TBD/占位符；health 与 HEAD 一致。

## 目录约定

- `spec/00..12` 心法本体（09 = 双轨验收/体验契约；10 = 材料与表征层/来源与保真；11 = 立项/制作阶段门禁与质量基准；12 = 工具调用效率/阻塞口径与门禁）；`contracts/` 冻结契约；`lib/`+`bin/` 实现（零依赖）。
- `project/` 本项目记忆；`experience/` 跨项目经验与案例；`metrics/` 元指标快照。
- `adapters/<name>/ADAPTER.md` 领域适配；`skill/meta-forge/` 本技能。

## references

- `references/bootstrap.md` — 新项目 init 到第一轮迭代。
- `references/adopt.md` — 已有项目接入、体检、回滚。
- `references/iteration.md` — 一轮迭代/任务卡/交接完整流程。
- `references/experience.md` — retro → lab 聚合 → RFC → 案例；真实数据闭环与案例 003。
- `references/metrics.md` — 八个元指标、阈值、动作、趋势与诚实性。

## 常见坑

- 上下文快满了才开始交接 → 来不及验证；到 70% 就准备。
- 手改 HANDOFF/REPORT 让它好看 → 下次生成被覆盖；改源头。
- 反馈只记聊天 → 丢失原话；收到就 `metaf feedback add`。
- 队友通读仓库 → 开局烧掉一半上下文；只给任务包。
- 同一摩擦复现 ≥2 次还再写一遍 → 必须开 RFC/改模板/加检查。
- 指标全绿就以为方法变好 → 检查指标是否可测量、action 是否执行。
- 用"代码看起来对"代替截图/数据 → 感知验收缺失，等于没做。
- **内部全绿 ≠ 玩家满意**：test/check/截图全过只证明没崩；玩家分 <60 或 high 负反馈未闭环时验收阻塞（spec/09 双轨验收），别拿全绿当发布依据。
- **覆盖缺口型假阳性**：测试/快照全绿但玩家可感知状态没进矩阵，玩家先发现 P0（spec/09 §2.5）；先补矩阵与独立审计，再改产品。
- **批量反馈逐条串行或全部合批**：一次试玩 10+ 条要按 A/B/C 批次切、每批一次发布窗口、决策点先给建议默认值（spec/04 §7、spec/11 §5.5）。
- **真实玩家数据只看不复现**：上传数据先判规则内/缺陷，走六步 triage 并留回归用例（spec/04 §8）；无 moves 的数据只能作方向参考。
- **先写代码后立项**：质量基准只写形容词、范围只增不减 → 零件齐、体验无；M0 四份文档 + 用户确认后再开工（spec/11）。
- **硬门禁一次全开**：旧项目/新模板一起报红会被迫跳过检查 → 用 `project/config.json` 的 `checks` 按成熟度渐进升级（新 game 模板已默认 feedback-evidence/validation-evidence=error）。
- **upgrade 只靠 hash 清单**：本地改过就整文件保留，永远合不进去 → 用 `.metaf/base/` 三方合并（冲突候选在 `.metaf/conflicts/`），旧项目先 `adopt --force` 建基线。
- **只读观察却写脏接入项目**：直接跑 `metaf metrics` 会写 method.json/报告/history → 观察别人仓库用 `metrics --readonly`。
- **同一 suite 跑两遍求稳 / verify 里重复跑 test+快照**：把重复当保险；一次执行多处证据复用，后续门禁只校验 test JSON / snapshot meta+hash（spec/07 §6.5）。
- **计时用例与构建/截图/多 worker 并发跑**：数字失真、假红（象棋 aibench 并发 9 局）；计时类必须串行空跑（spec/07 §6.5）。
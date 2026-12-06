# 三层仓库实操环路（L2 游戏 → L1 套件 → L0 元方法）

> 回答一个问题：**玩家又试玩了几小时、拿到新反馈数据之后，三个仓库之间到底怎么流转？**
> 本文是操作手册（Runbook），不是理念文章；理念见 ../spec/00-principles.md 与 ../spec/05-experience.md。
> 每一条命令都可以直接复制执行；可先在 ../scripts/demo-three-repo-loop.sh 的 /tmp 演练里跑一遍。

## 0. 一张图

    ┌──────────────── L2 游戏仓库（如 xiangqi-master）──────────────┐
    │ 玩家试玩 → 导出数据 / 口述反馈                              │
    │  → forge feedback add（一等公民：verbatim 原话 + evidence）  │
    │  → triage/planned → task new --feedback → 迭代（worktree）   │
    │  → 感知验收 / 数据验收 → feedback close（玩家是否感知到）    │
    │  → forge retro（frictions + metrics + feedback）→ handoff    │
    └────────────────────────────┬─────────────────────────────────┘
                 project/feedback/*.json + project/retro/*.json（同一 schema，原样）
                 │  forge retro 默认还会把 retro 副本 share 给套件 experience/records/
                                 ▼
    ┌──────────────── L1 套件仓库（game-forge）────────────────────┐
    │ forge lab sync：聚合所有游戏 project/retro + feedback        │
    │  → experience/records/<game>/… + experience/REPORT.md        │
    │ 判定：复现≥2 或 high → RFC/任务 → 改模板·API·检查·文档       │
    │  → semver 发版（0.3.0→0.3.1）；游戏经 file: symlink 即用     │
    │ forge retro/handoff（套件自身也留记忆）                      │
    └────────────────────────────┬─────────────────────────────────┘
            game-forge 自己的 project/retro + project/feedback（L1 迭代也留痕）
                                 ▼
    ┌──────────────── L0 元仓库（meta-forge）──────────────────────┐
    │ metaf lab sync：登记 L1+L2，从各自 project/ 读原始记录       │
    │  → experience/records/** + REPORT.md + metrics/METHOD-REPORT  │
    │ 判定：跨项目/跨轮复现≥2 或 high → RFC → 改 spec/契约/kit     │
    │  → semver（0.1.0→0.1.1）→ metaf upgrade 分发到接入项目       │
    └────────────────────────────┬─────────────────────────────────┘
                                 │  结论与工具回流
                                 ▼
              下一轮 L2 迭代更快：反馈有地方落、难度有门禁、感知有验收、交接不丢证据。

**一句话原理**：三层跑同一个飞轮——**记录 → 聚合 → 判定 → 固化 → 分发**；层与层之间只传「原始记录 + 契约版本」，不传聊天和二手结论。

## 1. 三个仓库各自负责什么

| 仓库 | 层级 | 输入 | 输出（写入自己的仓库） | 绝对不能做 |
| --- | --- | --- | --- | --- |
| xiangqi-master / stardust-survivors | L2 产品 | 玩家反馈、对局数据、试玩观察 | project/feedback/、project/tasks/、project/retro/、HANDOFF.md、project/metrics/health.json | 不改上游套件文件；不把工具逻辑写死在游戏里 |
| game-forge | L1 领域套件 | 各游戏 project/ 原始记录（只读）+ 套件自身迭代摩擦 | experience/records/、experience/REPORT.md、模板/API/检查/文档、package.json 版本 | 不改游戏仓库；不把某游戏专属规则写进通用层 |
| meta-forge | L0 元方法 | 所有登记项目 project/ 原始记录（只读）+ 元层自身摩擦 | experience/records/、REPORT.md、metrics/METHOD-REPORT.md、spec/、lib/、templates/、kit 版本 | 不改被接入项目；不做无法映射动作的指标 |

## 2. 三条不变量（流程能成立的原因）

1. **同一份契约**：feedback / retro / handoff / health 的 JSON 格式三层共用（../contracts/FORMATS.md）。L2 产生的 F-… 在 L1/L0 是原样副本，不重写、不换 id。
2. **上游只读下游**：L1 只读 L2 的 project/，L0 只读 L1/L2 的 project/；聚合只写自己的 experience/。证据不可污染，sync 幂等可重复。
3. **升级有门槛**：同一摩擦/反馈复现 ≥2（≥2 项目或 ≥2 轮）或 severity=high 才升级成模板/API/检查/RFC；单次结论只进案例或 RFC 候选，防止为一次偶发改坏通用层。

## 2.5 你只需要说的话（HITL 操作面）

> 你（人）不会敲上面的命令；你只在**对应仓库的会话里说人话**，Lead/Agent 负责把它翻译成动作。
> 判断标准：**你说完之后，仓库里有没有多出对应文件**（feedback/retro/HANDOFF/REPORT）。没有落盘 = 没发生。

| 场景 | 你说的话（示例） | Agent 自动做 | 落盘产物 |
| --- | --- | --- | --- |
| 游戏仓库：新功能/修 bug | 「继续加/改 X；这是我这轮试玩反馈：…」 | 开局读 AGENTS+HANDOFF+status → 复杂先 task pack → worktree 实现 → 验收截图/数字 → commit | task 卡、commit、health |
| 游戏仓库：给试玩反馈 | 「我玩了几个小时，反馈：…（原话）」 | 先 `forge feedback add`（verbatim 原话）→ triage/planned → 决定建卡 | `project/feedback/F-*.json` |
| 游戏仓库：验收/发布 | 「做完了吗？可以发布吗？」 | 先按 [spec/07 §2.5](../spec/07-acceptance.md) 选 fast/full gate → 同一 suite 只跑一次并复用证据（test JSON / snapshot meta+hash），verify 只校验证据 → 无头截图或真机 → 给证据 → 发布流程 | 截图、health、gate 报告、发布版本 |
| 游戏仓库：纯文档/反馈轮 | 「更新一下文档 / 记录这轮反馈」 | fast gate：全量 `npm test` ×1 + check + 受影响证据；跳过快照/bench/独立审计须写理由进 retro | 文档、任务卡、retro |
| 游戏仓库：收尾开新会话 | 「生成交接，我要开新会话」 | retro（frictions + feedback 关联）→ handoff → 给新会话第一句 | `retro/R-*.json`、`HANDOFF.md` |
| 新会话（有交接） | 「读 HANDOFF.md 和 AGENTS.md，运行 forge:status；从 §2 继续」 | 只读交接包即可完整接管 | — |
| 新会话（无交接，小修） | 「读 AGENTS.md，运行 forge:status，看开放反馈和 next actions，继续 <任务>」 | state + status 里的下一步/开放反馈足够续接 | — |
| 套件仓库：升级套件 | 「基于最近 N 轮象棋反馈升级套件：先看它的 feedback/retro，再 lab sync 看 REPORT，复现≥2 的做 RFC」 | 只读游戏仓库 → `lab sync` → 看反馈闭环/跨项目复现/TOP5 → RFC/任务 → 改模板/API/检查 → 测试 → 版本 bump | `experience/records/**`、`REPORT.md`、RFC/任务、版本 |
| 元仓库：评估方法 | 「这轮升级前先让元仓库看一下：值不值得、方法有没有变快」 | `metaf lab sync` + `metaf metrics` → 给 RFC/建议/动作（只读，不改套件代码） | `experience/REPORT.md`、`metrics/METHOD-REPORT.md` |
| 游戏仓库：一次试玩多条反馈 | 「玩了两小时，反馈都在这：…（逐条原话）」 | 逐条 `forge feedback add` → fingerprint 去重 → 写 `docs/PLAYER-FEEDBACK-*.md`（根因/证据/方案/验收）→ 划 A/B/C 批 + 决策点建议默认值 → 建卡双向关联 | `project/feedback/F-*.json`、`docs/PLAYER-FEEDBACK-*.md`、任务卡 |
| 游戏仓库：批次交付/发布 | 「先发 A 批止血，B/C 之后再说」 | 每批独立验收 + 独立审计 → 原子发布（保留回滚版）→ 回填 close(verifiedBy) → 下一批 | 发布记录、`health`、feedback 状态 |
| 游戏仓库：上传对局数据 | 「这是这局的日志/棋谱，AI 好像有问题」 | 数据落盘（moves 必选）→ feedback-report 汇总 → 重放/最小复现 → 回归用例 → 基线/校准 → 修复发布 | `F-*.json`（evidence）、回归测试、retro tag=data |

**两种升级模式（都支持）**：

- **套件会话自给**：直接在 game-forge 会话里说「基于游戏反馈升级」，Agent 自己读游戏仓库记录 + `lab sync`，不需要打开元仓库。
- **元会话介入**：另开 meta-forge 会话让它只读评估；它产出 RFC/指标建议（**不改 L1 代码**），你把建议带回套件会话执行。理想顺序：先元评估 → 再套件实现 → 游戏侧兼容验证。

## 3. 一轮完整操作（假设你刚试玩完几个小时）

### Step 0 · 你（玩家）提供两类数据

- **定性**：你说了什么（原话最重要）。
- **定量**：导出的对局 JSON（如 /sdcard/Download/xiangqi-数据.json）、截图、难度票。

### Step 1 · L2：把反馈变成一等公民（游戏仓库内执行）

    cd /root/workspace/xiangqi-master
    npm run forge -- feedback add \
      --summary "第 8-9 阶偏难、前 5 阶偏简单；希望选关页看到棋士成长" \
      --verbatim "今天又下了十几局，卡在第八阶……" \
      --source player --channel export \
      --tag balance --tag perception --severity high \
      --evidence /sdcard/Download/xiangqi-数据.json

- 写入 project/feedback/F-YYYYMMDD-NN.json；自动 fingerprint 查重；--evidence 记数据/截图路径（外部证据会进交接包）。
- 纯数据类反馈：先跑 templates/game/tools/telemetry-analyze.mjs 分析导出文件，把结论用 --source telemetry 记成 feedback，原始数字留在 evidence。

### Step 2 · L2：triage + 任务（反馈 → 任务 → 复盘 双向关联）

    npm run forge -- feedback triage F-20261203-01 --status planned
    npm run forge -- task new --title "v1.4：AI 再强化 + 成长可视化" \
      --role game-dev --goal "把玩家反馈转成可验收改动" \
      --scope "src/ai/**" --acceptance "L8/L9 自对弈胜率有数字" \
      --acceptance "选关页成长状态截图" \
      --feedback F-20261203-01 --branch feat/v1.4

### Step 3 · L2：迭代（团队 + worktree + 契约先行）

- Lead 建任务卡、分写域、队友在 worktree 并行；契约/写域先冻结。
- 验收按 [spec/07-acceptance.md](../spec/07-acceptance.md)：先选 fast/full gate（§2.5）→ 功能 + 感知（截图）+ 数据（数字/门禁）三件套；同一 suite 只跑一次、后续门禁只校验证据（§6.5）。

### Step 4 · L2：关反馈 + 写 retro（验收口径 = 玩家是否感知到）

    npm run forge -- feedback close F-20261203-01 \
      --resolution "难度重调 + 选关页成长条" \
      --commit <hash> --verified-by "shots/levels-growth.png"
    npm run forge:retro -- \
      --notes "本轮：3 小时试玩反馈 → 难度/感知/弹层" \
      --friction "balance: 玩家自评 5-6 阶却卡在 L8，梯子仍失真（样本 14 局）" \
      --friction "perception: 成长可视化需在选择点截图验收" \
      --feedback F-20261203-01
    npm run forge:handoff

- retro 里必须写 **frictions**（现象+影响+建议），这是上游唯一的改进输入；metrics 写可复现数字。
- 默认会把 retro 副本 share 给套件 experience/records/（--no-share 可关闭）；套件侧再正式 sync。

### Step 5 · L1：聚合 + 判断要不要升级套件（game-forge 内执行）

    cd /root/workspace/game-forge
    npm run forge -- lab sync     # 拉取登记游戏的 retro/feedback → experience/records + REPORT.md
    # 看 REPORT：反馈闭环（open/fixed/high 未闭环）、摩擦聚合、跨项目复现、TOP5

- 登记在 lab.config.json（games[]）；多游戏时 REPORT 出项目矩阵，跨游戏重复 tag 列为 RFC 候选。
- 判定：复现 ≥2 或 high → 建 RFC/任务（先改 docs/CONTRACT.md）→ 改模板/API/检查 → 测试/门禁 → 版本 bump → 写套件自己的 retro。

### Step 6 · L1 → L2：游戏怎么拿到新套件

- 两个游戏用 file:../game-forge 依赖，node_modules/game-forge 是符号链接；套件改完即已生效，游戏仓库跑一遍：

      npm run forge:status && npm run forge -- check && npm run verify   # verify 只校验已有证据，不重跑 test/快照（spec/07 §6.5）

- 正式发布走 semver（如 0.3.0 → 0.3.1）；破坏性改动只允许 major，且先改 docs/CONTRACT.md 与兼容检查。

### Step 7 · L0：聚合 + 元指标 + 判断方法要不要升级（meta-forge 内执行）

    cd /root/workspace/meta-forge
    node bin/metaf.mjs lab sync      # 读登记项目（L1+L2）的 project/retro + project/feedback 原始记录
    node bin/metaf.mjs metrics       # 8 元指标（含 validationCoverage）+ 建议动作 + 趋势 → metrics/METHOD-REPORT.md
    node bin/metaf.mjs --project ../<repo> metrics --readonly --json   # 只读观察接入项目指标（零写入，不改别人仓库）
    node bin/metaf.mjs retro --notes "..." --friction "docs: 三层环路缺实操手册"
    node bin/metaf.mjs handoff

- 注意：L0 不消费 L1 的 REPORT，而是从各项目 project/ 直接读原始记录（单一真相源、可跨层去重）。
- 元指标回答：迭代是否更快、交接是否更省、反馈是否更少遗漏、同一坑是否还在踩、验收是否覆盖、版本是否漂移、团队吞吐。
- 判定：跨项目复现 ≥2 → RFC → 改 spec/契约/kit/模板 → bump 0.1.x → metaf upgrade 分发给接入项目。

### Step 8 · L0 → L1/L2：工具回流与下一轮

- 新项目：node bin/metaf.mjs init --kind game --name <name> --dir ../<name>；
- 老项目接入：node bin/metaf.mjs adopt --dir ../<repo>（只补记忆层，不动源码）；
- 升级 vendored kit：node bin/metaf.mjs upgrade --check → --dry-run → 正式升级；v0.3 起「本地修改 + 上游更新」做三方合并（`.metaf/base/` 快照，冲突候选写 `.metaf/conflicts/`，默认不覆盖本地）；回滚=保留上一版 kit + project/ 数据不动。
- 然后回到 Step 1：玩家下一轮试玩。

## 3.5 低分回流：L2 玩家低分 → L1 门禁 → L0 心法

> 适用：内部工具全绿，但玩家/用户真实评分低（<60）或有 high 负反馈。这是七侠传 10/100 案例的固定回流路径；全程只读低分项目源码，不改它。

- **Step A · L2 当轮落盘**：`forge feedback add --source player --severity high --tag perception --verbatim "原话" --evidence <可读路径>`；同时写体验证据 `project/experience/EXP-*.json`（playerScore/testers/verbatim/blindRecognition/wiringCoverage/newMechanicPerChapter/growthDimensions/playtestDate/evidence，字段口径见 [../spec/09-experience-validation.md](../spec/09-experience-validation.md) §5）。
- **Step B · L1 扫描 + 门禁**：在套件仓库跑 L1 体验扫描（命令见 game-forge `docs/EXPERIENCE-ACCEPTANCE.md`），输出 `experience/evidence/<game>-scan.json`：叙事引用率、角色差异、成长维度、占位素材等可复核数字；扫描结果进 L1 双轨验收表。
- **Step C · L0 上浮判定**：同一模式跨项目/跨轮复现 ≥2 → 新 spec/ADR/案例（本例：spec/09 阻塞判据、ADR-0004、案例 002）；单次结论只进案例或 RFC 候选，不直接改心法。
- **Step D · 回流**：L0 心法 → L1 扫描器/模板 → L2 下一轮立项前先跑检测；若判定重写，诊断书作为下一轮需求输入，旧仓库只当反例基线。
- **判定口径**：两轨都过才算完成；内部全绿 + 玩家分 <60 = 阻塞（不是"再观察一轮"）。


## 3.6 批量反馈 → 批次交付 → 真实数据闭环（2026-12-04/05 象棋实操）

> 适用：一次试玩带回 10+ 条反馈，或玩家上传对局数据指出缺陷。这是 [案例 003](../experience/cases/003-xiangqi-player-data-loop/CASE.md) 的固定路径；心法见 [spec/04 §7/§8](../spec/04-feedback.md)、[spec/11 §5.5](../spec/11-kickoff-production.md)、[spec/09 §2.5](../spec/09-experience-validation.md)。

- **Step A · 批量落盘与分诊（L2）**：逐条 `forge feedback add --summary ... --verbatim ... --source player --tag ... --severity ... --evidence <可读路径>`（原话优先，数据/截图进 evidence）→ fingerprint 去重 → 写 `docs/PLAYER-FEEDBACK-YYYYMMDD.md`（逐条：原话/判定/根因/证据/方案/验收）→ 划 **A 止血（P0）/ B 体验 / C 系统** 三批 + 决策点建议默认值 → `forge task new --feedback F-...` 双向关联。
  案例量级：2 小时试玩 → 10 条原话 + 2 份上传快照 → 11 条 feedback → 9 张卡。
- **Step B · 批次化交付与发布（L2）**：每批按 [spec/07 §2.5](../spec/07-acceptance.md) 选档——docs/反馈批 fast gate（test×1 + check）；引擎/UI/发布批 full gate（test×1 + 计时/历史 flake 子集串行×3 + snapshot `--scenario all --dpr 2` + aibench + 真机 E2E）。同一 suite 一批只执行一次，`npm run verify` 只校验已有证据（test 报告 / snapshot meta sha256），不重跑 test/快照（[§6.5](../spec/07-acceptance.md)）→ **发布前独立审计**（fresh-context verifier，见 [spec/07 §3.6](../spec/07-acceptance.md)）→ 原子发布并显式保留回滚版（如 `npm run deploy --keep=8`）→ 回填 `feedback close --verified-by <路径或命令>` → 更新体验证据与 HANDOFF。
- **Step C · 真实数据回流（L2）**：玩家上传对局（`moves` 必选）→ `npm run feedback-report --moves` 汇总 → 重放定位（案例：L10 根着法排序 P0 / L9 长将送负）→ 最小复现 + 回归用例 → bench/calibrate/playoff 基线 → 相邻档校准 → 修复发布 + `feedback close`（verifiedBy = 复现命令/数据路径）；六步协议见 [spec/04 §8](../spec/04-feedback.md)。
- **Step D · 上浮与回流（L1/L0）**：L2 retro 带 `data`/`tooling` friction → L1 `forge lab sync` 看跨游戏复现 → 改模板/检查；L0 `metaf lab sync` + `metaf metrics` 看第 8 指标 `validationCoverage`、`feedback-evidence` 检查与趋势（`metrics/history.jsonl`）→ 复现 ≥2 升 RFC → 改 spec/检查/技能 → `metaf upgrade` 分发。案例 003 的 L0 产物：spec/04 §7/§8、spec/09 §2.5、spec/07 §3.6、spec/11 §5.5、spec/08 第 8 指标、ADR-0007。

判定：每批都通过“工程轨 + 价值轨 + 独立审计”才算交付；矩阵缺项或玩家证据缺失即阻塞（[spec/09 §6](../spec/09-experience-validation.md)）。

## 4. 数据在哪一层（找证据时看这里）

| 数据 | L2 游戏仓库 | L1 套件仓库 | L0 元仓库 |
| --- | --- | --- | --- |
| 单条反馈 | project/feedback/F-*.json | experience/records/<game>/feedback/F-*.json（副本） | 同左（副本） |
| 单轮复盘 | project/retro/R-*.json + project/journal/ | experience/records/<game>/R-*.json（副本） | 同左（副本） |
| 跨项目报告 | — | experience/REPORT.md | experience/REPORT.md + metrics/METHOD-REPORT.md |
| 当前接手包 | HANDOFF.md | HANDOFF.md | HANDOFF.md |
| 验收数字 | project/metrics/health.json | 同左 | 同左 |
| 契约/格式 | 消费套件版本 | docs/CONTRACT.md + contracts/ | contracts/FORMATS.md + contracts/CLI.md |

## 5. 升级与回滚（可持续迭代的关键）

- **L1 消费**：file: 依赖 + symlink，本地立即可用；远端发布用 semver tag。游戏侧升级后必须跑 forge:status / check / verify 作为兼容门禁（verify 只校验已有证据，不重跑 test/快照，见 [spec/07 §6.5](../spec/07-acceptance.md)）。
- **L0 消费**：metaf init/adopt 把 kit vendored 进项目（metaf/bin|lib|templates + .metaf/config.json + .metaf/manifest.json sha256 清单 + .metaf/base 上游快照）；upgrade --check 报告版本漂移/可自动合并/冲突，三方合并成功的文件写回合并结果，冲突默认保留本地并留 `.metaf/conflicts/` 候选（--force 才全覆盖）；旧项目无 base 时保持「只保留不覆盖」的 v0.2 行为。
- **回滚**：L1 回退到上一个 tag 跑 verify；L0 保留旧 kit 目录，项目 project/ 记忆数据不受影响。
- **兼容红线**：新字段全部可选；旧游戏/旧 JSON 不失效；check 对版本落后只 warning，不阻塞项目迭代。

## 6. 现在这三个仓库处于哪一步

- **L2 象棋/星屑**：还没有 project/feedback/（本轮未修改游戏仓库）。下一轮试玩回来，第一条命令就是从 Step 1 开始；它们的 forge CLI 已通过 symlink 升级到 game-forge v0.3.1，feedback/telemetry/calibrate/deploy 全部可用。
- **L1 game-forge v0.3.1**：已具备 Step 1-6 的全部命令与模板；lab.config.json 已登记两个游戏；experience/REPORT.md 当前含 6 条自身案例反馈。
- **L0 meta-forge v0.1.0**：已只读接入三仓；experience/ 当前 retro 7 / feedback 6、RFC 候选 5；metrics/METHOD-REPORT.md 已产出第一份元指标；三仓兼容验证 0 error。

## 7. 常见问题

- **游戏仓库不想加代码？** 不需要：feedback/retro 只是 project/ 下的 JSON，CLI 来自套件；游戏源码可以完全不动。
- **只有口述反馈、没有数据？** 先记 --verbatim 原话 + summary；数据维度标 unknown，不编数字（spec/08 的诚实性）。
- **样本太少？** telemetry-analyze 会给样本量告警；结论只作方向，不直接改数值。
- **多游戏同时反馈？** L1 的 REPORT 按项目矩阵聚合；L0 跨层看复现。
- **会上传玩家数据吗？** 默认全部本地只读；任何上传必须玩家显式选择且仅局域网（隐私红线见 ../spec/04-feedback.md）。
- **谁负责升级？** 每层维护者（L2 游戏 Lead / L1 套件 Lead / L0 元 Lead）各自决定；跨层只通过「原始记录 + semver 契约」协作。

## 8. 演练（可复制执行）

    bash /root/workspace/meta-forge/scripts/demo-three-repo-loop.sh --keep

脚本在 /tmp 造一个游戏仓库副本，完整跑 Step 1-8（不改任何真实仓库），最后打印三层成果路径。
实测输出（2026-12-03）：

- L2：feedback add 2 条 → triage/planned → task new/claim/close → feedback close(fixed, verifiedBy) → retro（2 frictions，含 balance/perception）→ handoff 105 行
- L1 REPORT：参与游戏 1 个 · 记录 7 条 · 摩擦 19 条 · 反馈记录 2 条（开放 1 / 已关闭 1；high 未闭环 0）；TOP5 同时出现 balance 与 perception 摩擦
- L0 REPORT：登记 2 个（可用 2）· retro 7 · feedback 2 · RFC 候选 1；metrics 中 feedbackClosure=ok、reentryCost=ok、frictionRecurrence=warn（同一坑复现 2 次 → 提示开 RFC）

## 9. 一句话总结

**玩家反馈在 L2 变成可追踪的记录与任务；L1 把多游戏的摩擦聚合成套件升级；L0 把套件的经验聚合成方法本身并度量「优化过程」；然后新版本工具回流，下一轮试玩更便宜。**

## 10. 相关文件

- ../contracts/FORMATS.md：三层共用的 JSON 格式契约
- ../spec/04-feedback.md、../spec/05-experience.md、../spec/07-acceptance.md（验收 profile/证据复用）、../spec/08-metrics.md、../spec/09-experience-validation.md（双轨验收/体验证据/低分阻塞判据）
- ../scripts/demo-three-repo-loop.sh：本页 Step 1-8 的可执行演练
- ../experience/REPORT.md、../metrics/METHOD-REPORT.md：当前真实聚合结果
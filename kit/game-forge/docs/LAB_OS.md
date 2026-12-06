# Forge Lab OS — 会话记忆 / 契约 / 反馈闭环 v0.2（Phase 2）

> 本文是 Lab OS 的实施契约（Lead 冻结）。并行分支按此实现，破坏性改动先通知 Lead。
> 目标：让 N 个游戏仓库 × 无限迭代 × 每个新会话都能低成本继续；让 game-forge 从多个游戏的经验中持续进化。
> v0.2（Experience Lab Phase 2）新增 D1 反馈一等公民（§5.6、§7）与 D2 交接外部证据（§2、§4）；新增 JSON 字段全部可选，旧仓库/旧 JSON 仍合法。

## 0. 问题与原则

真实工作方式：一个会话 = 一个 Lead + 按需创建的 Teammates；用户只重复基本约束（团队协作、模块化、快速迭代、技能套件迭代）。
上下文会满，所以会话是暂时的，仓库才是记忆。

原则：
1. **记忆在仓库，不在聊天**：任何下次要用的信息，必须写进 project/ 或变成测试/契约；聊天摘要不算数。
2. **结构化优先**：状态是 JSON，日志是追加式 Markdown，结论是 ADR；生成物由工具产生，不手写。
3. **可执行优于描述**：约束尽量变成 check/test，而不是文档里的一句话。
4. **渐进披露**：L0 HANDOFF（≤160 行）→ L1 AGENTS + state + 契约摘要 → L2 任务 Context Pack（≤120 行）→ L3 按需读代码。
5. **可删除**：过期 journal/debt/ADR 可归档；API 可弃用但必须走迁移/版本，不靠记忆。
6. **单一真相源**：版本、健康数据、任务状态、经验记录都由工具生成；文档不重复手写。

## 1. 每个仓库的目录布局

    AGENTS.md                     # 会话启动约束（含 forge:constraints 标记块）
    HANDOFF.md                    # 生成物：新会话接手包（提交进 git）
    HANDOFF.json                  # 生成物：机器可读接手包
    project/
      config.json                 # 仓库配置（名称/类型/关键文件/健康命令/lab 配置）
      state.json                  # 当前阶段、目标、下一步、风险（AI/人维护）
      debt.json                   # 技术债台账
      journal/YYYY-MM-DD-<slug>.md # 追加式迭代日志
      decisions/ADR-0001-<slug>.md # 决策记录（编号不复用）
      tasks/<task-id>.json         # 跨会话任务卡
      tasks/<task-id>.context.md   # 生成物：任务上下文包
      feedback/<id>.json           # 玩家/用户反馈（D1 一等公民，schema 见 §5.6）
      retro/<retro-id>.json        # 生成物：迭代复盘
      metrics/health.json          # 生成物：验证/性能健康数据
    contracts/                    # 仅 game-forge：API 快照、schema、预算棘轮
    experience/                   # 仅 game-forge：跨游戏经验聚合
    templates/game/               # 仅 game-forge：新游戏仓库脚手架

工具仓库 game-forge 额外有：
    bin/forge.mjs                 # CLI 入口
    lib/lab/**                    # 记忆/交接/任务/retro/lab 实现
    lib/checks/**                 # 契约检查实现（runChecks）
    lab.config.json               # 登记参与经验聚合的游戏仓库
    experience/records/           # 从各游戏 sync 来的 retro
    experience/REPORT.md          # 生成物：套件进化报告

## 2. JSON Schema（v1）

### project/config.json

    {
      "schemaVersion": 1,
      "name": "stardust-survivors",
      "kind": "game",
      "toolkit": "game-forge",
      "keyFiles": [
        { "path": "src/main.js", "role": "浏览器入口" },
        { "path": "src/game/play-scene.js", "role": "玩法主场景" }
      ],
      "handoff": { "maxLines": 160, "journalTail": 2, "nextActions": 6, "includeRetro": true },
      "health": { "test": "npm test", "verify": "npm run verify", "snapshot": "npm run snapshot", "bench": "npm run bench" },
      "lab": { "toolkitPath": "../game-forge", "shareRetro": true }
    }

kind 取值：game | toolkit。

### project/state.json

    {
      "schemaVersion": 1,
      "updatedAt": "2026-12-03T04:39:00+08:00",
      "phase": "v0.2 已交付，进入 v0.3",
      "goals": [ { "id": "G1", "title": "手机端性能与音频实测", "status": "active", "priority": 1 } ],
      "nextActions": [ "1. 真机音频实测", "2. 敌人密度性能优化" ],
      "constraints": [ "仓库特定约束（完整约束在 AGENTS.md）" ],
      "knownRisks": [ "..." ],
      "owner": { "lead": "lead", "teammates": [] }
    }

goals.status：active | done | paused。nextActions 按优先级排序，≤6 条最理想。

### project/state.json 的交接外部证据（v0.2 · D2，可选）

    {
      "schemaVersion": 1,
      "updatedAt": "2026-12-03T16:30:00+08:00",
      "phase": "...",
      "goals": [ "..." ],
      "nextActions": [ "..." ],
      "evidence": [
        { "path": "/sdcard/Download/xiangqi-数据.json", "note": "玩家导出（只读）", "readable": true }
      ],
      "nextSessionPrompt": "读 HANDOFF.md 和 AGENTS.md，启动 v1.3：AI 再强化 + 棋士成长可视化；先读玩家数据再动手。"
    }

- `evidence`：外部证据列表（≤8 条），`path` 必填、`note`/`readable` 可选；HANDOFF §6 渲染（最多 4 条）。
- `nextSessionPrompt`：新会话开场白（≤3 行）；存在时整段替换 HANDOFF §0 的默认两行（仍 ≤12 行）。
- 两个字段都可选；旧 state 没有它们仍合法（向后兼容）。check 会校验条数/格式。
- 玩家反馈文件是 `project/feedback/<id>.json`，schema 见 §5.6。

### project/debt.json

    { "schemaVersion": 1, "items": [
      { "id": "D-001", "title": "结算重开忽略 retry rect", "severity": "P2", "area": "ui",
        "owner": "ui-dev", "since": "2026-12-03", "planned": "v0.3", "note": "契约允许任意点按重开" }
    ] }

### project/tasks/<id>.json

    { "schemaVersion": 1, "id": "T-20261203-01", "title": "...", "role": "engine-dev",
      "goal": "一句话目标", "status": "open", "owner": null,
      "scope": [ "game-forge/engine/**" ], "acceptance": [ "..." ], "depends": [],
      "branch": "feat/...", "worktree": "/root/workspace/worktrees/...",
      "createdAt": "...", "updatedAt": "...", "result": null }

status：open | claimed | done | blocked。id 格式 T-YYYYMMDD-NN。

### project/retro/<id>.json

    { "schemaVersion": 1, "id": "R-20261203-01", "project": "stardust-survivors",
      "generatedAt": "...", "gitHead": "...", "range": { "from": "v0.2", "to": "HEAD" }, "commits": 12,
      "summary": "...", "completed": [ "..." ], "frictions": [
        { "tag": "context|api|perf|docs|tooling|content|team|product|ux|balance|data|liveops|perception|growth", "detail": "...", "severity": "low|med|high" }
      ], "decisions": [ "ADR-0002" ], "metrics": {}, "next": [ "..." ] }

### project/metrics/health.json

    { "schemaVersion": 1, "generatedAt": "...", "gitHead": "...", "ok": true,
      "checks": { "test": { "ok": true, "detail": "24/24" }, "verify": { "ok": true, "detail": "7/7" },
                  "bench": { "avgMs": 7.05, "p95Ms": 8.85 } },
      "snapshots": { "count": 9, "contact": "shots/contact.png" },
      "build": { "files": 54, "bytes": 1660000 } }

## 3. AGENTS.md 约定

每个仓库根目录的 AGENTS.md 是**每个会话的第一个文件**，内容稳定、短（≤120 行）。必须包含：

1. 会话开局（必做）：读 HANDOFF.md → 读 project/state.json → 运行 npm run forge:status → 按需 task pack；禁止通读仓库。
2. 团队协作约束（用标记块包裹，Context Pack 会原样抽取）：

    <!-- forge:constraints:start -->
    - 团队模式：一个会话 = Lead + 按需创建的队友；Lead 负责架构/契约/集成/验收/沟通，执行交给队友。
    - 模块化：engine/assetkit/game/ui 边界清晰，跨仓库用契约，禁止跨层/循环 import。
    - 快速迭代：每个提交可运行；先 WYSIWYG 截图再提交；小步合并。
    - 技能套件迭代：发现工具/API 摩擦必须写 retro friction；套件靠多游戏经验升级。
    - 上下文纪律：下次要用的信息必须进 project/ 或测试；队友只拿 task pack。
    - 交接：用户说"生成 handoff"或上下文接近上限时运行 npm run forge:handoff。
    <!-- forge:constraints:end -->

3. 交接协议：HANDOFF.md 的生成/读取/开场白；新会话第一句话固定。
4. 迭代流程：plan → worktree → 小步 commit → verify → retro/journal → handoff。
5. 历史导航：docs/、契约、健康数据在哪。

## 4. HANDOFF.md 规格

生成物，提交进 git。**必须**包含以下顺序的标题（校验器按精确字符串检查）：

    # HANDOFF · <name> · <phase>
    ## 0. 新会话开场白
    ## 1. 状态一句话
    ## 2. 目标与下一步
    ## 3. 最近迭代
    ## 4. 风险与技术债
    ## 5. 关键决策
    ## 6. 验证与健康
    ## 7. 仓库地图
    ## 8. 协作约束摘要
    ## 9. 交接元数据

规则：
- 总行数 ≤ config.handoff.maxLines（默认 160，含标题和空行）。
- "## 0" 内含一段可直接粘给新会话的引导语：读 HANDOFF.md + AGENTS.md，运行 forge:status，从"目标与下一步"继续。
- v0.2（D2）：state.nextSessionPrompt 存在时，"## 0" 用其 ≤3 行整段替换默认开场白。
- "## 3" 取最近 journalTail（默认 2）篇，每篇 ≤8 行摘要。
- "## 4" 取 debt 中 open 的 P0/P1，最多 6 条，带 id/severity。
- v0.2（D1）："## 4" 在债务/风险后追加「开放反馈」：未关闭（open/triaged/planned）且 severity 为 high/med 的反馈，最多 3 条，格式 `F-id（severity）summary`；无则不输出。
- "## 6" 读 health.json + 最近一次 verify/snapshot 的产物路径，不跑命令。
- v0.2（D2）：state.evidence 非空时 "## 6" 追加 `- 证据：<path> — <note>（只读）`，最多 4 行。
- "## 7" 来自 config.keyFiles，≤12 条。
- "## 9" 含 git head/branch/dirty、包版本、toolkit 版本、generatedAt、行数、token 估算。
- 禁止出现 TBD / TODO / 占位符。
- HANDOFF.json 为同数据机器版，字段：schemaVersion, project, kind, generatedAt, git{head,branch,dirty,lastCommits}, phase, goals, nextActions, risks, journal[], decisions[], debt[], tasks[], health, versions, keyFiles, evidence[], nextSessionPrompt, constraints, stats{lines,tokenEstimate}。
- forge handoff --check：校验标题、行数、占位符；git head 漂移默认 warning（提交 HANDOFF 自身会造成一次漂移），格式问题 exit 1。
- forge handoff --prompt：只打印"新会话开场白"块（≤12 行）。

## 5. CLI 规格（bin/forge.mjs）

全局：--repo <dir>（默认 cwd 向上找 project/config.json）、--backend builtin|metaf|auto（默认 builtin）、--json、--quiet、--help。
退出码：0 成功；1 校验失败；2 用法错误。

Lab OS 后端（ADR-0011）：metaf 是上游，forge 默认仍走 v1 内置实现（行为不变）。`--backend metaf`（或 `FORGE_LAB_BACKEND=metaf`）把 status/handoff/retro/task/feedback 转发给 meta-forge；metaf 不可用时 exit 2 并给修复命令，不静默回退。`forge lab backend [--verify]` 报告/验证上游；metaf 解析顺序：FORGE_METAF_BIN → METAF_ROOT → <repo>/.forge/metaf.json → <repo>/metaf/（vendored）。

    forge status                        # ≤40 行：阶段/脏工作区/开放任务/下一步/健康；不写文件
    forge handoff [--check] [--prompt]  # 生成 HANDOFF.md + HANDOFF.json
    forge retro [--notes s] [--next s]... [--friction "tag: detail"]... [--feedback F-...]... [--no-share]
    forge feedback add --summary s [--verbatim s | --verbatim-file p] [--source s] [--channel s]
                       [--tag t]... [--severity low|med|high] [--evidence p]... [--json] [--force]
    forge feedback list [--status open|all|triaged|planned|fixed|wontfix|duplicate] [--tag t] [--severity s] [--json]
    forge feedback show <id> [--json]
    forge feedback triage <id> --status triaged|planned|wontfix [--task T-...]... [--note s]
    forge feedback close <id> --resolution s [--status fixed|wontfix|duplicate] [--task T-...]... [--commit h] [--verified-by s]
    forge feedback link <id> (--task T-... | --retro R-...)...
    forge task new --title s [--role s] [--goal s] [--scope p]... [--acceptance s]...
                   [--depends id]... [--feedback F-...]... [--branch s] [--worktree p]
    forge task list [--status open|all] [--json]
    forge task claim <id> --owner <name>
    forge task close <id> [--result s]
    forge task pack <id> [--out p] [--json]   # 写 project/tasks/<id>.context.md 并打印 spawn prompt
    forge check [--update-api] [--update-budgets] [--json]   # 调 lib/checks runChecks
    forge lab sync [--json]             # game-forge 专用：同步各游戏 retro
    forge lab report [--json]           # game-forge 专用：生成 experience/REPORT.md
    forge lab backend [--verify] [--json]  # Lab OS 后端：metaf 上游是否可用（见 ADR-0011）

forge retro 行为：
1. 读 state/config/health/git 自上次 retro 或最近 journal 之后的 commits；
2. 写 project/retro/<id>.json；追加 project/journal/YYYY-MM-DD-<id>.md；
3. 更新 state.updatedAt；把 --next 写入 nextActions（去重、≤6）；
4. 输出一行摘要；默认不自动改 HANDOFF（由 handoff 命令生成）。
5. --feedback 写入 retro.relatedFeedback[]，并回填各反馈的 relatedRetros[]（双向）。

forge feedback 行为（v0.2 · D1）：
1. add 生成 F-YYYYMMDD-NN（每天从 01 递增、不复用），project 取 config.name，默认 status=open、severity=med、source=user、channel=session；
2. fingerprint = summary 归一化（去空白/标点/小写）+ "#" + 首个 tag；add 命中重复 fingerprint 只 warning 并提示已有 id（不新增），--force 才强制记录；
3. 状态机 open → triaged → planned → fixed | wontfix | duplicate；close 只接受 fixed|wontfix|duplicate 且必须有 --resolution（fixed/wontfix 在 schema 层强制 resolution.summary）；
4. task new --feedback / retro --feedback 与 feedback link 做双向关联：任务 relatedFeedback[] ↔ 反馈 relatedTasks[]，复盘 relatedFeedback[] ↔ 反馈 relatedRetros[]；
5. list 默认只看未关闭（open/triaged/planned），排序 severity 降序 → id 升序；--json 输出 `{filter, count, feedbacks}`，其余子命令 --json 输出完整反馈对象；
6. check（§6）校验 schema、id 唯一、relatedTasks/relatedRetros 引用存在、fixed/wontfix 的 resolution.summary；重复 fingerprint 只 warning。

### 5.6 反馈 schema（project/feedback/<id>.json）

    {
      "schemaVersion": 1,
      "id": "F-20261204-01",
      "project": "xiangqi-master",
      "createdAt": "2026-12-04T10:00:00+08:00",
      "source": "player",
      "channel": "session",
      "verbatim": "玩家原话（可脱敏）",
      "summary": "一句话问题",
      "tags": ["ux", "perception"],
      "severity": "med",
      "status": "open",
      "relatedTasks": ["T-20261203-09"],
      "relatedRetros": ["R-20261203-05"],
      "evidence": [{ "path": "/sdcard/Download/xiangqi-数据.json", "note": "玩家导出" }],
      "resolution": { "summary": "已修", "commit": "abc1234", "verifiedBy": "shots/contact.png", "at": "..." },
      "fingerprint": "一句话问题#ux"
    }

字段规则：
- id 格式 F-YYYYMMDD-NN（每天从 01、不复用）；project 默认取 config.name。
- source：player|user|test|telemetry|support|team（默认 user；玩家原话用 player）。
- channel：session|voice|chat|export|issue|review（可选，默认 session）。
- tags（feedback 专用，不是 friction）：ux|perception|balance|data|liveops|perf|content|ai|team|tooling|docs|api|context|other；至少 1 个（add 未提供时默认 other）。
- severity：low|med|high（默认 med）；status：open|triaged|planned|fixed|wontfix|duplicate（默认 open）。
- resolution.summary 在 fixed/wontfix 时必填；verifiedBy 用于「玩家是否感知到」的验收证据（截图/页面路径）。
- evidence[]：证据路径（只读），add 用 --evidence p 追加；notes[]（可选）保存 triage --note 追加的备注 {at,text}。
- fingerprint 自动生成（summary 归一化 + 首个 tag），用于重复检测与跨游戏聚合。
- 旧仓库无 project/feedback/ 仍合法；模板样例见 templates/game/project/feedback/（来自象棋三轮玩家反馈的通用化示例）。

forge task pack 的 Context Pack 必须含（顺序）：

    # TASK <id> · <title>
    ## 目标 / 角色 / 写域 / 依赖
    ## 约束（AGENTS.md 标记块原文，≤25 行）
    ## 验收标准
    ## 接手摘要（HANDOFF 的 §1-§2 压缩，≤15 行）
    ## 文件大纲（scope 内每个文件：导出/函数/类，1 行；最多 20 个文件）
    ## 契约摘要（相关 contracts/SUMMARY.md 或 docs/CONTRACT.md 小节链接）
    ## 验证命令
    ## 报告格式（commits/files/evidence/risks/next，JSON 一行）
    ## 生成信息（task id、generatedAt、token 估算）

规则：≤120 行；只读 scope 内文件；不内联大段源码；最后打印 spawn prompt 模板（角色、worktree、branch、读 pack、写域、完成后报告 + task close）。

### 5.7 批量反馈分诊（v0.7）

> 来源：象棋一次试玩 10 条反馈 → 11 条 feedback → 9 张任务卡 → A/B/C 三批 → 两天多次发布，6 个决策点先给默认值再开工（案例 [xiangqi-2026-12-04.md](../experience/cases/xiangqi-2026-12-04.md)）。一次只收 1 条反馈不是常态，批量分诊要有固定流程。

1. **原话落盘**：每条玩家原话 `forge feedback add --verbatim 「原话」 --source player --tag … --severity …`；截图/数据走 `--evidence`。先落盘再讨论，禁止只回「我记下了」。
2. **汇总文档**：建 `docs/PLAYER-FEEDBACK-YYYY-MM-DD.md`（模板 [templates/game/docs/PLAYER-FEEDBACK.md](../templates/game/docs/PLAYER-FEEDBACK.md)），逐条写 原话 / 判定（缺陷/体验/新需求）/ 根因 / 证据 / 方案 / 验收；另附数据事实与流程复盘。
3. **批次**：A = P0 止血（先发布）、B = 体验升级、C = 系统级（独立验收与发布窗口）；feedback 与任务卡双向关联（`--feedback` / `relatedTasks`），一个批次内可多张卡但写域不重叠。
4. **决策点**：需要用户拍板的单列一节，每条给**建议默认值 + 影响**（如「建议 A+C 组合」「建议快 5+3 / 标 15+5 / 长 30+10」）；用户一句话即可开工，不等逐条设计。
5. **交付与回填**：每批完成后回填「实施记录」表（反馈 id / 状态 / 落地内容 / 证据路径）；未做项标 `⏳ 未做（批次 X）`，不静默消失。
6. **发布**：每批一次发布窗口（[DEPLOY.md](DEPLOY.md) §9）；顺延项写进 next 第一任务 + HANDOFF 声明，不进发布候选。
7. **闭环**：`forge feedback close <id> --resolution 「…」 --verified-by <证据>`；下一轮用同口径复测，玩家可感知结论写进 retro。

- 禁止：把 10 条反馈摊成 10 张并行卡（写域重叠、无法批次验收）；把「用户没拍板」当阻塞（先按建议默认值开工，变更留痕）；批次之间混发布（无法按批回滚归因）。
- 与批量分诊配套的验收矩阵见 [EXPERIENCE-ACCEPTANCE.md](EXPERIENCE-ACCEPTANCE.md) §12；真实数据缺陷六步见 [TELEMETRY.md](TELEMETRY.md) §8。

## 6. 契约检查（lib/checks/**，runChecks）

接口：

    export async function runChecks(ctx) -> { ok, checks: [{id, ok, detail}], errors: [], warnings: [] }
    // ctx: { root, repo (game-forge 路径或 null), config, state, readJson, readText, listFiles }

仓库通用检查：
- project/config.json、state.json、debt.json、tasks/*.json、retro/*.json 符合本文件 schema；
- HANDOFF.md 存在且通过 §4 校验（head 不一致只 warning）；
- keyFiles 存在；health 文件 gitHead 与当前 HEAD 差异给出 warning。

game 仓库额外：
- package.json 有 forge:* 脚本；不存在深层 import game-forge/engine/**（只允许 game-forge 包入口）；
- src/game/**、src/content/** 不含 Math.random（确定性要求）；
- 依赖无新增运行时包（与 package.json 白名单一致）。

toolkit 仓库额外：
- engine/** 不得 import 仓库外 npm 包；不得在模块顶层访问 window/document/localStorage/performance；
- contracts/api.snapshot.json 与当前导出面对比：删除/改名 export 或 class 方法 => fail；新增 => warning + 提示 --update-api；
- contracts/budgets.json 棘轮：文件行数、runtime deps、跨层 import 数不超过基线；
- 现有 scripts/check.mjs 通过（技能/文档链接）。

实现要求：零依赖、纯 Node 24、单次 <3s、错误信息给出修复命令。

## 7. 经验回流（game-forge 的 lab 模块）

game 仓库 retro 默认写入本仓库 project/retro/。
game-forge 的 lab.config.json：

    { "schemaVersion": 1, "games": [ { "name": "stardust-survivors", "path": "../stardust-survivors" } ] }

forge lab sync：
- 读取每个 game 仓库 project/retro/*.json，按 id 去重复制到 experience/records/<game>/<id>.json；
- v0.2（D1）：读取每个 game 仓库 project/feedback/*.json，按 id 去重复制到 experience/records/<game>/feedback/<id>.json（坏 JSON/schema 只 warning 跳过，不中断 sync）；
- 生成 experience/REPORT.md：按 tag/severity 聚合 friction、各游戏最新阶段、toolkit 版本矩阵、TOP5 待改进、建议 RFC 列表；
- v0.2（D1）：REPORT.md 新增「反馈闭环」节：各项目 open/fixed 数、tag 矩阵、未闭环 high 清单、跨游戏重复 tag → RFC 候选；
- 不破坏既有 retro 同步：retro 记录仍在 records/<game>/<id>.json，原有 REPORT 节保留；
- 输出摘要（新增 N 条、去重 M 条、TOP 问题、反馈新增/去重）。
forge lab report：只重生成 REPORT.md。

Phase 3 候选：RFC 目录、semver 兼容矩阵、forge upgrade codemod、packs、migrate、golden fixtures。

## 8. 会话工作流（所有 Lead 遵循）

会话开始：
1. 读 AGENTS.md（约束）→ HANDOFF.md（当前状态/下一步）→ project/state.json；
2. 运行 npm run forge:status；
3. 向用户复述 1 行动态 + 本轮目标（用户已说则直接干）；
4. 建任务：forge task new ...；分配队友：forge task pack <id>，把生成的 pack 路径 + spawn prompt 给新队友。

会话进行：worktree 并行；小步提交；每次验证后更新 health；发现摩擦立即 forge retro --friction 或记入下一份 retro。

上下文接近上限 / 用户要求交接：
1. 更新 state.json（下一步、风险）；
2. 运行 npm run forge:retro -- --notes ... --next ...；
3. 运行 npm run forge:handoff；
4. 告诉用户：新会话第一句：读 HANDOFF.md 和 AGENTS.md，从 §2 继续。（或直接粘贴 §0）。

新会话：重复"会话开始"1-3，不需要用户重复历史。

## 9. 本轮 Phase 1 分工与写域

- Lead：本规格、AGENTS.md 初版、project/ 与 HANDOFF 引导文件、两个仓库的引导数据、集成合并、最终 handoff、安装技能、验收。
- memory-dev（game-forge 分支 feat/lab-memory）：bin/forge.mjs、lib/lab/**、templates/game/**、test/lab-*.test.js、game-forge package.json 的 bin/scripts。
- contracts-dev（game-forge 分支 feat/lab-contracts）：contracts/**、lib/checks/**、test/contracts-*.test.js。
- skill-dev（game-forge 分支 feat/lab-skill）：skill/**、docs/**（LAB_OS.md 除外）、README.md、scripts/check.mjs（链接检查）。
- retrofit-dev（stardust 分支 feat/lab-retrofit）：AGENTS.md、project/**、HANDOFF*、package.json forge 脚本、tools/write-health.mjs、tools/verify.mjs（加 lab 阶段）、README、docs/SESSION_WORKFLOW.md。
- lab-qa（分支 feat/lab-qa，合并后开工）：端到端验收：两个仓库 handoff/status/task/retro/check/lab；fresh-session 语义测试；verify 全绿；新增测试。

文件边界：不要跨写域；唯一例外：Lead 明确授权（如 retrofit 可改 tools/verify.mjs）。

## 10. Phase 1 验收标准

1. 两个仓库：npm run forge:status / forge:handoff 可运行；HANDOFF.md 含 §0-§9、≤160 行、无占位符；handoff --check exit 0。
2. forge handoff --prompt 输出 ≤12 行开场白。
3. task 流程：new → pack（≤120 行 + spawn prompt）→ claim → close；context pack 含约束块与文件大纲。
4. retro：写入合法 retro JSON + journal + 更新 state；game-forge lab sync 能在 experience/REPORT.md 汇总 stardust 的记录。
5. check：两个仓库 npm run forge:check 绿；故意破坏（删除 export / 加 Math.random / 让 handoff 过期）能被 fail 捕获（QA 用临时副本测试）。
6. 现有测试/验证不回归：forge npm test 全绿；stardust npm run verify 全绿（含新增 lab 阶段）。
7. AGENTS.md 与技能更新：新会话只读 AGENTS+HANDOFF 就能知道状态/下一步/约束；skill 安装脚本可重装。
8. 文档：LAB_OS.md、TEAM_LEAD.md、SESSION_WORKFLOW.md、HANDOFF 示例、README 命令表更新。

## 11. 非目标（留给 Phase 2/3）

- forge iterate start/close、release manifest
- migrate（存档/内容/资产 schema 迁移）
- content packs、golden fixtures、forge new
- RFC/semver 兼容矩阵/upgrade codemod
- 可视化 dashboard
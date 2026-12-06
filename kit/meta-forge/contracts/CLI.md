# 命令契约 · metaf CLI（冻结 v1）

本文件是 CLI 的行为契约。实现与本文冲突以本文为准；破坏性改动先改契约再改代码。

## 0. 定位

- 入口：bin/metaf.mjs（可执行，shebang）。npm 包名 meta-forge，bin 名称 metaf。
- 同时支持在 MetaForge 仓库内自举运行，以及被 vendored 到目标仓库后运行（路径无关，用相对 import）。
- 兼容 game-forge 的 CLI 语义（--repo、status/handoff/retro/task/check/lab 同名同义），便于未来替换与只读诊断。

## 1. 调用形式与全局参数

    node bin/metaf.mjs [全局参数] <command> [命令参数]

全局参数（可放在命令前或后，解析器要都接受）：

- --project <dir>：项目根目录（默认从 cwd 向上查找 project/config.json）。--repo <dir> 为同义别名。
- --json：机器可读输出（stdout 只输出一个 JSON 对象）。
- --quiet：只输出错误。
- -h, --help：全局帮助；`<command> --help` 输出该命令帮助。
- -v, --version：输出 metaf 版本（kitVersion + schemaVersion）。

退出码：0 成功；1 校验/检查失败；2 用法错误；3 运行时错误（IO/依赖缺失）。

输出约定：
- 人读输出默认中文，简短、可复制；错误写 stderr，前缀「错误：」。
- --json 时 stdout 只允许一个合法 JSON；人类提示写 stderr。
- 所有命令不得联网；不得写项目文件（除明确会写的命令：handoff/retro/task/feedback/check --update-*/lab/metrics/init/adopt/upgrade）。metrics 写 method.json/METHOD-REPORT.md/history.jsonl（--no-history 关闭 history；--out 只改 JSON 路径；--readonly 完全不写文件）。doctor/status 严格只读。

## 2. 命令表与模块归属

| 命令 | 功能 | 实现模块（归属） |
| --- | --- | --- |
| status | 当前阶段/目标/下一步/任务/反馈/健康（≤40 行） | lib/memory/status.mjs（mf-core） |
| handoff [--check] [--prompt] | 生成/校验 HANDOFF.md + HANDOFF.json | lib/memory/handoff.mjs（mf-core） |
| retro | 写 project/retro + journal，更新 state | lib/memory/retro.mjs + lib/memory/journal.mjs（mf-core） |
| task new/list/claim/close/pack | 任务卡与上下文包 | lib/tasks/cards.mjs + lib/tasks/pack.mjs（mf-core） |
| feedback add/list/show/triage/close/link | 反馈一等公民 | lib/feedback/*.mjs（mf-loop） |
| check [--update-api] [--update-budgets] | 契约/格式/交接/适配器检查 | lib/checks/run-checks.mjs（mf-core） |
| lab sync/report | 跨项目经验聚合（retro/feedback/health → experience） | lib/lab/experience.mjs + report.mjs（mf-loop） |
| metrics [--json] [--out <file>] [--no-history] [--readonly] | 元指标计算与快照（含趋势） | lib/metrics/method.mjs（mf-loop） |
| doctor [--json] | 接入健康诊断 | lib/scaffold/doctor.mjs（mf-scaffold） |
| init | 新项目脚手架 + vendored kit | lib/scaffold/init.mjs（mf-scaffold） |
| adopt | 已有项目补记忆层 + vendored kit | lib/scaffold/adopt.mjs（mf-scaffold） |
| upgrade [--check] [--dry-run] [--source] [--force] | 升级 vendored kit（含三方合并） | lib/scaffold/upgrade.mjs（mf-scaffold） |
| version / help | 版本/帮助 | bin/metaf.mjs + lib/core/help.mjs（Lead） |

模块接口（所有命令模块）：

    export const help = "一段中文帮助（≤20 行）";
    export async function run(ctx, argv, globals) { /* 返回 exitCode 或 throw CliError */ }

- ctx：由 lib/core/repo.mjs 的 loadRepo() 构造，字段见 §7。
- argv：去掉全局参数后的字符串数组（命令名之后的部分）。
- globals：{repo, json, quiet, help, version}。
- 抛 CliError（lib/core/errors.mjs）携带 exitCode 与中文 message；dispatcher 统一打印。

## 3. 各命令规格

### 3.1 status

- 只读，不写文件，≤40 行。
- 内容顺序：仓库版本 · kind/adapter · phase；更新/分支/head/工作区状态；目标（id/status/title）；下一步（编号列表）；开放任务（数量 + ≤5 条）；反馈（N 开放 high H · med M，无则「反馈：无」）；健康（ok/warn + 各检查一句）；债务统计；最近一条 journal。
- --json：{schemaVersion, project, phase, git:{branch,head,dirty}, goals[], nextActions[], tasks:{open,claimed,done,items[]}, feedback:{open,triaged,planned,high,med,items[]}, health:{ok,checks}, debt:{p0,p1,p2,p3}, journalTail}。

### 3.2 handoff

- 生成 HANDOFF.md 与 HANDOFF.json（格式见 contracts/FORMATS.md §9）。写文件；--check 只校验不写（exit 1 失败）；--prompt 只打印开场白（≤12 行）。
- 规则：总行数 ≤ config.handoff.maxLines（默认 160）；固定 10 个标题；禁止 TBD/TODO/占位符；§0 使用 state.nextSessionPrompt（若存在）；§4 追加开放反馈（high/med ≤3 条）与 evidence；§6 含 evidence 行；§9 含 git head/branch/dirty、版本、generatedAt、行数、token 估算。
- head 漂移只 warning；格式错误 exit 1。

### 3.3 retro

    metaf retro [--notes s] [--next s]... [--friction "tag: detail"]... [--feedback F-...]... [--id R-YYYYMMDD-NN] [--json]

- 行为：计算自上次 retro 或最近 journal 以来的 commits；写 project/retro/<id>.json（格式见 FORMATS §6）；追加 project/journal/<date>-<id>.md（≤20 行）；更新 state.updatedAt 与 nextActions（去重，≤6）；输出摘要。
- --friction 可重复；tag 必须合法（见 FORMATS §3），severity 默认 med；--feedback 关联 feedback（双向）。
- 不自动生成 HANDOFF（由 handoff 命令负责）；--json 输出 retro 对象。

### 3.4 task

    metaf task new --title s [--role s] [--goal s] [--scope p]... [--acceptance s]... [--depends id]... [--branch s] [--worktree p] [--feedback F-...]... [--json]
    metaf task list [--status open|all|claimed|done] [--json]
    metaf task claim <id> --owner <name> [--json]
    metaf task close <id> [--result s] [--json]
    metaf task pack <id> [--out p] [--json]

- 任务卡：project/tasks/<id>.json（FORMATS §5），id 格式 T-YYYYMMDD-NN，按天递增不重复。
- claim：status=claimed + owner + updatedAt；close：status=done + result + updatedAt。
- pack：生成 project/tasks/<id>.context.md（≤120 行，结构见 FORMATS §10），打印 spawn prompt；--out 指定输出。
- 新字段 relatedFeedback[]（可选）。

### 3.5 feedback

    metaf feedback add --summary s [--verbatim s | --verbatim-file p] [--source s] [--channel s] [--tag t]... [--severity s] [--evidence p]... [--force] [--json]
    metaf feedback list [--status open|all|<status>] [--tag t] [--severity s] [--json]
    metaf feedback show <id> [--json]
    metaf feedback triage <id> --status triaged|planned|wontfix [--task T-...]... [--note s] [--json]
    metaf feedback close <id> --resolution s [--task T-...]... [--commit h] [--verified-by s] [--json]
    metaf feedback link <id> (--task T-...) | (--retro R-...) [--json]

- 格式见 FORMATS §7；fingerprint 自动生成；重复 fingerprint 只 warning 并提示已有 id（--force 允许）。
- list 默认未关闭（open/triaged/planned），排序 severity 降序 → id 升序。
- 状态机：open → triaged → planned → fixed | wontfix | duplicate；close 只接受 fixed/wontfix/duplicate；fixed/wontfix 必须有 resolution.summary。
- 写文件后同时维护 feedback.relatedTasks / task.relatedFeedback 双向。

### 3.6 check

    metaf check [--json] [--update-api] [--update-budgets] [--strict]

- 运行全部检查（见 FORMATS §11）：格式 schema、HANDOFF、keyFiles、AGENTS 约束块、feedback 引用、health 漂移、kit 版本、adapter 建议、acceptance 可执行性、experience 记录格式。
- 输出 human：每行「✓/⚠/✗ id：detail」+ 结果统计；error 数量 >0 或 --strict 下有 warning → exit 1。
- --json：{ok, errors:[{path,message}], warnings:[{path,message}], checks:[{id,ok,detail,severity}]}。
- --update-api/--update-budgets：v0.1 先支持 toolkit 的 API 快照/预算基线更新（最小实现：导出面 snapshot 文件写入；预算=文件行数基线）。
- adapter-hints（v0.3）：按 ctx.adapter.acceptanceHints 检查 acceptance kind 覆盖；缺项 warning + 可执行建议。规则见 FORMATS §12。
- 门禁覆盖（v0.3）：project/config.json 的 checks 映射在检查结束后生效——"error" 升级该检查 warning 为 error，"off" 跳过该检查（契约检查除外）。未配置行为与 v0.2 一致。

### 3.7 lab

    metaf lab sync [--json]
    metaf lab report [--json]

- 读取 metaf.config.json（或兼容 lab.config.json）登记的 projects；对每个项目读取 project/retro/*.json、project/feedback/*.json、project/metrics/health.json、project/state.json、package.json。
- sync：复制到 experience/records/<project>/{<retro-id>.json, feedback/<fb-id>.json}（去重）；生成 experience/REPORT.md；输出新增/去重/N。
- report：只重生成 REPORT.md。
- 不修改被接入项目任何文件。

### 3.8 metrics

    metaf metrics [--json] [--out <file>] [--no-history] [--readonly]

- 计算 ADR-0003 的 8 个元指标（见 FORMATS §16），输出 human 报告；--json 输出 {schemaVersion, generatedAt, project, metrics:{...}, actions:[]}（actions 固定 8 条，每指标一条可执行动作）；--out 默认 metrics/method.json（只重定向 JSON）；Markdown 报告始终写 metrics/METHOD-REPORT.md（v0.1 契约如此）。
- 趋势：默认把本次快照追加 metrics/history.jsonl（一行一个 JSON，保留最近 200 条）并在报告写「## 与上次对比」；--no-history 关闭历史读写（报告不做对比），用于只读验收/零写入场景（如 e2e 自举 --out /tmp）。
- 只读项目；写 metrics/ 快照（默认 method.json + METHOD-REPORT.md + history.jsonl；--out 只改 JSON 路径）。
- --readonly（v0.3）：零写入只读评估，不写 method.json / METHOD-REPORT.md / history.jsonl；--json 输出含 "readonly": true，human 报告照常打印。用于只读观察被接入项目（如 xiangqi/stardust 的 verifiedBy 回填），不修改目标仓库。

### 3.9 doctor / init / adopt / upgrade

见 lib/scaffold/*.mjs 与 ADR-0002。要点：
- doctor：只读，findings（error/warn/info）+ 建议动作 + exit 1 当有 error。v0.3 起对适配器 hints 输出建议：game/app 项目缺少可用 acceptance kind、缺 CONTRACT/ART-BIBLE/PROVENANCE 等材料与制作证据时给 info/warn 与修复命令（material/production hints 可发现）。
- init：--kind <generic|game|app|lib|research> --name <name> --dir <dir> [--git-init] [--force] [--json]；复制 templates/<kind>/** 与公共骨架、vendor kit、写 project/config.json、生成 HANDOFF、打印下一步。v0.3 起同时写 .metaf/base/ 快照。
- adopt：--dir <existing> [--kind] [--name] [--force] [--json]；只补缺失，不覆盖；AGENTS 追加约束块（已有标记块则跳过）；package.json 存在时补 metaf:* 脚本；vendor kit；打印变化清单。v0.3 起同时写 .metaf/base/ 快照（--force 以当前 kit 为基线重建）。
- upgrade：见 ADR-0002；--check 只报告版本/漂移 exit 0（有漂移 warning）；--dry-run 列文件；--force 覆盖本地修改；升级后写 .metaf/manifest.json。v0.3 起对「本地修改 + 上游更新」做文本行级三方合并（base 来自 .metaf/base/）：非冲突自动合并（action=merge），冲突保留本地并把上游候选写到 .metaf/conflicts/<相对路径>（action=conflict）；无 base 的旧项目退回 v0.2 行为。--check/--dry-run 的 JSON 增加 merge/conflict 计数与明细。

## 4. vendored kit 模式

- 目标仓库结构：metaf/bin/metaf.mjs + metaf/lib/**（完整 kit）+ metaf/templates/**（供 vendored 环境 adopt/init 使用）+ .metaf/config.json + .metaf/manifest.json。
- .metaf/config.json：{schemaVersion:1, kitVersion, installedAt, sourcePath, template, manifestVersion:1}。
- .metaf/manifest.json：{schemaVersion:1, files:{"相对路径":"sha256"}}，用于 upgrade 检测本地修改；v0.3 起三方合并成功的文件记合并后内容 sha256（最后写入基线），冲突保留仍记上游期望 sha256。
- .metaf/base/<相对路径>：上游 kit 内容快照（三方合并 base，见 FORMATS §14）；.metaf/conflicts/<相对路径>：合并冲突时的上游候选（不覆盖本地）。
- 目标仓库 package.json scripts（若存在）：metaf/metaf:status/metaf:handoff/metaf:retro/metaf:task/metaf:feedback/metaf:check/metaf:lab/metaf:metrics/metaf:doctor。
- vendored 运行方式：node metaf/bin/metaf.mjs ...；lib 内部相对 import，不能依赖仓库根之外的文件。

## 5. 自举脚本（本仓库）

- npm run metaf:status / metaf:handoff / metaf:retro / metaf:task / metaf:feedback / metaf:check / metaf:lab / metaf:metrics / metaf:doctor
- npm test（node --test test/*.test.js）、npm run check（scripts/check.mjs：文档链接/技能结构/示例）。

## 6. 输出与错误规范

- 校验错误必须给出修复建议：错误信息末尾附「（修复：...）」。
- 未知命令：exit 2，打印命令列表。
- 非仓库目录：exit 2「当前目录不是 MetaForge 项目（缺少 project/config.json）；新项目请用 metaf init，已有项目请用 metaf adopt」；init/version/help 除外。

## 7. ctx 字段（loadRepo 返回）

    {
      root, cwd, json, quiet,
      config, state, debt, pkg, metafConfig, labConfig,
      adapter: {name, label, requiredProjectFiles, checks, acceptanceHints, templates, experience},
      git: {isRepo, head, branch, dirty, status, lastCommits(n)},
      paths: {project, journal, decisions, tasks, retro, feedback, metrics, contracts, experience, metricsTop,
              handoffMd, handoffJson, configFile, stateFile, debtFile, metafConfigFile, labConfigFile},
      kit: {version, root, vendored:boolean},
      writeJson, writeText, readJson, readText  // 便捷函数（来自 lib/core/util.mjs）
    }

- 所有模块只通过 ctx 拿路径与数据；不要自行 process.cwd()。
- ctx.git.lastCommits(n) 返回 [{hash, subject, date}]。
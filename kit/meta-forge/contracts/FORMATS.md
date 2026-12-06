# JSON / 文件格式契约（冻结 v1）

本文件是 MetaForge 全部持久化格式的单一真相源。实现校验器在 lib/core/schema.mjs；任何字段变更先改本文与校验器，再改读写代码。

## 1. 总则

- 所有 JSON 文件为 UTF-8、2 空格缩进、结尾换行；字段顺序不保证。
- 每个顶层对象必须有 schemaVersion: 1。
- 新增字段一律可选（旧文件必须仍能通过校验）；删除/改名字段属于 major 变更。
- 时间：ISO 8601 带时区（如 2026-12-03T17:30:00+08:00）或 UTC Z；generatedAt/createdAt/updatedAt 必须可解析。
- 日期目录/ID 用本地日期 YYYY-MM-DD / YYYYMMDD（Asia/Shanghai 环境）。
- 未知字段：保留（读入后写回不丢），校验只 warning。

## 2. 与 game-forge LAB_OS v1 的兼容矩阵

| 文件 | LAB_OS v1 | MetaForge v1 差异 |
| --- | --- | --- |
| project/config.json | name/kind/toolkit/keyFiles/handoff/health/lab | 全部保留；新增可选 adapter/acceptance/metrics；kind 扩展 app/lib/research/generic |
| project/state.json | phase/goals/nextActions/constraints/knownRisks/owner | 新增可选 evidence[]/nextSessionPrompt |
| project/debt.json | items[id/title/severity/area/owner/since/planned/note] | 不变 |
| project/tasks/<id>.json | 任务卡 | 新增可选 relatedFeedback[] |
| project/retro/<id>.json | retro | 新增可选 relatedFeedback[]；friction tag 枚举扩展 |
| project/feedback/<id>.json | 无 | 新增（FORMATS §9） |
| project/metrics/health.json | generatedAt/gitHead/ok/checks/snapshots/build | 不变；checks 可含任意检查 |
| HANDOFF.md/json | 10 节 | §0 支持 nextSessionPrompt；§4 可含开放反馈；§6 可含 evidence；HANDOFF.json 新增可选 evidence/nextSessionPrompt |
| lab.config.json | {schemaVersion,games:[{name,path}]} | 兼容读取；MetafForge 用 metaf.config.json 的 projects[]（可含 adapter/toolkit/experience） |

## 3. 枚举

- kinds：game | app | lib | research | toolbox | toolkit | generic | qianxing（兼容旧值；本仓库 kind=toolkit）
- adapters：generic | game | app | lib | research | toolkit | qianxing（缺省由 kind 推断：game→game，qianxing→qianxing，toolkit→toolkit，其余→generic）
- goals.status：active | done | paused
- tasks.status：open | claimed | done | blocked
- feedback.status：open | triaged | planned | fixed | wontfix | duplicate
- feedback.source：player | user | test | telemetry | support | team
- feedback.channel：session | voice | chat | export | issue | review
- severity（feedback/goals）：low | med | high
- debt.severity：P0 | P1 | P2 | P3
- friction tags：context | api | perf | docs | tooling | content | team | product | ux | balance | data | liveops | perception | growth
- friction severity：low | med | high
- 任务/复盘 ID：T-YYYYMMDD-NN / R-YYYYMMDD-NN / F-YYYYMMDD-NN；NN 两位、按天递增、不复用。

## 4. project/config.json

    {
      "schemaVersion": 1,
      "name": "xiangqi-master",
      "kind": "game",
      "adapter": "game",
      "toolkit": "game-forge",
      "keyFiles": [{ "path": "src/main.js", "role": "浏览器入口" }],
      "handoff": { "maxLines": 160, "journalTail": 2, "nextActions": 6, "includeRetro": true },
      "health": { "test": "npm test", "verify": "npm run verify" },
      "lab": { "toolkitPath": "../game-forge", "experienceDir": "experience", "shareRetro": true },
      "acceptance": [{ "id": "snapshot", "cmd": "npm run snapshot", "kind": "screenshot", "artifact": "shots/contact.png" }]
    }

- 必填：schemaVersion、name、kind、keyFiles[]（可为空数组）、handoff（缺省对象可空）、health（对象可空）。
- adapter 未填时按 kind 推断；toolkit 可为 null。
- acceptance.kind：test | verify | screenshot | data | perf | manual | validation（validation=玩家/用户体验验收，可选；旧项目无需迁移，见 §12 validation-evidence）。
- 可选 assetProvenance：素材来源清单路径，缺省 project/assets/PROVENANCE.json；存在 assets/ / assetkit/ / artkit/ 玩家可见素材目录时 validation-evidence 要求登记。PROVENANCE.json 推荐字段：{ sourceType: original-work|ai-generated|commissioned|procedural-placeholder, license, model, prompt, delivered, updatedAt }。
- 校验：name 非空；kind 合法；keyFiles 每项 path 非空且字符串；handoff.maxLines 数值 40-400；health 值为字符串。

## 5. project/state.json

    {
      "schemaVersion": 1,
      "updatedAt": "2026-12-03T09:00:00+08:00",
      "phase": "v0.1 启动",
      "goals": [{ "id": "G1", "title": "...", "status": "active", "priority": 1 }],
      "nextActions": ["1. ..."],
      "constraints": ["..."],
      "knownRisks": ["..."],
      "evidence": [{ "path": "/sdcard/Download/data.json", "note": "玩家导出（只读）", "readable": true }],
      "nextSessionPrompt": "读 HANDOFF.md 和 AGENTS.md，运行 npm run metaf:status；从 §2 继续。",
      "owner": { "lead": "lead", "teammates": [] }
    }

- 必填：schemaVersion、updatedAt、phase、goals[]、nextActions[]；constraints/knownRisks/owner 可选。
- evidence[]：≤8 条；path 非空；readable 可选 boolean。
- nextSessionPrompt：字符串，≤3 行。

## 6. project/debt.json 与 retro

debt：{schemaVersion, items:[{id:"D-001", title, severity:"P0|P1|P2|P3", area, owner|null, since, planned, note}]}。

    {
      "schemaVersion": 1, "id": "R-20261203-01", "project": "xiangqi-master",
      "generatedAt": "...", "gitHead": "abc1234",
      "range": { "from": "abc1234", "to": "HEAD" }, "commits": 5,
      "summary": "一句话",
      "completed": ["..."],
      "frictions": [{ "tag": "tooling", "detail": "...", "severity": "med" }],
      "decisions": ["ADR-0001"],
      "metrics": { "test": "108/108" },
      "next": ["..."],
      "relatedFeedback": ["F-20261203-01"]
    }

- 必填：schemaVersion/id/project/generatedAt/gitHead/range/commits/summary/completed[]/frictions[]/decisions[]/metrics/next[]。
- frictions[].tag 必须在 §3 friction tags 内；severity 合法。

## 7. project/tasks/<id>.json

    { "schemaVersion": 1, "id": "T-20261203-01", "title": "...", "role": "engine-dev",
      "goal": "...", "status": "open", "owner": null,
      "scope": ["engine/**"], "acceptance": ["..."], "depends": [],
      "branch": "feat/...", "worktree": "/root/workspace/worktrees/...",
      "createdAt": "...", "updatedAt": "...", "result": null,
      "relatedFeedback": ["F-20261203-01"] }

- 必填：schemaVersion/id/title/goal/status/scope[]/acceptance[]/createdAt/updatedAt。
- claim 后必须有 owner；done 后 result 可为字符串/null。

## 8. project/feedback/<id>.json

    { "schemaVersion": 1, "id": "F-20261203-01", "project": "xiangqi-master",
      "createdAt": "...", "source": "player", "channel": "session",
      "verbatim": "玩家原话（可脱敏）", "summary": "一句话问题",
      "tags": ["ux", "perception"], "severity": "high", "status": "open",
      "relatedTasks": [], "relatedRetros": [],
      "evidence": [{ "path": "...", "note": "..." }],
      "resolution": null,
      "fingerprint": "一句话问题#ux" }

- 必填：schemaVersion/id/project/createdAt/source/summary/tags[]（≥1）/severity/status/fingerprint。
- verbatim：字符串，默认取 summary；evidence[]≤8。
- status=fixed|wontfix 时 resolution 必须是 {summary 非空, commit?, verifiedBy?, at?}。
- tags 必须在 §3 feedback tags（ux|perception|balance|data|liveops|perf|content|ai|team|tooling|docs|api|context|other）内。
- fingerprint = 归一化 summary（去空白/标点/小写）+ "#" + 首个 tag。

## 9. project/metrics/health.json

    { "schemaVersion": 1, "generatedAt": "...", "gitHead": "abc1234", "ok": true,
      "checks": { "test": { "ok": true, "detail": "108/108" } },
      "snapshots": { "count": 17, "contact": "shots/contact.png" },
      "build": { "files": 54, "bytes": 1660000 } }

- 兼容 LAB_OS v1；checks 内每个值至少 {ok:boolean, detail?:string}。

## 10. HANDOFF.md 规格

固定 10 节标题（精确字符串，顺序固定）：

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

- 总行数 ≤ config.handoff.maxLines（默认 160）。
- §0：可直接粘给新会话的引导语（≤12 行）；state.nextSessionPrompt 存在时用其原文。
- §2：goals（≤8）+ nextActions（≤6）。§3：最近 journalTail 篇，每篇 ≤8 行。§4：开放 P0/P1 债务 ≤6 + 开放反馈 high/med ≤3。§5：ADR 列表（≤6）。§6：health + 证据（state.evidence ≤4 行）。§7：keyFiles ≤12。§8：AGENTS 约束块摘要。§9：git head/branch/dirty、versions、generatedAt、lines、tokenEstimate。
- 禁止 TBD/TODO/占位符（校验器扫描）。
- HANDOFF.json：{schemaVersion, project, kind, generatedAt, git:{head,branch,dirty,lastCommits}, phase, goals, nextActions, risks, journal[], decisions[], debt[], tasks[], feedback[], health, versions, keyFiles, constraints, evidence[], nextSessionPrompt, stats{lines,tokenEstimate}}。

## 11. 任务上下文包（pack）≤120 行

    # TASK <id> · <title>
    ## 目标 / 角色 / 写域 / 依赖
    ## 约束（AGENTS.md 标记块原文，≤25 行）
    ## 验收标准
    ## 反馈上下文（关联 feedback 的 verbatim/summary，≤15 行）
    ## 接手摘要（HANDOFF §1-§2，≤15 行）
    ## 文件大纲（scope 内每文件 1 行，≤20 文件）
    ## 契约摘要（config.keyFiles 与 docs 链接）
    ## 验证命令（config.health）
    ## 报告格式
    ## 生成信息（id/generatedAt/token 估算）

## 12. 检查结果格式（check --json）

    { "ok": true,
      "errors":   [{ "path": "project/state.json", "message": "..." }],
      "warnings": [{ "path": "...", "message": "..." }],
      "checks":   [{ "id": "schema-state", "ok": true, "severity": "error|warning", "detail": "..." }] }

- 检查 id 约定：schema-<file>、handoff-structure、handoff-freshness、keyfiles、agents-block、feedback-refs、health-drift、kit-drift、adapter-required、acceptance-cmds、validation-evidence、kickoff-evidence、qianxing-host、qianxing-kit、qianxing-task、experience-records、api-snapshot、budgets。
- qianxing-host / qianxing-kit / qianxing-task（warning）：仅 adapter=qianxing 生效，其余项目 detail 标注「不适用」。规则见 §19 与 adapters/qianxing/ADAPTER.md §5：宿主未配置/不存在只 warning，hostRoot 指错目录（目录在但无宿主 CLI）才 error。
- validation-evidence（warning）：adapter/kind 为 game|app，或存在 source=player|user 反馈时 — 规则 A：acceptance 必须含 kind=validation；规则 B（honesty）：存在 source=player|user 且 severity=high 且 status=open|triaged|planned 的反馈、同时 health.ok=true（或 health 缺失且前序检查无 error）时告警「验收假阳性风险」，不得宣称 ok；规则 C：存在 assets/ / assetkit/ / artkit/ 但缺 PROVENANCE.json 时告警素材来源未登记。

## 13. metaf.config.json（经验聚合登记，兼容 lab.config.json）

    { "schemaVersion": 1,
      "projects": [
        { "name": "game-forge", "path": "../game-forge", "adapter": "toolkit", "toolkit": "game-forge" },
        { "name": "xiangqi-master", "path": "../xiangqi-master", "adapter": "game", "toolkit": "game-forge" },
        { "name": "stardust-survivors", "path": "../stardust-survivors", "adapter": "game", "toolkit": "game-forge" }
      ],
      "experience": { "dir": "experience" } }

- 兼容读取 lab.config.json：{schemaVersion, games:[{name,path}]}（按 adapter 推断）。
- 项目不存在时：warning 跳过，不失败。

## 14. .metaf/（vendored kit 元数据）

.metaf/config.json：{schemaVersion:1, kitVersion:"0.1.0", installedAt, sourcePath, template, manifestVersion:1}。
.metaf/manifest.json：{schemaVersion:1, files:{"metaf/bin/metaf.mjs":"sha256hex", ...}}。

## 15. experience/ 与 metrics/ 生成物

- experience/records/<project>/<retro-id>.json：retro 原样副本（不修改）。
- experience/records/<project>/feedback/<fb-id>.json：feedback 原样副本。
- experience/REPORT.md：生成物，含：项目矩阵（阶段/健康/工具版本/retro 数）、摩擦聚合（tag×severity、跨项目复现）、反馈闭环（open/fixed、tag 矩阵、未闭环 high）、RFC 候选（复现 ≥2 的摩擦/反馈 tag）、方法结论与下一步。
- metrics/method.json：见 §16；metrics/METHOD-REPORT.md：人读报告（指标表 + 状态 + 建议动作）。

## 16. 元指标 JSON（metrics --json）

    { "schemaVersion": 1, "generatedAt": "...", "project": "meta-forge",
      "metrics": {
        "iterationVelocity": { "value": {"retros": 3, "avgCommits": 12.5, "avgSpanDays": 1.2, "daysSinceLastRetro": 0.3}, "status": "ok", "action": "..." },
        "reentryCost": { "value": {"handoffLines": 120, "tokenEstimate": 1500, "headDrift": false, "ageHours": 2}, "status": "ok", "action": "..." },
        "feedbackClosure": { "value": {"open": 2, "fixed": 5, "highOpen": 1, "medianCloseHours": 20}, "status": "warn", "action": "..." },
        "frictionRecurrence": { "value": {"top": [{"fingerprint":"tooling:测试抖动","count":3,"projects":["xiangqi-master"]}]}, "status": "warn", "action": "..." },
        "acceptanceCoverage": { "value": {"acceptanceEntries": 4, "healthChecks": 6, "passing": 5, "stale": false}, "status": "ok", "action": "..." },
        "methodDrift": { "value": {"thisKit":"0.1.0","projects":[{"name":"xiangqi-master","toolkit":"game-forge 0.2.0"}], "outdated": 0}, "status": "ok", "action": "..." },
        "teamThroughput": { "value": {"done": 3, "open": 1, "claimed": 2, "unowned": 0, "avgCloseHours": 6}, "status": "ok", "action": "..." }
      },
      "actions": ["1. ..."] }

- 每指标 status ∈ ok|warn|bad|unknown；value 必须可 JSON 序列化；action 一句话。

## 17. AGENTS.md 约束块

- 必须包含成对标记：<!-- forge:constraints:start --> 与 <!-- forge:constraints:end -->，中间为 Markdown 列表，≤25 行。
- 校验器提取该块用于任务上下文包与 HANDOFF §8。

## 18. 校验器 API（lib/core/schema.mjs）

    export const KINDS, ADAPTERS, SEVERITIES, FEEDBACK_STATUSES, ...
    export function validateConfig(config) -> Result
    export function validateState(state) -> Result
    export function validateDebt(debt) -> Result
    export function validateTask(task) -> Result
    export function validateRetro(retro) -> Result
    export function validateFeedback(feedback) -> Result
    export function validateHealth(health) -> Result
    export function validateMetafConfig(cfg) -> Result
    // Result = { ok:boolean, errors:[{path,message}], warnings:[{path,message}] }
    export function assertValid(label, result)  // 有 error 时抛 CliError（最多列 8 条）
    export function validateQianxingConfig(cfg, filePath?) -> Result   // 见 §19

## 19. qianxing.config.json（kind=qianxing 的宿主/套件配置）

    { "schemaVersion": 1,
      "name": "demo-qx",
      "hostRoot": "",
      "hostRootSource": "unset",
      "suiteKit": "forge-kit",
      "knowledgeSnapshot": {
        "hostCommit": "4b2e262d",
        "hostRepoHead": "93957ae5",
        "counts": { "capabilities": 272, "limits": 162, "nodes": 558, "uiControlClasses": 12,
                    "clientControls": 11, "luaRecipes": 18, "hostCommands": 40 }
      },
      "notes": "宿主路径二选一：hostRoot 或 QIANXING_HOST_ROOT/QIANXING_HOST" }

- 必填：schemaVersion、name、hostRoot（字符串，可为空）、hostRootSource、suiteKit。
- hostRoot：宿主仓库根目录；**空字符串 = 未配置（合法）**，此时 qianxing-host 给 warning 而不是 error。
- hostRootSource：unset | env | config — 谁提供了宿主路径（env 指 QIANXING_HOST_ROOT / QIANXING_HOST）。
- suiteKit：套件 kit 目录名（缺省 forge-kit，入口 forge-kit/bin/forge.mjs）。
- knowledgeSnapshot：init 时的知识索引快照（hostCommit/hostRepoHead + 各知识文件条数），**不是全量数据**；完整 JSON 随套件 kit 分发，条数以套件 JSON 为准。
- notes：可选字符串（人读说明）。
- 校验器：validateQianxingConfig（lib/core/schema.mjs）；宿主判据：<hostRoot>/bin/gsts.mjs 或 <hostRoot>/dist/src/cli/gsts.js 至少一个存在。
- 该文件是 adapter=qianxing 的 requiredProjectFiles（缺文件 → check error / doctor warning）。
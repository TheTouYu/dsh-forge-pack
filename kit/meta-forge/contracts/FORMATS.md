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

- kinds：game | app | lib | research | toolbox | toolkit | generic（兼容旧值；本仓库 kind=toolkit）
- adapters：generic | game | app | lib | research | toolkit（缺省由 kind 推断：game→game，toolkit→toolkit，其余→generic）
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
      "acceptance": [{ "id": "snapshot", "cmd": "npm run snapshot", "kind": "screenshot", "artifact": "shots/contact.png" }],
      "checks": { "feedback-evidence": "error", "adapter-hints": "error" },
      "efficiency": { "enabled": true, "windowDays": 7, "slowMs": 5000, "slowRatioWarn": 0.08, "slowRatioError": 0.15,
                      "p95WarnMs": 8000, "p95ErrorMs": 20000, "foregroundWarnMs": 60000, "foregroundErrorMs": 120000,
                      "repeatMinCount": 3, "minCalls": 20,
                      "budgets": [{ "cmd": "npm test", "budgetMs": 60000 }] }
    }

- 必填：schemaVersion、name、kind、keyFiles[]（可为空数组）、handoff（缺省对象可空）、health（对象可空）。
- adapter 未填时按 kind 推断；toolkit 可为 null。
- acceptance.kind：test | verify | screenshot | data | perf | manual | validation（validation=玩家/用户体验验收，可选；旧项目无需迁移，见 §12 validation-evidence）。
- 可选 checks：检查门禁覆盖 `{ "<checkId>": "error" | "off" }`（缺省空 = 保持检查默认 severity，旧项目无需迁移）。"error" 把该检查的 warning 升级为 error（项目自选硬门禁，如 feedback-evidence / adapter-hints / validation-evidence / kickoff-evidence）；"off" 跳过该检查（契约检查 schema-*、handoff-structure、keyfiles、agents-block、api-snapshot、budgets 不接受 off：配置被忽略并 warning，检查照常执行）。语义见 §12。
- 可选 efficiency（v0.4，opt-in）：工具调用效率遥测、阈值与默认命令预算（格式见 §19.4）。缺省不存在 = 不采集、不门禁（旧项目零迁移）；enabled=false 与缺省同效。启用后 `metaf eff ingest/report/plan` 产出的文件进入 metrics 第 9 指标与 check 的 tool-efficiency。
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
- resolution.verifiedBy（可选，但 source=player|user 且 status=fixed 时必填）：闭环证据，说明「怎么验证的」——测试命令/截图/真实数据/玩家复验路径；缺它不算闭环（metaf check 的 feedback-evidence 报 warning，见 §12）。evidence[] 是「问题证据」（玩家原话/截图/导出/真实数据来源），不等于验证证据，不能替代 verifiedBy。字段一律可选，旧文件仍合法。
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

- 检查 id 约定：schema-<file>、handoff-structure、handoff-freshness、keyfiles、agents-block、feedback-refs、feedback-evidence、health-drift、kit-drift、adapter-required、adapter-hints、acceptance-cmds、validation-evidence、kickoff-evidence、experience-records、api-snapshot、budgets、tool-efficiency。
- tool-efficiency（warning，v0.4，opt-in）：当 project/config.json 的 `efficiency.enabled=true` 时检查：① 报告 `project/efficiency/report.v1.json` 缺失/过期（超过 max(2×windowDays, 7 天)）→ warning，修复 `metaf eff ingest && metaf eff report`；② 报告 status=bad → warning（可被项目 checks 升级为 error）；③ plan 中 open finding 超过 10 天且无 feedbackId → warning，修复 `metaf eff plan --promote` 或登记 exceptions；④ config 声明 budgets 时 bench 缺失/过期/超预算 → warning。未启用时不出现在 checks[]（opt-in，零迁移）。
- adapter-hints（warning，v0.3）：按 `ctx.adapter.acceptanceHints` 中属于 `acceptance.kind` 枚举（test|verify|screenshot|data|perf|manual|validation）的部分检查 `config.acceptance` 的 kind 覆盖；adapter 数据可声明最小必填子集 `acceptanceRequired`（缺省 ['test']，game/app 为 ['validation','test']），必填子集缺失 → warning + 可执行建议（增加 acceptance 条目，或该条目 `note` 注明不适用）；非必填 hints 缺失只记入 check.detail（info 展示，不产生 warning）。`material` 不是 acceptance.kind，保留为领域维度提示：材料证据由 validation-evidence 规则 C（玩家可见素材 → 需 project/assets/PROVENANCE.json）与 doctor 的 ART-BIBLE/PRODUCTION-PLAN/GAME-BRIEF/QUALITY-BAR 提示负责，避免重复告警。
- 门禁覆盖（v0.3）：project/config.json 的 checks 映射在全部检查执行后生效——"error" 把该检查 warnings 升级为 errors（detail 保留、path 不改）；"off" 跳过该检查且不出现在 checks[]（契约检查除外，见 §4）。未配置时行为与 v0.2 完全一致；--strict 语义不变（仍有 warning 即 exit 1）。
- validation-evidence（warning）：adapter/kind 为 game|app，或存在 source=player|user 反馈时 — 规则 A：acceptance 必须含 kind=validation；规则 B（honesty）：存在 source=player|user 且 severity=high 且 status=open|triaged|planned 的反馈、同时 health.ok=true（或 health 缺失且前序检查无 error）时告警「验收假阳性风险」，不得宣称 ok；规则 C：存在 assets/ / assetkit/ / artkit/ 但缺 PROVENANCE.json 时告警素材来源未登记。
- feedback-evidence（warning）：存在 source=player|user 且 status=fixed 的反馈时，resolution.summary 与 resolution.verifiedBy 必须都非空；缺任一项则 warning 指向 project/feedback/<id>.json，建议回填（测试/截图/真实数据/玩家复验路径）或把 status 退回 triaged 重开。与 validation-evidence 互补：前者查「关闭时有没有可读验证」，后者查「验收矩阵是否覆盖玩家体验」。旧项目无需迁移。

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
.metaf/manifest.json：{schemaVersion:1, files:{"metaf/bin/metaf.mjs":"sha256hex", ...}}；sha256 是「最后写入基线」：普通更新/新增记上游内容，三方合并成功记合并后内容（下次据此识别合并后的本地改动），冲突保留记上游期望内容（下次继续提示本地修改）。
.metaf/base/<相对路径>：上游 kit 文件内容快照（与 metaf/ 同相对路径、去掉 metaf/ 前缀，如 .metaf/base/lib/core/util.mjs；仅受管文本文件）。init/adopt 首次写入，upgrade 每次成功后刷新；作为 upgrade 三方合并的 base（D-001）。
.metaf/conflicts/<相对路径>：三方合并冲突时写入的上游候选内容（本地文件不被覆盖），供人工合并；下次升级成功后清理/覆盖。旧项目无 .metaf/base/ 时 upgrade 退回整文件保留本地修改行为（v0.2 语义），跑 adopt --force 可把当前 kit 重建为基线。

## 15. experience/ 与 metrics/ 生成物

- experience/records/<project>/<retro-id>.json：retro 原样副本（不修改）。**允许附加同步来源字段** `sharedAt`/`toolkit`（L1 游戏套件 shareRetro 写入，见 game-forge lib/lab/retro.mjs）：它们只标同步时点与套件版本，不属于 retro 内容；比对内容时忽略这两个字段，原文永远以来源仓库 `project/retro/` 为准。
- experience/records/<project>/feedback/<fb-id>.json：feedback 原样副本（同上传来源字段规则）。
- experience/REPORT.md：生成物，含：项目矩阵（阶段/健康/工具版本/retro 数）、摩擦聚合（tag×severity、跨项目复现）、反馈闭环（open/fixed、tag 矩阵、未闭环 high）、RFC 候选（复现 ≥2 的摩擦/反馈 tag）、方法结论与下一步。
- metrics/method.json：见 §16；metrics/METHOD-REPORT.md：人读报告（指标表 + 状态 + 建议动作 + 与上次对比）；metrics/history.jsonl：趋势快照（默认追加，--no-history 关闭，格式见 §16）。

## 16. 元指标 JSON（metrics --json）

    { "schemaVersion": 1, "generatedAt": "...", "project": "meta-forge",
      "metrics": {
        "iterationVelocity": { "value": {"retros": 3, "avgCommits": 12.5, "avgSpanDays": 1.2, "daysSinceLastRetro": 0.3}, "status": "ok", "action": "..." },
        "reentryCost": { "value": {"handoffLines": 120, "tokenEstimate": 1500, "headDrift": false, "ageHours": 2, "reentryTokens": 5527, "breakdown": {"handoff": 1500, "agents": 835, "state": 1861}}, "status": "ok", "action": "..." },
        "feedbackClosure": { "value": {"open": 2, "fixed": 5, "highOpen": 1, "medianCloseHours": 20}, "status": "warn", "action": "..." },
        "frictionRecurrence": { "value": {"top": [{"fingerprint":"tooling:测试抖动","count":3,"projects":["xiangqi-master"]}]}, "status": "warn", "action": "..." },
        "acceptanceCoverage": { "value": {"acceptanceEntries": 4, "healthChecks": 6, "passing": 5, "stale": false}, "status": "ok", "action": "..." },
        "methodDrift": { "value": {"thisKit":"0.1.0","projects":[{"name":"xiangqi-master","toolkit":"game-forge 0.2.0"}], "outdated": 0}, "status": "ok", "action": "..." },
        "teamThroughput": { "value": {"done": 3, "open": 1, "claimed": 2, "unowned": 0, "avgCloseHours": 6}, "status": "ok", "action": "..." },
        "validationCoverage": { "value": {"playerClosed": 10, "withEvidence": 8, "coverage": 0.8, "highUnverified": 1, "falseGreenRate": 0.2}, "status": "warn", "action": "..." },
        "toolEfficiency": { "value": {"enabled": true, "calls": 327, "shellCalls": 327, "slowCalls": 48, "slowRatio": 0.147, "p50Ms": 528, "p95Ms": 15709, "slowTimeShare": 0.83, "foregroundLongCalls": 48, "backgroundedLongCalls": 2, "openFindings": 3, "windowDays": 7, "reportGeneratedAt": "..."}, "status": "warn", "action": "..." }
      },
      "actions": ["1. ...", "... 9 条（每指标一条；未启用 toolEfficiency 时为 9 条含 opt-in 动作）"] }

- 每指标 status ∈ ok|warn|bad|unknown；value 必须可 JSON 序列化；action 一句话。
- toolEfficiency（第 9 指标，v0.4，opt-in）：数据源 `project/efficiency/report.v1.json`；value 含 enabled/calls/shellCalls/slowCalls/slowRatio/p50Ms/p95Ms/slowTimeShare/foregroundLongCalls/backgroundedLongCalls/openFindings/windowDays/reportGeneratedAt；status 由报告 status 继承（报告缺失/过期/样本 < minCalls → unknown 或 warn，不猜）；action 指向 top finding 与复跑命令（`metaf eff ingest && metaf eff report`、`metaf eff plan --promote`）。未启用 efficiency 的项目输出 unknown + 「opt-in」动作，不视为失败。schemaVersion 保持 1：第 8 指标、history.jsonl 与 reentryCost 2.0 新字段都是约定扩展，旧指标快照/旧读取器不受影响（缺 validationCoverage 按 unknown 处理；旧 reentryCost 读取器忽略 reentryTokens/breakdown）。**v0.3.1 语义迁移注记**：reentryCost 的 status 判定由「HANDOFF token + headDrift/ageHours」改为「全量 token + HANDOFF 行数」；`headDrift`/`ageHours` 仍输出值但不再驱动 status（漂移/新鲜度由 check 的 handoff-freshness 负责），旧阈值 2500/4000 已替换为 8000/14000。字段结构兼容（新增可选），读数者若依赖旧 status 触发条件需按 [spec/08 §2.1](../spec/08-metrics.md) 更新。
- validationCoverage（第 8 指标，falseGreen 侧，RFC-20261205-01 P5）：只统计 source ∈ {player,user} 且 status ∉ {open,triaged,planned}（已关闭）的反馈；withEvidence = resolution.verifiedBy 非空（evidence[] 只是问题证据，不计入）；coverage = withEvidence / playerClosed；highUnverified = severity=high 且无 verifiedBy 的已关闭数；falseGreenRate = 1 - coverage（保留 3 位）。status：playerClosed=0 → unknown；coverage ≥0.9 且 highUnverified=0 → ok；coverage <0.9 或 highUnverified>0 → warn；coverage <0.6 或 highUnverified ≥2 → bad。动作必须可执行（回填 verifiedBy/重开反馈/通知项目）。
- reentryCost 2.0（v0.3.1 / ADR-0009，向后兼容扩展）：value 保留旧 4 字段 `handoffLines/tokenEstimate/headDrift/ageHours` 且语义不变；新增 `reentryTokens` = tokenEstimate(HANDOFF) + tokenEstimate(AGENTS.md) + tokenEstimate(project/state.json)，`breakdown` = `{handoff, agents, state}` 三分项（HANDOFF 分项取 HANDOFF.json.stats.tokenEstimate，与旧 tokenEstimate 同值；缺失/不可读文件对应分项为 `null`，按 unknown 处理，reentryTokens 只累加已知分项，status 至少 warn 并给补齐动作）。status：reentryTokens ≤8000 → ok；8000-14000 → warn；>14000 → bad；HANDOFF 行数超 config.handoff.maxLines → warn、超 1.2× → bad；无 HANDOFF → unknown。headDrift/ageHours 保留为值但不再驱动 status（漂移/新鲜度由 check 的 handoff-freshness 负责）。动作必须可执行并指向最大分项（AGENTS→docs/、state 大字段→project/metrics/health.json、重生成 HANDOFF），并给复验命令。阈值依据三项目实测见 [spec/08](../spec/08-metrics.md) §2.1。
- 趋势存储（RFC P5 / ADR-0003 D-002）：metrics 默认把本次快照追加到 metrics/history.jsonl（一行一个 JSON，保留最近 200 条滚动）：
      { "schemaVersion": 1, "generatedAt": "...", "project": "meta-forge",
        "statuses": { "<metric>": "ok|warn|bad|unknown", ... },
        "metrics": { "<metric>": { ...该指标 value... }, ... } }
  报告 metrics/METHOD-REPORT.md 增「## 与上次对比」（status 变化 + 关键值变化；无历史时显示「首次快照」）。--no-history 关闭历史读写（报告不做对比）。history 为生成物，允许被 .gitignore；读取时跳过无法解析的行；旧版快照行（reentryCost 无 reentryTokens/breakdown）仍可读，对比时缺失分项显示 `—`。
- --readonly（v0.3）：零写入只读评估（不写 method.json / METHOD-REPORT.md / history.jsonl），--json 输出含 "readonly": true；用于只读观察被接入项目（如 xiangqi/stardust 的 verifiedBy 回填），可与 --out/--no-history 同时出现（--readonly 优先，忽略写参数）；旧参数行为不变。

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
    export function validateEfficiencyReport(report) -> Result   // v0.4，FORMATS §19.2
    export function validateEfficiencyPlan(plan) -> Result       // v0.4，FORMATS §19.3
    // Result = { ok:boolean, errors:[{path,message}], warnings:[{path,message}] }
    export function assertValid(label, result)  // 有 error 时抛 CliError（最多列 8 条）

## 19. 工具调用效率（TCE，v0.4，opt-in）

> 实现：`lib/efficiency/`；命令契约：CLI §3.10；数据源与口径：spec/12-tool-efficiency.md、ADR-0010。所有文件只写 `project/efficiency/`；未启用 `config.efficiency` 的项目不产生这些文件。

### 19.1 遥测记录 calls.v1.jsonl（JSONL，一行一条；缓存，gitignore）

    {"schemaVersion":1,"id":"<sha1(sessionId:subCallId)>","source":"dsh-session|jsonl","session":"session-...",
     "project":"C:/abs/path","agent":null,"tool":"ops_bash","command":"npm test",
     "startedAt":1796300000000,"blockedMs":30000,"runtimeMs":30000,"mode":"foreground",
     "exit":0,"error":false,"outputBytes":1234,"jobKind":"bash","recordedAt":"2026-12-07T10:00:00+08:00"}

- `blockedMs`（必填，非负数字）：工具分派开始到结果返回模型的时间，即模型被阻塞的时间；`runtimeMs`（可选）：进程运行时长（shell job 才有）。
- `mode`：foreground | background | unknown。判定：runtimeMs ≥ slowMs 且 blockedMs < 2000 → background；runtimeMs ≥ slowMs 且 blockedMs ≥ slowMs → foreground；其余 unknown。generic JSONL 可直接给 mode。
- `startedAt`（必填，epoch ms）：窗口统计与排序依据。
- `command`（可选，≤4000 字符）：shell 命令原文；分析规则只对 shell 记录（tool=ops_bash|bash|pwsh 或 jobKind 为 bash|pwsh）做命令分类。
- `tool`（必填）：工具名；`id` 稳定标识，ingest 按 id 去重；`project` 为 session cwd 规范化绝对路径。
- generic JSONL 输入（`--source jsonl`）接受本格式，或最小别名 `{tool, cmd, ts, durationMs, exit}`（cmd→command、ts→startedAt、durationMs→blockedMs）；缺 id 时按记录内容 sha1 生成。非法行 warning 跳过，不中断。
- ingest 默认按 session 文件 size/mtime 增量并把该 session 旧记录整组替换；保留最近 `keepDays`（默认 30）天；写入顺序按 (startedAt,id) 排序，原子写（临时文件 + rename）。
- 非 shell 等待类工具（wait_agent/job_output 等）保留在记录里用于总览，但不计入 shell 慢调用率/分类（避免把协作等待误判为命令低效）。

### 19.2 报告 report.v1.json（聚合，可提交）

    { "schemaVersion": 1, "generatedAt": "2026-12-07T10:00:00+08:00", "project": "meta-forge",
      "source": "dsh-session", "window": { "days": 7, "from": 1796, "to": 1796, "sessions": 4, "calls": 327 },
      "budgets": { "slowMs": 5000, "slowRatioWarn": 0.08, "slowRatioError": 0.15, "p95WarnMs": 8000,
                   "p95ErrorMs": 20000, "foregroundWarnMs": 60000, "foregroundErrorMs": 120000,
                   "repeatMinCount": 3, "minCalls": 20 },
      "status": "ok|warn|bad|unknown",
      "summary": { "calls": 327, "shellCalls": 327, "nonShellCalls": 0, "blockedMs": 1482000,
                   "slowCalls": 48, "slowRatio": 0.147, "slowTimeShare": 0.83,
                   "p50Ms": 528, "p90Ms": 6000, "p95Ms": 15709, "p99Ms": 30000, "maxMs": 120000,
                   "foregroundLongCalls": 48, "backgroundedLongCalls": 2,
                   "errorCalls": 1, "errorRatio": 0.003, "sessions": 4,
                   "measurementCalls": 4, "measurementBlockedMs": 412000 },
      "measurement": { "calls": 4, "blockedMs": 412000, "share": 0.28,
                       "classes": [ { "code": "test-suite", "title": "完整测试/验收套件", "calls": 3, "blockedMs": 410000 } ] },
      "classes": [ { "code": "test-suite", "title": "完整测试/验收套件", "calls": 12, "blockedMs": 780000,
                     "workBlockedMs": 370000, "runtimeMs": 780000, "avgMs": 65000, "share": 0.53,
                     "estimateSavingsMs": 185000, "recommendation": "..." } ],
      "repeats": [ { "normalizedCommand": "npm test 2>&1 | tail -N", "sampleCommand": "npm test 2>&1 | tail -30",
                     "count": 12, "blockedMs": 780000, "slowCount": 12, "hint": "..." } ],
      "topSlow": [ { "id": "...", "at": "2026-12-07T09:00:00+08:00", "tool": "ops_bash", "mode": "foreground",
                     "measurement": false, "blockedMs": 120000, "runtimeMs": 120000, "class": "test-suite",
                     "command": "npm test", "session": "session-...", "project": "meta-forge" } ],
      "byTool": [ { "tool": "ops_bash", "calls": 327, "blockedMs": 1482000, "slowCalls": 48, "p95Ms": 15709 } ],
      "findings": [ { "code": "test-suite", "title": "...", "severity": "high|med|low", "calls": 12,
                      "blockedMs": 780000, "estimateSavingsMs": 312000, "evidence": ["..."],
                      "structuralFix": "...", "acceptance": "...", "ownerHint": "project|harness|agent" } ],
      "exceptions": [ { "pattern": "npm run verify", "reason": "...", "matchedCalls": 2, "matchedMs": 60000 } ],
      "basis": { "shellCalls": 320, "slowCalls": 48, "slowRatio": 0.15, "p95Ms": 15709,
                 "foregroundMaxMs": 120000, "measurementCalls": 4, "excludedCalls": 3 },
      "warnings": [] }

- `status`：shellCalls < minCalls → unknown；shellCalls>0 且（slowRatio > slowRatioError 或 p95Ms > p95ErrorMs 或存在 blockedMs > foregroundErrorMs 的前台调用）→ bad；否则任一 warn 阈值（slowRatio > slowRatioWarn / p95Ms > p95WarnMs / 存在 blockedMs > foregroundWarnMs 的前台调用）→ warn；否则 ok。exceptions 命中的记录仍计入 summary（透明），但不进入 findings/status 预算；报告 exceptions 段列出匹配量。
- `basis`（v0.4.1 additive，判定基数）：`{shellCalls, slowCalls, slowRatio, p95Ms, foregroundMaxMs, measurementCalls, excludedCalls}`，口径 = shell − exceptions − measurement；`statusOf` 与 `metaf check` 用 basis 判定，`summary` 保留全量透明。basis 缺失时回退 summary（旧报告向后兼容）。`excludedCalls` = 例外命中数，`measurementCalls` = 未被例外命中的测量命令数；三者满足 `basis.shellCalls = summary.shellCalls − excludedCalls − measurementCalls`。
- `measurement`（v0.4.1 additive，测量命令排除）：本项目效率工具自身的调用（`metaf eff ...`；按 `;` `&&` `||` `|` 换行切段后任一段以本项目效率工具开头即算，含 `node <路径>/bin/metaf.mjs eff ...`、`npx metaf eff ...`、`cd X && ...` 前缀）。summary 仍透明计入（`summary.measurementCalls/measurementBlockedMs`），单列 measurement 段（`calls/blockedMs/share` + 按类 `classes[]`，share = blockedMs / summary.blockedMs）；`classes[].workBlockedMs = blockedMs − exemptBlockedMs − measurementBlockedMs`，`estimateSavingsMs` 基于 workBlockedMs；`topSlow[].measurement` 标记；findings/repeats 只在 work shell（非例外、非测量）上计算；measurement share > 0.5 时 warnings 提示。instrument 不得观测自己：`metaf eff bench` 等测量调用不参与 status/findings。
- 复测（`metaf eff trend`）：分类 delta 必须用 raw（`current.classes[].blockedMs` vs `baseline.classes[].blockedMs`，baseline 旧口径无 measurement 排除）；`current.basis` 只作旁证，不得用 basis 对 baseline.summary 判改进；verdict 的 slowRatio 用 basis 慢调用率与 `config.efficiency.slowRatioWarn`（不硬编码），类判定只覆盖 baseline.findings 出现过的类。
- `estimateSavingsMs` 为方向性估算（系数见 spec/12 §3；基于 `classes[].workBlockedMs`，即已剔除例外与测量命令），不是实测承诺；`classes[].share` = blockedMs / summary.blockedMs（shell 部分）。
- `topSlow` ≤50 条；`repeats` 只收 count ≥ repeatMinCount 且 blockedMs ≥ slowMs 的家族，≤20 条；`findings` ≤20 条、按 estimateSavingsMs 降序；`warnings` 收集解析/样本问题。
- 报告写 `project/efficiency/report.v1.json` + `project/efficiency/REPORT.md`（人读，<!-- 生成物 --> 标注）。

### 19.3 修复计划 plan.v1.json（可提交）

    { "schemaVersion": 1, "generatedAt": "...", "project": "meta-forge",
      "items": [ { "id": "E-test-suite-1", "code": "test-suite", "severity": "high",
                   "title": "完整测试套件重复前台执行 12 次（780s）", "evidence": ["npm test ..."],
                   "structuralFix": "把该命令纳入 evidence 复用/定向选择；连续重复时改跑受影响子集", "acceptance": "7 天内该类阻塞时间下降 ≥50% 或登记例外",
                   "estimateSavingsMs": 312000, "kind": "reuse", "status": "open",
                   "feedbackId": null, "createdAt": "..." } ] }

- `kind`：background | scope | reuse | batch | tool-choice | budget | exceptions | rfc（对应 spec/12 §3 的修复配方）。
- `status`：open | linked（已关联 feedback/task）| closed。`--promote` 只为 open 且 severity ≥ med（或 --min-severity 指定）的项创建 feedback：summary=`工具效率: <title>`、source=telemetry、channel=session、tag=tooling、severity 映射（high→high 等），verbatim 含 top 证据与复跑命令；按 feedback fingerprint 去重；已有 feedback 的项写 feedbackId。
- plan 重新生成时必须保留已 linked/closed 项的历史 feedbackId（按 item id 合并），不得把已关闭项重开。

### 19.4 config.efficiency（project/config.json 可选字段）

    "efficiency": { "enabled": true, "windowDays": 7, "minCalls": 20, "keepDays": 30,
      "slowMs": 5000, "slowRatioWarn": 0.08, "slowRatioError": 0.15,
      "p95WarnMs": 8000, "p95ErrorMs": 20000,
      "foregroundWarnMs": 60000, "foregroundErrorMs": 120000, "repeatMinCount": 3,
      "budgets": [{ "cmd": "npm test", "budgetMs": 60000 }],
      "ignorePatterns": [] }

- 全部字段可选；缺省值即本机标定值（spec/12 §4）。`enabled` 缺省 false（opt-in）。
- `budgets`：默认/验收命令的耗时预算，bench.v1.json 对照并进入 check（缺失/过期/超预算 → warning）。
- `ignorePatterns`：等价于 exceptions 的简写（字符串数组，按子串匹配 command）；完整登记用 exceptions.json。
- 阈值只允许按项目实测调整并记 ADR/retro；禁止为变绿调高。

### 19.5 bench.v1.json 与 exceptions.json

    bench.v1.json: { "schemaVersion": 1, "generatedAt": "...", "gitHead": "...", "kitVersion": "0.4.0",
      "items": [{ "command": "npm test", "runs": 3, "warmup": 1, "samplesMs": [55000, 56000, 54000],
                  "medianMs": 55000, "p95Ms": 56000, "minMs": 54000, "maxMs": 56000,
                  "budgetMs": 60000, "ok": true }] }

    exceptions.json: { "schemaVersion": 1, "items": [
      { "pattern": "npm run verify", "reason": "必须真实执行的发布门禁；已确认无法用证据替代", "owner": "lead", "since": "2026-12-07" } ] }

- exceptions.pattern 支持子串或 `/regex/`；reason 必填（缺 reason 的条目在报告与 check 中 warning）；since 日期。
- bench 必须串行、空闲执行并注明环境；`--save` 合并同 command 条目。

### 19.6 state.v1.json（增量缓存，gitignore）

    {"schemaVersion":1,"updatedAt":"...","source":"dsh-session","includeAllProjects":false,
     "files":{"<projectKey>/<sessionDir>/session.v4.jsonl.zstd":{"size":163131,"mtimeMs":1796,"sessionId":"session-..."}},
     "lastRun":{"sessionsScanned":203,"sessionsChanged":1,"recordsTotal":25358,"elapsedMs":11070}}

- 生成物，不提交；损坏时自动重建（不阻塞命令）。

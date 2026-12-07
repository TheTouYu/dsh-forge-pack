# TCE v0.4.1 结构修复设计（接口契约 · Lead 定稿）

> 目标：把 v0.4 首轮 5 条 high finding 落成可验收的结构修复，并让「7 天后复测」变成一条命令。
> 依据：project/efficiency/REPORT.md（基线）、project/efficiency/plan.v1.json、spec/12、ADR-0010、T-20261207-07。
> 本文件由 Lead 定稿；实现方按此接口执行，偏离前先 send_message lead。

## 0. 基线（不可变证据）

- `project/efficiency/baseline.v1.json`：v0.4 首轮报告快照（generatedAt 2026-12-07T17:17:55，
  status=bad，slowRatio=10.4%，blockedMs=2311056，p95=11693ms，shell 713，慢 74）。
- 该文件是**旧口径**（无测量命令排除）；复测对比必须同口径，见 §2.3。

## 1. 测量命令排除（measurement exclusion）

### 1.1 判定
`lib/efficiency/rules.mjs` 新增导出：
- `MEASUREMENT_PATTERNS`：数组。
- `isMeasurementCommand(command)` → boolean。

口径：命令（按 `;` `&&` `||` `|` 换行 切段后）**任一段**以本项目效率工具开头即算测量命令：
- `metaf eff ...`
- `node bin/metaf.mjs eff ...`（允许绝对/相对路径前缀，如 `node /c/.../bin/metaf.mjs eff`、`cd X && node bin/metaf.mjs eff`）
- `npx metaf eff ...`
子命令覆盖：ingest/report/top/plan/advise/bench/check/trend/guide（新增的也算）。

必须**不**命中：`npm test`、`node --test test/eff-*.test.js`（测 eff 的测试仍属 test-suite）、
`grep ... bin/metaf.mjs`、`metaf status`（非 eff）。

### 1.2 报告口径（additive，向后兼容）
`analyzeWithContext` 产出的 report 新增/调整：
- `summary.measurementCalls`、`summary.measurementBlockedMs`（透明全量，summary 仍含测量调用）。
- `measurement`：`{ calls, blockedMs, share, classes: [{ code, title, calls, blockedMs }] }`（按 blockedMs 降序）。
- `classes[]` 新增 `workBlockedMs` = blockedMs − exemptBlockedMs − measurementBlockedMs；
  `estimateSavingsMs` 改为基于 workBlockedMs 计算（避免把测量动作算成可回收）。
- `topSlow[]` 新增 `measurement: boolean`（保留测量调用，透明可见，但标注）。
- `basis`：判定基数 = shell − exceptions − measurement；新增 `measurementCalls`、`excludedCalls`；
  `statusOf` 继续用 basis（不要改判定逻辑本身）。
- `findings` / `repeats`：只在 work shell（非例外、非测量）上计算。
- `warnings`：measurement share > 0.5 时加一条提示（文案自拟，中文）。
- REPORT.md：新增「测量命令（不计入判定基数）」段（calls/blocked/share + Top 3 命令，≥1 行即可）；
  最慢调用列表对 measurement 条目追加「· 测量命令」标记。

### 1.3 契约
- `contracts/FORMATS.md` §19.2：补 measurement / workBlockedMs / topSlow.measurement / basis 口径（additive）。
- `contracts/CLI.md` §3.10：同步 CLI 行。

## 2. 复测：`metaf eff trend`

### 2.1 命令
```
metaf eff trend [--baseline <file>] [--window <days>] [--json]
metaf eff report [--window <days>] [--json] [--no-write] [--save-baseline]
```
- `--save-baseline`：写 report 后，把该报告 JSON 复制为 `project/efficiency/baseline.v1.json`（只在显式指定时）。
- `trend`：读 `project/efficiency/report.v1.json`（当前）与 baseline（默认 `project/efficiency/baseline.v1.json`，
  `--baseline` 可指任意 report 形状 JSON）。缺失时 runtimeError，错误信息给修复命令。

### 2.2 输出（`--json`）
```json
{ "ok": true, "generatedAt": "...", "baseline": { "generatedAt": "...", "status": "bad", "slowRatio": 0.104, "p95Ms": 11693, "blockedMs": 2311056, "shellCalls": 713 },
  "current": { "generatedAt": "...", "status": "...", "slowRatio": 0.094, "p95Ms": 9000, "blockedMs": 1800000, "shellCalls": 640, "basis": { "slowRatio": 0.07, "p95Ms": 7000 } },
  "delta": { "slowRatioPp": -1.0, "slowRatioRatio": -0.096, "p95Ratio": -0.23, "blockedMsRatio": -0.22 },
  "classes": [ { "code": "test-suite", "baselineBlockedMs": 763000, "currentBlockedMs": 320000, "deltaRatio": -0.58, "targetReduction": 0.5, "ok": true } ],
  "verdict": { "slowRatioOk": true, "thresholds": { "slowRatioMax": 0.08 }, "failing": [] } }
```
人类输出：基线/当前两行 + 分类 delta 表 + verdict 行（✓/✗ 每项 + 未达标清单）。

### 2.3 同口径纪律（硬要求）
- 分类 delta 用 **raw**：`current.classes[].blockedMs` vs `baseline.classes[].blockedMs`（baseline 无 measurement 排除，必须同口径）。
- `current.basis` 只作旁证单独列出；**不得**用 basis 对 baseline.summary 判改进。
- verdict 主判据：`slowRatio ≤ 0.08`（config.efficiency.slowRatioWarn 同源，不硬编码）+ 每个基线 high finding 类达到
  `targetReduction`（`rules.mjs` CLASSES 新增 `targetReduction`：test-suite/file-dump/wait-poll/unbounded-scan/repeat-family 0.5；
  network-fetch 0.4；powershell 0.8；git-history 0.6；long-node-script/python-script/build-compile 0.4；server-foreground 0.85；
  other 0.3）。trend 只判 baseline 中出现过的类，不引入新类。
- 数据不足（窗口 calls < minCalls）时 `ok:false` + 说明，不猜。

## 3. 会话卫生卡：`metaf eff guide`

```
metaf eff guide [--json]
```
- 输出 12 类中最关键配方：每类一行 `code · title`，下一行「配方：structuralFix」，再一行「模板：<可复制命令>」。
- 人类输出 ≤ 50 行；high 优先（file-dump / test-suite / wait-poll / network-fetch / powershell 放最前）。
- `--json`：`{ ok:true, items:[{code,title,severityHint,structuralFix,template,acceptance,ownerHint,targetReduction}] }`。
- `rules.mjs` CLASSES 每类新增 `template`（字符串；DSH/ bash 可复制的具体写法）与 `targetReduction`。
  模板要求：file-dump → `grep -n "关键字" <file> | head -20` 后 `sed -n "A,Bp" <file>`（或 read 工具 offset/limit）；
  test-suite → `node --test test/<受影响文件>.js`，全量单次后台；wait-poll → 后台 + `job_output(wait:true)`；
  network-fetch → 落盘缓存（`tee`/时间戳）+ 大下载后台；powershell → bash/Node 等价；unbounded-scan → `rg -n -g '!node_modules' -g '!.git' -m 20`；
  git-history → `git log --oneline -n 20 -- <path>`；server-foreground → run_in_background + 日志确认就绪。

## 4. bench 减采样

- `metaf eff bench`：未显式给 `--runs`/`--warmup` 且命令分类 ∈ {test-suite, build-compile, network-fetch,
  server-foreground, python-script, long-node-script} 时，默认 runs=1、warmup=0；显式参数优先。
- 输出加一行：长任务类默认单次采样 + 建议后台执行（`ops_bash run_in_background` → `job_output(wait:true)`）
  + 测量命令已不计入判定基数（§1）。
- 预算超限判定逻辑不变。

## 5. 交付物与验收

A 段（代码）：§1–§4 + 契约 + 测试；`node --test test/eff-*.test.js` 全绿；`node bin/metaf.mjs check` 0 error。
B 段（文档）：spec/12 落地面（口径 + 落地清单 + 复测流程）、skill/meta-forge/SKILL.md 卫生卡（≤15 行）、
docs 证据（top 慢命令逐条复核表 + before/after bench 数字 + 复测命令与日期）。
Lead：集成、`npm test` 单次全量、check/metrics、baseline 复测演示、retro/journal/handoff、反馈与任务闭环。

约束：零新增依赖；错误信息中文；不动 game-forge LAB_OS v1 兼容面；新增字段一律可选。

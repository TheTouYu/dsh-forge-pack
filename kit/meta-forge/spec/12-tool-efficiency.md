# 12 · 工具调用效率（Tool Call Efficiency，TCE）

> 落地原则 3（可执行优于描述）与原则 7（元元优化）。一句话：**低效不是靠提醒改掉的，是把「采集→诊断→结构修复→门禁」做成默认路径后改掉的。**
> 上浮依据：v0.3.1 迭代环路效率专项（[ADR-0009](../project/decisions/ADR-0009-iteration-efficiency.md)）已证明结构性修复能把象棋单轮完整验收 464.9s→227.7s（[spec/07 §2.5/§6.5](07-acceptance.md)）；v0.4 把同一逻辑下沉到工具调用层。本机实测：203 个 DSH 会话 / 20 个项目 / 25,358 次工具分派中，17,127 次 shell 调用里有 1,367 次（8.0%）阻塞 ≥5s，却吃掉 83% 的 shell 阻塞时间（949.5m / 1,142m）；1,594 次长进程只有 230 次（14.4%）被正确后台化，86% 在前台阻塞。决策见 [ADR-0010](../project/decisions/ADR-0010-tool-call-efficiency.md)；文件格式见 [contracts/FORMATS.md §19](../contracts/FORMATS.md)；命令见 [contracts/CLI.md §3.10](../contracts/CLI.md)。
> v0.4.1（2026-12-07）：判定基数 `basis = shell − exceptions − measurement`（§2.4），复测用 `metaf eff trend` 同口径对比（§6.5），会话卫生卡 `metaf eff guide`（§3.1）。

## 1. 为什么提示词方案无效

「大模型跑 >5s 命令」不是知识问题，是**缺结构**问题：没有测量就不知道慢在哪，没有归属就没人修，没有门禁就修好又坏回去。v0.3.1 已经验证过同一逻辑——只喊「少跑重复测试」，数字不会动；把证据复用做成硬规则后，L2 单轮验收才从 464.9s 降到 227.7s。

| 缺哪一层 | 会退化成什么 | 具体表现 |
| --- | --- | --- |
| 采集 | 凭感觉 | 只能靠人盯着「这次好像卡了」；换会话即失忆 |
| 诊断 | 有数据无归因 | 报告变成 dashboard，没人知道该改哪条命令 |
| 结构性修复 | 提示词 | 提醒一次管一次，上下文覆盖后复发；无 owner、无验收 |
| 门禁与度量 | 一次性运动 | 修好的快路径没有回归保护，几轮迭代后慢慢回原样 |

判定一条效率改进是否成立：**能给出「命令 → 数字 → 归属 → 回归保护」四件事才算；只有一句「注意效率」不算。**

## 2. 口径（先统一测量，再谈优化）

### 2.1 两个时间：blockedMs 与 runtimeMs

| 字段 | 定义 | 用途 |
| --- | --- | --- |
| `blockedMs` | 工具分派开始 → 结果返回模型的时间，即**模型实际被阻塞**的时间 | 慢调用判定、窗口统计、排序、趋势 |
| `runtimeMs` | 进程/工具自身的运行时长（shell job 才有） | 判断是否该后台化（runtime ≥ slowMs 却仍在前台） |
| `mode` | foreground / background / unknown | 前台阻塞才计入慢调用率，后台 runtime 不计入 |

- **前台**：模型同步等待结果（blockedMs 随进程走）。**后台**：先返回 job id，模型继续干活，runtime 在后台继续；后台任务不阻塞模型，不是低效。
- `mode` 判定（FORMATS §19.1）：runtimeMs ≥ slowMs 且 blockedMs < 2000 → background；runtimeMs ≥ slowMs 且 blockedMs ≥ slowMs → foreground；其余 unknown。
- **慢调用** = shell 记录 且 mode=foreground 且 blockedMs ≥ slowMs。后台记录即使 runtime 很长也不进入慢调用统计；否则会把「正确的后台化」误判成低效。
- **非 shell 等待单列**：`wait_agent`/`job_output` 等等待类工具保留在记录里用于总览（`summary.nonShellCalls`），**不计入** shell 慢调用率/分类/阈值；协作等待是显式等待，不是命令低效。
- 记录格式、数据源（DSH session 或通用 JSONL）、去重与增量规则见 FORMATS §19.1；本规范只定义口径，不重复字段表。

### 2.2 窗口与样本

- **窗口**默认 7 天（`config.efficiency.windowDays`，报告 `window.days`）；窗口内按 `startedAt` 统计，报告给出 from/to/sessions/calls。
- 采集保留 `keepDays`（默认 30）天；按 session 文件 size/mtime 增量、按 session 整组替换，不做无脑全量重扫。
- **样本不足 → unknown**：`shellCalls < minCalls`（默认 20）时不出结论、不猜比率；无报告、报告过期且无法重算同样是 unknown。
- **过期**：报告 `generatedAt` 距今天超过 `max(2 × windowDays, 7d)` → 至少 warn（数据不再代表当前行为）。
- **例外**：`exceptions.json` 命中的记录仍计入 summary（透明），但不进入 findings/status/basis；报告 exceptions 段列出匹配量。
- **测量命令**：本项目效率工具自身（`metaf eff ...`）的调用是独立一类透明记录，不计入 basis/findings/trend 判定，定义见 §2.4。

### 2.3 计时环境

- 慢调用与 bench 数字必须**串行、空闲**采集：不与其他测试/截图/多 worker 并发；共享机器、CPU 争用、Windows/MSYS 环境都要在报告/bench 中标注。
- `metaf eff bench` 默认串行跑 3 次（warmup 1）；**长任务类**（test-suite/build-compile/network-fetch/server-foreground/python-script/long-node-script）未显式给 `--runs`/`--warmup` 时默认单次采样（§4.6）并提示后台执行；并发下的数字只作方向参考、不作门禁依据（[spec/07 §6.5](07-acceptance.md) 第 5 条：计时类必须串行）。
- 跨机器/跨负载的数字不可直接比较；趋势只看同机同口径。

### 2.4 判定基数（basis）与测量命令（measurement，v0.4.1）

**判定基数**：`basis = shell − exceptions − measurement`。报告 `basis` 字段固定为 `{shellCalls, slowCalls, slowRatio, p95Ms, foregroundMaxMs, measurementCalls, excludedCalls}`；`status` 与 findings 预算一律用 basis（旧报告没有 `basis` 时回退 `summary`，向后兼容）。`summary` 仍是全量透明口径（含例外与测量命令），用于总览与对账；**basis 是唯一判定口径**。三者满足恒等式 `basis.shellCalls = summary.shellCalls − excludedCalls − measurementCalls`（`excludedCalls` = 例外命中数，`measurementCalls` = 未被例外命中的测量命令数）；剔除顺序是**例外优先、测量其次**（显式登记优先于自动识别），避免同一条记录被双扣。

**measurement 定义**：本项目效率工具命令本身——命令按 `;` `&&` `||` `|` 换行切段后，**任一段**以 `metaf eff ...` / `node [任意路径]metaf.mjs eff ...` / `npx metaf eff ...` / `npm run metaf -- eff ...` 开头即算（实现：`lib/efficiency/rules.mjs` 的 `MEASUREMENT_PATTERNS` / `isMeasurementCommand`），覆盖 ingest/report/top/plan/advise/bench/check/trend/guide 及后续新增子命令。必须**不**命中：`npm test`、`node --test test/eff-*.test.js`（测 eff 的测试仍属 test-suite）、`grep ... bin/metaf.mjs`、`metaf status`（非 eff）。

**透明段（不隐藏任何记录）**：

- `summary` 追加 `measurementCalls` / `measurementBlockedMs`（键序见 FORMATS §19.2），全量口径不变。
- 报告新增 `measurement: { calls, blockedMs, share, classes: [{code,title,calls,blockedMs}] }`（按 blockedMs 降序）。
- `classes[].workBlockedMs = blockedMs − exemptBlockedMs − measurementBlockedMs`；`estimateSavingsMs` 改用 workBlockedMs 计算（不把测量动作算成可回收）；`findings` / `repeats` 只在 work shell（非例外、非测量）上计算。
- `topSlow[]` **保留**测量调用并加 `measurement: true` 标记（人读报告追加「· 测量命令」）；REPORT.md 单列「测量命令（不计入判定基数）」段（calls/blocked/share + Top 3 命令）。
- `measurement.share > 0.5` 时报告加 warning：仪器开销过大，先修测量方式（减采样/后台）再谈优化。

**为什么仪器不能观测自己**：v0.4 收尾时用 `metaf eff bench --runs 3 --warmup 1 -- npm test` 实测全量套件（warmup 1 + 3 次采样 = 4 次全量套件），得到 **206,657ms / 单次前台调用**；它被计入同一效率窗口，直接把 max、p95 与慢调用率一起推高——那是「测量动作」，不是「被测量对象的低效」。v0.4.1 用两处结构修复对应它：① 本节的 measurement 排除（判定基数、findings、repeats、trend 分类剔除测量调用）；② bench 减采样（§4.6：长任务类未显式给 `--runs`/`--warmup` 时默认 `runs=1, warmup=0`）。实测口径（2026-12-07 同 calls 数据 `metaf eff report --no-write --json`）：measurement 19 次 / 249,202ms（占 shell 阻塞 10.8%），basis 为 shell 694 / 慢 72 / slowRatio 10.4% / p95 11,693ms / foregroundMax 120,016ms，status 仍 bad（120,016ms > 120,000ms 的 error 阈值，来自真实 network-fetch 组合命令）——**排除只去掉仪器噪声，不为变绿买单**。

## 3. 四层机制（缺一层就退化为提示词）

| 层 | 命令/入口 | 产出 | 缺这层会怎样 |
| --- | --- | --- | --- |
| ① 采集 | `metaf eff ingest` | `project/efficiency/calls.v1.jsonl` + `state.v1.json`（缓存，gitignore） | 没有数据，只能凭感觉 |
| ② 诊断 | `metaf eff report` / `top` / `advise --cmd` | `report.v1.json` + `REPORT.md` + 单命令预检 | 有数据无归因，报告没人看 |
| ③ 结构性修复 | `metaf eff plan [--promote]` / `metaf eff guide`（会话卫生卡） | `plan.v1.json` + 落 `project/feedback/`（source=telemetry）+ 12 类可复制配方 | 只有提醒，无动作/无归属/无验收 |
| ④ 门禁与度量 | `metaf metrics` 第 9 指标 + `metaf check` 的 tool-efficiency + `metaf eff trend` + `config.efficiency` | 状态、阈值、7 天趋势、回归保护 | 修好一次，几轮后回原样 |

四层都是**文件与命令**，不是口头约定：每层都有可检查的输入输出（FORMATS §19），下一步只消费上一步的产物，不重算、不手写。

- 第 ③ 层是唯一真正改变行为的一层：每条 finding 必须绑定结构动作（§4.3）与可验收标准，禁止「注意效率」。
- 第 ④ 层是防止回退的一层：指标只读报告、门禁只读报告/计划/基准，不重跑命令；**没有第 ④ 层的 ③ 是一次性运动**。

### 3.1 落地清单（12 类配方 · 可复制模板 · 验收 · 归属，v0.4.1）

- **怎么拿**：`metaf eff guide`（人类输出 ≤50 行，high 优先：file-dump / test-suite / wait-poll / network-fetch / powershell 在最前）或 `metaf eff guide --json`（`items[]`：`code,title,severityHint,structuralFix,template,acceptance,ownerHint,targetReduction`，共 12 类）。**会话开头跑一次 guide，遇到 >5s 命令先查对应类**。
- **唯一事实源**：模板/验收/归属来自 `lib/efficiency/rules.mjs` 的 `CLASSES`（`template`/`acceptance`/`ownerHint`/`targetReduction`）；下表是人读镜像，改配方先改 rules.mjs，禁止两套手写。验收里的「登记例外」必须满足 §6.3 的窄 pattern + reason/owner/since，不得整类吞。

| 类（code · title） | 用后改变什么（一句话） | 可复制模板 | 验收（7 天） | 归属 |
| --- | --- | --- | --- | --- |
| powershell · PowerShell 包装 | 用 bash/Node 等价命令替代 pwsh 包装，省掉 PowerShell 启动与转义开销，命令可直接复跑 | `bash -lc "grep -rn 关键字 <dir> \| head -20"`（替代 `Get-ChildItem -Recurse`/`Select-String`；确需 pwsh 时加 `-NoProfile` 且只输出必要字段） | 调用次数下降 ≥80%，或登记例外 | agent |
| test-suite · 完整测试/验收套件 | 受影响子集先跑、全量一轮一次且放后台，重复执行与前台等待同时消失（本轮最大头） | `node --test test/<受影响文件>.test.js`（定向子集；全量单次 + 后台：`ops_bash run_in_background` → `job_output(wait:true)`） | 该类阻塞时间下降 ≥50%，或登记例外 | project |
| build-compile · 构建/编译 | 构建固定单次/增量并后台，产物哈希作证据，不再每次改动全量重建 | `npm run build`（单次执行；放后台：`ops_bash run_in_background` → `job_output(wait:true)`；产物哈希作证据） | 该类阻塞时间下降 ≥40%，或登记例外 | project |
| network-fetch · 网络抓取/下载 | 远端结果落盘缓存（时间戳/ETag）+ 大下载后台，重复拉取变成本地读取 | `curl -fsSL --max-time 30 <url> -o /tmp/<name>.json`（落盘带时间戳复用；大下载放后台：`run_in_background`） | 该类阻塞时间下降 ≥40%，或登记例外 | agent |
| git-history · Git 历史查询 | 输出加 `-n`/`--oneline`/`-U0`/路径过滤，整坨历史变成一段 | `git log --oneline -n 20 -- <path>`（或 `git diff --stat` / `git show <hash>:<file>`） | 该类阻塞时间下降 ≥60%，或登记例外 | agent |
| server-foreground · 前台常驻服务 | 服务启动即返回 job id，看日志/端口确认就绪即结束，不再占住模型 | `ops_bash run_in_background: npm run dev`（启动后看日志确认端口就绪即结束，禁止前台等退出） | 前台常驻命令为 0，或登记例外 | agent |
| wait-poll · 等待/轮询循环 | 后台 job + `job_output(wait:true)` 一次收口，取代 sleep/死循环轮询 | `ops_bash run_in_background: <长命令>` → `job_output({job_id, wait:true})`（一次收口替代 sleep/轮询） | 该类阻塞时间下降 ≥50%，或登记例外 | agent |
| unbounded-scan · 无界扫描 | 扫描限定目录/glob/深度/max-count，从全盘递归变成定向命中且结果落盘 | `rg -n -g '!node_modules' -g '!.git' -m 20 "关键字" lib/`（限定目录/glob/max-count） | 该类阻塞时间下降 ≥50%，或登记例外 | agent |
| file-dump · 文件整份输出 | 先 `grep -n` 定位再 `sed -n`/offset 读片段，模型不再吞整份文件（输出体积 −95% 量级） | `grep -n "关键字" <file> \| head -20` → `sed -n "A,Bp" <file>`（或 read 工具 offset/limit，单次 ≤200 行） | 该类阻塞时间下降 ≥50%，或登记例外 | agent |
| python-script · Python 脚本 | 长数据任务后台 + 结果落盘，前台不再等脚本跑完 | `ops_bash run_in_background: python3 tools/<task>.py > /tmp/<task>.log 2>&1` → `job_output(wait:true)`（结果落盘复用） | 该类阻塞时间下降 ≥40%，或登记例外 | agent |
| long-node-script · 长时 Node 脚本 | 长脚本固定后台化 + 进度/产物落盘，一次长跑拆成可复用证据步骤 | `ops_bash run_in_background: node scripts/<task>.mjs > /tmp/<task>.log 2>&1` → `job_output(wait:true)`（产物落盘复用） | 该类阻塞时间下降 ≥40%，或登记例外 | agent |
| other · 其他命令 | 逐条复核 top 慢命令：能后台的改后台、能收窄的改写，不能改的才登记例外（不是不管） | `metaf eff top --n 10`（逐条复核；无法优化的登记 `project/efficiency/exceptions.json`，reason/owner/since） | top 慢命令 7 天内完成逐条复核并登记结论 | agent |

> 模板里的 `\|` 是 Markdown 表格转义（实际命令是管道）；`<file>`/`<dir>`/`<path>` 替换为真实路径。`targetReduction` 是 §5.1/§6.5 的趋势判定目标；`severityHint` 由基线估算给出（high/med/low），只用于排序。

## 4. 分类表（12 个 code：11 个具体类 + other；重复家族单列 §4.5）

### 4.1 判定规则

- 只对 shell 记录分类（`tool` 为 ops_bash/bash/pwsh 或 `jobKind` 为 bash/pwsh）；非 shell 工具不分类。
- 先做确定性规则匹配（`rules.mjs` 的 `CLASSES[].patterns` 正则）；规则是启发式，`topSlow` 必须人工复核少量样本，避免把合法长任务误判成低效。命令归一化只用于重复家族识别（§4.5）：压缩空白、绝对路径→`<path>`、8 位以上十六进制→`H`、纯数字参数→`N`、超长引号参数→`<arg>`，**保留管道结构**（`npm test 2>&1 | tail -30` → `npm test 2>&1 | tail -N`）。
- 主类**互斥**：按 `rules.mjs` 的 `CLASSES` 数组顺序匹配（先命中先归类，顺序见 §4.2），同一命令只归一个类，都未命中 → `other`。重复命令家族**不是分类**：在报告 `repeats` 段独立检测（§4.5），finding code 用 `repeat-family`，与具体类不双计（类求和仍等于总阻塞）。
- 同一命令像两类时以规则数组里更靠前的类为准（如 `npm test 2>&1 | tail` 先命中 test-suite，不会落到 file-dump），`repeats` 段再给证据复用建议。
- 基线文档 §3 的实测分类正是「11 个具体类 + other」（[docs/TOOL-EFFICIENCY-BASELINE-2026-12-07.md](../docs/TOOL-EFFICIENCY-BASELINE-2026-12-07.md)）；重复家族在 §4 单列（996 个家族、333.4m、占 29%）。本规范沿用同一口径：repeat-family 是独立 finding，不进入 classes 表，避免与具体类重复计数。

### 4.2 分类表

> 判定特征列是 `lib/efficiency/rules.mjs` 中 `CLASSES[].patterns` 的摘要，**实际命中以规则模块为准**；下表按规则模块的匹配顺序排列（先命中先归类），code/title/kind/savingsFactor/ownerHint 与 `rules.mjs` 逐项对齐。每类的可复制模板（`template`）与复测目标（`targetReduction`）也在 `rules.mjs`：人读汇总见 §3.1，机读入口 `metaf eff guide --json`。

| 类（code） | 标题 | 判定特征（摘要） | 典型案例 | 修复配方（kind + 动作） | 系数 | owner |
| --- | --- | --- | --- | --- | --- | --- |
| powershell | PowerShell 包装 | `powershell`/`pwsh`/`.ps1`/`Get-*`/`Invoke-Expression` | `powershell -Command "..."` | `tool-choice`：替换为等价 bash/Node 命令（仓库约定 MSYS bash），保留可复跑 .sh/.mjs；确需时 -NoProfile 且限制输出 | 0.6 | agent |
| test-suite | 完整测试/验收套件 | npm/pnpm/yarn test、node --test、pytest/jest/vitest、go/cargo test、npm run verify | 同一轮反复全量 `npm test` | `reuse`：受影响子集/定向用例；同 suite 一轮只跑一次并复用 TAP/证据；全量放后台 | 0.5 | project |
| build-compile | 构建/编译 | npm run build、tsc、webpack/rollup/esbuild、cargo/go build、cmake/msbuild/gradle/mvn/make | 每次改动全量 build | `reuse`：增量构建/缓存；构建固定在验收流水线单次执行，产物哈希作证据 | 0.5 | project |
| network-fetch | 网络抓取/下载 | curl/wget、git clone/fetch/pull/push、Invoke-WebRequest/irm/iwr、aria2c/scp/rsync | 反复下载同一依赖/资源 | `tool-choice`：结果落盘/缓存（时间戳+ETag）供复用；大下载后台；超时与重试上限 | 0.4 | agent |
| git-history | Git 历史查询 | git log/show/diff/blame/reflog/rev-list/shortlog | `git log` 不带限制；blame 大文件 | `scope`：固定模板（`-n`/`--oneline`/`-U0`/路径过滤），按需分页 | 0.7 | agent |
| server-foreground | 前台常驻服务 | npm run dev/start/serve、vite、next dev、nodemon、http.server、uvicorn/gunicorn、flask run | dev server 前台等启动 | `background`：固定后台化——启动→日志确认端口就绪→结束，禁止前台等退出 | 0.85 | agent |
| wait-poll | 等待/轮询循环 | sleep/start-sleep/watch、while true/until、curl/wget 轮询 health/ready、for…do sleep | `while true; do sleep 2; done` | `background`：后台 job + 完成事件（`job_output(wait:true)` 一次收口）；确需轮询设短超时与退避 | 0.9 | agent |
| unbounded-scan | 无界扫描 | grep/rg、grep -r、find -name/-type/-path、Get-ChildItem -Recurse、dir /s、findstr /s、tree、ls -R、du -a | 仓库根递归 grep 整个盘 | `scope`：限定目录/glob/深度/max-count，结果落盘作证据 | 0.5 | agent |
| file-dump | 文件整份输出 | cat/type/head/tail/sed -n、Get-Content、more/less，以及 `\| head`/`\| tail` 管道 | `cat` 10MB 日志；打印整个大 JSON | `tool-choice`：先 `grep -n` 定位再 `sed -n`/head 切片，单次输出 ≤200 行 | 0.6 | agent |
| python-script | Python 脚本 | python/python3/py -3、*.py、pip install/download、uv run | `python -c ...`；长数据任务前台跑 | `scope`：脚本后台 + 结果落盘；重复数据任务固化为带参数的可复用脚本 | 0.4 | agent |
| long-node-script | 长时 Node 脚本 | node/tsx/ts-node/bun 开头的长脚本 | `node tools/snapshot.mjs` 前台跑 | `scope`：长脚本固定后台化 + 进度/产物落盘；拆成可复用的证据步骤 | 0.4 | agent |
| other | 其他命令 | 以上都不命中（未分类） | 自定义工具、无法归类的长任务 | `exceptions`：逐条复核 top 慢命令（能后台/收窄的就改），无法优化登记例外并写原因 | 0.2 | agent |

owner 含义：**agent** = 当前会话执行习惯（命令选择/范围/等待方式）；**项目** = 仓库脚本、构建与缓存策略（项目侧结构修复）；**harness** = 工具执行层能力（自动后台化/预检钩子），不归单次项目动作，走 §4.4 的 `rfc`。每类的 `acceptance` 目标由 rules.mjs 给出（如 PowerShell ≥80%、test-suite/扫描 ≥50%、server 前台为 0）。

### 4.3 估算系数（方向性，不是承诺）

- `estimateSavingsMs = round(该类/该 finding 的 **workBlockedMs** × 系数)`（workBlockedMs = blockedMs − 例外 − 测量命令，§2.4），用于**排序、预算与 finding 优先级**，不用于验收承诺；报告与计划里的该字段必须带 `estimate` 语义（FORMATS §19.2/§19.3），并在人读报告标注「方向性估算」。
- 系数含义：该类阻塞时间中，结构性修复方向上**可回收比例上限**，取值与 `rules.mjs` 的 `savingsFactor` 一致：wait-poll .9 / server-foreground .85（幂等后台化几乎全部可回收）、git-history .7 / powershell·file-dump .6、test-suite·build-compile·unbounded-scan .5、network-fetch·python-script·long-node-script .4、other .2（无法确定性修复，仅供排序）。重复家族（repeat-family）按 .5 估算，作用在家族累计 blockedMs 上（§4.5）。
- finding 的 severity 也由估算决定（方向性）：`estimateSavingsMs ≥ 60000` → high、`≥ 10000` → med、否则 low；`--promote` 默认只提 med 及以上，high 优先。
- 验收以 `metaf eff bench` 实测与 7 天趋势为准；估算值与实测不一致时，记录实测并修正配方，不改估算系数来「对齐」。

### 4.4 修复配方字典（plan.kind）

| kind | 含义 | 示例动作 | 验收标准写什么 |
| --- | --- | --- | --- |
| background | 后台优先 | 长任务 `run_in_background` + `job_output`；服务加端口探测 | 前台 >60s 调用数下降；该类前台次数下降 |
| scope | 范围收窄 | 限定路径/文件后缀/时间/条数 | 同类平均 blockedMs 下降 ≥50% |
| reuse | 证据复用 | 同 suite 一轮只跑一次；复用 test JSON/meta+sha256 | repeats 中该家族 count 下降；同类阻塞下降 |
| batch | 批处理 | 一条命令处理多目标；合并查询 | 调用次数下降且总阻塞下降 |
| tool-choice | 工具选择 | rg 替代无边界 grep；读区间替代 cat；bash 替代 powershell；wait 替代轮询 | 该类进入「消失/低频」或平均耗时下降 |
| budget | 默认命令预算 | `config.efficiency.budgets` + `bench --save` | bench 达标（median ≤ budget） |
| exceptions | 登记例外 | `exceptions.json` 写 reason/owner/since | 报告 exceptions 段可读；不进入 findings |
| rfc | 工具层缺口 | 需要 harness 插件/自动后台化等超出项目能力 | RFC 编号 + 决定（接受/否决/延后） |

规则：每个 finding **至少一个** kind；没有结构动作与验收标准的 finding 不允许 `--promote`。12 个类的配方只用到 `tool-choice`/`reuse`/`scope`/`background`/`exceptions`（与 `rules.mjs` 的 `kind` 一一对应）；`batch`/`budget`/`rfc` 是 finding/计划级动作：repeat-family 用 `reuse`（可加 `batch`）、默认命令预算用 `budget`、工具执行层缺口（自动后台化/预检钩子）用 `rfc`。

### 4.5 重复命令家族（repeat-family，独立 finding）

- **检测**：归一化命令（数字/十六进制/空白归一）后相同或高度相似、窗口内出现 ≥ `repeatMinCount`（默认 3）次且累计阻塞 ≥ `slowMs` 的家族，进入报告 `repeats` 段（≤20 条，按累计阻塞降序）。
- **不是分类**：repeat-family 不进入 `classes`，也不改变慢调用率的分母/分子，避免与具体类双计；它是独立 finding（code=`repeat-family`），plan item kind=`reuse`（可选 `batch`）。
- **修复配方**：证据复用（同一 suite 一轮只跑一次、复用上次产物与哈希）→ 批处理（一条命令覆盖多目标）；验收标准写「该家族 count/累计阻塞下降」，不是「提醒少跑」。
- **估算系数 .5**：`estimateSavingsMs = round(家族累计 blockedMs × 0.5)`，方向性，仅用于排序与预算。
- **owner**：agent（复用习惯）或项目（脚本/缓存策略）；确实必要的重复（如按周发布门禁）登记 exceptions，而不是让它长期占据 finding。

### 4.6 bench 减采样（v0.4.1，防仪器污染窗口）

- 长任务类命令（`REDUCED_SAMPLING_CLASSES`：test-suite / build-compile / network-fetch / server-foreground / python-script / long-node-script）在**未显式**给 `--runs`/`--warmup` 时默认 `runs=1, warmup=0`；显式参数优先（bench 的 `runs`/`warmup` 落盘字段照实记录，便于复跑核对）。
- 理由：`metaf eff bench -- npm test` 默认会是 4 次全量套件（warmup 1 + runs 3），本身就是一个 206,657ms 的前台慢调用（§2.4 反例）；减采样把测量成本压到单次，同时 measurement 排除保证它不进判定基数。
- 提示与纪律：长任务类建议 `ops_bash run_in_background` → `job_output(wait:true)` 收口；采样仍须串行空闲（§2.3），并发数字只作方向参考。
- 预算判定不变：bench median 只对照 `config.efficiency.budgets[].budgetMs`，看 median 不看单次 max；`--save` 按 command 合并条目。

## 5. 阈值与标定理由

| 参数 | 默认值 | 依据/说明 |
| --- | --- | --- |
| `windowDays` | 7 天 | 覆盖一个迭代周与至少一个完整验收周期；更长被趋势稀释，更短在小项目凑不够 minCalls |
| `keepDays` | 30 天 | 采集保留期，支持跨周对比；旧记录按 session 增量替换 |
| `slowMs` | 5000ms | 用户可感知的阻塞阈值；17,127 次 shell 中 13,083 次 <1s（平均 454ms），5s 是明确离群；一次 5s ≈ 11 次常见调用 |
| `minCalls` | 20 次 | 少于 20 次 shell 调用时分位数不稳定（单次调用可挪动 p95 几个点），报 unknown 不猜 |
| `repeatMinCount` | 3 次 | 2 次可能是一次任务内的必要重试；3 次起是流程习惯/缓存缺失信号 |
| `slowRatioWarn` / `slowRatioError` | 8% / 15% | 本机项目分布中位 8.8%、p75 14.7%：8% 低于中位，是「应改善」目标；15% 覆盖 p75，超过 p75 必须动作。meta-forge 自身首次实测 14.7%（48/327，24.7m）恰在 warn 上沿，是真实基线不是豁免 |
| `p95WarnMs` / `p95ErrorMs` | 8000ms / 20000ms | p95 看长尾：8s = slowMs + 3s 抖动余量；20s 意味着每 20 次调用就有一次长时间前台阻塞 |
| `foregroundWarnMs` / `foregroundErrorMs` | 60000ms / 120000ms | 单次前台 >60s 基本应后台化（warn）；>120s 是明显浪费（error 级信号）；合法长任务登记例外，不是禁止 |
| 报告过期 | `max(2×windowDays, 7d)` | 超过两倍窗口仍未重算，报告不再代表当前行为，至少 warn |
| 未闭环期限 | 10 天 | plan item 创建后 10 天仍 `open` 且未关联反馈（`feedbackId` 为空）→ `metaf check` 的 tool-efficiency warning（项目可升级为 error）；已 linked 的由 feedback 闭环负责 |

规则：

1. **禁止为变绿调阈值**：不得因为 report 红就放大 slowRatio/p95/前台阈值、缩小窗口、清空 calls.v1.jsonl 或把命令塞进 ignorePatterns；这三种都是数据造假，不是修复。
2. 阈值可由 `config.efficiency` 按项目实测覆盖（FORMATS §19.4），但调整必须记 ADR/retro 并同步本 spec；调整前后要给出分布对比，证明不是掩盖。
3. 例外与 ignore 只用于**合法长任务**（发布门禁、真实构建、训练、必须的前台交互），必须有 reason/owner/since；不能当低效黑洞。

### 5.1 复测判定（`metaf eff trend`，v0.4.1）

`trend` 读当前 `report.v1.json` 与基线（默认 `project/efficiency/baseline.v1.json`，`--baseline` 可指任意报告形状 JSON），按下列判据给 `verdict`：

| 判据 | 阈值 | 说明 |
| --- | --- | --- |
| 慢调用率 | `basis.slowRatio ≤ config.efficiency.slowRatioWarn`（默认 8%） | 只判 basis（§2.4）；样本不足（`basis.shellCalls < minCalls`）→ `ok:false` + 说明，不猜 |
| 分类收敛 | 每类 `current.classes[].blockedMs ≤ baseline.classes[].blockedMs × (1 − targetReduction)` | `targetReduction`（§3.1 / `rules.mjs`）：test-suite · file-dump · wait-poll · unbounded-scan · repeat-family 50%；network-fetch 40%；powershell 80%；git-history 60%；long-node-script · python-script · build-compile 40%；server-foreground 85%；other 30% |
| 判定范围 | 只判 `baseline.findings` 出现过的类 | 不引入新类，不因窗口波动把未修类判达标 |

**同口径纪律（硬要求）**：分类/总量 delta 用 **raw**（当前 `classes[].blockedMs` vs 基线 `classes[].blockedMs`）；`current.basis` 只作旁证单独列出；**绝不**拿 basis 对基线 summary 判改进。基线缺失/损坏 → 运行时错误，错误信息给 `metaf eff report --save-baseline` 修复命令。**覆盖前提**：以上阈值判定只在 `coverage.comparable=true` 时成立（`mode=rolling` 且两边跨度一致，或 `mode=same-window` 且覆盖一致）；`comparable=false/null` 时 `verdict` 数字只作读数（人类输出给 `⚠ 覆盖不可比/未知` 行，见 §6.5）。流程与到期日见 §6.5。

## 6. 闭环规则（finding → plan → promote → feedback → task/retro）

### 6.1 标准流程

1. `metaf eff ingest` → `metaf eff report`：得到 status、slowRatio、topSlow、repeats、findings。
2. `metaf eff plan`：把 findings 收敛成带 `kind + structuralFix + acceptance + estimateSavingsMs + ownerHint` 的 item（status=open）。
3. `metaf eff plan --promote`：只对 open 且 severity ≥ med 的项创建 feedback（`source=telemetry`、`channel=session`、`tag=tooling`、severity 映射），按 fingerprint 去重；item 记 `feedbackId`、status=linked。
4. feedback 进入现有任务/复盘闭环：`metaf task new/claim/close`、`metaf retro --friction "tooling: ..."`；完成后 item status=closed。
5. 下一个窗口重新 `ingest && report`，对比同类阻塞/重复家族/前台长调用是否下降；不降就重开并查原因，不重开已关闭项。

### 6.2 未闭环与 10 天规则

- plan item `createdAt` 起 **10 天**仍为 `open` 且 `feedbackId` 为空 → `metaf check` 的 tool-efficiency 检查 warning（不是 error；成熟项目可升级）；已 linked 的项由 feedback/task 闭环负责，不重复告警。
- 处理只有三种：完成 → close；合法 → exceptions（reason/owner/since）；不修 → `metaf feedback close --resolution wontfix` 并写理由。
- 不允许「重新生成 plan 把旧项丢掉」来清空未闭环：plan 重生成必须按 item id 保留 linked/closed 的历史 feedbackId，不得把已关闭项重开（FORMATS §19.3）。

### 6.3 例外（exceptions.json）

- 字段：`pattern`（子串或 `/regex/`）、`reason`（必填，写清为什么不能优化）、`owner`（必填）、`since`（日期）。
- `reason` 必填：缺失时 check 直接 warning（FORMATS §19.5）；`owner`/`since` 是登记纪律，缺失在报告/人工复核中补齐。例外命中量在报告 exceptions 段透明列出。
- 例外不是永久豁免：每次 retro 抽查一次；条件消失就删条目，让问题重新可见。

**例外政策（v0.4.1 决策）**：本轮**不**把 `npm test` 全量登记为例外——它是 test-suite 类的最大头（基线 762.6s、占 shell 阻塞 33%），登记例外会把它从 basis/findings/trend 判定中隐藏，等于把要修的问题移出分母（「例外黑洞」）。允许登记必须**同时满足**：

1. **合法长任务**：发布门禁、真实构建、训练、必须前台交互（如交互式登录授权）；
2. 已确认**无法**用后台化/收窄/缓存/证据复用消除，且前台等待是任务语义的一部分；
3. `pattern` 足够窄（子串或 `/regex/`，禁止 `npm test` 这类整类吞）、`reason` 写清为什么不能优化、`owner` 与 `since` 齐全；
4. 每次 retro 抽查，条件消失即删条目，让问题重新可见。

本轮 `project/efficiency/exceptions.json` 的 `items` 为空（决策与理由见 [docs/TCE-FIXES-EVIDENCE-2026-12-07.md](../docs/TCE-FIXES-EVIDENCE-2026-12-07.md) §5）。


### 6.4 指标与门禁接线

- **第 9 指标 `toolEfficiency`**（[spec/08 §2/§2.2](08-metrics.md)、FORMATS §16）：只读 `report.v1.json`，value 按 13 键固定顺序 `enabled,calls,shellCalls,slowCalls,slowRatio,p50Ms,p95Ms,slowTimeShare,foregroundLongCalls,backgroundedLongCalls,openFindings,windowDays,reportGeneratedAt`；未启用时 `enabled=false`、其余 null、status=unknown；启用后 status 继承报告（无报告/样本不足 → unknown，报告过期至少 warn，不猜）；未启用 opt-in 的项目输出 unknown + opt-in 动作，**不视为失败**。
- **`metaf check` 的 `tool-efficiency`**：读 report/plan/bench 与 config，输出 status + reasons；默认 warning，项目可用 `project/config.json` 的 `checks: {"tool-efficiency": "error"}` 升级为硬门禁；未启用 `config.efficiency` 的项目**不产生该检查项**（opt-in 零影响，checks[] 无此项、不告警）。判定：报告 bad → bad；报告缺失/过期、预算/bench/未闭环 finding/例外缺字段 → warning；样本不足 → info（unknown）；全部干净 → ok。配置了 `budgets` 但缺 `bench.v1.json` 或 bench 超过 7 天 → warning；bench 中位超预算 → warning。
- **`config.efficiency`**（FORMATS §19.4）：窗口/阈值/预算/ignorePatterns；全部可选，缺省即本机标定值，`enabled` 缺省 false（opt-in）。
- 三处判定必须一致：同一份 report 在 metric、check、REPORT.md 里不得给出不同 status；发现不一致先修实现，不各调各的阈值。

### 6.5 复测流程（7 天一条链路，v0.4.1）

**基线固化（只在新基线时做一次）**：基线是**不可变证据**。v0.4 首轮报告已固化为 `project/efficiency/baseline.v1.json`（generatedAt `2026-12-07T17:17:55`，status=bad，slowRatio=10.4%，blockedMs=2,311,056，shell 713）。只有出现**新的测量起点**（换数据源/口径或进入新阶段）时才重建基线：

    node bin/metaf.mjs eff report --save-baseline   # 显式固化；不加 --save-baseline 时 report 绝不覆盖基线

**7 天后（本轮到期日 2026-12-14）**：

    node bin/metaf.mjs eff ingest && node bin/metaf.mjs eff report   # 重新采集 + 出当前报告
    node bin/metaf.mjs eff trend                                     # 同口径趋势 + 判定（--json 机读）

- `trend` 输出 baseline/current/delta/classes/verdict；人类输出 = 基线/当前两行 + 分类 delta 表 + 判定行 + 未达标清单。
- **判定行**：`basis.slowRatio ≤ slowRatioWarn`（默认 8%）**且**基线 findings 出现过的类都达到 `targetReduction`（各类目标见 §5.1/§3.1）。
- **同口径纪律**：分类/总量对比一律 raw（当前 classes vs 基线 classes）；`current.basis` 只作旁证；**绝不**用 basis 对旧 summary 判「改进」（基线无 measurement 排除）。旧报告没有 `basis` 字段时 `trend`/`status` 回退 `summary`（向后兼容）。
- **覆盖可比性（v0.4.1 补丁，三态）**：同口径只固定「定义」（raw vs raw），**不固定「覆盖」**——baseline 与 current 的窗口关系不同，delta 的含义不同。`trend` 顶层输出 `coverage` 对象：`{mode, baselineSpanMs, currentSpanMs, overlapMs, overlapFraction, windowToDeltaMs, baselineShellCalls, currentShellCalls, shellCallsRatio, comparable, reasons}`；`overlapFraction = overlapMs / baselineSpanMs`，`mode` 三态：`unknown`（缺 `window.from/to`）/ `same-window`（`overlapFraction ≥ 0.5`，同时间窗重报）/ `rolling`（`overlapFraction < 0.5`，滚动复测）。
  - **unknown**：`comparable=null`，`reasons[]` 给「窗口信息缺失，无法判断覆盖可比性」；人类输出 `⚠ 覆盖可比性未知：…；delta 仅供参考`。
  - **跨度检查（两种可判模式都做）**：`|currentSpanMs − baselineSpanMs| ≤ baselineSpanMs × 5%` 才继续；不满足 → `comparable=false` + 「窗口跨度不同（基线 Xh vs 当前 Yh），先统一 --window」（例如一边 `--window 14`、一边 7 天）。
  - **rolling（正式复测形态）**：跨度一致即 `comparable=true`，**不再看 `shellCallsRatio`**——效率改善本来就会让调用量下降，调用量下降是**行为信号**不是覆盖噪声。人类输出给可比行：`覆盖：滚动复测（窗口不重叠 或 窗口重叠 X%，跨度一致 7d）· shell A→B（±X%，属行为信号）`。
  - **same-window（同时间窗重报）**：跨度一致后再看 `shellCallsRatio = (current.shellCalls − baseline.shellCalls) / baseline.shellCalls`，`|shellCallsRatio| > 20%` → `comparable=false` + 「同一时间窗重复报告但 shell 调用 A→B（±X%）覆盖不同，delta 不可当行为变化」；人类输出 `⚠ 覆盖不可比：…`。
  - 任何情况**不吞 failing、不改 `ok` 语义**：`delta`/`classes[].deltaRatio`/`verdict` 数字仍如实输出；不可比时只能当**读数**，**不得据此宣称改进或回归**。提示行插在「分类 delta」之前。
- **正确用法（Lead 2026-12-07 拍板）**：2026-12-14 用两个**完整且等长**的 7 天窗口做**滚动**复测（12-01~12-07 与 12-07~12-14，互不重叠）→ `mode=rolling`、跨度差 0% → `comparable=true`，delta 才是正式复测信号。**同时间窗重报**（当天先 report、后又 ingest 重报，如 17:17 vs 18:25，重叠约 99%）属 `same-window`，调用数变化 >20% 即不可比——先等下一个滚动窗口，不要拿同窗重报当复测。跨度不等（一边 `--window 14`）→ 不可比。最终一律以 `coverage.comparable` 实际输出为准。
- 实测（2026-12-07 17:17 基线 vs 18:25 报告）：`mode=same-window`（overlapFraction 0.993）、shell 713→976（+36.9% > 20%）→ `comparable=false`；test-suite raw +30.9%、long-node-script +210.9% 是覆盖噪声，不是回归。合成对照（相邻等长 7 天窗口，shell 713→500）：`mode=rolling`、`comparable=true`，人类输出「shell 713→500（-29.9%，属行为信号）」。
- **本轮窗口注记**：2026-12-07 报告窗口仍包含 TCE 自身开发期调用（探针脚本 18 次、bench 4 次 `npm test`、`sleep 40/45/50` 轮询等），所以 2026-12-14 复测时 status 预计仍为 bad 或 warn；判断修复是否生效看 trend 的分类 raw delta 与 basis.slowRatio，不要看 status 单值——但**前提是覆盖可比**（上一条）：第一次复测窗口仍含 12-07 开发调用，只要 comparable 不成立就把 delta 当读数。证据见 [docs/TCE-FIXES-EVIDENCE-2026-12-07.md](../docs/TCE-FIXES-EVIDENCE-2026-12-07.md)。
- 未达标处理：不重开已关闭项、不为变绿调阈值；按 `metaf eff plan`/`metaf eff guide` 的结构动作继续修，下一个 7 天窗口再测（§6.1 第 5 步、§6.2 十天线）。

## 7. 与其他文档的关系与采用清单

### 7.1 关系

- **[docs/TCE-FIXES-EVIDENCE-2026-12-07.md](../docs/TCE-FIXES-EVIDENCE-2026-12-07.md)**：v0.4.1 结构修复的实测证据（基线数字、top 慢命令逐条复核、before/after bench、2026-12-14 复测命令与判定行）。
- **[spec/07 §2.5/§6.5](07-acceptance.md)**：验收 profile（fast/full gate）与「一次执行、多处证据复用」是**项目侧的结构修复**；TCE 是它在工具调用层的**测量与门禁**——test-suite 类与重复家族变多说明证据复用没落地，bench 必须遵守 §6.5 的串行空闲。
- **[spec/08 §2/§2.2](08-metrics.md)**：第 9 指标 `toolEfficiency` 只消费 report，不重算命令、不写项目状态；unknown 语义与趋势规则沿用 spec/08。
- **[ADR-0009](../project/decisions/ADR-0009-iteration-efficiency.md)**：迭代环路效率（验证层）；TCE 是工具调用层的同构延伸——都是「测量 → 结构动作 → 门禁 → 趋势」，都禁止为数字变绿掩盖问题。区别：reentryCost 量上下文体积，toolEfficiency 量阻塞时间。
- **[ADR-0010](../project/decisions/ADR-0010-tool-call-efficiency.md)**：本规范的决策来源与实测基线；分类、阈值、opt-in、非目标以它为准，本 spec 只把「怎么做」写细。

### 7.2 采用清单（opt-in，逐步启用）

1. **确认数据源**：Node ≥24 且有 `~/.dsh/sessions` → 用默认 `--source auto`；否则准备任意 harness/CI 导出的 JSONL，用 `--source jsonl --in <file>`（Node<24 不支持 zstd，会明确报不可用，不静默跳过）。
2. **首次采集**：`node bin/metaf.mjs eff ingest`（冷启动 201 会话约 11s；后续热增量 <1s）；确认 `project/efficiency/calls.v1.jsonl` 与 `state.v1.json` 生成，calls/state 进 `.gitignore`。
3. **出报告**：`node bin/metaf.mjs eff report`，先看 status、slowRatio、topSlow、repeats；不确定的单条命令先用 `eff advise --cmd "<cmd>"` 预检。
4. **定结构动作**：`node bin/metaf.mjs eff plan`，逐条审 `structuralFix/acceptance/ownerHint`；>5s 长任务默认后台化，重复命令走证据复用。
5. **落反馈**：`node bin/metaf.mjs eff plan --promote` 把可行动项变成 feedback（source=telemetry），进任务/复盘闭环。
6. **配门禁**：`project/config.json` 写 `efficiency: {enabled: true, budgets: [...]}`；成熟项目把 `checks["tool-efficiency"]` 升为 `"error"`，新项目先保持默认 warning。
7. **登记例外**：合法长任务写 `project/efficiency/exceptions.json`（pattern/reason/owner/since），禁止用 ignorePatterns 一刀切。
8. **复测趋势**：7 天后 `metaf eff ingest && metaf eff report` → `metaf eff trend`（§6.5）；对比 `basis.slowRatio` 与基线 findings 类的 raw 下降，判定 slowRatio ≤8% 且各类按 `targetReduction` 达标；指标 `metaf metrics --json` 应出现 `toolEfficiency`；`metaf check` 的 tool-efficiency 为 ok 或已解释的 warning。

### 7.3 回退

- 删除 `config.efficiency` 或置 `enabled:false` → 命令仍可用但不参与门禁；`checks["tool-efficiency"]="off"` 可临时关检查（非契约检查，需在 retro 写理由）。
- 删除 `project/efficiency/` 生成物 → 重新 ingest 即可重建；删除 exceptions 会让合法长任务重新进 findings，属预期。
- 回退不改变采集口径：已写入的 calls 不会自动清理，`keepDays` 到期由 ingest 裁剪。

## 8. 局限与非目标

- **Node<24 无 DSH 适配器**：`node:zlib` 的 zstd 解码在 Node 20/22 不可用，必须走通用 JSONL 导出；这是明确降级，不是静默跳过。
- **分类靠正则/启发式**：语义相近的命令可能误判（如把长构建归为 long-node-script）；要求人工复核 `topSlow`，误判用 exceptions 或后续规则修正，不能把规则当真理。
- **估算是方向性的**：系数只用于排序与预算，不是实测承诺；验收以 bench 实测与 7 天趋势为准。
- **采集范围有限**：只覆盖落 session 记录的**工具分派**；root 直连工具调用（未进分派记录/PTC 之外）不在采集内，报告会低估真实阻塞，需在解读时说明。
- **不改 DSH 工具执行层**：本轮不拦截、不自动后台化、不重写工具调用；真正的运行时预检需要 harness 插件钩子（RFC-20261207-01 候选），因此阻止力来自门禁 + 闭环，而不是提醒。
- **不把 5s 当硬性禁止**：合法构建/测试/训练允许超 5s，正确做法是后台化或登记例外；一刀切禁止会逼出假绿。
- **不做纯 dashboard、不做只提示词教育**：报告必须链接结构动作与 owner，否则不算交付。

## 9. 检查清单（交付/收尾）

- [ ] `eff ingest` 跑过，`calls.v1.jsonl`/`state.v1.json` 存在且 calls/state 已 gitignore；增量重跑 <1s（热）。
- [ ] `eff report` 的 status 有依据：sample < minCalls → unknown；无报告/过期已说明。
- [ ] `topSlow` 抽审过 ≥3 条命令，分类误判已登记例外或修正规则。
- [ ] `metaf eff guide` 跑过（human ≤50 行 / `--json` 12 items），12 类模板可直接复制；模板与 `rules.mjs` 一致（不许两套手写）。
- [ ] 判定基数 `basis`（= shell − exceptions − measurement）在报告中存在；`measurement` 段与 `topSlow[].measurement` 可核对；旧报告无 `basis` 时 trend 回退 `summary`。
- [ ] 有基线时 `metaf eff trend` 已跑过：`basis.slowRatio ≤8%` 且基线 findings 类按 `targetReduction` 达标；raw 同口径对比，无 basis-对-旧-summary 的假改进。
- [ ] `metaf eff trend --json` 的 `coverage.mode` 为 `rolling`（滚动复测，跨度一致）或 `same-window` 且 `coverage.comparable=true`；`comparable=false/null` 时已解释原因（`coverage.reasons[]`），不把 delta 当回归/改进，先等下一个滚动窗口或用 `--window` 统一。
- [ ] `eff plan` 每条 open finding 有 kind + structuralFix + acceptance + ownerHint；无「注意效率」类空项。
- [ ] `--promote` 的 feedback 为 source=telemetry、tag=tooling 且无重复 fingerprint；plan 保留历史 feedbackId。
- [ ] exceptions 每条有 pattern/reason/owner/since；无缺字段 warning。
- [ ] `metaf metrics --json` 有第 9 指标 `toolEfficiency`，未启用时报 unknown + opt-in 动作。
- [ ] `metaf check` 的 tool-efficiency 为 ok，或 warning 有解释与归属；未启用项目不误报。
- [ ] 阈值未被为变绿调整；如调整有 ADR/retro 与前后分布。
- [ ] bench 串行空闲执行并标注环境；同一 suite 未重复执行（spec/07 §6.5）。
- [ ] 已记 retro：本轮 top finding、复测数字、未闭环项与期限。

## 10. 反模式

- **只提醒不测量**：「大家注意别跑慢命令」——下一轮上下文一覆盖就复发；先做采集与报告。
- **只做 dashboard**：漂亮的 report 没有 plan/owner/门禁，一周后回原样。
- **改阈值变绿**：放大 slowRatio/p95、缩小窗口、清空 calls、把命令塞进 ignorePatterns——数据造假，不是修复。
- **把合法长任务当低效**：合法构建/发布门禁/训练被逼停或全部转后台，反而增加风险；正确做法是登记例外。
- **只看 runtime 不看阻塞**：后台任务 runtime 很长但 blockedMs 很短，不是低效；前台 blockedMs 才是模型被浪费的时间。
- **并发环境测性能**：与构建/截图/多 worker 一起跑出来的数字只作方向参考，拿来当门禁会假红/假绿（spec/07 §6.5）。
- **无 action 的报告**：findings 没有结构动作、验收标准、owner 或 10 天期限，不算交付。
- **重复执行已缓存验证**：同一 suite 跑两遍求稳、verify 里再跑一遍 test/快照——这正是 test-suite 类与重复家族的来源，违反 spec/07 §6.5。
- **重新生成 plan 清空未闭环**：把旧 open 项丢掉让 check 变绿；应保留历史并按 10 天规则处理。
- **拿估算当承诺**：把 estimateSavingsMs 写进验收或对外承诺；估算只用于排序，验收看 bench 与趋势。
- **用例外黑洞吞问题**：exceptions 不写 reason/owner 或长期不复核；每次 retro 抽查一次。
- **指标绿就收工**：toolEfficiency ok 但 topSlow 里有明显可修项；指标是仪表盘，不是验收。
- **让仪器污染窗口**：把 `metaf eff bench -- npm test`（4 次全量套件）计入判定窗口——v0.4.1 起 measurement 排除 + bench 减采样（§2.4/§4.6）；测量动作不是被测量对象。
- **把最大头登记例外**：把 `npm test` 全量写进 exceptions 让它从 basis 消失；例外只用于无法后台化/收窄的合法长任务（§6.3）。

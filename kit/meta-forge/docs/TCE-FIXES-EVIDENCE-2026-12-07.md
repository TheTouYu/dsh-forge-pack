# TCE v0.4.1 结构修复证据（2026-12-07）

> 交付：v0.4.1 结构修复 B 段证据。契约 [TCE-FIXES-DESIGN-2026-12-07.md](TCE-FIXES-DESIGN-2026-12-07.md)；规范 [spec/12-tool-efficiency.md](../spec/12-tool-efficiency.md)；格式 [contracts/FORMATS.md §19](../contracts/FORMATS.md)。
> 环境：Windows + MSYS bash（DSH winuxcmd）· Node v24.9.0 · 16 核 · 同机串行空闲采样（[spec/07 §6.5](../spec/07-acceptance.md)）。数字全部本机实测，未虚构；`估算可回收` 一律是**方向性估算**（系数 × blockedMs），不是实测承诺，实测只来自 §4 bench。
> 基线快照：`generatedAt 2026-12-07T17:17:55`；复测到期：**2026-12-14**（§6）。

## 1. 基线数字（不可变证据）

文件：[project/efficiency/baseline.v1.json](../project/efficiency/baseline.v1.json)（= [report.v1.json](../project/efficiency/report.v1.json)，sha1 `cbceead40630fb1bda04058d12b676a52427d9e1`，49,959 字节）。它是 v0.4 首轮报告快照，**旧口径**（无测量命令排除），也是 `metaf eff trend` 的默认基线。

### 1.1 summary（全量透明口径）

| 字段 | 数值 |
| --- | --- |
| status | **bad** |
| 窗口 | 7 天 · 7 会话 · 1,066 次调用（shell 713 / 非 shell 353） |
| shell 阻塞合计 | 2,311,056ms（2,311s） |
| 慢调用（blocked ≥5s） | 74 次（10.4%），占阻塞 79.6% |
| 分位 | p50 484ms · p90 5,675ms · p95 11,693ms · p99 72,330ms · max 206,657ms |
| 长进程模式 | 前台阻塞 74 次 · 已后台化 10 次 |
| 错误调用 | 4 次（0.6%） |
| exceptions / warnings | 空 / 空 |

### 1.2 分类（9 个有样本的类；build-compile / server-foreground / python-script 本窗口 0 次）

| 类 | 次数 | 阻塞(ms) | 占比 | 估算系数 | 估算可回收(ms，方向性) | 趋势目标 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| test-suite · 完整测试/验收套件 | 82 | 762,626 | 33.0% | 0.5 | ~381,313 | −50% |
| file-dump · 文件整份输出 | 303 | 525,476 | 22.7% | 0.6 | ~315,286 | −50% |
| network-fetch · 网络抓取/下载 | 15 | 425,771 | 18.4% | 0.4 | ~170,308 | −40% |
| wait-poll · 等待/轮询循环 | 6 | 231,867 | 10.0% | 0.9 | ~208,680 | −50% |
| powershell · PowerShell 包装 | 21 | 144,098 | 6.2% | 0.6 | ~86,459 | −80% |
| unbounded-scan · 无界扫描 | 81 | 107,191 | 4.6% | 0.5 | ~53,596 | −50% |
| other · 其他命令 | 110 | 49,545 | 2.1% | 0.2 | ~9,909 | −30% |
| git-history · Git 历史查询 | 58 | 35,089 | 1.5% | 0.7 | ~24,562 | −60% |
| long-node-script · 长时 Node 脚本 | 37 | 29,393 | 1.3% | 0.4 | ~11,757 | −40% |

> 「估算可回收」= 方向性估算 = 系数 × 该类 blockedMs（v0.4.1 起改按 workBlockedMs，见 §2），只用于排序与预算，**不是实测承诺**；实测见 §4。

### 1.3 重复命令家族（5 个，合计 129,840ms）

| 家族（归一化样例） | 次数 | 累计阻塞(ms) | 说明 |
| --- | ---: | ---: | --- |
| `node /c/tmp/probe-dsh2.mjs 2>&1 \| head -100` | 18 | 77,897 | TCE 开发期临时探针，已删除 |
| `node /c/tmp/probe-plan.mjs 2>&1 \| tail -12` | 3 | 27,207 | 同上 |
| `node bin/metaf.mjs eff bench ... \| tail -8` | 3 | 10,039 | **测量命令**，v0.4.1 起不计入 findings/repeats |
| `powershell.exe ... gh-repo-check.ps1 2>&1 \| tail -6` | 7 | 7,883 | PowerShell 包装重复 |
| `node /c/Users/.../Temp/tet-docdata.mjs 2>&1` | 11 | 6,814 | 临时数据脚本 |

基线下 findings 共 14 条（9 类 + 5 条重复家族独立 finding）。

## 2. 测量命令排除（v0.4.1）实测

### 2.1 口径（与实现一致）

- 定义：命令按 `;` `&&` `||` `|` 换行切段后，任一段以 `metaf eff ...` / `node [任意路径]metaf.mjs eff ...` / `npx metaf eff ...` / `npm run metaf -- eff ...` 开头即算测量命令（`lib/efficiency/rules.mjs` 的 `MEASUREMENT_PATTERNS` / `isMeasurementCommand`）。
- 反例验证（机械调用 `isMeasurementCommand`）：`npm test` → false、`node --test test/eff-analyze.test.js` → false、`grep x bin/metaf.mjs` → false、`metaf status` → false；`node bin/metaf.mjs eff trend` → true、`cd X && node bin/metaf.mjs eff report` → true。
- 判定基数：`basis = shell − exceptions − measurement`；报告 `basis` 固定字段 `{shellCalls,slowCalls,slowRatio,p95Ms,foregroundMaxMs,measurementCalls,excludedCalls}`；旧报告无 `basis` 时回退 `summary`（`trend`/`status` 均已实测兼容）。

### 2.2 同一 calls 数据、新口径复跑（`--no-write`，未写文件）

命令：`node bin/metaf.mjs eff report --no-write --json`（2026-12-07，calls 与基线同源）。

| 项 | 数值 | 说明 |
| --- | --- | --- |
| measurement | 19 次 / 249,202ms / 占 shell 阻塞 10.8% | `summary.measurementCalls` / `measurementBlockedMs` + `measurement` 段 |
| measurement 分类 | test-suite 6 次/225,434ms · file-dump 10 次/19,039ms · long-node-script 3 次/4,729ms | `measurement.classes[]` |
| basis | shell 694（713−19）· 慢 72 · slowRatio 10.4% · p95 11,693ms · foregroundMax 120,016ms | `basis`（判定口径） |
| basis.excludedCalls | 0 | 本轮无 exceptions 命中 |
| topSlow.measurement=true | 2 条：206,657ms（eff bench 4×npm test 自狗粮）+ 9,927ms（node --test eff 测试组合） | 保留可见、只加标记 |
| repeats | 5 家族/129,840ms → 4 家族/119,801ms | eff bench 家族 10,039ms 被排除 |
| findings | 14 → 13 条 | test-suite 估算改按 workBlockedMs |
| classes.workBlockedMs | test-suite 537,192（原 762,626）· file-dump 506,437（原 525,476）· long-node-script 24,664（原 29,393） | 其余类与 blockedMs 相同 |
| estimateSavingsMs（workBlockedMs × 系数） | test-suite 268,596 · file-dump 303,862 · long-node-script 9,866 | 方向性估算，不是实测 |

> 注（2026-12-07 18:25 重新 `eff report`）：新窗口 measurement = 71 次 / 344,431ms / 12.6%（比本表多出的是本文件 §4 采样产生的 eff bench 调用），basis shell 905 / 9.0%；本表的 19 次口径仍是「17:17 同一 calls 数据换新代码」的对照，两者不是同一窗口，别混用。

### 2.3 反例：仪器不能观测自己（206s）

v0.4 收尾自狗粮：`node bin/metaf.mjs eff bench --runs 3 --warmup 1 --save -- npm test` = warmup 1 + 3 次采样 = **4 次全量套件**，单次前台调用 **206,657ms**，被计入同一窗口后直接把 max / p95 / 慢调用率推高。它是测量动作，不是被测量对象的低效。

v0.4.1 的两处结构修复：

1. **measurement 排除**（§2.1/§2.2）：判定基数、findings、repeats、trend 分类剔除测量调用；summary 透明保留 + `topSlow` 标记。
2. **bench 减采样**（`REDUCED_SAMPLING_CLASSES`）：长任务类未显式给 `--runs`/`--warmup` 时默认 `runs=1, warmup=0`。实测：`metaf eff bench --json -- "bash -c 'curl --version'"`（network-fetch 类）→ `runs:1, warmup:0`；显式 `--runs 2` → `runs:2`。`npm test` 经 `prefersReducedSampling` 判定为 true（同类含 build-compile / network-fetch / server-foreground / python-script / long-node-script；file-dump/git-history/powershell 仍默认 3+1）。

### 2.4 status 为什么仍是 bad（本轮不转绿）

排除测量命令后 basis 依旧 bad：**120,016ms > `foregroundErrorMs` 120,000ms**——触发者是 #2 那条真实的 `git pull + git log + status + node -e` 前台 network-fetch 组合命令（不是测量命令）。这说明：排除只去掉仪器噪声，**不为变绿买单**；真实的长网络动作仍要被 §3/§4 的结构修复处理。

## 3. top 慢命令逐条复核（topSlow 前 30 条）

来源：[baseline.v1.json](../project/efficiency/baseline.v1.json) 的 `topSlow`（≤50 条）按 blockedMs 降序取前 30 条，合计 **1,474,956ms**（占基线 shell 阻塞 63.8%），按类分组；对应 E-other-1 验收「逐条复核并登记结论」。

结论取值：**后台化** / **收窄** / **已结构性修复**（v0.4.1 已改默认路径）/ **一次性**（单次环境动作或临时探针）/ **例外**（必须前台的合法长任务）。本轮 top 30 中**例外 0 条**——没有「必须前台且无法后台化/收窄」的合法长任务；唯一候选 `npm test` 全量按例外政策不登记（§5）。

### 3.1 测试/验收套件（基线 762,626ms，占 33.0%）（7 条）

| # | 阻塞(ms) | 命令（归一化摘要） | 结论 | 依据（一句） |
| ---: | ---: | --- | --- | --- |
| 1 | 206,657 | `node bin/metaf.mjs eff bench --runs 3 --warmup 1 --save -- "npm test" 2>&1 \| tail -8` | 已结构性修复 | v0.4.1 bench 对长任务类默认单次采样（runs=1/warmup=0）+ measurement 排除；同命令不再 4 次全量、也不再进判定基数（实测单次 npm test 52.2s，比 4 次省约 154s）。 |
| 4 | 119,745 | `cd /e/h/plugins/dsh-forge-pack node --test test/*.test.mjs 2>&1 \| grep -E '^ℹ (tests\|pass\|fail)' git push origin m…` | 收窄 | 测试与推送混在一条命令（node --test + git push + ls-remote）；测试跑定向子集，推送单独后台。 |
| 9 | 50,589 | `cd /c/Users/Administrator/Desktop/gf-wt/suite && npm test 2>&1 \| tail -25` | 收窄 | 全量套件前台跑；改受影响子集，全量单次 + 后台（本轮最大类）。 |
| 14 | 29,555 | `cd ../meta-forge && npm test 2>&1 \| tail -30` | 收窄 | 全量 npm test 前台；一轮一次 + 定向子集（spec/07 §6.5 同一 suite 只跑一次）。 |
| 15 | 29,257 | `cd /c/Users/Administrator/Desktop/游戏/meta-forge node bin/metaf.mjs check --update-api --update-budgets 2>&1 \| tail…` | 收窄 | 基线全量刷新（--update-api/--update-budgets）与测试串联；基线刷新是一次性动作，拆开并各自单次/后台。 |
| 18 | 20,931 | `cd /c/Users/Administrator/Desktop/游戏/meta-forge && npm test > /tmp/npmtest.out 2>&1; echo exit=$?; grep -E '^ℹ (te…` | 收窄 | 全量 npm test 落盘再 grep/tail 的重复执行；一次测试产物作证据复用，后续只读摘要与哈希。 |
| 19 | 19,976 | `cd /c/Users/Administrator/Desktop/游戏/meta-forge && node --test $(ls test/*.test.js \| grep -v scaffold-upgrade) > /…` | 收窄 | 动态列表 node --test 全量；改固定受影响子集或全量单次后台。 |

### 3.2 网络抓取/下载（基线 425,771ms，占 18.4%）（4 条）

| # | 阻塞(ms) | 命令（归一化摘要） | 结论 | 依据（一句） |
| ---: | ---: | --- | --- | --- |
| 2 | 120,016 | `cd /c/Users/Administrator/Desktop/游戏/dsh-forge-pack git pull --ff-only 2>&1 \| tail -3 git log --oneline -1 echo '-…` | 后台化 | 多仓拉取/查询串在一条命令里前台等网络；git pull 单独 run_in_background + job_output(wait:true) 收口。 |
| 3 | 119,765 | `cd /c/Users/Administrator/Desktop/游戏/meta-forge git push origin main 2>&1 \| tail -3 echo '=== update E: meta clone…` | 后台化 | 三仓 push/fetch/switch/reset 串行网络动作；后台执行、日志落盘，用 job 结果判成败。 |
| 5 | 111,568 | `cd /e/h/plugins/game-forge git fetch origin 2>&1 \| tail -2 git reset --hard origin/main 2>&1 \| tail -2 git log --o…` | 后台化 | game-forge fetch + reset 串行依赖；远端同步放后台，reset 依赖完成事件而非前台等待。 |
| 20 | 17,708 | `cd /e/h/plugins/dsh-forge-pack echo '=== branches ==='; git branch -vv echo '=== fetch ssh ==='; git fetch --prune…` | 后台化 | 远端分支/fetch/rev-list 查询；放后台 + 本地缓存分支快照供后续读。 |

### 3.3 文件整份输出（基线 525,476ms，占 22.7%）（11 条）

| # | 阻塞(ms) | 命令（归一化摘要） | 结论 | 依据（一句） |
| ---: | ---: | --- | --- | --- |
| 6 | 103,530 | `for d in meta-forge game-forge dsh-forge-pack; do echo "======== fetch $d ========" git -C "../$d" fetch --all --p…` | 后台化 | 三仓 fetch 循环（file-dump 因管道 tail 命中）；本质跨仓网络循环，应后台 + 逐仓日志落盘。 |
| 13 | 39,595 | `echo '=== grep GH_TOKEN/gh in .dsh (file names) ===' grep -rIl -E 'GH_TOKEN\|GITHUB_TOKEN\|gh repo create\|gh auth lo…` | 收窄 | 全目录 grep（.dsh 整树）：限定子目录/文件类型 + -m max-count，先 ls 缩小范围。 |
| 21 | 15,709 | `for d in meta-forge game-forge; do echo "======== fetch $d via ssh ========" git -C "../$d" fetch --prune --tags g…` | 后台化 | 两仓 ssh fetch 循环（file-dump 因 tail 命中）；本质网络动作，放后台。 |
| 22 | 14,978 | `node /c/tmp/probe-dsh2.mjs 2>&1 \| head -100` | 一次性 | TCE 开发期临时探针脚本（已删除）；同族重复 18 次应合并为一次批处理。 |
| 23 | 14,893 | `node /c/tmp/probe-opt.mjs 2>&1 \| head -20` | 一次性 | TCE 开发期临时探针（opt 分析）；一次性证据脚本，不入常态流程。 |
| 24 | 14,736 | `node /c/tmp/probe-plan.mjs 2>&1 \| tail -12` | 一次性 | TCE 开发期临时探针（plan 输出）；一次性证据脚本。 |
| 26 | 13,967 | `node /c/tmp/probe-ingest.mjs 2>&1 \| head -40` | 一次性 | TCE 开发期临时探针（ingest 验证）；一次性证据脚本。 |
| 27 | 13,817 | `node /c/tmp/probe-opt.mjs 2>&1 \| head -8; echo '=== repo project/efficiency ==='; ls -la 'C:/Users/Administrator/D…` | 一次性 | TCE 开发期临时探针（opt + ls）；一次性证据脚本。 |
| 28 | 13,493 | `node /c/tmp/probe-plan.mjs 2>&1 \| head -30` | 一次性 | TCE 开发期临时探针（plan 输出）；一次性证据脚本。 |
| 29 | 13,456 | `echo '=== meta ==='; git -C /c/Users/Administrator/Desktop/游戏/meta-forge log --oneline -1; git -C /c/Users/Adminis…` | 收窄 | 多仓状态串行查询；固定模板 + 合并为一次 Node/脚本输出摘要。 |
| 30 | 13,343 | `node /c/tmp/probe-analyze.mjs 2>&1 \| head -40` | 一次性 | TCE 开发期临时探针（analyze 验证）；一次性证据脚本。 |

### 3.4 等待/轮询（基线 231,867ms，占 10.0%）（4 条）

| # | 阻塞(ms) | 命令（归一化摘要） | 结论 | 依据（一句） |
| ---: | ---: | --- | --- | --- |
| 8 | 72,330 | `for i in 1 2 3; do echo "--- attempt $i ---" git -C ../meta-forge -c http.version=HTTP/1.1 -c http.postBuffer=5242…` | 收窄 | fetch 重试循环是轮询变体；单次 fetch 后台 + 失败后一次重试，不做 3 次前台轮询。 |
| 10 | 50,442 | `sleep 50; ls lib/efficiency/; echo '---'; ls test/ \| grep -i eff` | 已结构性修复 | v0.4.1 卫生卡红线 wait-poll→后台 + job_output(wait:true)，sleep 硬等列入 guide 模板，不再作为默认写法。 |
| 11 | 45,449 | `sleep 45; ls lib/efficiency/; echo '---'; ls test/ \| grep -i eff` | 已结构性修复 | 同 #10：sleep 轮询查文件状态已由后台 job + 完成事件取代。 |
| 12 | 40,451 | `sleep 40; ls lib/efficiency/ lib/efficiency/sources 2>&1; ls test/ \| grep -i eff` | 已结构性修复 | 同 #10：sleep 轮询查文件状态已由后台 job + 完成事件取代。 |

### 3.5 PowerShell 包装（基线 144,098ms，占 6.2%）（2 条）

| # | 阻塞(ms) | 命令（归一化摘要） | 结论 | 依据（一句） |
| ---: | ---: | --- | --- | --- |
| 7 | 90,004 | `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Users\Administrator\AppData\Local\Temp\gh-login-start.…` | 一次性 | 交互式 GitHub 登录授权（OAuth 必须人参与）的单次环境动作；下次启动阶段放后台且不 sleep 硬等。 |
| 17 | 21,761 | `powershell.exe -NoProfile -Command "Start-Process 'C:\Users\Administrator\AppData\Local\GitHubDesktop\GitHubDeskto…` | 一次性 | GUI 启动 + sleep 20 硬等 + 脚本查询的一次性环境动作；启动后不 sleep 等，改为查进程/端口。 |

### 3.6 无界扫描（基线 107,191ms，占 4.6%）（2 条）

| # | 阻塞(ms) | 命令（归一化摘要） | 结论 | 依据（一句） |
| ---: | ---: | --- | --- | --- |
| 16 | 23,035 | `echo '=== root ==='; ls / 2>&1 echo '=== E root ==='; ls /e 2>&1 \| head echo '=== find gh in E/F (depth 5) ===' fi…` | 收窄 | 跨盘 find + ls 探测；限精确目录、超时与 max-count，避免全盘递归。 |
| 25 | 14,200 | `timeout 150 find /c -maxdepth 8 -iname 'gh.exe' 2>/dev/null \| head -10; echo "search-done rc=$?"` | 收窄 | 全盘 find（timeout 150 仍有 14s）；用 where/已知路径或限深度 + max-count。 |

### 3.7 汇总

| 结论 | 条数 | 说明 |
| --- | ---: | --- |
| 已结构性修复 | 4 | #1 bench 自狗粮（减采样 + measurement 排除）、#10–#12 sleep 轮询（卫生卡红线 + guide 模板） |
| 后台化 | 6 | #2 #3 #5 #6 #20 #21：网络/跨仓同步放后台 + job_output 收口 |
| 收窄 | 11 | #4 #8 #9 #13 #14 #15 #16 #18 #19 #25 #29：定向子集/限范围/拆命令 |
| 一次性 | 9 | #7 #17：环境动作；#22–#24 #26–#28 #30：TCE 开发期临时探针（已删除） |
| 例外 | 0 | 本轮不登记（§5） |

> 分类误判说明：#6/#21 被归 file-dump 是因为命令结尾有管道 tail（规则先命中管道），实质是跨仓网络循环——复核结论按实质处理为「后台化」，不改规则（规则只做首轮归因，人工复核负责纠偏）。

## 4. before / after bench 实测

### 4.1 测量方法（命令本身登记在此，避免再污染窗口）

- 工具：`node bin/metaf.mjs eff bench`（`samplesMs` 含进程启动开销，spec/07 §6.5 串行空闲）。短命令 `--runs 3 --warmup 1`；全量 `npm test` 用 `--runs 1 --warmup 0`（>30s，用 `ops_bash run_in_background` 启动、`job_output(wait:true)` 收口）。
- 完整测量命令（每行原样可复跑；外层以 `metaf eff bench` 开头 → 按 §2.1 判为 measurement，不计入判定基数）：

    node bin/metaf.mjs eff bench --json --runs 3 --warmup 1 -- "bash -c \"cat lib/efficiency/analyze.mjs > /c/tmp/tce/out-cat.txt\""
    node bin/metaf.mjs eff bench --json --runs 3 --warmup 1 -- "bash -c \"grep -n 'function ' lib/efficiency/analyze.mjs | head -20 > /c/tmp/tce/out-frag.txt; sed -n '160,180p' lib/efficiency/analyze.mjs >> /c/tmp/tce/out-frag.txt\""
    node bin/metaf.mjs eff bench --json --runs 1 --warmup 0 -- "bash -c \"npm test\""
    node bin/metaf.mjs eff bench --json --runs 3 --warmup 1 -- "bash -c \"node --test test/eff-analyze.test.js > /c/tmp/tce/out-subset.txt 2>&1\""
    node bin/metaf.mjs eff bench --json --runs 3 --warmup 1 -- "bash -c \"grep -rI toolEfficiency . 2>/dev/null | head -20 > /c/tmp/tce/out-grep-r.txt\""
    node bin/metaf.mjs eff bench --json --runs 3 --warmup 1 -- "bash -c \"rg -n -g '!node_modules' -g '!.git' -m 20 toolEfficiency lib/ contracts/ spec/ > /c/tmp/tce/out-rg.txt\""
    node bin/metaf.mjs eff bench --json --runs 3 --warmup 1 -- "bash -c \"powershell.exe -NoProfile -Command 'Get-ChildItem' > /c/tmp/tce/out-pwsh.txt\""
    node bin/metaf.mjs eff bench --json --runs 3 --warmup 1 -- "bash -c \"ls -la > /c/tmp/tce/out-ls.txt\""
    node bin/metaf.mjs eff bench --json --runs 3 --warmup 1 -- "bash -c \"git log > /c/tmp/tce/out-gitlog.txt\""
    node bin/metaf.mjs eff bench --json --runs 3 --warmup 1 -- "bash -c \"git log --oneline -n 20 > /c/tmp/tce/out-gitoneline.txt\""

- 为什么外面包 `bash -c`：`eff bench` 用 `spawnSync(..., {shell:true})`，Windows 下走 cmd.exe；bash 语义（管道/引号）需要显式 `bash -c`。这层包装两侧同口径（约 130–160ms 常量，含在 samplesMs 里），只用于**相对**比较，绝对值不等于 DSH 分派耗时。
- 测量次序：先跑完后台 `npm test` 采样，再串行跑其余短命令；除全量 npm test 外全部 `ok:true`（见 §4.4）。

### 4.2 结果表（2026-12-07，同机串行）

| 对比项 | before（median / 输出字节） | after（median / 输出字节） | 墙钟变化 | 输出体积变化 |
| --- | --- | --- | ---: | ---: |
| file-dump：整份 vs 定位+片段（`lib/efficiency/analyze.mjs`，664 行 / 32,762B） | `cat` 整份：**132ms** / 32,762B | `grep -n` 定位 + `sed -n` 片段：**230ms** / 1,492B | **+74.2%** | **−95.4%** |
| test-suite：全量 vs 定向子集 | `npm test`：**52,204ms**（1 次采样） | `node --test test/eff-analyze.test.js`：**806ms**（3 次中位，p95 844ms） | **−98.5%** | 测试摘要 1,238B |
| unbounded-scan：全仓 grep vs rg 限定目录 | `grep -rI toolEfficiency .`：**352ms** / 5,341B | `rg -n -m 20 ... lib/ contracts/ spec/`：**168ms** / 6,596B | **−52.3%** | +23%（范围不同，见注） |
| powershell：`Get-ChildItem` vs `ls -la` | powershell.exe：**421ms** / 2,857B | `ls -la`：**190ms** / 1,455B | **−54.9%** | −49.1% |
| git-history：`git log` vs `--oneline -n 20` | `git log`：**185ms** / 24,845B | `git log --oneline -n 20`：**174ms** / 2,039B | **−5.9%** | **−91.8%** |

注：`grep -rI ... | head -20` 的 20 行截断落在长行上（5,341B），rg 按文件 `-m 20` 命中更多短行（6,596B）；两者**范围不同**（全仓 vs lib/contracts/spec），字节数不能直接当效率结论，墙钟 −52.3% 才是同任务语义下的主判据。

### 4.3 逐项解读（诚实版）

- **file-dump 的收益不在墙钟**：28KB 文件 `cat` 只要 132ms，反而是 `grep+sed` 两条进程更慢（+98ms）。真正的收益是**模型上下文**：输出 32,762B → 1,492B（−95.4%），且下一步能直接定位到需要的行段。大文件/多轮读取时，墙钟与上下文同时下降；模板价值是「定位 + 片段」而不是「更快的 cat」。
- **test-suite 是最大头且收益最确定**：52,204ms → 806ms（−98.5%），量级来自「全量 14 个测试文件 vs 单个受影响文件」。全量并不取消，而是「一轮一次 + 后台」，所以真实收益 ≈ 省掉重复执行；一次全量仍要付约 50s（这次改为后台、不阻塞模型）。交叉验证：[bench.v1.json](../project/efficiency/bench.v1.json) 的绿色基线 `npm test` 3 次中位 51,115ms。
- **unbounded-scan**：`rg` 在限定目录下 168ms，比 `grep -r` 全仓快（−52.3%）；关键不是 rg 本身，而是**限定目录/glob/max-count**，否则命令等价。
- **powershell**：`Get-ChildItem` 启动开销 421ms，bash `ls` 190ms（−54.9%）；命令越复杂差距越大（基线 #7 是 90s 的 ps1 前台等待，但那是脚本语义，不只是启动开销）。
- **git-history**：本仓库只有 78 个 commit，`git log` 全量 185ms、`--oneline -n 20` 174ms，墙钟只 −5.9%——进程启动占主导；真实收益是输出 24,845B → 2,039B（−91.8%），历史更大/远端更慢时差距才扩大。
- **测量命令默认减采样实测**：`metaf eff bench --json -- "bash -c 'curl --version'"` → `runs:1, warmup:0`；`--runs 2` 显式覆盖 → `runs:2`、样本 2 条。`prefersReducedSampling(npm test)` = true（不再是 4 次全量）。

### 4.4 限制与诚实性

1. **全量 npm test 本次采样退出码 1**：采样时 A 段并行开发中，`test/eff-analyze.test.js` 的旧断言尚未同步（随后 A 段已更新，`node --test test/eff-analyze.test.js` 现为 **12/12 绿、806ms**，eff 全套 `test/eff-*.test.js` **69/69 绿**）。执行时长不受断言影响，52,204ms 量级有效（与绿色基线 51,115ms 相差 +2.1%）；最终全量绿门禁（Lead 集成末次，2026-12-07 18:47，静态树）：`node --test test/*.test.js` = **213 tests / 211 pass / 2 skip / 0 fail / 44.5s**（预算 60s 内）。
2. 采样在 A 段开发窗口内（同机其它会话可能有轻度争用）：相对比较有效、绝对数字只作方向参考（spec/07 §6.5）。
3. bench 数字**不等于** DSH 分派 blockedMs（差一层工具层开销），本表只用于「同一类命令改前/改后」的相对判断；验收仍以 7 天 trend 为准。

## 5. 例外决策（[project/efficiency/exceptions.json](../project/efficiency/exceptions.json)）

**决策：本轮不登记任何例外（`items: []`，文件已建）。**

**为什么不登记 `npm test` 全量**：它是 test-suite 类最大头（基线 762,626ms，占 shell 阻塞 33.0%）。把它写进 exceptions 会让它从 basis/findings/trend 判定中消失——等于把最该修的问题移出分母（「例外黑洞」），并且 2026-12-14 的 trend 会假装该类没有贡献。

**允许登记的条件（全部满足，与 [spec/12 §6.3](../spec/12-tool-efficiency.md) 一致）**：

1. 合法长任务：发布门禁、真实构建、训练、必须前台交互（如 OAuth 登录授权）；
2. 已确认无法用后台化/收窄/缓存/证据复用消除，且前台等待是任务语义的一部分；
3. `pattern` 足够窄（子串或 `/regex/`，禁止整类吞）、`reason` 写清为什么不能优化、`owner` + `since` 齐全；
4. 每次 retro 抽查一次，条件消失即删条目，让问题重新可见。

**若未来登记（格式示例，本轮不生效）**：

```json
{ "schemaVersion": 1, "items": [
  { "pattern": "powershell.exe -File gh-login-start.ps1", "reason": "OAuth 交互式授权必须前台完成，无法后台化或复用缓存", "owner": "lead", "since": "2026-12-14" }
] }
```

登记后 `metaf eff report` 会在 `exceptions` 段透明列出命中量，`metaf eff check` 会校验 pattern/reason/owner/since 字段。

## 6. 复测（到期日 2026-12-14）

### 6.1 命令链路

基线已固化（[baseline.v1.json](../project/efficiency/baseline.v1.json)，2026-12-07T17:17:55），**本轮不再执行** `--save-baseline`（只在新基线时用；显式参数才会覆盖基线）：

    node bin/metaf.mjs eff report --save-baseline   # 仅新基线时；这次不跑

7 天后（2026-12-14）：

    node bin/metaf.mjs eff ingest && node bin/metaf.mjs eff report   # 采集 + 当前报告
    node bin/metaf.mjs eff trend                                     # 同口径趋势 + 判定（--json 机读）

可选：`node bin/metaf.mjs eff guide`（按当前报告校正动作）、`node bin/metaf.mjs eff plan --promote`（把仍未闭环的 finding 落成 feedback）。

### 6.2 判定行（trend 会直接打印）

- **前置条件：覆盖可比**（`coverage.comparable=true`；三态 `mode=rolling` 跨度一致 / `same-window` 覆盖一致，判据与实测见 §6.5）——不可比时 trend 打 `⚠ 覆盖不可比/未知` 行，下面的判定行只作参考，不得据此宣称达标/回归；
- `basis.slowRatio ≤ 8%`（`config.efficiency.slowRatioWarn`，不硬编码）；
- 基线 findings 出现过的类全部达到 `targetReduction`：**test-suite / file-dump / wait-poll / unbounded-scan / repeat-family −50% · network-fetch −40% · powershell −80% · git-history −60% · long-node-script / python-script / build-compile −40% · server-foreground −85% · other −30%**；
- 样本不足（`basis.shellCalls < minCalls`）→ `ok:false` + 说明，不下结论。

### 6.3 同口径纪律（硬要求）

- 分类/总量 delta 用 **raw**：`current.classes[].blockedMs` vs `baseline.classes[].blockedMs`（基线没有 measurement 排除，必须同口径）；
- `current.basis` 只作旁证单独列出；**绝不**用 basis 对旧 summary 判「改进」；
- 旧报告没有 `basis` 字段时，`trend`/`status` 回退 `summary`（实测兼容：当前仓库 report 仍是旧快照时，trend 旁证显示 713 / 10.4% / 11,693ms）。

### 6.4 预期与判读

本轮（2026-12-07）窗口**仍包含 TCE 自身开发期调用**（探针脚本 18 次、bench 4 次 npm test、sleep 40/45/50 秒轮询、临时脚本等），所以 2026-12-14 复测时 **status 预计仍为 bad 或 warn**——这**不是**「已修复」的证据。判读规则：

1. 看 **trend 的分类 raw delta**（每类 vs 基线是否按 targetReduction 下降）与 **basis.slowRatio 是否 ≤8%**；
2. 不看 status 单值（它会被窗口内单条 120s 网络命令一票拉红）；
3. 若某类未达标：按 §3/guide 的结构动作继续修，下一个 7 天窗口再测；不重开已关闭项、不为变绿调阈值。

### 6.5 覆盖可比性（v0.4.1 补丁，三态，2026-12-07 Lead 拍板）

**为什么需要**：同口径只固定「定义」（raw vs raw），没固定「覆盖」——baseline 与 current 的窗口关系不同，delta 的含义不同。Lead 集成时实测反例：`eff ingest` 本会话后 report shellCalls **713 → 976（+36.9%）**、窗口末端 **17:17 → 18:25**；而朴素「窗口末端差 ≤5% span」判据会把 2026-12-14 的正式复测（相邻完整 7 天窗口，末端差 7 天）永远判不可比。因此按两窗口重叠比例分三态，把「同时间窗重报」和「滚动复测」分开判。

**实现**（`lib/efficiency/trend.mjs` 的 `buildCoverage` / `coverageNoteOf`）：`trend` 顶层新增 `coverage = {mode, baselineSpanMs, currentSpanMs, overlapMs, overlapFraction, windowToDeltaMs, baselineShellCalls, currentShellCalls, shellCallsRatio, comparable, reasons}`；`overlapFraction = overlapMs / baselineSpanMs`，`mode`：`unknown`（缺 `window.from/to`）/ `same-window`（`overlapFraction ≥ 0.5`）/ `rolling`（`overlapFraction < 0.5`）。判据顺序：

1. **unknown**：窗口信息缺失 → `comparable=null`、`reasons=[「窗口信息缺失，无法判断覆盖可比性」]`，delta 仅供参考；
2. **跨度检查（两种可判模式都做）**：`|currentSpanMs − baselineSpanMs| ≤ baselineSpanMs × 5%` 才继续；不满足 → `comparable=false`、reason「窗口跨度不同（基线 168h vs 当前 336h），先统一 --window」；
3. **same-window（同时间窗重报）**：跨度一致后再看 `shellCallsRatio = (current.shellCalls − baseline.shellCalls) / baseline.shellCalls`，`|shellCallsRatio| > 20%` → `comparable=false`、reason「同一时间窗重复报告但 shell 调用 713→976（+36.9%）覆盖不同，delta 不可当行为变化」；
4. **rolling（滚动复测，正式复测形态）**：跨度一致即 `comparable=true`，**不再看 `shellCallsRatio`**——效率改善本来就会让调用量下降，调用量下降是**行为信号**，不是覆盖噪声。

**人类输出两种提示**（都插在「分类 delta」行之前；只加说明，**不吞 failing、不改 `ok` 语义**）：

- **rolling 可比行**：`覆盖：滚动复测（窗口不重叠 或 窗口重叠 X%，跨度一致 7d）· shell 713→500（-29.9%，属行为信号）`——读法：调用量下降本身就是改善信号，delta 可当行为变化；
- **不可比/未知警告**：`⚠ 覆盖不可比：<reasons>` 或 `⚠ 覆盖可比性未知：<reasons>；delta 仅供参考`——读法：delta 只是读数，不得宣称回归/改进。

**本次实例（2026-12-07 17:17 baseline vs 18:25 报告）**：`overlapMs = 600,771,940`，`baselineSpanMs = 604,800,000` → `overlapFraction = 0.993` → `mode=same-window`；跨度一致（604,800,000 vs 604,800,000）；`shellCallsRatio = (976−713)/713 = +0.369 > 20%` → `comparable=false`。JSON 片段：

```json
"coverage": { "mode": "same-window", "baselineSpanMs": 604800000, "currentSpanMs": 604800000,
  "overlapMs": 600771940, "overlapFraction": 0.993, "baselineShellCalls": 713,
  "currentShellCalls": 976, "shellCallsRatio": 0.369, "comparable": false,
  "reasons": ["同一时间窗重复报告但 shell 调用 713→976（+36.9%）覆盖不同，delta 不可当行为变化"] }
```

人类输出对应行：`⚠ 覆盖不可比：同一时间窗重复报告但 shell 调用 713→976（+36.9%）覆盖不同，delta 不可当行为变化`。因此 test-suite raw +30.9%、long-node-script +210.9% 是窗口多覆盖 18:00–18:25 开发调用的噪声，**不是回归**。

**正确用法**：2026-12-14 用两个**完整且等长**的 7 天窗口做**滚动**复测（12-01~12-07 与 12-07~12-14，互不重叠）→ `mode=rolling`、跨度差 0% → `comparable=true`，delta 才是正式复测信号。合成对照（相邻等长 7 天窗口、shell 713→500）：`mode=rolling`、`comparable=true`，人类行「覆盖：滚动复测（窗口不重叠，跨度一致 7d）· shell 713→500（-29.9%，属行为信号）」。

**不可比时怎么办**：① 等下一个**滚动**窗口（同窗重报不当复测）；② 用 `metaf eff trend --window <days>` 统一两边跨度；③ 两边 report 之间不新增 `eff ingest`（避免同窗覆盖漂移）；④ 不得宣称回归/改进，最终一律以 `coverage.comparable` 实际输出为准。

> **补记（2026-12-07 18:25，B 段交付后）**：本仓库已执行 `eff ingest && eff report`，当前 report 为 18:25:03 新口径快照——calls 1,442 / shell 976 / slowRatio 8.6% / basis shell 905 · 9.0% · p95 10,220ms · fgMax 120,016ms（status **bad**，原因仍是 120,016 > 120,000 的真实 network-fetch）/ measurement 71 次 · 344,431ms · 12.6%（其中包含本文件 §4 采样的全部 `eff bench` 调用）。此刻 `metaf eff trend` 对 baseline 的 raw delta 为 test-suite +30.9%、file-dump +13.4%、network-fetch +0.5% 等——**这是 7 天窗口把今天的开发期调用（52.2s 全量 npm test 采样、69 项 eff 测试、探针命令）算进来的噪声，既不是修复进展也不是回归**。2026-12-14 第一次复测的窗口（12-07~12-14）仍含这些调用，raw delta 天然偏高；第二次窗口（约 12-21）才干净。判读仍按本节规则：看 basis.slowRatio 与已落地结构动作对应的类，不拿 status 单值或首次 raw delta 下结论。

## 7. 与实现核对（A 段接口）

| 接口 | 实测结果 |
| --- | --- |
| `metaf eff guide` | 人类输出 **40 行**（≤50）；`--json` **12 items**，字段 code/title/severityHint/structuralFix/template/acceptance/ownerHint/targetReduction 齐全；high 优先顺序 file-dump→test-suite→wait-poll→network-fetch→powershell |
| `metaf eff trend` | JSON baseline/current/delta/coverage/classes/verdict 齐全；`coverage.mode` 三态（unknown/same-window/rolling）+ `overlapFraction` + `span` + `shellCallsRatio` + `comparable` + `reasons[]`，`verdict.coverageNote`；人类输出：rolling 可比行「覆盖：滚动复测（…）· shell A→B（±X%，属行为信号）」或不可比/未知 `⚠` 行，再接分类 delta 表与判定行；旧报告无 basis → 回退 summary、无 window → `mode=unknown/comparable:null`，均实测通过 |
| `metaf eff report --save-baseline` | 帮助文本与实现存在（本轮未执行，避免覆盖不可变基线） |
| report 新字段 | `summary.measurementCalls/measurementBlockedMs`、`measurement`、`classes[].workBlockedMs`、`topSlow[].measurement`、`basis` 实测存在（§2.2） |
| eff 测试（A 段落地后） | `node --test test/eff-*.test.js` = **69/69 绿 / 15.9s**；`node --test test/eff-analyze.test.js` = 12/12 绿 / 806ms（§4.2 的 after 采样） |
| 模板/系数/目标 | 12 类 `savingsFactor` 与 [docs/TOOL-EFFICIENCY-BASELINE-2026-12-07.md](TOOL-EFFICIENCY-BASELINE-2026-12-07.md) §3 机械核对 **0 差异**（该文档已加 v0.4.1 复核注记）；`template`/`targetReduction` 与 [spec/12 §3.1](../spec/12-tool-efficiency.md) 一致 |

**未决/待 Lead**：

1. `contracts/FORMATS.md §19.2` 与 `contracts/CLI.md §3.10` 的 basis/measurement/trend/guide 行由 A 段同步（当前工作区已见修改）；本文件不重复契约正文，以 A 段落盘为准。
2. 全量 `npm test` 最终绿门禁与 `metaf check` 0 error 由 Lead 统一跑（本文件的全量采样发生在 A 段开发期，见 §4.4）。
3. 当前 `metaf check` 的 7 条行预算棘轮 error（repo/schema/analyze/bench/index/rules/总行）与 6 条 api-snapshot warning 属 A 段集成项，由 Lead/A 段 `check --update-budgets` / `--update-api` 显式刷新基线后转绿；B 段交付时 `node scripts/check.mjs` **OK（203 条相对链接 / 0 warning）**，eff 测试 **69/69 绿**。
4. 本文件 bench 数字为 2026-12-07 开发窗口测量；若 Lead 集成后重测，替换 §4.2 数字并保留测量命令（§4.1）。

## 8. 关联

- 契约：[TCE-FIXES-DESIGN-2026-12-07.md](TCE-FIXES-DESIGN-2026-12-07.md) · 规范：[spec/12](../spec/12-tool-efficiency.md) · 格式：[contracts/FORMATS.md §19](../contracts/FORMATS.md) · 命令：[contracts/CLI.md §3.10](../contracts/CLI.md)
- 基线：[baseline.v1.json](../project/efficiency/baseline.v1.json) · 报告：[REPORT.md](../project/efficiency/REPORT.md) · 计划：[plan.v1.json](../project/efficiency/plan.v1.json) · 基准：[bench.v1.json](../project/efficiency/bench.v1.json)
- 会话卫生卡：[skill/meta-forge/SKILL.md](../skill/meta-forge/SKILL.md)（工具调用卫生 TCE 红线）· 例外：[exceptions.json](../project/efficiency/exceptions.json)

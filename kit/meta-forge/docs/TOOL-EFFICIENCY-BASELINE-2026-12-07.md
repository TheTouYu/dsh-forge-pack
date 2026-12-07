# 工具调用效率基线（2026-12-07）

> 主题：模型执行工具调用时经常跑 >5s 命令，靠人盯或提示词提醒无法持续。本文件是该问题的**第一份量化基线**，也是 v0.4 工具调用效率（TCE）专项的测量依据与验收对照。
> 口径：**分派阻塞时间**（模型实际被工具阻塞的时间），不是进程运行时间；后台任务的运行时间不计入慢调用。全部数字来自本机 2026-12-07 的只读会话数据，复跑命令见 §9。

## 1. 方法与数据

- 数据源：本机 DSH 会话 `~/.dsh/sessions/<project>/<session>/session.v4.jsonl.zstd`（append-only 多帧 zstd）。
- 解码：按 zstd magic（0x28 B5 2F FD）分帧扫描逐段解压（Node 只解第一帧，不能直接用 `zstdDecompressSync` 读整个文件）。
- 事件：`tool/ptc-dispatch-start` / `tool/ptc-dispatch` 给出子调用开始与返回时刻；`job/registered` / `job/settled` 给出 shell 进程运行区间与状态。
- 统计对象：25,358 次工具分派；其中 shell 命令（job 为 bash/pwsh 的分派）17,127 次。阻塞 ≥5000ms 记为慢调用。
- 样本：203 个会话、20 个项目目录，会话创建时间 2026-11-24T14:13Z — 2026-12-07T08:52Z（约 13 天）；有 shell 调用的项目 14 个。
- 环境：Windows + MSYS bash、Node v24.9；多会话/多 agent 并行运行，计时含 CPU 争用与磁盘抖动。**分布可用于定位，绝对值不用于跨机器对比**（spec/07 §6.5）。

## 2. 总量

| 指标 | 数值 |
| --- | --- |
| shell 调用 | 17,127 |
| 阻塞 ≥5s（慢调用） | **1,367（8.0%）** |
| 慢调用占用的阻塞时间 | **949.5 分钟（83.1%）** |
| shell 阻塞总时间 | 1,142.0 分钟 |
| p50 / p90 / p95 / p99 / max | 464ms / 3,463ms / 12,036ms / 84,281ms / 602,946ms（≈10.0 分钟） |
| shell 调用 <1s（调用/进程开销） | 13,083 次（76.4%），合计 99.1 分钟，平均 454ms |
| 长进程（runtime ≥5s） | 1,594 次 |
| 其中已正确后台化（blocked <2s） | **230 次（14.4%）**，后台 runtime 合计 2,685.6 分钟 |
| 其中前台阻塞等待（blocked ≥5s） | **1,364 次（85.6%）** |

结论一：**8% 的调用吃掉了 83% 的时间**；结论二：**长任务绝大多数仍在前台等待**，后台能力被严重低估；结论三：**平均每个 shell 调用有 ~0.45s 的进程启动/调用开销**，批量与合并仍有空间。

## 3. 慢调用分类（阻塞 ≥5s，共 1,367 次 / 949.5 分钟）

> 分类由确定性正则规则给出（实现见 `lib/efficiency/rules.mjs`）；一个命令按优先级归入首类。估算节省 = 阻塞时间 × 系数，系数与 `rules.mjs` 的 `savingsFactor` 一致，含义是「该方向可回收比例**上限**」，仅用于排序与预算，**不是实测承诺**（spec/12 §4.3）；verification 只看 bench 实测与 7 天趋势。

| 类 | 次数 | 阻塞 | 平均 | 占比 | 估算系数（上限） | 估算可回收（上限） |
| --- | --- | --- | --- | --- | --- | --- |
| wait-poll（sleep/轮询等待） | 94 | 227.6m | 145s | 24.0% | 0.90 | 204.8m |
| test-suite（完整测试/验收套件） | 343 | 173.2m | 30s | 18.2% | 0.50 | 86.6m |
| long-node-script（一次性 node 脚本） | 346 | 169.1m | 29s | 17.8% | 0.40 | 67.6m |
| network-fetch（git/下载/安装） | 127 | 127.6m | 60s | 13.4% | 0.40 | 51.0m |
| file-dump（cat/head/tail 大文件） | 214 | 102.3m | 29s | 10.8% | 0.60 | 61.4m |
| build-compile（构建/编译） | 77 | 39.3m | 31s | 4.1% | 0.50 | 19.6m |
| unbounded-scan（无界递归搜索） | 47 | 34.4m | 44s | 3.6% | 0.50 | 17.2m |
| server-foreground（前台起服务/守护） | 29 | 32.4m | 67s | 3.4% | 0.85 | 27.5m |
| powershell（PowerShell 启动/转义开销） | 22 | 18.0m | 49s | 1.9% | 0.60 | 10.8m |
| other（未分类，无依据不估） | 47 | 15.1m | 19s | 1.6% | 0.20 | 3.0m |
| python-script | 12 | 8.0m | 40s | 0.8% | 0.40 | 3.2m |
| git-history（git log/show/diff 大历史） | 9 | 2.3m | 15s | 0.2% | 0.70 | 1.6m |
| **合计** | **1,367** | **949.5m** | — | 100% | — | **554.3m（9.2h，上限）** |

> v0.4.1 复核（2026-12-07）：上表 12 类系数已与 `lib/efficiency/rules.mjs` 的 `savingsFactor` 逐项机械核对，差异 0；如需改系数先改 rules.mjs 再同步本表。

> 说明：`other` 不是「不可优化」，而是规则未覆盖；报告会原样列出 top 命令供人工分诊。实际可回收以 `metaf eff bench` 的改前/改后实测与 7 天趋势为准。

## 4. 重复命令家族（同一命令被反复执行，没有复用）

- 相似命令（数字/十六进制/空白归一后）共 **996 个家族出现 ≥2 次**（其中 ≥3 次 371 个），合计 **333.4 分钟**，占 shell 阻塞时间 **29.2%**。
- top 家族（按累计阻塞）：

| 家族样例 | 次数 | 慢次数 | 累计 | 结构问题 |
| --- | --- | --- | --- | --- |
| health 轮询循环（curl + seq 100） | 16 | 16 | 47.2m | 用 shell 轮询代替事件等待；后台任务应 job_output wait |
| `sleep 300; echo waited` | 5 | 5 | 34.2m | 以 sleep 硬等外部进程 |
| `npm test 2>&1 \| tail -30` | 49 | 33 | 27.2m | 完整测试重复前台执行，未做证据复用/定向选择 |
| `node qxqy/deploy.mjs ...` | 12 | 12 | 14.1m | 一次性部署脚本反复全量执行 |
| `cd game-forge && npm test ...` | 12 | 12 | 8.1m | 同上 |
| `npm test ... \| grep ...` | 5 | 5 | 7.1m | 同一套件重复跑 |
| `node scripts/qianxing-l1.mjs` | 8 | 8 | 5.7m | 一键脚本可否增量/后台 |

> 重复不等于都该消除：证据复用、定向子集、缓存、后台化是可选的四种结构修复（spec/12 §3）；「再跑一遍确认」不是保险，是纪律违规（spec/07 §6.5）。

## 5. 后台化缺口

- runtime ≥5s 的长进程 1,594 次中，仅 230 次（14.4%）在启动后立即返回（blocked <2s），其余 1,364 次（85.6%）由模型前台等待。
- 反向证据：`job_output` 等待型调用 108 次、合计 518.1 分钟，说明后台 + 等待通道本身可用；问题在默认选择，不在能力。
- 典型反例：`powershell start_qwen4.ps1` 前台阻塞 24,546s（约 6.8 小时，任务生命周期内进程未退出）；`node scripts/serve.mjs --port 5174` 前台 12,396s。这类命令应 `run_in_background: true`，结果用 `job_output` 取，而不是占住工具调用。
- 另有 13,083 次 <1s 调用：大量独立小命令可以合并到一次 run_code（Promise.all）或一条 shell 命令里，减少进程启动与往返。

## 6. 项目矩阵（有 shell 调用的 14 个项目，按调用量排序）

| 项目（cwd） | shell 调用 | 慢调用 | 慢调用率 | p50 | p95 | 阻塞合计 |
| --- | --- | --- | --- | --- | --- | --- |
| 游戏/game-forge | 4,776 | 309 | 6.5% | 468ms | 8.9s | 207.4m |
| gf-wt/lua | 4,502 | 230 | 5.1% | 454ms | 5.2s | 152.1m |
| E:/h/genshin-ts | 4,267 | 376 | 8.8% | 458ms | 15.5s | 252.6m |
| E:/h/genshin-ts/workspace/tetris | 974 | 44 | 4.5% | 437ms | 4.6s | 34.5m |
| E:/h/Strata | 690 | 96 | 13.9% | 443ms | 29.4s | 87.3m |
| 模型/qwen4-35B-A3B | 434 | 118 | 27.2% | 471ms | 199.7s | 291.1m |
| **游戏/meta-forge** | **327** | **48** | **14.7%** | **528ms** | **15.7s** | **24.7m** |
| 游戏/虹猫蓝兔七侠传 | 285 | 35 | 12.3% | 602ms | 43.4s | 27.1m |
| Documents/deepseek-harness/default-workspace | 269 | 47 | 17.5% | 704ms | 37.8s | 26.3m |
| E:/h/plugins/dsh-memo-river | 220 | 14 | 6.4% | 430ms | 8.3s | 8.4m |
| E:/h/teyvat-football | 128 | 9 | 7.0% | 443ms | 6.0s | 7.9m |
| qianxing-xiangqi | 118 | 8 | 6.8% | 358ms | 7.0s | 5.8m |
| E:/h/lumine2 | 97 | 26 | 26.8% | 1,037ms | 50.8s | 14.8m |
| Desktop/娓告垙 | 40 | 7 | 17.5% | 505ms | 22.3s | 2.3m |

- 有统计意义的项目（≥50 次调用）慢调用率：p25 6.5%、中位 8.8%、p75 14.7%；最好 4.5%，最差 27.2%。
- 该分布是阈值标定依据：`slowRatioWarn=8%` 低于中位、`slowRatioError=15%` 约等于 p75；p95 阈值 8s/20s 对应「常见命令 p95 接近 5s、可接受上限 20s」。

## 7. meta-forge 自身（本轮要 dogfood 的样本）

- 4 个会话、327 次 shell 调用、48 次慢调用（**14.7%**）、慢调用阻塞 21.1 分钟（shell）。
- 分类：test-suite 22 次 / 398s、network-fetch 6 次 / 385s、file-dump 8 次 / 172s、wait-poll 3 次 / 107s、unbounded-scan 7 次 / 107s、powershell 1 次 / 90s、long-node-script 1 次 / 6.6s。
- top 慢命令（全部是**会话级行为**，不是仓库默认命令）：`git pull/fetch/push` 组合 120s、`node --test test/*.test.mjs` 120s、`.dsh` 全目录 grep 40s、`find /e /f` 23s。
- 结论：meta-forge 的默认命令（status/check/metrics/handoff）本身在亚秒级；慢的是**会话里的临时命令与网络/测试组合**，因此修复必须落在「测量 + 预检 + 门禁 + 闭环」，而不是给默认脚本提速。

## 8. 限制（诚实性）

1. 本基线由**一次性分析脚本**从会话日志生成；v0.4 的 `metaf eff ingest/report` 是同一口径的产品化实现，复跑数字应同量级（±10% 以内，取决于窗口与会话增长）。
2. 计时包含并发的 CPU 争用、磁盘抖动与后台进程影响（例如长时间运行的本地模型服务）；意向性长任务（训练、服务常驻）不能按「浪费」处理，需 exceptions 登记。
3. 非 shell 等待（`wait_agent` 83 次/649.4m、`job_output` 108 次/518.1m）单列，不计入 shell 慢调用率；它们大多是真等待，混入会失真。
4. 分类基于命令文本正则，存在误判（如 `test-suite` 里包含合法的发布门禁）；报告保留 top 命令供人工复核，exceptions 记录已确认的合法长任务。
5. 只覆盖 PTC 分派的工具调用（run_code 内调用的工具）；模型直连工具（如直接 read/pwsh）不在本基线内，后续由 DSH 插件适配或 JSONL 源补齐（RFC-20261207-01 候选）。

## 9. 复跑与验收

```bash
# 1) 采集（只读 DSH 会话，默认只收当前项目；Node>=24 才有 zstd）
node bin/metaf.mjs eff ingest
# 2) 报告（默认窗口 7 天；写 project/efficiency/report.v1.json + REPORT.md）
node bin/metaf.mjs eff report
# 3) 修复计划（结构动作 + 估算；--promote 可落 feedback）
node bin/metaf.mjs eff plan
# 4) 单命令预检与基准
node bin/metaf.mjs eff advise --cmd "npm test"
node bin/metaf.mjs eff bench -- npm test
# 5) 门禁与指标
node bin/metaf.mjs eff check
node bin/metaf.mjs metrics --json
```

v0.4 交付时（2026-12-07）的验收数字回填于本节下方；复跑时请比较同窗口的 `slowRatio/p95Ms/repeat 家族数` 与分类阻塞时间，而不是单次绝对值。

### 9.1 v0.4 交付验收（2026-12-07，同机串行，空闲时段）

| 项 | 结果 | 命令 |
| --- | --- | --- |
| 全量测试 | **204 项 / 202 pass / 0 fail / 2 skip**，49.2s | `npm test` |
| 契约检查 | `metaf check` **28 项 / 0 error**（4 warning：3 条 head/health 漂移 + 1 条工具效率 bad；漂移由本次提交后 HEAD 前移造成，见 §8 限制） | `node bin/metaf.mjs check --json` |
| 元指标 | 9/9 可计算；`toolEfficiency` = **bad**（这本身就是下一轮的起点） | `node bin/metaf.mjs metrics --json` |
| 文档检查 | OK：177 条相对链接、skill frontmatter、JSON 全通过 | `node scripts/check.mjs` |
| eff 采集 project-only | **冷 817ms**（212 会话 / 1,065 记录）、**热 126ms**（3 会话变更）——自狗粮前为 12.3s | `node bin/metaf.mjs eff ingest --json` |
| eff 采集 all-projects | 冷 11.8s（210/212 会话全解码，保持完整口径） | `metaf eff ingest --all-projects` |
| eff 报告/计划 | report 0.64s；14 条 plan（10 条已 link feedback） | `metaf eff report; metaf eff plan` |
| 默认命令 bench | 4/4 在预算内：status 583ms / check 663ms / metrics 594ms / `npm test` 中位 51.1s（预算 2s/5s/5s/60s） | `metaf eff bench --save -- <cmd>` |
| 闭环 | promote 10 条 feedback（source=telemetry）；8 条 triage=planned 并 link T-20261207-07，2 条一次性探针 wontfix | `metaf eff plan --promote` + `metaf feedback ...` |

口径说明：验收窗口包含**本专项自身开发过程**（含 bench 的 4 次 `npm test`、子代理探针脚本），所以仓库内 report 的 10.4% 慢调用率是「建设期」数字，不是稳态；下一次 7 天窗口应拿同一口径对比。全项目基线（§2-§6）是 203 会话的只读快照，不受本专项开发影响（统计截止于实现前）。

**自狗粮判据**：本轮修复了工具自身的一个 >5s 命令——`eff ingest` project-only 冷跑从 **12.3s → 817ms**（先解头帧判 cwd + state 缓存 + changed-only），热跑 126ms；这既是 §3 的活样例，也是「用同一套判据审查自己的工具」的验证。

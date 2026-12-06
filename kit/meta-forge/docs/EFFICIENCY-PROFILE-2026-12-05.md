# 迭代环路效率基线（2026-12-05）

> 主题：中国象棋最近几轮迭代「明显变慢」的定量复盘。结论：**游戏运行性能没有回归，变慢的是迭代环路本身**（验证重复执行、门禁随场景数线性增长、元认知层看不到的上下文/临时目录膨胀）。
> 本文件是 v0.3.1 效率专项的测量基线与动作依据；数字全部为 2026-12-05 本机 proot 实测（命令见各节，空闲单跑，除非注明）。

## 1. 先排除误诊：游戏运行没有变慢

| 基准 | 空闲实测 | 判定 |
| --- | --- | --- |
| `node tools/bench.mjs`（象棋，dpr2 无头） | avgFrame **4.52ms** / 221fps | 正常（ADR-0001 门槛 <8ms） |
| `node tools/aibench.mjs`（象棋，32 固定局面） | **PASS**，move 变化 0，score Δ 0 | 无 AI 回归 |
| 并发跑验证时同上 | bench 18.26ms、aibench **9 局面 FAIL**（同 depth/同 nodes，墙钟 3–6 倍） | 纯 CPU 争用污染计时，不是代码回归 |

→ 计时类验证必须在串行/空闲条件下跑，否则会把「环境慢」误判成「产品慢」。

## 2. 迭代环路实测（三层仓库）

| 指标 | meta-forge (L0) | game-forge (L1) | xiangqi-master (L2) |
| --- | --- | --- | --- |
| `npm test`（空闲） | **37.2s** · 122 tests | **35.7s** · 333 tests（1 skip） | **17.9s** · 213 tests |
| CLI 命令延迟 | status 0.39s / check 0.37s / metrics 0.32s / handoff 0.25s | status 0.38s / check 0.61s / handoff 0.23s | 同量级（forge 0.2–0.6s） |
| HANDOFF 行数 | 100（上限 160） | 112 | 106 |
| 回接上下文（HANDOFF+AGENTS+state，tokenEstimate） | **5 527 tok** | **6 559 tok** | **17 645 tok** |

> 注：本表是 17:30 基线时点值；交付提交时点复算为 5 809 / 6 863 / 17 645（HANDOFF 重生成带来 ±5% 漂移），结论（ok/ok/bad）不变；实时值用 `metaf metrics --readonly --json` 复算。
| 元指标当前只报（仅 HANDOFF） | 2 831 tok | 4 015 tok | 4 166 tok → **低估 4.2×** |
| AGENTS.md | 2.8KB | 3.0KB | **21.8KB / 206 行** |
| project/state.json | 6.5KB | 5.7KB | **24.6KB**（其中 metrics 字段 7.2KB 与 health.json 重复） |
| 快照场景数 | — | — | **69**（迭代中 18 → 65 → 66 → 69） |
| 快照全量 dpr2（空闲） | — | — | **78.3s**（69 场景 + 联系表） |
| verify 一键门禁 | — | — | **63.3s**（内含重复的 npm test 24.6s + snapshot dpr1 37.4s） |
| 计时/性能门禁 | — | — | calibrate ~59s、playoff 30 局、apk 10–20s、browser E2E |
| 测试临时目录残留 | **747 目录 / 61MB**（17:35 基线；清理时已累积到 **770 目录 / 63MB**——中间又跑了几轮测试，同一问题的两个时点；一次中断的全量测试即留下 723 目录/59MB） | 0 | 0 |

## 3. 根因（按对迭代速度的影响排序）

1. **同一份验证被重复执行，没有证据复用**：L2 的 `npm run verify` 内部又跑一遍 `npm test` + 一遍快照（dpr1），而验收清单在 verify 之外已经先跑过 test 与 dpr2 终图；L0 `spec/07` 要求同一测试「连续跑 3 次全绿」，把单次验证成本直接 ×3；L1 `templates/game/tools/snapshot-check.mjs` 固定做「all×2 + 每场景单跑」= N+2 次全量渲染，且**无缓存**，快照场景 18→69 后成本 ×4。
2. **元认知层有盲区**：`reentryCost` 只统计 HANDOFF 的 token（L0 2.8k），看不到 AGENTS.md + state.json（象棋真实回接 17.6k tok，低估 4.2×），也没有任何命令报「上下文在多次迭代后膨胀」；`metaf check` 没有 AGENTS/state 体积预算。
3. **测试自身不卫生**：L0 的 `loop-*` 测试把临时项目写进仓库 `test/.tmp` 且不清理；反复跑测试/中断即无限累积（17:35 基线 61MB/747 目录，18:2x 清理时 63MB/770 目录），拖慢文件系统与 git status，且每次全量测试要写数十 MB。
4. **计时门禁与并行互斥**：性能/时限测试对并发敏感（上面的 aibench 假红），只能串行跑，进一步拉长环路；L1/L2 文档已记这一条但缺可执行模板。
5. **门禁只增不减**：每轮 retro 上浮新检查，验收命令清单持续变长（象棋 AGENTS §4 已列 12 条命令），没有按改动类型分级（docs/反馈轮 vs 引擎/UI 轮）。

## 4. 本轮动作（对应任务卡）

- L0-1 测试卫生与自测提速：统一临时目录、全部清理、`pretest` 清残留、回归测试；目标 `npm test` 后 `test/.tmp` 归零。
- L0-2 reentryCost 2.0：HANDOFF+AGENTS+state 全量回接成本 + 分项 + 体积预算 + 动作；只读复测三项目（象棋应报 bad）。
- L0-3 验收纪律提速：`spec/07` 风险分级（全量 1 次 + 计时敏感子集 3 次）、禁止重复跑同一 suite、验收 profile 化；同步技能与清单。
- L1-1 套件快照门禁增量缓存：`snapshot-check` 以构建指纹缓存结果（`--force` 兜底），无变更轮次 ~0 渲染；文档写明验收证据复用与串行计时。
- Lead：端到端 before/after 测量、三仓库验收、ADR/retro/handoff。

## 5. 复跑命令

```bash
# L0
cd /root/workspace/meta-forge && npm test
node bin/metaf.mjs metrics --json
# L1
cd /root/workspace/game-forge && npm test && node bin/forge.mjs check
# L2（只读/串行；快照会写 shots/，gitignored）
cd /root/workspace/xiangqi-master && npm test
node tools/bench.mjs && node tools/aibench.mjs
node tools/snapshot.mjs --scenario all --dpr 2
node tools/verify.mjs
```

## 6. 旧/新验收配方实测（2026-12-05 18:39-18:52，同一会话、串行）

> 目的：不靠估算，直接把「现行规则字面要求的完整验收」与「v0.3.1 fast/full gate 配方」各跑一遍，比较机器时间。
> 环境：共享手机 proot；同一时段串行单跑（无其他测试进程）；浏览器 E2E 用 Playwright Chromium；dpr2 快照 69 场景。
> 证据：/tmp/loop-measure/steps.jsonl、summary.json、hashes-*.txt（可复跑，脚本见 §6.1）。

| 阶段 | 旧配方（现行规则字面） | 耗时 | 新配方（v0.3.1） | 耗时 | 节省 |
| --- | --- | --- | --- | --- | --- |
| 全量测试 | `npm test` ×3（spec/07 旧「连续 3 次」） | 66.5s | ×1 | 18.2s | 48.3s |
| dpr2 快照 | `--scenario all` ×2（双跑确定性） | 188.4s（101.5+86.9） | ×1 + 证据哈希 | 82.6s | 105.8s |
| 一键门禁 | `npm run verify`（内部再跑 test+dpr1 快照） | 77.6s（含重复 test 19.6s + 快照 dpr1 56.5s） | 证据校验（test TAP + snapshot meta + PNG sha256） | 1.0s | 76.6s |
| 浏览器 E2E | 1 次 | 125.4s | 1 次 | 116.0s | 噪声 |
| bench + aibench | 各 1 次 | 6.7s | 各 1 次 | 9.5s | 噪声 |
| 安卓启动回归 | `node --test test/apk-shell.test.js` | 0.2s | 同左 | 0.4s | — |
| **合计** | | **464.9s（7 分 45 秒）** | | **227.7s（3 分 48 秒）** | **237.2s（-51.0%）** |

结论与注意：

- **单轮完整验收从 7 分 45 秒降到 3 分 48 秒（-51%）**；其中 230s 是纯粹的重复验证（test×2 次、快照×1 次、verify 内重复 test+快照×1 次）。
- 计时类仍有环境噪声：两次 aibench 都因同 depth/同 nodes 下墙钟 3–6× 而 exit 1（旧配方 3 局、新配方 11 局），这是 8 分钟连续高负载后的热/抖动，不是 AI 回归（空闲冷跑 PASS）。故 aibench 属「计时子集」：串行 + 冷却 + 数字标注环境，不能当稳定红线；本条已写进 spec/07 §6，也说明「快照/计时门禁与并行互斥」。
- **确定性观测（P1 线索，留给 L2 会话排查）**：旧配方两次 `--scenario all` 中 `collection-native.png` 两次不一致（old1 830565… vs old2 f4627…；第三次 all 又回到 830565…，单场景复跑两次都稳定 f4627…），contact.png 随之不同；即 all 双跑并非 100% 零差异。这是「确定性门禁不能省、但要用哈希证据比对而不是靠重复跑」的直接证据：v0.3.1 的规则是「单跑 + 与上一轮已接受 manifest 的 sha256 比对」，成本 ≈1s，仍能抓住该类差异；需要 L2 会话用 snapshot-check 定位（固定时钟/存档残留/异步帧）后修复。
- 复跑命令（本机）：见下方 §6.1；换机器时把时间当趋势而非绝对值。

### 6.1 复跑脚本

```bash
# 精简版：分别计时新旧配方（需先在该仓库准备好 shots/ 与浏览器环境）
cd /root/workspace/xiangqi-master
# 旧配方
time npm test; time node tools/snapshot.mjs --scenario all --dpr 2; \
  time node tools/snapshot.mjs --scenario all --dpr 2; time node tools/browser-verify.mjs; \
  time node tools/bench.mjs; time node tools/aibench.mjs; time node tools/verify.mjs
# 新配方
time node --test --test-reporter=tap test/*.test.js > /tmp/test.tap
time node tools/snapshot.mjs --scenario all --dpr 2
time node tools/browser-verify.mjs; time node tools/bench.mjs; time node tools/aibench.mjs
# 证据校验：test TAP 通过数 + shots/meta.json 场景数 + 场景 PNG sha256 与上轮 manifest 比对
```

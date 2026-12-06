# reference · iteration：一轮迭代的完整流程

> 目标：从目标到可交接的增量，Lead 与队友并行但不互相踩；每一步都有可验收证据。

## 1. 开工（Lead，≤10 分钟）

1. 读 AGENTS → HANDOFF → state → `metaf status`；向用户复述阶段/目标。
2. 目标写进 `project/state.json` 的 goals/nextActions。
3. 拆任务卡：`metaf task new --title ... --role ... --scope ... --acceptance ...`。
4. 需要接口/格式改动：先冻结契约（`contracts/` 或 `docs/CONTRACT.md`）。
5. 开 worktree/分支（每写域一个），派队友并给任务 id。

## 2. 任务卡与上下文包

- 卡必备：title/role/goal/status/scope/acceptance/depends/branch/worktree。
- scope 是文件/目录前缀；acceptance 是命令+期望。
- `metaf task pack <id>` 生成 ≤120 行上下文包：目标/写域/约束/验收/反馈上下文/文件大纲/验证命令/报告格式。
- 队友开局：读包 → claim 任务 → 回三行确认（已读/先做/预计）。

## 3. 并行纪律

- 写域两两不重叠（含测试/文档/配置/生成物）；依赖用 `depends` 串行。
- 每个队友只改自己 worktree 的 scope；跨域先消息 Lead。
- 共享任务板与仓库任务卡都 claim；完成时用最新 revision complete。
- 小步提交：每 commit 可运行；message `type(scope): subject`。

## 4. 自测与证据（队友）

    # 先按 spec/07 §2.5 选档：docs/反馈轮 fast gate；引擎/UI/发布 full gate
    npm test                      # 全量 1 次（不要重复跑）
    node bin/metaf.mjs check      # 契约/格式
    npm run <verify/screenshot>   # 领域验收（adapter acceptanceHints）；verify 只校验证据，不重跑 test/快照

- full gate 追加：计时/历史 flake 子集**串行 3 次**、dpr2 终图、发布前独立审计（spec/07 §2.5）。
- 同一 suite 一轮只执行一次：test JSON / 快照 meta+hash / bench JSON 一次产出，后续门禁只校验证据与哈希（spec/07 §6.5）；跳过项写「跳过什么/为什么/风险」进报告/retro。
- 报告给 Lead：branch + commits + 文件清单 + 验证命令与数字 + 兼容性 + 风险/未完成；另加一行「本轮档位 + suite×次数 + 复用了哪些证据」。
- 卡住 >15-20 分钟发三行状态；不要静默硬扛。

## 5. Lead 集成与验收

1. 逐分支读 diff，确认只含写域文件。
2. 在临时分区合成，跑全量 test/check/doctor + 领域验收（截图/数据）。
3. 冲突：保留双方语义；契约冲突先协调再改。
4. 合并后：更新 health → `metaf retro` → 补任务卡关闭。

## 6. 收尾：retro 与 handoff

    node bin/metaf.mjs retro --notes "本轮一句话" --next "下一步" \
      --friction "tooling: xxx" --feedback F-...
    node bin/metaf.mjs handoff
    node bin/metaf.mjs handoff --check

- retro 必含：commits（自动）、summary、completed、frictions（tag+severity+建议）、metrics、next。
- handoff 必过：≤160 行、无 TBD/TODO、§0 可粘贴、§2 下一步可执行。
- 给用户：新会话第一句「读 HANDOFF.md 和 AGENTS.md，从 §2 继续」。

## 7. 检查清单

- [ ] 目标同时进 state 和任务卡，验收口径先写。
- [ ] 每个队友写域不重叠、只拿任务包。
- [ ] 每个里程碑有 commit + 验证数字。
- [ ] Lead 亲自跑最终验收。
- [ ] retro 在 handoff 之前；frictions 不空。
- [ ] `handoff --check` exit 0；用户拿到开场白。

## 8. 常见坑

- 任务卡无验收标准 → 做完不知道算不算完。
- 先写代码后补契约 → 并行即返工。
- Lead 不 review 直接合并 → 冲突和回归在合并后暴露。
- retro 写成流水账、next 为空 → 下一轮无法开始。

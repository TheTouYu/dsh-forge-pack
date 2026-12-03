# reference · bootstrap：新项目从 0 到第一轮迭代

> 目标：`init` 之后 10 分钟内能跑 `status/handoff/check`，并建立第一张可验收任务卡。

## 1. 创建

    node bin/metaf.mjs init --kind <generic|game|app|lib|research|toolbox> \
      --name <name> --dir ../<name> [--git-init] [--json]

- kind 决定 adapter（game→game，toolkit→toolkit，其余→generic；可用 `--kind` 覆盖）。
- 已存在的目录只有 `--force` 才覆盖；不要对已有仓库用 `init`，用 `adopt`。
- init 会生成：`AGENTS.md`、`README.md`、`project/`（config/state/debt/journal）、`metaf/`（vendored kit）、`.metaf/`（版本元数据）。

## 2. 填真实信息（不要留模板占位）

1. `project/config.json`：name/kind/adapter/keyFiles/handoff/health/acceptance。
   - `keyFiles` 写真正的入口文件（≤12 条）。
   - `health` 写可执行的测试/验收命令。
   - `acceptance[]` 每条 id+cmd+kind（test/verify/screenshot/data/perf/manual）。
2. `project/state.json`：phase、goals、nextActions、constraints、knownRisks、nextSessionPrompt。
3. `AGENTS.md`：保留 `<!-- forge:constraints:start/end -->` 标记块（≤25 行），改成自己项目的约束。
4. `project/debt.json`：先空着，有问题再记。

## 3. 验证接入

    node bin/metaf.mjs status
    node bin/metaf.mjs check
    node bin/metaf.mjs handoff && node bin/metaf.mjs handoff --check
    node bin/metaf.mjs doctor

三个命令都通过，才算接入完成。doctor 有 error 先修，warning 记录到 debt。

## 4. 第一轮迭代

1. 用用户原话写目标 → state.goals/nextActions + `metaf task new`。
2. 并行前先冻结接口契约（放 `docs/CONTRACT.md` 或 `contracts/`）。
3. 每个写域一个 worktree/分支；队友只拿 `metaf task pack <id>`。
4. 验收 → `metaf retro` → `metaf handoff`。

## 5. 验收清单

- [ ] `status` ≤40 行且信息真实。
- [ ] `check` error=0。
- [ ] `handoff --check` exit 0，无 TBD/TODO。
- [ ] adapter 与 kind 匹配；acceptance 命令可执行。
- [ ] 新会话只读 AGENTS+HANDOFF+state 能开工。

## 6. 常见错误

- 用 init 覆盖已有仓库（应该 adopt）。
- config/state 留着模板内容，status 输出全是假的。
- health 命令不可执行，check 的 acceptance-cmds 变红。
- 先写代码后补记忆层，接入成本翻倍。

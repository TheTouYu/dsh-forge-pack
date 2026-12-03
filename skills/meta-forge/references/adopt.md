# reference · adopt：把已有项目接入 Lab OS

> 目标：不动源码，只补记忆层；10 分钟内 `doctor` 无 error，之后可持续迭代与交接。

## 1. 接入

    node bin/metaf.mjs adopt --dir ../existing-repo [--kind <kind>] [--name <name>] [--force] [--json]

- 只补缺失：`AGENTS.md` 追加约束块（已有标记块则跳过）、`project/` 骨架、`feedback/`、`HANDOFF`、vendored `metaf/`+`.metaf/`。
- `package.json` 存在时补 `metaf:*` 脚本；**不覆盖**已有脚本。
- 冲突文件默认保留原样并提示，不静默覆盖；`--force` 才覆盖（谨慎）。
- 已有项目 `kind` 判断：游戏→game、工具套件→toolkit、应用→app、库→lib、研究→research，其余 generic。

## 2. 补验收口径

1. 读项目现有测试/构建命令，写进 `project/config.json` 的 `health`。
2. 按 adapter 的 acceptanceHints 补 `acceptance[]`：
   - game：test/verify/screenshot/data/perf；app：test/verify/screenshot；lib：test/verify/data；research：test/data/manual。
3. 关键入口文件写进 `keyFiles`（check 的 keyfiles 依赖它）。

## 3. 体检与修复

    node bin/metaf.mjs doctor [--json]     # 文件缺失/schema/HANDOFF 新鲜度/kit 版本/adapter/验收命令
    node bin/metaf.mjs check               # schema/handoff/keyfiles/agents-block/feedback-refs/health-drift

- error：必须修（缺 config/state、schema 版本错、adapter 非法等）。
- warning：进 `project/debt.json` 或下一轮任务卡，不当场无限修。
- 只读边界：adopt 不改被接入项目的源码/构建配置语义；不确定的操作先问用户。

## 4. 首次交接

    node bin/metaf.mjs handoff
    node bin/metaf.mjs handoff --check

检查 §0 开场白、§2 下一步、§6 验证与证据、§9 git 元数据；外部证据（导出文件/截图/日志）给可读副本路径。

## 5. 升级与回滚

    node bin/metaf.mjs upgrade --check      # 版本/漂移（有漂移 warning，不 fail）
    node bin/metaf.mjs upgrade --dry-run    # 列将变化的文件
    node bin/metaf.mjs upgrade              # 默认拒绝覆盖本地修改过的 kit 文件
    node bin/metaf.mjs upgrade --force      # 确认要覆盖本地修改时才用

- 升级前 commit 或备份；升级后跑 `doctor` + `npm test` + `metaf check`。
- 想退出：删除 vendored `metaf/` 与 `.metaf/`，项目恢复原状（记忆文件可保留）。

## 6. 验收清单

- [ ] `metaf doctor` 无 error。
- [ ] `metaf check` error=0；warning 已记录。
- [ ] `handoff --check` exit 0。
- [ ] 源码零改动（git diff 只含记忆层/脚本）。
- [ ] 升级路径可用（`upgrade --check` 能报版本）。

## 7. 常见错误

- 用 init 重造已有仓库（会覆盖结构，应该 adopt）。
- 强行让老项目改源码迁就工具（违反只补记忆层）。
- 忽略 doctor 的 kit 漂移，越晚升级越难。
- 把外部证据写成不可读的缓存 URI，新会话打不开。

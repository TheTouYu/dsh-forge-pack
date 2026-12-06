# 适配器 · 通用项目（generic）

> 注册表：`lib/core/adapters.mjs` 的 `ADAPTERS.generic`。适配器是**数据 + 约定**，不是代码插件；新增/修改领域先改注册表再改本文件。

| 字段 | 值 |
| --- | --- |
| name | `generic` |
| label | 通用项目 |
| requiredProjectFiles | `[]` |
| checks | `[]` |
| acceptanceHints | `test, verify` |
| acceptanceRequired | `test`（v0.3 adapter-hints 必填；缺失 warning） |
| templates | `templates/generic/` |
| experience | `true`（参与跨项目经验聚合） |

## 1. 适用场景

- 还没有明确领域特征的新项目、内部工具、文档/流程仓库。
- 先跑通记忆层与检查，等领域特征稳定后再决定是否换成更具体的 adapter。
- 不绑定任何领域验收；验收口径由项目自己在 `config.acceptance` 里声明。

## 2. 接入清单

1. `metaf init --kind generic --name <n> --dir <dir>`（或 `adopt` 已有仓库）。
2. 填 `project/config.json` 的 keyFiles/handoff/health/acceptance。
3. 写 `project/state.json`：phase/goals/nextActions/constraints/knownRisks。
4. `metaf status` / `metaf check` / `metaf doctor` 全绿。
5. 建第一张任务卡，按 07-acceptance 的 test/verify 维度验收。

## 3. 验收建议

- 至少一条 test（可自动跑）与一条 verify（端到端/自查命令）。
- 没有 UI 就不强制 screenshot；有产出物时用 data/manual 维度。
- 验收命令必须真实可执行，写进 `health` 与 `acceptance[]`。

## 4. 模板与生成

- init/adopt 使用 `templates/generic/**` 作为骨架；缺失时回退通用骨架。
- `project/config.json` 的 `adapter` 字段写 `generic`；缺省时由 kind 推断（game→game，toolkit/toolbox→toolkit，app/lib/research→同名，其余 generic）。
- 验收条目写进 `acceptance[]`，每条含 `id/cmd/kind/artifact`；kind 用 `test/verify`。

## 5. 检查项

- 无领域附加检查；`adapter-hints` 必填 `test`（缺失 warning），`verify` 缺失只进 detail。
- 其余由 `metaf check` 的通用检查（schema/handoff/keyfiles/agents-block 等）兜底；门禁覆盖见 contracts/FORMATS.md §12。

## 6. 案例与参考

- 案例：无独立真实案例；作为 init/adopt 的默认起点与各项目接入前的过渡态。
- 参考：`skill/meta-forge/references/bootstrap.md`、`references/adopt.md`。

## 7. 反模式

- 把所有项目都当 generic，长期不补领域验收（截图/数据/性能）。
- 用 generic 逃避适配器选择；领域特征明确后应切换 adapter。

# 适配器 · 库/SDK（lib）

> 注册表：`lib/core/adapters.mjs` 的 `ADAPTERS.lib`。适配器是**数据 + 约定**，不是代码插件；新增/修改领域先改注册表再改本文件。

| 字段 | 值 |
| --- | --- |
| name | `lib` |
| label | 库/SDK |
| requiredProjectFiles | `[]` |
| checks | `["lib-acceptance"]` |
| acceptanceHints | `test, verify, data` |
| acceptanceRequired | `test`（v0.3 adapter-hints 必填；缺失 warning） |
| templates | `templates/lib/` |
| experience | `true` |

## 1. 适用场景

- 库、SDK、CLI、协议实现：核心是 API 契约、语义化版本、向后兼容。
- 典型：引擎/资产套件等被别人依赖的代码。

## 2. 接入清单

1. `metaf init --kind lib` / `adopt --kind lib`；确认 `adapter: "lib"`。
2. 写 `contracts/` 或 `docs/CONTRACT.md`：导出面、错误语义、版本策略。
3. `acceptance[]`：test、verify（导出面/类型/构建）、data（基准/兼容性矩阵）。
4. API 快照/预算纳入检查（`metaf check --update-api` / `--update-budgets`）。
5. 破坏性变更先改契约 + major bump + 迁移说明。

## 3. 验收建议

- test：单元 + 契约测试（导出面、错误码、边界）。
- verify：构建/打包/类型检查；导出面与快照一致。
- data：benchmark 基线、兼容性矩阵、体积/性能数字。
- 旧版本兼容用例必须常驻；破坏性变更要有迁移路径。

## 4. 模板与生成

- init/adopt 使用 `templates/lib/**` 作为骨架；缺失时回退通用骨架。
- `project/config.json` 的 `adapter` 字段写 `lib`；缺省时由 kind 推断（game→game，toolkit/toolbox→toolkit，app/lib/research→同名，其余 generic）。
- 验收条目写进 `acceptance[]`，每条含 `id/cmd/kind/artifact`；kind 用 `test/verify/data`。

## 5. 检查项

- 声明检查 id：["lib-acceptance"]（`metaf check` 的 `adapter-required` 校验适配器一致性；领域检查的具体实现由套件/项目提供）。
- `adapter-hints` 必填 `test`；`verify`/`data` 缺失只进 detail（info，不产生 warning）。

## 6. 案例与参考

- 案例：v0.1 暂无独立真实案例；`templates/lib/` 为脚手架自测。
- 参考：spec/03 契约/预算/版本；contracts/CLI.md 的 vendored kit 模式。

## 7. 反模式

- 破坏性改 API 不升 major、不写迁移说明。
- 导出面快照只加不减，预算失控。
- 只测 happy path，不测错误码/兼容。

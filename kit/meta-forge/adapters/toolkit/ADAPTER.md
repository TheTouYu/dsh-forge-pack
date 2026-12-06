# 适配器 · 工具套件（toolkit）

> 注册表：`lib/core/adapters.mjs` 的 `ADAPTERS.toolkit`。适配器是**数据 + 约定**，不是代码插件；新增/修改领域先改注册表再改本文件。

| 字段 | 值 |
| --- | --- |
| name | `toolkit` |
| label | 工具套件 |
| requiredProjectFiles | `[]` |
| checks | `["toolkit-self-host"]` |
| acceptanceHints | `test, verify, data` |
| acceptanceRequired | `test`（v0.3 adapter-hints 必填；缺失 warning） |
| templates | `templates/toolkit/` |
| experience | `true` |

## 1. 适用场景

- 工具链/开发套件（如 MetaForge 自己、GameForge）：核心是自举、零依赖、可 vendored、可升级。
- 要求"自己用自己"：本仓库的 status/handoff/check/metrics 必须能跑通。

## 2. 接入清单

1. `metaf init --kind toolkit` / `adopt --kind toolkit`；确认 `adapter: "toolkit"`。
2. 写 `package.json` scripts（metaf:status/handoff/retro/task/feedback/check/lab/metrics/doctor）。
3. 契约冻结：CLI/格式/API 快照；检查 id 全套。
4. `acceptance[]`：test（全量）、verify（自举命令）、data（元指标/基准）。
5. 自举验证：在本仓库跑 status/handoff/check/metrics，且对被接入项目只读聚合。

## 3. 验收建议

- test：全量单测 + 契约/格式校验。
- verify：自举命令（status/handoff --check/check/doctor）与技能结构检查。
- data：元指标（见 spec/08）、bench/行数/覆盖率数字。
- 兼容红线：LAB_OS v1 只读解析；零依赖（只用 node: 内置模块）。
- vendor 升级路径（upgrade --check/--dry-run/--force）必须可用。

## 4. 模板与生成

- init/adopt 使用 `templates/toolkit/**` 作为骨架；缺失时回退通用骨架。
- `project/config.json` 的 `adapter` 字段写 `toolkit`；缺省时由 kind 推断（game→game，toolkit/toolbox→toolkit，app/lib/research→同名，其余 generic）。
- 验收条目写进 `acceptance[]`，每条含 `id/cmd/kind/artifact`；kind 用 `test/verify/data`。

## 5. 检查项

- 声明检查 id：["toolkit-self-host"]（`metaf check` 的 `adapter-required` 校验适配器一致性；领域检查的具体实现由套件/项目提供）。
- `adapter-hints` 必填 `test`；`verify`/`data` 缺失只进 detail（info，不产生 warning）。门禁覆盖（`config.checks`）见 contracts/FORMATS.md §12：项目可把本仓库关键检查升 error，契约检查不允许 off。

## 6. 案例与参考

- 案例：MetaForge 自身自举（本仓库，kind=toolkit）；game-forge 的 LAB_OS v1 兼容只读聚合。
- 参考：spec/08 元指标；skill/meta-forge/references/metrics.md；ADR-0003。

## 7. 反模式

- 工具自身跑不通自己的命令（不自举）。
- 加运行时依赖破坏 vendored 可移植性。
- 升级机制直接覆盖本地修改。
- 元指标只算不用、永远绿。

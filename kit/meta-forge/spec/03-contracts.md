# 03 · 契约、检查、预算与版本

> 落地原则 2（契约先行）、3（可执行优于描述）、5（单一真相源）。契约不是文档装饰：它必须有校验器、有预算、有版本，冲突时以契约为准。

## 1. 契约的层级

| 层 | 文件 | 谁维护 | 冻结方式 |
| --- | --- | --- | --- |
| 方法层 | `spec/00..08` | Lead/文档写作者 | 与原则一致即可，改动随 ADR |
| CLI/数据契约 | `contracts/CLI.md`、`contracts/FORMATS.md` | Lead | 冻结 v1；破坏性改动先改契约 |
| 领域契约 | 各项目 `docs/CONTRACT.md` | 该项目 Lead | 版本号 + 增补章节 |
| 团队约定 | `AGENTS.md` 的约束标记块 | Lead | `<!-- forge:constraints:start -->` 成对标记 |
| 决策记录 | `project/decisions/ADR-*.md` | Lead | Accepted 才生效 |

冲突处理：实现与契约冲突 → 以契约为准；契约与真实需求冲突 → 先写 ADR 说明，再改契约与版本，最后改代码。

## 2. 一份好契约的四个要素

1. **接口/格式**：字段、枚举、必填/可选、ID 规则、时间格式、排序规则。
2. **兼容性**：新增字段可选；未知字段保留；旧版本文件必须可读；只读边界写清楚。
3. **错误语义**：退出码（0/1/2/3）、中文错误前缀、修复建议（「（修复：...）」）。
4. **可执行验收**：对应 check id 与测试；不能只写"应该"。

## 3. 冻结流程（Lead 执行）

1. 草案进 `contracts/` 或 ADR，列出备选与否决理由（避免回头复议）。
2. 标注版本与冻结日期：`冻结 v1`。
3. 同步落 schema 校验器（`lib/core/schema.mjs`）与夹具测试。
4. 通知所有写域：只读契约，按契约实现；跨域问题先消息。
5. 之后任何字段/语义变更：RFC/ADR → 版本 bump → 迁移与测试 → 通知。

## 4. 可执行检查（metaf check）

- 检查分类（id）：`schema-*`、`handoff-structure`、`handoff-freshness`、`keyfiles`、`agents-block`、`feedback-refs`、`health-drift`、`kit-drift`、`adapter-required`、`acceptance-cmds`、`experience-records`、`api-snapshot`、`budgets`。
- 输出：每行「✓/⚠/✗ id：detail」+ 统计；有 error → exit 1；`--strict` 下 warning 也 exit 1。
- `--json` 输出 `{ok, errors[], warnings[], checks[]}`，机器可读，stdout 只允许一个 JSON。
- 每条检查必须可定位（path + message）并给修复命令。
- `--update-api` / `--update-budgets` 只更新快照/预算基线，不掩盖其他错误。

## 5. 预算（ratchet 棘轮）

| 对象 | 预算 | 测量 | 超限动作 |
| --- | --- | --- | --- |
| HANDOFF | ≤160 行 | `metaf handoff` | 移内容到契约/ADR |
| 任务上下文包 | ≤120 行 | `metaf task pack` | 缩减文件大纲、外链契约 |
| status | ≤40 行 | `metaf status` | 只留数量与 top 几条 |
| AGENTS 约束块 | ≤25 行 | `check agents-block` | 合并同义约束 |
| API 快照 | 不减少导出面 | `--update-api` | 破坏性变更走 major |
| 文件行数基线 | 只减不增 | `--update-budgets` | 有意重构时提高并记 retro |

规则：预算基线只能"有意地"提高；提高必须在 retro 写理由；不得为了变绿而放宽预算。

## 6. 版本

- **semver**：major = 破坏契约/语义；minor = 新增命令/可选字段；patch = 修复。
- 三类版本分开记：`kitVersion`（工具套件）、`schemaVersion`（数据格式）、领域 `configVersion`（如 AI 参数/关卡配置）。
- vendored kit：`.metaf/config.json`（kitVersion/installedAt/sourcePath/template）+ `.metaf/manifest.json`（文件 sha256）。
- `metaf upgrade --check` 报告漂移；`--dry-run` 列文件；默认拒绝覆盖被本地修改的文件，`--force` 才覆盖。
- 数据迁移：旧 schema 必须可读；不兼容时写迁移脚本 + 备份 + 迁移后跑 `metaf check`。

## 7. 检查清单

- [ ] 新增字段先写进 `contracts/FORMATS.md` 并加校验器，再写代码。
- [ ] 破坏性改动有 ADR/版本 bump/迁移说明。
- [ ] 契约文件已冻结并被所有写域读过（写域开工确认里能复述）。
- [ ] `metaf check` 在合并前是绿的（error 为 0）。
- [ ] 预算超限有记录与理由。
- [ ] 契约变更已经通知到会受影响的队友/项目。

## 8. 反模式

- 代码先行、契约后补，实现细节变成事实标准。
- 校验器只给 warning，永远绿——检查变形式主义。
- 用文档描述替代可执行检查；"应该没问题"当兼容性结论。
- 预算只加不减，HANDOFF 越写越长。
- 契约改动不发通知，队友按旧字段实现造成返工。
- 升级直接整目录覆盖，冲掉项目本地修改。

# 适配器 · 研究/实验（research）

> 注册表：`lib/core/adapters.mjs` 的 `ADAPTERS.research`。适配器是**数据 + 约定**，不是代码插件；新增/修改领域先改注册表再改本文件。

| 字段 | 值 |
| --- | --- |
| name | `research` |
| label | 研究/实验 |
| requiredProjectFiles | `[]` |
| checks | `["research-acceptance"]` |
| acceptanceHints | `test, data, manual` |
| acceptanceRequired | `test`（v0.3 adapter-hints 必填；缺失 warning） |
| templates | `templates/research/` |
| experience | `true` |

## 1. 适用场景

- 研究、实验、数据分析、benchmark 复现：核心是可复现性与证据链。
- 结论必须绑定数据、脚本、参数与样本量。

## 2. 接入清单

1. `metaf init --kind research` / `adopt --kind research`；确认 `adapter: "research"`。
2. 数据/脚本路径写进 `keyFiles` 与 `state.evidence[]`（可读副本）。
3. `acceptance[]`：test、data、manual（人工评估口径）。
4. 样本量/筛选规则/局限写进 retro 与 README，避免过度结论。
5. 结论与决策进 ADR；可复现命令进 health。

## 3. 验收建议

- test：脚本/清洗/指标计算的可重复测试。
- data：样本量、筛选规则、基线与误差；结果可由固定命令复现。
- manual：主观评估项写清口径与评审人，不伪造数字。
- 数据不足时标注"方向参考"，不写"已验证"。

## 4. 模板与生成

- init/adopt 使用 `templates/research/**` 作为骨架；缺失时回退通用骨架。
- `project/config.json` 的 `adapter` 字段写 `research`；缺省时由 kind 推断（game→game，toolkit/toolbox→toolkit，app/lib/research→同名，其余 generic）。
- 验收条目写进 `acceptance[]`，每条含 `id/cmd/kind/artifact`；kind 用 `test/data/manual`。

## 5. 检查项

- 声明检查 id：["research-acceptance"]（`metaf check` 的 `adapter-required` 校验适配器一致性；领域检查的具体实现由套件/项目提供）。
- `adapter-hints` 必填 `test`；`data`/`manual` 缺失只进 detail（info，不产生 warning）。

## 6. 案例与参考

- 案例：v0.1 暂无独立真实案例；`templates/research/` 为脚手架自测。
- 参考：spec/07 §4 数据验收；spec/05 经验回流（结论上浮门槛）。

## 7. 反模式

- 结论先行、数据后补；或删掉失败实验。
- 样本量/筛选规则不写，别人无法复现。
- 用单次结果当普遍规律。

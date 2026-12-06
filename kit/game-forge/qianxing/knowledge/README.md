# qianxing/knowledge · 千星知识库

> 本目录是 GameForge 千星适配层的**唯一事实来源**：能力目录、限制/预算、节点目录、客户端控件/Lua API 与宿主能力矩阵。
> 约束：所有条目必须可回源（官方 doc id + URL）；**禁止手改数值、禁止编造 API**；生成物优先于聊天记忆。
> 总览文档：`docs/QIANXING-CAPABILITIES.md`（能力）、`docs/QIANXING-LIMITS.md`（限制与预算）；节点/控件/Lua/宿主文档由 Q2-Q4 提供。

## 1. 文件清单

| 文件 | 用途 | 维护 |
| --- | --- | --- |
| capabilities.json | 能力目录：模式/实体/组件/战斗/内容/界面/外围/逻辑/编辑器 + 7.1 客户端控件能力面 + knownGaps | Q1（本文件 README 的规则） |
| limits.json | 限制与适配预算：原句 rules、编辑项范围限制 editItemLimits、area 预算 budgets、未公布值 gaps | Q1 |
| nodes.json | 节点目录（identifier/ID/端/引脚/说明） | Q2 |
| client-api.json / ui-controls.json / lua-recipes.json | 客户端控件类、Lua API、配方 | Q3 |
| host-capabilities.json | xgenshin-ts 命令面与客户端控件支持矩阵（宿主口径，非官方） | Q4 |
| capability-ledger.json | 能力账本（tier/status/evidence，发布门禁用；由 capabilities + host-capabilities 派生） | 集成线（T-20261204-18） |
| command-catalog.json | 宿主 40 命令机器目录（name/sourceLine/参数面；plan/apply 消费） | 集成线 |
| graph-mounts.json | 节点图挂载口径（6 法 + 11 事件行 + 9 图类 + 9 断言；ADR-0005） | 集成线 M5 |
| ledger-evidence.json | 能力账本的机器证据索引（证据路径/命令；不是宿主快照） | 集成线 |
| shapefit-env.json | primitive/Go 工具链环境清单（自带 provenance；非宿主派生） | lua 线 shapefit（T-20261204-26） |
| asset-selection.schema.json | 千星资源选型契约（assetId/kind/预览 URL）的 JSON Schema | lua 线 assets（T-20261204-27） |
| sources.json | 官方 URL/镜像 commit/宿主版本快照（戳的源头）+ hostKnowledge[14] 引用索引 | Lead |
| host-migration.json | 宿主 38 技能 / 99 工具文件 + 3 目录 / 14 知识主题的迁移矩阵（status/evidence/reason；吸收账本来源；带 hostCommit + hostRepoHead=93957ae5） | absorb-code（T-20261206-04） |
| field-notes.json | 真实会话事故库 37 条（用户原话/真因/修复/套件防线/证据/门禁；P0-P4）；由 scripts/qianxing-field-notes.mjs 生成 docs/QIANXING-FIELD-NOTES.md | Lead（真实反馈回流） |
| index.mjs | 容错加载器：loadKnowledge / findCapability / findNode / clientControls | Lead（Q1 不改） |

当前共 **16 个 JSON**（6 个 host 派生 + host-migration + sources + 8 个非 host 派生/证据/schema/事故库，见 §4.1 豁免表）。

## 2. capabilities.json schema（schemaVersion=1）

顶层字段：`schemaVersion, generatedAt, source, editorVersion, counts, modes, entityTypes, components, combat, content, ui, periphery, logicSystem, editorFeatures, workflow, clientControls, knownGaps, entries, upgrade`。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| schemaVersion | number | 当前为 1 |
| source / editorVersion | object/string | 官方入口、客户端 API doc、语料镜像 sha、编辑器版本（7.2，2026-11-04 更新） |
| counts | object | doc 条目数、各 section 条目数、模式矩阵行数、itemsWithLimits 等 |
| modes | object | `超限模式`/`经典模式` 对象（playerRange/summary/exclusiveFeatures/doc）+ `differenceMatrix`（20 行）+ `compatibility`（gil/gia 不互通）+ `note` + `sourceDocs` |
| entityTypes | array | 核心实体 14 / 实体属性 8 / 场景标记 2，group 字段区分 |
| components | array | 实体可挂载组件 36，group=基础/运动/碰撞与命中/计时/表现/信息展示/交互/资源/状态/物理扰动/数据/战斗辅助 |
| combat / content / ui / periphery | array | 战斗 18 / 内容经济 7 / 服务器界面控件 25 / 外围 12，group 子分类 |
| logicSystem | array | 节点图系统 + 高级概念与数据结构（44）；节点级数据在 nodes.json |
| editorFeatures | array | 编辑器功能与教程附录（51），group=导读与界面/教程与附录/编辑与排障/外围系统 |
| workflow | array | 8 步构建流水线（流程定义，不是文档条目） |
| clientControls | object | 7.1 客户端控件 11 类（name/className/code/kind/sides）+ 3 条影响面 + 指向 Q3 的说明 |
| knownGaps | array | 版本缺口/设计缺口/未公布数值/域边界（7 条，带 doc+url） |
| entries | array | 全量文档目录（272 条，doc/title/summary/keywords/scope） |

section 内每个 item 的字段：`id, name, category, group, scope, summary, keyProps, keywords, doc, url`，可选 `limits`（条目级上限数组）、`limitsDoc/limitsUrl`、`sides`。
- `id` 默认等于 doc id；同一 doc 派生多条能力记录时追加 `-2`/`-3` 去重。
- `keyProps` 是 `keywords` 的别名（便于适配器取词）；两者同时保留。
- `limits[].limitRef` 指向 `limits.json.editItemLimits.items[].id`。
- `sides` 只登记官方明确的作用侧（当前仅客户端控件 = 客户端）。

## 3. limits.json schema（schemaVersion=1）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| known | object | 已确认值：players、modes 摘要、note |
| rules | array | 162 条限制语义原句（area/doc/url/statement），保留生成器抽句，供回源 |
| editItemLimits | object | doc=mh74ae9fsg8i + url + count=158 + byArea（启发式检索分区）+ items；每行 name/value/unit/note/area |
| budgets | object | players/entities/ui/logic/content/load/riskChecks/workflow + adapterTargets；每条带 value/unit/doc/url/statement 或 limitRef |
| budgets.adapterTargets | object | policy/factor/items：`floor(官方上限 × 0.8)`，12 条，明确「本模块保守预算，非官方数值」 |
| gaps | array | 官方未公布数值：value=null + note + doc/url |
| counts / upgrade | object | 统计与 Q1 升级记录 |

口径：**官方上限 ≠ 目标值**。适配器用 adapterTargets 预警；校验器超标输出 warning（不阻断），`--gate` 时按严重级处理。

## 4. 来源与追溯规则

1. `doc` 必须是官方语料中存在的 doc id（文件名前缀），`url = https://act.mihoyo.com/ys/ugc/tutorial/detail/<doc>`。
2. 官方未写明的值一律 `null + note`，禁止推导/编造；公开数据缺失时宁可留空。
3. 宿主（xgenshin-ts）、社区镜像等二手口径必须写 `source` 字段并标注「宿主口径/非官方」，不得混入官方条目。
4. 节点图 identifier/ID、控件类名/code、Lua API 等机器事实以 Q2/Q3 产物与宿主 definitions 为准。

### 4.1 戳策略与豁免表（2026-12-06 合流统一）

- **host 派生 JSON（6 个）**必须带 `hostCommit` + `hostRoot`，且等于 `sources.json` 的同名字段：
  capabilities / limits / nodes / client-api / ui-controls / host-capabilities。
  其中 host-capabilities 还要求顶层 `hostCommit`、`host.commit` 与 `verification.hostCommit` 三处同值。
- **只要求 hostCommit 的宿主派生**（不要求 hostRoot）：capability-ledger / command-catalog / graph-mounts / host-migration。
  host-migration 另带 `hostRepoHead=93957ae5`（实采 HEAD）与 `hostRootRef`（引用 sources.json#hostRoot，不复制绝对路径）。
- **非宿主派生新 JSON 必须豁免**：field-notes（真实会话事故库，不是宿主快照）在知识门禁的 STAMP_EXEMPT 登记理由；其余证据/schema 同理。
- **sources.json 是戳的源头**：自带 `hostCommit` / `hostRoot` / `hostToolchain.head`，其余文件对戳。
- **豁免表**（不盖 hostCommit，理由写在这里；测试会拒绝「既无戳又不在豁免表」的新增 JSON）：

| JSON | 类别 | 豁免理由 |
| --- | --- | --- |
| lua-recipes.json | 官方语料配方 | Q3 从官方 API 文档派生（可套用代码片段），不依赖宿主仓库源码；每条可回源 doc id/URL |
| asset-selection.schema.json | JSON Schema | qianxing/assets 的选型契约（字段定义），不是宿主能力快照 |
| ledger-evidence.json | 证据索引 | 能力账本的机器证据路径清单（experience/evidence、脚本命令），本身不是宿主快照 |
| shapefit-env.json | 机器环境事实 | primitive/Go/Node 探测结果与文件 sha256，非宿主派生；自带 `provenance{kind:"machine-environment", probedAt, tools[]}`，测试要求该 provenance 与理由存在 |

- **新增 JSON 规则**：要么进「host 派生」清单并盖戳，要么在本文豁免表登记理由；否则 `test/qianxing-knowledge.test.js` 直接失败（不是只在 review 里说）。
- **post-baseline 事实**：host-capabilities.json 的 `lua.variables` 记录宿主 0609efa7 才出现的脚本变量能力（带 `sinceHostCommit`），其余字段仍以 4b2e262d 为基线；**不得把 4b2e262d 的行号证据改戳 0609efa7**（assets_ui.ts / ui/src/create.ts 行号已偏移）。宿主当前 HEAD 已前进（93957ae5），漂移默认只告警，见 §6。

## 5. 维护规则（重要）

### 5.1 基线生成
```bash
node scripts/qianxing-knowledge-build.mjs [--corpus <官方语料目录>] [--out qianxing/knowledge]
```
生成 capabilities/limits/nodes/client-api/ui-controls/lua-recipes 的基线（含 entries、rules、doc 索引）。

### 5.2 Q1 后处理（基线不含，重生成后必须重新应用）
> 生成器头部（Lead 维护）已标注「重生成会覆盖 Q1 手工升级」警告；本节规则为权威入口，重生成后逐条重新应用。
1. 分类重排：components 只保留实体组件；战斗/内容/界面/外围拆到 combat/content/ui/periphery；复杂造物技能归 combat；预设点/路径归 entityTypes 场景标记；千星沙箱归 editorFeatures；补录通用组件（mhei6orvcbkm）。
2. 模式差异矩阵：`modes.differenceMatrix` 20 行 + `compatibility`（依据 mh29wpicgvh0 / mhvoc3rviq32）。
3. 7.1 客户端控件能力面：`clientControls`（11 类，取自 ui-controls.json）+ 3 条 impact，细节指向 Q3。
4. 编辑项范围限制结构化：解析 mh74ae9fsg8i 表格 → `limits.editItemLimits`（158 行）。
5. 适配预算归并：`limits.budgets`（5 个 area 表 + load/risk/workflow 规则）+ adapterTargets(0.8)。
6. knownGaps 补强 + entries 去重 id + keyProps/条目级 limits 回填 + counts/upgrade 更新。

### 5.3 新增/修改条目
1. 先确认官方文档存在（doc id + URL 可回源）；2. 放入正确 section 与 group；3. 写 doc/url/summary/keyProps（keyProps 可省略则回退 keywords）；4. 有数值上限的必须引用 `editItemLimits` 的 limitRef，不复制数值；5. 跑自检并提交 diff 审核。

### 5.4 官方语料更新
重跑基线生成 → 重新应用 5.2 后处理 → diff 审核（尤其 modeMatrix/known/limits 数字）→ 更新 `sources.json` 镜像 sha 与 editorVersion → 提交时在 commit message 标注「knowledge regen + Q1 postpass」。

## 6. 自检命令

```bash
node -e "for (const f of ['capabilities','limits']) JSON.parse(require('fs').readFileSync('qianxing/knowledge/'+f+'.json','utf8')); console.log('parse ok')"
# 回源：每条能力/限制的 url 必须等于 URL 模板 + doc，且 doc 在官方语料文件名中存在
# 门禁（默认）：8 文件结构 + host 派生戳一致 + 豁免表 + 文档计数；宿主 commit 漂移只告警
node --test test/qianxing-knowledge.test.js
# 严格漂移门禁：宿主 HEAD 必须等于 sources.hostCommit，不等即失败（发布前/对齐后跑）
QIANXING_STRICT_DRIFT=1 node --test test/qianxing-knowledge.test.js
wc -l docs/QIANXING-CAPABILITIES.md docs/QIANXING-LIMITS.md   # 验收线 ≤250 / ≤120
```

## 7. 版本记录

- v1（2026-12-04，Q1 q1-v1）：基线 commit 0a34739 之后做分类重排/模式矩阵/客户端控件登记/限制结构化/预算归并/knownGaps 补强；capabilityItems=217，editItemLimits=158，budgetItems=110，gaps=5。
- v2（2026-12-06，P0.5 合流统一）：文件清单补全到 14 JSON；新增 §4.1 戳策略/豁免表/新增 JSON 规则；host-capabilities 的 lua 段并入 0609efa7 脚本变量（post-baseline，4b2e262d 行号不动）；shapefit-env 增加 machine-environment provenance；门禁测试新增 `QIANXING_STRICT_DRIFT=1` 严格漂移开关；编号迁移（ADR 0005/0006→0007/0008、T-11/12/13→25/26/27）见 ADR-0009。

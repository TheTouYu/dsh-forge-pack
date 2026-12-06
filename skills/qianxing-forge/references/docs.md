# 文档导航、维护与反向路由（docs）

> 来源：宿主技能 `composite-docs-navigator`、`composite-docs-maintainer`、`reverse-skill-router`、
> `beyond-semantic-resource-reverse` @ 93957ae5 吸收；
> 套件侧：`README.md`、`docs/` 文档地图、`docs/QIANXING-HOST-KNOWLEDGE.md`（宿主 14 主题索引）、`scripts/check.mjs`。

## 何时用

- 「加载知识体系 / 加载 composite 知识」；任务涉及 composite 节点、`.gia/.gil`、mapId、nodeGraphId、注入、
  游戏内验证，但还不确定该读哪份文档。
- 需要判断「该查哪个 Context、哪份权威、证据分几层」。
- 文档写完后要更新索引/证据层级；或要反向查「哪份技能/文档覆盖了这个主题」。
- 未知语义资源（状态效果配置名等）无法当节点查时，需要抓包/差分反查。

## 输入

1. 任务信号（composite / GIA / 注入 / API 用法 / 文档维护 / 未知资源）。
2. 现有文档树（套件 `docs/` + 宿主 `docs/` + 技能 references）。
3. 证据层级：当前源码 / 真实 GIA / 历史交接 / 推测。

## 导航路由（吸收自 composite-docs-navigator）

| 任务信号 | 路由 | 先读 |
| --- | --- | --- |
| 加载知识体系 | Knowledge load | 知识清单 + 领域地图 + 证据层级（宿主三件套） |
| 项目总览 / 上手 | Project overview | `README.md` + `docs/ARCHITECTURE.md` + `docs/QIANXING.md` |
| DSL / TS 子集 / 起步 | User DSL | 宿主 `eslint-constraints.md` + `template-package.md` |
| TS → IR → GIA / 编译器 | Compiler pipeline | 宿主 `compiler-pipeline.md`；套件 `docs/QIANXING-ASSEMBLY.md` |
| `.gia` 差异 / wire / 反推 | Real GIA | 宿主 `real-gia-analysis.md` + `evidence-levels.md`；套件 `diff.md` |
| `defineComposite` / 调用流 | Composite/API | 宿主 `composite-api.md` |
| 节点/事件/枚举定义 | Definitions | 宿主 `definitions-vendor.md`；套件 `qianxing/knowledge/nodes.json` |
| mapId / `.gil` / inject | Map/injection | 宿主 `game-map-injection.md`；套件 `gil-ops.md` |
| 测试/构建/回归 | Testing | 宿主 `testing-validation.md`；套件 `docs/VERIFICATION-REFLECTION.md` |
| 引擎 API 用法/签名 | Engine API search | 宿主 docs-search（两个 collection） |

原则：**不因为触发本技能就通读无关参考**；命令能解决就留在命令路径，失败/歧义/明确要求调查时才加载文档。

## 来源优先级（不许合并成一个结论）

1. 真实 GIA / 真实地图观察 → 编辑器编码与观察到的文件结构。
2. 当前源码与测试 → 当前 gsts 行为。
3. 自动生成或回归 → 可复现性，不单独证明游戏行为。
4. 注入成功 → 注入器替换了目标，不证明行为正确。
5. 历史交接 → 决策与失败路径，不是当前 API 权威。
6. 推测 / TODO → 未验证假设。

来源冲突时：**说出冲突并验证**，不要融合成一个结论。

## 快路径 vs 全路径

- 快路径（只读、单一真实样本）：`decode 真实样本 → 写同构测试 → 生成当前输出 → 结构/wire diff → 定位 encoder →
  聚焦修复 → 聚焦回归`；出现多个可能根因/跨模块影响/地图操作时升级全路径。
- 全路径：读项目文档地图与治理 → 只读任务相关架构 → 读 `docs/composite-ir/index.md` 与 GIA 工具参考 →
  历史交接只作背景 → 先看源码与聚焦测试再改。

## 套件命令

```bash
node scripts/check.mjs                              # 文档链接/技能结构门禁
node --test test/suite-boundaries.test.js           # 文档数字与 JSON 一致
node bin/forge.mjs qianxing host detect --json      # 宿主是否可达（决定读哪层文档）
```

## 宿主 docs-search（只读）

```bash
npm --silent run docs:search -- "<问题>" --collection engine-api-usage --limit 5 --json
npm --silent run docs:search -- "<API/事件名>" --collection engine-api-signatures --limit 5 --json
```

- 只读，不授权注入/改游戏文件；`--include-history` 只在明确需要交接/历史时用。
- 搜索排名不等于证据等级；命中后仍要回到源码/真实样本核对。

## 文档维护（吸收自 composite-docs-maintainer）

- 改文档后同步索引/领域地图；覆盖不到的任务先补路由，不要静默当 composite 任务。
- 证据层级、状态与历史文档分开写；STATUS/handoff/commit 只是指针。
- 套件侧硬门禁：`node scripts/check.mjs`（相对链接 0 断链）、`node --test test/suite-boundaries.test.js`
  （`docs/QIANXING-SUITE.md` 的数字必须等于 JSON 计数）。

## 反向路由与语义资源（reverse-skill-router / beyond-semantic-resource-reverse）

- `reverse-skill-router` 的宿主 `SKILL.md` 为**空文件**（0 行，实测）：只保留「先按任务反向找技能/文档」的思想，
  没有可吸收的正文——不要假装它有一套路由表。
- 语义资源（状态效果配置名如 `1720001`、移动速率调整率等）**不是节点**：不要用节点查询硬凑 ID。
- 反查路径：`quickstart_diff_ipc.py` 起抓包 → `summarize_hablp_pcap.py` dump type1017 帧 →
  `status_frame_diff.py` 拆连续步骤 → 结论落实验目录 PROGRESS。命令与判据见 `diff.md`。

## 套件侧文档地图

| 文档 | 用途 |
| --- | --- |
| `docs/QIANXING.md` | 千星适配总览（分工、命令、产物、知识库） |
| `docs/QIANXING-SUITE.md` | 套件分层、支持矩阵、门禁与数据快照 |
| `docs/QIANXING-HOST-KNOWLEDGE.md` | 宿主 14 主题索引（正文不复制） |
| `docs/QIANXING-ASSEMBLY.md` | plan/apply、阶段顺序、证据分层 |
| `docs/QIANXING-LUA.md` / `QIANXING-CLIENT-API.md` | 客户端运行时与 API |
| `docs/QIANXING-GUIDE.md` / `SHAPEFIT.md` / `QIANXING-ASSETS.md` | 用户手册 / 图元拟合 / 资源目录 |
| `docs/VERIFICATION-REFLECTION.md` | L0–L3 验证栈口径 |

## 验收断言

- 文档引用的路径真实存在（`check.mjs` 通过）；新增文件进索引。
- 文档中的数字与 JSON/测试一致（`suite-boundaries.test.js`）。
- 报告写清：读了哪些文档、当前实现事实、真实 GIA/地图事实、历史/待定、安全确认状态。

## 宿主不可用时怎么办

| 本地可做 | 必须宿主/外部 |
| --- | --- |
| 套件 docs 导航、索引维护、链接门禁、JSON 知识查询 | 宿主 `docs/` 正文、`docs-search`、PKC、复合/GIA 权威文档 |

- 缺宿主时读 `docs/QIANXING-HOST-KNOWLEDGE.md`（标记 `referenced` 的条目不可读正文），
  不要用套件摘要冒充宿主原文。

## 已知限制

- 套件不复制宿主 PKC 运行时；Context/intent 路由只在宿主成立。
- 宿主文档与套件文档可能版本漂移（宿主 HEAD 93957ae5 vs 知识基线 4b2e262d）。
- 反向路由的宿主技能为空文件，实际路由靠本文的导航表补足。

## 报告模板（用这个收口）

1. 读了哪些文档/参考（路径）。
2. 当前实现事实（源码/测试）。
3. 真实 GIA/地图事实（文件 + 命令证据）。
4. 历史/待定与冲突。
5. 安全确认状态与下一步（一个动作）。

## 来源

- 宿主：`composite-docs-navigator/SKILL.md`（路由表、知识加载、来源优先级、快/全路径、docs-search）、
  `composite-docs-maintainer/SKILL.md`（维护与证据）、`reverse-skill-router/SKILL.md`（空文件）、
  `beyond-semantic-resource-reverse/SKILL.md`（抓包/反查脚本）@ 93957ae5。
- 套件：`docs/` 现有文档、`scripts/check.mjs`、`test/suite-boundaries.test.js`。

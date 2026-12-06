# QIANXING-SUITE · 千星游戏开发套件（单仓三层 + 双剖面）

> 状态：v0.1（2026-12-06，P1 契约与门禁落地）。决策依据 [QIANXING-SUITE-RFC.md](./QIANXING-SUITE-RFC.md)、ADR-0003/0004/0009。
> 机器契约：[../suite.json](../suite.json)；边界门禁：node scripts/check-boundaries.mjs；测试：test/suite-boundaries.test.js。
> 本文所有矩阵数字都由构建期脚本从 qianxing/knowledge/*.json 反算，并由 test/suite-boundaries.test.js 断言「文档数字 = JSON 计数」，防止文档漂移。

## 1. 定位与边界

GameForge 是一个套件、一条版本线、三个层与两个剖面。本文件只描述千星套件（L1）的对外契约；引擎/资产细节见 [CONTRACT.md](./CONTRACT.md)、[QIANXING.md](./QIANXING.md)。

- 同一份仓库同时服务两个使用场景（剖面）：canvas 剖面（浏览器 Canvas 游戏）与 qianxing 剖面（千星奇域适配）。
- 两个剖面共享 core 层的游戏领域通用能力；剖面之间没有任何 import。
- 发布/分发时才出现「跨仓」（插件 vendored kit + metaf upgrade 的 sha256 manifest），开发期不做人肉搬。

## 2. 分层与依赖规则

| 层 | 目录（当前） | 允许 import | 说明 |
| --- | --- | --- | --- |
| core | lib/lab（除 cli.mjs）、lib/experience、lib/checks/{project,feedback,handoff,suite,qianxing,util}.mjs、lib/suite/、templates/game/tools/ | 仅 core | 平台无关：Lab OS 适配、体验/双轨验收、内容与生产线的通用部分、套件边界检查实现。platformFree=true。 |
| canvas | engine/、assetkit/、artkit/、audiokit/、studio/ | core + canvas | 剖面 A：浏览器 Canvas 运行时与资产生成。 |
| qianxing | qianxing/ | core + qianxing | 剖面 B：知识库、设计编译、装配、客户端 Lua、资源目录、图元拟合。 |
| composition | bin/、scripts/、lib/lab/cli.mjs、lib/checks/{index,toolkit,api,budgets,game}.mjs | 任意层 | 组合入口（CLI/门禁/开发服务），唯一允许同时 import 两个剖面的层；不参与发布。 |
| test / examples / templates / meta | test/、examples/、templates/、docs/contracts/project/experience/skill/assets | 不判定 | 测试/示例/模板/文档与产物，enforce:false。 |

判定细则（实现 lib/suite/boundaries.mjs，CLI 入口 scripts/check-boundaries.mjs）：

1. 层归属取最长路径（精确文件 > 目录前缀）；同层 import 一律允许。
2. core → canvas/qianxing 记为反向依赖违规；canvas ↔ qianxing 记为剖面互穿违规；非 composition 层跨剖面 import 必须走对方 publicEntry，否则记「非公开入口」违规。
3. 未登记外部依赖（core 零外部依赖，canvas 仅 @napi-rs/canvas）记违规。
4. 解析失败的相对 import、非字面量 import()、未归属目标只记 warning 但全部列出；未在 suite.json dynamicImports.declared 声明的非字面量动态加载也会列出。
5. core 内出现平台词标识符记违规；注释/字符串字面量/正则/属性访问不判（避免误杀说明文字）；allowlist 必须带理由写进 suite.json。

当前实测（2026-12-07，feat/qianxing-suite 基线）：扫描 188 个强制层源码文件 / 526 条 import；0 违规；跨层边 34 条——composition → core 24 条、composition → qianxing 10 条；canvas/qianxing 对层外 import 均为 0；core 平台词命中 14 次全部在 allowlist（templates 工具的 engine 变量名），未豁免 0。

门禁接线：`node scripts/check-boundaries.mjs`（独立门禁）与 `forge check` 的 `suite-boundaries` 检查共用同一实现（lib/suite/boundaries.mjs）；后者让边界违规进入 Lab OS 契约检查，前者保留 CI 单跑能力。没有 suite.json 的 L2 项目跳过该检查并说明原因。

## 3. 支持矩阵（6 能力域）

状态口径：supported = 该域核心路径有 T2 行为证据且无阻断缺口；partial = 有 T0/T1 证据或仅文档/结构证据；out = 本轮明确不做或未开始。本轮没有任何域达到 supported，一律按证据等级诚实标注。

| 能力域 | 状态 | 依据 | 主要缺口 |
| --- | --- | --- | --- |
| 知识 | partial | 272 条带官方 docId（能力/限制/节点/客户端 API），宿主 commit 只读对齐 | 254 条 documented-only，无真机行为证据 |
| 设计编译 | partial | adapt/blueprint/generate 链路可跑，示例产物可复现 | T2 行为证据不足；模板覆盖面窄 |
| 装配 | partial | plan/apply 确定性；L0/L1 验证栈可跑；T1 write-verified 14 条 | 注入（injectProject）需 Windows/WSL，本机未验收 |
| 客户端运行时 | partial | 989 case API 矩阵；真机 967 pass / 0 fail / 22 skip | T2 行为仅 2 条；脚本变量/信号桥仍属版本缺口 |
| 资产 | partial | 图元拟合 41/141/301/401 控件档；资源目录 5378 条选型链路 | 运行时资源 id 映射未验；GIA 导入非幂等 |
| 验收 | out | L0 只读冒烟、L1 临时图回归可跑 | T3 玩家验收 0 条（playerScore 尚无），L2 产品未产出 |

升级判据（变化轴，RFC §2 D3）：同一能力 ≥2 消费方或 ≥2 游戏 → 提交 RFC 晋升到 core；支持矩阵的状态只能由证据 JSON 升级，不能由文档宣称升级。

## 4. 入口命令与产物清单

| 入口 | 命令 |
| --- | --- |
| 千星总入口 | forge qianxing host/scaffold/build/validate/plan/apply/verify/shapefit/assets |
| 宿主探测 | forge qianxing host detect --json |
| 适配编译 | forge qianxing scaffold <game-dir> → forge qianxing build <game-dir> → forge qianxing validate <game-dir> |
| 装配 | forge qianxing plan <game-dir> → forge qianxing apply <game-dir>（fail-closed，逐步回读） |
| 图元拟合 | forge qianxing shapefit doctor/fit/gia/lua/validate |
| 资源目录 | forge qianxing assets status/search/show/pick/emit/validate |
| 真机试玩清单 | forge qianxing verify <game-dir> [--asset-refs <file>]（逐控件/素材/宿主前置 + 证据槽） |
| L2 千星工程 | dsh-forge-pack init --kind qianxing → forge:status / forge:check（kind=qianxing，六项 qianxing 检查；ADR-0013） |
| 验证栈 | node scripts/qianxing-l0.mjs（只读）、node scripts/qianxing-l1.mjs（临时图回归） |
| 边界门禁 | node scripts/check-boundaries.mjs（npm run check:boundaries） |

产物（generate 输出，按目录）：client-ui/（控件树/映射/宿主命令）、lua/（客户端脚本 + 静态校验）、host-project/（xgenshin-ts 工程）、nodegraph/（节点图规格）、data/（数据表 CSV）、assets/（资产需求计划）、build-manual.md（分阶段构建手册）、report.json（确定性报告）。

## 5. 宿主矩阵

| 项 | 值 | 来源 |
| --- | --- | --- |
| 宿主 | xgenshin-ts（TheTouYu/genshin-ts fork，MIT） | qianxing/knowledge/sources.json |
| 宿主 commit | 4b2e262d | sources.json hostCommit |
| 宿主版本 | 0.2.0 | host-capabilities.json host.version |
| 官方编辑器 | 7.2（2026-11-04 更新） | sources.json official.editorVersion |
| 宿主命令面 | 40 条 | host-capabilities.json host.commands |
| 11 类客户端控件 | create 全支持；属性面多数 partial（容器节点 supported 仅 create 面） | host-capabilities.json clientControls（11 类） |
| ClientUI 层级根 | 87 / 88 两族（缺根需 maps:init 补齐） | host-capabilities.json clientUiRoots |
| 设计缺口 | 5 项（属性覆盖/模板批量/Lua 生成/Tween/信号桥） | host-capabilities.json designGaps |
| 版本缺口 | 7 项（待宿主 definitions 重生成） | host-capabilities.json versionGaps |
| 图谱挂载矩阵 | 11 行（事件宿主矩阵） | graph-mounts.json eventHostMatrix |
| 依赖前提 | 注入需 Windows/WSL + 原神安装目录；本机未验收 | sources.json verification |

宿主漂移策略：知识库 JSON 全部带 hostCommit；宿主不可达时 drift 检查 skip，commit 不一致只 warning。P0.5 已把 hostCommit 统一到 4b2e262d。

## 6. 版本策略

| 对象 | 版本形态 | 规则 |
| --- | --- | --- |
| 套件（仓库） | semver，来源 package.json | 当前套件版本 0.8.0（P0 合流 + P0.5 编号知识 + P1 边界/Lab OS 收敛 + 宿主吸收 + kind qianxing 接入）。跨剖面兼容以套件 minor 为单位。 |
| suite.json 契约 | schemaVersion 整数 | 只增不删；破坏性语义变更必须升 schemaVersion 并同步检查器。 |
| 知识库 | 宿主 hostCommit 戳（非 semver） | 知识条目按 docId 锚定；hostCommit 变化 = 知识基线变化，必须重生成 + drift 测试。 |
| 适配产物契约 | contracts/qianxing-blueprint.schema.json（v0.1） | 只增不删；新增字段必须默认值/兼容旧蓝图。 |
| API 快照 | contracts/api.snapshot.json（schemaVersion 1） | canvas 公开面只增不删；--update-api 才允许变更。 |
| 预算棘轮 | contracts/budgets.json | 行数/运行时依赖/跨层 import 只能收紧。 |
| 已知漂移 | qianxing/index.mjs 的 QIANXING_VERSION = 0.1.0 与包版本不一致 | 待 P2 统一：QIANXING_VERSION 跟随套件 semver 或改为 hostCommit 派生；在此之前发布不得引用它。 |

## 7. 数据快照（机器校验，与 §3/§5 对应）

> 本节每行都必须能被 test/suite-boundaries.test.js 从 JSON 反算出来；改 JSON 必须同步改本节，CI 会拦。

| 指标 | 值 | 来源 |
| --- | --- | --- |
| 知识条目 | 272 条知识条目（237 条唯一） | capability-ledger.json summary.total / uniqueCapabilities |
| 真机验证 | 18 条真机验证（覆盖率 7.6%） | capability-ledger.json summary.realVerified / capabilityCoveragePct |
| 证据分层 | T0 2 / T1 14 / T2 2 / T3 0 | capability-ledger.json summary.byTier |
| 状态分布 | documented 219 / read-verified 2 / write-verified 14 / behavior-verified 2 / user-verified 0 | capability-ledger.json summary.byStatus |
| 限制 | 限制 162 条 | limits.json rules |
| 节点 | 节点 558 个 | nodes.json nodes |
| 节点枚举 | 节点枚举 274 个 | nodes.json enums |
| 客户端 API 控件类 | 客户端 API 控件类 12（实际类型 11） | client-api.json counts.controls / counts.controlTypes |
| 客户端 API 枚举 | 客户端 API 枚举 27 个 / 值 394 条 | client-api.json counts.enums / counts.enumValues |
| 客户端控件 | 客户端控件 11 类 | host-capabilities.json clientControls |
| ClientUI 层级根 | ClientUI 层级根 87 / 88 | host-capabilities.json clientUiRoots.families |
| 宿主命令面 | 宿主命令面 40 条 | host-capabilities.json host.commands（= sources.json hostCommandCount） |
| 宿主基线 | 宿主 commit 4b2e262d（宿主版本 0.2.0，编辑器 7.2） | sources.json hostCommit / host-capabilities.json host.version / sources.json official.editorVersion |
| 命令目录 | 千星命令目录 23 条（已接入 6 / 未接入 17） | command-catalog.json summary |
| 图谱挂载 | 图谱挂载矩阵 11 行 | graph-mounts.json eventHostMatrix |
| 控件总表 | ui-controls：客户端 11 / 服务器 20 | ui-controls.json counts.client / counts.serverTotal |
| 套件 | 套件版本 0.8.0 | package.json version |

## 8. 门禁与发布条件

本地/CI 门禁（P1 起）：

1. node scripts/check-boundaries.mjs → 0 违规（层方向 + core 平台词 + 公开入口）。
2. node --test test/suite-boundaries.test.js → fixtures 三类判定 + 真实仓库 0 违规 + 本文件数字与 JSON 一致。
3. node scripts/check.mjs → 文档链接/技能结构/知识库 JSON 门禁。
4. node bin/forge.mjs check → Lab OS 契约（project/handoff/api/budgets/scripts）。
5. npm test → 全量单元测试。

发布条件（RFC §6，逐条可查）：合流拓扑干净；边界 0 违规 + API 快照通过；8 JSON 知识门禁 + hostCommit 统一；metaf init --kind qianxing 0 error；L2 3–5 分钟可玩循环 + 感知证据 + playerScore。

## 9. 已知缺口 / P2 迁移

- composition 层里仍保留 lib/lab/cli.mjs 的 forge 分发（唯一 core→profile 边、且是动态 import）；P2 可迁到 bin/forge.mjs 后收紧 composition。
- templates/game/tools 中 5 个 art/media 工具经 lib/kit-deps.mjs 运行期加载 artkit/audiokit/assetkit（静态不可见，已登记 dynamicImports.declared）；P2 决定拆到 canvas 或改依赖注入。
- scripts/check.mjs 仍内置千星知识库校验（composition 归属可豁免）；P2 建议迁到 qianxing 自己的门禁脚本。
- contracts/ 与 docs/、skill/ 同时含两剖面内容（api.snapshot=canvas、blueprint schema=qianxing）；P1 以 meta 层豁免不判定，P2 随文件搬移拆分。
- 目录迁移（P2）：engine/→canvas/engine、assetkit/→canvas/assetkit、qianxing 保持、core 目标目录 core/；只需改 suite.json 的 paths，不动规则。

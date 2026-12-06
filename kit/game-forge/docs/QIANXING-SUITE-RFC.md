# QIANXING-SUITE-RFC · 千星游戏开发套件正式化（v0.1）

> **历史文档（2026-12-06 已执行完毕）**：本 RFC 是当时的决策与路线记录，不再维护；当前契约见 [QIANXING-SUITE.md](./QIANXING-SUITE.md)，发展线见 [QIANXING-DEVELOPMENT-TIMELINE.md](./QIANXING-DEVELOPMENT-TIMELINE.md)。文中 v0.7.0-rc1、460/458 等是当时读数。
>
> 状态：用户 2026-12-06 拍板「单仓双剖面」；P0 已执行（见 ADR-0009/0010/0011）。
> 定位：本 RFC 是本次交接的决策与路线正文；HANDOFF.md 是协议入口，两者一起读。
> 决策固化：合流后写 ADR-0009（0007/0008 留给 lua 侧 ADR-0005/0006 重编号）。

## 执行状态（2026-12-06 更新，P0 已完成）

- P0 合流：`feat/qianxing-suite` = `276046a`（merge commit，parents `45d51b0` + `e1e9324`）；五个研究分支全部是其祖先。
- 合流实测：真冲突 **20 个文件**（3 代码/配置 + 17 记忆/生成物，RFC §4 原估 5 处为文件交集推算）；`npm test` **590/588/0/2**；`forge check` ok；`scripts/check.mjs` 237 links OK；知识门禁 11/11。
- 记忆归位：lua 侧撞号记录从 `feat/qianxing-lua` 恢复为 `R-20261204-11..15`；state 目标并集到 G13（集成线 G9/G10 恢复为 G12/G13）。
- D-011 修复：宿主命令在 `detectHostConfig` 命中时自动注入全局 `-c <config>`（多账号 BeyondLocal 下 maps 阶段不再报 playerId is required）。
- P0.5 进行中：host-capabilities 保留 4b2e262d 基底 + `lua.variables{sinceHostCommit:0609efa7}`；ADR 0005/0006→0007/0008；任务卡 11/12/13→25/26/27。

## 0. 一句话

把 5 条千星研究线合成一条干线，把千星能力从 game-forge 的子模块升级为「单仓三层 + 双剖面」的正式 L1 套件，经 meta-forge 的 adapter / init / upgrade / skill 发布，并用一款 L2 游戏做价值验收。

## 1. 现状（2026-12-06 采集）

### 1.1 三天成果（详见 HANDOFF 与各分支 docs）

| 日期 | 线 | 能力 | 关键读数 |
| --- | --- | --- | --- |
| 12-03 | main（94 commit） | 通用游戏 L1 套件：引擎/资产/工作室/Lab OS/体验门禁/双轨验收/生产线/立项门禁 | v0.5；460 级测试基线 |
| 12-04 | 公共基线（42 commit） | Q1–Q6：知识库/设计编译/宿主集成/契约 | 272 能力·162 限制·558 节点·40 命令；34 件示例产物 |
| 12-04 | 集成线 feat/qianxing（85 条自有） | plan/apply 装配、工程三件套、图挂载、技能链、能力账本 | 272 条账本；L0 18/18、L1 15/15；v0.6.5；454/452+2 |
| 12-04 | Lua 线 feat/qianxing-lua（41 条自有） | 八模块薄运行时、989 case API 矩阵、图元拟合、资源目录、运行时测试、音乐闭环 | 真机 967/0/22；shapefit 41/141/301/401 控件；目录 5378 条；460/458/0/2 |

### 1.2 分支拓扑（共同分岔点 e067812，距 main 42 commit）

| 分支 | worktree | 自有 commit | 合并关系 | 独有资产 |
| --- | --- | --- | --- | --- |
| feat/qianxing | Desktop/游戏/game-forge | 85 | 已含 apply/bootstrap/knowledge | 技能链、plan/apply、能力账本、schema 41.5KB |
| feat/qianxing-apply | gf-wt/apply | 9 | → bootstrap → 集成 | apply.mjs 52.9KB、plan 32.4KB、fake gsts |
| feat/qianxing-bootstrap | gf-wt/bootstrap | 26 | → 集成 | host/bootstrap、工程三件套、临时图证据 |
| feat/qianxing-knowledge | gf-wt/knowledge | 4 | → 集成 | 6 JSON 对齐宿主 4b2e262d |
| feat/qianxing-lua | gf-wt/lua（本交接） | 41 | 未并入任何线 | shapefit 58 文件、lua 47、assets 9、音乐闭环 |

### 1.3 合流冲突面（已量化，未实跑 merge）

- 两线对 e067812 共 311 个文件有改动；交叠 25 个，其中约 20 个是 `project/` 记忆与生成物（HANDOFF/state/health/retro/journal、demo out），可重生成。
- 真代码冲突 5 处：`qianxing/cli.mjs`、`qianxing/README.md`、`qianxing/generate/manual.mjs`、`qianxing/knowledge/host-capabilities.json`、`docs/QIANXING.md`。
- 结构性重复：`plan.mjs` 4 个版本（17.5/32.4/32.9/54.6KB）；`host-capabilities.json` 3 个版本、2 个 hostCommit（065966a4 / 4b2e262d）；**ADR-0005/0006 两线撞号（同号不同题）**；任务卡 T-11/12/13 撞号。
- 侧分支 project 记忆冻结在 head 9bf2162，4 个 worktree 各有自己的 HANDOFF/state 版本。

### 1.4 真问题（缺的不是功能）

1. 没有唯一干线（lua 未合，侧线记忆漂移）。
2. 没有套件契约：支持矩阵/宿主矩阵/版本策略散在 ADR 与 12 篇文档里。
3. 没有能力门禁：272 条账本多数 tier=null/documented；真机结构覆盖约 3.3%；真机 E2E 默认不跑；D-009/D-010 未清。
4. 没有发布形态：插件只注册 2 技能、只铺 game-forge kit；包内 kit/game-forge=0.3.1（仓库 0.6.x）；无 `--kind qianxing`。
5. 没有 L2 证明：playerScore 0，还没有一个用套件从零做出来的千星游戏。

## 2. 决策（用户 2026-12-06 拍板）

D1. **单仓双剖面**：不拆两个仓库人肉同步。一套件 = 一条版本线 = core + canvas + qianxing 三个层/剖面。
D2. **依赖单向**：`core ← canvas`、`core ← qianxing`；canvas 与 qianxing 互不 import；跨层只走公开入口。
D3. **共享管理**：按变化轴归属；事件驱动晋升（同一能力 ≥2 消费方或 ≥2 游戏 → RFC 提升到 core）；边界检查 + API 快照 + 消费方测试进 CI。
D4. **发布**：插件 vendored 一份套件；init 选剖面；L2 项目用 `metaf upgrade`（sha256 manifest）分发；不跨 L1 人肉同步。
D5. **真拆仓判据**：发布节奏不同 / 授权分发边界不同 / owner 不同。真拆时 core 必须是带版本与契约快照的包，不得复制。
D6. **L0 定位不变**：meta-forge 仍是元方法层，不改成领域套件；千星套件是 L1，经 adapter/init/skill 接入。

## 3. 目标结构

```
game-forge/                 一套件、一条版本线
  core/        游戏领域通用（平台无关）
               立项门禁 / 双轨验收 / 内容 schema / 玩家数据与难度 / 生产线 / Lab OS 适配
  canvas/      剖面 A：engine assetkit artkit audiokit studio assets
  qianxing/    剖面 B：knowledge design assemble runtime assets verify
  bin/forge.mjs           组合入口，按剖面挂命令
  suite.json              层/剖面/依赖方向（机器可读）
  skill/game-forge        通用游戏技能（引用 core）
  skill/qianxing-forge    千星技能（引用 core + qianxing）
```

变化轴归属（新增代码先问这句）：

| 什么变了 | 归属 |
| --- | --- |
| 任何项目都变（记忆/交接/反馈/门禁流程） | L0 meta-forge |
| 游戏设计与验收变（与平台无关） | core |
| 浏览器 Canvas 运行时变 | canvas |
| 千星宿主/API/资产/装配变 | qianxing |
| 单款游戏变 | L2 产品仓 |

检查手段（P1 落地）：`suite.json` 声明层与依赖；`scripts/check-boundaries.mjs` 扫 import；`contracts/api.snapshot.json` 锁公开面；每个 core 能力至少两个剖面各一条消费方测试。

## 4. 路线 P0–P5（每步有产出与验收）

### P0 合流（1–2 天）

- 基线：在集成 worktree 建 `feat/qianxing-suite`（base `feat/qianxing`），合 `feat/qianxing-lua`。
- 代码冲突 5 处处理口径：

| 文件 | 处理 |
| --- | --- |
| qianxing/cli.mjs | 取集成版分发骨架，补 lua 的 shapefit/assets 子命令 |
| qianxing/README.md | 以集成版模块表为骨架，补 lua 的 lua/shapefit/assets 三节 |
| qianxing/generate/manual.mjs | 手工合并两线章节，跑 test/qianxing-*.test.js |
| qianxing/knowledge/host-capabilities.json | 以宿主 4b2e262d 重生成，核对 shapefit/assets 字段仍存在 |
| docs/QIANXING.md | 按能力域合并章节，保留两线证据链接 |

- `project/**` 记忆（HANDOFF/state/health/retro/journal/demo out）一律用 `forge handoff/retro` 与生成器重建，不手合。
- 验收：五分支同一祖先；`npm test` 全绿；`node bin/forge.mjs check`；8 JSON 知识门禁；临时图真机 smoke 一次。
- 产出：`feat/qianxing-suite` 单一干线，可打 v0.7.0-rc1。

### P0.5 编号与知识统一（合流后 0.5–1 天，可并行）

- lua 侧 ADR-0005/0006 重编号为 0007/0008（按合流顺序），新决策写 ADR-0009。
- T-20261204-11/12/13 按内容重编号，全局唯一（已执行：lua 线三张恢复为 T-20261204-25/26/27，映射写入 ADR-0009）。
- `host-capabilities.json` 统一 4b2e262d；`test/qianxing-knowledge.test.js` 的 drift 检查纳入门禁。
- 验收：ADR/任务卡编号零重复；知识库 JSON 全部带 hostCommit 戳；门禁测试绿。

### P1 套件契约与账本（2–3 天）

- `qianxing/SUITE.md`：6 能力域（知识/设计编译/装配/客户端运行时/资产/验收）、入口命令、产物清单、支持矩阵（supported/partial/out）、宿主矩阵（host commit + 游戏版本）、版本策略（套件 semver；知识=宿主 commit 戳；契约只增不删）。
- 把 272 条 `capability-ledger` 变成发布门禁：每条 tier/status/evidence；CI 算覆盖率；发布条件写死（核心路径 T1 100%、L2 行为样本 N 条、L3 试玩 1 次）。
- 验收：`SUITE.md` 与 JSON 计数一致；ledger 门禁可跑；`forge check` 绿。

### P1.5 Lab OS 收敛（与 P1 并行，1–2 天）

- game-forge 的 `lib/lab`（16 文件）与 meta-forge `metaf` 是两份 Lab OS。以 meta-forge 为单一上游：forge CLI 退成薄壳，或迁移到 `metaf`。
- 验收：`forge status/handoff/retro/task/check` 行为不变；`metaf doctor` 无 error；旧仓库 LAB_OS v1 只读兼容。

### P2 单仓分层双剖面（3–5 天）

- 落 `suite.json`、`scripts/check-boundaries.mjs`、`exports[./core]`；把共享游戏域文档/模板/工具收敛到 `core/`；两个技能引用同一份 core，不复制。
- 不新建仓库。目录可以分阶段搬，先立规则与检查，再搬文件。
- 验收：边界检查 0 违规；两个剖面消费方测试各 ≥1；`npm test` 不回归。

### P3 L0 接入（2 天）

- meta-forge 加第 7 个 kind `qianxing`：`adapters/qianxing/ADAPTER.md` + `templates/qianxing/**`；改 `lib/core/adapters.mjs`、`lib/scaffold/shared.mjs`、`lib/core/schema.mjs`、`scripts/check.mjs`、`contracts/CLI.md`/`FORMATS.md`。
- `metaf init --kind qianxing` 一条命令出项目：记忆层 + 宿主探测 + 知识副本 + 首张任务卡；领域检查实现留在套件，L0 只声明 id。
- 验收：新目录 init → `metaf check`/`doctor` 0 error → handoff → task pack 可跑。

### P4 插件发布（1–2 天）

- dsh-forge-pack：`kit/qianxing-forge`、`skills/qianxing-forge`、`lib/index.js` 注册、`scripts/init.mjs` 加 kind 与 profile、`sync-kit.mjs` 新同步组；顺带把 kit/game-forge 从 0.3.1 同步到当前版本。
- 验收：装插件新会话说「做个千星游戏」命中技能；init 端到端跑通；插件 `npm test` 绿。

### P5 L2 验收（3–5 天，真门槛）

- 用套件从零做一个 3–5 分钟可玩循环的千星小游戏：design → build → plan/apply → 真机 → 发布 → 试玩反馈 → playerScore。
- 对应能力账本升到 T2/T3；retro 回 L0。只有这步过了，「正式套件」才成立。

## 5. 第一波团队（新会话执行）

新会话开局：读 `HANDOFF.md`、`AGENTS.md`、本 RFC → `npm run forge:status` → 按下面建团队与 worktree。

| 角色 | 任务卡 | 写域 | 依赖 |
| --- | --- | --- | --- |
| Lead | 无卡 | 集成、验收、`project/**`、HANDOFF | 无 |
| merge-owner | T-20261206-01 | qianxing/cli.mjs、README.md、generate/manual.mjs、docs/QIANXING.md | 无 |
| knowledge-owner | T-20261206-02 | qianxing/knowledge/**、project/decisions/**、project/tasks/** | 01 合流后 |
| suite-owner | T-20261206-03 | suite.json、scripts/**、docs/QIANXING-SUITE.md、package.json | 01 合流后 |

worktree 建议：`gf-wt/suite`（Lead + 集成）、`gf-wt/suite-merge`（merge-owner）、`gf-wt/suite-knowledge`、`gf-wt/suite-boundary`；全部从 `feat/qianxing-suite` 切出，禁止在主线直接写。

开场后 Lead 必须先做：`git worktree add ../gf-wt/suite -b feat/qianxing-suite feat/qianxing`（在集成 worktree 执行），然后用 `forge task pack T-20261206-01` 派 merge-owner；02/03 等 01 合并后从 suite 头切出。

## 6. 验收门禁（套件发布条件）

1. 合流：所有研究分支是 `feat/qianxing-suite` 的祖先；两线测试无回归。
2. 分层：`check-boundaries` 0 违规；core 无平台词；profile 互不 import；API 快照通过。
3. 知识：8 JSON 门禁 + hostCommit 统一 + drift 测试绿。
4. 套件：`metaf init --kind qianxing` 0 error；demo 产物 byte-identical；真机流程可跑。
5. L2：3–5 分钟可玩循环、感知证据（ADR-0007 口径，合流前 lua 侧 ADR-0005）、playerScore 与试玩原话入库。

## 7. 风险与未验证

- 合流未实跑：冲突数为文件交集推算，实际 merge 可能多出测试/文档冲突。
- 两线 `npm test` 未复跑；集成分支健康读数 454/452+2，lua 460/458/0/2，合流后需一次全绿。
- 宿主 xgenshin-ts 有 tsx/gsts 原生崩溃史；多账号 playerId、监听信号 pin 缺陷（多人定位）仍是外部坑。
- 知识库覆盖真实度：272 条账本多数 documented，真机结构覆盖约 3.3%（D-009/D-010）。
- 插件 init/sync 未实跑；套件发布链当前是断的（0.2.0 ↔ game-forge 0.3.1）。

## 8. 来源

- 本会话：分支考古（5 分支拓扑/冲突面）、meta-forge 机制盘点、lua 分支三天实现。
- 既有：ADR-0003/0004（千星适配与装配）、ADR-0005/0006（两线各两篇）、docs/QIANXING-*.md、project/tasks、experience/evidence。
- L0：meta-forge spec/00..11、THREE-REPO-LOOP.md、ADR-0002（adapter lifecycle）。

# QIANXING-HOST-KNOWLEDGE · 宿主知识主题索引（14 条）

> 状态：v0.1（2026-12-06，T-20261206-04 技能与方法吸收）。
> **正文在宿主仓库**（xgenshin-ts 的 `knowledge/`），本文件只做索引与离线替代说明，**不复制正文**（避免两处真相）。
> 宿主 commit：`93957ae5`（本索引与 skill/qianxing-forge 的来源版本）。
> 套件知识基线：`qianxing/knowledge/sources.json` 的 `hostCommit` 仍为 `4b2e262d`（2026-12-02）；两者不同，
> 升级宿主后必须重跑知识门禁与 drift 检查，不能假设一次迁移永远有效（ADR-0010 后果节）。

## 0. 怎么用

1. 需要正文时，直接只读打开 `<hostRoot>/knowledge/<topic>/`（14 主题 96 篇 + 根 README = 97 文件 / 约 612K）。
2. 导航入口：宿主 `data/knowledge/registry.json`（主题注册表）；PKC 检索只覆盖已注册 context
   （`compiler-diagnostics`、`static-gil-assembly-production`），不是 14 个主题都能 progressive-query。
3. 离线/无宿主时，只用本表的「套件对应文档」与「离线替代」两列；**不要假装读过宿主正文**。
4. 宿主路径可配置：显式 `--host <dir>`；否则 `QIANXING_HOST_ROOT` → `QIANXING_HOST` → `qianxing.config.json.hostRoot` → `sources.json.hostRoot`（记录值）；统一解析器 `qianxing/adapters/host-tools.mjs`。
   宿主默认记录：`E:/h/genshin-ts`（历史采集时的本机路径，**可配置，不是唯一路径**）。

## 1. 摘录状态口径

| 状态 | 含义 |
| --- | --- |
| `referenced` | 只登记路径与用途；套件不复制正文，需要时读宿主。 |
| `absorbed-summary` | 套件某篇参考已吸收其**判据/命令/限制**（带来源标注），正文仍不复制。 |
| `host-only` | 套件无对应能力，也不打算吸收（研究/历史/特定案例）。 |

本表没有任何 `copied` 条目：14 个主题的正文全部留在宿主。

## 2. 14 个主题

| # | topic | 宿主路径 | 用途 | 套件对应文档 | 摘录状态 | 离线替代 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | cli-injector-asset-workflows | `knowledge/cli-injector-asset-workflows/`（6 篇） | 注入器/资产 CLI 的流程、信号身份、folder 解析、配置编排 | `docs/QIANXING-HOST.md`、`docs/QIANXING-COMMAND-COVERAGE.md`、`skill/qianxing-forge/references/gil-ops.md` | referenced | `host-capabilities.json` 的 40 条命令面 + `gil-ops.md` 分流表 |
| 2 | compiler-diagnostics | `knowledge/compiler-diagnostics/`（1 篇） | 编译诊断的阶段定位与恢复入口 | `docs/QIANXING-NODEGRAPH.md`、`skill/qianxing-forge/references/nodegraph.md` | referenced | `nodegraph.md` 的编译/注入判据 + `qianxing/knowledge/nodes.json` |
| 3 | compiler-pipeline-runtime-ir | `knowledge/compiler-pipeline-runtime-ir/`（5 篇） | Stage1/2/3、typed IR、结构化诊断 | `docs/QIANXING-ASSEMBLY.md`、`docs/QIANXING-NODEGRAPH.md` | referenced | 套件只保留 DSL 受限子集与 `logic-plan` 口径（`nodegraph.md`） |
| 4 | composite-boundary | `knowledge/composite-boundary/`（13 篇） | 复合定义/调用生命周期、捕获与 IR 边界、编辑器 wire | `docs/QIANXING-NODEGRAPH.md`、`skill/qianxing-forge/references/gil-read.md` | referenced | `gil-read.md` 的复合铁律 + 0 悬空检查 |
| 5 | debug-log-format | `knowledge/debug-log-format/`（6 篇） | `.gia` 日志编码、记录/帧、显示假象、调查工作流 | `docs/VERIFICATION-REFLECTION.md`、`skill/qianxing-forge/references/playtest.md` | absorbed-summary | `playtest.md` 的 f22/f23 与证据边界；完整编码不可替代 |
| 6 | game-engine-knowledge | `knowledge/game-engine-knowledge/`（24 篇） | 引擎规则：组件编码、相机/UI、C/S 调用链、语义资源 | `docs/QIANXING-CAPABILITIES.md`、`QIANXING-LIMITS.md`、`QIANXING-NODEGRAPH.md`、`QIANXING-CLIENT-API.md` | referenced | 上述套件文档 + `capabilities/limits/nodes/client-api` 四个 JSON |
| 7 | game-map-writeback | `knowledge/game-map-writeback/`（2 篇） | 地图存档布局、安全写回 | `docs/QIANXING-HOST.md`、`docs/QIANXING-ASSEMBLY.md`、`skill/qianxing-forge/references/gil-ops.md` | absorbed-summary | `gil-ops.md` 的七步安全流程 + `apply.mjs` 的 fail-closed 执行 |
| 8 | gia-wire-analysis | `knowledge/gia-wire-analysis/`（6 篇） | GIA 对象模型、protobuf presence/round-trip、真实样本同构 | `docs/SHAPEFIT.md`、`docs/QIANXING-CONTRACT.md`、`skill/qianxing-forge/references/image.md` | absorbed-summary | `SHAPEFIT.md` 的容器节点 wire + `image.md` 的图元契约 |
| 9 | official-guide | `knowledge/official-guide/`（18 篇） | 官方指南/FAQ/节点介绍的结构化转写 | `docs/QIANXING-CAPABILITIES.md`、`QIANXING-LIMITS.md`、`QIANXING-CLIENT-API.md` | referenced | 套件 JSON 每条带官方 docId；原文不可替代 |
| 10 | project-evolution | `knowledge/project-evolution/`（2 篇） | 项目演进方法、协作纪律 | `project/decisions/`、`docs/QIANXING-SUITE.md`、`skill/qianxing-forge/references/docs.md` | referenced | `project/decisions/` + `docs/CONTRIBUTING.md` |
| 11 | project-intelligence | `knowledge/project-intelligence/`（3 篇） | 知识捕获工作流、查询工具、足球设计案例 | `docs/QIANXING-ABSORB.md`、`docs/QIANXING-SUITE.md`、`skill/qianxing-forge/references/docs.md` | referenced | 套件用 `project/` 记忆 + 本文件代替；PKC 运行时 host-only |
| 12 | rubik-autosolve | `knowledge/rubik-autosolve/`（3 篇） | 魔方自动求解架构、缺陷族、验证 | 无 | host-only | 无（特定案例研究，不外推） |
| 13 | static-gil-assets | `knowledge/static-gil-assets/`（4 篇） | 静态装配配置、闭包/ID 完整性、曲线铺放、信号注册 | `docs/QIANXING-GUIDE.md`、`skill/qianxing-forge/references/blueprint.md` | absorbed-summary | `blueprint.md` 的 ID 纪律/闭包回读/成品布局 |
| 14 | validation-evidence | `knowledge/validation-evidence/`（3 篇） | 编辑器/游戏证据、红绿回归、静态装配生产证据 | `docs/VERIFICATION-REFLECTION.md`、`scripts/qianxing-l0.mjs`、`scripts/qianxing-l1.mjs`、`skill/qianxing-forge/references/playtest.md` | absorbed-summary | 套件 L0/L1 验证栈 + 证据分层口径 |

## 3. 宿主缺失时哪些不可用

**全部 14 条正文不可用**（它们都在宿主仓库里）。按影响分三档：

| 档 | 主题 | 影响 |
| --- | --- | --- |
| 阻断写回/注入 | 1、7、13、14 | 只能做 `plan` 与手册；`apply` 的写盘/注入/挂载步骤被阻断 |
| 阻断编译/读图 | 2、3、4、8 | DSL 规格仍可生成；编译、真实图核对、GIA 同构分析不可做 |
| 只影响查证深度 | 5、6、9、10、11 | 套件 JSON/文档仍可查；日志编码与官方原文细节缺失 |
| 无替代 | 12 | host-only 案例，离线不可用 |

缺宿主时的最小可用集合：

- `docs/QIANXING.md`、`docs/QIANXING-SUITE.md`、`docs/QIANXING-ASSEMBLY.md`（套件口径）。
- `qianxing/knowledge/*.json`（能力/限制/节点/客户端 API/宿主命令面/挂载矩阵）。
- `skill/qianxing-forge/references/*.md`（16 篇方法与判据，含本表对应的 absorbed-summary）。

## 4. 维护规则

1. **宿主升级**：先改本文件的 `宿主 commit`，再跑 `node bin/forge.mjs qianxing host detect`、
   `node --test test/qianxing-knowledge.test.js`、`node bin/forge.mjs check`；drift 只 warning 不代表知识还新。
2. **新增主题**：只在本表加一行（路径 + 用途 + 套件对应 + 状态 + 离线替代），不复制正文。
3. **要升级为 absorbed-summary**：必须在套件某篇参考里写清判据/命令/限制并标注宿主来源，
   同时保留本表路径；只写「见宿主」不算吸收。
4. **路径真实性**：本表路径按宿主仓库结构写；宿主不可达时无法校验，升级时用 `ls` 重新核对文件名与篇数。

## 5. 验收

```bash
node scripts/check.mjs      # 相对链接 0 断链（本文件在 docs/ 下会被扫描）
# 自查：grep 本文件 §0 记录的宿主默认路径字面量
# 期望：skill/ 下 0 命中；本文件仅 §0 一行，且明确标注可配置
```

## 6. 来源

- 宿主 `knowledge/`（14 主题 / 97 文件 / 约 612K）@ `93957ae5`；导航 `data/knowledge/registry.json`。
- 盘点口径：`docs/QIANXING-ABSORB.md` §3.3（14 主题）与 ADR-0010（吸收策略）。
- 套件知识基线：`qianxing/knowledge/sources.json` 的 `hostCommit`。

# QIANXING-ABSORB · 吸收 genshin-ts 能力与技能 → 接入 → 第一个游戏

> **执行记录（2026-12-06 已完成）**：T-20261206-04/05 已交付并合入 v0.8.0；当前入口见 [QIANXING-SUITE.md](./QIANXING-SUITE.md)、[QIANXING-DEVELOPMENT-TIMELINE.md](./QIANXING-DEVELOPMENT-TIMELINE.md)、[QIANXING-FIELD-NOTES.md](./QIANXING-FIELD-NOTES.md)。文中旧计数为当时读数。
>
> **用户裁定（2026-12-06）**：
> - 「这个 lua 部分占了一半，剩下的知识迁移原 genshin-ts 的能力和技能。」
> - 「下一个会话完整全部实现。随后接入，开始用这套东西，开始做第一个游戏。」
>
> 本文是下一会话的执行正文；HANDOFF.md §0/§2 指向它，任务卡 T-20261206-04/05/06 按序落地。

## 0. 目标态（一句话）

**套件 = 做千星游戏时唯一需要打开的入口。** 宿主（E:/h/genshin-ts）的 38 个技能、99 个工具文件、14 个知识主题全部**吸收**成套件自己的能力（不是包装、不是绝对路径引用），随后**接入**新会话/新工程，随后**用套件做出第一个千星游戏**。

## 1. 为什么是「吸收」而不是「包装」

吸收前（2026-12-06 实采）套件是宿主壳；本轮已完成吸收与验收，读数如下（矩阵见 `qianxing/knowledge/host-migration.json`）：

| 宿主资产 | 数量 | 吸收前 | 吸收后（2026-12-06） |
| --- | --- | --- | --- |
| `.agents/skills` 技能 | 38（另有 budget-baseline.json 非技能） | 0 迁移；唯一文档把 .gia/.gil/地图/注入推回宿主 | **29 absorbed** 到 `skill/qianxing-forge/references/*.md`（16 篇方法参考）+ 5 由 L0 承担 + 4 out（矩阵 100% 覆盖） |
| `tools/` 工具 | 99 个文件 + 3 个目录（实采；计划稿写 4 是重复计数） | 1 个绝对路径引用 `E:/h/genshin-ts/tools/qax-diff.mjs` | **2 absorbed**（零依赖只读工具原样 vendor：qax-diff / qax-scan）、**1 adapted**（decode-gia 经脚本调用）、**66 host-only**（逐条写明为什么不能单文件搬）、30 out；绝对路径 0（知识/文档里的记录值除外，门禁白名单） |
| `knowledge/` 知识 | 14 个主题 + README（612K） | 0 引用 | **14 adapted**：`sources.json.hostKnowledge[]` 引用不复制 + `docs/QIANXING-HOST-KNOWLEDGE.md` 索引（正文留在宿主） |

口径：**absorbed = 套件内可执行/可读且有测试或证据**；adapted = 经套件适配器/宿主 CLI 调用且有证据；host-only = 方法或工具必须留在宿主（写清原因与调用方式）；out = 与千星游戏开发无关（写清理由）。包装的后果是套件永远只是外壳；本轮按 D1-D4 把「方法/知识/验收」搬进套件，底层内核仍由宿主提供（ADR-0010 D4）。

## 2. 完成判据（四条，缺一条算没吸收）

| 判据 | 内容 | 验收方式 |
| --- | --- | --- |
| D1 能力可调用 | 宿主路径可配置（hostRoot/hostBin/环境变量）；缺宿主时报「缺哪个工具、影响哪条用例」；**禁止硬编码绝对路径** | grep 无 `E:/h/genshin-ts` 硬编码；缺宿主场景有明确错误码 |
| D2 有验收 | 每条吸收的能力有用例或真机证据，进 capability-ledger（tier/status/evidence） | 账本覆盖 + 新增用例进 npm test |
| D3 进套件技能 | 新会话不读宿主仓、不看历史会话，只按 `skill/game-forge` 的 qianxing 参考就能用出来 | 模拟：清空宿主路径后按技能文档走通生成链路 |
| D4 能替代 | 只装套件的环境能走完「设计 → 产物 → 真机可玩」 | 见 §5 验收命令 |

## 3. 盘点（2026-12-06 实采）

### 3.1 宿主技能 38 个 → 落点（已落地）

**A 生产链路（16）** → `skill/qianxing-forge/references/`（每篇六段：何时用/输入/套件命令/验收断言/已知限制/来源/宿主不可用）

| 技能 | 套件落点 | 说明 |
| --- | --- | --- |
| game-from-scratch | `references/game.md` | 阶段 0–8 产线与每阶段门禁 |
| lua-2d-ui-game-build | `references/lua-ui.md` | 2D UI 全链路 + 04-text 框高判据 + 真机坑 |
| qxqy-ui-framework | `references/ui.md` | 声明式 UI 与套件 `qianxing/lua/ui.lua` 对照 |
| simulator-2d-route | `references/sim.md` | 2D 界面 + Lua 生产线 |
| client-nodegraph-development / dsl-nodegraph-development | `references/nodegraph.md` | 服务端调客户端图 / DSL 写图 |
| gil-node-graph-reading / gil-node-graph-editing | `references/gil-read.md` | 读/改真实图；工具在 `<hostRoot>/tools` 或 `qianxing/tools/vendor` |
| genshin-ts-asset-operations / genshin-ts-project-adapter | `references/gil-ops.md` | .gil 资源写回 / 编译诊断 / 地图写回 |
| static-gil-model-builder | `references/blueprint.md` | 静态 GIL 规划/拼装/写回 |
| game-workspace-bootstrap | `references/bootstrap.md` | 新工程目录；套件入口 `metaf init --kind qianxing`（T-05） |
| image-css-builder / image-svg-builder | `references/image.md` | 图片→GIA/控件模板（shapefit） |
| game-sfx-kit | `references/audio.md` | 音效选/接/验 + 资源目录 |
| miliastra-knowledge | `references/knowledge.md` | 本地知识库查询 + 宿主知识索引 |

**B 感知/真机/验证（9）**：device-playtest-loop、verify-injection、debug-log-investigator、editor-incremental-gia-investigator → `references/playtest.md`；diff-capture-cli-builder → `references/diff.md`；gui-annotation / gui-state-machine / gui-text-collect / gui-world-state → `references/gui.md`。与 ADR-0007 直接挂钩。

**C 知识/文档（4）**：composite-docs-navigator、composite-docs-maintainer、reverse-skill-router、beyond-semantic-resource-reverse → `references/docs.md`（不新增平行文档）。

**D 工程/元（5）**：context-loss-recovery、longtask-dossier、task-prompt-builder、task-retrospective、document-governance → `covered-by-L0`，由 meta-forge/Lab OS 承担。

**E 非套件域（4）**：agents-md-auditor、dsh-plugin-search、dsh-session-history、skill-creator → `out`（矩阵写明理由）。

矩阵统计：29 absorbed + 5 covered-by-L0 + 4 out = 38；每条都有 target/evidence/reason。

### 3.2 宿主工具 99 文件 + 3 目录 → 迁移结果（实采，未按计划稿凑数）

计划稿写「99 文件 + 4 目录、约 40 个只读工具 vendor」；实采后修正为 **99 文件 + 3 目录**（`__pycache__` / `ys-docops` / `ys-editor`），且**只有 2 个工具能零依赖单文件 vendor**。逐文件判定见矩阵，理由摘要：

| 类别 | 数量 | 结果 | 判据 |
| --- | --- | --- | --- |
| 零依赖只读 Node | 2 | **absorbed / vendor** | 逐字节复制到 `qianxing/tools/vendor/`，sha256 与宿主一致，`node <file> --help` 可跑：`qax-diff.mjs`、`qax-scan.mjs` |
| 依赖宿主 CLI/tsx 的只读分析 | 1 | **adapted** | `decode-gia.ts` 经 `scripts/qianxing-decode-check.mjs` 调用（import 宿主 `src/thirdparty/...`，不可单文件搬） |
| 其余 .ts/.py/GUI/原型 | 66 | **host-only** | 27+ 个 `.ts` import 宿主 `../src/...`（单搬必 `ERR_MODULE_NOT_FOUND`）；写回/注入/GUI 内核按 ADR-0010 D4 留在宿主；15 个 `.tmp-*` 原型、运营工具、未跟踪 `log-tail.mjs` 另有理由 |
| 与千星无关 | 30 | **out** | 宿主运营/PKC/命令监控等，矩阵逐条写理由 |

**解析器**（`qianxing/adapters/host-tools.mjs`，零依赖）：

- 宿主根：`QIANXING_HOST_ROOT` → `QIANXING_HOST` → 项目根 `qianxing.config.json.hostRoot`（相对路径按项目根；兼容 `qianxing.host.json`）→ `sources.json.hostRoot`（source=recorded）→ `HostToolError`。
- 工具：`QIANXING_HOST_TOOLS`（平台分隔符拆分）→ `qianxing/tools/vendor/<name>` → `<hostRoot>/tools/<name>` → `HostToolError`。
- 错误对象带 `code`（HOST_ROOT_MISSING / HOST_TOOL_MISSING）、`searched`、`remedy`、`affectedUseCases`（覆盖 plan/apply/真机 smoke）。
- CLI：`node scripts/qianxing-host-tools.mjs [--json]` 报告每个工具 vendor/host/missing；2026-12-06 实测 16 个受管工具 = 2 vendor / 14 host / 0 missing。

**去硬编码**：`qianxing/shapefit/import.mjs` 原动态 import `E:/h/genshin-ts/tools/qax-diff.mjs` 已改走解析器；`scripts/qianxing-l0/l1/decode-check`、`qianxing/adapters/host.mjs`、README/示例同步。门禁允许 `sources.json.hostRoot` 与文档里的**记录值**（带白名单与「可配置」标注），代码里 0 命中。

### 3.3 宿主知识 14 主题 → 引用不复制（已落地）

cli-injector-asset-workflows、compiler-diagnostics、compiler-pipeline-runtime-ir、composite-boundary、debug-log-format、game-engine-knowledge、game-map-writeback、gia-wire-analysis、official-guide、project-evolution、project-intelligence、rubik-autosolve、static-gil-assets、validation-evidence → 14 条全部 `adapted`：

- `qianxing/knowledge/sources.json` 的 `hostKnowledge[]`：topic/sourcePath/purpose/access/excerpted:false/note（引用不复制，避免两处真相）。
- `docs/QIANXING-HOST-KNOWLEDGE.md`：逐主题索引 + 套件对应参考 + 离线时替代。
- 戳策略：`hostCommit` 仍钉 `4b2e262d`（9 个 host 派生 JSON 的戳不造假），另加 `hostRepoHead=93957ae5`（实采宿主 HEAD）与 `hostRootRef`（引用 sources，不复制绝对路径）。

## 4. 执行顺序与实际状态（2026-12-06）

1. **T-20261206-04 吸收** · 已完成：矩阵 154 条（38 技能 + 99 工具 + 3 目录 + 14 知识，status 100% 覆盖）；29 技能 absorbed 到 `skill/qianxing-forge/references/`；2 工具 vendor、1 adapted、66 host-only（逐条理由）、5 covered-by-L0、4 out；去绝对路径 + host-tools 解析器 + 15 个门禁用例（`test/qianxing-absorption.test.js` 7 + 账本/知识/导入 8）；npm test 617 级全绿。
2. **T-20261206-05 接入** · 已完成：meta-forge `--kind qianxing`（adapter/templates/init/checks，107/105/0/2；项目内 check 0 error / doctor 0 error）+ dsh-forge-pack 0.3.0（第三技能 qianxing-forge、kit 含 qianxing 剖面、init 端到端；插件测试 3/3）；only-suite 验证走完 init→host detect→build→plan（fail-closed）→真机 L1（临时图 1073741873）。
3. **T-20261206-06 第一个游戏** · 待 A6 全绿后启动（用户要求在 A 完成前不写游戏代码）：设计 → build → plan/apply → 真机 → 双轨验收（ADR-0007 感知证据）→ playerScore + 试玩原话。
4. **回填**：游戏过程中缺什么 → 补进矩阵与套件技能 → 再跑一次验收。

## 5. 验收命令（吸收完成后必须同时绿）

```bash
npm test                                   # 627 tests / 625 pass / 0 fail / 2 skip（吸收+真实反馈后；基线 606/604）
npm run check:boundaries                   # 0 违规（32 条跨层边：composition→core 23 + composition→qianxing 9）
node scripts/check.mjs                     # 链接/技能结构/知识库门禁（283 links）
node bin/forge.mjs check                   # Lab OS 契约（含 suite-boundaries 检查）
node --test test/qianxing-knowledge.test.js # 知识门禁（8 JSON + 戳/豁免）
node --test test/qianxing-ledger.test.js    # 账本完整性（272 行 + 吸收汇总）
node --test test/qianxing-absorption.test.js # 吸收矩阵/解析器/硬编码/vendor smoke（7 用例）
node scripts/qianxing-host-tools.mjs --json  # 工具解析表（vendor/host/missing）
QIANXING_HOST_ROOT=Z:/nope node scripts/qianxing-l0.mjs # 缺宿主必须 exit 2 + HOST_ROOT_MISSING
node scripts/qianxing-l0.mjs --map-id <id> --json       # 真机只读 18/18
node scripts/qianxing-l1.mjs --keep                    # 真机临时图写盘 + 回读 15 步
node scripts/verify-only-suite.mjs --pack <dsh-forge-pack> --host <xgenshin-ts> --with-host-l1  # 只装套件替代验证
```

## 6. 红线

1. **不重写宿主内核**（.gil/.gia 编解码、编译器、地图写回、注入仍由宿主提供）；吸收的是**方法、工具封装、知识与验收**。
2. 每条吸收必须有 evidence（用例或真机证据），矩阵不许静默 `out`，`out` 必须写理由。
3. 宿主路径必须可配置；任何新代码不得出现 `E:/h/genshin-ts` 硬编码。
4. 宿主升级（当前 93957ae5）后迁移矩阵要重验，不能假设一次迁移永远有效。
5. 已有基线（v0.7.0-rc1：606/604/0/2、边界 0 违规、知识门禁 13/13）不得回归；v0.8.0 终值 627/625/0/2、边界 0、知识 17。

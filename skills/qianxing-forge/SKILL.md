---
name: qianxing-forge
description: 用 GameForge 千星套件做千星奇域（千星沙箱 / 原神 UGC）游戏的唯一技能入口——覆盖「千星奇域 / 千星沙箱 / UGC 游戏 / 千星奇域里做游戏 / 用套件做千星游戏 / 从零做一个能上真机的千星游戏」；也用于千星适配（游戏转千星形态）、客户端 Lua 与 UI 控件、节点图 DSL 与真实图读写、.gil/.gia 资产写回、静态模型拼装、地图与工程初始化、素材（图片/音效）接入、知识库查询、真机试玩与日志调查、差分取证、GUI 采集。用户说「做个千星游戏」「上千星」「千星适配」「客户端控件」「千星 Lua」「节点图」「.gia/.gil 写回」「真机试玩」「查日志」「差分」时加载本技能。
whenToUse: 任务涉及千星奇域（千星沙箱）游戏的设计、生成、装配、注入、真机验证、资产与素材；或需要判断某一步是套件本地能做还是必须宿主 xgenshin-ts。不是 GameForge Canvas 引擎的浏览器游戏开发（那是 game-forge 技能）。
---

# 千星奇域锻造（qianxing-forge）

> 一句话：**做千星游戏只需要打开这一个技能**。它把原宿主 genshin-ts 的 29 个生产/验证/文档技能（A/B/C 三组）吸收成 16 篇
> 可独立执行的参考；宿主仍然提供 .gia/.gil 编解码、编译器、注入与地图写回（ADR-0010 分工红线）。
> 入口：`skill/qianxing-forge/`；配套文档：`docs/QIANXING.md`、`docs/QIANXING-SUITE.md`、`docs/QIANXING-HOST-KNOWLEDGE.md`。
> **真实前史与 37 条事故**：[QIANXING-DEVELOPMENT-TIMELINE.md](../../docs/QIANXING-DEVELOPMENT-TIMELINE.md) · [QIANXING-FIELD-NOTES.md](../../docs/QIANXING-FIELD-NOTES.md)。遇到症状先查事故库再改代码。
> **P0 合同/账本/质量/失败/能力**：[CAPABILITY-CONTRACT.md](../../docs/CAPABILITY-CONTRACT.md) · [经验账本](../../docs/QIANXING-EXPERIENCE-LEDGER.md) · [质量基准](../../docs/QUALITY-BAR.md) · [失败案例](../../docs/FAILURE-CASES.md) · [生产能力矩阵](../../docs/QIANXING-PRODUCTION-CAPABILITIES.md)。

## 0. 唯一入口与三条路径

套件提供三条路径，先选一条再动手：

| 你要做的事 | 路径 | 入口命令 |
| --- | --- | --- |
| 从设计到可玩（有 GameForge 游戏或 spec） | 设计编译 → 装配 → 真机 | `forge qianxing scaffold/build/validate/plan/apply` |
| 直接写真实地图（节点图/资产/模型/UI） | 宿主 CLI + 套件门禁 | `node <hostRoot>/bin/gsts.mjs assets:*`，再用套件 `plan/apply` 收口 |
| 只有素材/文档/知识（不碰地图） | 本地能力 | `forge qianxing shapefit`、`forge qianxing assets`、`qianxing/knowledge` |

## 1. 前置（30 秒）

```bash
node --version                      # >= 20
node bin/forge.mjs qianxing host detect --json   # 宿主 found/built/commands
node bin/forge.mjs check            # Lab OS 契约
node scripts/check.mjs              # 文档链接/技能结构
```

- **宿主路径可配置，不是硬编码**：显式 `--host <dir>` 优先；否则按 `QIANXING_HOST_ROOT` → `QIANXING_HOST`
  → 项目根 `qianxing.config.json.hostRoot`（相对路径按项目根）→ `sources.json.hostRoot`（记录值，标 source=recorded）解析。
  统一实现在 `qianxing/adapters/host-tools.mjs`；缺宿主抛 `HOST_ROOT_MISSING` / `HOST_TOOL_MISSING`，带 searched/remedy/affectedUseCases。
- **宿主基线**：宿主提交 `93957ae5`（技能原文）；套件知识库 `hostCommit` 为 `4b2e262d`。升级宿主后必须重跑 `host detect` 与知识门禁。
- **缺宿主时的行为**（实测）：`host detect` 返回 `found:false` + warnings（退出码仍 0，结构化结果）；`build --compile` 跳过编译、只产
  `host-project/` 源码与手册（`reason=host-not-found`）；`plan/apply` 把注入/挂载步骤标 `blocking`，错误码
  `GRAPH_HOST_REQUIRED` / `HOST_INJECT_REQUIRED` / `GRAPH_ID_REQUIRED`；模块缺失时 CLI 退出码 **3**。
- **假宿主**：`QIANXING_HOST_STUB=<dir>` 启用确定性假产物（测试/演示用，不写真实地图）。

## 2. 能力面路由表（先查表，再读那一篇）

| 你要做的事 | 读哪篇 | 跑什么 | 验收断言 |
| --- | --- | --- | --- |
| 从零到真机可玩（阶段 0–8） | [references/game.md](references/game.md) | `scaffold → build → validate --gate → plan → apply` | 每阶段门禁读数（见该篇阶段表） |
| 2D UI 游戏全链路（Lua + 界面） | [references/lua-ui.md](references/lua-ui.md) | `build` 产 `lua/*.lua` + `client-ui/*`；静态校验 | `lua` 静态校验 0 失败 + 真机 `module ok` |
| 声明式 UI / 控件树 / 层序 | [references/ui.md](references/ui.md) | `build` → `client-ui/controls.json`、`mapping.md` | 控件树回读（root 9）+ 无遮挡断言 |
| 模拟器 2D 生产线 | [references/sim.md](references/sim.md) | 宿主 `client:sim` 或套件产物 | `runCase` 全绿；真机另验 |
| 服务端调客户端图 / DSL 写图 | [references/nodegraph.md](references/nodegraph.md) | `build` 产 `nodegraph/*.dsl.md`；宿主编译 | `gameNodeCount <= 2000`；f8 记录 |
| 读真实图 / 追数据来源 | [references/gil-read.md](references/gil-read.md) | 宿主 `tools/*.ts` 只读工具 + `assets:node-graphs read` | `explain` 逐条对得上；0 悬空 |
| .gil 资源写回 / 编译诊断 / 地图写回 | [references/gil-ops.md](references/gil-ops.md) | `apply` 的 `resources/world/map` 阶段 | 写后回读 + Save/Temp 同 SHA |
| 静态 GIL 模型规划/拼装/写回 | [references/blueprint.md](references/blueprint.md) | 宿主 `assets:static-assemblies plan/...` | `inspect` + `export` 两层 Transform |
| 新工程初始化 / 目录链接 | [references/bootstrap.md](references/bootstrap.md) | `forge qianxing scaffold`；宿主 `scripts/bootstrap-game.mjs` | 工程目录 + `.agents/project.json` 地图登记 |
| 图片素材 → GIA/控件模板 | [references/image.md](references/image.md) | `forge qianxing shapefit doctor/fit/gia/validate` | 产物 6 件 + `validate` 通过 |
| 音效选型/接入/验证 | [references/audio.md](references/audio.md) | `forge qianxing assets status/search/pick/emit` | 选型清单 `validate` 通过 + 真机听感 |
| 查能力/限制/节点/API | [references/knowledge.md](references/knowledge.md) | `qianxing/knowledge/*.json` + `docs/QIANXING-HOST-KNOWLEDGE.md` | 每条带 docId / hostCommit |
| 真机试玩 / 注入核验 / 日志 | [references/playtest.md](references/playtest.md) | 宿主 `ys-*` 工具链 + `gia_log.py` | 日志 `boot`/`module ok` + 截图 |
| 差分取证 CLI | [references/diff.md](references/diff.md) | 宿主 `diff-gil-files.ts`、`qax-diff.mjs` | 变更集合 = 预期改动，其余逐字节相同 |
| GUI 采集/标注/状态机 | [references/gui.md](references/gui.md) | 宿主 `worldsvc.py` / `ys-capture` | `state` + `evidence` 可复算 |
| 文档导航/维护/反向路由 | [references/docs.md](references/docs.md) | 知识索引 + 文档地图 | 引用路径真实存在（`check.mjs`） |
| 真机症状（看不见/没声/点不动/尺寸不对） | [docs/QIANXING-FIELD-NOTES.md](../../docs/QIANXING-FIELD-NOTES.md) + 对应能力篇 | `forge qianxing verify <game-dir>` 生成试玩清单 | 逐项勾选 + 截图/日志证据 |

## 3. 本地可做 vs 必须宿主（缺宿主时的判据）

| 层 | 套件本地（不需要宿主） | 必须宿主 |
| --- | --- | --- |
| 设计 | `scaffold`、`build`（蓝图/手册/控件树/Lua/数据表）、`validate` | — |
| 装配编排 | `plan`（纯函数、可 diff、`planHash`） | `apply` 的写盘/注入/挂载步骤 |
| 知识 | `qianxing/knowledge/*.json`、`docs/` | 宿主 `docs/game-engine-knowledge/`（只读） |
| 素材 | `shapefit`（需 primitive 后端）、`assets` 目录选型（需目录缓存） | 编辑器导入、运行时 id 映射 |
| 真机 | — | 编译、注入、地图写回、试玩、日志 |

**报告口径**：`计划就绪 → 候选就绪 → 写回成功 → 用户视觉核验 → 行为验证` 五个状态不许混称「完成」；
只做到模拟器/静态校验时必须明说「真机未验」。

## 4. 禁止事项

1. **不重写宿主内核**：.gia/.gil 编解码、编译器、注入、地图写回不复制进套件；只做编排 + 校验 + 手册。
2. **不硬编码宿主路径**：文档与代码用 `<hostRoot>` 占位；宿主默认路径只作历史记录且必须标「可配置」。
3. **不把网页游戏冒充千星**：Canvas/H5 原型不是千星交付；千星交付 = 可导入资产 + 编辑器配置 + 真机证据。
4. **不跳过回读**：任何 `--write` 之后必须 `list/inspect/export` 回读；没有回读的「成功」不算成功。
5. **不伪造证据**：缺宿主/缺编辑器的步骤降级为手册与 TODO，不写「已通过」。
6. **不越写域**：任务卡 scope 外的 `qianxing/**`、`test/**` 等由对应写域负责。

## 5. 常用命令（复制即用）

```bash
# 1) 宿主探测（缺宿主时先看这里）
node bin/forge.mjs qianxing host detect --json
# 2) 设计编译 + 门禁
node bin/forge.mjs qianxing scaffold <game-dir> --write
node bin/forge.mjs qianxing build <game-dir> [--compile] [--assets <selection.json>]
node bin/forge.mjs qianxing validate <game-dir> --gate
# 3) 装配（先只读计划，再执行）
node bin/forge.mjs qianxing plan <game-dir> --write
node bin/forge.mjs qianxing apply <game-dir> --dry-run
node bin/forge.mjs qianxing apply <game-dir>
# 4) 素材
node bin/forge.mjs qianxing shapefit doctor
node bin/forge.mjs qianxing assets status
# 5) 真机试玩清单（每个功能点都要勾；含证据槽）
node bin/forge.mjs qianxing verify <game-dir> [--asset-refs <asset-refs.json>]
```

## 6. 参考清单（16 篇）

game · lua-ui · ui · sim · nodegraph · gil-read · gil-ops · blueprint · bootstrap · image · audio · knowledge · playtest · diff · gui · docs

每篇固定六段：**何时用 / 输入 / 套件命令 / 验收断言 / 已知限制 / 来源**，并单列「宿主不可用时怎么办」。

## 7. 与其它技能的关系

- `game-forge`：Canvas 引擎游戏（浏览器）+ Lab OS；遇到千星任务会路由到本技能。
- 本技能：千星奇域唯一入口；不重复 game-forge 的引擎/资产管线。
- 宿主技能原文只作**来源核对**（commit 93957ae5），日常不再逐条加载宿主技能。

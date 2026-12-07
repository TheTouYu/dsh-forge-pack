# GameForge

> 零依赖的 Canvas 2D 游戏引擎 + 像素资产套件 + Agent 技能 + Experience Lab OS（反馈闭环 / 玩家数据 / 难度校准 / 感知验收 / 发布模板）。
> 为「手机浏览器里直接玩、每次迭代都能立刻看到变化、每个反馈都不丢失」而设计。

> **每个新会话先读 `AGENTS.md` + `HANDOFF.md`，运行 `npm run forge:status`。**
> 会话开局/迭代/交接：见 [docs/SESSION_LIFECYCLE.md](docs/SESSION_LIFECYCLE.md)；Lead 操作：见 [docs/TEAM_LEAD.md](docs/TEAM_LEAD.md)；冻结规格：见 [docs/LAB_OS.md](docs/LAB_OS.md)。

GameForge 是两个仓库里的第二个仓库：

| 仓库 | 作用 |
| --- | --- |
| **game-forge**（本仓库） | 引擎 engine/、资产套件 assetkit/、生成资产 assets/dist/、资产工作室 studio/、Agent 技能 skill/game-forge/、文档 docs/ |
| **stardust-survivors** | 用本仓库制作的游戏《星屑幸存者》，dev server 把本仓库挂载为 /forge/ |

## 快速开始

```bash
npm install                 # 只装无头渲染依赖 @napi-rs/canvas
npm run forge:status        # 新会话第一件事：只读现状（Lab OS）
npm test                    # 引擎冒烟测试
npm run assets              # 重新生成 assets/dist（改资产定义才需要）
npm run serve               # 零依赖静态服务 + 实时刷新
node examples/mini/snapshot.mjs --at 2   # 无头截图 → examples/tmp/
npm run check               # 文档链接 / 技能结构 / 示例 import 自检
```

浏览器打开：

- 迷你示例 **http://127.0.0.1:5174/examples/mini/**（键盘/触摸都可玩）
- 资产工作室 **http://127.0.0.1:5174/studio/**（studio/ 合并后可用）
- 契约文档 **http://127.0.0.1:5174/docs/CONTRACT.md**
- 落地页 **http://127.0.0.1:5174/**

游戏本体（stardust-survivors）的 dev server 在 **5173**，会把本仓库挂到 `/forge/`；本仓库的 serve.mjs 固定用 **5174**，两者互不抢占。

## Lab OS（会话记忆 / 任务 / 交接）

仓库才是记忆：`HANDOFF.md`（接手包）+ `project/state.json`（阶段/目标/风险）+ 任务卡与 Context Pack。
每个新会话按 [docs/SESSION_LIFECYCLE.md](docs/SESSION_LIFECYCLE.md) 开局，Lead 按 [docs/TEAM_LEAD.md](docs/TEAM_LEAD.md) 组织并行开发；CLI 规格以 [docs/LAB_OS.md](docs/LAB_OS.md) §5 为准。

| 命令 | 作用 |
| --- | --- |
| `npm run forge:status` | ≤40 行现状：阶段 / 脏工作区 / 开放任务 / 下一步 / 健康（只读） |
| `npm run forge -- task new/list/claim/close/pack` | 任务卡与 Context Pack（pack ≤120 行 + spawn prompt） |
| `npm run forge -- feedback add/list/show/triage/close/link` | 反馈一等公民：结构化落盘、fingerprint 查重、关联任务/复盘/证据 |
| `npm run forge:retro -- --notes ... --next ...` | 本轮复盘：写 journal/retro，更新 `state.nextActions`；摩擦用 `--friction "tag: detail"` |
| `npm run forge:handoff` | 生成 `HANDOFF.md` + `HANDOFF.json`；`--check` 校验、`--prompt` 打印新会话开场白 |
| `npm run forge -- check` | Lab OS 契约快照 / 架构 / 预算 / 链接检查（合并前必跑） |
| `npm run forge -- lab sync` / `lab report` | 仅 toolkit：同步各游戏 retro、生成 `experience/REPORT.md` |

等价写法：`npm run forge -- <子命令>` 与 `node bin/forge.mjs <子命令>`；全局参数 `--repo/--json/--quiet/--help`，退出码 `0/1/2`。

## Experience Lab Phase 2（v0.3）

把《弈境·中国象棋》两轮真实迭代 + 三轮玩家反馈里可复用的部分固化成套件能力。证据与决策见 [experience/cases/xiangqi-2026-12-03.md](experience/cases/xiangqi-2026-12-03.md)、[experience/cases/xiangqi-feedback/](experience/cases/xiangqi-feedback/) 与 [docs/PHASE2-CONTRACT.md](docs/PHASE2-CONTRACT.md)。

| 能力 | 用法 / 位置 |
| --- | --- |
| 反馈一等公民 | `forge feedback` + `project/feedback/`；status/handoff/check/lab 全链路可见、可闭环 |
| 玩家数据标准 | [docs/TELEMETRY.md](docs/TELEMETRY.md) + `templates/game/tools/telemetry-analyze.mjs`（认真/快速口径、样本告警、隐私红线） |
| 难度校准模板 | [docs/DIFFICULTY.md](docs/DIFFICULTY.md) + `templates/game/tools/{calibrate,aibench}.mjs`（纯适配器、`--self-test`） |
| 发布/LAN 模板 | [docs/DEPLOY.md](docs/DEPLOY.md) + `templates/game/tools/{build,deploy,lan-server}.mjs`（原子发布、回滚、/__health） |
| 感知/成长规范 | [skill/game-forge/references/player-perception.md](skill/game-forge/references/player-perception.md)、[opponent-growth.md](skill/game-forge/references/opponent-growth.md) |
| 存档迁移 | SaveStore `readVersioned/writeVersioned`（[docs/CONTRACT.md](docs/CONTRACT.md) §14，纯增量） |
| 交接外部证据 | `project/state.json` 的 `evidence[]`/`nextSessionPrompt`，handoff §0/§6 渲染 |

新游戏仓库：复制 `templates/game` 后按上面模板接 Telemetry/Calibrate/Deploy；验收口径见 SKILL §12 与 [docs/ITERATION.md](docs/ITERATION.md)。

## v0.4 · 高品质首版生产线（体验门禁 / 美术 / 音频 / 叙事 / 内容）

七侠传 v0.1「内部 10/10、玩家 10/100」的复盘上浮：不是内容不够多，是**体验结构缺失**。v0.4 把「从零做一款高质量游戏」拆成可执行的阶段门禁与四条生产线：

| 能力 | 位置 | 命令 / 入口 |
| --- | --- | --- |
| 立项 / 阶段门禁 | [docs/KICKOFF.md](docs/KICKOFF.md) + meta-forge spec/11 | 新项目先填 GAME-BRIEF / QUALITY-BAR / PRODUCTION-PLAN，未立项不写玩法代码 |
| 体验扫描门禁 | [lib/experience/](lib/experience/) | `npm run forge -- experience scan <game-dir> --gate` |
| 美术生图（一图多素材） | [docs/ART-GENERATION.md](docs/ART-GENERATION.md) + [artkit/](artkit/) | `node tools/art-generate.mjs` → 模型生成 → `node tools/art-slice.mjs` → review |
| 音频 / 视频 | [docs/AUDIO-VIDEO-PIPELINE.md](docs/AUDIO-VIDEO-PIPELINE.md) + [audiokit/](audiokit/) | `node tools/media-ingest.mjs`；引擎 AudioBus 淡入淡出 + `createVideoPlayer` |
| 叙事演出 | [docs/STORY-PIPELINE.md](docs/STORY-PIPELINE.md) + [engine/story/](engine/story/) | `node tools/story-check.mjs`；场景里用 `CutscenePlayer`/`DialogueBox` |
| 内容契约 | [docs/CONTENT-SCHEMA.md](docs/CONTENT-SCHEMA.md) | `node tools/content-check.mjs`（发布前 `--strict`） |
| 新游戏脚手架 | [templates/game/](templates/game/) | 含 art-plan / media-sources / story / content 示例 + KICKOFF / GAME-BRIEF |

原则：**先立项再写代码；先垂直切片达到品质，再量产扩展；内部全绿 ≠ 玩家满意。** 阶段门禁与质量基准见 [docs/KICKOFF.md](docs/KICKOFF.md)。

## v0.6 · 千星奇域特供（qianxing）

把通用 GameForge 游戏编译成千星奇域（原神 UGC）工程形态：服务端逻辑/地图/节点图交给宿主 [xgenshin-ts](https://github.com/TheTouYu/genshin-ts) 编译注入；7.1 新客户端控件（11 类）+ 客户端 Lua + 控件索引映射由本套件补齐。

    node bin/forge.mjs qianxing host detect            # 探测宿主（位置/构建/CLI 命令面）
    node bin/forge.mjs qianxing scaffold <game-dir>    # 生成适配 spec（推断+TODO）
    node bin/forge.mjs qianxing build <game-dir>       # 编译千星工程包
    node bin/forge.mjs qianxing validate <game-dir> --gate

产物：blueprint.json / build-manual.md / host-project/ / client-ui/ / lua/ / data/ / report.json。
详见 [docs/QIANXING.md](docs/QIANXING.md) · 决策 [ADR-0003](project/decisions/ADR-0003-qianxing-adapter.md) · 技能 [qianxing-adapt.md](skill/game-forge/references/qianxing-adapt.md)。

## v0.7 · 从「两天 5 次发布」固化的体验闭环（2026-12）

把《弈境·中国象棋》2026-12-04/05 两天真实迭代（7 条 retro · 14 条玩家反馈 · 5 次发布）里可复用的部分固化：**玩家可感知状态的覆盖矩阵、真实数据→缺陷复盘、批次化反馈交付、发布纪律与独立审计**。

| 能力 | 位置 | 命令 / 入口 |
| --- | --- | --- |
| 感知状态覆盖矩阵 | [docs/EXPERIENCE-ACCEPTANCE.md](docs/EXPERIENCE-ACCEPTANCE.md) §12 + [模板](templates/game/docs/EXPERIENCE-ACCEPTANCE.md) | 每个可感知状态 = 永久快照 + 验收句 + 断言；装备→五面联动；AI 文案 phase 断言 |
| 快照确定性门禁 | [templates/game/tools/snapshot-check.mjs](templates/game/tools/snapshot-check.mjs) + `project/snapshots.json` | 单场景 = all、all 两遍 sha256 一致；失败中文列场景；v0.7.1 构建指纹缓存（输入未变热跑 0 渲染，`--force` 强制全量，见 [ITERATION §11.3](docs/ITERATION.md)） |
| 真实数据→缺陷复盘 | [docs/TELEMETRY.md](docs/TELEMETRY.md) §8 | 重放→最小局面→回归用例→基线→校准→发布记录；`moves` 必选 |
| 局域网匿名数据通道（opt-in） | [docs/DEPLOY.md](docs/DEPLOY.md) §6 / §9 | `--feedback data/feedback.jsonl` 默认关闭；`feedback-report.mjs` 汇总 |
| 批量反馈分诊与批次交付 | [docs/LAB_OS.md](docs/LAB_OS.md) §5.7 + [模板](templates/game/docs/PLAYER-FEEDBACK.md) | A/B/C 批次、决策点先给默认值、每批一次发布窗口 |
| 发布纪律与独立审计 | [docs/DEPLOY.md](docs/DEPLOY.md) §9 · [docs/ITERATION.md](docs/ITERATION.md) §15 | 预览→生产同产物、`--keep` 回滚预算、跳过版本声明、fresh-context verifier |
| 两天真实案例 | [experience/cases/xiangqi-2026-12-04.md](experience/cases/xiangqi-2026-12-04.md) | 真实数字与失败/摩擦保留，L10 根着法排序与独立审计 2 个 P1 |

原则：**内部全绿只证明没崩；覆盖矩阵缺项、快照不可复现、没有独立审计，都算未验收。** 门槛与红线见 [docs/EXPERIENCE-ACCEPTANCE.md](docs/EXPERIENCE-ACCEPTANCE.md) §12。


## v0.8 · 千星套件正式化（吸收 + 接入）

v0.8 把千星从「子模块」升级为正式 L1 套件：单仓三层双剖面（core/canvas/qianxing），吸收宿主 38 技能/99 工具/14 知识主题（154 条迁移矩阵），并把套件接入新会话与新工程。

    node <dsh-forge-pack>/scripts/init.mjs --kind qianxing --dir ../my-qx   # Lab OS + forge-kit + 首张任务卡
    node bin/forge.mjs qianxing verify <game-dir>                           # 真机试玩清单（含证据槽）
    node bin/forge.mjs qianxing host detect --json                          # 宿主可配置（QIANXING_HOST_ROOT）

- 契约：[docs/QIANXING-SUITE.md](docs/QIANXING-SUITE.md) · 发展线：[docs/QIANXING-DEVELOPMENT-TIMELINE.md](docs/QIANXING-DEVELOPMENT-TIMELINE.md) · 真实事故库：[docs/QIANXING-FIELD-NOTES.md](docs/QIANXING-FIELD-NOTES.md)
- P0 取证与定义：[能力合同](docs/CAPABILITY-CONTRACT.md) · [经验账本](docs/QIANXING-EXPERIENCE-LEDGER.md) · [质量基准](docs/QUALITY-BAR.md) · [失败案例](docs/FAILURE-CASES.md) · [生产能力矩阵](docs/QIANXING-PRODUCTION-CAPABILITIES.md) · [P0 证据包](experience/p0/README.md)
- 基础建设全量计划：[FOUNDATION-COMPLETION-PLAN](docs/FOUNDATION-COMPLETION-PLAN.md) · 决策 [ADR-0014](project/decisions/ADR-0014-foundation-first.md)（基础建设未验收前不写游戏内容）
- 吸收：[docs/QIANXING-ABSORB.md](docs/QIANXING-ABSORB.md)（执行记录）· 决策：ADR-0009/0010/0011/0012

## 三层协同（L2 游戏 → L1 套件 → L0 元方法）

本仓库是中间的 L1 层：**下游游戏仓库产生反馈/复盘，本仓库聚合成套件升级；本仓库的经验再喂给 L0 元仓库（meta-forge），升级"构建方法"本身。**
三层都跑同一个飞轮：记录 → 聚合 → 判定（复现≥2 或 high 才升级）→ 固化 → 分发；层与层之间只传「原始记录 + 契约版本」。

| 层 | 仓库 | 一轮结束时的动作 |
| --- | --- | --- |
| L2 游戏 | xiangqi-master / stardust-survivors | `forge feedback add / close` → `task new --feedback` → `forge:retro` → `forge:handoff` |
| L1 套件 | game-forge（本仓库） | `forge lab sync` 看 REPORT → RFC/任务 → 改模板/API/检查 → semver 发版 → 游戏跑 `forge -- check`/verify |
| L0 元方法 | meta-forge | `metaf lab sync` + `metaf metrics` → RFC → 改 spec/kit → `metaf upgrade` 分发 |

**完整操作手册（含每步命令、数据位置、升级回滚、演练）**：meta-forge 仓库的 `docs/THREE-REPO-LOOP.md`（本机在 `E:/h/plugins/meta-forge`，路径可配置）；可执行演练见该仓库 `scripts/demo-three-repo-loop.sh`。

> 当前状态：**game-forge v0.8.0**（2026-12-06，单干线 feat/qianxing-suite）；套件准入见 `npm run audit` / `forge check` / `npm test`。L2 游戏通过 plugin `init --kind qianxing` 或 vendored kit 使用本仓库，升级后跑 `forge:status / check / verify` 兼容门禁。

## 命令

| 命令 | 作用 |
| --- | --- |
| `npm test` | `node --test` 冒烟测试：RNG 确定性、Node 资产加载、无头 step/render |
| `npm run assets` | 用 assetkit 生成 PNG 图集 / WAV / atlas.json |
| `npm run assets:check` | 校验契约要求的帧与音效齐全 |
| `npm run serve` | 仓库根静态服务 + SSE 实时刷新（端口 5174，`--port/--host/--no-watch`） |
| `npm run snapshot:mini` | 无头渲染 examples/mini 并输出 PNG 到 examples/tmp/ |
| `npm run check` | 自检：文件齐全、技能 frontmatter、Markdown 链接、示例 import、资产键 |
| `npm run forge -- check` | Lab OS 检查：契约快照 / 架构 / 预算 / 文档链接（合并前必跑） |
| `npm run skill:install` | 把 skill/game-forge 安装到 `${DSH_HOME:-~/.dsh}/skills/game-forge` |
| `npm run studio` | 同 serve（资产工作室入口的别名） |

## 目录

```
engine/       # 运行时：Game 循环、Renderer、Camera、Input/TouchStick、Assets、Audio、Particles、UI、story/演出、media/视频
assetkit/     # 构建期：像素画定义 -> PNG 图集 + WAV 音效 + atlas.json，零依赖 PNG/WAV 编码器
artkit/       # 构建期：参考图/AI 生图 -> 色板/像素化/切图/来源清单（PROVENANCE）
audiokit/     # 构建期：WAV 解析、music.json/manifest、音频/视频入库与来源登记
assets/dist/  # 生成物（提交进 git，游戏直接消费）
studio/       # 资产浏览器（所见即所得地看每个帧和音效）
examples/     # 可玩示例；examples/mini 是最小完整游戏 + 无头截图样板
scripts/      # serve.mjs / check.mjs / install-skill.sh
skill/game-forge/  # 给 DSH Agent 的技能：SKILL.md + references（含会话生命周期/Lead/Lab OS）
bin/ lib/     # Lab CLI（bin/forge.mjs）与记忆/交接/检查实现
project/      # 结构化记忆：state/debt/journal/tasks/retro/decisions/metrics
HANDOFF.md    # 生成物：新会话接手包（HANDOFF.json 为机器版）
contracts/    # 仅 toolkit：API 快照、预算棘轮
experience/   # 仅 toolkit：跨游戏经验聚合（lab sync/report）
docs/         # 契约、架构、内容、迭代、Lab OS、Lead/会话手册、路线图、贡献指南
test/         # node --test 单元测试
```

## 文档

| 文档 | 内容 |
| --- | --- |
| [docs/CONTRACT.md](docs/CONTRACT.md) | **冻结的公开接口契约**（并行开发唯一真相源） |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 分层、运行时数据流、双端渲染、性能预算 |
| [docs/CONTENT_GUIDE.md](docs/CONTENT_GUIDE.md) | 加敌人/武器/升级/关卡/波次的数据驱动配方 |
| [docs/ITERATION.md](docs/ITERATION.md) | 无头截图 + 浏览器预览的最小迭代闭环 |
| [docs/ROADMAP.md](docs/ROADMAP.md) | v0.1/v0.2/v0.3 已完成、v0.4 候选与非目标 |
| [docs/PHASE2-CONTRACT.md](docs/PHASE2-CONTRACT.md) | Experience Lab Phase 2 冻结契约（证据→模式→交付→写域→验收） |
| [docs/TELEMETRY.md](docs/TELEMETRY.md) | 匿名对局 schema、认真局口径、隐私红线、真实数据→缺陷复盘六步、opt-in 回传 |
| [docs/DIFFICULTY.md](docs/DIFFICULTY.md) | 目标胜率带、bot 模型、样本量、A/B、AI 缺陷复盘与根搜索稳定性（§10） |
| [docs/DEPLOY.md](docs/DEPLOY.md) | 原子发布/回滚、只读 vs opt-in 回传、多环境发布纪律与回滚预算（§9） |
| [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) | worktree/分支/提交规则、并行所有权地图 |
| [docs/LAB_OS.md](docs/LAB_OS.md) | Lab OS 冻结规格：CLI、JSON schema、HANDOFF、检查、经验回流 |
| [docs/SESSION_LIFECYCLE.md](docs/SESSION_LIFECYCLE.md) | 会话开局 → 迭代 → retro+handoff → 新会话的清单 |
| [docs/TEAM_LEAD.md](docs/TEAM_LEAD.md) | Lead 手册：切卡、worktree、Context Pack、验收、合并 |
| [docs/KICKOFF.md](docs/KICKOFF.md) | **从零做高品质游戏的操作手册**：立项 → 垂直切片 → 量产 → 发布 + 生产线命令 |
| [docs/EXPERIENCE-ACCEPTANCE.md](docs/EXPERIENCE-ACCEPTANCE.md) | 双轨验收、全绿假阳性、感知覆盖矩阵（§12）、装备五面联动、phase 断言、独立审计 |
| [docs/ART-GENERATION.md](docs/ART-GENERATION.md) | 一图多素材 sheet 规范、生图 prompt/适配器、切图/审核/PROVENANCE |
| [docs/AUDIO-VIDEO-PIPELINE.md](docs/AUDIO-VIDEO-PIPELINE.md) | 音乐/环境音/视频来源登记、music.json、AudioBus 淡入淡出与视频过场 |
| [docs/STORY-PIPELINE.md](docs/STORY-PIPELINE.md) | 剧本写作规范、CutscenePlayer/DialogueBox、演出覆盖率验收 |
| [docs/CONTENT-SCHEMA.md](docs/CONTENT-SCHEMA.md) | 英雄/章节/Boss/成长内容契约与 content-check 门禁 |
| [docs/ART-PIPELINE.md](docs/ART-PIPELINE.md) | 参考图 → 色板/像素预览 → PROVENANCE 的旧管线（artkit v0.1） |
| [skill/game-forge/SKILL.md](skill/game-forge/SKILL.md) | DSH Agent 技能：新 Agent 半小时上手 |
| [examples/mini/README.md](examples/mini/README.md) | 迷你示例说明与无头截图用法 |

## Agent 技能

```bash
bash scripts/install-skill.sh          # 复制到 ${DSH_HOME:-$HOME/.dsh}/skills/game-forge
bash scripts/install-skill.sh --link   # 符号链接（改技能立即生效）
```

安装后，新会话里用户说「做游戏 / 迭代游戏 / 加关卡 / 加敌人 / 改像素资产 / 看看游戏画面」会命中 `game-forge` 技能。
技能内容为人/AI 双读：会话开局/交接、快速开始、仓库地图、契约要点、内容与资产配方、截图自检、协作规则、质量清单、常见坑。
references/：engine-api、add-content、asset-guide、iterate、deploy、session-lifecycle、team-lead、lab-os、player-perception、opponent-growth（渐进披露，按需读）。

## 设计目标

- **零运行时依赖**：浏览器直接跑 ES Module，不需要打包器；秒级热刷新。
- **所见即所得**：所有游戏画面都在 Canvas 里绘制，可用 Node + @napi-rs/canvas 无头渲染成 PNG 截图，Agent 能自己「看到」画面。
- **数据驱动内容**：敌人、武器、升级、波次全是 JS 数据表，新增内容不改引擎。
- **模块化**：engine / assetkit / content / ui 边界清晰，多人可并行走不同 git worktree。
- **手机优先**：竖屏 360×640 逻辑分辨率，单指操作，45–60fps。

## 契约

并行开发前先读 **docs/CONTRACT.md**。引擎公开 API 在该文档冻结，改动必须经 Lead 协调；允许向后兼容的增量扩展（新增可选参数、新增导出、新增 manifest 字段）。

会话记忆/任务/交接的仓库契约见 **docs/LAB_OS.md**（CLI、JSON schema、HANDOFF 规格、检查与经验回流，Phase 1 冻结）。

## License

MIT
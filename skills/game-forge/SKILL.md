---
name: game-forge
description: 用 GameForge（零依赖 Canvas 2D 引擎 + 像素资产套件）做游戏、迭代游戏、加关卡、加敌人、加武器/升级、改像素资产、无头截图验收画面；也覆盖 Lab OS 会话开局（读 AGENTS.md/HANDOFF.md、forge:status、task pack）与上下文接近上限时的 retro+handoff 交接；以及玩家感知/成长验收、难度校准、玩家数据导出分析、体验契约与双轨验收、高品质首版生产线（立项/美术生图/音频视频/叙事演出/内容契约）。用户说「从零开新游戏」「立项」「高质量首版」「美术素材」「剧情演出」时也加载本技能。用户说「做游戏」「迭代游戏」「加个关卡」「加个敌人」「加武器/升级」「改像素资产」「游戏技能」「看看游戏画面」「继续上次进度」「生成 handoff」「皮肤/成就/成长系统」「玩家反馈」「难度校准」时加载本技能。
whenToUse: 用户要开发/修改/验收用 GameForge 引擎做的 Canvas 游戏（如《星屑幸存者》），或要新增敌人/武器/升级/关卡、改像素资产、做无头截图对比；要做皮肤/成就/成长等玩家感知验收、难度校准、玩家数据导出分析；游戏被评低分/重写立项/体验验收时也要用它；还要在 GameForge/skill 仓库任务开始时做 Lab OS 会话开局、续接上一轮、生成交接。不是 dsh-go 手机 App 的界面/插件问题。
---

# GameForge 游戏开发技能

这个技能有两个入口：**Lab OS 会话开局**（每次新会话先做）与**游戏开发/迭代**（做内容、资产、验收）。
长内容都在 references/ 里，按需读，不要一次全读。

## 0. 会话开局（Lab OS，每次新会话必须先做）

1. 读启动文件，顺序固定：`AGENTS.md`（约束）→ `HANDOFF.md`（当前状态/下一步）→ `project/state.json`。
2. 运行 `npm run forge:status`（只读：阶段/脏工作区/开放任务/下一步/健康）。
3. 有任务卡就取上下文包：`npm run forge -- task pack <id>`，只读 pack 指向的文件。
4. 向用户复述 1–3 行「当前阶段 + 本轮目标 + 关键约束」，然后开工。

禁止：通读整个仓库、凭聊天记忆继续、跳过 HANDOFF/state。

- 完整生命周期 → [references/session-lifecycle.md](references/session-lifecycle.md)；命令速查 → [references/lab-os.md](references/lab-os.md)
- 仓库级清单 → `docs/SESSION_LIFECYCLE.md`

## 0.5 人在环（HITL）协议

用户不会敲命令，只会说「加功能 / 做完了吗 / 我试玩了，反馈是… / 生成交接」。你把话翻译成 Lab OS 动作，**聊天不是记忆，project/ 才是**：听到试玩/反馈 → 先 `npm run forge -- feedback add --verbatim "原话" --summary "一句话问题" --source player --tag ... --severity ...`，再 triage/建卡（禁止只回"我记下了"）；听到「可以发布吗」→ 跑 test/check/verify + 截图/数字给证据；听到「生成交接/开新会话」→ retro（含 frictions/feedback）→ handoff → 给新会话第一句。

- 有 HANDOFF 读 HANDOFF；无 HANDOFF（小修）靠 AGENTS + state + `forge status` 的开放反馈/nextActions 续接；大功能/跨 ≥2 写域/上下文将满 → 主动收尾（话术见 [references/session-lifecycle.md](references/session-lifecycle.md) §9）。

## 0.6 千星奇域任务 → 加载 qianxing-forge

用户说「千星奇域 / 千星沙箱 / UGC 游戏 / 上千星 / 千星适配 / 客户端 Lua / 节点图 / .gia/.gil 写回 / 真机试玩」时：
1. 加载 `qianxing-forge`（`skill/qianxing-forge/SKILL.md`），按它的能力面路由表进 references（16 篇）。
2. 本技能的 Canvas 引擎/像素资产/体验验收**不适用于千星运行时**；两者只共享 Lab OS 与仓库门禁。
3. 千星产物（.gia/.gil、控件树、Lua、数据表、资源选型）的验收口径以 qianxing-forge 为准。

## 1. 本仓库读什么（按需）

- `docs/CONTRACT.md` —— 冻结的公开 API，说是什么就是什么。
- `README.md` —— 快速开始、命令表、Lab OS 命令与文档链接。
- 本技能参考（按任务挑）：
  - [engine-api.md](references/engine-api.md) —— 引擎 API 速查 + 易错点
  - [add-content.md](references/add-content.md) —— 加敌人/武器/升级/关卡/波次
  - [asset-guide.md](references/asset-guide.md) —— 像素帧/音效/图集
  - [iterate.md](references/iterate.md) —— 无头截图与浏览器预览的迭代闭环（含感知/难度/数据验收）
  - [player-perception.md](references/player-perception.md) —— 感知验收：截图场景 + 瞬时状态覆盖矩阵 + 装备五面联动 + AI 文案 phase 断言 + 教练耗时预算 + 外观可读性 + 公平红线
  - [experience-contract.md](references/experience-contract.md) —— 双轨验收/体验契约/体验扫描门禁/低分重写（判据见 docs/EXPERIENCE-ACCEPTANCE.md）
  - [art-generation.md](references/art-generation.md) —— 一图多素材 sheet 规范、生图适配器、切图/审核/PROVENANCE
  - [audio-video.md](references/audio-video.md) —— 音乐/环境音/视频入库、music.json、AudioBus 淡入淡出与视频过场
  - [story-cutscene.md](references/story-cutscene.md) —— 剧本 schema、CutscenePlayer/DialogueBox、演出覆盖率
  - [content-schema.md](references/content-schema.md) —— 英雄/章节/Boss/成长内容契约与 content-check
  - [qianxing-adapt.md](references/qianxing-adapt.md) —— 千星奇域转发入口（指向 `qianxing-forge`；宿主分工/控件/Lua/写回都在那里）
  - [opponent-growth.md](references/opponent-growth.md) —— 会成长的对手：人格/评分带/受限成长；静态部署见 [deploy.md](references/deploy.md)
  - [session-lifecycle.md](references/session-lifecycle.md) —— 开局/迭代/交接/新会话
  - [team-lead.md](references/team-lead.md) —— Lead 如何切任务、分配、验收、合并
  - [lab-os.md](references/lab-os.md) —— Lab OS 命令速查
- 架构与内容理念：`docs/ARCHITECTURE.md`、`docs/CONTENT_GUIDE.md`；Lead 手册：`docs/TEAM_LEAD.md`。

## 2. 环境

- Node.js >= 20；**零运行时依赖**，浏览器直接跑原生 ES Module，无构建步骤；唯一 devDependency `@napi-rs/canvas`（无头截图）。
- 手机 Ubuntu：`npm install --no-audit --no-fund --registry=https://registry.npmmirror.com`。

## 3. 快速开始

`@bash
npm install                 # 只装无头渲染依赖
npm test                    # 引擎冒烟测试，全绿再动代码
npm run assets              # 重新生成 assets/dist（改了资产定义才需要）
npm run serve               # 零依赖静态服务 + 实时刷新（默认 5174）
node examples/mini/snapshot.mjs --at 2   # 无头截图 → examples/tmp/
npm run check               # 文档链接 / 技能结构 / 示例 import 自检
npm run forge -- check      # Lab OS 契约/架构/预算检查（合并前必跑）
bash scripts/install-skill.sh   # 把本技能安装到 DSH（新会话可发现）
`@

浏览器入口（5174 归本仓库；5173 是游戏仓库 dev server）：

- 落地页 `http://127.0.0.1:5174/`，迷你示例 `/examples/mini/`，工作室 `/studio/`，契约 `/docs/CONTRACT.md`。

## 4. 仓库地图

| 路径 | 是什么 | 通常要不要改 |
| --- | --- | --- |
| `engine/` | 运行时：Game/Scene/Renderer/Camera/Input/Assets/Audio/粒子/UI/math | 任务明确要求时 |
| `assetkit/` | 构建期像素/音效定义与零依赖编码器 | 加帧/加音效时 |
| `assets/dist/` | **生成物，提交进 git**：atlas.json + PNG + WAV | 只经 `npm run assets` 改 |
| `studio/` | 资产浏览器（逐帧/音效/锚点） | 资产可视化任务 |
| `examples/mini/` | 可玩示例 + 无头截图样板 | 改示例/抄写法 |
| `skill/game-forge/` | 本技能（SKILL.md + references） | 技能维护任务 |
| `scripts/` | scripts/serve.mjs · scripts/check.mjs · scripts/install-skill.sh | 工具任务 |
| `docs/` | 契约、架构、内容、迭代、Lab OS、Lead/会话手册 | 文档任务 |
| `bin/` `lib/` | Lab CLI（`bin/forge.mjs`）与检查/记忆实现 | memory/contracts 任务 |
| `project/` `HANDOFF*` | 结构化记忆：state/debt/journal/tasks/retro/health + 接手包 | 按 Lab OS 规则 |
| `test/` | `node --test` 冒烟测试 | 改引擎时补测试 |

游戏本体在另一个仓库，通过 dev server 把本仓库挂载为 `/forge/` 消费 engine 和 assets。

## 5. 契约要点（背下来）

- 逻辑竖屏 **360×640**，原点左上，+y 向下；相机 `x/y` = 视口中心对准的世界坐标。
- 渲染顺序：**背景 → `r.camera(camera, fn)` 世界 → HUD（camera 回调外）**。
- 确定性：模拟逻辑禁止 `Math.random()`，用 `game.rng`；引擎模块顶部不碰 `window/document/localStorage/performance`，浏览器逻辑在函数内保护。
- Node 必须显式给 Assets 传 `fetchJson/loadImage`；无头 canvas 用 @napi-rs/canvas。
- 玩家可见文字**中文**；像素资产文字只允许 ASCII；图集字段名冻结，资产键只增不改不删；`formatTime` 在 `math` 命名空间（`math.formatTime`）。
- 破坏性 API 改动必须先通知 Lead 并更新 `docs/CONTRACT.md`；兼容增量允许。
- Lab OS 契约：`docs/LAB_OS.md` 冻结了 CLI/JSON/HANDOFF 规格，实现按它来。

## 6. 做内容：数据驱动

加敌人/武器/升级/关卡/波次 = **加数据 + 复用现有帧名 + 场景遍历**，不改引擎。完整配方 → [add-content.md](references/add-content.md)。

1. 在游戏仓库 `src/content/*.js` 按现有字段加一条。
2. 选资产键（契约 §11 或 [asset-guide.md](references/asset-guide.md)）；缺帧再走资产管线。
3. 场景 `update` 推进、`draw` 绘制，命中用 `circleOverlap/nearest`。
4. 反馈三件套：粒子 `fx.burst`、飘字 `float.add`、音效 `game.audio.play`，必要时 `camera.shake`。
5. 无头截图 + 固定 seed 验证；数据改动单独提交并记录改前/改后数字。

## 7. 资产管线

新增像素帧/音效 → [asset-guide.md](references/asset-guide.md)。

1. `assetkit/sprites.js`（帧）或 `assetkit/audio/sfx.js`（音效）加定义；锚点 `ox/oy` 决定脚底/中心。
2. `npm run assets` → 生成 `assets/dist/`。
3. `npm run assets:check` → 契约键齐全。
4. 定义与生成物一起提交；玩家可见素材必须登记 sourceType 与授权、程序占位不得进交付（见 docs/ART-PIPELINE.md 与 artkit）。
5. 非像素美术（参考图/AI 生图）、音乐/视频不走 assetkit：见 `docs/ART-GENERATION.md` / `docs/AUDIO-VIDEO-PIPELINE.md`（art-plan → 生成 → art-review → art-slice；media-sources → media-ingest）。

## 8. 所见即所得验证循环（必做）

**改完不看图 = 没改完。** 完整说明 → [iterate.md](references/iterate.md)。

`@bash
node examples/mini/snapshot.mjs --at 1,3    # 多时间点截图
npm test                                     # 逻辑/无头渲染不崩
npm run serve                                # 浏览器亲眼确认（自动刷新）
`@

- 截图在 `examples/tmp/`（gitignore），用 `read_image` 或图片查看器看。
- 固定 `seed` + 固定输入保证截图可对比；看四件事：内容可见、HUD 不挡、反馈明显、无接缝/方框字。
- 汇报附截图路径，让 Lead 不用跑就能判断。

## 9. 浏览器预览与手机

- 本仓库 `npm run serve` → 5174；游戏仓库 dev server 5173（本仓库挂 `/forge/`）；保存自动整页刷新（SSE，零依赖），`/__status` 可机器读。
- 手机同机：`npm run serve -- --host 0.0.0.0` 开局域网 IP:5174；音频先解锁 `game.audio.attachUnlock(canvas)`，canvas CSS 加 `touch-action: none`。

## 10. 协作：Lead、队友与写域

Lead 手册 → [team-lead.md](references/team-lead.md) / `docs/TEAM_LEAD.md`；贡献规则 → `docs/CONTRIBUTING.md`。

- 一写域一 worktree 一分支；只改任务卡 `scope` 内文件；跨域先发消息（三行：改什么/为什么/影响谁）；每个提交可运行、`feat(scope): ...`、不提交 `node_modules/examples/tmp`。
- `HANDOFF.md` 是生成物；`docs/CONTRACT.md` 冻结，破坏性改动先找 Lead。
- 卡住 >20 分钟：立即发三行状态，不要闷头试。

## 11. 上下文接近上限 / 用户说「生成 handoff」

1. 更新 `project/state.json`：nextActions（≤6）与 knownRisks。
2. `npm run forge:retro -- --notes "..." --next "..."`（摩擦用 `--friction "tag: detail"`）。
3. `npm run forge:handoff` → `--check` 确认通过；告诉用户新会话第一句「读 HANDOFF.md 和 AGENTS.md，从 §2 继续」。

细节 → [session-lifecycle.md](references/session-lifecycle.md) / `docs/SESSION_LIFECYCLE.md`。

## 12. 质量清单（提交前逐条勾）

- [ ] `npm test` 全绿（改引擎/资产必跑）
- [ ] `npm run check` 全绿（改 docs/skill/examples 必跑）
- [ ] `npm run forge -- check` 全绿（合并前/改契约/改 project 必跑）
- [ ] `npm run assets:check` 通过（改资产必跑）
- [ ] 无头截图新内容可见、HUD 正常、无接缝/方框字；感知验收截图齐（unlock/reward/equip/collection/growth-select，见 [player-perception.md](references/player-perception.md)）
- [ ] 感知覆盖：每个可感知状态 = 永久快照 + 1 句验收标准；装备→五面联动；AI 文案 phase 断言（[player-perception.md](references/player-perception.md) §7–§9、[EXPERIENCE-ACCEPTANCE.md](../../docs/EXPERIENCE-ACCEPTANCE.md) §12）
- [ ] 快照确定性：单场景 = all、all 两遍 sha256 一致；终图 dpr2、dpr1 只冒烟（[snapshot-check.mjs](../../templates/game/tools/snapshot-check.mjs) + [ITERATION.md](../../docs/ITERATION.md) §11）；同一 suite 单轮只跑一次，缓存命中 = 输入未变复用证据（发布候选/改确定性代码用 --force 全量，§11.3）
- [ ] 提示/教练与外观准入：单次分析 ≤3s 有 loading/可取消/超时兜底；对比度字色 ≥4.0、外缘 ≥1.6（[player-perception.md](references/player-perception.md) §9–§10）
- [ ] 发布前独立审计：fresh-context verifier 无 P0，P1 修复复验；多写域终验串行（[ITERATION.md](../../docs/ITERATION.md) §15、[TEAM_LEAD.md](../../docs/TEAM_LEAD.md) §4.5–§4.6）
- [ ] 体验门禁：`node bin/forge.mjs experience scan <game-dir> --gate` 无 p0；叙事引用率 100%、盲测 ≥6/7、每章新机制、成长维度 ≥3、真人试玩证据落 `project/experience/ACCEPTANCE.json`（playerScore≥60；见 [experience-contract.md](references/experience-contract.md)）
- [ ] 生产线门禁：`art-review.mjs` / `story-check.mjs` / `content-check.mjs` / `media-ingest.mjs --dry-run` 全过（见 `docs/KICKOFF.md`）；立项文档 GAME-BRIEF / QUALITY-BAR / PRODUCTION-PLAN 已填且用户确认（新游戏/新阶段必查）
- [ ] 难度校准：calibrate 相邻阶矩阵无反转、aibench 基线无意外变化（见 docs/DIFFICULTY.md）；玩家数据按认真局口径（≥3s/手）、样本 <30 只作方向、默认不上传（见 docs/TELEMETRY.md）
- [ ] 成长可视化：纯 view-model 可单测、band 硬边界不越阶、选择点可见（见 [opponent-growth.md](references/opponent-growth.md)）；性能/时限类测试与 bench/snapshot **串行**跑（见 docs/ITERATION.md §12）
- [ ] 同 seed 两次模拟一致；手机 360×640 可玩可点、无横向滚动；新增文字中文；diff 只在自己的写域
- [ ] 本轮结论已落盘（state/journal/debt/ADR）；汇报含分支 + commits + 验证命令与结果 + 截图 + 风险/next

## 13. 常见坑

| 坑 | 症状 | 正确做法 |
| --- | --- | --- |
| 凭聊天记忆继续 | 新会话丢失上下文 | 先读 HANDOFF/state，跑 `forge:status` |
| 手改 `HANDOFF.md` | 与生成器冲突、`--check` 失败 | 改 state 后重新 `forge:handoff` |
| 通读仓库找方向 | 上下文瞬间烧光 | 只读 task pack + 按需文件 |
| 用 `Math.random()` | 同 seed 不一致、平衡测不了 | 用 `game.rng` / `scene.rng` |
| HUD 放进 `r.camera` | HUD 跟世界滚动 | 背景/世界在回调内，HUD 在回调外 |
| Node 忘传 loader | `Assets.load` 抛 loader 错误 | 传 `fetchJson + loadImage` |
| 帧名拼错 | 精灵不显示、无报错 | `assets.hasFrame()` / `assets:check` |
| `formatTime` 顶层导入 | SyntaxError | 用 `math.formatTime` |
| 中文变方框 | 无头截图文字是 □ | 无头 Game 传 CJK `font` |
| 直接改别人的分支/写域 | 冲突/被回滚 | 只改自己 scope，跨域先沟通 |
| 内部全绿≠玩家满意 | 测试/截图全绿，玩家却评低分（七侠 10/100） | 跑 experience scan + 真人试玩，验收看玩家价值（见 [experience-contract.md](references/experience-contract.md)） |
| 编辑器看不到新地图 / 知识没落地 | 用户提过的坑复发 | `maps:resync --map-id <id>` 再刷新列表（sync 阶段已自动化）；新坑必须进代码/测试/AGENTS.md/坑表，只写 journal 不算 |

## 14. 一句话流程
> 读 HANDOFF/AGENTS → `forge:status` → task pack → 改 + `npm test` + 截图 → `npm run check` → 小步 commit → 验收 → retro + handoff → 告诉用户新会话第一句。
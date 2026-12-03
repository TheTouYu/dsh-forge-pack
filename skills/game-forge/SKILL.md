---
name: game-forge
description: 用 GameForge（零依赖 Canvas 2D 引擎 + 像素资产套件）做游戏、迭代游戏、加关卡、加敌人、加武器/升级、改像素资产、无头截图验收画面；也覆盖 Lab OS 会话开局（读 AGENTS.md/HANDOFF.md、forge:status、task pack）与上下文接近上限时的 retro+handoff 交接；以及玩家感知/成长验收、难度校准、玩家数据导出分析。用户说「做游戏」「迭代游戏」「加个关卡」「加个敌人」「加武器/升级」「改像素资产」「游戏技能」「看看游戏画面」「继续上次进度」「生成 handoff」「皮肤/成就/成长系统」「玩家反馈」「难度校准」时加载本技能。
whenToUse: 用户要开发/修改/验收用 GameForge 引擎做的 Canvas 游戏（如《星屑幸存者》），或要新增敌人/武器/升级/关卡、改像素资产、做无头截图对比；要做皮肤/成就/成长等玩家感知验收、难度校准、玩家数据导出分析；也要在 GameForge/skill 仓库任务开始时做 Lab OS 会话开局、续接上一轮、生成交接。不是 dsh-go 手机 App 的界面/插件问题。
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

- 完整生命周期 → [references/session-lifecycle.md](references/session-lifecycle.md)
- 命令速查 → [references/lab-os.md](references/lab-os.md)
- 仓库级清单 → `docs/SESSION_LIFECYCLE.md`

## 0.5 人在环（HITL）协议

用户不会敲命令，只会说「加功能 / 做完了吗 / 我试玩了，反馈是… / 生成交接」。你把话翻译成 Lab OS 动作，**聊天不是记忆，project/ 才是**：听到试玩/反馈 → 先 `npm run forge -- feedback add --verbatim "原话" --summary "一句话问题" --source player --tag ... --severity ...`，再 triage/建卡（禁止只回"我记下了"）；听到「可以发布吗」→ 跑 test/check/verify + 截图/数字给证据；听到「生成交接/开新会话」→ retro（含 frictions/feedback）→ handoff → 给新会话第一句。

- 两种新会话都支持：有 HANDOFF 读 HANDOFF；无 HANDOFF（小修）靠 AGENTS + state + `forge status` 的开放反馈/nextActions 续接。
- 大功能/跨 ≥2 写域/上下文将满 → Agent 主动收尾；完整话术模板见 [references/session-lifecycle.md](references/session-lifecycle.md) §9。

## 1. 本仓库读什么（按需）

- `docs/CONTRACT.md` —— 冻结的公开 API，说是什么就是什么。
- `README.md` —— 快速开始、命令表、Lab OS 命令与文档链接。
- 本技能参考（按任务挑）：
  - [engine-api.md](references/engine-api.md) —— 引擎 API 速查 + 易错点
  - [add-content.md](references/add-content.md) —— 加敌人/武器/升级/关卡/波次
  - [asset-guide.md](references/asset-guide.md) —— 像素帧/音效/图集
  - [iterate.md](references/iterate.md) —— 无头截图与浏览器预览的迭代闭环（含感知/难度/数据验收）
  - [player-perception.md](references/player-perception.md) —— 解锁/成就/成长“做了但玩家感知不到”：验收清单 + 截图场景 + 公平红线
  - [opponent-growth.md](references/opponent-growth.md) —— 会成长的对手：人格/评分带/受限成长 + 纯 view-model 分层示例
  - [deploy.md](references/deploy.md) —— 静态部署、挂载、发版检查
  - [session-lifecycle.md](references/session-lifecycle.md) —— 开局/迭代/交接/新会话
  - [team-lead.md](references/team-lead.md) —— Lead 如何切任务、分配、验收、合并
  - [lab-os.md](references/lab-os.md) —— Lab OS 命令速查
- 架构与内容理念：`docs/ARCHITECTURE.md`、`docs/CONTENT_GUIDE.md`；Lead 手册：`docs/TEAM_LEAD.md`。

## 2. 环境

- Node.js >= 20；**零运行时依赖**，浏览器直接跑原生 ES Module，无构建步骤。
- 唯一 devDependency：`@napi-rs/canvas`（Node 无头渲染截图）。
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
- 确定性：模拟逻辑禁止 `Math.random()`，用 `game.rng`；粒子纯视觉可例外但必须可复现。
- 引擎模块顶部不碰 `window/document/localStorage/performance`；浏览器逻辑在函数内保护。
- Node 必须显式给 Assets 传 `fetchJson/loadImage`；无头 canvas 用 @napi-rs/canvas。
- 玩家可见文字**中文**；像素资产中的文字只允许 ASCII。
- 图集字段名冻结；资产键只能新增不能改名删除。
- `formatTime` 在 `math` 命名空间（`math.formatTime`）。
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
4. 定义与生成物一起提交。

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

- 本仓库 `npm run serve` → 5174；游戏仓库 dev server 5173，把本仓库挂到 `/forge/`。
- 保存文件自动整页刷新（serve.mjs 的 SSE，零依赖）；`/__status` 可机器读。
- 手机同机：`npm run serve -- --host 0.0.0.0`，手机开局域网 IP:5174。
- 音频先解锁：`game.audio.attachUnlock(canvas)`；canvas CSS 加 `touch-action: none`。

## 10. 协作：Lead、队友与写域

Lead 手册 → [team-lead.md](references/team-lead.md) / `docs/TEAM_LEAD.md`；贡献规则 → `docs/CONTRIBUTING.md`。

- 一写域一 worktree 一分支：`git worktree add ../worktrees/game-forge/<scope> -b feat/<scope>`。
- 只改任务卡 `scope` 内文件；跨域先发消息（三行：改什么/为什么/影响谁）。
- 每个提交可运行；提交信息 `feat(scope): ...`；不提交 `node_modules/examples/tmp`。
- `HANDOFF.md` 是生成物；`docs/CONTRACT.md` 冻结，破坏性改动先找 Lead。
- 卡住 >20 分钟：立即发三行状态，不要闷头试。

## 11. 上下文接近上限 / 用户说「生成 handoff」

1. 更新 `project/state.json`：nextActions（≤6）与 knownRisks。
2. `npm run forge:retro -- --notes "..." --next "..."`（摩擦用 `--friction "tag: detail"`）。
3. `npm run forge:handoff` → `npm run forge:handoff -- --check` 确认通过。
4. 告诉用户新会话第一句：**「读 HANDOFF.md 和 AGENTS.md，从 §2 继续」**。

细节 → [session-lifecycle.md](references/session-lifecycle.md) / `docs/SESSION_LIFECYCLE.md`。

## 12. 质量清单（提交前逐条勾）

- [ ] `npm test` 全绿（改引擎/资产必跑）
- [ ] `npm run check` 全绿（改 docs/skill/examples 必跑）
- [ ] `npm run forge -- check` 全绿（合并前/改契约/改 project 必跑）
- [ ] `npm run assets:check` 通过（改资产必跑）
- [ ] 无头截图里新内容可见、HUD 正常、无接缝/方框字
- [ ] 感知验收：unlock / reward / equip / collection / growth-select 截图齐（见 [player-perception.md](references/player-perception.md)）
- [ ] 难度校准：calibrate 相邻阶矩阵无反转、aibench 基线无意外变化（改 AI/数值必跑，见 docs/DIFFICULTY.md）
- [ ] 玩家数据：认真局口径（默认 ≥3s/手）、样本 <30 只作方向、默认不上传（见 docs/TELEMETRY.md）
- [ ] 成长可视化：纯 view-model 可单测、band 硬边界不越阶、选择点可见（见 [opponent-growth.md](references/opponent-growth.md)）
- [ ] 性能/时限类测试与 bench/snapshot **串行**跑，不并行（见 docs/ITERATION.md §12）
- [ ] 同 seed 两次模拟结果一致
- [ ] 手机 360×640 可玩可点、无横向滚动
- [ ] 新增文字中文；diff 只在自己写域
- [ ] 本轮结论已落盘（state/journal/debt/ADR），不是只在聊天里
- [ ] 汇报含：分支 + commits + 验证命令与结果 + 截图 + 风险/next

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
| 改了 assetkit 没生成 | 画面没变化 | `npm run assets` 并提交 `assets/dist` |
| `formatTime` 顶层导入 | SyntaxError | 用 `math.formatTime` |
| 中文变方框 | 无头截图文字是 □ | 无头 Game 传 CJK `font` |
| 手机音频不响 | autoplay 警告 | `game.audio.attachUnlock(canvas)` |
| 直接改别人的分支/写域 | 冲突/被回滚 | 只改自己 scope，跨域先沟通 |

## 14. 一句话流程

> 读 HANDOFF/AGENTS → `forge:status` → task pack → 改 + `npm test` + 截图 → `npm run check` → 小步 commit → 验收 → retro + handoff → 告诉用户新会话第一句。
# 路线图

> 版本号只代表"一次可交付的迭代"，不是承诺日期。任何一项都必须保持零运行时依赖、浏览器/Node 双端可跑。

## v0.1 · 骨架（已完成）

- [x] Engine 核心：Game/Scene 生命周期、Renderer、Camera、Input/TouchStick、Assets、AudioBus、Particles/FloatText/UI
- [x] math / collision / ease / RNG / EventBus / SaveStore
- [x] assetkit 零依赖管线：像素定义 → PNG 图集 + WAV + atlas.json
- [x] 契约 docs/CONTRACT.md 冻结公开 API
- [x] 冒烟测试：RNG 确定性、Node 资产加载、无头 step/render
- [x] 51 帧精灵 + 9 个音效 + 360×640 星云背景

## v0.2 · 让它好用（已完成）

并行四条线，各自 worktree + 分支：

| 方向 | 目标 | 交付 |
| --- | --- | --- |
| 引擎 | 游戏手感原语与健壮性 | 更多缓动/震屏/碰撞工具，边界行为测试，契约向后兼容增量 |
| 资产 | 像素质量与资产工作室 | 更丰富的帧/音效，studio 逐帧预览 + 音效试听 + 锚点辅助 |
| 技能/文档/工具 | 让新 Agent 半小时上手 | skill/game-forge（SKILL.md + references）、docs 五件套、serve.mjs（热刷新）、check.mjs、examples/mini、install-skill.sh |
| 游戏 | 《星屑幸存者》v0.2 | 新武器、敌人行为、精英/首领、升级三选一、HUD/菜单/移动端打磨、快照与模拟工具 |

验收口径：`npm test` 全绿、`npm run check` 全绿、新 Agent 只读 skill 就能改出一处可见变化、截图对比 v0.1 有明确提升。

## v0.3 · Experience Lab Phase 2（已完成）

把《弈境·中国象棋》两轮真实迭代 + 三轮玩家反馈里的通用模式固化进套件（契约见 `docs/PHASE2-CONTRACT.md`，案例见 `experience/cases/xiangqi-2026-12-03.md`）：

| 方向 | 交付 | 验收 |
| --- | --- | --- |
| 反馈一等公民 | `project/feedback/` schema + `forge feedback` add/list/show/triage/close/link；task/retro/status/handoff 集成 | 全流程测试 + 旧 JSON 兼容 |
| 玩家数据标准 | `docs/TELEMETRY.md` + `templates/game/tools/telemetry-analyze.mjs`（认真局口径、小样本告警、隐私默认本地） | 混合数据/坏文件/--json 测试 |
| 难度校准 | `templates/game/tools/{calibrate,aibench}.mjs` + `docs/DIFFICULTY.md`（相邻阶矩阵、基线回归、计时串行） | 玩具适配器矩阵 PASS/WARN/FAIL |
| 感知与成长 | `skill/game-forge/references/{player-perception,opponent-growth}.md`（解锁即呈现/一键装备/选择点成长/公平红线/验收截图） | `npm run check` + 技能引用检查 |
| 发布模板 | `templates/game/tools/{build,deploy,lan-server}.mjs` + `docs/DEPLOY.md`（原子发布/回滚/health/CSP/ETag） | 临时服务测 health/回滚/穿越 |
| 存档迁移 | `engine/core/save.js` 版本化 API（writeVersioned/readVersioned） | 裸值迁移/损坏 JSON/共存测试 |
| 交接证据 | `state.evidence[]` + `nextSessionPrompt` + handoff 渲染 | 旧 state 仍合法 |
| 分层/稳定性 | `docs/ARCHITECTURE.md` §13 三层 + `docs/ITERATION.md` 验收场景与计时测试串行 | 文档检查全绿 |

验收口径：`npm test` 全绿（旧测试不回归）、`npm run check` / `node bin/forge.mjs check` 全绿、旧游戏仓库 status/handoff/task/lab report 不报错；工具零依赖、`--help`/`--json` 可用、无网络。

## v0.7 · 体验覆盖率与数据闭环（已完成）

把《弈境·中国象棋》两天 5 次发布的真实流程固化为套件能力（案例 `experience/cases/xiangqi-2026-12-04.md`）：

- **感知状态覆盖矩阵**：覆盖缺口型假阳性定义、瞬时状态矩阵、装备五面联动、AI 文案 phase 断言（`docs/EXPERIENCE-ACCEPTANCE.md` §12；模板 `templates/game/docs/EXPERIENCE-ACCEPTANCE.md`）。
- **快照确定性门禁**：`snapshot-check.mjs` + `project/snapshots.json`，单场景 = all、两次 all sha256 一致，终图固定 dpr2（`docs/ITERATION.md` §11）；v0.7.1 构建指纹缓存（输入未变 0 渲染，`--force` 全量，§11.3）。
- **真实数据 → 缺陷复盘**：重放/最小局面/回归矩阵/基线/校准/发布记录六步，`moves` 必选；根搜索稳定性（`docs/TELEMETRY.md` §8、`docs/DIFFICULTY.md` §10）。
- **局域网匿名回传（opt-in）**：只读 vs opt-in 两种模式、默认关闭、本地 JSONL；`feedback-report.mjs` 汇总（`docs/DEPLOY.md` §6、`docs/TELEMETRY.md` §9）。
- **多环境发布纪律**：预览→生产同产物 promote、`--keep` 回滚预算、跳过版本声明、tar.gz 归档（`docs/DEPLOY.md` §9）。
- **批量反馈分诊与顺延**：A/B/C 批次、决策点先给默认值、每批一次发布窗口、顺延 item 写进 next 第一任务（`docs/LAB_OS.md` §5.7、`docs/TEAM_LEAD.md` §3.5）。
- **发布前独立审计**：fresh-context verifier（恒真断言/快照污染/不可达 UI/证据不符）+ 终验串行/冷却（`docs/ITERATION.md` §15、`docs/TEAM_LEAD.md` §4.5–§4.6）。

验收口径：`npm test` / `npm run check` / `npm run forge -- check` 全绿；模板工具零依赖、中文 `--help`；技能 SKILL.md ≤200 行、team-lead/lab-os refs ≤150 行。

## v0.4 · 候选（未排期）

按"对迭代速度的收益"排序，不是按技术炫技：

1. **视觉回归**：截图哈希/像素 diff，改引擎时自动发现画面回归；需要容忍粒子的噪声。
2. **资产热编辑**：studio 里改颜色/像素后直接写回 sprites.js 定义或 JSON profile。
3. **音频混音**：分轨音量、ducking、静音持久化（仍然零依赖）。
4. **对象池通用化**：Bullet/Enemy 池从游戏层上提到 engine 可选模块。
5. **输入重映射**：键位、手柄（Gamepad API）、触屏手势预设。
6. **更多示例**：塔防/弹幕/平台跳跃各一个 300 行以内示例，验证引擎通用性。
7. **i18n**：游戏内文案表（中文默认），不动像素资产。
8. **性能面板**：浏览器里叠加 FPS/绘制数/粒子数（仅 debug）。
9. **多游戏共享内容库**：把敌人/武器数据抽成可复用模块（跨仓库，仍零依赖）。

## 非目标（长期）

- 不做可视化关卡编辑器（studio 只做资产）。
- 不做通用引擎 / 插件市场 / 服务端。
- 不引入 TypeScript 构建链、打包器、框架。
- 不为桌面端/主机端做适配；目标是手机浏览器。

## 决策方式

- 契约变更：Lead 拍板，先改文档再改代码，向后兼容优先。
- 平衡与手感：谁改谁负责给截图/数据；没有对比数据不上。
- 新依赖：一律拒绝（运行时）；开发依赖也只在确实省大量代码时考虑（当前仅 @napi-rs/canvas）。

## 版本历史

| 版本 | 日期 | 摘要 |
| --- | --- | --- |
| v0.1 | 2026-12 | 引擎 + 资产管线 + 契约 + 冒烟测试 |
| v0.2 | 2026-12 | 技能/文档/CLI、资产工作室、游戏手感与内容扩展 |
| v0.3 | 2026-12 | 反馈闭环 / 玩家数据标准 / 难度校准 / 感知与成长规范 / 发布与存档模板 / 交接证据 |
| v0.3.1 | 2026-12 | friction tag 枚举与 Phase 2 对齐（product/ux/balance/data/liveops/perception/growth），retro 可直接记录难度/感知类摩擦 |
| v0.7 | 2026-12 | 感知覆盖矩阵 / 快照确定性 / 真实数据缺陷复盘 / 批量反馈分诊 / 多环境发布纪律 / 发布前独立审计 |

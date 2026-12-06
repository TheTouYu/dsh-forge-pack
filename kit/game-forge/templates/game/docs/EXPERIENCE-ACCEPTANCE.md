# 体验验收门禁（EXPERIENCE-ACCEPTANCE）

> 新游戏脚手架自带。**玩家可感知的瞬时状态必须有永久快照场景 + 汇报贴图。**
> 逻辑测试 / 浏览器 E2E 全绿 ≠ 玩家看得见、看得懂：没有截图证据的功能视为未验收。
> 配套工具：[snapshot-check.mjs](../tools/snapshot-check.mjs)（快照确定性门禁）· 流程模板：[PLAYER-FEEDBACK.md](PLAYER-FEEDBACK.md)。
> 方法论：game-forge 的 docs/EXPERIENCE-ACCEPTANCE.md；根因案例：v1.4 交付 125 测试 + 26 快照全绿，玩家 2 小时内发现 2 个 P0（无悔引导 UI 重叠、对局 HUD 没接头像框）。

## 1. 感知状态矩阵（开局面填，之后每轮增量回填）

规则：
- 「状态」= 玩家能看见/听见的瞬时状态，不是函数名；「永久快照场景名」= 截图工具的 `--scenario` 名，也是文件名 `shots/<场景>.png`。
- **场景名冻结，不改名**；新增状态先加进 `project/snapshots.json` 的 `scenarios` 与 `tools/snapshot.mjs`，再改代码。
- 「自动化断言」写具体可跑的东西（`test/ui.test.js` 的断言名 / `--scenario` 场景存在 / 文案 phase 检查），不写「测试通过」。
- TODO 全部替换；示例行（标 `（示例）`）在开局面改成你的真实状态或删除。

| 状态 | 永久快照场景名 | 视觉验收标准 | 证据路径 | 自动化断言 |
| --- | --- | --- | --- | --- |
| 主菜单（首屏） | `menu` | TODO：标题/主按钮/版本号一屏可见，无遮挡、无空白带 | `shots/menu.png` | TODO：场景存在 + `menuInfo()` 关键字段断言 |
| 选关/难度页 | `levels` | TODO：当前进度、锁定条件、难度档说明完整；120% 字号不截断 | `shots/levels.png` | TODO：场景存在 + 解锁条件单测 |
| 对局开始 | `game-start` | TODO：开局提示/目标/操作说明可见，不压 HUD | `shots/game-start.png` | TODO：场景存在 + 首手引导断言 |
| 将军（我方将死对方）（示例） | `game-check-give` | 屏幕中上 1/3 大字「将！」+ 描边/光晕 + 轻抖动 + 特效层；不遮挡时钟；同 seed 抖动可复现 | `shots/game-check-give.png` | 场景存在；`battleInfo().active.kind='check-give'`；抖动确定性单测 |
| 被将军 | `game-check` | TODO：提示优先级高于页脚/引导；任何元素不得盖住关键计时器/血量 | `shots/game-check.png` | TODO：提示优先级单测 |
| 吃子/得分反馈 | `game-capture` | TODO：反馈强度分级（大子/普通不刷屏），信息区保留被吃子列表 | `shots/game-capture.png` | TODO：反馈统计单测 |
| 绝杀/胜利结算 | `game-checkmate`/`result-win` | TODO：最上层播报 + 结算大卡原因行；结算入口（重开/下一关/复盘）可点 | `shots/result-win.png` | TODO：结算信息断言 + 按钮可达 |
| 失败/和棋结算 | `result-loss`/`result-draw` | TODO：失败原因解释（不是干巴巴「失败」）+ 下一步入口；和棋单列原因 | `shots/result-loss.png` | TODO：原因文案断言 |
| 超时判负 | `result-timeout` | TODO：真实计时耗尽触发，原因行与播报一致 | `shots/result-timeout.png` | TODO：计时耗尽触发结算单测 |
| 低时间/低血量告警 | `time-low` | TODO：≤30s 橙色呼吸、≤10s 红色放大；不遮挡对方信息 | `shots/time-low.png` | TODO：告警态单测 |
| 新手引导/教程 | `guide-first-play` | TODO：半屏卡或高亮层，不与页脚/toast 重叠；只出现一次且可关闭 | `shots/guide-first-play.png` | TODO：出现条件 + 可关闭单测 |
| 装备/外观 → 对局内 | `hud-equipped` | TODO：装备的皮肤/头像框/特效在**对局内**可见（不是只在收藏页） | `shots/hud-equipped.png` | TODO：HUD 使用 equipped 单测 |
| 装备/外观 → 收藏页 | `collection` | TODO：已装备项有「已装备 · 对局可见」标注；分类完整 | `shots/collection.png` | TODO：收藏渲染单测 |
| 结算/成长获得 | `result-reward` | TODO：解锁/成长奖励可见且稀缺（单局上限）；「下一件」进度条 | `shots/result-reward.png` | TODO：单局解锁上限单测 |
| 战败复盘/数据面板 | `review-open` | TODO：复盘入口可达、曲线/列表/关闭按钮完整 | `shots/review-open.png` | TODO：复盘数据构建单测 |
| TODO：本游戏特有的瞬时状态 | TODO | TODO | TODO | TODO |

## 2. 流程规则（必须执行，缺一条即视为未验收）

1. **每个玩家可感知功能 = 1 张永久快照 + 1 句验收标准**：不允许「顺手做了」；没有快照场景的功能视为未做。
2. **汇报必须贴截图路径**（`shots/<场景>.png` 或截图附件），否则视为未验收；只贴测试输出不算。
3. **装备/外观 → 五面联动检查**：任何装备/解锁改动必须检查 5 类表面——对局 HUD → 结算 → 选关 → 收藏 → 主菜单；
   不允许只做一处（v1.4 头像框只在菜单/档案生效、对局 HUD 缺失，即为漏检）。
4. **AI / 动态文案必须 phase 断言**：`phase=endgame` 时全文不得出现「开局」；opening/midgame/endgame 用词集中管理，
   新增/改文案先补断言（v1.4 残局说「开局」即为漏检）。
5. **新增状态先进 snapshot 配置**：先加 `project/snapshots.json` 的 `scenarios` + 快照脚本场景，再写功能；
   快照必须固定 seed / deviceId / today，且**每个场景先重置存档**，保证「单跑 == all」。
6. **提交前跑真实数据**：`npm run feedback-report`（局域网 `--feedback` JSONL）汇总分关胜率/难度票/认真局/moves 可用性；
   汇报引用快照数与关键结论，不直接把原始 JSON 贴给玩家。

## 3. 验收命令

> 首次接入：按 game-forge 的 `examples/mini/snapshot.mjs` 写本游戏的 `tools/snapshot.mjs`（或等价快照脚本），
> 再把 `project/snapshots.json` 里的 `cmd` / `allCmd` 从占位命令改成真实命令（`--dry-run` 可先只校验配置）。

```bash
node tools/snapshot-check.mjs --help       # 快照确定性门禁用法
npm run snapshot:check                     # all 两遍 + 每场景单跑：sha256 必须全部一致（含单跑=all）
node tools/snapshot-check.mjs --json       # CI 用稳定 JSON；--dry-run 只校验配置不跑快照
npm test                                   # 逻辑/布局/文案断言（含 phase 断言、HUD 不重叠）
npm run feedback-report                    # 汇总局域网匿名 JSONL（玩家上传后看分关数据）
node tools/feedback-report.mjs --help      # 批量反馈数据工具用法（--json / --out / --min-serious）
```

- 快照截图统一落 `shots/`；`npm run snapshot:check` 会另建 `shots/.snapshot-check/` 隔离运行目录（失败时保留作证据）。
- 缺图 = 未验收；矩阵里的每个 TODO 在功能合并前必须变成真实场景名。

## 4. 快照确定性三规则（`snapshot:check` 检查的就是它们）

1. **固定随机源**：seed / deviceId / today 等由参数或假时钟固定，不允许读真实 Date.now() 影响画面。
2. **每场景重置存档**：`--scenario all` 时前序场景的存档/进度不得影响当前场景；单场景单跑必须与 all 中同名产物**逐字节一致**。
3. **单跑 == all**：`all` 跑两遍、每场景单跑一次，sha256 全部相等；不一致时用 `--json` 看失败场景与证据目录。

## 5. 提交前检查清单

- [ ] 本轮每个可感知功能都有快照场景 + 一句验收标准（矩阵已回填）
- [ ] 汇报里贴了截图路径/附件
- [ ] 装备/解锁改动做了「对局 HUD → 结算 → 选关 → 收藏 → 主菜单」五面联动
- [ ] AI/动态文案有 phase 断言
- [ ] `npm run snapshot:check` 绿（单跑=all、all 两遍一致）
- [ ] `npm run feedback-report` 已跑；有真实数据时结论写进汇报
- [ ] 未完成项写明「顺延」与原因（不静默消失）

## 6. 关联文档

- [EXPERIENCE-CONTRACT.md](EXPERIENCE-CONTRACT.md)：双轨验收与体验契约表（立项时填）。
- [PLAYER-FEEDBACK.md](PLAYER-FEEDBACK.md)：一次收到多条玩家反馈时的批量分诊模板。
- game-forge 的 `docs/ITERATION.md`（快照确定性）与 `docs/TELEMETRY.md`（数据口径）。

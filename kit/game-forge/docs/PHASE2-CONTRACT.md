# Experience Lab Phase 2 · 实施契约（冻结 v1）

> Lead 冻结。并行队友按本文实现；冲突以本文为准；需要改契约先发消息给 lead。
> 目标版本 game-forge v0.3.0：把《弈境·中国象棋》两轮真实迭代 + 三轮玩家反馈里的通用模式固化成套件能力。
> 硬约束：零运行时依赖、向后兼容（旧 JSON/旧游戏仓库不失效）、不修改任何游戏仓库、不做象棋专属逻辑进通用层。

## 0. 本轮一句话

反馈一等公民（feedback）+ 玩家数据标准（telemetry）+ 难度校准模板（calibrate/aibench）+ 感知/成长规范（player-perception / opponent-growth）+ 存档版本化迁移（SaveStore）+ 发布/LAN 模板 + 交接外部证据（evidence/nextSessionPrompt）。

## 1. 证据（全部只读，禁止修改）

- 玩家反馈原文抽取：/tmp/human-recent.txt（若缺失，读 /tmp/session-digest/ws-xiangqi-master__session-fb4c.txt；再缺就读 /root/workspace/xiangqi-master/HANDOFF.md §3）
- 象棋仓库：/root/workspace/xiangqi-master 的 docs/PLAYER-DATA-2026-12-03.md、docs/TUNING.md、docs/CONTRACT.md、project/retro/R-20261203-01..05.json、project/journal/*、AGENTS.md
- 上一轮通用化任务书（含更细 P0/P1 清单，必读）：/root/workspace/xiangqi-master/docs/GAMEFORGE-ITERATION-PROMPT-2026-12-03.md
- 跨游戏经验：experience/records/**、experience/REPORT.md；star dust 与象棋的 retro

证据→模式（实现时先想清楚你这条对应哪条证据）：

| 证据 | 通用模式 | 交付 |
| --- | --- | --- |
| 玩家反馈散落聊天、没有闭环 | feedback 一等公民 + CLI + 关联 task/retro + status/handoff 可见 | D1 |
| 玩家导出数据脆弱、样本口径靠人肉 | 遥测 schema + 分析工具 + 隐私红线 | D3 |
| 难度/强度校准靠手写、小样本噪声 | 校准/基准模板 + 门禁口径 + 计时测试串行 | D4 D8 |
| 皮肤/成就/成长做完玩家感知不到 | 感知验收规范 + 一键呈现/回查/选择点可见 | D7 |
| AI 人格成长无抽象、视图与逻辑耦合 | 会成长的对手模式 + 纯 view-model 分层 | D7 |
| 存档 v1→v2 靠手写迁移 | SaveStore 版本化迁移 API | D6 |
| 部署/回滚/局域网服务每次重写 | build/deploy/lan-server 模板 | D5 |
| 交接缺外部证据、缓存 URI 不可读 | state.evidence[] + nextSessionPrompt + handoff 渲染 | D2 |

## 2. 通用约定（所有队友）

- 零运行时依赖：新工具只用 node: 内置模块；Node >= 20；中文错误信息；每个命令/工具支持 --help。
- 向后兼容：新增 JSON 字段全部可选；旧配置/旧 state/旧 HANDOFF 仍必须通过校验。
- 提交纪律：只在你的 worktree/分支提交，禁止动 main、禁止 git push、禁止改别人的写域、禁止改游戏仓库。
- 小步提交：每个可运行的小步一个 commit（feat(p2-...)... / test(...)...）。
- 测试：node --test；新增测试放 test/ 下；不许新增 devDependency。跑全量 npm test 一次并贴数字。
- 文档三处同步：行为/CLI 写 docs/LAB_OS.md；工具用法写对应 docs/*.md；技能在 skill/game-forge/**。
- 完成时 send_message 给 lead：branch + commits + 改动文件 + 验证命令与数字 + 风险/未完成；不要只报"完成了"。
- 卡住 >15 分钟立刻给 lead 三行状态（卡在哪 / 试过什么 / 需要谁）。目标时间盒 40-60 分钟出第一版。

## 3. D1 反馈一等公民（GF1 负责）

### 3.1 schema：project/feedback/<id>.json

    {
      "schemaVersion": 1,
      "id": "F-20261204-01",
      "project": "xiangqi-master",
      "createdAt": "2026-12-04T10:00:00+08:00",
      "source": "player",
      "channel": "session",
      "verbatim": "玩家原话（可脱敏）",
      "summary": "一句话问题",
      "tags": ["ux", "perception"],
      "severity": "med",
      "status": "open",
      "relatedTasks": ["T-20261203-09"],
      "relatedRetros": ["R-20261203-05"],
      "evidence": [{ "path": "/sdcard/Download/xiangqi-数据.json", "note": "玩家导出" }],
      "resolution": { "summary": "已修", "commit": "abc1234", "verifiedBy": "shots/contact.png", "at": "..." },
      "fingerprint": "一句话问题#ux"
    }

- id 格式 F-YYYYMMDD-NN，每天从 01 递增，不复用；project 默认取 config.name。
- source 枚举：player|user|test|telemetry|support|team（默认 user）。
- channel 枚举：session|voice|chat|export|issue|review（可选，默认 session）。
- tags 枚举（feedback 专用，不是 friction）：ux|perception|balance|data|liveops|perf|content|ai|team|tooling|docs|api|context|other；至少 1 个。
- severity：low|med|high。status：open|triaged|planned|fixed|wontfix|duplicate。
- resolution.summary 在 fixed/wontfix 时必填；verifiedBy 用于"玩家是否感知到"的验收证据。
- fingerprint 自动生成（summary 归一化 + 首个 tag），add 时重复只 warning 并提示已有 id，除非 --force。

### 3.2 CLI（forge feedback ...）

- feedback add --summary s [--verbatim s | --verbatim-file p] [--source s] [--channel s] [--tag t]... [--severity s] [--evidence p]... [--json] [--force]
  输出：已记录 F-20261204-01 · <summary>（--json 输出完整对象）。
- feedback list [--status open|all|triaged|planned|fixed|wontfix|duplicate] [--tag t] [--severity s] [--json]
  默认显示未关闭（open/triaged/planned）；排序 severity 降序 → id 升序；每行：id · severity · status · tags · summary（截断）· 关联任务数。
- feedback show <id> [--json]
- feedback triage <id> --status triaged|planned|wontfix [--task T-...]... [--note s]
- feedback close <id> --resolution s [--task T-...]... [--commit h] [--verified-by s]
- feedback link <id> (--task T-...) | (--retro R-...)
- forge task new 增加 --feedback F-...（可重复）：任务 JSON 新增 relatedFeedback[]，同时把 task id 追加进 feedback.relatedTasks（双向）。
- forge retro 增加 --feedback F-...（可重复）：retro JSON 新增 relatedFeedback[]（可选字段）。
- 状态机：open → triaged → planned → fixed | wontfix | duplicate；close 只接受 fixed/wontfix/duplicate。
- help 文本与命令表同步更新；--json 输出稳定结构（可测）。

### 3.3 status / handoff / check / lab sync 集成

- status：在「开放任务」段后新增一行「反馈：N 开放（high H · med M）」，无反馈时「反馈：无」，总行数仍 ≤40。
- handoff §0：state.nextSessionPrompt 存在时整段替换默认开场白（仍 ≤12 行）。
- handoff §4：债务之后追加「开放反馈（high/med，最多 3 条）」：F-id（severity）summary；无则不输出空段。
- handoff §6：state.evidence 非空时追加「证据：」行（path — note（只读）），最多 4 行。
- check：校验 feedback schema、id 唯一、relatedTasks/relatedRetros 引用存在、fixed/wontfix 必须有 resolution.summary；重复 fingerprint 只 warning。
- lab sync：读取各项目 project/feedback/*.json → experience/records/<project>/feedback/<id>.json；REPORT.md 新增「反馈闭环」节：各项目 open/fixed 数、tag 矩阵、未闭环 high 清单、跨游戏重复 tag → RFC 候选；不得破坏现有 retro 同步行为。

### 3.4 测试（GF1）

- test/lab-feedback.test.js：add/list/show/triage/close/link 全流程；重复 fingerprint warning；非法 status/severity/tag 报错；fixed 缺 resolution 报错；task new --feedback 双向链接；retro --feedback；status/handoff 渲染；check 引用完整性；lab sync 复制 + REPORT 反馈节（用临时夹具仓库，不污染真实仓库）。
- 现有 lab 测试全绿；旧 fixture 夹具不因新可选字段失效。
- templates/game/project/feedback/.gitkeep + templates/game/AGENTS.md 增加一行反馈工作流（记录/关闭/关联任务）。
- docs/LAB_OS.md：更新 §2 state、§4 handoff 规则、§5 CLI、§7 lab sync、新增 §5.6 反馈 schema；版本号 v0.2。

## 4. D2 交接外部证据（GF1 负责，与 D1 同分支）

- project/state.json 新增可选字段：
    "evidence": [{ "path": "/sdcard/Download/xiangqi-数据.json", "note": "玩家导出（只读）", "readable": true }],
    "nextSessionPrompt": "读 HANDOFF.md 和 AGENTS.md，启动 v1.3 ...",
- 校验：evidence 数组 ≤8 条、path 非空；nextSessionPrompt ≤3 行；旧 state 无字段仍合法。
- handoff 渲染见 3.3；HANDOFF.json 同步输出 evidence/nextSessionPrompt。

## 5. D3 玩家数据标准（GF2 负责）

docs/TELEMETRY.md 必须定义（≤150 行，附一段完整示例 JSON）：
- 导出顶层：{ app, schemaVersion: 1, configVersion?, exportedAt, matches: [...], stats?, achievements?, aiMemory? }
- match：{ level, result: win|loss|draw, reason?, plies, seconds, undo?, hint?, difficultyVote?: tooEasy|justRight|tooHard, ts, moves?: [{side,from,to,notation?,captured?,check?}] }
- 隐私红线：默认只读本地、匿名、不上传；任何上传必须玩家显式选择且仅局域网；导出文件名固定建议 /sdcard/Download/<app>-数据.json；不记录设备标识。
- 分析口径：认真局 = 每手平均耗时 >= seriousMinMs（默认 3000）；快速局忽略胜负但计数；样本量 < minSample 时只能给方向；按关卡胜率、难度票分布、复盘统计。
- 输出「建议观察清单」（实验建议，不直接给结论）。

模板 tools/telemetry-analyze.mjs（templates/game/tools/）：
    node tools/telemetry-analyze.mjs <file> [--serious-min-ms 3000] [--min-sample 30] [--json] [--out p] [--help]
- 零依赖、无网络、中文输出、缺字段容错（WARN 不崩）；--json 给出稳定结构；--out 写 Markdown 报告。
- 测试 test/tools-telemetry.test.js：认真/快速混合、小样本告警、缺字段、坏 JSON 退出码 1、--json 结构。

## 6. D4 难度校准模板（GF2 负责）

templates/game/tools/calibrate.mjs + aibench.mjs + docs/DIFFICULTY.md：
- 纯适配器驱动，工具本身不 import 任何游戏代码；默认读 --adapter tools/ai.adapter.mjs。
- calibrate 适配器接口（写在 docs/DIFFICULTY.md，工具只依赖这些）：
    export default { levels(), initial(), apply(state, move), status(state) -> "red"|"black"|"draw"|null, engine(level, {timeMs, seed}) -> { move(state) }, key(state), params(level) -> { timeMs } }
- CLI：--levels 3,4 --games 6 --time-ms 120 --min-winrate 0.55 --self-test --json --help；相邻阶胜率矩阵 + PASS/WARN/FAIL 口径；小样本 WARN。
- --self-test 内置玩具适配器自检（石头剪刀布/取数游戏），CI 与模板可用性验证靠它。
- aibench：--update 重建 project/metrics/aibench.json 基线；默认对比 move 变化 FAIL、depth 下降 >20% WARN；--allow-change。
- docs/DIFFICULTY.md：目标胜率带、bot 玩家模型三档、样本量规则、新旧引擎 A/B 自对弈（--baseline 目录约定）、configVersion/TUNING 纪律、计时类测试串行（npm test 与 bench/snapshot 并行会抖动，验收单跑）。
- 测试 test/tools-calibrate.test.js：用玩具适配器覆盖矩阵、PASS/WARN、基线更新与回归、缺适配器中文报错。

## 7. D5 发布/LAN 模板（GF2 负责）

templates/game/tools/{build,deploy,lan-server}.mjs + tools/deploy.config.json + docs/DEPLOY.md：
- build：零依赖复制/清单校验 → .releases/v-<ts>-<short>/；--dry-run --json --help；缺文件中文报错。
- deploy：build → 原子 symlink dist 切换（先建临时 symlink 再 rename）→ 保留 keep 个旧版本 → 起服务校验 /__health → 失败自动回滚；--rollback <version|--prev>、--check。
- lan-server：静态服务 dist，ETag、HTML no-cache、CSP、/__health JSON（version/head/releases）、路径穿越防护、dist 缺失 503；--port --host。
- 文档：docs/DEPLOY.md（部署/回滚/安全边界/局域网只读生产），并更新 skill/game-forge/references/deploy.md 指向模板。
- 测试 test/tools-deploy.test.js：/tmp 夹具 + 127.0.0.1:0 起服务，测 health/ETag/CSP/穿越/原子切换/rollback。

## 8. D6 SaveStore 版本化迁移（GF4 负责）

engine/core/save.js 新增（纯 additive，不改 get/set/delete/clear 行为与 JSON 形状）：
- writeVersioned(key, value, { version = 1 })：写 { __v, data }（同一个 key）。
- readVersioned(key, { version = 1, defaultValue = null, migrate = null })：
  - 读到 { __v, data }：__v === version → data；__v < version → migrate(data, __v, version)；migrate 缺失/返回 undefined → defaultValue。
  - 读到裸值（旧存档）：migrate(裸值, 0, version)（有 migrate 时），否则原样返回（向后兼容）。
  - 解析失败 / 存储异常 → defaultValue，不抛。
- migrate(data, fromVersion, toVersion) 可返回新值；多个迁移由调用方组合（或支持 migrations 数组，自行定，写进报告）。
- 测试 test/engine-save.test.js：legacy 裸值迁移到 v2、幂等、缺失键、损坏 JSON、Node 无 localStorage、与 get/set 共存、namespace 隔离、写失败返回 false。
- 契约追加由 Lead 写 docs/CONTRACT.md §13（你只需在报告给 API 摘要与数字，不要改 CONTRACT）。

## 9. D7 感知/成长/分层（GF3 负责）

1) skill/game-forge/references/player-perception.md（≤140 行）
- 问题：功能做了但玩家感知不到（皮肤/头像/成就/成长）。
- 规范：解锁/达成瞬间自动呈现（非模态、可关闭、≤2.5s、不打断关键操作）；一键装备/使用并立刻可见；收藏/成就/历史可回查；选择点（选关/对局前）展示成长；未读红点；披露与总开关。
- 公平红线：外观/称号/成就/成长展示不得影响规则/视野/信息量；AI 成长有硬边界且可关。
- 验收清单（可勾选）+ 截图场景清单（unlock/reward/equip/collection/growth-select）。
- 反模式：做完不说、等玩家自己发现、弹层打断操作、数值攀比。
2) skill/game-forge/references/opponent-growth.md（≤140 行）
- 会成长的对手：人格（道号/风格/棋训）、评分带、每日手风、受限成长（复盘玩家赢法/坏着记忆/换谱/衰减）、硬边界（严格弱于下一阶）、披露/可关。
- 纯函数 view-model（数据→展示）与场景渲染分层 + 依赖方向 + ≤100 行示例（不要依赖象棋）。
- 成长必须在选择点可见；只展示玩家可感知信息，不泄露搜索细节。
- 验收：seed 确定性；无 persona 行为回归；data-only 快照。
3) SKILL.md：§12 质量清单加感知/难度校准/数据回收/成长可视化；references 列表加两篇；whenToUse 更新。
4) references/iterate.md：验收步骤加「感知验收截图」「难度校准门禁」「玩家数据导出分析」；计时测试串行。
5) docs/ARCHITECTURE.md：新增「纯 view-model / 场景渲染 / 数据模块」三层与依赖方向 + ≤100 行示例 + 越层 import 反例。
6) docs/ITERATION.md：验收场景清单（unlock/reward/choice/growth）、360×640+CJK+同 seed、测试稳定性（perf/timeout 串行；bench/snapshot 不与 test 并行）。
7) docs/ROADMAP.md：v0.3 段落 + 版本历史行（0.3.0 · 2026-12 · 反馈闭环/玩家数据/难度校准/感知成长/发布模板）。
8) experience/cases/xiangqi-2026-12-03.md（≤120 行）：三轮玩家反馈摘要 → 观察 → 通用模式 → 套件改动 → 验证证据；引用真实路径；象棋术语只作例子。
9) docs/CONTENT_GUIDE.md：补一段「内容/数值改动必须带数据与截图验收」（小改）。

## 10. 写域隔离表（硬边界，越界即拒绝合并）

| 队友 | worktree | branch | 写域 |
| --- | --- | --- | --- |
| GF1 lab-core | /root/workspace/worktrees/game-forge/p2-lab | feat/p2-lab | lib/**、bin/**、test/lab-*.test.js、test/fixtures/lab-*/**、templates/game/project/feedback/**、templates/game/AGENTS.md、docs/LAB_OS.md |
| GF2 tools | /root/workspace/worktrees/game-forge/p2-tools | feat/p2-tools | templates/game/tools/**、templates/game/package.json、docs/TELEMETRY.md、docs/DIFFICULTY.md、docs/DEPLOY.md、test/tools-*.test.js、skill/game-forge/references/deploy.md |
| GF3 skill-docs | /root/workspace/worktrees/game-forge/p2-skill | feat/p2-skill | skill/**（除 references/deploy.md）、docs/ARCHITECTURE.md、docs/ITERATION.md、docs/ROADMAP.md、docs/CONTENT_GUIDE.md、experience/cases/** |
| GF4 engine-save | /root/workspace/worktrees/game-forge/p2-engine | feat/p2-engine | engine/core/save.js、test/engine-save.test.js |
| Lead | main | main | docs/PHASE2-CONTRACT.md、docs/CONTRACT.md、project/**、HANDOFF*、package.json、lab.config.json、contracts/**、experience/records/**、experience/REPORT.md、README.md |

禁止：任何游戏仓库文件、main、node_modules、package-lock.json、assets/dist/**、engine/ 其他文件、lib/checks/**（Lead 如需会另行通知）。

## 11. 每分支验收（合并前必须全绿）

- 你的 npm test（全量）全绿并贴数字；相关测试单独跑一遍。
- node bin/forge.mjs check（或 npm run forge:check）无 error；npm run check 无 fail。
- 旧仓库回归：在你的分支上 node bin/forge.mjs status、handoff --check、task list、lab report 不报错。
- 工具类：--help 可读、--json 可解析、无网络、无新依赖。
- 在 git log --oneline 里能看到你 2-6 个小步提交。

## 12. 完成后怎么汇报

send_message(target: "lead")，格式：
1) branch + commits（hash + 摘要）；2) 交付清单（文件）；3) 验证命令 + 数字；4) 兼容性/回归说明；5) 风险/未做/需要 Lead 决策的点。
然后不要动 main；Lead 负责合并、版本号、CONTRACT、lab sync、handoff。
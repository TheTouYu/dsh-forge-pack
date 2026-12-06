# 适配器 · 千星奇域游戏（qianxing）

> 注册表：`lib/core/adapters.mjs` 的 `ADAPTERS.qianxing`。适配器是**数据 + 约定**，不是代码插件；L0 只声明领域约束与检查 id，领域逻辑（知识库/设计编译/装配/客户端 Lua/资源目录）由套件提供。

| 字段 | 值 |
| --- | --- |
| name | `qianxing` |
| label | 千星奇域游戏 |
| requiredProjectFiles | `["qianxing.config.json"]`（缺失 → `metaf check` error；`doctor` warning） |
| checks | `["qianxing-host", "qianxing-kit", "qianxing-task"]` |
| acceptanceHints | `design, build, plan, apply, manual, validation`（manual=真机证据；validation=玩家感知） |
| templates | `templates/qianxing/` |
| experience | `true` |

## 1. 适用场景

- 千星奇域（Miliastra Wonderland）UGC 游戏项目：玩法跑在**宿主**（genshin-ts / xgenshin-ts）里，由宿主节点图 + 客户端 Lua + 资源目录组成。
- 与 `game` 适配器的区别：**不需要 canvas 引擎**（没有 index.html/引擎/渲染循环），但**必须**有可配置的宿主与套件 kit。
  - `game`：自持引擎，验的是确定性/截图/手感/性能。
  - `qianxing`：不持引擎，验的是「设计 → 套件 build → 宿主 plan/apply → 真机玩家可观察结果」这条链；本地模拟通过不算数。

## 2. 接入清单

1. `metaf init --kind qianxing --name <n> --dir <空目录>`（或 `metaf adopt --dir <已有仓库> --kind qianxing`），确认 `project/config.json` 的 `kind`/`adapter` 都是 `qianxing`。
2. 配宿主（二选一，禁止硬编码路径）：
   - 编辑 `qianxing.config.json`：`hostRoot` 写宿主根目录，`hostRootSource` 改 `config`；
   - 或 `export QIANXING_HOST_ROOT=<hostRoot>`（`QIANXING_HOST` 同样被接受；套件原生读后者）。
3. 铺套件：`forge-kit/`（`bin/forge.mjs`，forge 的 qianxing 剖面）。由 dsh-forge-pack 插件 init 铺设；MetaForge 不 vendor 套件。
4. 立项门禁：`docs/GAME-BRIEF.md` + `docs/QUALITY-BAR.md` + `docs/PRODUCTION-PLAN.md` 填完并经用户确认（`npm run design` 转绿）才写 Lua（spec/11）。
5. 验收登记：`project/config.json` 的 `acceptance[]` 覆盖 design / build / plan / apply / 真机；依赖套件与宿主的条目在 `note` 里写清前置。
6. 真机证据：宿主内跑过的日志/截图/录屏路径进 `project/evidence/`，health 引用同一路径。

## 3. 验收建议

- design：`npm run design`（`tools/design-check.mjs`）——三份立项文档齐全且无 TODO；这是 M0 门禁，init 后预期红。
- build：`npm run forge:qianxing -- build --check`——套件产物可复现（文件清单与 sha 稳定）。
- plan/apply：**先 `--dry-run` 看差异**再 apply；apply 后导出 `.gil`，用宿主 CLI 核对节点/控件记录（不要只看套件日志）。
- 真机（manual）：在千星编辑器/宿主里实际进游戏跑核心循环，含一次失败与重开；证据必须可复现（命令 + 场景 + 路径）。
- 感知（validation）：玩家/试玩评分与 verbatim 进 `project/feedback/`；工程全绿不等于玩家满意（见 spec/04 §6、spec/09）。
- 千星特有的坑：知识库带 `hostCommit` 戳（当前 `4b2e262d`），宿主升级后能力/限制可能变——升级后重核 `knowledgeSnapshot`。

## 4. 模板与生成

- init/adopt 使用 `templates/qianxing/**`；缺失时回退 `generic` 骨架。
- 模板自带：`qianxing.config.json`、`project/{config,state,debt}.json`、`project/tasks/T-<YYYYMMDD>-01.json`、`docs/QIANXING-KNOWLEDGE.md`（8 个知识文件索引）、立项三件套、`src/`、`test/smoke.test.js`、`tools/design-check.mjs`。
- `qianxing.config.json`（schema `validateQianxingConfig`，见 `lib/core/schema.mjs` / contracts/FORMATS.md §19）：
  - `schemaVersion`：1；
  - `name`：项目名，非空；
  - `hostRoot`：宿主根目录；空字符串 = 未配置（合法）；
  - `hostRootSource`：`unset | env | config`（谁提供的 hostRoot）；
  - `suiteKit`：套件 kit 目录名（缺省 `forge-kit`）；
  - `knowledgeSnapshot`：`{hostCommit, hostRepoHead, counts{...}}`——init 时的知识索引快照，不是全量数据；
  - `notes`：可选说明（为什么 hostRoot 为空、套件怎么铺等）。

## 5. 检查项

L0 只声明 id 并做**文件级**核对（不 import 套件代码、不猜宿主内部结构）：

| id | 严重级 | 规则 |
| --- | --- | --- |
| `qianxing-host` | warning（缺宿主清单时为 error） | 读 `qianxing.config.json` 并校验 schema；hostRoot 为空或目录不存在 → **warning** 并给修复命令（`export QIANXING_HOST_ROOT=...` 或改配置）；目录存在但 `bin/gsts.mjs` 与 `dist/src/cli/gsts.js` 都不存在 → **error** |
| `qianxing-kit` | warning（kit 在但入口坏时为 error） | `forge-kit/` 不存在 → warning（插件 init 才铺）；存在但 `forge-kit/bin/forge.mjs` 不是文件 → error |
| `qianxing-task` | warning | `project/tasks/` 至少 1 张任务卡（`T-YYYYMMDD-NN.json`） |

为什么缺宿主只 warning：新机器/CI 上宿主与套件通常都没装，把缺失写成 error 会让 `metaf check` 在设计与文档阶段就红，逼人「为绿灯删检查」；写成 warning 并点名**影响哪些能力**（plan/apply/真机）与**怎么修**，才是诚实的门禁。

## 6. 案例与参考

- 知识基线：套件 `qianxing/knowledge`（14 个 JSON）——本适配器只索引其中 8 个（见 `docs/QIANXING-KNOWLEDGE.md`）。
- 宿主：`bin/gsts.mjs` / `dist/src/cli/gsts.js`；套件 `plan/apply` 通过它写图。
- 分层依据：千星套件是「单仓三层 + 两个剖面」（core / canvas / qianxing），本适配器只对接 qianxing 剖面。

## 7. 反模式

- 把宿主绝对路径写死进代码或文档（换机器就崩）。
- 用本地模拟/单测通过冒充真机验收（玩家看不到等于没做）。
- 在项目里复刻套件的 plan/build/apply 或知识库（双份真相，必漂移）。
- 凭聊天记忆写节点名/Lua API（以知识库 JSON 为准，编的就是幻觉）。
- 为了让 `metaf check` 变绿而删掉 hostRoot 检查，而不是去配宿主。

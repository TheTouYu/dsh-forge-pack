# {{name}}

{{kindLabel}}项目（由 `metaf init` 生成，kind={{kind}} · adapter={{adapter}}）。

千星奇域（Miliastra Wonderland）是宿主内运行的 UGC 游戏形态：**没有 canvas 引擎**，玩法由宿主节点图 + 客户端 Lua + 资源目录组成，能力边界由宿主与套件知识库定义。

## 快速开始

    npm test                        # 模板自带 smoke + 结构检查（零依赖）
    npm run design                  # M0 设计门禁：三份立项文档齐全且无 TODO（init 后预期红）
    npm run metaf:status            # 当前阶段 / 目标 / 下一步
    npm run metaf:check             # 契约/适配器/千星检查（qianxing-host/kit/task）

## 目录

| 路径 | 作用 |
| --- | --- |
| `qianxing.config.json` | 宿主与套件配置：hostRoot / hostRootSource / suiteKit / knowledgeSnapshot |
| `docs/GAME-BRIEF.md` `docs/QUALITY-BAR.md` `docs/PRODUCTION-PLAN.md` | M0 立项门禁（spec/11）；`npm run design` 校验 |
| `docs/QIANXING-KNOWLEDGE.md` | 套件知识库索引（8 个知识文件 + 条数 + 用途；完整 JSON 随套件 kit 分发） |
| `src/` | Lua 与资源脚本落点（设计门禁通过后再写） |
| `project/` | 记忆层：state/tasks/debt/retro/feedback/evidence |
| `forge-kit/` | 套件 kit（dsh-forge-pack 插件 init 铺设，未装时缺失属正常） |
| `metaf/` | vendored MetaForge kit（升级用 `node metaf/bin/metaf.mjs upgrade`） |

## 宿主与套件（都需外部提供，L0 只声明不替代）

1. **宿主**：千星宿主（genshin-ts / xgenshin-ts）仓库，提供 `bin/gsts.mjs` 或 `dist/src/cli/gsts.js`。配置方式二选一：
   - 编辑 `qianxing.config.json` 的 `hostRoot`（并把 `hostRootSource` 改成 `config`）；
   - 或 `export QIANXING_HOST_ROOT=<宿主路径>`（`QIANXING_HOST` 也被接受，套件原生读它）。
   未配置时 `metaf check` 的 `qianxing-host` 给 **warning**（不是 error）：影响 plan/apply/真机验收，不影响设计、单测与 build。
2. **套件**：`forge-kit/`（`bin/forge.mjs`，千星剖面）。未铺设时 `qianxing-kit` 给 warning：影响 build/plan/apply 与知识库查询。
   package.json 已预留 `forge:qianxing` 脚本（`node forge-kit/bin/forge.mjs qianxing`），kit 铺好前执行会报找不到模块——这是预期状态，不是缺陷。

## 验收口径（工程轨 + 体验轨）

- 工程轨：`npm test`、`npm run design`、套件 build 可复现、`metaf check`/`metaf doctor` 0 error。
- 体验轨：宿主内跑通核心循环、真机证据落 `project/evidence/`、玩家/试玩反馈进 `project/feedback/`。
- `project/config.json` 的 `acceptance[]` 已按 unit/design/suite/build/plan/apply/device 登记；命令只使用套件真实子命令（`build .` / `plan .` / `verify .` / `apply .`，以 `forge qianxing --help` 为准），不写 `--check`、`--dry-run` 之类不存在的组合。suite/build/plan/apply/device 依赖套件与宿主，未就绪时预期失败（`note` 写了原因与前置）。

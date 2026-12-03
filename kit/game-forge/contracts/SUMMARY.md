# contracts/ · 契约检查与预算棘轮（Forge Lab OS Phase 1）

本目录是 game-forge 的**契约快照**与**架构预算基线**，由 lib/checks/ 实现检查；
规格见 docs/LAB_OS.md §6（冻结契约）。目标：把「不许回退」的结构约束变成可执行检查，
让新会话 / CI / 队友在合并前发现破坏性变更。

## 文件

    contracts/api.snapshot.json   # engine 公开导出面快照（导出/类型/类方法/namespace）
    contracts/budgets.json        # 预算棘轮基线：文件行数 / 运行时依赖 / 跨层 import
    contracts/SUMMARY.md          # 本文件（人类摘要，不参与检查）

两个 JSON 都是生成物：不要手改；用 --update-api / --update-budgets 重新生成并提交。
生成物**不含时间戳**、递归按键名排序，同输入同输出（可重复）。

## 检查入口

    lib/checks/index.mjs
    export async function runChecks(ctx)
      -> { ok, checks: [{ id, ok, detail }], errors: [], warnings: [] }

ctx 字段（都可省略，仅 root 必填）：

    root           仓库根目录（默认 process.cwd()）
    repo           game-forge 工具仓库路径（game 仓库可选传入）
    config         已解析的 project/config.json（缺省从磁盘读）
    state          已解析的 project/state.json（缺省从磁盘读）
    strict         HANDOFF head 漂移视为失败（默认只 warning）
    updateApi      重新生成 contracts/api.snapshot.json 后通过
    updateBudgets  重新生成 contracts/budgets.json 后通过
    gitHead        覆盖当前 git HEAD（测试/无 git 环境用）
    flags          同名字段的别名字对象，便于 CLI 透传

仓库类型由 project/config.json 的 kind 决定：kind=game 跑通用 + game 专项；
kind=toolkit 跑通用 + toolkit 专项。零依赖、纯 Node 24、单次 < 3s。

临时直接运行（记忆分支的 forge CLI 合并前的过渡入口）：

    node lib/checks/index.mjs [--root <dir>] [--strict] [--json]
                              [--update-api] [--update-budgets] [--quiet]

合并后的正式命令：

    npm run forge:check                     # 只检查，exit 0/1
    npm run forge:check -- --update-api     # API 快照有意变更后刷新
    npm run forge:check -- --update-budgets # 预算增长评审通过后刷新
    npm run forge:check -- --strict         # HANDOFF head 漂移也 fail

退出码：0 通过；1 校验失败；2 用法错误（CLI）。

## 检查项清单

通用（game / toolkit 都跑）：

    id                     失败条件                                          修复
    project-config         config.json 缺失 / 字段/schemaVersion 不合法       按 docs/LAB_OS.md §2 修正
    project-state          state.json 缺失 / goals/status/nextActions 不合法  按 LAB_OS §2 修正
    project-debt           debt.json 缺失 / severity/id 不合法               按 LAB_OS §2 修正
    project-tasks          存在 project/tasks/*.json 但 schema 不合法         修正任务卡 JSON
    project-retro          存在 project/retro/*.json 但 schema 不合法         重新 forge:retro
    project-health         health.json 存在但 schema 不合法                  修正健康数据（缺失只 warning）
    keyfiles               config.keyFiles 指向的文件不存在                 补文件或更新 keyFiles
    health-git-head        health.gitHead 与当前 HEAD 不同（只 warning）     重跑验证后更新 health
    handoff-format         HANDOFF.md 缺失/标题缺失/顺序错                    npm run forge:handoff
    handoff-lines          超过 config.handoff.maxLines（默认 160）          精简 §3/§4/§7
    handoff-placeholders   出现 TBD / TODO / FIXME / 占位符                  补全后 forge:handoff
    handoff-head           记录 head 与当前 HEAD 不同（warning；strict fail） npm run forge:handoff
    handoff-json           HANDOFF.json 缺失（warning）/ schema 不合法        npm run forge:handoff

toolkit 仓库额外：

    toolkit-engine-imports engine/** import 了任何非相对模块（零外部依赖）    宿主能力用注入/可选检测
    toolkit-engine-globals engine/** 模块顶层访问 window/document/
                           localStorage/performance                          移进函数体 + typeof 检测
    toolkit-api-snapshot   导出/类方法/对象字段被删除或改名                   恢复导出；有意变更先升版本再 --update-api
    toolkit-budgets        文件行数/总行数/运行时依赖/跨层 import 增长        重构；评审通过后 --update-budgets
    toolkit-scripts-check  scripts/check.mjs 不存在→skip；存在但失败→fail     修到 node scripts/check.mjs 通过

game 仓库额外：

    game-scripts           package.json 没有任何 forge:* 脚本                按 docs/LAB_OS.md §5/§8 接入
    game-deep-imports      深层 import game-forge/engine/**                  改 import from 'game-forge'
    game-determinism       src/game/** 或 src/content/** 出现 Math.random     改用引擎 createRng(seed)
    game-runtime-deps      dependencies 不在白名单（默认空=零运行时依赖）      移到 devDependencies / 更新白名单

白名单位置：project/config.json 的 allowedRuntimeDeps（字符串数组）。
game 确定性源码目录可用 config.game.deterministicDirs 覆盖。

## API 快照格式

    {
      "schemaVersion": 1,
      "project": "game-forge",
      "entry": "engine/index.js",
      "exports": {
        "Game": { "from": "./core/game.js", "kind": "class", "methods": [...] },
        "createRng": { "kind": "function", "arity": 0 },
        "EASE": { "kind": "object", "keys": [...] },
        "math": { "kind": "namespace", "members": { "TAU": { "kind": "value", "type": "number" }, ... } }
      }
    }

- 导出面由动态 import 入口得到（入口解析顺序：config.apiEntry →
  package.json exports["."] → engine/index.js），能拿到真实的类方法集合。
- from 为静态解析入口 re-export 得到的来源模块（仅用于定位）。
- 比较规则：导出新增 warning；导出删除/改名、类型变化、类方法删除、
  对象字段删除、namespace 成员删除 → fail；函数参数个数变化 → warning。
- 新增项确认稳定后运行 --update-api；删除/改名属于破坏性变更，
  先按 docs/CONTRACT.md 更新契约与版本，再刷新快照。
- 快照只记录结构不记录实现；函数体、默认值、JSDoc 变化不会触发。

## 预算棘轮格式

    {
      "schemaVersion": 1,
      "description": "...",
      "globs": ["engine/**/*.js", "assetkit/**/*.js", "studio/**/*.js", ...],
      "files": { "engine/core/game.js": 301, ... },
      "totals": { "lines": 4699, "files": 30 },
      "runtimeDeps": [],
      "crossLayerImports": 0
    }

- files：监控 glob 内每个文件的行数基线；totals 为汇总。
- 棘轮语义：**只能收紧，不能悄悄增长**。
  文件行数上涨、总行数上涨、新增运行时依赖、跨层 import 变多 → fail；
  文件被删除、新增文件未纳基线、运行时依赖被移除 → warning。
- 确认增长是合理设计后运行 --update-budgets 刷新基线（会写回本文件）。
- 监控范围默认 engine/ + assetkit/ + studio/ 的 js/mjs；
  可在 project/config.json 的 budgets.globs 覆盖（不建议扩大）。
- 跨层 import：监控文件的相对 import 解析后，首个路径段与文件自身不同即计数
  （例如 engine/** 直接 import assetkit/**）；禁止跨层穿透，改走公开入口。

## 错误信息约定

- 每条 error 都带「修复：<命令或操作>」，并指向 docs/LAB_OS.md / docs/CONTRACT.md。
- 修复命令：HANDOFF → npm run forge:handoff；API 快照 → --update-api；
  预算 → --update-budgets；schema → 按 docs/LAB_OS.md §2 修正对应 JSON。
- warning 不影响 ok，但会在输出里保留（建议合并前清零）。

## 测试

    npm test   # node --test test/*.test.js，含既有测试与本目录新增契约测试

    test/contracts-checks.test.js    # 通用/project/HANDOFF/game fixture 覆盖
    test/contracts-toolkit.test.js   # engine 架构/API 快照/预算/scripts 覆盖
    test/contracts-fixture.mjs       # fixture 仓库构造器（不单独执行）

fixtures 覆盖：删除 export、删除类方法、新增导出（warning）、Math.random、
深层 import、超预算、新增运行时依赖、过期 HANDOFF、npm import、顶层 window、
scripts/check.mjs 缺失/通过/失败、生成物可重复，以及真实仓库快照/预算一致性。

## 集成注意

- keyfiles 检查按 LAB_OS.md §6 要求 config.keyFiles 全部存在。Phase 1 并行分支
  合并前，game-forge 的 keyFiles 会引用其他分支产物（bin/forge.mjs、
  lib/lab/handoff.mjs、experience/REPORT.md），单个分支上失败属预期；合并完成后应为绿。
- 记忆分支（feat/lab-memory）合并后，forge check --json 应把
  --update-api / --update-budgets / --strict 透传到 runChecks(ctx)；
  本模块不依赖 CLI，可独立运行与测试。

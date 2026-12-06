# 新工程初始化与目录链接（bootstrap）

> 来源：宿主技能 `game-workspace-bootstrap/SKILL.md` @ 93957ae5 吸收；
> 套件侧：`forge qianxing scaffold`（当前可用）、**目标态** `metaf init --kind qianxing`（任务卡 T-20261206-05，尚未落地）。

## 何时用

- 「新建游戏工程 / 开新项目 / 把技能配好 / 别复制技能 / 链接技能 / 检查技能链接」。
- `game.md` 阶段 0 要立工程时。
- 工程换了机器、主仓库搬家、技能迭代后链接失效。

## 输入

1. 工程名（+ 正式标题可选）、工程目录（**不能放在主仓库内部**，会递归）。
2. 地图：新工程必须有自己的地图；是否需要 toolchain（编译器复用）。
3. 宿主可用性：目录链接脚本在宿主 `<hostRoot>/scripts/`。

## 两套脚手架（当前 / 目标）

| 形态 | 命令 | 现状 | 产物 |
| --- | --- | --- | --- |
| 套件适配工程（设计编译） | `node bin/forge.mjs qianxing scaffold <game-dir> --write` | 可用 | `<game-dir>/qianxing/spec.json`（推断 + TODO） |
| 套件新工程（Lab OS + 技能） | `metaf init --kind qianxing` | **目标态**（T-05） | AGENTS/README/state/skills 链接 |
| 宿主工程（GIL 直写） | `node <hostRoot>/scripts/bootstrap-game.mjs --name <n> [--with-tools]` | 宿主可用 | 目录 + `.agents/skills.lock.json` + 链接 |

当前没有 `metaf init --kind qianxing` 时的**可用替代**：先 `forge qianxing scaffold --write` 建适配目录，
再在工程根补 `AGENTS.md` / `README.md` / `project/state.json`（可抄 `templates/game/`），最后按需挂宿主工具。

## 宿主脚手架（链接，不复制）

```bash
node <hostRoot>/scripts/bootstrap-game.mjs --name my-game
node <hostRoot>/scripts/bootstrap-game.mjs --name my-game --with-tools
node <hostRoot>/scripts/bootstrap-game.mjs --name my-game --profile min
node <hostRoot>/scripts/bootstrap-game.mjs --check  --dir <工程>   # 退出码 1 = 有问题
node <hostRoot>/scripts/bootstrap-game.mjs --relink --dir <工程>   # 断链/搬家后重建
```

为什么必须链接：技能只在主仓库维护一份，改完立即对所有工程生效；复制会出现两份实体、漂移后无人回收。
锁文件只记录 `mainRepo / mainHead / profile / skills`，用于检测漂移与复现，**不是副本**。

`--check` 六类判据：不是链接（被复制/被删）、链接目标不符、目标里没有 `SKILL.md`、多出未登记条目、
主仓库 HEAD 漂移（技能已更新）、主仓库搬家。

## 地图所有权（硬规则）

```bash
node <hostRoot>/bin/gsts.mjs maps:create --name "<工程名>"
node <hostRoot>/scripts/bootstrap-game.mjs --set-map <id> --dir <工程>
node <hostRoot>/scripts/assert-map-owner.mjs --map-id <id> --dir <工程>   # 每次写地图前跑
```

- 对别人的地图只允许 `list / inspect / read / explain`；要复用素材先复制成自己的地图再写。
- 禁止写别人的：关卡变量、信号（含 `signals update`）、成就、挂载、脚本注册、GIA 注入。
- 事故形态：把图注入到别的项目生产地图，还 `signals update` 改了参数——别人的游戏被改坏。

## 规则

1. 目标不能放在主仓库内部；脚本会拒。
2. 已有真实目录不覆盖：`--force` 只重链「指向不对的链接」，不删真实目录。
3. 工程 git 只提交 `.agents/skills.lock.json`；`.agents/skills/` 进 `.gitignore`。
4. 改技能 → 改主仓库并提交 → 各工程 `--check` 报 HEAD 漂移（预期），链接本身已生效。
5. 新增技能进套件 → 改脚本 `PROFILES` + 重跑 bootstrap（已有工程 `--relink`）。
6. Windows 删链接用 `cmd /c rmdir <path>`（非交互会话 `Remove-Item` 会失败）。
7. 不要用 `cp -r` 验证「复制会怎样」——会顺着链接递归自我复制。
8. 迁移/重装前先备份 `.agents/` 与 `project/`；锁文件与状态文件分开恢复。
9. 工程内只提交锁文件与源码；`node_modules/`、临时截图、证据大目录不进 git。

## 故障速查

| 症状 | 处理 |
| --- | --- |
| `--check` 报「不是链接」 | 被复制或删了 → `--relink` |
| 报「链接目标不符」 | 主仓库目录移动过 → `--relink` |
| 报「主仓库 HEAD 变了」 | 预期行为（技能已更新）；要复现旧行为就 checkout 到锁的 commit |
| 技能名不存在 | 主仓库 `.agents/skills/<name>` 没有 `SKILL.md`，先建技能 |
| 工程里技能改了没生效 | 检查是否被复制成实体目录；`lstat` 应是符号链接 |
| 编辑器看不到新地图 | 先 `maps:resync --map-id <id>`，再重开编辑器列表 |

## 与套件接入（T-05）的关系

接入要把「新工程 + 新会话」两件事做成一条命令，而不是手工三步：

1. `metaf init --kind qianxing`：adapter + templates + init（目标态）。
2. `dsh-forge-pack` 插件携带 `kit/qianxing-forge` 与 `skills/qianxing-forge`，新会话说「做个千星游戏」即可命中。
3. 版本同步：插件与套件同版本号；升级时先跑套件门禁再同步。

接入验收（T-05）：空目录 `metaf init --kind qianxing` 0 error；新会话命中 `skill/qianxing-forge`；
`node bin/forge.mjs check` 与 `node scripts/check.mjs` 全绿。

当前无插件时的可用做法：把 `skill/qianxing-forge/` 放进 DSH 技能目录（可参考 `scripts/install-skill.sh` 的安装逻辑），
并在游戏工程 `AGENTS.md` 写明「千星任务先加载 qianxing-forge」。

## 套件命令

```bash
node bin/forge.mjs qianxing scaffold <game-dir> --write
node bin/forge.mjs qianxing validate <game-dir> --gate     # spec 可被编译
# 目标态（T-05 落地后）：空目录 metaf init --kind qianxing 0 error；新会话命中 skill/qianxing-forge
```

## 验收断言

- 工程里有 `docs/CURRENT.md` 短入口；全新游戏进 `game.md` 阶段 0，已有游戏按任务加载，不自动重建地图。
- `node scripts/check.mjs` 通过；工程新增文档的相对链接 0 断链。

## 宿主不可用时怎么办

| 本地可做 | 必须宿主 |
| --- | --- |
| `scaffold` 建适配目录、蓝图、手册；手写 AGENTS/state | 目录链接脚本、`--check/--relink`、地图创建与登记 |

缺宿主时：不要手写绝对路径链接；报告「宿主脚手架未执行」，并给出待执行命令。

## 已知限制

- `metaf init --kind qianxing` 尚未实现（T-05）；本文档写成「目标态 + 当前替代」，不要把目标态当现状。
- 宿主脚本路径与参数随宿主版本变化（当前 93957ae5）；升级后先跑 `--check`。
- 技能体积与合并式落盘由宿主 `scripts/skills-budget.mjs` 管，套件不复制。

## 来源

- 宿主：`game-workspace-bootstrap/SKILL.md`（链接原则、--check 六类、地图所有权、规则 1–7、故障速查）@ 93957ae5。
- 套件：`docs/QIANXING-SUITE.md` §4（入口命令）、`docs/QIANXING.md` §3、`qianxing/pipeline.mjs`（scaffold）。

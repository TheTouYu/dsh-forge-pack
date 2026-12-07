# dsh-forge-pack

把 MetaForge（L0 元方法）和 GameForge（L1 游戏套件）打包成一个可安装的 DSH 插件。
装上之后，**任何新会话**都直接拥有这三套技能和工具链：

- **L0 MetaForge**：记忆 / 交接 / 反馈 / 经验回流 / 元指标 / 适配器 / 立项与制作阶段门禁，能做任何项目的「构建心法」；
- **L1 GameForge**：零依赖 Canvas 2D 引擎 + 像素资产套件 + Lab OS + 游戏技能 + **高品质首版生产线**（体验门禁 / 美术生图 / 音频视频 / 叙事演出 / 内容契约）；
- **L1 GameForge · 千星剖面（qianxing）**：千星奇域知识库 / 设计编译 / 客户端控件与 Lua 生成 / 装配 plan·apply / 资源目录 / 图元拟合 + 吸收自宿主（xgenshin-ts）的 16 篇方法参考与三套验证栈。

插件不包含两个成品游戏（xiangqi-master / stardust-survivors），只有方法、套件、模板和技能。

## 安装

DSH 有三种宿主，插件目录**互相隔离**，按你用的宿主安装：

**Web / 本机引擎（`dsh web`）**

```sh
dsh plugin --profile web add dsh-forge-pack          # 从 npm 安装
dsh plugin --profile web add /绝对路径/dsh-forge-pack  # 本地开发
```

**DSH Desktop 桌面端**

在应用内打开 **Settings › Plugins**（或侧栏 **Plugins**）→ **Add plugin** → 输入 `dsh-forge-pack` → **Install** → **Enable now**，重启应用生效。

> 桌面端使用 Electron 独占的 `desktop` profile，和 Web 的 `profiles/web` 隔离：直接跑 `dsh plugin --profile web add ...` 即使成功也不会出现在桌面端。`--profile desktop` 由桌面端运行时管理，推荐用应用内 UI 安装。

**DSH Go 手机端**

设置 › 插件 › 插件市场 →「全部」分区搜 `dsh-forge-pack`（需 dshfind 收录后）安装。

卸载：Web 用 `dsh plugin --profile web remove dsh-forge-pack`；桌面端在 Plugins 页卸载。技能随之消失，用户项目里已复制的文件不受影响。

## 用法

装好后新开一个会话，直接说：

- 「从零做个游戏 / 立项」→ 命中 `game-forge` 技能，先读 `forge-kit/docs/KICKOFF.md` 立项（GAME-BRIEF / QUALITY-BAR / PRODUCTION-PLAN），再写玩法代码；
- 「做个游戏 / 加内容 / 看看画面 / 美术素材 / 剧情演出」→ 同样命中 `game-forge`；
- 「把 Lab OS 装进这个项目 / 生成交接 / 经验回流」→ 命中 `meta-forge` 技能；
- 「做个千星奇域游戏 / 千星沙箱 / UGC / 千星里做象棋」→ 命中 `qianxing-forge` 技能（套件入口 `forge qianxing`，先设计再写 Lua）。

新建工程（命令行，也可以让 Agent 执行）：

```sh
# 新游戏：Lab OS 记忆层 + metaf（vendored）+ forge-kit（内置引擎/资产/生产线）+ 可玩示例 + 工具
node <插件目录>/scripts/init.mjs --kind game --dir ../my-game --name my-game --git-init

# 千星奇域游戏：Lab OS + 首张任务卡 + qianxing 配置/知识索引 + forge-kit（整份套件含 qianxing 剖面）
node <插件目录>/scripts/init.mjs --kind qianxing --dir ../my-qx --name my-qx --git-init

# 其他领域：generic | app | lib | research | toolkit
node <插件目录>/scripts/init.mjs --kind app --dir ../my-app

# 已有仓库接入记忆层（不改源码）
node <插件目录>/scripts/init.mjs --adopt ../existing-repo
```

千星项目里（先配宿主，再设计→产物）：

```sh
npm run qianxing:host      # 宿主探测（QIANXING_HOST_ROOT 或 qianxing.config.json；缺宿主明确报错）
npm run qianxing:build     # 设计 → 蓝图/客户端控件/Lua/装配计划/手册产物
npm run qianxing:validate  # 蓝图与能力/限制校验（--gate 失败退出码 1）
npm run forge:status       # Lab OS 现状
```

新游戏项目里：

```sh
npm run forge:status       # Lab OS 现状
npm run serve              # http://127.0.0.1:5173/examples/mini/ 先看可玩起步示例
npm test                   # 模板自带逻辑测试
node tools/art-generate.mjs --dry-run   # 美术生成计划（一图多素材）
node tools/media-ingest.mjs --dry-run   # 音频/视频入库检查
node tools/story-check.mjs              # 剧情接线校验
node tools/content-check.mjs            # 英雄/章节/成长/引用契约
npm run experience:check                # 体验门禁（无 p0 才可交付）
```

## 结构

```
lib/index.js        插件入口：把三套技能注册进主机技能目录（路径在注册时注入）
lib/skill-env-*.md  技能注入的环境说明（套件路径/新工程入口）
skills/             三套技能原文（meta-forge / game-forge / qianxing-forge，含 references）
kit/meta-forge/     MetaForge 零依赖工具链（bin/lib/templates/adapters/spec/contracts/docs；kind 含 qianxing）
kit/game-forge/     GameForge 零依赖套件（engine/assetkit/artkit/audiokit/assets/bin/lib/templates/docs/examples + qianxing/ + suite.json）
scripts/init.mjs    新工程入口（metaf init / adopt + 游戏项目 forge-kit 铺设 + 生产线工具/示例/脚本）
scripts/sync-kit.mjs 开发用：把相邻 meta-forge/game-forge 仓库同步进 kit/ 与 skills/
test/               node --test：技能注册 + init 端到端
```

## 同步上游（开发）

在相邻目录有 `meta-forge` / `game-forge` 仓库时：

```sh
node scripts/sync-kit.mjs --dry-run    # 看将同步哪些目录
node scripts/sync-kit.mjs              # 真同步（先清空目标目录再复制，避免旧文件残留）
npm test                               # 技能注册 + init e2e
```

同步范围：meta 的 bin/lib/templates/spec/contracts/adapters/docs/scripts、game 的 engine/assetkit/artkit/audiokit/assets/templates/docs/bin/lib/contracts/scripts/examples/qianxing/suite.json、三套 skills。game 源用 `--game <当前 game-forge 仓库>` 指定（默认 ../game-forge 可能不是最新套件）。**不要手改 `kit/` 或 `skills/`**，改上游仓库后重跑同步。

## 验证

```sh
npm test
node scripts/init.mjs --kind game --dir /tmp/forge-pack-demo
node scripts/init.mjs --kind qianxing --dir /tmp/forge-pack-qx
cd /tmp/forge-pack-demo
npm test
node tools/story-check.mjs
node tools/content-check.mjs
npm run experience:check
```

## 发布到市场

1. 发布 npm：`npm publish --access public`（本包无构建脚本）；
2. 公开 GitHub 仓库加 `dsh-plugin` topic，等 dshfind 每日收录 → App「全部」分区可搜到；
3. 想进「官方 / 适配 DSH Go」分区：向 [dsh-go-market](https://github.com/ccch1mneyyy/dsh-go-market) 的 `plugins/` 提交一个 JSON（钉精确版本），自动检查通过后自动合并。

## 上游与许可

- 内置版本：MetaForge **0.4.0**（TCE 工具调用效率 / 第 9 指标 toolEfficiency / spec/12 / eff 命令面） · GameForge **0.8.0**（2026-12-07 同步；v0.7/v0.7.1 体验覆盖矩阵与 snapshot-check 构建指纹缓存已并入 v0.8 千星套件正式化；三套技能 meta-forge / game-forge / qianxing-forge）
- 0.4.1（2026-12-07）：kit 重同步到 MetaForge 0.4.0；`scripts/init.mjs` 改用 copyTree（Windows + Node 24.9 的 `fs.cpSync(recursive)` 会以 0xC0000409 崩溃，含非 ASCII/大树场景）
- 0.4.2（2026-12-07）：GameForge 模板 `templates/game/tools/build.mjs` 同步改用 copyTree（新项目 `node tools/build.mjs` 不再原生崩溃），附中文路径回归
- 上游：[TheTouYu/meta-forge](https://github.com/TheTouYu/meta-forge) · [TheTouYu/game-forge](https://github.com/TheTouYu/game-forge)（均 MIT）
- 本仓库 MIT，版权 2026 TheTouYu。
- npm 发布时 `package.json` 的 `files` 会把 `kit/` 一起带上（约 3 MB），无需构建。

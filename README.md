# dsh-forge-pack

把 MetaForge（L0 元方法）和 GameForge（L1 游戏套件）打包成一个可安装的 DSH 插件。
装上之后，**任何新会话**都直接拥有这两套技能和工具链：

- **L0 MetaForge**：记忆 / 交接 / 反馈 / 经验回流 / 元指标 / 适配器，能做任何项目的「构建心法」；
- **L1 GameForge**：零依赖 Canvas 2D 引擎 + 像素资产套件 + Lab OS + 游戏技能，上手就能做游戏。

插件不包含两个成品游戏（xiangqi-master / stardust-survivors），只有方法、套件、模板和技能。

## 安装

本地开发 / 自用（装上即生效）：

```sh
dsh plugin --profile web add /绝对路径/dsh-forge-pack
```

发布到 npm 后可以按包名安装：

```sh
dsh plugin --profile web add dsh-forge-pack
```

发布并进入 dshfind 索引后，DSH Go App 的 **设置 › 插件 › 插件市场**（「全部」分区）搜 `dsh-forge-pack` 即可一键安装。

卸载：`dsh plugin --profile web remove dsh-forge-pack`（技能随之消失，用户项目里已复制的文件不受影响）。

## 用法

装好后新开一个会话，直接说：

- 「做个游戏」→ 命中 `game-forge` 技能；
- 「把 Lab OS 装进这个项目 / 生成交接 / 经验回流」→ 命中 `meta-forge` 技能。

新建工程（命令行，也可以让 Agent 执行）：

```sh
# 新游戏：Lab OS 记忆层 + metaf（vendored）+ forge-kit（内置引擎）+ 可玩示例
node <插件目录>/scripts/init.mjs --kind game --dir ../my-game --name my-game --git-init

# 其他领域：generic | app | lib | research | toolkit
node <插件目录>/scripts/init.mjs --kind app --dir ../my-app

# 已有仓库接入记忆层（不改源码）
node <插件目录>/scripts/init.mjs --adopt ../existing-repo
```

新游戏项目里：

```sh
npm run serve          # http://127.0.0.1:5173/examples/mini/ 先看可玩起步示例
npm run forge:status   # Lab OS 现状
npm test               # 模板自带逻辑测试
```

## 结构

```
lib/index.js        插件入口：把两套技能注册进主机技能目录（路径在注册时注入）
skills/             两套技能原文（meta-forge / game-forge，含 references）
kit/meta-forge/     MetaForge 0.1.0 零依赖工具链（bin/lib/templates/adapters/spec/contracts/docs）
kit/game-forge/     GameForge 0.3.1 零依赖套件（engine/assetkit/assets/bin/lib/templates/docs/examples）
scripts/init.mjs    新工程入口（metaf init / adopt + 游戏项目 forge-kit 铺设）
test/               node --test：技能注册 + init 端到端
```

## 验证

```sh
npm test
node scripts/init.mjs --kind game --dir /tmp/forge-pack-demo
cd /tmp/forge-pack-demo && npm test
```

## 发布到市场

1. 发布 npm：`npm publish --access public`（本包无构建脚本）；
2. 公开 GitHub 仓库加 `dsh-plugin` topic，等 dshfind 每日收录 → App「全部」分区可搜到；
3. 想进「官方 / 适配 DSH Go」分区：向 [dsh-go-market](https://github.com/ccch1mneyyy/dsh-go-market) 的 `plugins/` 提交一个 JSON（钉精确版本），自动检查通过后自动合并。

## 上游与许可

- 上游：[TheTouYu/meta-forge](https://github.com/TheTouYu/meta-forge) · [TheTouYu/game-forge](https://github.com/TheTouYu/game-forge)（均 MIT）
- 本仓库 MIT，版权 2026 TheTouYu。
- npm 发布时 `package.json` 的 `files` 会把 `kit/` 一起带上（约 3 MB），无需构建。

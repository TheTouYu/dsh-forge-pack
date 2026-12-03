## 运行环境（dsh-forge-pack 插件）

本技能由 `dsh-forge-pack` 插件提供，L1 套件内置在本机插件目录：

- 套件根：`{{FORGE_PACK_ROOT}}/kit/game-forge`
- 新建游戏（Lab OS 记忆层 + 把内置引擎套件复制到项目的 `forge-kit/`）：
  `node {{FORGE_PACK_ROOT}}/scripts/init.mjs --kind game --dir <目标目录>`
  项目内已写入 `forge:*` 脚本（`npm run forge:status`、`npm run forge:handoff` 等），引擎/资产在 `forge-kit/`，`examples/mini` 是一个可直接玩的起步示例。
- 已有游戏目录：`node {{FORGE_PACK_ROOT}}/scripts/init.mjs --adopt <目录>`
- 技能 references 在 `{{FORGE_PACK_ROOT}}/skills/game-forge/references/`，按需读。
- 生产线（v0.4）：新建游戏已自动带 `tools/`（美术生成/切图/审核、媒体入库、叙事/内容校验）与 `src/content/*.example.js`；脚本 `npm run art:generate / art:review / art:slice / media:ingest / story:check / content:check / experience:check`。开工先读 `forge-kit/docs/KICKOFF.md`，先立项再写玩法代码。
- 浏览器预览：在项目根起静态服务（新建游戏的 `npm run serve`），`index.html` 的 import map 用 `"gameforge": "./forge-kit/engine/index.js"`，资产用 `./forge-kit/assets/dist/`。

下面原文里的「本仓库」指上面这个内置套件目录；原文命令里的 `../game-forge/` 在新建项目里对应 `forge-kit/`。

## 运行环境（dsh-forge-pack 插件）

本技能由 `dsh-forge-pack` 插件提供，L0 套件内置在本机插件目录：

- 套件根：`{{FORGE_PACK_ROOT}}/kit/meta-forge`
- 直接运行：`node {{FORGE_PACK_ROOT}}/kit/meta-forge/bin/metaf.mjs <子命令>`（如 `status`、`handoff`、`check`）
- 新建项目（自动 vendored kit）：
  `node {{FORGE_PACK_ROOT}}/scripts/init.mjs --kind <generic|game|app|lib|research|toolkit> --dir <目标目录>`
- 接入已有仓库：`node {{FORGE_PACK_ROOT}}/scripts/init.mjs --adopt <已有仓库>`
- 立项/制作阶段门禁：`kit/meta-forge/spec/11-kickoff-production.md`；game/app 项目的 `metaf check` 会验证 `docs/GAME-BRIEF.md` + `docs/QUALITY-BAR.md`（kickoff-evidence warning）。
- 技能 references 在 `{{FORGE_PACK_ROOT}}/skills/meta-forge/references/`，按需读。

下面原文里的「本仓库」指上面这个内置套件目录；`node bin/metaf.mjs` 换成上面的完整路径，或在已 `metaf init` 的项目里用 `npm run metaf:*`。

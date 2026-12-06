## 运行环境（dsh-forge-pack 插件 · 千星奇域剖面）

本技能由 **dsh-forge-pack** 插件提供；L0 工具链与千星套件都已随插件安装在这台机器上，不需要另找宿主技能目录。

- **套件根**（同一份 GameForge 仓库的 qianxing 剖面）：`{{FORGE_PACK_ROOT}}/kit/game-forge`
- **千星入口**：`node {{FORGE_PACK_ROOT}}/kit/game-forge/bin/forge.mjs qianxing <子命令>`
  （host detect / scaffold / build / validate / plan / apply / shapefit / assets）
- **宿主（xgenshin-ts）**：由环境变量 `QIANXING_HOST_ROOT` 或项目内 `qianxing.config.json` 的 `hostRoot` 指定。
  未配置/路径不存在时，套件返回明确错误码（HOST_ROOT_MISSING / HOST_TOOL_MISSING）与修复命令，不会硬编码本机路径。
- **新千星工程**：`node {{FORGE_PACK_ROOT}}/scripts/init.mjs --kind qianxing --dir <目录> --name <名称>`
  （Lab OS 记忆层 + 宿主探测配置 + 知识索引 + 首张任务卡 + forge-kit）
- **技能方法**：本技能 `references/` 下按能力面拆开（game/lua-ui/ui/sim/nodegraph/gil-read/gil-ops/blueprint/bootstrap/image/audio/knowledge/playtest/diff/gui/docs），
  每篇都写清「何时用 / 套件命令 / 验收断言 / 已知限制 / 来源」。方法与知识已吸收自宿主技能（host commit 93957ae5），新会话不需要读宿主技能目录。
- **L0 元方法**：`{{FORGE_PACK_ROOT}}/kit/meta-forge/bin/metaf.mjs`（status/handoff/check/doctor/init --kind qianxing）。

红线：不重写宿主内核（.gil/.gia 编解码、编译器、地图写回、注入）；不把网页/Canvas 游戏冒充千星游戏；真机证据只认玩家在千星客户端里看到的。
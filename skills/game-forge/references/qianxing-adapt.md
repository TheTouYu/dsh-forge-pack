# 千星奇域适配（转发说明）

> 本文件不再承载千星方法正文。**千星奇域任务的唯一技能入口是 `qianxing-forge`。**
> 宿主只作为可配置的能力提供方（`.gia/.gil` 编解码、编译器、注入、地图写回）；方法与验收判据已吸收进套件技能，
> 不再把宿主仓库当文档入口。

## 什么时候用本文件

- 你从 `game-forge` 技能点进来，想确认「千星任务该加载哪个技能」。
- 需要一句话判断：这件事属于 Canvas 引擎还是千星沙箱。

## 入口

| 任务 | 去哪里 |
| --- | --- |
| 千星总入口（能力面路由表） | [`skill/qianxing-forge/SKILL.md`](../../qianxing-forge/SKILL.md) |
| 从零到真机可玩 | [`references/game.md`](../../qianxing-forge/references/game.md) |
| 2D UI + Lua / 文字框高 / 真机差异 | [`references/lua-ui.md`](../../qianxing-forge/references/lua-ui.md) |
| 声明式 UI / 层序 / 控件树 | [`references/ui.md`](../../qianxing-forge/references/ui.md) |
| 节点图（服务端调客户端 / DSL） | [`references/nodegraph.md`](../../qianxing-forge/references/nodegraph.md) |
| 读/改真实图 | [`references/gil-read.md`](../../qianxing-forge/references/gil-read.md) |
| .gil 资源写回 / 编译诊断 | [`references/gil-ops.md`](../../qianxing-forge/references/gil-ops.md) |
| 静态模型拼装 | [`references/blueprint.md`](../../qianxing-forge/references/blueprint.md) |
| 新工程 / 目录链接 | [`references/bootstrap.md`](../../qianxing-forge/references/bootstrap.md) |
| 图片素材 → GIA | [`references/image.md`](../../qianxing-forge/references/image.md) |
| 音效选型/接入 | [`references/audio.md`](../../qianxing-forge/references/audio.md) |
| 能力/限制/节点/API 查询 | [`references/knowledge.md`](../../qianxing-forge/references/knowledge.md) |
| 真机试玩 / 注入核验 / 日志 | [`references/playtest.md`](../../qianxing-forge/references/playtest.md) |
| 差分取证 | [`references/diff.md`](../../qianxing-forge/references/diff.md) |
| GUI 采集/标注 | [`references/gui.md`](../../qianxing-forge/references/gui.md) |
| 文档导航/维护 | [`references/docs.md`](../../qianxing-forge/references/docs.md) |

## 分工（一句话）

- `game-forge`：Canvas 引擎、像素资产、浏览器游戏、Lab OS 会话协议。
- `qianxing-forge`：千星奇域（千星沙箱）的生成、装配、注入、写回、真机验证与知识查询。
- 宿主 `<hostRoot>`（显式 `--host` 或 `QIANXING_HOST` 配置）：只提供能力，不当作文档入口。

## 命令从哪查

`node bin/forge.mjs qianxing --help`；宿主探测 `node bin/forge.mjs qianxing host detect --json`。
完整命令面与门禁见 [`skill/qianxing-forge/SKILL.md`](../../qianxing-forge/SKILL.md) §5。

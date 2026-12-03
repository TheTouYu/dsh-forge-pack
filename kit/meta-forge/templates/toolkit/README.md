# {{name}}

{{kindLabel}}项目（由 `metaf init` 生成，kind={{kind}} · adapter={{adapter}}）。

## 快速开始

    node bin/{{slug}}.mjs --help   # CLI 入口
    npm test                       # 单元测试（零依赖）
    npm run metaf:status           # 当前阶段 / 目标 / 下一步

## 结构

- `bin/{{slug}}.mjs`：CLI 入口；`lib/commands.mjs`：命令实现；
- `test/`：命令级测试；
- `project/`：记忆层；`metaf/`：vendored MetaForge kit。

## 验收

CLI 退出码与输出契约写进 README；零运行时依赖（只用 node: 内置模块）。

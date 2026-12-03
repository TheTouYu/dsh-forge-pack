# {{name}}

{{kindLabel}}项目（由 `metaf init` 生成，kind={{kind}} · adapter={{adapter}}）。

## 快速开始

    npm test               # 单元测试（零依赖）
    npm run metaf:status   # 当前阶段 / 目标 / 下一步
    npm run metaf:doctor   # 接入健康诊断

## 结构

- `src/index.mjs`：公共 API（语义化版本约束）；
- `test/`：契约测试；
- `project/`：记忆层；`metaf/`：vendored MetaForge kit。

## 验收

API 契约写进 README 与 `project/config.json` 的 acceptance；破坏性改动先改契约再改代码。

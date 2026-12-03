# {{name}}

{{kindLabel}}项目（由 `metaf init` 生成，kind={{kind}} · adapter={{adapter}}）。

## 快速开始

    npm test                        # 单元测试（零依赖）
    node src/index.mjs --self-check # 冒烟自检
    npm start                       # 启动 HTTP 服务（默认 3000）
    npm run metaf:status            # 当前阶段 / 目标 / 下一步

## 结构

- `src/index.mjs`：HTTP handler 与启动入口；
- `test/`：handler 级测试（不监听端口）；
- `project/`：记忆层；`metaf/`：vendored MetaForge kit。

## 验收

见 `project/config.json` 的 acceptance；上线前补 E2E 与可访问性检查。

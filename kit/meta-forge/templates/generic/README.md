# {{name}}

{{kindLabel}}项目（由 `metaf init` 生成，kind={{kind}} · adapter={{adapter}}）。

## 快速开始

    npm test               # 单元测试（零依赖）
    npm run metaf:status   # 当前阶段 / 目标 / 下一步
    npm run metaf:doctor   # 接入健康诊断

## 结构

- `src/`：源码；`test/`：测试；
- `project/`：记忆层（config/state/tasks/retro/feedback/journal/decisions）；
- `AGENTS.md`、`HANDOFF.md`：给 Agent 的启动约束与交接包；
- `metaf/`：vendored MetaForge kit（勿手改）；`.metaf/`：kitVersion 与 sha256 清单。

## 验收

见 `project/config.json` 的 `acceptance` 与 `health`；每轮收尾跑 `npm run metaf:check`。

# {{name}}

{{kindLabel}}项目（由 `metaf init` 生成，kind={{kind}} · adapter={{adapter}}）。

## 快速开始

    npm test               # 纯逻辑单测（无浏览器依赖）
    node --test test/*.test.js  # 同上
    npm run metaf:status   # 当前阶段 / 目标 / 下一步

## 结构

- `index.html` + `src/main.js`：浏览器入口；
- `src/rules.mjs`：可测试的纯逻辑（先逻辑后渲染）；
- `docs/CONTRACT.md`：游戏契约（adapter=game 要求存在）；
- `project/`：记忆层；`metaf/`：vendored MetaForge kit。

## 验收

先 `npm test`，再接无头截图/手感/数据验收（写进 `project/config.json` 的 acceptance）。

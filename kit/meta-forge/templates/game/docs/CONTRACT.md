# {{name}} · 游戏契约

> adapter=game 要求本文件存在；冻结玩法/数据/验收口径，破坏性改动先改本文再改代码。

## 1. 核心循环

- 固定 tick（`TICK_MS=100`）；状态由 `src/rules.mjs` 的纯函数推进；
- 渲染层（`src/main.js`）只读状态，不写规则。

## 2. 确定性

- 相同 seed 与输入序列必须得到相同状态；单测覆盖 `test/rules.test.js`。

## 3. 验收口径

- 单元：`npm test`；
- 感知：无头截图/真机画面（写进 acceptance 的 screenshot 项）；
- 数据：难度/性能基线（写进 project/metrics/）。

## 4. 不变量

- 零运行时依赖；不引入外部引擎；`metaf/` 不手改。

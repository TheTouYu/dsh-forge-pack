# {{name}}

{{kindLabel}}项目（由 `metaf init` 生成，kind={{kind}} · adapter={{adapter}}）。

## 快速开始

    npm test                    # 实验逻辑单测（固定 seed，可复现）
    node src/experiment.mjs     # 跑一次实验并输出 JSON
    npm run metaf:status        # 当前阶段 / 目标 / 下一步

## 结构

- `src/experiment.mjs`：实验实现（固定 seed、可复现）；
- `data/`：数据与说明；`test/`：确定性测试；
- `project/`：记忆层；`metaf/`：vendored MetaForge kit。

## 验收

数据验收：实验输出 JSON + 基线数字进 `project/metrics/`；结论写进 project/decisions/。

# 数据目录

- 原始数据只读保存（附来源与采集时间）；派生数据由 `src/experiment.mjs` 生成；
- 每个实验的 seed、样本数与结论写进 project/metrics/ 与 project/decisions/；
- 不把大文件提交进仓库（用 `data/` 下的说明 + 外部只读证据路径）。

# my-game · GameForge Lab OS 脚手架

从 game-forge 的 templates/game 复制出来的新游戏仓库骨架。命令统一由 ../game-forge/bin/forge.mjs 提供（改目录名后同步 package.json 脚本里的路径）。

## 已包含

- AGENTS.md：会话启动约束（含 forge:constraints 标记块，task pack 会原样抽取）
- project/config.json：仓库配置（名称 / 关键文件 / 交接 / 健康命令 / toolkit 路径）
- project/state.json：阶段、目标、下一步、风险
- project/debt.json：技术债台账
- project/journal/：迭代日志（append-only）
- project/metrics/health.json：验证/性能健康数据（生成的）
- project/tasks/、project/retro/、project/decisions/：任务卡、复盘、ADR
- package.json：forge:* 脚本片段

## 复制后的三步

1. 改 project/config.json 的 name / keyFiles / health，改 package.json 的 name 与测试脚本；
2. 添加入口 src/main.js 和测试 test/，运行 npm install 后确认 npm test 绿；
3. 在仓库根运行 node ../game-forge/bin/forge.mjs handoff 生成 HANDOFF.md/HANDOFF.json，再运行 handoff --check。

## 每轮迭代

- 开工：node ../game-forge/bin/forge.mjs status → task pack <id>
- 收尾：node ../game-forge/bin/forge.mjs retro --notes "..." --next "..." → handoff

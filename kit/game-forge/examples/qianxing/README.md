# examples/qianxing — 千星适配端到端示例

本目录演示 GameForge qianxing 适配层的完整生成链路：一份手写适配蓝图（demo 游戏「像素守塔人」）
经过 qianxing/generate 生成千星工程包（客户端控件树 / Lua / 宿主工程 / 节点图规格 / 数据表 / 构建手册 / 资产计划）。

## 目录

- demo/blueprint.json：适配蓝图 v0.1（手写 fixture，契约见 contracts/qianxing-blueprint.schema.json）
- demo/build.mjs：调用 generatePackage 的构建脚本
- demo/out/：已提交的生成物（确定性输出，可直接 diff）

## 用法

    # 重新生成产物（确定性；无时间戳/绝对路径）
    node examples/qianxing/demo/build.mjs

    # 输出到临时目录
    node examples/qianxing/demo/build.mjs --out /tmp/qianxing-demo

    # 宿主（xgenshin-ts）已构建时尝试编译注入
    node examples/qianxing/demo/build.mjs --compile

    # 走集成流水线（需要 Q5 转换引擎已合并）
    node bin/forge.mjs qianxing build examples/qianxing/demo --out examples/qianxing/demo/out

## 产物速览

- client-ui/controls.json：11 类客户端控件树 + 索引 id ↔ Lua 映射
- client-ui/mapping.md：控件索引 ↔ Lua 引用 + 挂载步骤（CLI 优先 / 手工兜底）
- client-ui/host-commands.json：宿主 assets:ui 命令面（含内置 fallbackCommands）
- client-ui/script-commands.json：宿主 assets:scripts register/mount 命令面
- lua/hud.lua、lua/result.lua：官方客户端 API 脚本（生命周期/索引查找/补间/序列/信号桥）
- lua/lua-check.json：静态校验（括号块配对 / 禁用库 / 控件引用 / 生命周期 / 枚举名）
- nodegraph/*.dsl.md：节点图逻辑规格（人读、可 diff）
- host-project/：xgenshin-ts 工程源码（gsts.config.ts + src/game.ts 服务端骨架）
- data/*.csv：能力单元/单位状态/技能/道具/多语言数据表
- build-manual.md：分阶段编辑器构建手册（每步 editorPath + verify）
- assets/asset-plan.json：2D 像素 → 千星资产适配计划
- report.json：覆盖/限制/待办/校验报告

## 验收数字（提交时）

见 demo/out/report.json 与 examples/qianxing/README 中的命令输出；测试用 test/qianxing-generate.test.js 校验：
文件齐全、Lua 静态校验通过、生成确定性、知识库缺失不崩、控件索引映射完整。

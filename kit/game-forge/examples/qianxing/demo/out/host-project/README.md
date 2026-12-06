# 千星宿主工程（xgenshin-ts）

由 GameForge qianxing 生成。服务端逻辑/节点图/地图编译注入交给宿主工具链。

## 游戏

- id：pixel-tower-guard
- 名称：像素守塔人
- 编辑器版本：7.2（2026-11-04 更新）

## 前置（一次性）

```bash
cd <xgenshin-ts 仓库>
npm ci
npm run build
```

## 编译（只校验不注入）

```bash
node <host>/bin/gsts.mjs -c host-project/gsts.config.ts --noinject
```

## 编译并注入地图（写回 .gil，宿主会备份）

```bash
node <host>/bin/gsts.mjs -c host-project/gsts.config.ts
```

## 产物

- gsts.config.ts：工程配置（inject.mapId 等由蓝图 host.inject 生成，需按实际地图改）
- src/game.ts：服务端节点图骨架（每个 server 图一个 g.server 导出）
- src/index.ts：入口聚合
- logic-plan.json：节点图中间契约（generate/project.mjs 生成）
- logic-mapping.md：节点图 ↔ TS 符号映射

## 说明

- 客户端控件树与客户端 Lua 不在本工程：见 ../client-ui/controls.json 与 ../lua/*.lua。
- 客户端控件容器/Lua 脚本的宿主 CLI 命令面见 ../client-ui/host-commands.json 与 ../client-ui/script-commands.json。
- 本工程由 qianxing/host（Q4）createProject 生成，并追加 GameForge 服务端骨架。

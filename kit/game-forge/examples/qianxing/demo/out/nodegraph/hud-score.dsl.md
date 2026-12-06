# 节点图逻辑规格：HUD 数据同步

> 由 GameForge qianxing 生成（qianxing/generate/nodegraph.mjs）；节点图编译注入由宿主工具链 xgenshin-ts 承担。
> 官方入口：https://act.mihoyo.com/ys/ugc/tutorial/detail/mh29wpicgvh0

| 项 | 值 |
| --- | --- |
| id | hud-score |
| 名称 | HUD 数据同步 |
| 类型 | 实体节点图 |
| 端 | client |
| 挂载 | 客户端节点图：读取 wave/coreHp 并推给客户端脚本 |
| 逻辑模板 | score-hud |
| 节点数 | 0 |
| 连线数 | 0 |
| DSL 文件 | nodegraph/hud-score.dsl.md |

## 变量

| 变量名 | 类型 | 默认值 | 对外暴露 |
| --- | --- | --- | --- |
| score | 整数 | 0 | 否 |

## 节点

- （空图：由宿主编译/编辑器侧补齐节点）

## 连线

### flow 连线

- （无）

### data 连线

- （无）

## 执行流（自动推导）

```text
（连线成环或缺少入口节点；请对照 flow 连线表）
```

## 引脚值

- （无固定引脚值）
## 知识校验

- 全部节点 identifier 已在 qianxing/knowledge/nodes.json 命中

## TS 映射（供 host-project）

- 服务端图：project.mjs 生成 g.server({ id, variables }) 骨架到 host-project/src/game.ts
- 客户端图：由宿主/编辑器侧处理；客户端逻辑优先用本包 lua/*.lua（7.1 客户端脚本）
- 编译注入：node <host>/bin/gsts.mjs -c host-project/gsts.config.ts（宿主编译后按手册挂载/注入）

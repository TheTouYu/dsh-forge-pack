# 节点图逻辑规格：刷怪与胜负

> 由 GameForge qianxing 生成（qianxing/generate/nodegraph.mjs）；节点图编译注入由宿主工具链 xgenshin-ts 承担。
> 官方入口：https://act.mihoyo.com/ys/ugc/tutorial/detail/mh29wpicgvh0

| 项 | 值 |
| --- | --- |
| id | wave-spawn |
| 名称 | 刷怪与胜负 |
| 类型 | 实体节点图 |
| 端 | server |
| 挂载 | 挂到守护水晶实体（wave-spawn） |
| 逻辑模板 | wave-spawn |
| 节点数 | 3 |
| 连线数 | 2 |
| DSL 文件 | nodegraph/wave-spawn.dsl.md |

## 变量

| 变量名 | 类型 | 默认值 | 对外暴露 |
| --- | --- | --- | --- |
| wave | 整数 | 0 | 否 |
| coreHp | 整数 | 100 | 是 |
| gameOver | 布尔的 | false | 否 |

## 节点

| # | key | identifier | id | 约束 | 位置 |
| --- | --- | --- | --- | --- | --- |
| 1 | on-created | Trigger.Entity_Related.On_Created | 1 | - | 0,0 |
| 2 | set-wave | Execution.Custom_Variable.Set_Variable | 2 | 变量=wave（节点图变量） | 240,0 |
| 3 | log-wave | Execution.Common_Node.Print | 3 | - | 480,0 |

## 连线

### flow 连线

- on-created[流程输出] --flow--> set-wave[流程输入]
- set-wave[流程输出] --flow--> log-wave[流程输入]

### data 连线

- （无）

## 执行流（自动推导）

```text
on-created
  set-wave
    log-wave
```

## 引脚值

### set-wave

| pin | value |
| --- | --- |
| 值 | 1 |

### log-wave

| pin | value |
| --- | --- |
| 字符串 | "wave-start" |

## 知识校验

- 全部节点 identifier 已在 qianxing/knowledge/nodes.json 命中

## TS 映射（供 host-project）

- 服务端图：project.mjs 生成 g.server({ id, variables }) 骨架到 host-project/src/game.ts
- 客户端图：由宿主/编辑器侧处理；客户端逻辑优先用本包 lua/*.lua（7.1 客户端脚本）
- 编译注入：node <host>/bin/gsts.mjs -c host-project/gsts.config.ts（宿主编译后按手册挂载/注入）

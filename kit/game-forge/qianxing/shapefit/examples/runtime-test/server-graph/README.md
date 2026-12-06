# 服务端图源码（qax_bgm → 597）

这是注入到地图 1073741852 的服务端图 `_GSTS_qax_server_signal`（id 1073741825）的源码。

- 构建在宿主仓库跑（需要 xgenshin-ts 的编译器）：
  `cd E:/h/genshin-ts && node bin/gsts.mjs -c tests/qax_bgm/gsts.config.ts --noinject`
  → `.scratch/qax-bgm/dist/graph.gia`
- 注入到候选 .gil：`node_modules/.bin/tsx tests/qax_server_signal/tools/inject-candidate.mts --gil <候选> --gia <dist/graph.gia> --target 1073741825 --out <输出>`
- 写活图前先备份；写完把 Temp 副本一起覆盖（编辑器读 Temp）。
- 宿主仓库的 `tests/qax_bgm/` 与这里的两个文件是同一份内容（宿主仓未提交，以免混进别人的工作树）。

## 契约

| 项 | 值 |
| --- | --- |
| 信号 | `qax_bgm(index:int, duration:float)` |
| 597 参数 | 目标玩家 = Player 列表第 0 个（单人正确）；index = **bgm 资产 id**；开始 0；结束 = duration；音量 100；循环 false；间隔 1；速度 1；无淡入淡出 |
| 其它分支 | whenEntityIsCreated → qax_pong(1111)；qax_ping → qax_pong(value+1)（不动） |

已知缺陷：要用"发信号的玩家"当目标时，编译器报 `ordinary data edge pin missing: 12.2->14.0`（监听信号的来源实体输出没被映射）。

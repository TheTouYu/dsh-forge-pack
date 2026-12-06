# 从零做一个千星游戏（game）

> 来源：宿主技能 `game-from-scratch`（`.agents/skills/game-from-scratch/SKILL.md` @ 93957ae5）吸收；
> 套件侧：`qianxing/plan.mjs`（阶段顺序）、`qianxing/apply.mjs`（执行）、`docs/QIANXING.md`、`docs/QIANXING-ASSEMBLY.md`。

## 何时用

- 用户说「从零做一个千星游戏 / 做个 demo / 把这个玩法做成完整示例 / 新做一张图」。
- 接手半成品工程，要判断「还差什么才算做完」。
- 新人第一次接触本套件：先读本篇建立阶段概念，再按需读专属参考。

## 输入（缺一项就先问，不要猜）

1. 一句话玩法 + 3–5 分钟可玩循环（开局 → 进行 → 胜负 → 结算 → 重开）。
2. 输入机制：实体选项卡 / UI 控件 / 按键 / 交互触发器（决定第 4 阶段的组件前置）。
3. 地图：**本项目必须自己 `maps:create`**，记下 mapId；禁止写别人的地图（只读可以）。
4. 宿主：`node bin/forge.mjs qianxing host detect --json` 的 `found/built`。缺宿主时只能做到「计划 + 工程源码 + 手册」。

## 开工前先确认（真实事故 FN-011/022/036/037）

1. **先接入再游戏**：套件 A6 门禁未全绿、没有 `forge qianxing build` 产物，不写游戏代码（FN-011）。
2. **写自己的地图**：新项目先 `maps:create`；生产图只读；apply 前核对 mapId（FN-022）。
3. **先查技能/事故库**：遇到 UI/全屏/音频症状先看本技能与 [field notes](../../../docs/QIANXING-FIELD-NOTES.md)，不重新发明（FN-037）。
4. **改通用能力，不写一次性脚本**：同类问题第二次出现，先改技能/模板/测试（FN-036）。

## 阶段表（套件口径）

| 阶段 | 做什么 | 套件命令 | 门禁（少一条都不算过） |
| --- | --- | --- | --- |
| 0 规划 | 玩法/输入/能力映射，写 CONTEXT + 关键决策 | `forge qianxing scaffold <game-dir> --write`；`validate` | spec 的 TODO 全部可列举；blueprint 两次构建 byte-identical |
| 1 地图骨架 | 建自己的图 + 骨架 + 占位图 | `plan` 的 `map` 阶段；宿主 `maps:create/init/resync` | 输出含 `temp=`；`inspect` 0 definition/instance/entity；root 4/8/27 在位 |
| 2 元件建模 | 静态模型/元件/实体闭包 | `plan` 的 `world` 阶段；宿主 `assets:static-assemblies` / `assets:entities import` | `inspect` 闭包 complete + `export` 两层 Transform |
| 3 资产写回 | 变量/信号/成就/脚本登记 | `plan` 的 `resources` 阶段；`apply` | 每条写回后有 `list/inspect` 回读；Save 与 Temp 同 SHA |
| 4 输入机制 | tabBar/选项区域/挂载前置 | `plan` 的 `ui` / `mount` 阶段 + 宿主组件写入 | 编辑器里选项可见、能点、能触发 |
| 5 节点图逻辑 | DSL 写图 + 真实图核对 | `build` 产 `nodegraph/*.dsl.md`；宿主编译；`gil-read` 篇 | `gameNodeCount <= 2000`；复合 0 悬空 |
| 6 编译注入 | 编译 → 注入 → 回读 | `plan` 的 `compile/inject` 阶段；`apply` | 图名变 `_GSTS_<gia>`；注入后回读结构一致 |
| 7 日志验证 | 真机试玩 → 日志 → 行为断言 | `verify` 阶段 + `playtest` 篇 | 日志 `boot` / `module ok` / 至少一条行为断言 + 截图 |
| 8 沉淀收尾 | PROGRESS/ADR/债务/提交 | `docs.md` 篇 + 游戏仓库 Lab OS | 结论落盘；下一位只读文件能接手 |

> 阶段 2/3 会因用户视觉反馈循环多次；阶段 4–7 相互依赖（输入 → 图 → 注入 → 日志），常需一起迭代。

## 每阶段执行要点

### 0 规划（不写代码）

- 先回答三个问题：玩法是什么 / 输入用什么机制 / 现有节点能力够不够。
- 设计意图必须留档（ADR 或 CONTEXT）：模型造型、坐标系约定、胜负语义都要写，防止「设计丢了靠翻历史」。
- 套件落点：`scaffold` 生成的 `qianxing/spec.json` 是**推断 + TODO**，不是最终设计；补全后再 `build`。

### 1 地图骨架

```bash
node <hostRoot>/bin/gsts.mjs maps:create --name "<游戏名>"
node <hostRoot>/bin/gsts.mjs maps:init --map-id <id> --write   # 新骨架先补全 36 个 root
node <hostRoot>/bin/gsts.mjs assets:node-graphs create --gil <map.gil> --name "<图名>" --write
node <hostRoot>/bin/gsts.mjs maps:resync --map-id <id>          # 编辑器列表看不到就重跑
```

- `maps:create` 只建空骨架，**没有可注入的节点图**；直接注入会报 `target NodeGraph not found`。
- 写地图前先过所有权门：宿主 `scripts/assert-map-owner.mjs --map-id <id>`（exit 1 = 不许写）。
- 验收：`maps` 可见 + Temp 双写 + `assets:terrain list` 不报错（骨架全）。

### 2 元件建模

- 路由到 `blueprint.md`（静态模型）与 `gil-ops.md`（写回安全门）。
- 复杂模型默认「空模型自定义元件 + 装饰物闭包 + 一个场景实例」，不要拆成一堆 root5 实体。
- 多元件必须按成品布局摆开（不是全堆原点）：页面布局是用户核验第一对象，也是逻辑坐标来源。

### 3 资产写回

- 固定顺序：锁源 SHA → 候选 → 独立回读 → 展示安全门 → 备份写回 → 写后回读 + Temp 同步。
- 通用安全流程以 `gil-ops.md` 为唯一权威，本篇不重复。
- 判据：`rootPresenceStable` 为真，差异只有新增；既有记录消失/替换一律停下。

### 4 输入机制（最容易「做了但点不动」）

- 实体选项卡三件套：`tabBar` 组件写回 + 图挂到该实体 + DSL 收到 `whenTabIsSelected`。缺一件 = 选项不显示或点不动。
- 组件不会自动补：重建元件时 `structureFile` 漏 `components` → 实体继承时组件丢失 → 运动器/选项失效。
- 验收：`assets:mounts list` 出现 entity 行，且编辑器目视选项可见、能触发（只看挂载不算过）。

### 5 节点图逻辑

- 写图用 `nodegraph.md`（DSL）；读/改真实图用 `gil-read.md`。
- 预算：单图 `gameNodeCount <= 2000`；超限拆图 + 信号/变量跨图，拆复合不降负载。
- 治理：每层 5–7 节点，超了就复合化；变量设置类节点不能出现空变量名。

### 6 编译注入

- 顺序不可颠倒：**信号注册 → 玩法图注入 → 实体 import → 挂载 attach → 重载编辑器并保存 → 游戏**。
- 编译配置与注入配置分开（`gsts.compile.config.ts` vs `gsts.config.ts`），注入前才加 inject 段。
- 注入后必跑复合残留检查（带 `--incoming`）；「0 悬空」不等于游戏能加载。

### 7 日志验证

- 日志 `boot` / `module ok` / 行为断言必须都在；「能进游戏」不等于「玩法对」。
- Lua 的 `print` 在 `.gia` 记录 `f23`，服务端节点图 print 在 `f22`；`text` 没有不等于 Lua 没跑。
- 游戏拒载可能**完全没有新日志**：改走三版本差分 + 字节对照。

### 8 沉淀

- 每轮写 PROGRESS（状态表 + 变更 + 待闭合规则）；新规则进知识文档/ADR。
- 本轮结论落盘后，下一次会话只读文件即可接手（不靠聊天记忆）。

## 验收断言（可自跑）

```bash
node bin/forge.mjs qianxing validate <game-dir> --gate          # 退出码 0 才算过
node scripts/qianxing-l0.mjs --host <hostRoot>                  # 只读冒烟（host-only）
node scripts/qianxing-l1.mjs --host <hostRoot>                  # 临时图写盘回归（host-only）
node --test test/qianxing-pipeline.test.js test/qianxing-blueprint.test.js
node scripts/check.mjs && node bin/forge.mjs check
```

「生产可用」最低五条：资源可回读、玩法闭环、服务端权威、注入可复现、真机可自证。

## 宿主不可用时怎么办

| 阶段 | 本地可做 | 必须宿主 | 报什么 |
| --- | --- | --- | --- |
| 0 | `scaffold/build/validate` | — | 无 |
| 1–3 | `plan`（只读、确定性） | `maps:*` / `assets:*` 写回 | `MAP_ID_REQUIRED`、`HOST_INJECT_REQUIRED` |
| 4–6 | 计划、手册、DSL 规格 | 组件写回、编译、注入、挂载 | `GRAPH_HOST_REQUIRED`、`GRAPH_NOT_FOUND`、`ENTITY_NOT_BOUND` |
| 7 | — | 试玩、日志、截图 | `apply` 的 verify 阶段标 skip；报告写「真机未验」 |

缺宿主时 **不要**伪造「已通过」：`host detect` 的 `found:false` 与 `build` 的 `reason=host-not-found` 就是报告依据。

## 已知限制

- 注入（injectProject）需要 Windows/WSL + 游戏安装目录；本机未验收，结构化降级。
- 客户端控件属性面只覆盖 create + 部分 update；四态/行列/动效资源等仍要编辑器手工步骤。
- 生成物必须真实导入/挂载验收；失败降级为手册指引，不代表产物正确。

## 来源

- 宿主：`game-from-scratch/SKILL.md`（阶段 0–9、能力面 × 技能加载表、生产可用十条）@ 93957ae5。
- 套件：`docs/QIANXING.md`（分工与命令）、`docs/QIANXING-ASSEMBLY.md`（阶段顺序）、`qianxing/plan.mjs`（`STAGE_ORDER`）。
- 阶段门细节：宿主 `lua-2d-ui-game-build/references/00-gates.md`（本套件摘要见 `lua-ui.md`）。

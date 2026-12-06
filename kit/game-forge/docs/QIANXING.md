# QIANXING · 千星奇域特供适配层（GameForge → 千星沙箱）

> 一句话：**把 GameForge 的通用游戏设计编译成千星奇域可落地形态**——服务端逻辑/地图/节点图交给
> [xgenshin-ts](https://github.com/TheTouYu/genshin-ts) 编译注入；7.1 新客户端控件（11 类）+ 客户端 Lua
> 由本模块补齐（宿主当前缺口）；最终产出可导入资产、可粘贴脚本、控件索引映射、构建手册与校验报告。

- 状态：v0.8.0（2026-12-06，单干线 feat/qianxing-suite）。本文是模块总览；§8 的 v0.1/318 等是 2026-12-04 初版记录，当前门禁与命令以 [QIANXING-SUITE.md](QIANXING-SUITE.md)、[HANDOFF](../HANDOFF.md) 为准。
- 决策：[ADR-0003](../project/decisions/ADR-0003-qianxing-adapter.md)
- 章程与写域：[`qianxing/README.md`](../qianxing/README.md)
- 蓝图契约：[`contracts/qianxing-blueprint.schema.json`](../contracts/qianxing-blueprint.schema.json)

## 1. 为什么需要这一层

| 维度 | 通用 GameForge | 千星奇域 |
| --- | --- | --- |
| 运行时 | 浏览器 Canvas 2D / Node 无头 | 原神内置千星沙箱（3D；服务端节点图 + 客户端图 + 客户端 Lua） |
| 逻辑 | JS 场景代码 | 节点图（多挂载类型）+ 7.1 客户端脚本（Lua 5.3） |
| 界面 | Canvas HUD / DOM | 服务器界面控件（布局/悬浮页/素材组）+ 7.1 客户端控件（11 类） |
| 战斗 | 自研实体/武器/敌人 | 单位/角色/造物/物件/关卡 + 组件 + 能力单元/单位状态/技能 |
| 交付 | 静态站点 | .gia/.gil 资产 + 编辑器内配置 + 发布 |

"转换"不是运行时代码转译，而是 **设计编译**：把 GF 的数据/内容/玩法/UI 变成千星工程文件 + 手册。

## 2. 宿主分工（不重造轮子）

```text
GameForge 游戏 (src/content/*.js, HUD, 关卡, 资产)
        │
        ▼
qianxing/adapt/scaffold ──► qianxing/spec.json（推断 + TODO，可人工补全）
        │
        ▼
qianxing/adapt/convert ──► blueprint（唯一事实来源，契约 v0.1）
        │
        ├─► qianxing/generate/project  ──► xgenshin-ts 工程（gsts.config.ts + src/*.ts）
        │        └─ qianxing/host/xgenshin ──► 宿主 CLI 编译/注入 ──► .gia/.gil（地图/节点图/资产）
        │
        ├─► qianxing/generate/clientui ──► client-ui/controls.json + mapping.md（11 类客户端控件/索引 id）
        ├─► qianxing/generate/lua      ──► lua/*.lua（官方客户端 API：生命周期/补间/序列/输入/信号桥）
        ├─► qianxing/generate/tables   ──► data/*.csv（能力单元/单位状态/技能/道具/多语言）
        ├─► qianxing/generate/manual   ──► build-manual.md（分阶段编辑器操作 + 验证点）
        └─► qianxing/generate/asset-plan ──► assets/asset-plan.json（2D→千星资产需求）
```

宿主（xgenshin-ts）负责：.gia/.gil 编解码、地图创建写回、节点图编译注入、assets:* CLI、服务器控件体系。
本模块负责：适配 spec/蓝图、客户端控件树与 Lua 生成、缺口矩阵与校验、构建手册、示例。

## 3. 命令

```bash
# 探测宿主（xgenshin-ts 位置/构建状态/CLI 命令面/客户端控件支持矩阵）
node bin/forge.mjs qianxing host detect [--host /root/workspace/xgenshin-ts]

# 1) 生成适配 spec（推断结果 + TODO）
node bin/forge.mjs qianxing scaffold <game-dir> [--write]

# 2) 人工补全 <game-dir>/qianxing/spec.json

# 3) 编译出千星工程包
node bin/forge.mjs qianxing build <game-dir> [--out qianxing/out] [--host <dir>] [--compile]

# 4) 校验（schema/能力/限制/产物/宿主一致性）
node bin/forge.mjs qianxing validate <game-dir> [--gate]

# 图元拟合 → 客户端容器节点图片控件模板（GIA/Lua/JSON/预览）
node bin/forge.mjs qianxing shapefit fit --input icon.png --count 40 --size 256

# 千星资源目录 → 选型清单 → 生成器引用（需先 miliastra_assets sync）
node bin/forge.mjs qianxing assets status
node bin/forge.mjs qianxing assets search --query "按钮 点击" --kind sound
node bin/forge.mjs qianxing assets pick --selection <file> --id sound:50884 --slot ui.click --rationale "描述：短促清脆点击"
node bin/forge.mjs qianxing build <game-dir> --assets <selection.json>
```

## 4. 产物

```text
<game-dir>/qianxing/out/
  blueprint.json          适配蓝图（唯一事实来源）
  report.json             覆盖/限制/风险/待办
  build-manual.md         编辑器内构建手册（分阶段 + 验证点）
  host-project/           xgenshin-ts 工程（gsts.config.ts + src/*.ts + 资源清单）
  host-report.json        宿主探测/命令面/11 类客户端控件支持矩阵（缺口报告）
  client-ui/controls.json 客户端控件树（Surface/父子/索引 id）
  client-ui/mapping.md    控件解析（FD-0001）↔ Lua 引用 ↔ 挂载步骤
  lua/*.lua               客户端脚本（官方 API）
  nodegraph/*.dsl.md      节点图逻辑规格（人读、可 diff）
  data/*.csv              能力单元/单位状态/技能/道具/多语言
  assets/asset-plan.json  资产适配计划
  assets/asset-refs.*     资源选型引用（传 --assets <selection.json> 时：json/lua/md）
```

## 5. 知识库（防 API 幻觉，每条带官方 doc 来源）

| 文件 | 内容 | 文档 |
| --- | --- | --- |
| `qianxing/knowledge/capabilities.json` | 模式/实体/组件/战斗/外围/工作流 | [QIANXING-CAPABILITIES.md](QIANXING-CAPABILITIES.md) |
| `qianxing/knowledge/limits.json` | 玩家数/实体/UI/负载/风险检查/编辑范围 | [QIANXING-LIMITS.md](QIANXING-LIMITS.md) |
| `qianxing/knowledge/nodes.json` | 节点目录（端/类别/标识符/引脚） | [QIANXING-NODEGRAPH.md](QIANXING-NODEGRAPH.md) |
| `qianxing/knowledge/client-api.json` | 7.1 客户端控件 + Lua API + 补间/序列/事件 | [QIANXING-CLIENT-API.md](QIANXING-CLIENT-API.md) |
| `qianxing/knowledge/ui-controls.json` | 11 类客户端控件 + 服务器控件体系对照 | 同上 |
| `qianxing/knowledge/host-capabilities.json` | 宿主命令面 + 11 类控件支持矩阵 | [QIANXING-HOST.md](QIANXING-HOST.md) |
| `qianxing/knowledge/sources.json` | 官方 URL + 语料快照 + 宿主 commit（可追溯） | 本文件 §7 |

官方入口：`mh29wpicgvh0`（综合指南读前须知）· `mhtakr07vej4`（客户端控件 API）。
来源 URL 模板：`https://act.mihoyo.com/ys/ugc/tutorial/detail/<docId>`。

## 6. 契约与质量门

- 装配层设计（v0.7 起）：[QIANXING-ASSEMBLY.md](QIANXING-ASSEMBLY.md) —— 蓝图 v0.2 四段（world/resources/wiring/scripts）+ plan/apply + 官方 API Lua 运行时；决策 [ADR-0004](../project/decisions/ADR-0004-assembly-and-lua-runtime.md)。

- 蓝图契约：`contracts/qianxing-blueprint.schema.json`；字段说明见 [QIANXING-CONTRACT.md](QIANXING-CONTRACT.md)。
- 校验：结构 + 能力存在性 + 引用可解析 + 限制阈值 + 客户端控件合法性 + 宿主产物一致性。
- 覆盖评分：supported=1 / approximated=0.6 / unsupported=0，阈值与缺口进 report.json。
- 生成物需要**真实编辑器导入/挂载验收**（.gia 导入、客户端脚本映射、控件索引 id 核对）；失败降级为手册指引。
- 不承诺像素资产自动转 3D 模型。

## 7. 来源与许可

- 官方文档：以 docId 为锚，不复制原文。
- 文档语料镜像：Miliastra-knowledge（社区，commit 记录在 `qianxing/knowledge/sources.json`）。
- 宿主工具链：TheTouYu/genshin-ts（fork of josStorer/genshin-ts，MIT）；本模块通过子进程调用，不内嵌。
- 客户端 API 转写参考：xgenshin-ts `research/千星知识图谱/learn-lua71/`（只作研究对照，正式产物以官方文档为准）。

## 8. 当前状态与验证证据（2026-12-04）

- 状态（2026-12-04 初版记录）：v0.1 已交付于分支 feat/qianxing（game-forge v0.6.0）。当时 `npm test` 318/317 pass；当前 v0.8.0 读数见 HANDOFF。
- 真实宿主：xgenshin-ts master@065966a4 已真实构建（gsts.js 88879B），`forge qianxing build --compile` 产出 `host-project/dist/src/{index.gs.ts,game.gs.ts}`，`validate --gate` 通过；injectProject 需 Windows/WSL+游戏安装（本机结构化降级）。
- 示例：`examples/qianxing/demo`（像素守塔人，34 产物：2 面板/14 客户端控件/2 Lua/2 节点图/13 数据行/6 资产）。
- 详细证据：[experience/evidence/qianxing-real-host-compile-20261204.json](../experience/evidence/qianxing-real-host-compile-20261204.json)；宿主缺口矩阵：`qianxing/knowledge/host-capabilities.json`（5 设计缺口 + 7 版本缺口）。
- 图元拟合（2026-12-04，T-12）：`qianxing/shapefit` v0.1 落地——图片→基元→容器节点图片控件模板 GIA/Lua/JSON/预览；79 测试全绿；示例 icon-256（41 控件 PSNR 23.91）、poster-512（301 控件 28.75）；GIA 与第三方 codec oracle 语义等价。**2026-12-05 编辑器导入差分通过**：模板 GUID 1073742515，41/41 控件字段级一致、八判据 8/8，实例 2558 可生成（未入布局、真机渲染未验）；证据 [REPORT](../experience/evidence/2026-12-05-shapefit-import/REPORT.md)（见 [SHAPEFIT.md](SHAPEFIT.md) §8.4.1）。
- 资源目录（2026-12-05，T-13）：`qianxing/assets` v0.1 落地——目录 sync（5378 条：sound 1997/effect 3193/bgm 188）→ 搜索/预览 → 选型清单 → asset-refs.json/lua/md；11 测试全绿；示例选型 4 条；**运行时 id 映射未在编辑器/真机验证**（见 [QIANXING-ASSETS.md](QIANXING-ASSETS.md) §5）。
- 人工验收待办：.gia 导入编辑器、客户端脚本映射、控件索引 id 回填（产物 report.todos 列出；
  宿主 `assets:scripts variables set --var <indexKey>=<prefabIndex>` 可批量写，单变量与编辑器逐字节一致）。

## 9. 节点图挂载口径（v0.3，2026-12-04 定）

> 触发：用户试玩 1073741850 零日志。根因不是注入失败，而是图 1073741825 在 `assets:mounts list` 里
> 落在 `graphs not mounted anywhere`——**注入 ≠ 生效**。知识库：`qianxing/knowledge/graph-mounts.json`；
> 决策：`project/decisions/ADR-0005-graph-mounts.md`。

六条硬口径：

1. **图必须挂宿主**：服务端实体图只有挂 `kind=entity`（root5 场景实体实例）才会执行；def 层只改元件模板。
   编辑器挂元件是 root4+root5 双写；CLI `--def` 只写 root4/root8，**单独 --def 恒不执行**。
2. **宿主由事件决定**：全局流程/监听信号/玩家退出→关卡实体 `1094713345`；UI 控件组事件→玩家模板 def
   `1086324737` + 玩家实体九副本 `1086324737..745`（缺一收不到）；定时器→目标实体；选项卡→带组件的实体；
   技能节点调用→施放者角色实体 `1090519041`；技能图/单位状态图→配置绑定，不挂实体。
3. **多图 = 单一职责 + 信号/黑板**：参考足球 v5 的 logic/input/render/dribble 四图（合并会 7448 节点拒载）；
   跨图只经信号与实体自定义变量通信。单实体 ≤10 图、运行时 ≤700 图、单图加权预算 ≤2000（原始 ≤3000）。
4. **客户端图零实体挂载**：20002/20008/20010 走技能配置 `body-f5`/`event-track-f4`/`body-78-f4`；
   蓝图里给客户端图写 `host.kind=entity` 直接校验报错。
5. **计划器必须产出挂载步骤**：plan 新增 `mount` 阶段（inject 之后、verify 之前）。缺宿主/实体 id/图 id
   分别 `GRAPH_HOST_REQUIRED` / `ENTITY_NOT_BOUND` / `GRAPH_ID_REQUIRED` 阻断；`layer=def` 需显式
   `acknowledgeNonExecuting`，否则 `DEF_LAYER_NOT_EXECUTED`。
6. **验收判据不是"图注进去了"**：`verify.mountCoverage` 解析 `assets:mounts list` 文本，要求每张服务端图
   出现在至少一个 `kind=entity` 行。**def-only 不会出现在 not-mounted 段**，只看未挂载段会漏判。

真实对照（只读，2026-12-04）：

| 地图 | 图 | 实挂 | 说明 |
| --- | --- | --- | --- |
| 1073741850 GSTS三件套验收 | 1 | 1 | `_GSTS_game`（Entity Created → Print "boot"）原先未挂 → 用户零日志；2026-12-04 15:45 已补挂关卡实体 1094713345（backup/回读见 evidence） |
| 1073741827 提瓦特足球v3 | 12 | 4（3 entity + 2 def 双写） | 其余 8 张走技能/状态配置或实验图；玩家九副本当前 graphs=(none) |

自证命令（只读）：

```bash
node E:/h/genshin-ts/bin/gsts.mjs assets:mounts list --gil "<map.gil>"
node E:/h/genshin-ts/bin/gsts.mjs assets:mounts list --gil "<map.gil>" --graph <gid>
```

## 10. 相关文档

- [QIANXING-CAPABILITIES.md](QIANXING-CAPABILITIES.md) — 千星能做什么/不能做什么
- [QIANXING-LIMITS.md](QIANXING-LIMITS.md) — 适配必须避开的限制
- [QIANXING-NODEGRAPH.md](QIANXING-NODEGRAPH.md) — 节点图类型/变量/常见模式
- [QIANXING-CLIENT-API.md](QIANXING-CLIENT-API.md) — 7.1 客户端控件与 Lua 生成器指引
- [QIANXING-HOST.md](QIANXING-HOST.md) — xgenshin-ts 集成契约
- [QIANXING-CONTRACT.md](QIANXING-CONTRACT.md) — 蓝图契约
- [QIANXING-GUIDE.md](QIANXING-GUIDE.md) — 从 GF 游戏到千星工程的用户手册
- [QIANXING-ASSEMBLY.md](QIANXING-ASSEMBLY.md) — 装配计划/执行（plan/apply、挂载口径、证据目录）
- [QIANXING-LUA.md](QIANXING-LUA.md) — 客户端 Lua 薄运行时（QAX 八模块/FD-0001/脚本变量）
- [QIANXING-API-TEST.md](QIANXING-API-TEST.md) — 客户端 API 成员级测试矩阵（模拟器/真机双闸）
- [SHAPEFIT.md](SHAPEFIT.md) — 图元拟合 → 客户端容器节点图片控件模板（GIA/Lua/预览 + 导入差分）
- [QIANXING-ASSETS.md](QIANXING-ASSETS.md) — 千星资源目录：同步/搜索/选型清单/生成器引用

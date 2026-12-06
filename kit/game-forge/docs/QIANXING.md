# QIANXING · 千星奇域特供适配层（GameForge → 千星沙箱）

> 一句话：**把 GameForge 的通用游戏设计编译成千星奇域可落地形态**——服务端逻辑/地图/节点图交给
> [xgenshin-ts](https://github.com/TheTouYu/genshin-ts) 编译注入；7.1 新客户端控件（11 类）+ 客户端 Lua
> 由本模块补齐（宿主当前缺口）；最终产出可导入资产、可粘贴脚本、控件索引映射、构建手册与校验报告。

- 状态：v0.1（2026-12-04，分支 feat/qianxing）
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
  client-ui/mapping.md    控件索引 id ↔ Lua 引用 ↔ 挂载步骤
  lua/*.lua               客户端脚本（官方 API）
  nodegraph/*.dsl.md      节点图逻辑规格（人读、可 diff）
  data/*.csv              能力单元/单位状态/技能/道具/多语言
  assets/asset-plan.json  资产适配计划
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

- 状态：v0.1 已交付于分支 feat/qianxing（game-forge v0.6.0）。`npm test` 318/317 pass 0 fail 1 skip；`npm run check` 绿。
- 真实宿主：xgenshin-ts master@065966a4 已真实构建（gsts.js 88879B），`forge qianxing build --compile` 产出 `host-project/dist/src/{index.gs.ts,game.gs.ts}`，`validate --gate` 通过；injectProject 需 Windows/WSL+游戏安装（本机结构化降级）。
- 示例：`examples/qianxing/demo`（像素守塔人，34 产物：2 面板/14 客户端控件/2 Lua/2 节点图/13 数据行/6 资产）。
- 详细证据：[experience/evidence/qianxing-real-host-compile-20261204.json](../experience/evidence/qianxing-real-host-compile-20261204.json)；宿主缺口矩阵：`qianxing/knowledge/host-capabilities.json`（5 设计缺口 + 7 版本缺口）。
- 人工验收待办：.gia 导入编辑器、客户端脚本映射、控件索引 id 回填（产物 report.todos 列出）。

## 9. 相关文档

- [QIANXING-CAPABILITIES.md](QIANXING-CAPABILITIES.md) — 千星能做什么/不能做什么
- [QIANXING-LIMITS.md](QIANXING-LIMITS.md) — 适配必须避开的限制
- [QIANXING-NODEGRAPH.md](QIANXING-NODEGRAPH.md) — 节点图类型/变量/常见模式
- [QIANXING-CLIENT-API.md](QIANXING-CLIENT-API.md) — 7.1 客户端控件与 Lua 生成器指引
- [QIANXING-HOST.md](QIANXING-HOST.md) — xgenshin-ts 集成契约
- [QIANXING-CONTRACT.md](QIANXING-CONTRACT.md) — 蓝图契约
- [QIANXING-GUIDE.md](QIANXING-GUIDE.md) — 从 GF 游戏到千星工程的用户手册

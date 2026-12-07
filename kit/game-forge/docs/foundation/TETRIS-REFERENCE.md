# 参考作品：tetris-win11（方块大战）— 感知基线与生产形态参考

> 起因：2026-12-07 用户质疑 L0 截图「这么粗糙，tetris 一星期前的作品都比它好得多，而且真机和模拟器都能跑、导入也 OK，到底是什么问题？」。
> 结论：**适配器不是瓶颈**（同一适配器渲染 tetris 得 329 nodes / 183KB PNG），差距在「生产形态」——客户端模板 + Lua 运行时实例化 + 美术/控件密度 + 真机部署配方。本文件把参考作品固化为 L2 的参考差分基线与配方来源（[ADR-0015](../../project/decisions/ADR-0015-reference-differential.md)）。

## 1. 参考作品事实（只读，禁改）

| 项 | 值 |
| --- | --- |
| 工程 | `E:/h/tetris-win11`（与 `E:/h/genshin-ts/workspace/tetris` 同源；生产图 1073741834 只读） |
| 地图 | **1073741838**（tetris-win11 专属；本机当前存档里没有这张图，参考用的是它的 save 文件） |
| 存档 | `E:/h/genshin-ts/workspace/tetris/tetris.save.json`（1,461,739B · revision 209 · 名字「俄罗斯方块 v6.49 · 12-05 21:19 463ba089」） |
| 脚本 | 43 条脚本记录（`lua/main.lua` + 18 模块等） |
| 真机交付 | `E:/h/tetris-win11/device-package/tetris-整合包.gia`（314,719B）+ inject-*.lua；用户确认编辑器导入/真机运行 OK |
| 部署脚本 | `E:/h/tetris-win11/qxqy/deploy-map.mjs`（CLI 装配配方，下方 §4） |
| 出图/核验 | `E:/h/tetris-win11/qxqy/shots.mjs`、`verify-map.mjs`（12 条只读判据）、`docs/*.png` |

## 2. 我们用同一个适配器做的实验（2026-12-07 11:48）

- 命令（Lead 探针，产物 gitignored）：`copy tetris.save.json → openSimulator({workspacePath}) → loadSave → startPlay(pc-16-9) → playScreenshot/playGet`。
- 读数：**scene.nodes=329**（container 1 / image 309 / textbox 19）、客户端日志 **174** 条、PNG **1600×900 / 183,091B**、distinctColors **4,737**。
- 产物：`experience/foundation/reference/tetris-ref-render-pc.png`（参考渲染）、`ref-vs-demo-side-by-side.png`（左=tetris 右=我们 demo）。
- ⇒ **结论：模拟器适配器（qianxing/sim）能完整跑真实作品**，L0 截图的粗糙来自我们自己的 demo 产物，不是适配器。

## 3. 差距表：参考作品 vs 我们当前生成物

| 维度 | tetris-win11（参考） | 我们的 demo（L0 夹具） | 差距原因 |
| --- | --- | --- | --- |
| 场景节点 | 329（309 image） | 8（1 image） | tetris 用**客户端模板 + Lua 运行时实例化**（模板树只有 cell/hit/settle/stext，运行时实例化出 309 个控件）；我们的产物是静态 14 控件布局，无实例化逻辑 |
| 脚本 | 43 条 | 2 条 | 参考有完整游戏逻辑/多屏/输入/音频/结算；我们只生成 HUD 骨架 |
| 颜色/视觉 | 4,737 色、渐变/圆角/图标 | 920 色，白块占位 | 参考 UI 用 image 控件 + 颜色/图形拼形 + 真实标题图；我们生成的 image 只有 imageId 100001 占位 |
| 真机 | GUI 导入整合包 + CLI 装配已验证 | 未导入过 | 我们的 L2（which=70/f503）+ L3（资产运行时 id）还没做 |
| 部署 | deploy-map.mjs 一条命令幂等部署（signals/成就/变量/容器/模板/脚本/挂载/节点图/Temp） | 无（L2 才做） | 我们此前把「GIA import 不支持」误判成整条 UI 链路堵死 |

## 4. 关键纠偏：两条路要分清

| 路径 | 状态 | 用途 |
| --- | --- | --- |
| **GIA 导入**（`gsts sim:import --apply`） | ❌ CLI 未实现：对 tetris 自己的 `tetris-整合包.gia` 也 12 nodes / 20 scripts **全 UNSUPPORTED**（「客户端控件模板创建」「服务端控件组成对创建」缺实现）；**编辑器 GUI 导入可用**（用户已确认） | 真机/编辑器交付件；我们只需**生产** GIA，不指望 CLI 导入 |
| **CLI 装配配方**（assets:ui / assets:scripts / assets:mounts / node-graphs） | ✅ tetris 的 deploy-map.mjs 实测可用并已上真机 | L2 装配链必须复刻这条（tf. §5），不要再走 `assets:ui create --on container:<id>` 的死路 |
| **直写 .gil**（shapefit import.mjs，2026-12-05 lua 会话实测） | ✅ 模板+实例直接写 .gil，不经 sim:import；401 控件模板/实例 deepEqual；真机图元交互/按钮/标签验证 | L2 与 tetris 配方并列的另一条装配路径；详见 [PATH-MATRIX](./PATH-MATRIX.md) 与 [LUA-SESSION-PATH](../../experience/foundation/reference/LUA-SESSION-PATH.md) |

> 复盘：D37/P0 的结论（「client-container 缺 f503、追加语义不成立、which=70 模板创建未实现」）只对「GIA import 路径」和「create 后直接 --on container 追加」成立；**tetris 的配方是 create client-container → container instantiate --system-donor → 在模板节点下 create 原型 → template clone --top-level**，这条路是通的。

## 5. tetris 部署配方（L2 复刻清单；源自 deploy-map.mjs，2026-12-07 摘录）

1. 项目配置：每图生成 `gsts.<mapId>.ts`（inject.mapId 指向目标图）。
2. 信号：`assets:signals inspect/register --name ... --param name:type ... --write`。
3. 关卡变量：`assets:level-variables list/create --name --type int --value 0 --write`。
4. 成就：`assets:achievements apply --spec achievements.spec.json --write`。
5. 容器（布局实例）：
   - `assets:ui container discover` 解析 `template=<id> node=<id> children=<n>` 与 instance 行；
   - 无实例 → `assets:ui create --type client-container --on layout:默认布局 --write --yes`；
   - **补 ClientUI 层级根**：`assets:ui container instantiate --container <tplId> --layout 1073741825 --system-donor <编辑器保存过的 .gil> --write --yes`（缺 87/88 根时编辑器会丢弃/重编号整棵客户端子树——2026-10-29 事故；幂等可每次跑）；
   - 空布局实例节点会被编辑器剪掉 → 必须放 1×1 @ -2000,-2000 的 `gsts_anchor` 占位（`assets:ui create --type client-textbox --on container:<live.node>`，create 对 client-image 会回落默认几何，需再 `assets:ui update` 一次）。
6. 原型 + 模板：在 `container:<tplNode>` 下 create 原型控件（cell/stext/hit：textbox/textwindow/image…）→ 对每个原型 `assets:ui template clone <src> --id <nextId> --name <name> --top-level --write --yes`（必须显式 --id，否则坏模板 id=0）。
7. 脚本：`assets:scripts list` 查已有 name → `register/update --name <n> --path lua/<n>.lua --source-file <file> --write`；main 源码里 template id 占位（`cell = cand(<num>, ...)`）必须替换成本图真实模板 id。
8. 挂载：`assets:scripts mounts` 查 → 旧 host unmount → `assets:scripts mount --host <布局实例 node> --script <mainGuid> --write`。
9. 节点图：编译 `src/game.ts` → `[ok] injected`；`assets:mounts list` 判据必须是「实体行 kind=entity 的 graphs= 包含 graphId」且不在 "graphs not mounted anywhere" 段；缺则 `assets:mounts attach <entity> --graph <id> --write`。
10. Temp 同步：UI/level-variables 没有 --map-id 通道 → 手动 `copy Save gil → Temp/<id>.gil`。
11. 验收：`verify-map.mjs --map-id` 出 12 条只读判据；渲染/触屏必须真机截图/日志（`module ok <name>` ×19、`tetris boot ok`）。

## 6. L2 参考差分出口（新增，替代「只看可读」的弱门禁）

- **结构**：客户端模板 ≥3（cell/stext/hit 形态）+ 原型字段回读一致 + `assets:scripts` register/mount 成对 + **运行时实例化后 scene nodes ≥ 参考的 50%（≈165）**；
- **渲染**：同一画布与参考渲染对比，**占位白块/无视觉控件 0 个**、textLayout.fits 全绿、distinctColors ≥ 参考的 50%（≈2,368）；与参考的像素 diff/PSNR 进 U3 证据；
- **交互**：点击/按键 → 客户端日志出现对应事件（参考基线：`input bind all actions=27` / `newgame` / `menu dim board`）；
- **用户差分 U3**：参考图 vs 我们生成图并排（工程侧给命令/差异清单，用户判断可接受度）；参考图：`experience/foundation/reference/tetris-ref-render-pc.png`，差分图：`ref-vs-demo-side-by-side.png`。
- **基线已固化为 tracked 脚本（2026-12-07）**：`node scripts/foundation/reference.mjs --record experience/foundation/reference` → 参考 329 nodes（309 image/19 text）· PNG 183,091B · 4,737 色 · 174 日志；生成物 demo 114,507B · 920 色；阈值 nodes≥165 / 色≥2,369 / 占位白块=0。L2 实现方只需补「生成物渲染 + 与基线 diff + 三档断言」。
- **L2 出口差分已脚本化并三档全绿（T-20261207-14，2026-12-07）**：`node scripts/foundation/l2-ref.mjs` 一条命令做「读基线 → 生成主体渲染 → 三档断言 → 并排差分 → 负例矩阵 → 证据」；阈值由基线读数算出（ceil×0.5）。实测：主体 `scene.nodes 203`（40 textbox + 161 image + 2 container）/ 4,333 色 / 纯白 0.0000% / fits 40/40 / PNG 312,320B；交互档靠规格原生 1 个光标热区 + 2 条绑定，注入后日志命中 `module=signal op=send name=l2_subject_click|l2_subject_key`。交叉口径：`.gil` 回读按**可创建子集**（textbox+image=201）对账，container 是脚手架、cursor 是声明式 sim-only（宿主 CLI 无创建入口）。口径见 [L2-CONTRACT §3.1/§3.2/§3.3/§4.1](./L2-CONTRACT.md)。

## 7. 复跑

```bash
# L2 参考差分三档（结构/渲染/交互 + 并排差分 + 负例 + 证据；一条命令）
node scripts/foundation/l2-ref.mjs --case all --record experience/foundation/l2
# 产物：qianxing/out/foundation-l2-ref/<ts>/（base/ negatives/ probe/ side-by-side.png evidence.json）
# 证据：experience/foundation/l2/（L2-REF-EVIDENCE.json + subject.png + side-by-side.png + L2-REF-RUN.json）
# 期望读数：主体 203 nodes / 4,333 色 / 纯白 0% / PNG 312,320B；阈值 nodes≥165 / 色≥2,369；负例 4/4 命中 code
# 单测（不依赖模拟器）：node --test test/foundation-l2-ref.test.js

# 参考渲染（只读；脚本把 tetris save 复制到 gitignored workspace 再 load，不写游戏存档目录）
node scripts/foundation/reference.mjs --record experience/foundation/reference
# 产物：qianxing/out/foundation-reference/<ts>/（reference-render.png/json + reference-vs-demo.png）
#       入库：experience/foundation/reference/tetris-ref-render-pc.png + ref-vs-demo-side-by-side.png + REFERENCE-RENDER.json
# 期望读数：329 nodes（309 image/19 text）· PNG 183,091B · 4,737 色 · 174 日志；L2 阈值 nodes≥165 / 色≥2,369
# GIA 导入能力复核（只读分析，不 --apply）
node E:/h/genshin-ts/bin/gsts.mjs -c E:/h/genshin-ts/gsts.config.ts sim:import \
  --gia "E:/h/tetris-win11/device-package/tetris-整合包.gia" \
  --gil "<任一地图 .gil>" --format json
```

## 8. 纪律

- tetris 工程/存档/地图**只读**，禁止写入或改其地图（1073741838 属 tetris 工程）。
- 参考渲染只作为证据进 `experience/foundation/reference/`，不把 tetris 源码/存档拷进本仓库（本轮只在 gitignored `qianxing/out/` 留副本）。
- 用户证据 U3 的「可接受度」由用户判断；工程侧只给差异事实与阈值。

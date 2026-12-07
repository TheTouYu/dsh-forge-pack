# L2 重做方案（ADR-0016 落地）：单一写者 + 派生模拟器 + 引擎侧判据

> 触发：2026-12-07 用户连续三次看图纠偏（L0 截图粗糙 / 201 控件叠一起 / 出屏+空文本+脚本没跑），并定口径：**L2 出口 = 引擎侧可读 + 真机日志；模拟器是缺真机反馈时的关键核验手段，必须与真机行为一致**。
> 相关：ADR-0016、L2-CONTRACT、D-029、D-027。

## 1. 为什么重做（一句话）

旧管线是**两个写者**：蓝图 →（适配器补 anchor/stretch）→ 模拟器存档；蓝图 →（host CLI 只写点名字段）→ `.gil`。适配器补的字段，`.gil` 一个都没写，于是模拟器永远好看、真机永远缺字段。ADR-0016 已定：**`.gil` 唯一真源，模拟器存档由它派生**。

## 2. 三个新件（本轮交付）

| 件 | 路径 | 职责 | 判据 |
| --- | --- | --- | --- |
| **字段读写层** | `qianxing/ui/gilfields.mjs` | 直读/直写 `.gil` 里单个控件的字段：`anchorMin/anchorMax/pivot/sizeDelta/anchoredPosition`、文本、`imageColor/assetId`、脚本挂载宿主 | 读出来的值能被 `assets:ui list --tree` 的 position/size 对上；写进去后回读一致（含 anchor——host 不暴露 anchor，所以必须自证） |
| **补丁 CLI** | `qianxing/ui/gilpatch.mjs` | `node gilpatch.mjs --gil <m> --map-id <id> --spec <json> [--write]`：按 id 批量写字段 + `maps:resync` + 回读报告 | 容器铺满（anchorMin 0,0 / anchorMax 1,1 / sizeDelta 0,0）；文本框有真实文本；图片有颜色/素材；**回读 0 缺字段** |
| **派生器** | `qianxing/sim/from-gil.mjs` | `.gil` → 模拟器存档（用 gilfields 读真实 commit 到的字段，不再从蓝图补全） | 派生产物渲染后：控件数 == 回读数；**删掉一个 anchor ⇒ 派生产物必须红**（证明不是照抄蓝图） |

## 3. 判据升级（L2-CONTRACT 增补）

| 档 | 旧 | 新 |
| --- | --- | --- |
| 结构 | 数量 + 名字 + 几何 | 数量 + 名字 + 几何 + **锚点/尺寸继承链**（父容器铺满、每个控件矩形可算出在画布内） |
| 渲染 | 模拟器 PNG 达标 | **由派生存档渲染**达标（派生源是 `.gil`） |
| 交互 | 模拟器注入日志 | **真机 f23 客户端 boot 行 + 模拟器注入两处都要** |
| 内容 | 无 | **文本非空且等于规格；图片有 `imageColor`/素材；无默认「文本」/白星星** |
| 新闸门 | — | `E_L2_ENGINE_FIELD_MISSING`（anchor/text/asset 缺一即红）、`E_L2_CLIENT_RUN_MISSING`（真机无 f23 即红）、`E_L2_DERIVE_DRIFT`（派生存档与 `.gil` 字段不一致即红） |

## 4. 已知硬边界（写清楚，不许再当"没实现"）

1. **host CLI 不暴露锚点**：`assets:ui.ts` 只有 `--position/--size/--text/--color/--asset/--font-size/--align`，没有 anchor/sizeDelta/anchoredPosition 的读写面。⇒ 容器铺满与"父子坐标链"只能直写 `.gil`（shapefit 已有 wire 编解码可复用）。
2. **`client-*` 控件文本/素材是否能被 `update` 写**：需实测；能写就走 CLI，不能写就 gilpatch 直写字段。
3. **客户端脚本执行依赖宿主容器"活动"**：本次真机日志只有 f22 无 f23，与容器缺几何/host 不活动高度相关；需要在修好锚点后复测，仍不敢就写 `E_L2_CLIENT_RUN_MISSING` 并作为已知缺口。
4. **默认图槽 1073741825 假绿**（D-025）与 **多账号 `--player-id`**（D-028）仍然生效。
5. **画布基准必须实测，不许假设**：2026-12-05 真机读数是 `canvas=3080×900`（超宽），编辑器 16:9 只是设计预览；我们主体按 1280×720 设计，在真机上会缩到中间一小块。⇒ 下一轮先用 `game:GetCanvasSize()` 打点取真实画布，再定设计坐标与缩放策略（或按 06-layout 的满幅三栏做自适应）。

## 4.5 资产复用清单（用户要求：一年积累的知识/脚本/技能/经验必须用上，不许每次靠用户重复讲）

| 资产 | 位置 | 本轮用到的规则 | 落到哪个判据 |
| --- | --- | --- | --- |
| 四条硬前提（2026-10-29 B 图事故 + 首存丢源码后固化） | `E:/h/genshin-ts/.agents/skills/lua-2d-ui-game-build/references/12-deploy.md` §9 | ①**两个容器节点都必须有子控件**（空节点被编辑器剪掉、f74 挂载消失，需 `gsts_anchor` 1×1 @ -2000,-2000）；②新建记录 ID ≥ 1073742500；③地图需 87/88 层级根；④脚本必须同时落外置 Lua | `E_L2_ENGINE_FIELD_MISSING`（模板/实例节点子控件数 ≥1）+ 既有 Lua 三同步 |
| 字段级比对纪律 | 同上 §9.1 | 「不能只比子树形状/数量，要按字段路径归一化 ID 后逐行比」 | `E_L2_DERIVE_DRIFT`（派生存档 vs .gil 字段逐项） |
| 布局/画布/满幅三栏 | `references/06-layout.md` | 画布以 `GetCanvasSize` 为准；内容按画布宽度分配；超宽屏底色用 `fillBackdrop`（每侧 H/8 出血） | 主体布局改按 1600×900 画布算 in-canvas |
| 控件六件套（形状+文字+键帽+热区+三态+音效） | `references/21-controls-factory.md` | 按钮不是一块色块：形状/文字/热区同级同坐标、三态色、点击音 | 主体按钮按六件套重写（质量档） |
| 文本规范（框高/对齐/文案宽度） | `references/04-text.md` | 框高 ≥ fontSize×1.45+4、valign Middle、宽度按最长文案 | 已有（FN-001 自检），扩展到 .gil 侧回读 |
| 真机诊断顺序 | `references/14-diagnosis.md` + `13-device.md` | 先确认"函数跑完了吗、被盖住了吗"，再看布局 | `E_L2_CLIENT_RUN_MISSING` 诊断指引 |
| 我们能跑通的参照地图 | 1073741852（2026-12-05 runtime-test） | 容器 1073742503 anchor(0,0)-(1,1)、真机 f23 有行 | device-run 的对照物 |

**纪律**：以后凡是"这条规则在技能库里写过"的问题，**先查技能库再写代码**；本轮已把该查的查了（教训：前三轮都没查）。

## 5. 执行顺序（宿主写盘串行）

1. `gilfields` + `gilpatch`（唯一写者），在临时图 `GF-F2-PATCH-<ts>` 上自证：写容器锚点 → 回读 → 子控件矩形换算 in-canvas=100% → 写文本/颜色 → 回读。
2. `from-gil` 用同一张图派生存档 → 渲染 → 与规格比对（数量/位置/文本/颜色）。
3. L2 编排器改成：host 装配 → gilpatch → from-gil → 渲染与三档断言 → 真机日志（f23）门禁。
4. 用户核验：编辑器看一张（控件在画布内、文字真实、图片有颜色）→ 试玩 → 我读 f23。

## 6. 交接口径

- 新会话第一句：**「读 HANDOFF.md、AGENTS.md、docs/foundation/L2-REDO-PLAN.md，从 §5 第 1 步继续」**。
- 只要「模拟器里对、真机里不对」，先按 ADR-0016 做**字段级差异表**（谁写了/谁没写/谁补全），再动代码。

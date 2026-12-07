# L2 运行时底座契约（Foundation L2 Contract）

> 版本：v1（2026-12-07）· 依据：ADR-0014 + ADR-0015 + [FOUNDATION-COMPLETION-PLAN](../FOUNDATION-COMPLETION-PLAN.md) §2 L2 + 任务卡 T-20261207-08 / T-20261207-09 / T-20261207-14 + [PATH-MATRIX](./PATH-MATRIX.md) + [TETRIS-REFERENCE](./TETRIS-REFERENCE.md)
> 前提：L0 绿 + L1 绿（已入库）。失败判据先写，先于实现冻结。
> 一句话：**同一份主体规格**产出两个产物（真机 `.gil` + 模拟器存档），两边都回读、都断言；参考差分三档（结构/渲染/交互）作为出口，不再用「截图能读」这种弱门禁。

## 1. 主体规格（单一真源）

| 项 | 值 |
| --- | --- |
| 规格模块 | `scripts/foundation/l2-subject.mjs`（导出 `buildL2Subject()` → `{ blueprint, expect }`，纯函数、确定性、无 IO） |
| 主体名 | `L2-SUBJECT · 基础建设验收台`（面板 1 个 + 控件网格，**不含任何游戏内容**；象棋/玩法在 §6 全绿后才写） |
| 产物 A（真机） | 临时图 `GF-F2-<ts>`（`maps:create` → `maps:init --write` → `maps:resync`），控件树由宿主 CLI 装配（P2/P3/P5 路径） |
| 产物 B（模拟器） | `qianxing/out/foundation-l2/<ts>/subject.save.json`（`buildSimulatorSave` / `buildSimulatorSaveFromBlueprint`） |
| 为什么两个 | 参考作品 tetris 自己也是双产物（`.gil` 走真机、`tetris.save.json` 走模拟器）；但**同一规格**派生，且交叉回读（控件数/名字/几何）必须一致——两边不一致就是假绿 |

### 1.1 密度与美术口径（2026-12-07 实测，别猜）

| 事实 | 读数 | 结论 |
| --- | --- | --- |
| 纯色块马赛克 400 个 image 控件 | 495 色 | 每个控件≈1 色；**堆数量到不了 2,369 色** |
| 240 个 55% 半透明大图元重叠 | 490 色 | 模拟器**不做 alpha 混合**，半透明不产生过渡色 |
| 90 个柔边（softEdge）图元 | 156 色 | **softEdge 羽化无效** |
| 12 个 CJK 文本框 + 120 色块 | **2,031 色** | **文字抗锯齿是色彩密度的主来源** |
| 12 个 CJK 文本框（单独） | 709 色 | 单个 CJK 文本框 ≈ 50–80 色 |
| 参考作品 tetris（309 image / **19 textbox**） | 4,737 色 | 与上表同因：19 个文本框贡献绝大部分色 |

⇒ 主体的色彩密度靠**真实 HUD 文案密度**（多标签/多数值/多状态行）达成，不靠叠半透明。美术下限：`imageId` 只用 100001/100002/100003 静态图形资产 + 显式 `imageColor` + **显式 `imageType`**；**禁止**留默认白色占位。

**图片三件套（2026-12-07 真机「黑星」取证，D-033）**：宿主 `assets:ui create --type client-image` 的 donor 默认
`assetId=100005`——宿主 `src/image-editor/types.ts` / `gia/image_mode.ts` 明写 **100005=five_point_star**
（100001 矩形 / 100002 椭圆 / 100003 三角形 / 100005 五角星 / 100006 圆环）⇒ **不写 assetId 就画星星**。
`imageType` 是 wire 枚举：**1=Basic / 2=Stretch**（缺省 1；缺这个字段时真机同样按默认素材画）。
写入口径：`imageColor` + `assetId` + `imageType` 三字段缺一即 `E_L2_IMAGE_ASSET_MISSING`。

### 1.1b 主体读数与「sim-only 控件」（2026-12-07 实测）

| 项 | 值 | 说明 |
| --- | --- | --- |
| 规格控件 | **202**（40 文本框 + 161 图元 + 1 光标热区） | `expect.controls` |
| **可创建子集** | **201** | `expect.gilControls` —— **宿主 CLI 能创建的只有这些** |
| sim-only 控件 | **1**：`l2-probe-cursor`（`ClientUICursorEventAreaControl`） | 宿主 `assets:ui create` 无该类型（只支持 textbox/image/custom-button/input-box/message-queue）⇒ 真实项目靠编辑器手工加或 GIA 导入。**声明式差异，不是静默忽略** |
| 面板绑定 | 2（`cursor-click` → `l2_subject_click`；`key InteractKey` → `l2_subject_key`） | 生成器产出 `QAX.input.on_cursor/on_key` |
| 模拟器 scene nodes | **203** = 40 textbox + 161 image + 2 container | **光标热区不计入 scene.nodes**（但在运行时树里、真能命中点击） |
| 渲染读数 | 4,333 色 · 纯白 0.0000% · PNG 312,320B · fits 40/40 | 阈值 2,369 色 |

⇒ **交叉回读口径**：`gil.controls（201）== scene.textNodes + scene.imageNodes（40 + 161）`；两个 container 是布局脚手架不计；sim-only 控件由**交互日志**断言，不由节点数断言。

### 1.2 三条装配路径（每条都必须有可复跑断言）

| 路径 | 命令面 | 本契约要求 |
| --- | --- | --- |
| **P2** shapefit 直写 `.gil` | `node qianxing/shapefit/import.mjs --gia <g> --gil <m> --container <id> --write` | 模板+实例写入后 `deepEqual` 子控件一致；同名重复导入默认 `skipped:true`（`--force` 才追加） |
| **P3** CLI 装配 | `assets:ui create --type client-container --on layout:<id>` → `container instantiate --container <tpl> --layout <id> [--system-donor <含87/88根的.gil>] --write --yes` → 在实例节点下 **`assets:ui create --type client-<kind> --on container:<实例节点>`**（见下）→ `assets:scripts register/update --write` → `assets:scripts mount --host <实例节点>` | 实例节点下 create 出来的控件数 = 规格数（`expect.gilControls`）；挂载成对 |
| **P5** tetris 配方 | `container instantiate --system-donor` + 模板节点 create 原型 + `template clone <src> --id <n> --name <n> --top-level` | 模板 ≥3；`--id` 必填（缺省会出 id=0 坏模板） |

### 1.2b P3 的两条实测更正（T-20261207-08 真写复核，2026-12-07）

1. **`--type textbox|image|…` 的 `--on container:<节点>` 不是通用路径**：裸 client-container 节点没有 f503 成员表，宿主报
   `[error] 容器 <id> 缺少 f503 成员列表（宿主追加语义不成立）`；该语义型 `--on container:` 只对**悬浮页容器**成立。
   客户端容器树的正向落地要用 **`client-*` kind**（`client-textbox`/`client-image`/…，宿主会自动补成员表）。
   ⇒ 这条正是闸门 `E_L2_BARE_CONTAINER_APPEND` 的负例来源（真实宿主逐字报错，不是猜的）。
2. **`client-*` 控件的文本 CLI 不可写**（几何 position/size 可写）：所以 `.gil` 回读**没有文本回读面**。
   ⇒ 交叉判据只对账**控件数与名字**，文本正确性以模拟器渲染 + `textLayout.fits` 为准；不要因为「回读没有文本」判假绿或假红。
3. **`client-*` 图片的素材字段 CLI 也不可写**（`--asset` 逐字报「记录 X 不是素材容器 / 无图片源引用可改」）：
   `imageColor`/`assetId`/`imageType` 只能直写 wire `Data(96).f503→f84`（f502 颜色 / f503 assetId / f504 imageType）。
   写入者是 `scripts/foundation/l2-gilfix.mjs` → `qianxing/ui/gilpatch.mjs` → `qianxing/ui/gilfields.mjs`（单一写者链）。

## 2. 失败判据（每条都有负例，exit 1 + 指定 code）

| code | 触发 | 负例 |
| --- | --- | --- |
| `E_L2_CONTAINER_CREATE_FAILED` | `create --type client-container` 非零 / 回读无容器组+容器节点两件套 | 宿主不可用 |
| `E_L2_BARE_CONTAINER_APPEND` | 对**新建裸 client-container 节点**直接 `create --on container:<id>` 成功（说明 f503 语义被绕过 = 假绿）或宿主报 f503/成员表缺失 | **真实负例：裸容器直接追加必须红**（记录宿主逐字错误） |
| `E_L2_INSTANCE_MISSING` | `container instantiate` 后布局里没有实例节点 / 子控件数 0 | 跳过 instantiate 直接 mount |
| `E_L2_TEMPLATE_COUNT_LOW` | 模板数 < 3 | 只建 1 个原型 |
| `E_L2_TREE_COUNT_MISMATCH` | `.gil` 回读控件数 ≠ 规格数（±0） | 规格加 1 个控件不回读 |
| `E_L2_CROSS_PRODUCT_MISMATCH` | `.gil` 回读与模拟器 scene 的控件数/名字集合不一致 | 删掉模拟器侧一个控件 |
| `E_L2_LUA_SYNC_MISMATCH` | inline / external 文件 / `Temp/<id>.gil` 三处 Lua 字节不一致 | 只写 external 不 resync |
| `E_L2_MOUNT_UNPAIRED` | `assets:scripts mounts` 有 host 无 script 或反之；或 register 后无 mount | 卸载一个脚本 |
| `E_L2_GRAPH_MISSING` | `assets:node-graphs read` 里没有该图 / 图节点数 0 | 不 inject 直接读 |
| `E_L2_GRAPH_MOUNT_MISSING` | `assets:mounts list` 实体行 `kind=entity` 的 `graphs=` 不含 graphId，或出现在 "graphs not mounted anywhere" | 卸载图 |
| `E_L2_F22_MISSING` | 试玩日志无服务端信号回传行（f22 通道） | 客户端不发信号 |
| `E_L2_REF_NODES_LOW` | 模拟器 scene nodes < `thresholds.minSceneNodes`（= ceil(参考×0.5) = 165） | 规格只留 20 控件 |
| `E_L2_REF_COLORS_LOW` | distinctColors < `minDistinctColors`（= ceil(4737×0.5) = 2,369） | 规格去掉全部文本 |
| `E_L2_PLACEHOLDER_WHITE` | 存在占位白块：结构上 image 控件无显式 `imageColor`/`imageId`；或出图纯白像素占比 > 0.2% | 塞一个无 imageColor 的 image 控件 |
| `E_L2_TEXT_FIT_FAILED` | `textLayout` 有 `fits=false`（FN-001 回归） | 框高 < 字号×1.45+4 |
| `E_L2_INPUT_LOG_MISSING` | 点击/按键后日志无对应事件行 | 不绑输入 |
| `E_L2_CLEANUP_FAILED` | 临时图删除后 Save/Temp 仍在 | 手动保留 |
| `E_L2_ENGINE_FIELD_MISSING` | 引擎需要而 CLI 不写的字段缺失：容器/控件的 `anchorMin/anchorMax/sizeDelta`、文本框 `text`、图片 `imageColor/assetId/imageType`；或**模板节点/实例节点任一为空容器**（会被编辑器剪掉、f74 挂载消失） | 不写锚点的容器 + 空模板节点 |
| `E_L2_IMAGE_ASSET_MISSING` | 规格点名的图片控件 `imageColor`/`assetId`/`imageType` 缺任一，或 `assetId` 仍是宿主默认 **100005（五角星）**，或 `imageType` ≠ 1/2 | 不写 assetId ⇒ 真机 161 个图元全是黑星星（D-033 现场）；l2-gilfix 写后自读逐张判红 |
| `E_L2_CLIENT_RUN_MISSING` | 真机日志有 f22（服务端）但 **f23（客户端）为 0**，或没有客户端脚本自证行 `[qax] module=…` | 容器不活动/鼠标没挂载的图 |
| `E_L2_DERIVE_DRIFT` | **由 .gil 派生**的模拟器存档与 .gil 字段不一致（数量/锚点/文本/颜色任一不等），或派生时被迫补默认值，或 studio 建不出的节点被静默丢弃、.gil 里挂着的脚本拿不到源 | 删一个 anchor 字段后派生 |
| `E_L2_WRITE_CHAIN_FAILED` | 编排器的写盘链（`l2-fixmap --write`：gilfix spec → gilpatch → scripts update → resync → 写后自读）任一步红 | 不写 textColor（文本三字段自读红）/ 不写 imageType（图片三字段自读红） |
| `E_L2_CLIENT_RUN_MISSING`（编排器口径） | 编排器里的 f23 走查判红（有 --since 之后的新日志但没 marker 行）；`pending-user`（还没试玩）**不算失败** | 用户未试玩 → `pending-user`；试玩后仍无 marker → 红 |

## 3. 参考差分三档（ADR-0015 出口；2026-12-07 按 ADR-0016 升级）

> **升级要点**：渲染证据必须来自**由 `.gil` 派生的模拟器存档**（`qianxing/sim/from-gil.mjs`），不再用"从蓝图另写一份"的存档；否则又变成"自己验证自己"。
> 引擎侧判据（编辑器/真机回读 + f22/f23 日志）是出口的一部分，模拟器只是缺真机反馈时的预演。


阈值来源：`experience/foundation/reference/REFERENCE-RENDER.json`（参考 329 nodes / 4,737 色）。**阈值由脚本从参考读数算出，不手抄**；参考读数缺失时 fail-closed（`E_L2_REF_BASELINE_MISSING`）。

1. **结构**：模板 ≥3；原型字段回读一致；`register/mount` 成对；模拟器 scene nodes ≥ 165；`.gil` 回读控件数 = 规格数。
2. **渲染**：0 占位白块；`textLayout.fits` 全绿；distinctColors ≥ 2,369。
3. **交互**：点击/按键 → 客户端日志命中（参考基线 `input bind all actions` / 按钮点击事件）。实现口径：模拟器 `controller.play` 支持 `pointer`/`key`/`click` 注入（引擎 `history` 记录），主体新增强制证据为注入后日志出现 `[qax] module=signal op=send name=l2_subject_click|l2_subject_key`；f22 信号回传行由 T-20261207-09 的证据槽覆盖（真机日志，工程侧不伪造）。

**降阈值 = 用户批准 + 记 debt + 账本留痕**；实现方不得自行放宽。
### 3.1 三档实现口径（T-20261207-14 固化，2026-12-07 实测）

一条命令：`node scripts/foundation/l2-ref.mjs [--case all|base] [--l2-evidence <l2-ui evidence.json>] [--from-gil <map.gil>] [--record experience/foundation/l2]`

**渲染产物来源（2026-12-07 起强制）**：给 `--from-gil` 时主体渲染的模拟器存档由 `.gil` 现场派生
（`scripts/foundation/l2-derive.mjs` → `qianxing/sim/from-gil.mjs`：tree 现取宿主回读、RectTransform/TextConfig/ImageSlotConfig
逐字段取自 wire、脚本按 f50 登记 + f74 挂载），而不是 `generatePackage + buildSimulatorSave` 从蓝图另写一份。
不给 `--from-gil` 的蓝图路径只用于离线预演（`--skip-host`），**不能作为出口证据**；证据里 `render.source` 会写明
`derived-from-gil` 还是 `blueprint`。

派生档读数口径（别用错数）：`snapshot.scene.nodes`（玩家可见，`~203`）≠ `snapshot.tree`（authoring 全树，含被 Lua
`SetVisible(false)` 的装配脚手架，`~214`）。三档断言用 scene；"这批脚手架还在 .gil 里"属于清理项，不是场景节点。
（产物 `qianxing/out/foundation-l2-ref/<ts>/`，详细；`--record` 才写 tracked 证据；退出码 0 全绿 / 1 有断言不过 / 2 模拟器不可用。）

| 档 | 判据（脚本实现，逐条对应 code） |
| --- | --- |
| 结构 | `scene.nodes ≥ ceil(参考 nodes×0.5)`（**从 `REFERENCE-RENDER.json` 算，不手抄**）；基线缺失 = `E_L2_REF_BASELINE_MISSING`（fail-closed）。交叉口径见 §3.3：**可创建子集**（textbox+image）对账，container 是脚手架、sim-only 控件不进节点统计；对不上 `E_L2_CROSS_PRODUCT_MISMATCH` |
| 渲染 | `distinctColors ≥ ceil(参考 colors×0.5)`；**0 占位白块**（结构：image 控件必须显式 `imageColor`+`imageId`；像素：纯白占比 ≤0.2%）；`textLayout.fits` 全绿（textLayout 缺失也算无法证明 → 同一 code） |
| 交互 | `controller.play('pointer'|'key'|'click')` 真注入（见 §3.2）→ 客户端日志必须出现输入事件行；注入可用但日志静默 = `E_L2_INPUT_LOG_MISSING`；注入不可用则把限制写 `evidence.interaction.limitation`（**不许假装点了**） |

负例（内存变异 blueprint，每条必须命中指定 code 且门禁红）：`sparse-blueprint`→`E_L2_REF_NODES_LOW`、`no-text`→`E_L2_REF_COLORS_LOW`、`white-placeholder`→`E_L2_PLACEHOLDER_WHITE`、`text-fit-short`→`E_L2_TEXT_FIT_FAILED`。
正控 `interaction-probe`：主体**无** bindings 时才启用（内存加 1 个 `ClientUICursorEventAreaControl` + 2 条绑定，证明「注入 → 日志命中」链路可用）；主体已有 bindings 时跳过并在证据里写明原因（`interaction.probe.skipped`）。它**不**替主体判绿。

### 3.2 交互档通道（2026-12-07 核实）

- 模拟器 play worker 支持输入注入：`studio/host/worker.js` 的 `run()` 处理 `action: 'pointer' | 'key' | 'click'`（`play/session.js` 的 `injectPlayPointer` / `injectPlayKey` / `injectPlayClick`）。`qianxing/sim/session.mjs` 只包了 start/get/screenshot，但 `controller.play(action,args)` 原样透传 ⇒ **真注入可达**。
- 注入被 `session.recording=true` 记进 history（`controller.play('history')` → `{events:[{kind:'pointer'|'key',…}]}`）⇒ 「真的点了」的机器证据。
- 客户端日志侧：生成 Lua 只有在该面板 `bindings` 里声明了 `cursor-*` / `key` 时才会 `QAX.input.on_cursor/on_key`（启动日志 `[qax] module=input op=on_cursor`），回调里 `send-signal` 才会产生事件行 `[qax] module=signal op=send`。**无 bindings = 脚本全程静默**（主体现状：0 日志）。
- **主体现状（2026-12-07 补）**：`l2-subject.mjs` 已原生含 1 个 `ClientUICursorEventAreaControl`（`id=l2-probe-cursor`）+ 2 条 `bindings`（`cursor-click`→信号 `l2_subject_click`、`key InteractKey`→`l2_subject_key`），实测启动日志 3 行、注入后 5 行 ⇒ 交互档绿。

### 3.3 交叉口径：可创建子集 + 声明的 sim-only（2026-12-07 Lead 实测，勿按旧口径写死）

| 事实 | 读数 |
| --- | --- |
| 规格控件 | `expect.controls = 202`（40 textbox + 161 image + **1 cursor**） |
| 宿主可创建子集 | `expect.gilControls = 201`；`simulatorOnlyControls = ["l2-probe-cursor"]`；`bindings = 2` |
| 模拟器 scene | `nodes = 203 = 40 textbox + 161 image + 2 container`（**cursor 不进 scene.nodes**） |
| 白块判据 | cursor 不在 `studio/play/session.js` 的 `PAINT_KINDS` 里 ⇒ 任何画布都不会被它画出像素；实测纯白仍 0.0000% |

- **交叉判据口径**：`.gil` 回读控件数（可创建子集）== `expect.gilControls` == 模拟器 `scene.textNodes + scene.imageNodes`。container（layout root + panel root）是脚手架不计；cursor 等 sim-only 控件**不参与节点数断言**，由交互日志断言（`structure.simulatorOnly.assertedBy = interaction`）。
- **几何必须在交叉口径里**（2026-12-07 用户截图抓到的假绿，D-029）：只比数量/名字时，`.gil` 里 201 个控件会全部停在宿主默认 `(500,700) / 100×40`，编辑器里叠成一坨而门禁全绿。⇒ 新闸门 `E_L2_GEOMETRY_MISMATCH`：逐控件回读 `position/size` 必须等于规格，且**位置去重 ≥30**（大面积同点直接红）；几何写入默认开启（`--no-geometry` 只留给负例）。
- **sim-only 必须显式声明**：`expect.controls = expect.gilControls + simulatorOnlyControls.length` 不成立即红（`sim-only-declared`）；若某个 sim-only 控件开始进 `scene.nodes`（`scene.otherControlNodes > 0`），`sim-only-not-in-scene` 也红——统计口径变了必须显式更新，不许静默忽略。
- **宿主侧事实（2026-12-07 更正）**：`assets:ui create` 的**语义路由**只支持 `textbox|image|custom-button|input-box|message-queue`；但宿主的类型联合里还有 `client-cursor-area`（`assets_ui.ts:90`）——即「光标事件区域可以通过 client-* 路由创建」**尚未实测**（D-027 现在的准确说法是「我们的流水线没建它 + 语义路由无此类型」，不是「宿主没有这个能力」）。在实测前，.gil 回读里它是 0 属于**已声明差异**，不是漏做。

### 3.4 读层：编辑器保存会折叠向量零分量（2026-12-07 实测，D-033 附带）

用户试玩后编辑器会重写 `.gil`，protobuf canonical 写法把**向量里的 0 分量整条省略**：
标题 offset 从 12B 变成 **6B**（只剩 `f502=326`），参考图 1073741852 同形。
⇒ 读层必须把「缺一维」当 **0**，不是缺字段（`qianxing/ui/gilfields.mjs` 的 `decodeVec2` 已改；
`qianxing/sim/from-gil.mjs` 的 `decodeRectTransform` 同口径）。判「缺字段」的物理形态是**标签不在**，
不是「另一维也不在」——把 6B 判红会得到一整张图的假红（E_GIL_TRANSFORM）。

### 3.5 客户端运行时 API 形态与画布（真机取证；写 Lua 前必读）

| 面 | 铁律 | 真机逐字证据 |
| --- | --- | --- |
| 生命周期入口 | 必须是**全局** `function OnStart()` 等；模块形态（`local M={} + return M`）挂上不执行 | f23 = 0（D-030） |
| `game` 全局表 | **点号**：`game.GetUICanvasSize()` / `game.GetDevice()` / `game.GetClientUIRoots()` | 冒号 → `bad argument count to 'GetUICanvasSize' (0 expected, got 1)` |
| 控件对象 | **冒号方法**：`GetChildren()` / `GetChild(name)` / `FindChild(path)`；`.children` 字段永远 nil | `op=tree n=0` / `op=first ok=0 reason=no-child` |
| 控件字段 | 全**小写**：`id / name / parent / active / visible / anchoredPositionX,Y / sizeDeltaX,Y / anchorMinX,Y / anchorMaxX,Y / pivotX,Y / localScaleX,Y,Z` | 官方《客户端控件API文档》§13 |
| 画布 | 真机实测 **3080×900**（窗口 3840×1080 下画布反而更小；编辑器基准是 1600×900） | 2026-12-05 / 2026-12-07 两次读数一致 |
| 布局策略 | 按 `game.GetUICanvasSize()` 做**满幅三栏**（06-layout §4），**不做等比缩放**（§5 已回退过） | 主体 `qianxing/lua/l2-subject.lua` 运行时重排，日志 `op=layout ok=1 W=.. H=.. mode=three-column moved=.. matched=.. unmatched=..` |

**为什么不做缩放**：字号×SC 但框高不跟会破 FN-001（整行不画），多实例坐标错位比"四周留白"更糟——宿主技能库明确
"这是一个会失败的方向"。三栏重排只改 `anchoredPositionX/Y` 与必要 `sizeDeltaX/Y`，不动字号/锚点/pivot。
**主体日志样例**（模拟器 2100×900 实跑；真机同形只换读数）：
`op=canvas ok=1 w=2100.0 h=900.0` · `op=tree ok=1 n=206` · `op=layout ok=1 moved=57 matched=201 unmatched=5`
（unmatched=5 是容器下 5 条历史遗留产物，不是改名漂移；改名漂移看对应 `op=layout.zone ... n=0`）。

## 4. 证据包 schema

```json
{
  "schemaVersion": 1,
  "kind": "foundation-l2-evidence",
  "generatedAt": "...",
  "hostCommit": "<实际 HEAD>",
  "subject": { "spec": "scripts/foundation/l2-subject.mjs", "controls": 0, "templates": 0, "scripts": 0 },
  "map": { "mapId": 0, "name": "GF-F2-...", "saveGil": "...", "tempGil": "...", "saveSha": "...", "tempShaAfterResync": "...", "resyncOk": true },
  "paths": { "p2": {"ok": true, "skippedDup": true}, "p3": {"ok": true, "instanceNode": 0}, "p5": {"ok": true, "templates": []} },
  "tree": { "ok": true, "count": 0, "readback": "readback/ui-tree.json" },
  "lua": { "ok": true, "inlineSha": "...", "externalSha": "...", "tempSha": "...", "mountsPaired": true },
  "logic": { "graphId": 0, "nodes": 0, "mountedOnEntity": true, "f22": true },
  "render": { "png": "shots/subject.png", "sceneNodes": 0, "distinctColors": 0, "whiteRatio": 0.0, "textFits": true },
  "reference": { "nodes": 329, "colors": 4737, "thresholds": { "minSceneNodes": 165, "minDistinctColors": 2369 } },
  "negative": [{ "id": "bare-container-append", "pass": true, "detail": "..." }],
  "cleanup": { "status": "removed|kept" },
  "userEvidence": "experience/foundation/user-evidence/U-L2-01/"
}
```

### 4.1 参考差分证据（kind=foundation-l2-ref-evidence）

`scripts/foundation/l2-ref.mjs --record experience/foundation/l2` 产出的是 §4 的**参考差分子集**：`render` / `reference` / `negative` 三段字段名与 §4 一致（`render.png|sceneNodes|distinctColors|whiteRatio|textFits`、`reference.nodes|colors|thresholds`、`negative[].id|pass|detail`），额外加 `structure` / `interaction` / `sideBySide` / `diff` / `gaps`。

`map` / `tree` / `lua` / `logic` / `cleanup` 各段属于 .gil 产物（`l2-ui.mjs` / `l2-logic.mjs`）；两份产物通过 `--l2-evidence <l2-ui evidence.json>` 合并交叉判据。脱敏：绝对路径 → 仓库相对 / `<hostRoot>` / `<BeyondLocal>`（`sanitizeText`）。

## 5. 一条命令与验收

```bash
npm run foundation:l2                 # 全链：主体规格 → .gil 装配 → 写盘链 → Lua → 服务端图 → .gil 派生渲染 → 三档断言 → f23 → 证据 → 删临时图
npm run foundation:l2 -- --keep       # 保留临时图给 U-L2-01 用户核验
npm run foundation:l2 -- --skip-host  # 只跑模拟器侧（无宿主/离线可用，exit 2 表示宿主缺失而非失败）
```

**链（2026-12-07 接新链后；顺序不可换）**：

| # | 步骤 | 命令 | 为什么在这一步 |
| --- | --- | --- | --- |
| 1 | 装配 | `l2-ui --no-geometry` | 建图/容器/实例/201 控件/模板/脚本 register+mount/resync。**不写几何**：宿主 `--position` 吃编辑器绝对坐标，l2-ui 传中心系设计坐标 ⇒ 出屏（D-032），几何统一交给第 2 步 |
| 2 | 写盘链 | `l2-fixmap --write` | 唯一写者：gilfix spec（编辑器绝对坐标 + anchor 0.5 + text/textColor + imageColor/assetId/imageType）→ gilpatch → `assets:scripts update` → resync → **写后自读**（图片三字段 + 文本三字段 + Lua 三同步 + Save=Temp） |
| 3 | 逻辑侧 | `l2-logic` | 同一张图：图占位→编译→注入→挂载→f22 |
| 4 | 派生渲染 | `l2-ref --from-gil <saveGil>` | 存档由 .gil 现场派生（契约 §3），三档断言 + 交叉判据 + 派生产物漂移（E_L2_DERIVE_DRIFT） |
| 5 | 真机走查 | `l2-client-run --map-id … --since <saveGil>` | f23 三态：verified(0) / red(1，进闸门) / pending-user(2，用户还没试玩，**不算失败**) |

`l2-ui --no-geometry` 之后它的 `p3.geometry.match/distinct` 是 skip，几何信心来自第 2 步 gilpatch 的
`in-canvas=100%` + 逐字段回读（写者与读者不是同一段代码：gilpatch 用 gilfields，派生档用 from-gil）。

产物：`qianxing/out/foundation-l2/<ts>/`（详细，gitignored）；`--record` 才写 `experience/foundation/l2/`（脱敏：绝对路径 → `<BeyondLocal>` / `<hostRoot>`）。

### 5.1 已有地图的字段收口（不重建图，2026-12-07 新增）

用户正在核验的图（U-L2-01 的 1073741884）不能重建，字段必须**原地补**。入口：

```bash
# 默认 dry-run：只跑 l2-gilfix 产 spec + 对当前 .gil 做图片三字段只读断言（不写宿主）
node scripts/foundation/l2-fixmap.mjs --map-id 1073741884 --json
# 真写：l2-gilfix(spec) → gilpatch --write（带每图 config，多账号 resync 靠 inject.playerId）
#      → assets:scripts update（新 Lua 三同步）→ maps:resync → 写后再读断言
node scripts/foundation/l2-fixmap.mjs --map-id 1073741884 --write --record experience/foundation/l2 --json
```

断言（任一不过 exit 1）：图片三字段齐全且等于规格（写前/写后各一次）· `assets:scripts update` `writePerformed=true` ·
`maps:resync` 回显 · Lua 三同步 `源文件 sha == Save 内联 f5 == external（去 BOM）== Temp 内联 f5` · Save/Temp 同 sha。
证据：`experience/foundation/l2/L2-FIXMAP-EVIDENCE.json`（kind=foundation-l2-fixmap）。

## 6. 写域与并行纪律

| 任务卡 | 写域 | 临时图 |
| --- | --- | --- |
| T-20261207-08（ui-dev） | `scripts/foundation/l2-ui.mjs`、`qianxing/generate/clientui.mjs`、`qianxing/lua/`、`qianxing/blueprint/`、`qianxing/host/`、`test/`、`experience/foundation/` | 自建 `GF-F2-UI-<ts>`，结束删除 |
| T-20261207-09（host-implementer） | `scripts/foundation/l2-logic.mjs`、`qianxing/plan.mjs`、`qianxing/apply.mjs`、`qianxing/host/`、`test/`、`experience/foundation/` | 自建 `GF-F2-LOGIC-<ts>`，结束删除 |
| T-20261207-14（verifier） | `scripts/foundation/l2-ref.mjs`、`scripts/foundation/reference.mjs`、`docs/foundation/`、`test/` | **不写宿主地图**（只读模拟器） |

**宿主写盘串行**：`.gip` 注册表与 Temp 是共享可变状态，同一时刻只允许一个任务做宿主写盘；并行任务先只读/离线开发，等 Lead 放行再跑写路径。

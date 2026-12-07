# L0 感知底座契约（Foundation L0 Contract）

> 版本：v1（2026-12-07）· 依据：ADR-0014 + [FOUNDATION-COMPLETION-PLAN](../FOUNDATION-COMPLETION-PLAN.md) §2 / §5 L0 + 任务卡 T-20261207-06
> **本文件先于实现落地：失败判据先写。** 实现完成后本文件仍是验收口径；口径变更必须同时改实现、测试与证据。
> 一句话：让套件能"看见"自己的产物——blueprint+Lua → 模拟器 save → 重开 → playStart → PNG + 客户端日志 + 场景快照 + 布局审计 → 感知门禁；缺证据/文本不可见/低框高/错层级/越界必须红。
>
> **范围声明（ADR-0015，2026-12-07 用户质疑后补）**：L0 是"可读性仪器"，demo 夹具的截图**不代表生产形态**（demo 8 nodes/920 色 vs 参考 tetris 329 nodes/4,737 色，见 [TETRIS-REFERENCE.md](./TETRIS-REFERENCE.md)）。生产形态验收在 L2 参考差分（scene nodes/占位白块/distinctColors/交互日志），不得用 L0 绿代替 L2 绿，也不得用 demo 截图当游戏画面宣传。

## 1. 环境事实（2026-12-07 已核实，实现方按此写，不要凭猜测）

| 项 | 值 |
| --- | --- |
| 模拟器仓库 | `H:/@home/h/miliastra-beyond-simulator`（**只读**，禁止修改） |
| 控制器入口 | `studio/host/controller.js` → `export class SimulatorController`；ESM 动态 import 必须用 `pathToFileURL` |
| 控制器 API | `new SimulatorController(workspacePath?, opts?)` · `loadArchive(relPath)` · `play(action,args)` · `playScreenshot()` · `uiScreenshot()` · `dispose()` · `get()` |
| play 动作 | `start`（重建运行时，args: canvasId/playerCount/clockMode/fps）· `get`（args: {view:true,inspect:true}）· `step/pointer/key/click/pause/resume/stop/history/saveCase/runCase`；未 start 时除 start 外报 `play session has not started` |
| 画布（7 档，以 constants.js 为准） | `pc-16-9` 1600×900 · `pc-21-9` 2100×900 · `pc-3440-1440` 3440×1440 · `mobile-16-9` 1280×720 · `mobile-19.5-9` 1560×720 · `mobile-2400-1080` 2400×1080 · `mobile-4-3` 1280×960 |
| get 快照 | `{ canvasId, frame, time, clockMode, fps, canvasWidth, canvasHeight, scene:{nodes,...}, logs:[], serverLogs:[], ... }` |
| scene 节点 | `{ id, parent, z, group, matrix:{a,b,c,d,tx,ty}, sourceWidth, sourceHeight, kind, name, ... }`；textbox/textwindow 额外 `{ text, fontSize, adaptiveFontSize, minimumFontSize, textLayout:{fits,lines,lineHeight,contentHeight,requiredHeight,textWidth,blockInset}, fontColor, bgColor, ... }` |
| matrix 语义（2026-12-07 实测修正） | `node.matrix` 是**父相对局部位姿**（tx/ty 相对父中心），本地矩形**以原点为中心**（left = tx - width/2，见 host-png flattenScenePaint）；要得到画布 AABB 必须**逐级 compose 祖先矩阵**。PNG 是左上原点，行坐标 = `height - aabb.top`。不要把 matrix 当画布绝对坐标、也不要假设 (0,0)-(w,h) 角点。 |
| z 语义 | z 是存储的树位置（front-to-back），渲染取负 → **同级先出现的兄弟盖住后面的兄弟**；遮挡判定按此 |
| textLayout 口径 | `fits = requiredHeight <= height+1e-6 且每行宽 <= width-4`；textbox 且 text 非空时 `blockInset = 0.25*fontSize+4`，`requiredHeight = 行数*1.2*fontSize + blockInset`；只有 `adaptiveFontSize===true` 才在 [minimumFontSize,fontSize] 里二分收缩。**这是 FN-001 的机器判据。** |
| 场景矩形 | matrix 把本地矩形 (0,0)-(sourceWidth,sourceHeight) 变换到画布坐标；矩形审计用四角变换后的 AABB |
| 存档格式 | `qxqy-simulator-save` v4：`{format,version,meta,activeAssetType,serverLogic,controlGuidChanges,scriptSync,assets:{server,client,scripts}}`；`importData('json')` 也接受该格式 |
| studio 底层 | `studio/index.js` 的 `createStudio(seed)`；patch ops（`add/set/reparent/moveSibling/addTemplate/addScript/updateScript/setServerLogic/setCanvas/newAsset/select/pick` 等）；`exportData('json')` 返回资产包 base64；`archiveData()` 返回存档对象 |
| 宿主 | `E:/h/genshin-ts`（commit 93957ae5，已构建）。L0 只做 `host detect` + `forge qianxing build`，**不写游戏存档目录** |
| 设备日志 | `%LOCALAPPDATA%/../LocalLow/miHoYo/原神/BeyondLocal/<playerId>/Beyond_Debug_Log/*.gia`：二进制 wire 日志（varint/length-delimited），内含明文 marker（样本可见 `qax-server-signal-armed`） |
| 既有探针 | `experience/p0/capability-probes/artifacts/simulator-probe.mjs`（加载 chess-t1 存档 → 1600×900 PNG + 40 条日志，505ms）；只作 API 用法参考，**不得把 chess-t1 当游戏基线** |
| 仓库约束 | 零运行时依赖（可用 devDependency）· ESM · node --test · 确定性输出（证据 JSON 外禁时间戳/绝对路径）· 不跨层 import |

### 1.2 blueprint → controls.json → 模拟器节点 映射约定（gate-owner 提出的契约缺口，2026-12-07 补）

真实负例（低框高/文本不可见/越界/遮挡）只改 blueprint 的 ui 控件 props；clientui 生成器把 props **原样透传**到 controls.json（已核实 qianxing/generate/clientui.mjs buildNode：`props = asObject(control.props)` 全量保留）。因此模拟器适配器（qianxing/sim/save.mjs）必须按下面白名单把 props 映射到节点，否则变异不生效、负例矩阵会假红。表外 props 一律进 control.warnings（去重）+ 汇总进 save.warnings，不许静默丢。

| controls.json kind/type | 模拟器 node kind | 必须映射的 props（缺省用 createNode/engine 默认，不要自己发明） |
| --- | --- | --- |
| client-container-node / ClientUIContainerControl | `container` | showCursor, isolateNavigation, disableKeyEventPassthrough, disableCursorEventPassthrough |
| client-textbox / ClientUITextBoxControl | `textbox` | text, fontSize, adaptiveFontSize, minimumFontSize, fontColor, bgColor, enableOutline, outlineColor, horizontalAlignment, verticalAlignment |
| client-textwindow / ClientUITextWindowControl | `textwindow` | 同 textbox + showScrollBar, interactable |
| client-image / ClientUIImageControl | `image` | imageId, imageColor, imageType, fillType, fillAmount, fillHorizontalType, fillVerticalType, fillRadial90Type, fillRadialType, enableMask, enableSoftEdge, softEdgeMode, softEdgeWidthX/Y, horizontalSoftRange, verticalSoftRange, reverseMaskArea |
| client-animation / ClientUIAnimationControl | `animation` | animationId |
| client-fullscreen-animation / ClientUIFullscreenAnimationControl | `fullscreen` | animationId, layer |
| client-button / ClientUIPresetButtonControl | `button` | （预设按钮无 image/text 组件；不要为它伪造文本） |
| client-keyhint / ClientUIKeyHintControl | `keyhint` | keyboardKeyCode, controllerKeyCode |
| client-cursor-area / ClientUICursorEventAreaControl | `cursor` | raycastTarget |
| client-grid / ClientUIGridScrollerControl | `grid` | scrollDirection, layoutConstraint, itemPrefabId, previewCount |
| client-reference / ClientUIReferenceControl | `reference` | referencedPrefabId |
| 其它/unknown | — | 必须进 unsupported[] + warning，不许静默丢弃或瞎猜 kind |

几何映射（placement）：
- controls.json 的 `placement.position/size` 是 **1280×720（手机 16:9 布局基准）画布中心系**偏移；映射到节点 `transformByPlatform` 四个平台槽（KEYBOARD/TOUCHSCREEN/CONTROLLER_CONSOLE/CONTROLLER_MOBILE）：`offset = position`、`size = size`（null → 用该 kind 的 engine 默认尺寸）、anchorMin=anchorMax=(0.5,0.5)、pivot=(0.5,0.5)，除非 placement.anchor/pivot 显式给出。
- L0 不实现真机「min(canvas/design) 等比缩放」：四个平台写同一套值，证据 save.warnings 里显式记 `layout-scale-not-implemented（L2 补）`。不要因此改审计阈值。
- 颜色：`#RRGGBB` → `0xFFRRGGBB`，`#AARRGGBB` → uint32（与 studio/ui/project.js#parseColor 同规则）；整数原样 `>>>0`。
- 文本节点必须保留 `text` 原值（E2E 断言 scene 有 textbox 且 text 非空）；空文本控件不要伪造文本。

### 1.1 已知坑（写实现前先看）

1. **模拟器 import 路径**：Windows 上必须 `pathToFileURL(controllerPath).href`，裸 `H:/` 字符串 import 会失败。
2. **play worker**：`play('start')` 会重建 worker；`stop` 后 `playScreenshot` 报未 start。每次 case 用完必须 `dispose()`，否则进程不退出（worker 线程）。
3. **controller.loadArchive 需要 workspace 绑定**：构造时传 workspacePath，或用绝对路径 → 但 workspace 内的相对路径才稳。save 文件放同一临时 workspace 内。
4. **证据写入**：默认产物落 `qianxing/out/foundation-l0/`（已 gitignore），**禁止默认写 tracked 路径**（P0 教训：L0 脚本默认写 experience/evidence 覆盖证据）。入库证据必须显式 `--record <dir>`。
5. **日志新鲜度**：启动后 `logs` 可能为空数组；`get` 需在 `start` 之后。若 40 条日志级别达不到，先检查 start 返回是否 `running:true`。
6. **文本颜色**：模拟器渲染用 `fontColor/bgColor` `#AARRGGBB`；"文本不可见"负例用 fontColor==bgColor 构造。
7. **PNG 解码**：仓库内已有 `qianxing/shapefit/png.mjs#decodePng(bytes) → {width,height,data}`，像素级断言复用它，**不要新增依赖**。
8. **matrix 是父相对、中心原点**（见上表）：像素/AABB 判据必须先逐级 compose 祖先矩阵，否则嵌套 2 层后取样会偏到背景（2026-12-07 真实现场：text.ink 假红 pixelCount=87 < 99）。
9. **宿主导航**：`pipeline.detectHost()` 不传 root 时**不会自动找宿主**（恒 found=false/commit=null）；必须先 `qianxing/adapters/host-tools.mjs#resolveHostRoot()` 再 `detectHost({root})`，否则 evidence.hostCommit 恒 null → E_NO_HOST_COMMIT 假红。
10. **设备日志（可选证据）**：真机日志在 `Beyond_Debug_Log/*.gia`（wire 格式，`qianxing/verify/devicelog.mjs` 已解析：20 样本 5,045 entries/1,011,577B/0 失败/26 markers）。L0 gate 不消费它；F7 证据索引再接。默认 expectMarkers 是模拟器口径，真机审计必须显式传 marker（如 `qax-server-signal-armed`）。

## 2. 失败判据（先写：每条都必须有负例，且能演示一次红）

门禁 `evaluatePerceptionGate(evidence)` 输出 `{ok, failures:[{code,message,detail}], warnings:[]}`；`failures` 非空即红，CLI exit code = 1。

### 2.1 证据缺失类（gate 级，证据包构造即可触发）

| code | 触发条件 | 负例构造 | 期望 |
| --- | --- | --- | --- |
| `E_NO_SCREENSHOT` | `evidence.screenshot` 缺失 / 文件不存在 / 0 字节 | 删掉截图或指向不存在路径 | 红，failures 含此 code |
| `E_SCREENSHOT_INVALID` | PNG 宽高与画布不符，或非 PNG magic | 写 1×1 PNG / 截断文件 | 红 |
| `E_NO_CLIENT_LOG` | `evidence.play.logs.total === 0` | 清空 logs | 红 |
| `E_LOG_MARKER_MISSING` | 必需 marker 不在日志文本里（默认必需：`[qax] module=bind` = 生成的 QAX Lua 真在模拟器里跑了 OnStart 并做了控件绑定；case 可配置）。注：生成 Lua 目前不调 `QAX.boot.enter`，所以不用 boot marker；boot 插桩缺口记 L2 债。 | 清空/替换 logs | 红，message 含缺的 marker |
| `E_PLAY_NOT_STARTED` | `evidence.play.started !== true` 或 running=false | started=false | 红 |
| `E_BUILD_FAILED` | `evidence.build.ok !== true` | ok=false | 红 |
| `E_NO_HOST_COMMIT` | `evidence.hostCommit` 为空/null | 删除字段 | 红 |
| `E_NO_AUDIT` | `evidence.audit` 缺失或 checks 为空 | 删 audit | 红 |
| `E_AUDIT_FAILED` | `evidence.audit.ok !== true` | 注入一条 severity=fail 的 check | 红 |
| `E_SAVE_STALE` | save 的 mtime 早于任一 Lua 源文件 mtime（改完 Lua 不重跑=测旧代码） | 构造 save mtime < lua mtime | 红 |
| `E_CANVAS_MISMATCH` | 截图/快照 canvasId 与请求不一致 | 改 canvasId | 红 |

### 2.2 感知类（audit 级，真实渲染触发；gate 通过 `E_AUDIT_FAILED` 汇总，message 保留 audit check id）

| audit check id | 触发条件 | 负例（真实产物） | 期望 |
| --- | --- | --- | --- |
| `text.fits` | 任一 textbox/textwindow 非空文本 `textLayout.fits===false`（低框高/超宽，FN-001） | 控件 height=18 / fontSize=18 | audit.ok=false，check 含 nodeId+requiredHeight+height |
| `text.ink` | 文本节点 AABB∩画布（**不内缩**）取样：每像素与背景参考比通道差 >24 记差异；差异像素 < max(4, sampled×0.05%) 且文本非空 → fail。背景参考：`bgColor` 不透明时用它，否则取取样矩形内像素直方图中位色。另两条确定性静态判据：fontColor alpha=0、或 fontColor==bgColor 且 bgColor 不透明 → 直接 fail。 | fontColor == bgColor；低框高把字裁没 | audit 红，check 含 nodeId+pixelCount/sampled/threshold |
| `layout.bounds` | 节点变换后 AABB 与画布相交面积为 0，或中心在画布外 | posX = canvasWidth+200 | audit 红 |
| `layout.occlusion` | text 节点被**各级祖先的更早兄弟及其子树**（z 更小 = 更晚绘制 = 在上层）用不透明 image/fullscreen 覆盖 ≥95% 面积（真实 3 层嵌套下只看同级会漏判，2026-12-07 实测扩展）；fullscreen 快照无透明度字段 → 只 warning 不判红 | 在文本前插入同尺寸 image（真实负例：hud-root.children[0] 插 l0-occluder-image） | audit 红 |
| `scene.nonempty` | `scene.nodes.length === 0`，或 UI 声明了文本（scene.textDeclared / 调用方 declaredText）但场景里 0 个可见 textbox/textwindow | 空场景 | audit 红 |
| `layout.overlap` | 两个可见 text 节点互相重叠（允许，仅警告） | — | warn，不影响 ok |

### 2.3 缺口径约束

- 负例必须"真的红"：`--case <neg>` 跑完 exit code=1 且 failures/audit 命中**指定 code/id**；只红不看 code 不算通过。
- 正例必须"真的绿"：base case exit code=0、failures=[]、audit.ok=true。
- gate 不允许"全绿默认值"：所有字段缺失一律当红（fail-closed），不得用 `?? true`/`|| []` 把缺失洗成通过。
- 禁止自指断言（断言自己刚写入的常量）；证据必须来自本轮真实运行。

## 3. 证据包 schema（`experience/foundation/L0-EVIDENCE.json` 慢路径；运行期产物见 §1.1-4）

```json
{
  "schemaVersion": 1,
  "kind": "foundation-l0-evidence",
  "generatedAt": "2026-12-07T12:00:00+08:00",
  "case": "base",
  "hostCommit": "93957ae5",
  "env": { "node": "v24.9.0", "simRoot": "H:/@home/h/miliastra-beyond-simulator", "simVersion": "?", "canvasId": "pc-16-9" },
  "source": { "gameDir": "qianxing/adapt/fixtures/test-game", "blueprintPath": "...", "buildDir": "...", "luaLatestMtimeMs": 0, "luaMtimes": [0] },
  "build": { "ok": true, "files": 46, "warnings": [] },
  "save": { "path": "...", "bytes": 0, "sha256": "...", "mtimeMs": 0, "panels": 2, "controls": 14, "scripts": 2, "warnings": [], "unsupported": [] },
  "play": { "started": true, "running": true, "canvasId": "pc-16-9", "width": 1600, "height": 900, "frame": 0,
            "logs": { "total": 40, "tail": [], "text": "（全部客户端日志拼接，≤20000 字符）" },
            "serverLogs": { "total": 0, "tail": [] } },
  "screenshot": { "path": "shots/base.png", "width": 1600, "height": 900, "bytes": 97670, "sha256": "...", "magic": "image/png" },
  "scene": { "path": "scene/base.json", "nodes": 12, "textNodes": 3 },
  "audit": { "ok": true, "checks": [ { "id": "text.fits", "status": "pass", "detail": "" } ], "counts": { "pass": 6, "fail": 0, "warn": 0 } },
  "gate": { "ok": true, "failures": [], "warnings": [] },
  "deviceLog": { "path": "...", "parsed": true, "entries": 0, "markers": [], "freshness": "ok|stale|absent" }
}
```

要求：`hostCommit` 来自 `forge qianxing host detect --json`；`sha256` 覆盖 save/截图；`generatedAt` 只在证据 JSON 允许（其他产物禁时间戳）。

字段用途（gate 判定消耗；见 §2.1）：
- `E_NO_SCREENSHOT` 看 `screenshot`（存在/非空）；`E_SCREENSHOT_INVALID` 看 `screenshot.magic === "image/png"` 且宽高等于 `play.width/height`。
- `E_NO_CLIENT_LOG` 看 `play.logs.total === 0`；`E_LOG_MARKER_MISSING` 在 `play.logs.text` 里搜 `requireMarkers`（默认 `["[qax] module=bind"]`——QAX diag 日志格式 = `[qax] module=<m> op=<op> ok=<0|1> <tail>`；大小写敏感按原文）。
- `E_SAVE_STALE` 比较 `save.mtimeMs` 与 `source.luaMtimes`（数组 = buildDir/lua/*.lua 的全部 mtime；save 早于任一 lua → 红）与 `source.luaLatestMtimeMs`（= 数组最大值）。
- `E_CANVAS_MISMATCH` 比较 `play.canvasId` 与 `env.canvasId`。
- `E_AUDIT_FAILED` 看 `audit.ok`；`E_NO_AUDIT` 看 `audit` 缺失或 `audit.checks.length === 0`。
- 允许实现方在证据包中追加字段；上表字段是必需项，缺失按 §2.1 判红。

## 4. 模块接口契约（并行开发的硬边界；实现方可加字段，不可改签名/语义）

### 4.1 `qianxing/sim/session.mjs`（sim-owner）

```js
export const SIM_KIND = "qianxing-simulator";
export function resolveSimulator({ root } = {}) // → { found, root, controllerPath, source, warnings[] }
                                                // 解析顺序：参数 root → QXQY_SIM_ROOT → 记录值 H:/@home/h/miliastra-beyond-simulator
export async function openSimulator({ root, workspacePath } = {})
  // → { ok, root, controller, warnings[] }；失败返回 { ok:false, reason, warnings }
export async function loadSave(controller, savePath)          // → { ok, revision, warnings[] }
export async function startPlay(controller, { canvasId = "pc-16-9", playerCount = 1, timeoutMs = 30000 } = {})
  // → { ok, started:true, running, canvasId, width, height, logs:{total,tail}, warnings[] }
export async function playGet(controller, { view = true, inspect = true, timeoutMs } = {})
  // → { ok, snapshot, logs:{total,tail}, serverLogs:{total,tail}, canvasId, width, height, frame }
export async function playScreenshot(controller, { timeoutMs } = {})
  // → { ok, png:Buffer, width, height, canvasId, frame, warnings[] }
export async function stopPlay(controller)                    // → { ok }
export async function disposeSimulator(controller)            // → { ok }
```

### 4.2 `qianxing/sim/save.mjs`（sim-owner）

```js
export function buildSimulatorSave({ buildDir, blueprint, outPath, canvasId = "pc-16-9", name })
  // 输入：forge qianxing build 的 outDir（client-ui/controls.json + lua/*.lua）+ 可选 blueprint 补充；
  // 输出：qxqy-simulator-save v4 JSON 落盘。
  // → { ok, path, bytes, sha256, panels, controls, scripts, warnings[], unsupported[{kind, id, reason}] }
  // 支持 11 类客户端控件（container/textbox/textwindow/image/animation/fullscreen/button/keyhint/cursor-area/grid/reference）；
  // 不支持的类必须进 unsupported[] 并 warning，不许静默丢。脚本按 panel.luaPath 挂到该 panel 的容器控件。
  // 确定性：同一输入两次输出 byte-identical。
export function buildSimulatorSaveFromBlueprint({ blueprintPath, buildDir, outPath, canvasId })
```

### 4.3 `qianxing/verify/audit.mjs`（audit-owner）

```js
export const L0_AUDIT_KINDS = ["text.fits", "text.ink", "layout.bounds", "layout.occlusion", "scene.nonempty", "layout.overlap"];
export function auditScene({ scene, canvasWidth, canvasHeight, screenshot } = {})
  // scene = playGet 的 snapshot.scene；screenshot 可选 {png:Buffer,width,height}（有才做 text.ink）
  // → { ok, checks:[{id,category,status:"pass"|"fail"|"warn",nodeId?,detail}], counts:{pass,fail,warn}, warnings[] }
```

### 4.4 `qianxing/verify/devicelog.mjs`（audit-owner）

```js
export function deviceLogDir({ playerId, root } = {})          // → { found, dir, players:[], warnings[] }
export function listDeviceLogs({ dir, limit = 5 } = {})        // → [{ path, name, bytes, mtimeMs, sessionId, mapCode? }]
export function parseDeviceLog(buffer)                          // → { ok, entries:[{ ... }], strings:[], markers:[], bytes }
export function auditDeviceLog({ file, expectMarkers = ["game boot ok"], newerThan = [] } = {})
  // → { ok, path, entries, markers, freshness:"ok"|"stale"|"absent", checks:[{id,status,detail}] }
```

### 4.5 `qianxing/verify/perception-gate.mjs`（gate-owner）

```js
export const PERCEPTION_GATE_CODES = { /* §2.1 全部 code */ };
export function evaluatePerceptionGate(evidence, { requireMarkers = ["[qax] module=bind"] } = {})
  // → { ok, failures:[{code,message,detail}], warnings:[], checks:[{code,status}] }
```

### 4.6 负例夹具 `scripts/foundation/l0-cases.mjs`（gate-owner；composition 层——夹具模块被 scripts/foundation/l0.mjs 与 test 共同消费，放 experience/（meta 层）会被套件边界门禁判 composition→meta 违规；蓝图文件仍从 examples/ 用 fs 读，不产生层 import 边）

```js
export const L0_CASES;   // [{ id:"neg-low-box", kind:"real", description, mutateBlueprint(bp), expect:{ audit:["text.fits"] } }, ...]
                         // 证据级负例：kind:"evidence", mutateEvidence(ev), expect:{ gate:["E_NO_SCREENSHOT"] }
export const BASE_BLUEPRINT_PATH; // 墨盒：examples/qianxing/demo/blueprint.json 或转换产物
export function loadBaseBlueprint();       // → blueprint 对象
export function applyCase(caseId, { blueprint, evidence });  // → { blueprint, evidence }
```

### 4.7 集成命令 `scripts/foundation/l0.mjs`（Lead）

```bash
node scripts/foundation/l0.mjs --case base --out qianxing/out/foundation-l0/<ts>   # 正例
node scripts/foundation/l0.mjs --case all  --out qianxing/out/foundation-l0/<ts>   # 正例+全部负例，自检
node scripts/foundation/l0.mjs --case all --record experience/foundation/l0        # 显式入库证据（L0-EVIDENCE.json + shots/scene/audit/evidence）
```
退出码：0 = 断言全通过（正例绿 + 每个负例按指定 code/id 红）；1 = 任一不通过；2 = 环境错误（模拟器/宿主/构建缺失）。

## 5. 验收命令（L0 退出条件）

1. `node scripts/foundation/l0.mjs --case all` → exit 0；输出矩阵：base 绿 + 全部负例按 code 红。
2. 产物三件套存在且非空：PNG（1600×900）、客户端日志（≥1 条且含 marker）、审计报告（checks 覆盖 §2.2）。
3. `node --test test/foundation-l0-*.test.js` 全绿（gate/audit/devicelog 的单元 + 负例断言）。
4. `npm test` 全绿（既有 665 用例不回归）。
5. 证据 JSON 含 hostCommit + save/截图 sha256。
6. 用户证据槽：`experience/foundation/user-evidence/U-L0-01/` 目录 + 操作步骤/期望/失败判据（Lead 写给用户，用户截图后落盘）。

## 6. 写域（并行纪律：只改自己的文件）

| owner | 写域 | 禁止 |
| --- | --- | --- |
| sim-owner | `qianxing/sim/**`（新目录）、`scripts/foundation/l0-sim.mjs`（可选自测）、`test/qianxing-sim.test.js` | 改 verify/gate/audit、改 host、改示例蓝图 |
| audit-owner | `qianxing/verify/audit.mjs`、`qianxing/verify/devicelog.mjs`、`test/qianxing-verify-audit.test.js` | 改 sim/、改 gate、改现有 verify/cli.mjs/checklist.mjs |
| gate-owner | `qianxing/verify/perception-gate.mjs`、`experience/foundation/fixtures/l0/**`、`test/foundation-l0-gate.test.js` | 改 audit/sim |
| compile-owner | `qianxing/host/xgenshin.mjs`、`qianxing/generate/project.mjs`、`qianxing/cli.mjs`、`qianxing/pipeline.mjs`、`test/qianxing-host.test.js`、`test/qianxing-generate.test.js` | 改 sim/verify |
| Lead | `scripts/foundation/l0.mjs`、`docs/foundation/**`、入口接线（`qianxing/cli.mjs` 仅 compile-owner）、提交 | — |

其他纪律：**不要执行 git 写操作**（add/commit/checkout/branch）——统一由 Lead 提交；不要修改 `E:/h/genshin-ts` 与 `H:/@home/h/miliastra-beyond-simulator`；临时产物写 `qianxing/out/` 或系统 temp；跑测试用 `node --test test/<file>` 单文件。

## 7. DoD 映射（T-20261207-06 acceptance → 本文件）

| 任务卡验收 | 本契约条目 |
| --- | --- |
| save 可重开 + playStart 成功 + PNG/客户端日志/布局审计报告三件套 | §4.1/§4.2/§4.3 + §5-2 |
| 缺截图/缺日志/文本不可见/低框高/错层级时 gate 红（负例） | §2.1/§2.2 + §4.5/§4.6 |
| 一条命令复跑并产出证据 JSON（含 host commit） | §4.7 + §3 |

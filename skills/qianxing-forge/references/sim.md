# 模拟器 2D 生产线（sim）

> 来源：宿主技能 `simulator-2d-route/SKILL.md` @ 93957ae5 吸收；
> 套件侧：`forge qianxing build` 产物（`client-ui/`、`lua/`、`nodegraph/`）、`docs/QIANXING-GUIDE.md`、`docs/SHAPEFIT.md`。

## 何时用

- 任务涉及模拟器、Authoring JSON、UI 转 JSON/GIA、客户端控件模板/容器、Lua 脚本挂载与 require、试玩队列、
  画布与多设备布局、图元素材（imageId 100001–100006）、或「先模拟器后真机」的路线选择。
- 只想快速看一屏布局、验证控件树与 Lua 生命周期，不想开编辑器。

## 路线选择（先选线再动手）

| 生产线 | 入口 | 强项 | 终裁 |
| --- | --- | --- | --- |
| 模拟器 2D | 宿主 `qxqy_studio_*` MCP 或 `gsts client:sim` | 迭代快、`runCase` 批量回归、UI/Lua 一体化 | 模拟器绿 ≠ 真机过 |
| 编辑器/GIL 直写 | `gsts maps:*` / `assets:*` | 覆盖全生态（节点图/模型/变量/信号/地形） | 编辑器能打开 + 真机 |
| 真机自动化 | 宿主 `ys-*`（见 `playtest.md`） | 真实输入/渲染/负载 | 用户终裁 |

判据：能在模拟器证明的先模拟器；只有模拟器证明不了的（真实输入手感、真机渲染、真机 API 差异、负载）才上真机。

## 输入

1. 存档工程（Authoring JSON / `qxqy-simulator-save`）或套件生成的 `client-ui/controls.json` + `lua/`。
2. 画布档位：`pc-16-9` 1600×900、`pc-21-9` 2100×900、`mobile-16-9` 1280×720、`mobile-19.5-9` 1560×720、
   `mobile-4-3` 1280×960；**没有 2013×899**（真机常见尺寸用无头单测覆盖，探针用同 S 的 pc-16-9 代偿）。
3. 用例（试玩脚本）与期望读数。

## 套件命令（本地）

```bash
node bin/forge.mjs qianxing build <game-dir>      # 控件树 + Lua + 节点图规格
node bin/forge.mjs qianxing validate <game-dir> --gate
node bin/forge.mjs qianxing shapefit gia --primitives <json> --out <dir>   # 图元 → 容器节点模板 GIA
```

## 宿主命令（模拟器通道）

```bash
# headless 桥：动作 get/patch/playStart/playRun/playStop
node <hostRoot>/bin/gsts.mjs client:sim --help
# 模拟器根由 --sim-root 指定（宿主默认值只作记录，可配置）
```

`play` 动作：`start`（重建运行时，`canvasId` 选设备、`playerCount` 1–8）、`device`、`view`、`get`、`step(dt)`、
`pointer`（坐标 = 当前画布像素）、`key`（已注册监听的键名）、`click`（按控件名）、`pause/resume`、`stop`、
`history`/`saveCase`/`runCase`。未 `start` 时 `pointer/key/click` 报 `play session has not started`。

## 领域规则（写 op 前自查）

- **脚本挂到客户端控件上**；服务端「客户端控件容器」只是资源分组，挂客户端脚本会被拒绝。
- **`require` 走导入根**：映射路径去掉 `.lua` 后加前缀，例如 `default_import_file/workspace/<slug>/<name>`。
- **画布 5 个，原点左下**；锚点相对父矩形 0–1。
- **2D 布局基准 = 手机 16:9**：整屏构图在 `mobile-16-9` 必须完整可见；PC 用固定设计板 + `min(canvas/design)` 等比缩放。
- 缩放容器上层**先出现的兄弟节点会盖住后面的舞台**（同级绘制顺序）。
- **旋转进运行时，但点击命中按旋转前的轴对齐矩形**算。
- 切换设备 = 换画布宽高 + 选对应平台 RectTransform 槽位（PC→KEYBOARD，手机→TOUCHSCREEN），锚点重算。
- **索引变更纪律**：GIA 导入会重映射客户端控件索引 → 改存档脚本源码与引用（语义引用，不盲替同值数字）→
  核验后才 acknowledge → 保存 → 重启试玩回归。

## 工作流（与 game.md 的关系）

```text
设计 → 用例（先于生产代码）→ HTML 效果展示 → 美术参考 → Lua + UI（模拟器里搭 + 跑）
→ 模拟器测试（runCase + 多设备画布）→ 真机（playtest.md；模拟器绿只是候选）
```

- 设计与美术阶段不开模拟器；交付物是**真机可跑的游戏**，HTML 只是体验沟通件。
- 增量改 Lua 零导入直写：`assets:scripts mounts` 查执行中 guid → `assets:scripts update --guid <执行中> --source-file lua/main.lua --gil <图> --map-id <id> --write`
  （f5 内嵌 + external + Temp 三同步；判据见 `lua-ui.md` 的部署三处）。

## 常用 patch op 与 set key（写 op 前先查）

```text
select · pick(x/y) · setCanvas · addScript/updateScript/removeScript · setServerLogic
newAsset · addTemplate · add/reparent/moveSibling/remove · set(id,key,value)
setControlGuid / acknowledgeControlGuidChanges · replace
```

常用 `set` key：`posX/posY/width/height`、`rotationX/Y/Z`、`anchorType`、`anchorMinX/Y`、`anchorMaxX/Y`、
`pivotX/Y`、`text`、`fontSize`、`imageId`、`enableMask`、`fillAmount`、按钮四态
`unavailable/hover/pressed/selectedChildId`、`syncAllDevices`；颜色 `#AARRGGBB`。
`set` 对未知 key 直接报错——以报错为准补字段，不要猜形态。

## 探针范式（页面帧是否可信）

- `openPlay(canvas)` + `get({view:true,inspect:true})`；**SAVE 新鲜度断言**：SAVE 的 mtime 必须晚于 `lua/`
  最新改动，否则先跑 sync-save；改完 Lua 不重跑 = 测的是旧代码。
- 帧停滞/白屏时先看窗口状态与 canvasId，不要先改 Lua。
- 断言优先控件字段（`textLayout.fits`），再出图肉眼；两者都过才算 P3。

## 验收断言

```bash
# 模拟器（host-only）
node <hostRoot>/bin/gsts.mjs client:sim ...        # runCase 全绿；多画布各出图
# 本地可跑
node bin/forge.mjs qianxing validate <game-dir> --gate
node --test test/qianxing-generate.test.js
```

- 每屏出图后逐字核对（框高/框宽/层序）；`runCase` 全绿只证明逻辑与字段断言。
- 模拟器 `textWidth/fits` 是自算，**真机度量不同**：模拟器 756 的串真机更窄；判装不装得下用保守估宽 + `adaptiveFontSize`。

## 宿主不可用时怎么办

| 本地可做 | 必须宿主 |
| --- | --- |
| 控件树、Lua、节点图规格、图元模板 GIA（shapefit gia/lua/validate） | 模拟器试玩（`client:sim` / MCP）、模板导入、索引回读 |

缺宿主时报：`sim:import` / `client:sim` 不可用 → 走编辑器/GIL 路线或真机；产物写「模拟器未验」。

## 已知限制

- 模拟器预览只给图元 `100001–100006`，其余 imageId 显示缺失框（预览限制，不是 Lua 错误）。
- 模拟器与真机的键位/模板索引/字号/断言通道都有差异（见 `lua-ui.md` 差异表）。
- 上游插件技能（`qxqy-simulator`、`qxqy-game-studio`）是参考对象，不保证本机安装。

## 来源

- 宿主：`simulator-2d-route/SKILL.md`（三条生产线、画布、`client:sim` 动作、领域规则、真机差异）@ 93957ae5。
- 套件：`docs/QIANXING-GUIDE.md`、`docs/SHAPEFIT.md`、`qianxing/knowledge/ui-controls.json`。

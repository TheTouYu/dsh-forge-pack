# qianxing/shapefit · 图元拟合模块契约（v1）

> 目标：把一张图片用**少量基础图元**（椭圆/矩形/三角形）拟合成**客户端图片控件模板**（容器节点 + 图片子控件，
> 静态图 100001/100002/100003），并可导出 Lua / JSON / PNG 预览。模块自持管线；拟合算法后端可替换。

## 0. 边界与依赖

- 运行环境 Node ≥ 20；模块**零运行时依赖**（只用 node: 内置）。
- 唯一外部依赖 = 拟合后端可执行文件 `primitive`（fogleman/primitive，MIT），按标准流程安装：
  `E:\tools\go\bin\go.exe` 已装（Go 1.27.4，用户 PATH 已登记 `E:\tools\go\bin` 与 `%USERPROFILE%\go\bin`），
  `go install github.com/fogleman/primitive@latest` → `%USERPROFILE%\go\bin\primitive.exe`。
- 后端定位顺序：`GAMEFORGE_PRIMITIVE` 环境变量 → PATH 中 `primitive(.exe)` → `%USERPROFILE%\go\bin\primitive.exe`
  → `E:\tools\go\bin\primitive.exe`。找不到时抛可操作错误（提示安装命令），`doctor` 子命令打印定位结果。
- **非确定性**：upstream primitive 用时间种子，同一输入两跑结果不同。所有下游（导出/测试/预览）吃
  **一次拟合产物**（primitives JSON / 内存对象），不允许两跑字节比较当回归门。
- 明确不做（本轮）：拟合算法改研（后续读论文）、素材组 GIA（图片素材组超限/经典）、真机渲染保真验证。

## 1. 坐标与图元模型

- **规范模型 = 图像像素坐标**：原点图像左上，X 向右，**Y 向下**（与 PNG/SVG 一致）；角度单位为度，
  **屏幕上顺时针为正**（与 SVG `rotate()` 一致）。导出到千星时再换算（容器中心原点、Y 向上、CCW 为正）。
- `Primitive`（唯一规范形状，所有模块只认这个）：

```js
{
  type: "ellipse" | "rect" | "triangle", // ellipse=可旋转椭圆；rect=可旋转矩形；triangle=包围盒内的三角
  cx: number, cy: number,   // 包围盒中心（px）
  w: number, h: number,     // 包围盒宽高（px，>0）
  angle: number,            // 旋转角（deg，屏幕顺时针正；0..360 任意，导出时归一化）
  color: [r, g, b],         // 0..255 整数
  alpha: number             // 0..1
}
```

- triangle 约定：静态图 100003 视为「盒内等边三角形」，其包围盒 = w×h，默认姿态为**顶点朝上**，
  包围盒中心 = 控件中心；导出不做质心偏移（我们的模型直接以包围盒中心记录）。近似误差记入 report。
- 排序：`primitives[0]` = **最底层（先画）**，末尾 = 最顶层。导出 GIA 时 wire children 就是这个顺序（底→顶）。

## 2. 文件布局与写域（谁写谁）

```
qianxing/shapefit/
  CONTRACT.md            Lead（本文件）
  png.mjs                core：PNG 编解码（8bit RGBA/RGB/palette/gray；非隔行；编码 RGBA）
  image.mjs              core：载入/保存/缩放/复合背景/PSNR/RMSE/diff
  model.mjs              core：Primitive 规范化/校验/几何换算（质心↔包围盒、角度归一化）
  backend.mjs            core：定位 primitive、调用、解析 SVG → Primitive[]
  raster.mjs             core：抗锯齿光栅化（ellipse/rect/triangle，alpha 合成）
  metrics.mjs            core：PSNR/coverage/曲线；render 对比
  fit.mjs                core：编排（prepare→run→parse→refine→metrics→preview）
  export/gia.mjs         export：容器节点 GIA 写入器（+ 结构校验）
  export/gia-read.mjs    export：最小 GIA wire 读取器（测试用，解 Root/graph/accessories）
  export/lua.mjs         export：客户端 Lua 绘制脚本
  export/scene.mjs       export：primitives JSON + 图片编辑器 scene JSON
  export/svg.mjs         export：SVG
  cli.mjs                integration：CLI（fit/doctor/gia/lua/preview/validate）
  index.mjs              integration：公开 API 汇总
  fixtures/              core（测试小图）；fixtures/gia/ 归 Lead
  test/shapefit-core.test.js / shapefit-export.test.js / shapefit-cli.test.js  各自负责
```

## 3. 关键接口（跨模块合同，签名不可改；内部实现自由）

```js
// png.mjs
export function decodePng(bytes) -> { width, height, data: Uint8ClampedArray /* RGBA8 */ }
export function encodePng({ width, height, data }) -> Uint8Array

// image.mjs
export function loadPngFile(path) -> { width, height, data }
export function savePngFile(path, image)
export function resizeImage(image, width, height) -> image   // 面积平均（缩）/双线性（放）
export function compositeOnBackground(image, [r,g,b]) -> { width, height, data } // 透明→实底
export function psnr(a, b) -> number          // 仅比较 RGB，inf 表示完全一致
export function rmse(a, b) -> number
export function diffImage(a, b) -> image      // 放大差异，便于预览

// model.mjs
export const SHAPE_TYPES
export function normalizePrimitive(p) -> Primitive     // 校验/取整策略明确；非法抛错
export function angleDeg(deg) -> number                // 归一化到 (-180,180]
export function triangleBoxCenter(primitive) -> { cx, cy }  // 若以后用质心输入

// backend.mjs
export function findPrimitiveBinary({ env, extraPaths } = {}) -> { path, source } | null
export function probePrimitive(path) -> { ok, versionLine, raw }  // 跑 -h
export function runPrimitiveFit({ inputPngPath, outputSvgPath, count, modes, alpha, workSize, outputSize, timeoutMs }) -> { svg, command, elapsedMs }
export function parsePrimitiveSvg(svgText, { targetWidth, targetHeight }) -> { primitives, background, warnings }

// raster.mjs
export function rasterizePrimitives(primitives, { width, height, background = null }) -> { data: Uint8ClampedArray }
export function rasterizeCoverage(primitive, { width, height }) -> { bbox, coverage } // 供 refine/PSNR

// metrics.mjs
export function evaluateFit(primitives, target /*RGBA*/, { background }) -> { psnr, rmse, coverage }

// fit.mjs
export async function fitImage({ input, count = 200, modes = [3, 5], alpha = 160, workSize = 256,
  outputSize = null, background = [255,255,255], transparent = false, primitivePath = null,
  timeoutMs = 600000, refine = true, preview = true }) -> {
    width, height, primitives,
    backend: { path, command, elapsedMs, random: true, modes, alpha, workSize },
    metrics: { psnr, rmse, coverage, psnrByCount?: [{count, psnr}] },
    preview: { data, width, height } | null,
    warnings: string[]
  }
// input = PNG 文件路径 或 { width, height, data }（已解码 RGBA）

// export/gia.mjs
export function buildContainerNodeGia({ name, width, height, primitives, origin, gameVersion = "7.1.0",
  guidBase = 1073741850, assetIndexBase = 2, containerOptions }) -> Uint8Array
export function validateContainerNodeGia(bytes) -> { ok, errors, summary } // 结构级（不依赖编辑器）
// origin: { x, y } 图像像素坐标（图案原点，默认图片中心）；导出换算见 §4。

// export/gia-read.mjs
export function decodeGia(bytes) -> { root: {...}, graph: [...], accessories: [...] } // 纯 wire 读取

// export/lua.mjs
export function buildLuaScript({ name, width, height, primitives, imagePrefabId = 0, baseScale = 1 }) -> string

// export/scene.mjs
export function buildPrimitivesJson(fitResult) -> object
export function buildEditorSceneJson(fitResult) -> object

// export/svg.mjs
export function buildSvg({ width, height, primitives, background }) -> string

// index.mjs：上述全部 re-export + SHAPEFIT_VERSION
```

## 4. 容器节点 GIA 导出（D34/oracle 定谳，逐字段照做）

- 文件 = 20B 头（`len+20, 1, 0x326, 3, payloadLen` 大端 u32）+ protobuf payload + 4B 尾 `0x00000679`。
- `Root{ graph = [模板单元], accessories = [全部图片子控件], gameVersion: "7.1.0" }`；
  **filePath 默认写入**（贴合官方模板列表 GIA 形态）：`114514-<unix秒>-1073741829-\<name>.gia`；
  可用 `containerOptions.filePath` 覆盖、`filePathOmit:true` 省略（编辑器导入实测若要求必须有 filePath 就保持默认）。
- 模板根 GraphUnit：`which=70`；`info=[{guid,f501=1,f502=5},{index,f501=2,f502=6},{related{},f501=4,f502=4}]`；
  `children = 图片 GUID 数组（底→顶）`；`relatedIds = 同 children`；无 parent；`ui.content.guid` 同步。
- 图片 GraphUnit：`which=15`；`info=[guid,index]`；`parent = 模板 GUID`；`children=[]`；`relatedIds` 省略。
- 每单元 `data` 顺序：name(f12) → 类型(f14：field17{} + f501=7；条目 f501=4,f502=86) →
  transform(f11 + details.f13) → genericSlot(f73/详情 f74) →
  [模板根: containerNodeSlot(f78/详情 f79，可配置 showCursor)；图片: imageSlot(f83/详情 f84) + imageConfig(f84/详情 f85)] →
  footerSlot(f77/详情 f78)。details 前缀统一 `{f501 = data字段+2, f502 = data字段, f503=1, NodeRef{2:1,3:8,4:guid}}`。
- transform：四平台 platforms[0..3]（platformType 0 省略）；rectTransform 字段
  scale(f501)=1,1,1 / anchorMin(f502)=.5,.5 / anchorMax(f503)=.5,.5 / offset(f504) / size(f505) /
  pivot(f506)=.5,.5 / rotation(f508){f1,f2,f3}；preset 容器=25、图片=23，field504=1。
- imageSlot：`f502 = 0xAARRGGBB`（alpha 在最高字节）、`assetId = 100001/100002/100003`、`imageType = 1(Stretch)`。
- imageConfig 默认：`f502=1,f504=1,f505=1,f507=2,f508=100,border(8,8)=f511,f512=85,f513=85,fillType(f515)=1`。
- 坐标换算（模型：图像像素、Y 向下、角度屏幕顺时针）→ 容器空间（原点 = origin，Y 向上、CCW 正、单位 = 像素）：
  `cx_g = (cx - origin.x); cy_g = (origin.y - cy); angle_g = -angle_model;`
  root size = (width, height)，root offset = (0,0)，root 的四个平台布局都写同一份。
  图片 offset = (cx_g, cy_g)，size = (w, h)，pivot = (.5,.5)，rotation.z = angle_g。
- GUID 起点默认 1073741850（`0x40000000..0x403fffff` 合法区），顺序 = 模板根、图片1..N；
  `Info.index` 根=2、图片=3..N+2（唯一、>1 即可）。`validateContainerNodeGia` 必须能发现：which 错、
  children 顺序/relatedIds 缺失、parent 错、data 缺 slot、四平台缺失、颜色/asset 越界。
- 生产环境有控件数量上限未验：`count` 超过 256 时告警（不阻断）；导出 report 里写 primitives 数量。

## 5. CLI（integration 实现）

```
node qianxing/shapefit/cli.mjs doctor [--json]
node qianxing/shapefit/cli.mjs fit --input <png> [--out <dir>] [--count 200] [--modes 3,5] [--alpha 160]
     [--work-size 256] [--size 1024] [--background white|#rrggbb|transparent]
     [--name <slug>] [--primitive <path>] [--no-refine] [--json]
node qianxing/shapefit/cli.mjs gia --primitives <json> --out <dir> [--name] [--width --height]
node qianxing/shapefit/cli.mjs lua --primitives <json> --out <dir> [--prefab-id 0]
node qianxing/shapefit/cli.mjs validate --gia <file> [--json]
```
- `fit` 产物目录（默认 <cwd>/out/shapefit/<name>/）：`<name>.primitives.json`、`<name>.container-node.gia`、
  `<name>.lua`、`<name>.preview.png`、`<name>.compare.png`（原图|拟合|差异 三联）、`report.json`（指标/耗时/后端/告警）。
- 退出码：0 成功；1 拟合/校验失败；2 用法错误；3 后端缺失。
- 零依赖：不要引入 npm 包。

## 6. 验收（本轮）

1. `node --test test/shapefit-core.test.js test/shapefit-export.test.js test/shapefit-cli.test.js` 全绿；
2. `node qianxing/shapefit/cli.mjs doctor --json` 能报出本机 primitive 路径；无后端时也能给出安装指引；
3. `npm test` 全绿（新测试接入 test/*.test.js 命名规则）；
4. 端到端：一张真实图片 → 目录产物齐全；preview PSNR > 原图纯色底基线；GIA validate ok；
5. 文档：`docs/SHAPEFIT.md`（用法/安装/模板导入验证步骤/质量数据/后续算法计划）+ `qianxing/knowledge/shapefit-env.json`（环境与依赖可发现清单）。

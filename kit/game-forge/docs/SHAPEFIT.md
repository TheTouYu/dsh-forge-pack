# SHAPEFIT · 图元拟合 → 千星客户端图片控件模板

> 模块：`qianxing/shapefit`（任务卡 T-20261204-26；合流前为 lua 线 T-20261204-12，P0.5 重编号；分支 feat/qianxing-lua → 已并入 feat/qianxing-suite）
> 状态：v0.1（2026-12-04）· 契约见 `qianxing/shapefit/CONTRACT.md`
> 一句话：把一张 PNG 用**少量基础图元**（椭圆/矩形/三角形）拟合成**千星客户端「容器节点」控件模板**
> （1 个容器 + N 个图片子控件，静态图 100001/100002/100003），并可导出 Lua / JSON / PNG 预览。
> 本轮不做算法改研（读论文后自研留 §9）、不做素材组 GIA、不做真机渲染保真验收。

---

## 1. 定位与边界

| 维度 | 本模块 | 不做 |
| --- | --- | --- |
| 拟合 | 调外部后端 `primitive`（fogleman/primitive，MIT）产出 SVG，再解析成规范图元模型 | 不重写拟合算法（本轮） |
| 模型 | 唯一规范形状 `Primitive`：type/cx/cy/w/h/angle/color/alpha（图像像素坐标，Y 向下） | 不支持 bezier/polygon 图元 |
| 导出 | 容器节点 GIA（客户端图片控件模板）、Lua 绘制脚本、primitives JSON、SVG、PNG 预览/对比 | 不做图片素材组 GIA（超限/经典） |
| 依赖 | Node ≥ 20，**零 npm 依赖**；唯一外部依赖 = `primitive` 可执行文件 | 不往仓库塞二进制 |
| 验证 | 结构级：自家 GIA reader + `validate`；编辑器级：导入 + .gil 差分（§8） | 不伪造「真机通过」 |

架构分工（详见 CONTRACT.md §2）：

```
qianxing/shapefit/
  png.mjs image.mjs model.mjs      core：PNG 编解码 / 图像变换 / 图元模型
  backend.mjs raster.mjs metrics.mjs fit.mjs   core：定位并调用 primitive / 光栅化 / 指标 / 编排
  export/gia.mjs gia-read.mjs      export：容器节点 GIA 写入器 + 最小 wire 读取器
  export/lua.mjs scene.mjs svg.mjs export：Lua / JSON / SVG
  cli.mjs index.mjs                integration：CLI / 公开 API
  fixtures/ fixtures/gia/          测试小图；GIA oracle（Lead 提供）
```

数据流：`输入 PNG → fitImage()（primitive 拟合 → SVG → Primitive[] → refine → 指标/预览）
→ buildPrimitivesJson / buildContainerNodeGia / buildLuaScript / buildSvg → 产物目录`。

## 2. 快速开始

前置：确认后端可用（§3 安装）。

```bash
# 1) 体检：报 Node、模块就绪度、primitive 路径；缺失时给安装指引（退出码 3）
node qianxing/shapefit/cli.mjs doctor --json

# 2) 拟合一张图（默认 count=200、modes 3,5、256 工作分辨率；实际图元见 §4 count 口径）
node qianxing/shapefit/cli.mjs fit \
  --input assets/dist/bg_nebula.png \
  --count 200 \
  --name nebula \
  --json

# 3) 看产物（默认 out/shapefit/nebula/）
#    nebula.primitives.json  nebula.container-node.gia  nebula.lua
#    nebula.preview.png  nebula.compare.png  report.json

# 4) 结构校验（可对任意 GIA 重复执行，不依赖编辑器）
node qianxing/shapefit/cli.mjs validate --gia out/shapefit/nebula/nebula.container-node.gia
```

也可经 forge 调用（参数原样转发）：

```bash
node bin/forge.mjs qianxing shapefit fit --input assets/dist/bg_nebula.png --count 120 --name nebula
node bin/forge.mjs qianxing shapefit doctor --json
# 注意：forge 的全局 --help 会被上层截获；看 shapefit 帮助用
#   node bin/forge.mjs qianxing shapefit            （无参打印用法）
#   node qianxing/shapefit/cli.mjs --help
```

## 3. 安装拟合后端（标准流程）

本机事实（2026-12-04 实测，可发现清单见 `qianxing/knowledge/shapefit-env.json`）：

| 项 | 值 |
| --- | --- |
| Go | 1.27.4 windows/amd64，`E:\tools\go\bin\go.exe` |
| primitive | `C:\Users\Administrator\go\bin\primitive.exe`（4,525,568 B，sha256 `03a6035d…`） |
| PATH | **当前会话未生效**（`where primitive` / `where go` 均失败）→ 实际命中 `%USERPROFILE%\go\bin` 回退 |

标准安装（任意 Windows 机器）：

```powershell
# 1) 装 Go（若未装），勾选 Add to PATH；或手动把 E:\tools\go\bin 加入用户 PATH
# 2) go install 产物落在 %USERPROFILE%\go\bin
go install github.com/fogleman/primitive@latest
# 或用全路径，避免 PATH 未生效：
E:\tools\go\bin\go.exe install github.com/fogleman/primitive@latest

# 3) 验证（该工具没有 -version 旗标，-h 打印 Usage 即正常）
"%USERPROFILE%\go\bin\primitive.exe" -h

# 4) 本模块探测
node qianxing/shapefit/cli.mjs doctor --json
```

后端定位顺序（CONTRACT §0，缺一不可）：`GAMEFORGE_PRIMITIVE` 环境变量 → `PATH` 中
`primitive(.exe)` → `%USERPROFILE%\go\bin\primitive.exe` → `E:\tools\go\bin\primitive.exe`。
二进制在非标准位置时：

```bash
set GAMEFORGE_PRIMITIVE=D:\tools\primitive.exe     # 当前终端；持久化用 setx
```

离线机器：不要在仓库里放二进制；把 `primitive.exe` 拷到上表任一候选路径，或设置
`GAMEFORGE_PRIMITIVE` 指向它。没有后端时 `fit` 退出码 3 并打印安装指引，`doctor` 也会列
「候选路径是否存在」帮助定位。

> 非确定性提醒：upstream primitive 用**时间种子**，同一输入两跑结果不同。所有下游只吃
> **一次拟合产物**（`*.primitives.json` 或内存对象）；不要用「两次拟合字节一致」当回归门。

## 4. CLI 参考

```
node qianxing/shapefit/cli.mjs doctor [--json]
node qianxing/shapefit/cli.mjs fit --input <png> [--out <dir>] [--count 200] [--modes 3,5]
     [--alpha 160] [--work-size 256] [--size 1024] [--background white|black|#rrggbb|transparent]
     [--name <slug>] [--primitive <path>] [--no-refine]
     [--file-path <path> | --no-file-path] [--json]
node qianxing/shapefit/cli.mjs gia --primitives <json> --out <dir> [--name] [--width --height]
     [--file-path <path> | --no-file-path] [--json]
node qianxing/shapefit/cli.mjs lua --primitives <json> --out <dir> [--prefab-id 0] [--json]
node qianxing/shapefit/cli.mjs validate --gia <file> [--json]
```

- `fit` 产物目录默认 `<cwd>/out/shapefit/<name>/`（`<name>` 默认取输入文件名）。
- `modes`：1=triangle，2=rect，3=ellipse，4=circle（椭圆），5=rotated rect，7=rotated ellipse；
  6=bezier/8=polygon 超过本模块图元模型，CLI 直接报用法错误。
- **count 口径**：上游 primitive 多模式（如默认 3,5）会把请求的 count 拆给各模式，实际图元数 =
  `count + 1`（第一段模式多 1 个），再加 1 个背景 rect（见 §5）。权威值看 `report.json` 的
  `parse.primitives`，**不要假设等于 --count**。
- **背景语义**：primitive 会自选背景色写进 SVG 根 rect（如深色图取均值深色），拟合指标/预览一律以
  **该自动背景**为基准（`report.backend.background` 透出），保证 PSNR 不被白底污染。
  `--background` 只用于：透明（RGBA）输入在拟合前压平、以及 `transparent` 模式的透明底标记；
  它不会覆盖 primitive 自动选的背景色（fit 会在 warnings 里说明实际生效背景）。
- `--background transparent`：primitives 不含背景 rect，preview 透明；GIA 颜色 alpha 仍按图元 alpha 写。
- **GIA filePath**：默认写官方模板列表字段 `Root.filePath = 114514-<unix秒>-1073741829-\<name>.gia`
  （含时间戳 → 同输入两次导出字节不同；字节回归请用 `--file-path` 固定，或 `--no-file-path` 省略）。
  `--file-path` 必须符合官方格式 `UID-TIME-ID-\<文件名>.gia`，格式非法 CLI 直接报用法错误（退出码 2）。
  `--no-file-path` 回到旧合同行为（不写该字段），validate 两种都接受。
- `gia` / `lua` 从**已有 primitives JSON** 重新导出（不重跑拟合，天然确定性）：适合「拟合一次、
  反复调导出参数」，也适合把旧结果重新导成模板。
- 退出码：`0` 成功 · `1` 拟合/校验失败 · `2` 用法错误 · `3` 后端缺失或模块未就绪。
- 运行测试：`node --test test/shapefit-cli.test.js`（+ core/export 两份测试）。

## 5. 产物说明

| 产物 | 内容 | 用途 |
| --- | --- | --- |
| `<name>.primitives.json` | version/name/image/backend/metrics/primitives | 确定性重导出（`gia`/`lua` 的输入）；存档 |
| `<name>.container-node.gia` | 客户端「容器节点」控件模板：1 容器 + (1 背景 + N 前景) 图片子控件 | **导入编辑器 → 存为图片控件模板**（§8） |
| `<name>.lua` | 客户端绘制脚本（每图元 InstantiateClientUIControl；静态图 100001/2/3） | 挂客户端容器节点用；需填 `IMAGE_PREFAB_ID` |
| `<name>.preview.png` | 拟合结果光栅化 | 直接看拟合质量 |
| `<name>.compare.png` | 原图 \| 拟合 \| 差异 三联 | 肉眼验收 |
| `report.json` | 图元数/指标/后端（含 background）/耗时/文件清单/校验结果/warnings | 机器可审计 |

坐标与 GIA 结构（CONTRACT §1/§4）：

- 模型：图像像素坐标，原点左上，**Y 向下**，角度单位度、屏幕**顺时针**为正；`primitives[0]` 最底层。
- **背景 rect**：非透明模式下 primitive 会输出一张整幅背景矩形，解析后作为 `primitives[0]`（core
  内存对象带 `isBackground:true` 标记；写进 primitives JSON 时该标记被 schema 过滤，但图元本身保留）。
  所以 GIA 的图片子控件数 = 图元数（含背景）；`transparent` 模式没有背景 rect。
- `coverage` 口径 = **前景图元**覆盖面积（排除背景 rect），避免背景让覆盖恒为 1。
- GIA 容器空间：原点 = 图案原点（默认图片中心），**Y 向上**、**逆时针**为正；导出换算
  `cx_g = cx - origin.x`，`cy_g = origin.y - cy`，`angle_g = -angle`。
- 容器尺寸 = 图片像素尺寸（不拉伸全屏）；每个图元一个图片控件，颜色 `0xAARRGGBB`（alpha 在最高字节），
  四平台布局同步写入。
- GIA 文件 = 20B 头 + protobuf payload + 4B 尾；GUID 默认从 1073741850 起，模板根 Info.index=2、
  图片 3..(P+2)（P = primitives 数，含背景）。
- `Root.filePath` 默认写官方模板列表字段（见 §4 的 `--file-path`），可用 `--no-file-path` 省略。
- 生产环境控件数量上限**未验**：图元数 > 256 时 CLI 只在 report/warnings 里告警，不阻断。

## 6. 质量指标与「更少图元拟更高清」判据

- `PSNR`：RGB 通道峰值信噪比（dB，∞ = 完全一致）；`RMSE`：均方根误差（0..255）；`coverage`：
  **前景图元**覆盖面积占比（排除背景 rect）。
- **基线判据**：拟合结果 PSNR 必须高于「原图纯色底」基线——用原图均值色铺满当拟合结果算出的 PSNR。
  低于基线的拟合没有意义（说明图元没带来信息）。
- **少图元判据**（本轮给判据、不给算法）：固定输入比较 PSNR/RMSE 与图元构成；同一 PSNR 档位下取
  count 更小者；相邻 count 档 PSNR 提升 < 1 dB 视为饱和，应换 mode/alpha/工作分辨率而不是继续堆图元
  （模板控件数越少越安全）。
- 本轮实测（2026-12-04，本机 Windows / primitive go install 版；耗时含并行负载，仅作数量级参考）：

| 输入（尺寸） | 请求 count | 实际图元 | PSNR (dB) | RMSE | coverage | 后端耗时 |
| --- | --- | --- | --- | --- | --- | --- |
| calib-256（256×256，黑底白圆） | 32 | 33 | 40.72 | 2.35 | 0.980 | 1.57s |
| calib-256 | 64 | 65 | 46.40 | 1.22 | 0.984 | 5.55s |
| icon-256（256×256，图标） | 100 | 101 | 28.06 | 10.08 | 0.925 | 5.89s |
| poster-512（512×512，海报） | 32 | 33 | 21.26 | 22.04 | 0.730 | 1.60s |
| poster-512 | 100 | 101 | 24.54 | 15.13 | 0.852 | 2.82s |
| poster-512 | 256 | 257 | 27.60 | 10.63 | 0.928 | 6.14s |
| bg_nebula（360×640，深色星云） | 100 | 101 | 30.14 | 7.93 | 0.649 | 3.66s |
| bg_nebula | 200 | 201 | 30.89 | 7.28 | 0.704 | 6.02s |

纯色底基线（同图，空白对照）：

| 输入 | 白底 PSNR | 均值色 | 均值色底 PSNR |
| --- | --- | --- | --- |
| calib-256 | 0.09 | [5,5,5] | 17.33 |
| icon-256 | 1.74 | [35,61,63] | 13.81 |
| poster-512 | 4.64 | [194,114,72] | 12.82 |
| bg_nebula | 1.09 | [24,21,49] | 22.40 |

读数与判据落地：

- 全部 8 行 PSNR **显著高于均值色基线**（验收 §6.4 在本机通过）；深色星云 30.1 dB vs 基线 22.4 dB
  是背景语义修复后的结果（修复前误用白底渲染只有 10.9 dB，见 §10）。
- 饱和示例：bg_nebula 100→200 只 +0.75 dB（< 1 dB）→ 该图选 ~100 图元即可；poster 32→100 +3.28 dB、
  100→256 +3.06 dB → 仍在爬升，属「细节图」需要更多图元；calib 类几何图标 32 图元已 40+ dB。
- 注意实际图元比请求多 1（背景 rect + 上游多模式拆分），评估模板控件数时把背景算进去。

复现：

```bash
# 单次拟合的指标都在 report.json；批量对比时逐个 fit，再汇总 report.json.metrics
node qianxing/shapefit/cli.mjs fit --input <png> --count 100 --name c100 --json
node qianxing/shapefit/cli.mjs fit --input <png> --count 200 --name c200 --json
node qianxing/shapefit/cli.mjs fit --input <png> --count 400 --name c400 --json
```

## 7. 公开 API（index.mjs）

```js
import {
  fitImage, buildContainerNodeGia, validateContainerNodeGia, buildLuaScript,
  buildPrimitivesJson, buildEditorSceneJson, buildSvg, decodeGia,
  findPrimitiveBinary, parsePrimitiveSvg, rasterizePrimitives, evaluateFit,
  SHAPEFIT_VERSION,
} from "./qianxing/shapefit/index.mjs";
```

签名以 CONTRACT.md §3 为准。CLI 是覆盖「拟合 → 导出 → 校验」的最薄集成；做批量/自定义管线时直接用
`fitImage` + 各 `build*`。

## 8. 容器节点模板导入编辑器 + 差分验证（用户照做）

> 目标：证明我们的 `<name>.container-node.gia` 能被千星编辑器**导入成图片控件模板**，且模板内
> 控件结构（数量/层序/颜色/尺寸/旋转/四平台布局）与导出值一致。
> 证据分层：结构校验（我们）→ 编辑器导入（用户操作）→ .gil 差分（我们）→ 实例化/真机（后续）。

### 8.1 准备（一次性）

1. 记下宿主目录（本机 `E:\h\genshin-ts`）与游戏存档目录（本机
   `C:\Users\Administrator\AppData\LocalLow\miHoYo\原神\BeyondLocal`）。
2. 换一个**空图/测试图**操作（避免污染正式存档）。地图显示名以编辑器内为准；本机可用
   「QAX API 测试台」（地图 id 1073741852）或新建空图。
3. 确认 GIA 结构校验通过：`node qianxing/shapefit/cli.mjs validate --gia <file>` → 退出码 0。
4. 本机**没有 python**（历史差分脚本 `gil-quick-diff.py` / `quickstart_diff.py` 跑不了）：快照用 `cp`，
   差分用宿主仓库的 **Node 工具**（`tools/gil-ui-diff.mjs` / `tools/qax-diff.mjs`）。

### 8.2 导入（用户在编辑器做）

1. 打开千星编辑器 → 打开测试地图（本机「QAX API 测试台」地图 id 1073741852，或 GF验收01 1073741847）。
2. **把 `<name>.container-node.gia` 放进游戏 export 目录**（用户确认的导入前置；编辑器只在导出目录里看得到文件）：
   `C:\Users\Administrator\AppData\LocalLow\miHoYo\原神\BeyondLocal\Beyond_Local_Export\`
   （已放：`icon-256.container-node.gia`、`poster-512.container-node.gia`；覆盖同名文件前先删旧文件）。
3. 用「导入资产 / 导入 GIA」入口导入该文件（入口名称随版本可能不同——node-graph GIA 与客户端控件模板 GIA 都走同一个「导入 GIA 资产」）。
4. 保存地图（Save_Level），等编辑器落盘完成。
5. 告诉 Agent：「导入完成，已保存，用的是地图 <id>」。
6. （模板复用验证，可选但推荐）在编辑器里把刚导入的模板**使用**一次（放进默认布局或某个容器节点下），
   缩放/旋转各改一点再保存；这证明模板可实例化。

### 8.3 差分（Agent 做，用户在旁配合）

> 本机**没有 python**：宿主历史 python 差分脚本（gil-quick-diff.py / quickstart_diff.py）不可用；
> 快照用 `cp`，记录级差分用宿主仓库的 Node 工具 `tools/qax-diff.mjs`（零依赖，root9 默认处理）。

**导入前**（Agent 做）：复制测试图 .gil 的 before 快照。存档路径形如
`<存档目录>\Beyond_Local_Save_Level\<mapId>\<mapId>.gil`（存档目录本机
`C:\Users\Administrator\AppData\LocalLow\miHoYo\原神\BeyondLocal`）。

```bash
mkdir -p experience/evidence/2026-12-05-shapefit-import/before
cp "<存档目录>/Beyond_Local_Save_Level/<mapId>/<mapId>.gil" \
   experience/evidence/2026-12-05-shapefit-import/before/<mapId>.gil
```

用户导入并保存后（Agent 做 after 快照 + 差分）：

```bash
mkdir -p experience/evidence/2026-12-05-shapefit-import/after
cp "<存档目录>/Beyond_Local_Save_Level/<mapId>/<mapId>.gil" \
   experience/evidence/2026-12-05-shapefit-import/after/<mapId>.gil

cd E:/h/genshin-ts
node tools/qax-diff.mjs <before.gil> <after.gil> --root 50 --json   # root9 默认，加 root50=脚本登记表
# 可选（需 npx tsx + gsts CLI 可用）：node tools/gil-ui-diff.mjs <before.gil> <after.gil> --json
```

> 实测（2026-12-05）：地图 1073741852；before 448,738B / after 518,484B（+69,746B）；
> root9 记录 33→118、root50 6→6 无变化。结果见 `experience/evidence/2026-12-05-shapefit-import/REPORT.md`。

判据按「记录集」比，不按文件 sha 比（编辑器打开/保存会重写字节与 root46 审计戳）。

### 8.4 判据（PASS/FAIL 要写清楚）

差分结果里检查：

| # | 判据 | PASS 形态 |
| --- | --- | --- |
| 1 | 记录集增量 | root9 新增 N+2 条控件记录：1 条**无 parent**（模板根，容器节点）+ 1 条背景图元图片控件（非透明导出）+ N 条前景图元控件；`transparent` 导出的 GIA 没有背景控件（N+1 条） |
| 2 | 层序 | 模板根 children/成员表顺序 = 我们导出的底→顶顺序（对比 §5 的 primitives 顺序；第一张通常是整幅背景图片控件） |
| 3 | 内容块 | 每条图片控件的内容块与 GIA 源记录**字段级一致**（GUID/成员表/模板序号会被编辑器重编号，名字去重可能加 `_1`） |
| 4 | 类型/颜色 | 静态图 assetId ∈ {100001,100002,100003}；颜色 `0xAARRGGBB` 与 report 一致；四平台 layout 都在 |
| 5 | 脚本 | root50 无变化（纯模板导入不该动脚本；若变了说明导入入口不对） |
| 6 | 模板序号 | 新模板获得图内全局自增序号（2026-12-05 实测读的是模板记录 `info{f501=2,f502=6}` 的 value；旧记 `f502[12]` 未复现）；记下模板根**导入后的真实 GUID** |
| 7 | 可实例化（可选） | 8.2 步骤 5 后出现「type3 实例根」（`info{f501=3,f502=3}`），模板 `info.related` 反指实例；实测实例是**深拷贝**、挂在 `ClientUIPrototypeHierarchyRoot` 下，拖进布局才进布局成员表 |
| 8 | 噪声 | root46 审计时间戳变化属正常；编辑器打开/保存会改文件 sha 但不改记录集——**判据按记录集比，不按 sha 比** |

### 8.4.1 实测结论（2026-12-05，地图 1073741852）

导入 `icon-256.container-node.gia`（41 图元 = 1 背景 + 40 前景）并保存；用户确认「模板控件里看到了图元」。
差分为 `node tools/qax-diff.mjs before.gil after.gil --root 50 --json`。

| # | 判据 | 结果 | 读数 |
| --- | --- | --- | --- |
| 1 | 记录集增量 | PASS | 模板根 **1073742515**（parent=null）+ 41 图片控件（2516..2556）；report.options.count=40、parse.primitives=41 |
| 2 | 层序 | PASS | 子记录顺序 = GIA children 1851..1891 顺序；首张 256×256 背景矩形 100001 / 0xFF233C3F = report.background [35,60,63] |
| 3 | 内容块 | PASS | 41/41 子控件内容字段级 deepEqual（GUID / Info.index 归一化）；名字 1..41 未去重 |
| 4 | 类型/颜色/布局 | PASS | assetId 100001×21 / 100002×20（均在 {100001,100002,100003}）；颜色逐条一致；每条 4 平台 layout |
| 5 | 脚本 | PASS | root50 6→6，新增/删除/修改全 0 |
| 6 | 模板序号 | PASS | 导入后模板 GUID=1073742515；模板序号 index=2（probe_text_tpl=1）；root9 packedIndex 新增 2515 |
| 7 | 可实例化 | PASS | type3 实例根 1073742558（icon-256，41 子记录与模板 41/41 一致）+ 1073742557（probe_text_tpl）；模板 info.related 反指实例 |
| 8 | 噪声 | PASS | root46 未变；root21 5B→6B（编辑器簿记）；root9 11,987B→81,731B |

证据：`experience/evidence/2026-12-05-shapefit-import/`（before/after .gil + sha + 导入 GIA + report + REPORT.md）。

### 8.5 已知语义（来自宿主既有差分证据，避免重复踩）

- **导入会重分配 GUID**：GIA 里的 GUID 只是源端编号；导入后以 .gil 读为准。用 Lua 的
  `IMAGE_PREFAB_ID` 时必须用**导入后的真实模板 GUID**，不能用 GIA 里的源 GUID。
- **导入的控件进「控件模板」区，不进布局**：导入后 `script.object` 上 `GetChild` 取不到模板内控件；
  要让运行时可见，必须把模板「使用」到布局（实例化）。
- **「使用模板」的实测形态（2026-12-05）**：模板根（type 7，parent=null）的 `info.related` 指向一个
  **type3 实例根**（`info{f501=3,f502=3}`）；实例根挂在 `ClientUIPrototypeHierarchyRoot`（本图 1073742501）下，
  并把模板 41 个子控件**深拷贝**成新 GUID 的记录（内容字段级一致）。实例根不在默认布局 1073741825 的成员表里——
  要游戏内可见仍需把实例拖进布局。
- **重名去重**：容器模板名重复时编辑器加 `_1`；容器节点名不去重。
- **模板索引 = 模板根的图内 GUID**（宿主已确证：`InstantiateClientUIControl` 的模板索引就是模板记录 GUID）。
  本文实测：导入后模板 GUID=**1073742515**（模板序号 index=2）；模板记录也进 root9 顶层 packedIndex。
  运行时 `InstantiateClientUIControl` 用这个 GUID 仍待真机验证。
- **背景图片控件**：非透明导出的模板里，最底层是一张整幅背景图片控件（来自 primitive 自动背景 rect）；
  它不是多出来的图元，导入后不要删（删了背景会变透明/变色）。
- 取证工具注意：`tools/diff-gil-files.ts` 只覆盖 NodeGraph/CompositeDef，**不看 root9 UI 记录**——用
  宿主仓库的 `tools/qax-diff.mjs`（零依赖、推荐）或 `tools/gil-ui-diff.mjs`（需 npx tsx）。本机无 python，
  python 差分脚本不可用。

> 本轮状态（2026-12-05）：**编辑器导入 + .gil 差分已执行**——八判据 1-8 全 PASS（§8.4.1）；
> 真机渲染 / 布局内可见仍未验，报告里不得写「真机通过」。

### 8.6 证据归档

已完成（2026-12-05）：`experience/evidence/2026-12-05-shapefit-import/` 存 before/after .gil（含 `.sha256`）、
导入用的 GIA、`report.json`、`diff-summary.json` 与 `REPORT.md`；`project/journal/` 记一条（判据 1-8 全 PASS）。
差分输出可由两份 .gil 用同一命令重放（不重复存 1.5MB JSON）。真机截图/日志另记，别把「编辑器导入成功」写成「真机通过」。

## 9. 后续算法优化计划（本轮不做）

目标：**更少图元拟更高清图**。本轮只搭「可替换后端」管线；算法研究在下一里程碑，先读论文再自研，
禁止无依据改参比经验数字。

候选方向（按预期收益排序）：

1. **感知/结构指标驱动搜索**：把 PSNR 换成「边缘结构 + 感知误差」混合目标（SSIM/边缘对齐），
   避免图元堆在平坦区域、边缘锯齿化。
2. **初始化与覆盖**：按目标图边缘/显著区放置首批图元（coverage-aware seeding），减少需要靠随机搜索
   才发现的结构；背景图元先铺底再细化。
3. **颜色闭式重解 + 形状局部搜索交替**：保留 refine 的闭式 color/alpha，加入形状参数（cx/cy/w/h/angle）
   的局部爬山；对三角形尝试「盒内最优顶点」而不是固定等边。
4. **多尺度/分区域拟合**：大图先低分辨率布局、再局部高分辨率细化（quadtree 式预算分配）；
   与 `--work-size` / `--size` 参数联动。
5. **模板控件数预算**：把「N 图元」当资源预算，在 PSNR-图元数曲线上自动选饱和点（§6 判据），
   给 `fit` 增加 `--target-psnr` / 自动 count 能力。
6. **性能**：多次 primitive 并行（已有 `-j`）+ 结果合并/择优；WASM/本地化后端接入留接口
   （backend.mjs 已是进程边界，替换不动上游）。

里程碑建议：M1 论文与基线（复现 2-3 篇，量化 PSNR/图元数）；M2 感知指标与初始化；M3 形状优化；
M4 预算自动化；每步都要有「同图同 count 对比 PSNR ≥ 本轮基线」的回归数据。

## 10. 已知限制与风险

- primitive 非确定性（时间种子）：拟合结果不可字节复现；回归用指标/结构，不用字节。
- 三角形按**包围盒**建模：与静态图 100003 的盒内三角形姿态一致，但 primitive 的三角形顶点不一定
  等边，近似误差只记 report 告警，没有拟合修正。
- GIA 控件数量上限、编辑器导入真机可用性**未验**：先小图元数（≤64）验证模板导入，再放大。
- 编辑器导入入口与版本相关；本轮只给流程与判据，导入菜单名以用户当前编辑器为准。
- 环境变量 `%USERPROFILE%` 在受限会话里可能缺失；`doctor`/`fit` 通过 env 注入仍应能工作。
- `fit` 的 `--modes 6/8`（bezier/polygon）被拒绝：超出本项目图元模型，静默丢弃会更危险。
- **count 口径**：实际图元 = 请求 count + 1（上游 primitive 多模式拆分第一段多 1）+ 1 背景 rect；评估模板
  控件数（图元数 = 控件数）时把背景算进去。权威值看 `report.json.parse.primitives`。
- **GIA 字节非确定性**：默认 `Root.filePath` 含 unix 秒时间戳，同一输入两次导出字节不同；字节级回归/快照
  请传 `--file-path` 固定（或 `--no-file-path`）。这条是 Lead 决策（官方模板列表字段），与合同 §4「不写 filePath」
  的差异以本节为准。
- **背景语义**：primitive 自动选背景色写入 SVG 根 rect，拟合指标/预览以它为准；`--background` 只用于透明输入
  压平与 `transparent` 标记。修复前深色图误用白底评分（360×640 星云 count=100 仅 10.9 dB），现值 30.1 dB。
- **coverage 口径**：排除背景 rect（前景覆盖）。深色大图 coverage 0.6-0.7 属正常，不代表拟合失败；
  看 PSNR/compare.png 判断。
- **编辑器导入已验证、真机渲染未验**（2026-12-05）：7.2 编辑器导入成功，模板内 41 控件字段级一致（§8.4.1）；
  实例未放进布局、`InstantiateClientUIControl` 运行时索引与真机渲染仍待验证。

## 11. 自动导入与运行时交互测试（2026-12-05）

- **自动导入（不再需要编辑器点导入）**：`qianxing/shapefit/import.mjs` 把 GIA 直接写成 .gil 记录——模板根（parent=null、进 root9 f501 索引、index 全图自增）+ 子记录（f504=模板根）+ 容器实例（模板子树深拷贝、f504=容器、插到容器 children 首位、info 只留 guid）。内容只重映射 GUID/index/children/parent/nodeRef，data 字段级不动。
- 实测：watercolor-1280（141 控件）与 girl-400c（401 控件）均用该路径落地；girl-400c 模板 1073742952 / 实例 1073743354，401/401 子控件与 GIA 归一化后 deepEqual，`assets:ui container discover` 可读。
- **运行时交互测试**：见 `qianxing/shapefit/examples/runtime-test/`。全屏按 `GetUICanvasSize()` + **每侧 H/8 出血**（对齐 lua-2d-ui-game-build 06-layout §8 / platform.fillBackdrop），公式 `scale = max((W+2*pad)/baseW, (H+2*pad)/baseH)`，写入后回读 `localScaleX`（误差 >0.01 判失败）；反弹用两个无限 TweenSequence 分别跑 x/y，不依赖 OnUpdate。
- 未验：401 控件（>256）上限、运行时模板实例化（重建按钮）、标签在图元之上的可见性（正在收敛）。

## 11. 来源与许可

- 拟合后端：[fogleman/primitive](https://github.com/fogleman/primitive)（MIT），本模块不内嵌其代码。
- 思路参考：[1475505/Miliastra-toolbox-primitive-shape](https://github.com/1475505/Miliastra-toolbox-primitive-shape)
  （MIT，临时 clone 在 `.scratch/ref/ref-shape`，未复制源码）；容器节点 wire 以仿真器 codec 产出的
  oracle（GPL 仓仅作 dev 对照，未入库代码）逐字段核对。
- 宿主：[TheTouYu/genshin-ts](https://github.com/TheTouYu/genshin-ts)（MIT）负责 .gia/.gil 编解码与差分工具链。
- 环境清单：`qianxing/knowledge/shapefit-env.json`；接口契约：`qianxing/shapefit/CONTRACT.md`。

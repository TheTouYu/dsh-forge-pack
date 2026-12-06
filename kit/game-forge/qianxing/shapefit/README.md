# qianxing/shapefit · 图元拟合 → 客户端图片控件模板

> 把一张图片用少量基础图元（椭圆/矩形/三角形）拟合，导出可直接导入千星奇域编辑器的
> **客户端控件「容器节点」模板 GIA**（每个图元 = 容器下的图片子控件，静态图 100001/100002/100003），
> 另附 Lua 绘制脚本、primitive JSON、SVG/PNG 预览与质量报告。

状态：v0.1（2026-12-04 起草）。算法后端当前为 fogleman/primitive（MIT，外部 CLI），
自身算法/性能优化是后续工作（读前沿论文后自研），本轮只做自有管线 + 导出 + 指标。

## 快速开始

```bash
# 环境自检（primitive 定位、Go 工具链、版本）
node qianxing/shapefit/cli.mjs doctor

# 端到端：图片 → 图元 → 模板 GIA + Lua + JSON + 预览
node qianxing/shapefit/cli.mjs fit --input path/to/icon.png --out out/shapefit/icon --count 128

# 校验已有 GIA 结构
node qianxing/shapefit/cli.mjs validate --gia out/shapefit/icon/icon.container-node.gia
```

外部依赖只有 `primitive` 可执行文件：`go install github.com/fogleman/primitive@latest`
（本机 Go 1.27.4 → E:\\tools\\go，二进制在 %USERPROFILE%\\go\\bin\\primitive.exe；
也支持 `GAMEFORGE_PRIMITIVE` 环境变量指定路径）。详见 `qianxing/knowledge/shapefit-env.json`。

## 结构

- `CONTRACT.md` — 内部契约：坐标约定、Primitive 模型、模块接口、GIA wire 定谳。
- `png.mjs / image.mjs / model.mjs / backend.mjs / raster.mjs / metrics.mjs / fit.mjs` — 核心管线。
- `export/` — 容器节点 GIA / Lua / JSON / SVG 导出与 GIA 结构读取器。
- `fixtures/gia/` — 第三方实现导出的 oracle GIA 对照样本（语义对照用）。
- 文档：`docs/SHAPEFIT.md`（用法 / 模板导入验证步骤 / 质量数据 / 后续算法计划）。

## 约定

- 规范图元模型：图像像素坐标（左上原点、Y 向下、角度屏幕顺时针正），底→顶层序。
- 导出 GIA 时换算到容器空间（中心原点、Y 向上、角度 CCW 正），容器尺寸 = 图片尺寸。
- 拟合后端非确定（时间种子）：产物以 JSON 缓存为准，不用两跑字节比较。

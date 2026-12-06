# 图片素材 → GIA / 控件模板（image）

> 来源：宿主技能 `image-css-builder/SKILL.md` 与 `image-svg-builder/SKILL.md`，加套件 `shapefit` @ 93957ae5；
> 套件侧：`qianxing/shapefit/`、`docs/SHAPEFIT.md`、`qianxing/knowledge/shapefit-env.json`。

## 何时用

- 用户给一张图片（或图片描述），希望用**有限数量的基础图元**拟合，并导入千星做图片控件/容器节点模板。
- 需要四角星/圆环/旋转三角形这类 CSS 能表达、SVG 表达不了的元素。
- 要把 2D 图标做成可复用的客户端控件模板（模板 GUID 可被实例化）。

## 输入（先问清楚）

1. **图元数量上限**（未给出就问：20 / 50 / 100）；满画布背景矩形**计入上限**。
2. **画布尺寸**（不明确就按宽高比提议，别默认正方形）。
3. 交付形态：客户端控件模板（GIA）/ Lua 绘制脚本 / 仅预览。
4. 后端：`shapefit doctor` 检查 primitive 后端是否就绪。

## 套件命令（主路径）

```bash
node bin/forge.mjs qianxing shapefit doctor
node bin/forge.mjs qianxing shapefit fit --input icon.png --count 40 --size 256
node bin/forge.mjs qianxing shapefit gia --primitives <json> --out <dir>
node bin/forge.mjs qianxing shapefit lua --primitives <json> --out <dir>
node bin/forge.mjs qianxing shapefit validate --gia <file>
```

- `fit` 产物 6 件：`<name>.primitives.json`、`<name>.container-node.gia`、`<name>.lua`、`<name>.preview.png`、
  `<name>.compare.png`、`report.json`；退出码 0/1/2/3。
- `--modes 3,5` 选择图元模式；`--background white|#rrggbb|transparent`；`--no-refine` 关闭精修。
- 导出含时间戳（`--file-path` 默认带 unix 秒）⇒ 两次导出字节不同是预期，不是不确定。

## 拟合方法（吸收自 CSS/SVG 技能）

### 先规划，后写码

1. **调色板**：3–6 个主色 + 1–2 个提亮/压暗变体，全篇复用。
2. **区域映射**：天空/主体/前景各用什么图元覆盖。
3. **图层规划**：背景 → 大色块 → 中等特征 → 小点缀。
4. **预算**：背景 1 + 大色块 ~50% + 中等 ~35% + 点缀 ~15%，留 1–2 个余量。

### 四种基础图元（CSS 侧的精确契约）

| 图元 | 写法 | 陷阱 |
| --- | --- | --- |
| 矩形 | 默认 | 无 |
| 椭圆 | `border-radius: 50%` | 正圆 = 宽高相等 |
| 三角形 | `clip-path: polygon(50% 0%, 0% 100%, 100% 100%)` | 空格位置敏感；少空格静默变矩形；只有尖朝上 |
| 圆环 | `radial-gradient(closest-side, transparent 79.5%, #f59e0b 80.5%, transparent 100%)` | 内径:外径固定 0.8；尾部 `transparent 100%` 必须保留 |

- 旋转是 CSS 相对 SVG 的独有优势：`rotate(45deg)` = 屏幕顺时针；缺 `deg` 静默按 0 处理。
- 每个图元的**旋转后包围盒必须留在画布内**，越界会触发画布自动拟合，整个构图静默错位。
- 拟合技法：大面积用旋转半透明椭圆叠色；主体用 opacity ≥ 0.9 的硬边图元；柔和只属于氛围层。

### SVG 的门（什么时候不能用）

- SVG 导入**丢弃全部旋转**；构图需要倾斜/旋转柔光时改用 CSS 形态。
- SVG 只支持轴对齐 rect、circle/ellipse、3 点 polygon；`<path>`/`<line>`/`<text>`/渐变/滤镜全部丢弃。
- 圆环无法用 SVG 表达；SVG 导出会忽略圆环并写 `Miliastra-Warning`。
- 属性逐个写在形状上，不继承；`viewBox` 必须是 `0 0 W H`，超出画布会被裁。

## 端到端示例（300×300，上限 20 图元，日落山峦）

| z | 语义 | 图元 | 颜色 / opacity |
| --- | --- | --- | --- |
| e0 | 天空底 | 满画布 rect | #f7b267 / 1 |
| e1 | 右上暖光 | 旋转 ellipse 80x60 | #f4845f / 0.3 |
| e2 | 太阳光晕 | 旋转 ellipse 240x180 | #ffe3a3 / 0.5 |
| e3 | 太阳 | circle 84x84 | #ffd166 / 0.95 |
| e4/e5 | 云 ×2 | 旋转 ellipse | #ffffff / 0.45 |
| e6/e7 | 远山 ×2 | triangle | #8d80ad、#6b6390 / 1 |
| e8 | 近山 | triangle | #4a4e69 / 1 |
| e9 | 雪顶 | 小 triangle 叠山尖 | #f8f7ff / 0.9 |
| e10 | 前景地 | rect 300x30 | #22223b / 1 |

结果 11/20 图元，余量 9 个；这个结构就是 shapefit 的 primitives 表与容器节点 GIA 的直接输入。

## shapefit 与 CSS/SVG 的对应

| 素材侧写法 | shapefit 侧 |
| --- | --- |
| 矩形 / 椭圆（CSS border-radius） | modes 中的矩形/椭圆基元 |
| 三角形（clip-path 精确串） | 原生三角形基元（静态图 100003） |
| 圆环（radial-gradient 三段式） | 圆环基元（静态图 100006） |
| 旋转 | 每个基元的 rotation（导出到 GIA 字段） |
| 半透明叠色 | 每个基元的 opacity/color |

## 输出前检查清单

- 图元数 ≤ 上限，背景计入；每个图元中心坐标非负且不超画布。
- 旋转后包围盒在画布内（`bbox = w·|cos θ| + h·|sin θ|`）。
- 三角形/圆环精确串与模板逐字一致（空格也不能变）。
- 主体硬边（opacity ≥ 0.9），氛围层才用半透明。
- 预览用 1× 并排图核对，不用 4× 放大图。

## 验收断言

- `shapefit validate --gia <file>` 结构校验通过；`report.json` 记录控件数/PSNR/模式。
- 控件数在预算内（示例档：41 / 141 / 301 / 401）。
- 编辑器导入差分：模板 GUID 与字段级一致（见 `docs/SHAPEFIT.md` §8.4.1，41/41 控件、八判据 8/8）。
- 真机渲染未验时明说「预览/结构通过，真机未验」。

## 宿主不可用时怎么办

| 本地可做 | 必须宿主/编辑器 |
| --- | --- |
| `shapefit doctor/fit/gia/lua/validate`（需 primitive 后端）、preview/compare、结构校验 | 模板导入地图（`sim:import --apply` / 编辑器差分）、运行时素材 id 映射、真机显示 |

- 后端缺失：`doctor` 退出码 3；安装指引见 `qianxing/knowledge/shapefit-env.json`。
- `image:import`（CSS/SVG → 场景）是宿主图片编辑器能力，套件不复制；在本套件里用 shapefit 或手写 JSON。

## 已知限制

- 不承诺像素资产自动转 3D 模型：资产层只给需求清单 + 2D 图标沿用 + 白盒路径。
- GIA 导入非幂等（含时间戳）；模板导入编辑器后可能重编号。
- 拟合质量看 1× 并排图，不要只看 4× 放大图（会掩盖糊/细的问题）。

## 来源

- 宿主：`image-css-builder/SKILL.md`（四图元精确契约、规划流程、旋转速查、包围盒）、
  `image-svg-builder/SKILL.md`（旋转丢弃、可导入子集、格式选择门）@ 93957ae5。
- 套件：`docs/SHAPEFIT.md`（CLI、产物、质量、导入差分）、`qianxing/shapefit/cli.mjs`。

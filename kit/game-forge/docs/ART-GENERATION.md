# 美术生成管线（ART-GENERATION）— 一张图多个素材：规范 → 生成 → 切图 → 审核

> 关联：[ART-PIPELINE.md](ART-PIPELINE.md)（来源登记 / 色板 / 像素化 / PROVENANCE）、
> [ART-BIBLE.md](../templates/game/docs/ART-BIBLE.md)（风格/比例/禁用元素/盲测标准）。
> 目标：让「生成图」变成「可程序化切分、可审核、可追溯」的游戏素材，而不是一堆候选截图。
> 铁律：内部测试全绿 ≠ 玩家满意；AI 出图 ≠ 交付美术，必须人工筛选 + 盲测（≥6/7）。

## 0. 一句话流程

```
art-plan.json + ART-BIBLE.md
  → art-generate.mjs        生成 art-requests.json（prompt + sheetSpec + output，不调 API）
  → 人工/图片模型出图         reference/generated/*.png（按 output 路径）
  → art-slice.mjs           按 sheetSpec 切帧 → frames + PROVENANCE 草案（delivered=false）
  → artkit/review.mjs       尺寸/空格/残色/格线/色板一致性审核（errors 阻塞，warnings 人工看）
  → art-pipeline.mjs        色板 + 像素预览 → palette/pixelize → 接 assetkit
  → 人工筛选 + 盲测 → 只对进构建的帧改 delivered=true
```

## 1. 文件地图

| 文件 | 作用 |
| --- | --- |
| [artkit/sheet.mjs](../artkit/sheet.mjs) | `sliceSheet`：按 sheetSpec 切图、品红去背（容差+羽化）、trim、空/越界告警 |
| [artkit/generate.mjs](../artkit/generate.mjs) | prompt 模板 + 预置 sheetSpec、`buildSheetRequest`、mock/HTTP provider、`generateSheet`、PROVENANCE 条目 |
| [artkit/review.mjs](../artkit/review.mjs) | `reviewSheet` / `reviewFrames`：生成图与切图后审核 |
| [artkit/index.mjs](../artkit/index.mjs) | 统一导出（0.2.0 起含 sheet/generate/review） |
| [templates/game/tools/art-plan.json](../templates/game/tools/art-plan.json) | 示例计划：三视图 / 表情差分 / 场景分层 / UI 图标各 1 张 |
| [templates/game/tools/art-generate.mjs](../templates/game/tools/art-generate.mjs) | 计划 + 圣经 → `art-requests.json`（不调 API、不写 key） |
| [templates/game/tools/art-slice.mjs](../templates/game/tools/art-slice.mjs) | 生成图 → 帧 PNG + frames.json + PROVENANCE 草案 |
| [test/artkit-sheet.test.js](../test/artkit-sheet.test.js) | 切图/去背/trim/越界/几何校验测试 |
| [test/artkit-generate.test.js](../test/artkit-generate.test.js) | prompt/provider/生成/provenance/review/CLI 集成测试 |

零依赖：PNG 解码复用 `artkit/ingest.mjs`，PNG 编码复用 `assetkit/png.js`，HTTP 用内置 `fetch`。

## 2. sheetSpec 契约（生成与切图共用同一份）

```json
{
  "image": "reference/generated/hero-turnaround.png",
  "cols": 3, "rows": 1,
  "cell": { "w": 128, "h": 128 },
  "margin": 16, "gap": 16,
  "keyColor": "#FF00FF", "keyTolerance": 20, "keyFeather": 20,
  "trim": false,
  "cells": [
    { "name": "front", "kind": "turnaround-front" },
    { "name": "side", "kind": "turnaround-side" },
    { "name": "back", "kind": "turnaround-back" }
  ]
}
```

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `cols` / `rows` | 必填 | 网格；阅读序 = 从左到右、从上到下 |
| `cell.w` / `cell.h` | 必填 | 单元格像素；角色/立绘建议 ≥128，UI 图标 ≥64，地砖 16 的整数倍 |
| `margin` / `gap` | 0 | 外边距/格间距；生成 prompt 会原样要求，避免切到隔壁 |
| `keyColor` | null | 背景抠色，默认品红 `#FF00FF`；null 表示不去背 |
| `keyTolerance` | 20 | RGB 欧氏距离 ≤ 容差 → 全透明 |
| `keyFeather` | =容差 | 容差..容差+羽化 之间 alpha 羽化（边缘半透明），减少硬锯齿 |
| `trim` | false | true 或 `{padding, alphaThreshold}`：裁到内容包围盒（帧记录 trim.left/top） |
| `cells` | [] | `{name, kind?, skip?}` 或字符串；不足自动命名 `cell-r#c#`，超出容量报错 |

切图返回 `{ spec, frames, warnings, source, stats }`；frame = `{ name, kind, w, h, rgba, x, y, sourceRect, trim, opaque }`。
越界单元格跳过并 warning（`strict:true` 直接抛错）；去背后为空的格也跳过并 warning。

## 3. 一图多素材规范（四类）

| 图类型 | 网格 | 单元格 | 背景 | 命名顺序 | prompt 要点 |
| --- | --- | --- | --- | --- | --- |
| 角色三视图 turnaround | 3×1 | 128×128 | 品红 | front / side / back | 同一角色、比例/发型/服饰一致；正面/侧面/背面；单主体居中 |
| 动作序列 action | 4×1 | 128×128 | 品红 | idle / run-1 / run-2 / hit | 同一画布同一比例；帧间剪影差异清晰；不要动态模糊 |
| 立绘表情差分 expression / portrait | 2×2 | 128×128 | 品红 | calm / smile / hurt / angry | 同一半身构图；只改表情；发型服饰完全一致 |
| 场景分层 scene-layers | 1×4 | 512×128 | 品红 | sky / far / mid / near | 同一地点光照；每层水平可无缝平铺；层间可叠加；避免品红邻近色 |
| UI 图标 ui-icons | 4×2 | 64×64 | 品红 | sword / potion / scroll / coin / heart / shield / map / gear | 同一套 1px 描边与视角；每格一个图标；无文字 |

通用规则：
- 一张图只放同一用途的素材（同一角色/同一场景/同一套图标），否则风格会互相污染。
- 主体占格子 60%–80%，四周留纯背景 ≥8px；禁止格线、边框、投影、文字。
- 背景色避开主体主色：品红 `#FF00FF` 是最通用的 key；若角色主色接近品红，改用 `#00FF00` 并在 sheetSpec 同步。
- 命名顺序写进 prompt（art-generate 自动拼），否则模型输出顺序随机，切图名字会错位。

## 4. prompt 模板（art-generate 自动拼，含主体/用途/布局/顺序/背景/风格/禁止）

统一结构：
```
主体：<characterSpec/subject 字段>
用途：<该图类型一句话>
画面布局：单张图片，N 列 × M 行 等分网格；每格画布 WxH 像素；格间距 G；外边距 M
阅读顺序：按从左到右、从上到下一步为 name1 / name2 / ...；每格一个居中主体，不跨格不重叠不加格线
背景：整张图统一纯色 #FF00FF，无渐变/纹理/投影/边框
风格：<ART-BIBLE 风格词 + 项目风格 + DEFAULT_STYLE>
禁止：<DEFAULT_NEGATIVE + ART-BIBLE 禁用元素>
```
- 角色示例见 `templates/game/tools/art-plan.json` 的 hero-turnaround / hero-portraits。
- 场景/UI 用 `subject` 对象（scene/time/lighting/props/items/style），不用 characterSpec。
- 风格词来自 ART-BIBLE §2（反引号词自动抽取），禁用词来自 §6；改风格先改圣经，不要每次手写 prompt。

## 5. 生成适配器（现在只做接口 + mock + HTTP，不落 key）

```js
import { buildSheetRequest, createHttpProvider, generateSheet, sliceSheet, reviewSheet } from './artkit/index.mjs';

const request = buildSheetRequest({ id: 'hero-turnaround', kind: 'turnaround', characterSpec: { name: '虹猫' }, model: 'gpt-image-1' });
const provider = createHttpProvider({ endpoint: process.env.ARTGEN_ENDPOINT });
const { png, meta } = await generateSheet(provider, request);   // meta: model/prompt/seed/createdAt/width/height
const { frames, warnings } = sliceSheet(png, request.sheetSpec); // 生成→切图同源
const review = reviewSheet(png, request.sheetSpec, { palette: ['#112233', '#445566'] });
```

| 接口 | 说明 |
| --- | --- |
| `createMockProvider({responses})` | 测试用；Buffer / `{image_base64}` / data URL / 函数；`provider.calls` 记录请求 |
| `createHttpProvider({endpoint, apiKey?, model?, headers?, timeoutMs?})` | 内置 fetch POST JSON：`{model, prompt, negative_prompt, ...providerOptions}` |
| 响应 | `{image_base64}` / `{b64_json}` / `{data:[{b64_json}]}` / `{image_url}`（下载图片时不带 API key） |
| `generateSheet(provider, request)` | 统一返回 `{png, meta}`；非 PNG/超时/非 2xx 明确报错 |
| `buildGenerationProvenance(...)` | 每帧一条 `ai-generated` 记录（model/prompt/seed/sourcePath），交付前人工改 delivered |

安全红线：API key 只从参数或 `ARTGEN_API_KEY` / `GAME_FORGE_ART_API_KEY` 读，保存在闭包；不写盘、不日志、不进错误信息（错误里自动 `[redacted]`）。

## 6. 成本控制

1. **一张图多格**：三视图 3 素材/张、表情 4、UI 8，单素材成本摊薄一个数量级。
2. **先草图后精修**：低分辨率/少步数先筛构图与比例，选中后再高分辨率重出，不直接批量精修。
3. **批量筛选**：同一 prompt 4–8 个 seed，用 review warnings 先淘汰（空格/残色/越界/色板偏离），再人工看。
4. **复用圣经**：风格词、禁用词、色板只在 ART-BIBLE 维护；改一处全体生效，避免逐张调 prompt。
5. **失败不重抽**：先修 sheetSpec/prompt（比例漂移、格线）再重出，否则每次都在为同一问题付钱。

## 7. 命令速查

```bash
# 1) 计划 + 圣经 → 生成请求（不调 API，无 key 也可跑）
node templates/game/tools/art-generate.mjs --dry-run
node templates/game/tools/art-generate.mjs            # 写 tools/art-requests.json

# 2) 人工/模型出图到 plan 里的 output 路径后：切图 + PROVENANCE 草案
node templates/game/tools/art-slice.mjs --dry-run
node templates/game/tools/art-slice.mjs               # 写 frames + project/assets/PROVENANCE.json

# 3) 色板/像素预览（复用已有管线）
node templates/game/tools/art-pipeline.mjs --dry-run

# 4) 自测
node --test test/artkit-sheet.test.js test/artkit-generate.test.js
```

退出码：0 成功；1 参数/解码/schema/一张图都没切出来。PROVENANCE 草案校验不过不写盘。

## 8. 常见失败与修法

| 症状 | review 报什么 | 修法 |
| --- | --- | --- |
| 品红紫边/残色 | 残色 warning（容差 1–3 倍区间像素） | 加 keyFeather、换背景色、局部二次去背；主体主色接近品红就换 `#00FF00` |
| 格线/边框残留 | 格线/留白区非背景像素 warning | prompt 明确「不添加格线/边框」；生成后用 margin/gap 设 0 并裁边，或人工擦除 |
| 主体跨格/比例漂移 | 越界 error、空格 warning | 降低主体占比、明确「每格一个居中主体」；换用更大单元格重出 |
| 空格 | 单元格去背后为空 warning | seed 重出；检查 keyColor 是否把主体也吃掉了（调小容差） |
| 风格不一致 | 调色板一致性 warning | 回到 ART-BIBLE 收敛风格词；同一批图共用一个 prompt 前缀 |
| 尺寸不对 | 尺寸与 sheetSpec 不一致 warning | 生成尺寸按 sheetSpec 计算值出（宽=margin×2+cols×cellW+(cols-1)×gap），或切图接受左上角对齐 |
| 切图名字错位 | 帧名与预期不符 | 检查生成图阅读顺序；cells 顺序必须与 prompt 一致，必要时人工重排 |
| 切出的帧 < 最小可辨识尺寸 | 尺寸/不透明像素 warning | 单元格 ≥16（角色/立绘建议 128）；内容至少占 60% 格子 |

## 9. 验收自检

- `node --test test/artkit-sheet.test.js test/artkit-generate.test.js` 全绿（切图/去背/trim/越界、mock+HTTP provider、provenance、review、CLI 集成）。
- `node templates/game/tools/art-generate.mjs --dry-run` 能对仓库示例输出 4 张图的 prompt 与 sheetSpec。
- 随机抽一张生成 sheet 跑 `art-slice --dry-run`：帧数 = 计划格数，warning 为空或都能解释。
- PROVENANCE 草案 `sourceType=ai-generated`、有 model/prompt/seed；`delivered=false` 待人工验收。
- 交付前：盲测 ≥6/7 通过 + license 补齐 + 占位符 delivered 永远 false。

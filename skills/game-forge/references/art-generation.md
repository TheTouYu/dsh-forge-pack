# 美术生成执行版（一图多素材 → 切图 → 审核）

> 触发：要生成角色/立绘/场景/UI 素材、有生成图要切分、或审核 AI 出图。
> 完整规范 → [docs/ART-GENERATION.md](../../../docs/ART-GENERATION.md)；来源登记/色板 → [ART-PIPELINE.md](../../../docs/ART-PIPELINE.md)。

## 1. 先决条件（缺一不许开生成）

- 项目有 `project/ART-BIBLE.md`（风格词/比例/禁用元素/盲测标准），没有就先从 `templates/game/docs/ART-BIBLE.md` 复制填实。
- 计划写进 `tools/art-plan.json`：每张图 `{id, kind, sheetSpec, output, seed, characterSpec|subject}`。
- 每张图只放同一用途素材；背景用 `#FF00FF` 品红（主体主色接近品红则换 `#00FF00`）。
- 命名顺序必须写进 prompt（art-generate 自动拼），否则切图名字错位。

## 2. 命令（按顺序，全部零依赖）

```bash
node tools/art-generate.mjs --dry-run            # 看 prompt；确认网格/命名/背景对
node tools/art-generate.mjs                      # 写 tools/art-requests.json（不调 API）
# 人工/图片模型按 output 路径出图 → reference/generated/*.png
node tools/art-slice.mjs --dry-run               # 看帧数/告警，不写盘
node tools/art-slice.mjs                         # 帧 PNG + project/assets/PROVENANCE.json 草案
node tools/art-pipeline.mjs --dry-run            # 色板 + 像素预览
node --test test/artkit-sheet.test.js test/artkit-generate.test.js
```

## 3. sheetSpec 速查（生成与切图同一份）

| 图类型 | kind | 网格 | cell | cells 命名 |
| --- | --- | --- | --- | --- |
| 角色三视图 | turnaround | 3×1 | 128×128 | front/side/back |
| 动作序列 | action | 4×1 | 128×128 | idle/run-1/run-2/hit |
| 立绘表情 | expression | 2×2 | 128×128 | calm/smile/hurt/angry |
| 场景分层 | scene-layers | 1×4 | 512×128 | sky/far/mid/near |
| UI 图标 | ui-icons | 4×2 | 64×64 | sword/potion/scroll/coin/heart/shield/map/gear |

- `keyColor` 去背：容差 `keyTolerance`（默认 20），`keyFeather` 做边缘羽化；`trim:true` 裁内容包围盒。
- 越界/去背为空的格：跳过 + warning（不是静默成功）；`strict:true` 抛错。

## 4. 生成接口（现在不直接调 API）

```js
import { buildSheetRequest, createHttpProvider, generateSheet } from './artkit/index.mjs';
const request = buildSheetRequest({ id, kind, characterSpec, model, seed, output });
const provider = createHttpProvider({ endpoint: process.env.ARTGEN_ENDPOINT }); // key 走 ARTGEN_API_KEY
const { png, meta } = await generateSheet(provider, request); // meta 记录 model/prompt/seed/createdAt
```

- 测试用 `createMockProvider({ responses: [pngBuffer] })`，不联网。
- key 只从参数/`ARTGEN_API_KEY`/`GAME_FORGE_ART_API_KEY` 读；不落盘、不日志、错误自动 redact。
- HTTP 响应支持 `image_base64` / `b64_json` / `data[0].b64_json` / `image_url`；下载图片不带 API key。

## 5. 审核判据（reviewSheet）

| 检查 | 级别 | 处理 |
| --- | --- | --- |
| 尺寸与 sheetSpec 不符 | warning | 按公式重出或接受左上角对齐 |
| 单元格越界 / 图像过大 | error | 修 sheetSpec 或缩小图，不进切图 |
| 格子去背后为空 | warning | seed 重出 / 调 keyColor 容差 |
| 品红残色 / 格线残留 | warning | 调羽化、改 prompt 禁止格线、人工擦 |
| 调色板偏离 ART-BIBLE | warning | 收敛风格词，人工判断是否可接受 |
| 单元格 <16px / 不透明像素过少 | warning（<8px error） | 放大单元格或重出 |

原则：errors 阻塞；warnings 必须人看过并记录理由，不许当没看见。

## 6. 交付红线

- PROVENANCE 每帧 `sourceType=ai-generated` + model/prompt/seed + license；**未被人工筛选/盲测的帧 delivered=false**。
- 盲测 ≥6/7（3 人里至少 2 人说「同一角色/气质」并说出 2 个特征）才算通过。
- 占位符（procedural-placeholder）永远 delivered=false；AI 出图 ≠ 交付美术。
- 失败常见原因：格线进图、主体跨格、比例漂移、风格不一致、空格 —— 先修 prompt/sheetSpec 再重抽，别盲目烧钱。

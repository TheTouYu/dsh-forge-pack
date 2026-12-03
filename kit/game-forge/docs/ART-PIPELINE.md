# 美术管线（ART-PIPELINE）— 从原著/AI 生图到可追溯的游戏资产

> 针对 L2《七侠传》诊断书 `00-problems-v0.1.md` 的 A1/A2：
> **A1** 角色是程序化拼色块，没有原画/原作图像作美术输入；**A2** 美术方向无来源、无授权记录。
> 本模块只保证**管线可跑、可测、可追溯**，不追求一次生成质量。质量靠人工筛选 + 盲测迭代。

## 0. 一句话流程

```
原著参考图 / GPT 图片模型 / 委托画师
  → tools/art-sources.json 登记（类型/授权/模型/提示词/seed）
  → art-pipeline 提取色板 + 像素预览 + PROVENANCE 草案
  → 人工筛选 → 盲测识别 → 补授权
  → assetkit palette.js 落色板、按帧导出 atlas
  → 游戏内替换掉程序化拼色块
```

## 1. 文件地图

| 文件 | 作用 |
| --- | --- |
| [artkit/index.mjs](../artkit/index.mjs) | 统一入口：ingest / palette / pixelize / provenance |
| [artkit/ingest.mjs](../artkit/ingest.mjs) | 读来源清单、解码 PNG（8-bit RGBA/RGB 非隔行）、登记 sourceType/license/model/prompt/seed |
| [artkit/palette.mjs](../artkit/palette.mjs) | 频率统计 + 中位切割提取 N 色板，返回 `[{hex,count}]` 与 assetkit palette 格式 |
| [artkit/pixelize.mjs](../artkit/pixelize.mjs) | 区域平均降采样 + 最近色量化 + alpha 阈值 → 逻辑像素帧 + ASCII 预览（不写盘） |
| [artkit/provenance.mjs](../artkit/provenance.mjs) | 生成/校验 `PROVENANCE.json`（schemaVersion 1） |
| [templates/game/tools/art-pipeline.mjs](../templates/game/tools/art-pipeline.mjs) | CLI：清单 → 色板/预览 + `project/assets/PROVENANCE.json` 草案 |
| [templates/game/tools/art-sources.json](../templates/game/tools/art-sources.json) | 示例清单（原著占位 + ai-generated gpt-image-1 示例 + 程序化占位） |
| [templates/game/docs/ART-BIBLE.md](../templates/game/docs/ART-BIBLE.md) | 美术圣经占位模板（风格/比例/禁用元素/盲测标准） |
| [test/artkit-reference.test.js](../test/artkit-reference.test.js) | 用 encodePNG 生成 fixture，测试 ingest/palette/pixelize/provenance/CLI |

零运行时依赖：PNG 解码用 `node:zlib` + 最小行过滤器实现；写 PNG 复用 [assetkit/png.js](../assetkit/png.js) 的 `encodePNG`。
JPEG 不在零依赖范围：请先转 PNG，或在清单条目直接给 `pixels:{width,height,rgba}`。

## 2. 命令示例

```bash
# 只打印草案（安全，推荐先跑）
node templates/game/tools/art-pipeline.mjs --dry-run

# 指定清单与输出目录
node templates/game/tools/art-pipeline.mjs \
  --sources tools/art-sources.json --out project/assets --colors 8 --size 32 --dry-run

# 正式落盘：写 project/assets/PROVENANCE.json + ART-REVIEW.json
node templates/game/tools/art-pipeline.mjs --sources tools/art-sources.json

# 机器可读（CI/脚本用）
node templates/game/tools/art-pipeline.mjs --dry-run --json

# 自测
node --test test/artkit-reference.test.js
```

退出码：`0` 成功（缺图只是 issue 警告）；`1` 参数/清单/schema 错误（例如占位符被标记 `delivered=true`，此时不会落盘）。

在真实游戏项目里，把模板的 `tools/art-pipeline.mjs` 复制进项目 `tools/`，并保证能 import 到 game-forge 的 `artkit/`
（同一仓库时用相对路径；独立项目可把 `artkit/` 一并复制或加 re-export）。

## 3. 来源清单格式（tools/art-sources.json）

```json
{
  "schemaVersion": 1,
  "sources": [
    {
      "id": "qixia-lin-original",
      "path": "../art-reference/lin-original.png",
      "sourceType": "original-work",
      "license": "原著参考图，仅内部美术研究，不随游戏分发",
      "note": "原著角色设定扫描/截图"
    },
    {
      "id": "qixia-lin-ai-concept",
      "path": "../art-reference/lin-concept-gpt-image-1.png",
      "sourceType": "ai-generated",
      "license": "AI 生成输出；确认服务条款允许商用",
      "model": "gpt-image-1",
      "prompt": "16-bit 像素风武侠角色设定图，青色主色、墨色描边……",
      "seed": 20261203
    }
  ]
}
```

`sourceType` 枚举（冻结）：

| 值 | 含义 | 允许 delivered=true |
| --- | --- | --- |
| `original-work` | 原著/原作图像作参考（不是直接使用其版权画面交付） | 是（作为参考来源登记） |
| `ai-generated` | GPT 图片模型等生成 | 是，但必须能复盘 model/prompt |
| `commissioned` | 委托画师/外包 | 是 |
| `procedural-placeholder` | 程序化拼色块/占位 | **否，schema 层直接报 error** |

## 4. 工作流（每一步都有产出）

1. **收参考**：原著截图/设定集扫描、GPT 图片模型输出、画师来稿，统一放 `project/art-reference/`。
2. **登记**：写进 `tools/art-sources.json`（sourceType/license/model/prompt/seed 必填或告警）。
3. **跑管线**：`--dry-run` 看色板、像素预览、PROVENANCE 草案与 issue。
4. **人工筛选**：对照 [ART-BIBLE.md](../templates/game/docs/ART-BIBLE.md) 的风格关键词、比例、禁用元素，删掉跑偏候选，在 `note` 记淘汰原因。
5. **盲测识别**：把参考图与最终像素版给 3 个人看，10 秒内说不出「同一角色/同一气质」就重做（这是 A1/A2 的验收线，不是主观喜好）。
6. **落授权**：补齐 license；AI 生成补 model/prompt/seed；占位符永远 delivered=false。
7. **落盘**：去掉 `--dry-run` 写 `PROVENANCE.json` + `ART-REVIEW.json`，随游戏仓库提交。
8. **接 assetkit**：把 `assetkitPalette` 写进 [assetkit/palette.js](../assetkit/palette.js) 的命名色；按 `pixelize` 的帧尺寸重绘 16x16/32x32 精灵，跑 `npm run assets` 重新生成 atlas。

## 5. AI 生图提示词模板

统一风格关键词（每次拼在描述后面，保持跨角色一致）：

```
16-bit pixel art, limited palette, ink outline, chibi proportion (head:body = 1:2),
side-scrolling action game sprite, clean silhouette, no text, no watermark,
solid background, front/side view, centered character
```

角色设定图：

```
[角色名]，[身份/武器]，[主色] 主色 + 墨色描边，[服装特征]，
16-bit 像素风，2D 横版动作游戏角色设定图，正面站姿，纯色背景，
头部:身体 = 1:2，轮廓清晰，无文字无水印
```

表情差分：

```
同一角色四格表情差分：平静 / 微笑 / 受伤 / 愤怒，
保持发型、服饰、比例完全一致，16-bit 像素风，墨色描边，
每格纯色背景，无文字
```

场景概念图：

```
[地点]，夜色/黄昏，暖冷光对比，[关键道具]，
16-bit 像素风横版关卡背景，多层视差，无 UI 无文字
```

生成-筛选-登记三步：
1. 每个提示词跑 4-8 张候选（seed 递增），只留 1-2 张进入下一轮；
2. 用管线 `--dry-run` 看色板是否收敛到 ART-BIBLE 的色板、像素预览轮廓是否可辨；
3. 留下的候选必须登记 model/prompt/seed/license，没登记的不准进游戏。

## 6. 授权与合规

- **原著参考**：只作美术研究方向，不描图、不直接用原作画面交付；引用范围以授权为准，license 写清「内部参考 / 不随游戏分发」。
- **AI 生成**：人工确认模型服务条款允许商用；保留生成记录（model/prompt/seed/时间）；平台禁止的风格/IP 不碰。
- **委托**：保留合同/邮件中的授权范围；`license` 写「委托买断/限本项目」等具体措辞。
- **程序化占位**：允许存在，但必须 `sourceType=procedural-placeholder` 且 `delivered=false`；校验器会把「占位符当交付」直接判 error，避免七侠 A1 复发。
- 缺 license 只是 **warning**，但 `PROVENANCE.json` 在交付前必须清零 warning；CI/评审可把 warning 数当门槛。

## 7. 与 assetkit 的衔接

```js
import { ingestFromFile, extractPalette, pixelize } from './artkit/index.mjs';
import { encodePNG } from './assetkit/png.js';

const { entries } = ingestFromFile('tools/art-sources.json', { strict: false });
const entry = entries.find((item) => item.id === 'qixia-lin-ai-concept');
const { colors, assetkitPalette } = extractPalette(entry.image, { count: 8, sourcePath: entry.path });
const sprite = pixelize(entry.image, { cols: 16, rows: 16, palette: colors });

// sprite.frames[0].rgba / indices 可直接交给 assetkit 的 sheet/atlas 生成流程；
// assetkitPalette 形如 { color1: '#...', color2: '#...' }，按命名整理后写入 assetkit/palette.js。
```

约定：`artkit` 只产出**数据与预览**，不写 `assets/dist`；atlas 仍由 `npm run assets` 统一生成，保证 `assets/dist/atlas.json` 契约不被绕开。

## 8. 失败案例（七侠 A1/A2）

- **症状**：10/100 评价指出角色是程序化拼色块；没有原画/原作图像作为输入；美术方向无来源。
- **根因**：L2 项目只有 `assetkit` 的程序化精灵，没有「参考图 → 风格决策 → 资产」的材料层，也没有来源/授权记录。
- **本管线的对策**：清单强制登记 sourceType/license/model/prompt/seed；占位符不得 delivered；色板与像素预览必须先过人工筛选与盲测；PROVENANCE 随仓库提交，AI 资产可复盘到 seed。
- **验收自检**：`node --test test/artkit-reference.test.js` 全绿 + `art-pipeline --dry-run` 能对 `procedural-placeholder` 草案输出 `delivered 0 / errors 0`，即说明「占位符没有被当成交付美术」这条底线成立。

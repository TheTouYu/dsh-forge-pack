# GameForge 架构

> 目标：在手机浏览器里 60fps 跑起来，改一行代码就能看到画面变化，AI Agent 也能独立改。
> 冻结接口见 [CONTRACT.md](./CONTRACT.md)；本文解释「为什么这样分层」，契约解释「API 长什么样」。

## 1. 设计约束（决定了所有分层）

| 约束 | 后果 |
| --- | --- |
| 零运行时依赖 | engine/ 与 assetkit/ 只 import Node 内置模块或仓库内相对路径；浏览器靠原生 ES Module |
| 浏览器 + Node 双端 | 无头渲染用 @napi-rs/canvas（仅 devDependency），Assets 通过注入 loader 解耦环境 |
| 确定性模拟 | 游戏逻辑不碰 Math.random()，统一用 createRng(seed)；同 seed 同输入必须同画面 |
| 竖屏 360×640 | 逻辑坐标固定，CSS 只做缩放；截图、坐标、平衡数据与设备无关 |
| 所见即所得 | 所有画面都在一个 canvas 里；Node 可以离屏重放并输出 PNG，Agent 能"看见" |
| 数据驱动内容 | 敌人/武器/升级/波次是纯 JS 数据表，新增内容不改引擎 |

## 2. 分层

```
┌──────────────────────────────────────────────────────────────┐
│ 游戏层  stardust-survivors/src/**  或  examples/mini/**      │
│   场景 Scene、内容数据表、HUD、存档开关                       │
├──────────────────────────────────────────────────────────────┤
│ 引擎层  engine/  （运行时，零依赖，浏览器 + Node 都能跑）      │
│   Game 循环 · Renderer · Camera · Input/TouchStick · Assets   │
│   AudioBus · Particles/FloatText · UI · math/collision/RNG    │
├──────────────────────────────────────────────────────────────┤
│ 资产生成期  assetkit/  （只在 Node 跑）                       │
│   像素定义 sprites.js → PNG 编码 png.js → 打包 sheet.js       │
│   音效定义 audio/sfx.js → WAV   → 清单 generate.mjs           │
├──────────────────────────────────────────────────────────────┤
│ 生成物  assets/dist/  （提交进 git，浏览器直接消费）           │
│   atlas.json · main.png · tiles.png · bg_nebula.png · sfx/*.wav│
├──────────────────────────────────────────────────────────────┤
│ 工具层  scripts/ · studio/ · skill/ · docs/                   │
│   serve.mjs 静态服务+热刷新 · 资产工作室 · Agent 技能 · 文档   │
└──────────────────────────────────────────────────────────────┘
```

关键点：**运行时永远不 import assetkit**。资产是构建产物，引擎只认识 `atlas.json` 里的帧名和音频名。

## 3. 模块职责

| 路径 | 职责 | 不做什么 |
| --- | --- | --- |
| `engine/core/game.js` | 生命周期、场景注册/切换、step/render、resize | 不画具体内容 |
| `engine/core/scene.js` | 场景基类（enter/exit/resize/update/draw 均可选） | 不持有全局状态 |
| `engine/render/renderer.js` | 2D 绘制原语、sprite 图集裁剪、字体 | 不管相机语义 |
| `engine/render/camera.js` | 世界坐标跟随、震屏、坐标换算 | 不绘制 |
| `engine/core/assets.js` | 读 atlas.json、加载图片、帧查询 | 不做解码之外的缓存策略 |
| `engine/input/input.js` | 键盘/指针、逻辑坐标换算、无头注入 | 不做手势判定 |
| `engine/input/touch-stick.js` | 单指虚拟摇杆 | 不读键盘 |
| `engine/audio/audio.js` | WebAudio 解码/播放/静音/音乐循环 | 无 AudioContext 时必须 no-op |
| `engine/render/particles.js` | 定长粒子池 | 不决定何时爆发 |
| `engine/render/float-text.js` | 飘字池 | 不排版 |
| `engine/render/ui.js` | HUD 组件（面板/血条/按钮/图标） | 不处理输入 |
| `engine/render/dialogue.js` | 对话框：打字机/CJK 换行/立绘/letterbox/选项热区，纯状态+绘制 | 不读输入、不切场景 |
| `engine/story/script.js` | 剧本 schema 校验、资产引用收集、统计 | 不执行演出、不碰 DOM |
| `engine/story/player.js` | CutscenePlayer：确定性演出解释器（update/advance/skip/draw，handlers 注入） | 不读输入、不决定场景切换 |
| `engine/media/video.js` | 视频过场播放封装（浏览器 HTMLVideoElement；无 DOM no-op） | 不自动播放、不做资源管理 |
| `engine/math/*` | 数值、碰撞、缓动、RNG、格式化 | 不碰 DOM |
| `assetkit/sprites.js` | 用像素行/绘图函数定义每一帧，带锚点 | 不写文件 |
| `assetkit/generate.mjs` | 跑全部定义 → 写 PNG/WAV/atlas.json | 不参与运行时 |
| `assetkit/validate.mjs` | 检查契约要求的帧/音效/文件完整性 | 不修数据 |

## 4. 运行时数据流

浏览器一帧：

```
requestAnimationFrame
  └─ Game.startLoop()
       ├─ dt = clamp(now - last, 0..0.05)
       ├─ Game.step(dt)
       │    ├─ scene.update(dt)      ← 读 input、跑模拟、触发 fx/audio
       │    ├─ camera.update(dt)     ← 跟随 + 震屏衰减
       │    └─ input.endFrame()      ← 清 justDown/justPressed
       └─ Game.render()
            ├─ renderer.begin(background)   ← 清屏、按 dpr 缩放、关平滑
            └─ scene.draw(renderer)
                 ├─ 背景（视口坐标）
                 ├─ r.camera(camera, rr => { 世界内容 + 粒子 + 飘字 })
                 └─ HUD（视口坐标，不在 camera 回调里）
```

Game 不替场景决定顺序，这是契约硬性要求：**背景 → camera 世界 → HUD**。

Node 无头同构：

```js
const assets = await Assets.load('assets/dist/', {
  fetchJson: async (url) => JSON.parse(readFileSync(url, 'utf8')),
  loadImage: async (url) => loadImage(url),       // @napi-rs/canvas
});
const canvas = createCanvas(360, 640);
const game = new Game({ canvas, assets, width: 360, height: 640, dpr: 1, audio: false });
game.addScene('demo', (g) => new DemoScene(g));
game.setScene('demo');
for (let i = 0; i < 120; i += 1) game.step(1 / 60);
game.render();
writeFileSync('shot.png', canvas.toBuffer('image/png'));
```

## 5. 坐标、时间与确定性

- 逻辑视口固定 **360×640**，原点左上，+y 向下。CSS 只放大 canvas 显示尺寸，不改逻辑分辨率。
- 相机 `x/y` 表示"视口中心对准的世界坐标"；`r.camera()` 只应用平移（含震屏）。
- `Game.step(dt)` 会把 dt clamp 到 `[0, 0.05]`：切后台回来不会瞬移。模拟时间用 `game.time/elapsed`，不要读 Date。
- 随机数一律 `game.rng`（`createRng(seed)`）；粒子如果纯视觉，可用场景自己的 rng（示例 `examples/mini` 就是这样），但同一输入必须可复现。
- 精灵绘制取整（`Math.round`）并关闭 imageSmoothing，像素边缘不会发虚。

## 6. 资产管线

```
assetkit/sprites.js   每一帧 = { name, sheet, w, h, ox, oy, data }（逻辑像素，1x）
        │
assetkit/generate.mjs  upscaleNearest(scale=2) → packSheet(512px 宽) → encodePNG
        │              SFX 定义 → toWav(22050Hz)
        ▼
assets/dist/atlas.json  { version, pixelScale, images, frames, audio }
assets/dist/*.png       main.png / tiles.png / bg_nebula.png
assets/dist/sfx/*.wav
```

- `frames` 的 `w/h` 已包含 `pixelScale`；`ox/oy` 是帧内锚点（脚底/中心），由 assetkit 定义。
- 改资产必须重跑 `npm run assets` 并提交 `assets/dist`；`npm run assets:check` 校验契约键。
- 详见表：[asset-guide](../skill/game-forge/references/asset-guide.md)、[CONTENT_GUIDE](./CONTENT_GUIDE.md)。
- 音乐/环境音/视频：走 `audiokit/` + `templates/game/tools/media-ingest.mjs` 入库（`project/audio/music.json`），引擎用 AudioBus 淡入淡出、`createVideoPlayer` 播过场；见 [AUDIO-VIDEO-PIPELINE.md](./AUDIO-VIDEO-PIPELINE.md)。

## 7. 双端渲染的边界

能用：纯 CanvasRenderingContext2D 2D 接口（rect/arc/path/text/drawImage/渐变/globalAlpha/shadowBlur）。
不能用：浏览器专有的 `ctx.filter`（部分实现不一致）、`ImageBitmap`、WebGL、`document`、`localStorage` 直接访问（用 SaveStore）、`performance`（Game 循环内部除外）。
引擎模块顶部不得触碰 window/document；需要环境判断时在函数内 `typeof window !== 'undefined'`。

## 8. 内容层放哪

- **本仓库**只放引擎、资产、示例、工具、文档。
- **游戏仓库**（如 stardust-survivors）放场景、内容表、UI、存档策略，通过 dev server 把本仓库挂到 `/forge/`。
- 新游戏可以从 [examples/mini](../examples/mini/README.md) 复制一份开始，再逐步换掉场景。

## 9. 扩展点

1. 新场景：继承 `Scene`（或普通对象）→ `game.addScene(name, factory)`。
2. 新内容：在自己的内容表里加数据，配合既有帧名；不改引擎。
3. 新精灵帧：在 `assetkit/sprites.js` 加定义 → `npm run assets`。
4. 新 HUD：`UI.*` 组合；新交互自己读 `game.input`。
5. 新资产类别：先扩展 `atlas.json`（向后兼容字段），同步更新契约与 validate。
6. 新剧情：按 [STORY-PIPELINE.md](./STORY-PIPELINE.md) 写剧本数据 → `story-check` 门禁 → 场景里用 `CutscenePlayer` 播放（handlers 注入镜头/音频/视频）。
7. 新内容契约：英雄/章节/Boss/成长字段见 [CONTENT-SCHEMA.md](./CONTENT-SCHEMA.md)，`content-check` 作为门禁；美术生成与切图见 [ART-GENERATION.md](./ART-GENERATION.md)。

## 10. 所有权边界（并行开发时）

见 [CONTRIBUTING.md](./CONTRIBUTING.md) 的所有权表。原则：**engine/ 与 assetkit/ 不互相 import**；docs/CONTRACT.md 只读；跨范围改动先找 Lead。

## 11. 性能预算（手机 360×640）

| 项 | 建议上限 | 说明 |
| --- | --- | --- |
| 每帧 drawImage | ~120 | 精灵、HUD、背景；粒子用矩形/圆代替贴图更省 |
| 活跃粒子 | ~300 | `Particles` 池可开到 600，但活跃数控制住 |
| 活跃敌人 | ~60 | 超过后靠合并/降频 update 控制 |
| 文字绘制 | ~20/帧 | 每帧 `fillText` 较贵，数值 HUD 尽量每 0.1s 更新 |
| 每帧分配 | 尽量 0 | update 里避免 `map/filter/闭包`，复用对象池 |

## 12. 非目标

- 不做通用引擎/编辑器：场景和内容永远留给游戏层。
- 不引入打包器、框架、运行时 npm 依赖。
- 不做 WebGL/3D、物理引擎、联机。
- 不为"兼容所有浏览器"牺牲手机端帧率；目标是现代 iOS/Android 浏览器。

## 13. 三层：数据模块 / 纯 view-model / 场景渲染

解锁、成长、难度、结算这类"状态 + 展示"功能最容易写成坨：场景里算数值、拼文案、顺手读存档。
后果是改文案要改场景、数值逻辑没法单测、无头截图与真机两套逻辑。固定成三层：

```
数据模块 data/          纯数据与只读快照：关卡配置、progress、记忆、persona profile
  │  不 import 场景 / 渲染 / view-model
  ▼
纯 view-model view/     buildXxxView(data) → 普通对象；零 IO / DOM / Date / Math.random / 存档写入
  │  不 import 场景 / 渲染；可被 node --test 直接调用
  ▼
场景渲染 scenes/ + render/   取数据 → 调 view-model → 排版绘制；不重算规则、不拼业务文案
```

- **依赖方向只能向下**：scenes → view → data。渲染 helper 只接收 view-model 或 token，不读存档。
- 数据模块负责"从存档里取只读快照"，**不回写**；写入留在场景/应用层。
- 纯函数可测、可快照（JSON 入 fixture）；同 seed 同输入 → 同画面。

越层 import 反例（出现即打回）：

| 反例 | 后果 |
| --- | --- |
| view-model import scene / renderer / localStorage | 单测要 canvas，双端行为漂移 |
| scene.draw 里自己算 band/夹取再画 | 数值口径两份，改一处漏一处 |
| render/token 里直接读 progress | 换皮/换主题时不可复现，截图不可比 |
| 数据模块 emit UI 事件 / 弹层 | 数据反向依赖上层，容易循环 import |

≤100 行示例（通用，不含具体游戏业务；成长视图完整版 → [opponent-growth.md](../skill/game-forge/references/opponent-growth.md)）：

```js
// ── 数据模块 data/levels.js ──────────────────────────────────────
export const LEVELS = [
  { id: 'L1', name: '新手', band: [1000, 1100], learn: null },
  { id: 'L2', name: '入门', band: [1120, 1220], learn: { cap: 40 } },
];

// 只读快照：不回写存档、不触发 UI
export function readProgress(save) {
  return {
    unlocked: Array.isArray(save && save.unlocked) ? save.unlocked : ['L1'],
    records: (save && save.records) || {},
  };
}

// ── 纯 view-model view/level-view.js ─────────────────────────────
// 零 IO / DOM / Date / Math.random；同输入必同输出
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function buildLevelView({ level, nextLevel, record = {}, unlocked = false }) {
  const lo = level.band[0];
  const hi = level.band[1];
  const cap = level.learn ? level.learn.cap : 0;
  const offset = clamp(record.ratingOffset || 0, -30, cap);
  const rating = clamp((record.rating || lo) + offset, lo, hi);
  return {
    id: level.id,
    name: level.name,
    unlocked,
    rating,
    growthLabel: offset > 0 ? '成长 +' + offset : '尚未成长',
    chips: ['已复盘 ' + (record.reviewCount || 0) + ' 次'],
    hint: unlocked ? '击败 ' + (nextLevel ? nextLevel.name : '最终对手') + ' 解锁下一阶' : '先击败上一阶',
  };
}

// ── 场景 scenes/levels.js：编排 + 绘制，不重算数值 ──────────────
import { LEVELS, readProgress } from '../data/levels.js';
import { buildLevelView } from '../view/level-view.js';
import { drawLevelRow } from '../render/level-row.js';

export function drawLevels(r, save) {
  const progress = readProgress(save);
  LEVELS.forEach((level, i) => {
    const vm = buildLevelView({
      level,
      nextLevel: LEVELS[i + 1],
      record: progress.records[level.id],
      unlocked: progress.unlocked.includes(level.id),
    });
    drawLevelRow(r, vm, 20, 40 + i * 56);   // render 只排版
  });
}

// ── 渲染 helper render/level-row.js：只消费 view-model ──────────
export function drawLevelRow(r, vm, x, y) {
  r.text(vm.name + '  ' + vm.rating, x, y, { color: '#fff', size: 14 });
  r.text(vm.chips.join(' · '), x, y + 18, { color: '#9ab', size: 12 });
}

// ── 纯函数测试 test/level-view.test.js：不需要 canvas ───────────
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('view 确定且不越阶', () => {
  const input = { level: LEVELS[1], nextLevel: null, record: { rating: 1300, ratingOffset: 999 }, unlocked: true };
  assert.deepEqual(buildLevelView(input), buildLevelView(input));
  assert.ok(buildLevelView(input).rating <= 1220);
});
```

测试口径：view-model 测试不 import 引擎/画布；场景只做"取数据 → 调 view → 画"三件事。


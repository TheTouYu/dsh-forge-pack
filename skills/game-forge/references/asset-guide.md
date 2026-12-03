# 资产管线：加像素帧 / 音效

> 资产是**构建产物**：定义写在 `assetkit/`，生成物 `assets/dist/` 提交进 git。
> 零依赖：PNG/WAV 都是仓库内自己编码的，不装图像库。完整契约见 `docs/CONTRACT.md` §5/§11。

## 1. 目录与职责

| 文件 | 作用 |
| --- | --- |
| `assetkit/palette.js` | 调色板 `C`（ink/cyan/green/yellow/red/purple…），新颜色先加这里 |
| `assetkit/pixel.js` | 像素工具：`fromRows / setPixel / drawDisc / drawRing / drawRect / drawLine / drawDiamond / drawStar / upscaleNearest / mulberry32` |
| `assetkit/sprites.js` | 每一帧的定义（`SPRITES` 数组），逻辑像素 1x，带 `ox/oy` 锚点 |
| `assetkit/audio/sfx.js` | 音效定义 `SFX`（波形合成，22050Hz），导出 `toWav` |
| `assetkit/sheet.js` | 图集打包 `packSheet`（512px 宽，2px padding） |
| `assetkit/png.js` | 零依赖 PNG 编码 |
| `assetkit/generate.mjs` | 总装：放大 2x → 打包 → 写 atlas.json / PNG / WAV |
| `assetkit/validate.mjs` | 契约要求的键是否齐全、文件是否存在、WAV 头是否正确 |
| `studio/` | 浏览器里逐帧看、听音效、检查锚点 |

## 2. 加一帧像素图

两种写法（看 `assetkit/sprites.js` 里的现有例子）：

**A. 字符画（小图、需要手绘）**

```js
import { fromRows } from './pixel.js';
import { C } from './palette.js';

const GEM_LEGEND = { c: C.cyan, w: C.white };
const GEM_ROWS = [
  '..ww..',
  '.wccw.',
  'wccccw',
  '.wccw.',
  '..ww..',
];
const built = fromRows(GEM_ROWS, GEM_LEGEND);
SPRITES.push({ name: 'gem_x', sheet: 'main', w: built.w, h: built.h,
               ox: Math.floor(built.w / 2), oy: Math.floor(built.h / 2), data: built.data });
```

**B. 程序化绘制（圆/环/星/菱形组合）**

```js
import { createPixels, drawDisc, drawRing } from './pixel.js';

function makeOrb() {
  const w = 12; const h = 12;
  const data = createPixels(w, h);
  drawDisc(data, w, h, 6, 6, 5, C.purple);
  drawDisc(data, w, h, 5, 5, 2.5, C.white);
  return { name: 'orb_glow', sheet: 'main', w, h, ox: 6, oy: 6, data };
}
```

**锚点规则**：`ox/oy` 是"精灵的哪一点对齐 (x,y)"。
- 角色 → 脚底中心（`ox = w/2, oy = h`）
- 道具/子弹/图标 → 中心（`ox = w/2, oy = h/2`）
- 地砖 → 左上（`ox = 0, oy = 0`，绘制时 `anchor:'topLeft'`）

**尺寸**：定义用逻辑像素（16×16 等），`generate.mjs` 统一放大 `pixelScale=2`；atlas 里的 `w/h` 是放大后的值，游戏里不用再乘。

## 3. 加一个音效

```js
// assetkit/audio/sfx.js
export const SFX = {
  // ...已有
  charge: {
    duration: 0.35,
    volume: 0.5,
    samples: render(0.35, (t) => {
      const phase = sweep(180, 720, t, 0.35);      // 上扫
      return sine(phase) * envelope(t, 0.02, 5) * 0.6;
    }),
  },
};
```

可用工具：`square / saw / sine / noise / envelope / sweep / render`。
生成后游戏里 `game.audio.play('charge')` 即可；`assets.audio('charge')` 返回 `{file, volume}`。

## 4. 生成与校验

```bash
npm run assets          # 写 assets/dist/atlas.json + PNG + WAV
npm run assets:check    # 契约键齐全、文件存在、WAV 头正确
```

生成日志会打印每个图集尺寸和帧数；新增帧后记得把 `assets/dist/` 一起提交。

## 5. 图集格式（冻结）

```json
{
  "version": 1,
  "pixelScale": 2,
  "images": { "main": "main.png", "tiles": "tiles.png", "bg": "bg_nebula.png" },
  "frames": {
    "hero_idle_0": { "image": "main", "x": 0, "y": 0, "w": 32, "h": 32, "ox": 16, "oy": 32 }
  },
  "audio": { "shoot": { "file": "sfx/shoot.wav", "volume": 0.45 } }
}
```

- `frames.*.image` 指向 `images` 里的图集名；背景 `bg_nebula` 是整图（在 `images`，不在 `frames`）。
- 字段名冻结；可以新增图片/帧/音效，不能改名删除。
- 游戏侧查键：`assets.hasFrame('hero_idle_0')`、`assets.audio('shoot')`。

## 6. 契约 v0.1 键名表（必须存在，勿改名）

**main 图集**：hero_idle_0..1、hero_run_0..3；slime/moth/shell/wisp/boss_eye 各 0..1；
bullet_star / bullet_orb / bullet_bolt / shockwave；gem_s / gem_m / gem_l / heart / magnet / bomb；
spark_0..1 / ring / star / smoke_0..2；icon_time / icon_kill / icon_level / icon_pause；
weapon_star / weapon_orb / weapon_bolt / weapon_frost；prop_crystal_0..2。

**tiles 图集**：tile_floor_0..3、tile_rock、tile_flower_0..1（16×16 逻辑像素）。

**背景**：bg_nebula.png（360×640，可平铺）。
**音效**：shoot / hit / enemy_die / pickup / levelup / hurt / boss_roar / ui_click / music_loop。

## 7. 像素美术建议

- 16×16 逻辑像素起步，角色高 ~16px（32px 显示）；细节靠 1px 高光/描边，不靠颜色数量。
- 调色板限制在 `palette.js` 的 20 来个颜色内，画面才统一。
- 角色/敌人每帧保持同尺寸同锚点，动画才不会跳。
- 轮廓用深色（`C.ink` / `C.slate`），填充用中间调，高光 1–2 个像素。
- 先画剪影能认出是什么，再上色。

## 8. 资产验收

- [ ] `npm run assets` 日志里帧数/图集尺寸符合预期
- [ ] `npm run assets:check` 通过
- [ ] studio 里逐帧看过：不透明边缘没杂点、锚点在脚下/中心
- [ ] 游戏内同屏缩放正常（手机 360×640）
- [ ] 生成物和定义一起提交

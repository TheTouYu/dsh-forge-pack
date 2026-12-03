# 引擎 API 速查（契约 v0.1）

> 唯一真相源是 `docs/CONTRACT.md`。本页是给写游戏的人看的速查表 + 易错点；两者冲突时以契约为准。

## 导入

```js
import {
  Game, Scene, Renderer, Camera, Assets, AudioBus, Input, TouchStick,
  Particles, FloatText, UI, createRng, EventBus, SaveStore,
  math, circleOverlap, circlePoint, rectPoint, nearest, EASE,
} from '../engine/index.js';
```

顶层导出 `formatTime` **不存在**，用 `math.formatTime`。

## Game

```js
const game = new Game({
  canvas,            // 浏览器 <canvas>；Node 传 @napi-rs/canvas 的 createCanvas()
  width: 360, height: 640,
  background: '#070b16',
  seed: 1,           // 决定 game.rng
  dpr: null,         // null = 浏览器 min(devicePixelRatio,2)，Node = 1
  assets,            // await Assets.load(...) 的实例；也可不传（纯形状场景）
  audio: true,       // false 时 AudioBus 全部 no-op
  font: null,        // 覆盖 renderer.fontFamily（无头传 CJK 字体栈）
  saveNamespace: 'gameforge',
});
```

| 成员 | 说明 |
| --- | --- |
| `game.addScene(name, factory)` | factory(game) 返回 Scene 实例或普通对象 |
| `game.setScene(name)` | 旧场景 `exit()` → 新场景 `enter()` → `bus.emit('scene', name, scene)` |
| `game.start(name?) / stop()` | 兼容别名；start 只记录场景，不启动 RAF |
| `game.step(dt)` | dt clamp 到 `[0,0.05]`；顺序 update → camera.update → input.endFrame |
| `game.render()` | `renderer.begin(background)` → `scene.draw(renderer)` |
| `game.startLoop() / stopLoop()` | 仅浏览器 RAF；无头自己循环 `step(1/60)+render()` |
| `game.resize(w, h, dpr?)` | 更新 renderer/camera/input，调用 `scene.resize`，发 `'resize'` |
| 属性 | `width height canvas dpr assets input audio bus save camera renderer rng time elapsed frames scene sceneName` |

## Scene

```js
class MyScene extends Scene {
  enter() {}                    // 每次切进来
  exit() {}                     // 切走时清理定时器/音乐
  resize(w, h) {}
  update(dt) {}                 // 读输入、跑模拟
  draw(r) {}                    // 画一切
}
```

所有方法可选。##update## 里不要 `await##；##draw## 里不要改游戏状态。

## Renderer（scene.draw(r) 的 r）

| 方法 | 说明 |
| --- | --- |
| `r.camera(camera, fn)` | save + 相机平移（含震屏）+ `fn(r)` + restore；fn 用普通函数 |
| `r.rect/roundRect/circle/line` | 实心矩形/圆角/圆/线，末参 alpha |
| `r.text(str, x, y, opts)` | `{size,color,align,baseline,weight,alpha,shadow,font,maxWidth}`；返回宽度 |
| `r.measure(str, size, weight)` | 文本宽度 |
| `r.sprite(name, x, y, opts)` | 图集帧；`{scale,flip,alpha,angle,anchor}`，anchor: `frame`（默认，按 ox/oy）/`center`/`topLeft` |
| `r.spriteCentered(name, x, y, opts)` | 等价 anchor=center |
| `r.save/restore/translate/rotate/scale` | 透传 ctx |
| `r.ctx / r.width / r.height / r.assets / r.fontFamily` | 原生 context 等 |

像素风默认关闭平滑、绘制取整；地砖用 `anchor:'topLeft'`。

## Camera

```js
game.camera.snap(x, y);                          // 立刻居中
game.camera.follow(target, { lerp: 8, offsetX: 0, offsetY: 0 }); // target 需 {x,y}；null 取消
game.camera.shake(0.3);                          // trauma +0.3，上限 1，约 1.6/s 衰减
game.camera.worldToScreen(x, y);                 // → {x,y}
game.camera.screenToWorld(x, y);                 // → {x,y}
```

跟随目标对象被重建后必须重新 `follow`。相机 `x/y` 是视口中心的世界坐标。

## Assets / atlas

```js
const assets = await Assets.load('assets/dist/', {
  fetchJson: async (url) => JSON.parse(readFileSync(url, 'utf8')),  // Node 必传
  loadImage: async (url) => loadImage(url),                         // Node 必传
});
assets.frame('hero_idle_0');   // → {img,x,y,w,h,ox,oy} 或 null
assets.hasFrame(name);         // 安全判断
assets.audio('shoot');         // → {file,volume} 或 null
```

浏览器 base 用 `new URL('../../assets/dist/', import.meta.url)` 转字符串；base 以 `/` 结尾。
atlas.json：`{ version, pixelScale, images:{name:file}, frames:{name:{image,x,y,w,h,ox,oy}}, audio:{name:{file,volume}} }`。
`ox/oy` 是帧内锚点：角色默认脚底中心，道具默认中心，地砖 0,0。

## AudioBus

```js
game.audio.attachUnlock(canvas);                 // 首次 pointerdown 自动解锁
game.audio.unlock();                             // 手动解锁
game.audio.play('shoot', { volume: 1, rate: 1 });  // 未解锁/静音/缺资源安全 no-op
game.audio.music('music_loop', { volume: 0.5 });   // 循环
game.audio.stopMusic();
game.audio.setMuted(true); game.audio.toggleMute(); game.audio.muted;
```

Node / 无 AudioContext 环境必须完全 no-op，不抛错；测试里 `audio:false` 最省事。

## Input / TouchStick

```js
const input = game.input;
input.isDown('KeyW'); input.wasPressed('Space'); input.wasReleased('Escape');
input.axis();        // → {x,y}，WASD/方向键 + virtualAxis 合并，长度 <= 1
input.pointer;       // → {x,y,down,justDown,justUp} 逻辑坐标
input.setPointer(x, y, down);   // 无头注入
input.press('KeyD'); input.release('KeyD');     // 无头注入
```

```js
const stick = new TouchStick(canvas, 360, 640, { radius: 64, deadzone: 8 });
stick.vector;        // → {x,y} 长度 0..1
stick.magnitude; stick.active; stick.origin; stick.current;
stick.setVector(1, 0, true);   // 无头注入；false 归零
stick.attach(canvas); stick.detach();
```

键盘和摇杆要自己合并（先相加再 `math.normalize`），否则斜向会更快。
按键名是 `KeyboardEvent.code`（`KeyW / Space / Escape`），不是 `key`。

## Particles / FloatText

```js
const fx = new Particles({ max: 600, rng: game.rng });
fx.burst(x, y, {
  count: 12, colors: ['#fff', '#5ee7ff'], speed: [30, 120], life: [0.2, 0.6],
  size: [1, 3], gravity: 0, drag: 2, shape: 'spark', /* 'circle' | 'square' */
  spread: Math.PI * 2, angle: 0, alpha: 1, glow: true,
});
fx.update(dt); fx.draw(r);   // draw 放 r.camera 回调内（世界坐标）
fx.clear();

const float = new FloatText({ max: 64 });
float.add('+1', x, y, { color: '#ffd166', size: 12, life: 0.8, vy: -40, vx: 0, shadow: true });
float.update(dt); float.draw(r);   // 同样放世界坐标回调内
```

粒子池满了会复用最老的；`fx.items` 可读但不要手动改。

## UI（画 HUD，不处理输入）

所有函数第一个参数是 `r`，坐标是逻辑屏幕坐标（不在 camera 回调里）：

```js
UI.panel(r, x, y, w, h, { fill, stroke, lineWidth, radius, alpha, shadow });
UI.text(r, str, x, y, opts);          // 同 r.text
UI.bar(r, x, y, w, h, value /*0..1*/, { bg, fill, radius, alpha, stroke });
UI.button(r, x, y, w, h, label, { fill, stroke, textColor, size, radius, disabled });
UI.icon(r, 'icon_kill', x, y, size, opts);   // 以中心画，size 为最长边
```

按钮只画不响应；点击判定用 `input.pointer` + `rectPoint`。

## math / collision / EASE / RNG

```js
math.clamp(v, min, max); math.lerp(a, b, t); math.damp(a, b, lambda, dt);
math.approach(v, target, step); math.remap(v, inMin, inMax, outMin, outMax);
math.sign, math.dist, math.dist2, math.normalize, math.angleTo, math.fromAngle,
math.formatTime(seconds);   // "MM:SS"
math.randRange(rng, min, max); math.pickWeighted(rng, items, weightOf); math.TAU;

circleOverlap(ax, ay, ar, bx, by, br);
circlePoint(cx, cy, radius, px, py);
rectPoint(x, y, w, h, px, py);
nearest(x, y, list, radius);   // list 元素需有 x,y

EASE.linear, inQuad, outQuad, inOutQuad, outCubic, inCubic, outBack, outElastic, outBounce, outExpo;
```

数值函数零除保护、不返回 NaN；但自己写的 `atan2` 之类仍要防止目标与自己重合。

## RNG

```js
const rng = createRng(seed);
rng.next(); rng.float(min, max); rng.int(min, maxExclusive); rng.range(min, max);
rng.pick(arr); rng.chance(p); rng.sign(); rng.angle();
rng.shuffle(arr);   // 返回新数组
```

## EventBus / SaveStore

```js
game.bus.on('scene', (name, scene) => {});   // 返回 off
game.bus.once/off/emit/clear;

game.save.get('best', 0); game.save.set('best', 100);
game.save.delete('best'); game.save.clear();   // 只清本 namespace
```

无 localStorage 时自动用内存，不抛错；浏览器存 localStorage（key = `namespace:key`）。

## 易错点汇总

1. `game.step` 之后输入 justDown/justPressed 会被清空 —— 在 update 里读，不要延后。
2. `scene.draw` 里用 `r.camera` 包世界内容，HUD 写在外面。
3. Node 里 `assets.images.bg` 是背景 Image 对象，可直接 `r.ctx.drawImage`；它不是 atlas 帧。
4. 精灵帧名不存在时 `r.sprite` 返回 false 而不是抛错 —— 用 `hasFrame` 早发现。
5. 声音必须先用户手势解锁；无头测试关闭 audio。

## v0.2 增量速查（完整清单见 docs/CONTRACT.md 第 13 节）
- 游戏手感：game.hitstop(0.05)、game.timeScale、game.fadeTo('scene',{duration:0.3})。
- 相机：camera.setZoom(1.1)、deadzone、setBounds；worldToScreen 已兼容 zoom。
- 绘制：r.gradientRect / r.linearGradient / r.textStroke / r.ellipse / r.polygon / r.image。
- 粒子：fx.ring、fx.trail、fx.addEmitter({rate:12,x,y,...})，支持 attractor/colorOverLife。
- 输入：input.consumeTap(rect)、game.input.addUIZone({x,y,w,h}) + new TouchStick(canvas,w,h,{input:game.input}) 防止点 HUD 时误触摇杆。
- UI：UI.chip、UI.pulse；音频：audio.setVolume、music 解锁前自动排队。

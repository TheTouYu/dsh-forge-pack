# GameForge Engine & Asset Contract v0.1 (FROZEN for parallel work)

> 这份契约是并行开发的唯一接口真相源。**任何破坏性改动必须先通知 Lead**；允许向后兼容的增量扩展（新增可选参数、新增导出、新增 manifest 字段）。
> 读完后开始写代码；完成后用 node --test test/ 自测。

## 0. 不可违反的规则

1. **零运行时依赖**：engine/、assetkit/ 只能 import Node 内置模块或仓库内文件；不得 import npm 包。
2. **环境无关**：engine 模块顶部不得触碰 window / document / localStorage / performance。只能在函数/类内部用 typeof window !== 'undefined' 保护后使用。唯一例外：Game.startLoop() 内部（调用时才用）。
3. **浏览器 + Node 双端可跑**：无头渲染使用 @napi-rs/canvas 的 canvas 对象，接口与 CanvasRenderingContext2D 兼容。禁止使用浏览器专有 canvas 特性。
4. **坐标**：逻辑竖屏 **360 × 640**，原点左上，+y 向下。相机以世界坐标中心对准视口中心。
5. **确定性**：模拟逻辑禁止 Math.random()，一律用 game.rng（seeded）。粒子纯视觉可例外，但要接受传入 rng。
6. **渲染顺序**：Game.render() 清屏后只调用当前 Scene 的 draw(r)；Scene 自己负责背景、世界、HUD。世界内容放进 r.camera(...) 回调，HUD 放回调外。
7. **中文 UI**：游戏内所有玩家可见文字用中文；像素资产中的文字仅限 ASCII。
8. **文件所有权**：engine/** 归 engine 分支，assetkit/** / assets/** / studio/** 归 asset 分支；不要跨范围改文件。docs/CONTRACT.md 只读。

## 1. 包入口

engine/index.js 必须导出以下名字：

    export { Game, Scene } from './core/game.js';        // Scene 从 core/scene.js 导出亦可
    export { Camera } from './render/camera.js';
    export { Renderer } from './render/renderer.js';     // 一般由 Game 内部创建，可导出备用
    export { Assets } from './core/assets.js';
    export { AudioBus } from './audio/audio.js';
    export { Input } from './input/input.js';
    export { TouchStick } from './input/touch-stick.js';
    export { Particles } from './render/particles.js';
    export { FloatText } from './render/float-text.js';
    export { UI } from './render/ui.js';
    export { createRng } from './core/rng.js';
    export { EventBus } from './core/event-bus.js';
    export { SaveStore } from './core/save.js';
    export * as math from './math/index.js';
    export { circleOverlap, circlePoint, rectPoint, nearest } from './math/collision.js';
    export { EASE } from './math/ease.js';

## 2. Game

    new Game({
      canvas = null,          // 浏览器传 canvas；Node 传 @napi-rs/canvas 的 canvas
      width = 360,
      height = 640,
      background = '#070b16',
      seed = 1,
      dpr = null,             // null = 浏览器 min(devicePixelRatio,2)，Node 1
      assets = null,          // Assets 实例（游戏在构造前 await Assets.load）
      audio = true,
      font = null,            // 覆盖 renderer.fontFamily（无头用 'CJK, sans-serif'）
      saveNamespace = 'gameforge',
    })

实例属性：width, height, canvas, dpr, assets, input, audio, bus, save, camera, renderer, rng, time, elapsed, frames, scene, sceneName。

方法：
- addScene(name, factory) -> this。factory(game) 返回 Scene 实例（对象也可，只要有方法）。
- setScene(name) -> this。旧场景 exit()，创建新场景 enter()。
- start(name?) / stop()（兼容别名，start 只记录场景状态，不启动 RAF）。
- step(dt) -> this。dt 会被 clamp 到 [0, 0.05]；内部顺序：scene.update(dt) -> camera.update(dt) -> input.endFrame()。
- render() -> 清屏 + scene.draw(renderer)。
- startLoop() / stopLoop()：仅浏览器可用，requestAnimationFrame 驱动 step+render。
- resize(w, h, dpr?)：更新尺寸、renderer、camera，调用 scene.resize?.(w,h)，bus.emit('resize',w,h)。
- bus.emit('scene', name, scene) 在切场景后发出。

Scene（class Scene { constructor(game) }，方法均可选）：

    enter() {}  exit() {}  resize(w,h) {}  update(dt) {}  draw(r) {}

update 里读输入；draw(r) 里画一切。错误不要被吞掉（方便发现回归）。

## 3. Renderer（传给 scene.draw(r) 的 r）

属性：r.ctx、r.width、r.height、r.canvas、r.assets、r.fontFamily。

| 方法 | 说明 |
| --- | --- |
| r.begin(clear) / r.end() | Game 内部调用，Scene 不用调 |
| r.camera(camera, fn) | ctx.save() + 应用相机位移/震屏 + fn(r) + restore()；fn 为普通函数 |
| r.save() / r.restore() / r.translate(x,y) / r.rotate(a) / r.scale(sx,sy) | 原样透传 |
| r.rect(x,y,w,h,color,alpha=1) | 实心矩形 |
| r.roundRect(x,y,w,h,radius,color,alpha=1) | 圆角实心 |
| r.circle(x,y,radius,color,alpha=1) | 实心圆 |
| r.line(x1,y1,x2,y2,color,width=1,alpha=1) | 线 |
| r.text(str,x,y,opts) | opts: {size=14,color='#e8f0ff',align='left',baseline='alphabetic',weight='',alpha=1,shadow=null,font=null,maxWidth=null}；返回测量宽度 |
| r.measure(str,size=14,weight='') | 文本宽度 |
| r.sprite(nameOrFrame,x,y,opts) | 见下 |
| r.spriteCentered(name,x,y,opts) | 以锚点中心画 |

sprite opts：{scale=1, flip=false, alpha=1, angle=0, anchor='frame'|'center'|'topLeft'}。
- anchor='frame'（默认）：按帧的 ox/oy 定位（脚底/中心由资产决定）。
- anchor='center'：以帧中心对齐 (x,y)。
- anchor='topLeft'：帧左上角对齐 (x,y)，适合地砖。
图像平滑强制关闭（像素风），绘制整数像素。

## 4. Camera

    new Camera(width, height)

属性：x,y,viewW,viewH,trauma,shakeX,shakeY,time。
- snap(x,y)：立刻居中。
- follow(target, {lerp=8, offsetX=0, offsetY=0})：每帧指数平滑跟随；target 需要有 .x/.y。传 null 取消。
- shake(amount=0.3)：把 trauma 增加 amount，上限 1。
- update(dt)：衰减 trauma（约 1.6/s），计算 shake 偏移；Game.step 自动调用。
- apply(ctx)：translate(round(viewW/2 - x + shakeX), round(viewH/2 - y + shakeY))。
- worldToScreen(x,y) / screenToWorld(x,y)。

## 5. Assets 与图集格式

    const assets = await Assets.load(base, {
      fetchJson,   // 可选，url => Promise<object>。浏览器默认 fetch
      loadImage,   // 可选，url => Promise<ImageLike>。浏览器默认 new Image()
    });

base 以 / 结尾（如 assets/dist/ 或绝对目录路径）；回调收到 base + 文件名。
- 浏览器默认 loader 在 window 存在时自动可用；**Node 必须显式传两个回调**。
- 成功后：assets.manifest、assets.images（name -> image）、assets.base。
- assets.frame(name) -> {img,x,y,w,h,ox,oy}，不存在返回 null。
- assets.hasFrame(name)、assets.audio(name)（返回 {file,volume,cooldown?} 或 null）。

atlas.json 格式（assetkit 生成，**字段名冻结**）：

    {
      "version": 1,
      "pixelScale": 2,
      "images": { "main": "main.png", "tiles": "tiles.png" },
      "frames": {
        "hero_idle_0": { "image": "main", "x": 0, "y": 0, "w": 32, "h": 32, "ox": 16, "oy": 32 }
      },
      "audio": {
        "shoot": { "file": "sfx/shoot.wav", "volume": 0.45 }
      }
    }

ox/oy 是帧内锚点（像素），角色帧默认脚底中心；道具默认中心。w/h 已包含 pixelScale 放大。

## 6. AudioBus

    game.audio.unlock()                 // 首次手势后调用；无 AudioContext 环境 no-op
    game.audio.attachUnlock(el)         // 自动在 el 的第一次 pointerdown 解锁
    game.audio.play(name, {volume=1, rate=1})   // 未解锁/静音/缺资源时安全 no-op
    game.audio.setMuted(bool) / game.audio.toggleMute() / game.audio.muted
    game.audio.stopMusic() / game.audio.music(name, {volume=0.5})  // 循环播放（无资源则 no-op）

Node/无 AudioContext 环境必须完全 no-op，不抛错。

## 7. Input / TouchStick

    new Input(canvas, width, height)   // canvas 可为 null（无头）

属性/方法：
- input.isDown(code)、input.wasPressed(code)、input.wasReleased(code)（KeyboardEvent.code，如 KeyW、Space、Escape）
- input.axis() -> {x,y}，WASD/方向键合成，长度 <=1；无输入为 {x:0,y:0}
- input.virtualAxis -> {x,y}，外部注入（无头/虚拟摇杆），和键盘合并
- input.pointer -> {x,y,down,justDown,justUp}，逻辑坐标；无头可 input.setPointer(x,y,down) 注入
- input.press(code) / input.release(code)：无头注入
- input.endFrame()：Game.step 自动调用，清理 justDown/justUp/pressed
- 浏览器 attach 后自动监听 window 键盘、canvas pointer；Node 无副作用

    new TouchStick(canvas, width, height, {radius=64, deadzone=8}={})

- stick.vector -> {x,y} 长度 0..1；stick.magnitude；stick.active；stick.origin/stick.current（逻辑坐标）
- stick.setVector(x,y,active=true)：无头注入
- stick.attach(canvas) / stick.detach()
- canvas 为 null 时不得报错。触摸按下即在触点生成摇杆，拖动控制方向，抬起归零。

## 8. Particles / FloatText

    const fx = new Particles({max=600, rng=null});
    fx.burst(x, y, {
      count=8, colors=['#fff'], speed=[30,120], life=[0.25,0.6],
      size=[1,3], gravity=0, drag=2, shape='spark'|'circle'|'square',
      spread=Math.PI*2, angle=0, alpha=1, glow=true
    });
    fx.update(dt);
    fx.draw(r);      // 在 r.camera 回调内调用，世界坐标
    fx.clear();

    const ft = new FloatText({max=64});
    ft.add('+1', x, y, {color='#fff', size=12, life=0.8, vy=-40, vx=0, shadow=true});
    ft.update(dt); ft.draw(r);

## 9. UI 工具（画，不处理输入）

所有函数第一个参数是 r。坐标是逻辑屏幕坐标（HUD 直接调用，不在 camera 回调里）。

    UI.panel(r, x, y, w, h, {fill='#101a2e', stroke='#2b3a55', lineWidth=1, radius=8, alpha=1, shadow=true})
    UI.text(r, str, x, y, opts)        // opts 同 r.text
    UI.bar(r, x, y, w, h, value, {bg='#1a2338', fill='#5ee7ff', radius=3, alpha=1, stroke=null})
    UI.button(r, x, y, w, h, label, {fill='#1d3b6e', stroke='#5ee7ff', textColor='#e8f0ff', size=16, radius=10, alpha=1, disabled=false})
    UI.icon(r, key, x, y, size, opts)   // 以 sprite 中心画到 (x,y)，size 为最长边目标像素

所有 UI 绘制函数不能读 window、不能抛错。

## 10. 其他

- createRng(seed) -> {next,float(min,max),int(min,maxExclusive),range(min,max),pick(arr),chance(p),sign,shuffle(arr),angle()}。
- math：clamp,lerp,damp,approach,remap,sign,dist,dist2,normalize,angleTo,fromAngle 等，详见 math/index.js；数值函数不得返回 NaN（除零保护）。
- EASE：linear,inQuad,outQuad,inOutQuad,outCubic,inCubic,outBack,outElastic,outBounce,outExpo（0..1 -> 0..1）。
- collision：circleOverlap(ax,ay,ar,bx,by,br)、circlePoint、rectPoint、nearest(x,y,list,radius=Infinity)（list 元素需有 x,y）。
- EventBus：on(evt,fn)->off、once、off、emit。
- SaveStore：new SaveStore({namespace})，get(key,default)、set(key,value)、delete、clear；没有 localStorage 时用内存，不抛错。
- formatTime(seconds) -> "MM:SS"（在 math 导出）。
- Game.frames 递增；game.elapsed 秒。

## 11. 资产键（v0.1 必须存在；assetkit 可增加，不可改名删除）

图集 main：
- 主角：hero_idle_0..1、hero_run_0..3（16×16 逻辑像素，脚底锚点）
- 敌人：slime_0..1、moth_0..1、shell_0..1、wisp_0..1、boss_eye_0..1
- 弹体：bullet_star、bullet_orb、bullet_bolt、shockwave
- 拾取：gem_s、gem_m、gem_l、heart、magnet、bomb
- 特效：spark_0..1、ring、star、smoke_0..2
- UI 图标：icon_time、icon_kill、icon_level、icon_pause、weapon_star、weapon_orb、weapon_bolt、weapon_frost
- 环境：prop_crystal_0..2

图集 tiles：
- tile_floor_0..3、tile_rock、tile_flower_0..1（16×16 逻辑像素，topLeft 锚点）

背景图片（非图集）：bg_nebula.png（可平铺 360×640）、bg_grid.png（可选）。

音频（audio 字段）：shoot、hit、enemy_die、pickup、levelup、hurt、boss_roar、ui_click、music_loop。

## 12. 自测要求

engine 分支必须让 npm test 通过，且至少覆盖：RNG 确定性、Assets 在 Node 用注入 loader 加载真实 assets/dist、Camera 跟随/震屏不 NaN、Game step/render 无 canvas 报错（用 @napi-rs/canvas 或跳过渲染断言）。

## 13. v0.2 增量 API（向后兼容，旧 API 保留）

> 以下为 v0.2 合并后新增的能力，全部向后兼容。游戏实际使用了 hitstop、Renderer 渐变、Particles、Input UI 区、Camera/UI 部分能力。

### Game
- hitstop(seconds)、timeScale（0..4）、hitstopped、setTimeScale(v)、pause()/resume()/paused、fadeTo(name,{duration,inDuration,color,onComplete})、finishTransition()、transitioning、fadeAlpha。
- step 的 dt = realDt * timeScale；hitstop 冻结 scene/camera 更新但 frames 继续递增、输入照常清理。
- 事件：hitstop / transition-start / transition-scene / transition-end / loopstart / loopstop / resize-error。

### Camera
- new Camera(w,h,{deadzoneX,deadzoneY,deadzone,zoom,zoomLerp,rotationJitter,maxRot,traumaDecay,seed})
- setDeadzone、setZoom(z,{lerp})、setBounds({minX,minY,maxX,maxY})、worldView；apply()/worldToScreen()/screenToWorld() 支持 zoom 与 rotation。

### Renderer（additive）
- image(imgOrName,x,y,{w,h,scale,alpha,angle,flip,smoothing,anchor})
- ellipse(x,y,rx,ry,color,alpha,rotation)、polygon(points,color,alpha,{closed,fill,stroke,lineWidth,join})
- textStroke(str,x,y,{stroke,lineWidth,fill,...textOpts})
- linearGradient / radialGradient / gradientRect（stops: [[0,'#000'],[1,'#fff']] 或对象）。

### Particles（additive）
- ring(x,y,opts)、trail(x,y,opts)、emit 为 burst 别名
- addEmitter({rate,duration,radius,...}) -> emitter { x,y,active,elapsed,cfg,stop(),follow(target) }；removeEmitter(e)、clearEmitters()
- burst/ring/trail/emitter 支持 attractor|attract:{x,y,strength,radius,swirl}、colorOverLife、sizeEnd；count getter。

### Input / TouchStick（additive）
- consumeTap(rect?)、peekTap(rect?)、consumePress(code)、clearTaps()、taps[]、addUIZone({x,y,w,h,name?})、removeUIZone、clearUIZones、isInUIZone。
- TouchStick(canvas,w,h,{radius,deadzone,zone,zones,input}) + setZone/setZones/setDeadzone/reset；注册 HUD UI 区后，点 HUD 不会同时激活摇杆。

### AudioBus（additive）
- setVolume(0..1)/volume/getVolume()/setMasterVolume、unlocked/isMusicPlaying；music() 在解锁前排队，解锁后自动开始；同一曲目不会重复重启；解码失败会剔除缓存以便重试。

### UI（additive）
- chip(r,x,y,label,{fill,stroke,color,dot,dotSize,size,padX,padY,h,w,radius,alpha})
- pulse(r,x,y,radius,{progress,color,lineWidth,alpha,fill,from}) -> 当前半径。

### 资产 v0.2（additive）
- 新增音效键：orb_cast、frost_burst、boss_die（manifest.audio）。
- 新增图片：bg_grid（manifest.images.bg_grid）。
- 构建产物（非 atlas schema）：assets/dist/palette.json、assets/dist/preview.png。
- 帧尺寸变化：hero 32x32、slime 24x24、moth 28x24、shell 32x28（键名不变，默认锚点规则不变）。

## 14. v0.3 增量 API：SaveStore 版本化迁移（向后兼容，旧 API 与旧存档形状不变）

> 目标：让玩家存档跨版本可用，不再靠每个游戏手写迁移。纯增量；get/set/delete/clear 行为与 JSON 形状均未改变。

### SaveStore.writeVersioned(key, value, { version = 1 })

- 把值以信封形状写入同一个 key：{ __v: version, data: value }；返回 boolean（写失败返回 false，不抛）。
- 不可 JSON 序列化的值会写失败（返回 false），不抛异常。

### SaveStore.readVersioned(key, { version = 1, defaultValue = null, migrate = null, migrations = null })

- 读到信封且 __v === version：返回 data。
- 读到信封且 __v < version：用 migrate(data, __v, version) 迁移；也支持 migrations: { 来源版本: 函数 } 做多级链式迁移（同时给时 migrate 优先，缺级视为无变化）。
- 读到裸值（v0.2 及更早的旧存档）：调用 migrate(裸值, 0, version)；没有 migrate 时原样返回（向后兼容）。
- 缺失键 / 坏 JSON / 存储异常 / migrate 抛错 / migrate 返回 undefined：一律返回 defaultValue，不抛。
- 信封 __v > 请求版本：返回 defaultValue（不降级，避免丢字段）。
- 读取不会自动回写迁移结果；调用方需要持久化时自行 writeVersioned。

### SaveStore 构造函数

- new SaveStore({ namespace, storage })：storage 为可选注入（默认自动 localStorage / 内存兜底；传 null 强制内存）。不传时行为与 v0.2 完全一致。

### 验证

- test/engine-save.test.js：13 个用例，覆盖 legacy 裸值 v1→v2、幂等、缺失/损坏/存储异常回退、migrate 抛错与返回 undefined、migrations 多级链、与 get/set/delete/clear 共存、namespace 隔离、Node 无 localStorage 内存兜底、localStorage 自动检测、真实旧存档样例迁移。

## 15. v0.4 增量 API：叙事演出 / 视频过场 / 音乐淡入淡出（向后兼容，旧 API 与资产格式不变）

> 目标：让「剧情/叙事」成为引擎一等能力——剧本是数据、播放器是解释器、对话框只画不读输入；音乐支持淡入淡出/交叉淡化；视频过场在无头环境可安全跳过。
> 纯增量：既有导出、既有 AudioBus 方法、既有 atlas schema 均不改变。

### 剧本 StoryScript（engine/story/script.js）

- 结构：`{ schemaVersion: 1, id, title, chapter, scenes: [{ id, bgm?, beats: [...] }] }`。
- beat 类型（13 种）：`dialogue | wait | camera | fade | letterbox | sfx | music | portrait | choice | qte | video | jump | end`。
- `validateStoryScript(script, { assets?: { images, audio }, strictAssets? })` → `{ ok, errors, warnings, schemaVersion }`；error 带精确 `path`（如 `scenes[0].beats[2].text`）与 `code`。
- `collectStoryAssetRefs(script)` / `summarizeStory(script)`：资产引用收集与统计（供 story-check/content-check 门禁使用）。
- 确定性：不读真实时间/随机数；同一剧本同一输入结果一致。

### CutscenePlayer（engine/story/player.js）

- `new CutscenePlayer({ game?, script, sceneId?, onEnd?, handlers?, dialogue?, width?, height?, validate? })`；剧本校验失败时构造抛错。
- 只读：`ended` / `progress` / `line` / `fadeAlpha`。
- 动作：`update(dt)` / `advance()` / `choose(index)` / `endVideo()` / `resolveQte(success)` / `skip()` / `draw(r)` / `hitTest(x, y)`。
- 事件：`scene | beat | line | choice | fade | video | qte | end`（`on/off/once`；有 `game.bus` 时同时透传 `story:<event>`）。
- handlers（注入后与引擎解耦，便于无头测试）：`dialogue(beat, player)` / `camera(beat, progress, player)` / `audio(beat, player)` / `fade(beat, player)` / `video(beat, player)`；默认适配 `game.camera/game.audio`，`video` 默认 no-op，需场景在视频结束时调用 `endVideo()`。
- `player.log`：事件日志（seq/t/payload），可用于测试与调试。

### DialogueBox（engine/render/dialogue.js）

- `new DialogueBox({ width=360, height=640, fontSize=14, cps=28, colors?, ... })`。
- 方法：`show(beat)` / `hide()` / `skipTypewriter()` / `update(dt)` / `applyBeat(beat)` / `setLetterbox(on)` / `setPortrait(frame, {who, expression, side})` / `setCharacter(who, expression, side)` / `showChoice(options, {title})` / `hideChoice()` / `layout(r)` / `hitTest(x, y)` / `setHover(x, y)` / `draw(r)`。
- 纯状态 + 绘制，不读输入；选项热区由场景层用 `hitTest` 转发；CJK 自动换行（`wrapText(text, maxWidth, measure, options)`）。

### 视频过场（engine/media/video.js）

- `createVideoPlayer({ src, muted=true, loop?, autoPlay?, document?, onEnded?, onError? })`。
- 只读：`ended` / `duration` / `currentTime` / `hasVideo`；动作：`play()` / `stop()` / `skip()` / `update()` / `draw(r, x, y, w, h)` / `destroy()`。
- 无 DOM（Node/无头）→ NullVideoPlayer：`ended=true`、`play()` 解析 false、`draw()` false、永不抛错（过场可直接跳过，截图/测试不受阻）。

### AudioBus（additive，旧行为不变）

- `music(name, { volume, loop, fadeMs })`：`fadeMs` 支持淡入；旧调用行为不变。
- `fadeMusic(volume, ms)` / `setMusicVolume(volume)` / `getMusicName()`。
- `crossfadeTo(name, { fadeMs = 500, volume, loop })`：旧曲淡出、新曲淡入。
- `stopMusic()` 旧语义立即停；`stopMusic({ fadeMs })` 先淡出再停（会立即清空 `musicName/isMusicPlaying`，source 定时停）。
- 无 AudioContext 时全部 no-op，不抛错。

### 验证

- test/story-script.test.js · test/story-player.test.js · test/dialogue.test.js · test/engine-audio-fade.test.js · test/engine-video.test.js · test/engine-story-integration.test.js。
- 剧本/内容/音频/视频的资产与来源门禁：`templates/game/tools/story-check.mjs`、`content-check.mjs`、`media-ingest.mjs`（详见 docs/STORY-PIPELINE.md、CONTENT-SCHEMA.md、AUDIO-VIDEO-PIPELINE.md）。


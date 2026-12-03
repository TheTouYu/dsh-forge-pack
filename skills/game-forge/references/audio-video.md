# 音频/视频（Audio / Video）

> 适用于「加 BGM / 加音效 / 做场景氛围 / 做过场视频」。所有 API 在 Node 无 AudioContext / DOM 时安全 no-op。

## 1. 快速决策

| 需求 | 做法 |
| --- | --- |
| 加一个音效 | assetkit `sfx.js` 已生成 WAV；manifest.audio 加 key；`game.audio.play(key)` |
| 加场景 BGM | 放 wav/mp3 → `tools/media-sources.json` 登记 → `node tools/media-ingest.mjs` → `crossfadeTo(id)` |
| 加环境音 | 同上，kind=ambience，scene 对齐章节 id |
| 章节切换 | `crossfadeTo(新 BGM, {fadeMs})`，ambience 另外处理 |
| 对话压低音乐 | `fadeMusic(0.2, 1200)`，结束后恢复 |
| 做过场 | 首版优先图片序列；要视频用 `createVideoPlayer`，muted 起播，可 skip |

## 2. AudioBus 新增 API（旧 API 不变）

```js
game.audio.music('theme', { fadeMs: 800 });      // 淡入；旧 music(name,{volume,loop}) 不变
game.audio.crossfadeTo('battle', { fadeMs: 500, volume: 0.9, loop: true });
game.audio.setMusicVolume(0.6);                  // 音乐总线倍率，立即生效（0..1）
game.audio.fadeMusic(0.2, 1200);                 // 1.2s 线性淡到倍率 0.2
game.audio.getMusicName();                       // 当前/排队曲名，无则 null
game.audio.stopMusic();                          // 旧行为：立即停 + 清排队
game.audio.stopMusic({ fadeMs: 400 });           // 新：淡出 400ms 后停
```

- 未 unlock 时调用会排队（`_pendingMusic`），unlock 后自动续播；Node 下纯记录不抛。
- 同一首重复 `music(name)` 不会重启；解码失败会从缓存剔除，可重试。
- `crossfadeTo` 目标资源缺失时退化为淡出停止，不抛错。

## 3. 音频 manifest / 入库

```bash
cd templates/game            # 或你的游戏项目
node tools/media-ingest.mjs --dry-run   # 先看缺哪些文件、场景覆盖
node tools/media-ingest.mjs             # 复制 assets/audio|video，写 project/audio/music.json + PROVENANCE
```

- `tools/media-sources.json` 条目：`{id,path,kind:music|ambience|sfx|video,scene,sourceType,license,model,prompt,volume,loop,fadeIn,fadeOut}`。
- `sourceType` 与美术共用：original-work（用户提供/自有原创）、ai-generated、commissioned、procedural-placeholder；“用户直接给”写 original-work。
- 场景覆盖：清单 `scenes` 里每章必须有 `kind=music` 且 `scene=章 id` 的 track，否则校验 error；缺 ambience 只 warning。
- `music.json`：`{schemaVersion:1, tracks:[{id,file,kind,loop,volume,scene?,fadeIn?,fadeOut?,format?,duration?}]}`。
  场景代码可直接引用 `chapter.bgm = 'music_ch01_bamboo'`。
- 只有 WAV 能零依赖算时长/峰值/RMS；mp3/ogg 会 `duration:"unknown"` + warning，交付前 ffmpeg 转 PCM WAV。

## 4. 视频过场

```js
import { createVideoPlayer } from './engine/media/video.js';

const video = createVideoPlayer({ src: 'assets/video/intro.mp4', muted: true, onEnded: () => nextScene() });
video.play();
// scene.update(dt):  if (video.update(dt)) nextScene();
// scene.draw(r):     video.draw(r, 0, 0, game.width, game.height);
// skip:              video.skip();  video.destroy();
```

- 浏览器包装 `HTMLVideoElement`（playsInline + muted，规避自动播放限制）；
- Node/无 DOM 时 `ended===true`、`play()` 解析为 false、`draw()` 返回 false：无头测试直接跳过过场；
- 不依赖引擎其他模块，Node 可 import。视频文件放 `assets/video/`，来源同样要登记的 PROVENANCE。

## 5. 质量口径（首版够用）

- 响度：约 -16 LUFS；峰值 ≤ -1 dBFS；RMS <0.005 视为太小声。
- 循环：整个文件首尾对齐；试听 3 次接缝；BGM 切换默认 500ms 交叉淡化。
- 预算：SFX ≤50KB/条、短 BGM ≤1.5MB/首、过场视频 ≤5MB/段；量产按章节分包。
- 过场优先图片序列（可热改、无头可测），视频只用于开场/章节高潮。

## 6. 自检

```bash
node --test test/audiokit.test.js test/engine-audio-fade.test.js test/engine-video.test.js
node --test test/engine-core.test.js    # AudioBus 旧 API 回归
```

常见坑：mp3 在无头测试里无法验证时长 → 测试用 Buffer 拼 WAV fixture；`stopMusic()` 传参写法是对象
`{fadeMs}` 而不是数字；浏览器第一次播放必须发生在用户手势之后（`attachUnlock`）。

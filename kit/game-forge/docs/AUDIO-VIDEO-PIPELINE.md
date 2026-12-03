# 音频/视频生产线（AUDIO-VIDEO-PIPELINE）— 从模型合成/用户提供到场景可播放

> 产品背景：音乐/视频量小，先由模型合成或用户直接提供；但必须**能入库、能追溯来源、每场景有覆盖、引擎能播**。
> 目标不是一次做完整 OST，而是让垂直切片先有“有情绪的场景”，再按同一管线量产扩展。

## 0. 一句话流程

```
图片/音乐模型合成 · 用户提供 · 委托制作
  → tools/media-sources.json 登记（kind/scene/sourceType/license/model/prompt）
  → media-ingest 入库：复制 assets/audio、assets/video + WAV 解析时长/峰值/RMS
  → project/audio/music.json（每场景 BGM/环境音）+ PROVENANCE 草案
  → 引擎 AudioBus 淡入/交叉淡化播放；视频过场用 createVideoPlayer
  → 人工试听筛选 → 补授权 → 换掉 procedural-placeholder
```

## 1. 文件地图

| 文件 | 作用 |
| --- | --- |
| [audiokit/wav.mjs](../audiokit/wav.mjs) | 零依赖 WAV 解析：PCM 8/16/24/32-bit、单/双声道、时长/峰值/RMS |
| [audiokit/manifest.mjs](../audiokit/manifest.mjs) | `music.json` 构建/校验/场景播放计划（`buildSceneAudioPlan`） |
| [audiokit/ingest.mjs](../audiokit/ingest.mjs) | 音频/视频入库：复制文件、manifest 条目、PROVENANCE 条目、合并已有 PROVENANCE |
| [audiokit/index.mjs](../audiokit/index.mjs) | 统一入口（`AUDIOKIT_VERSION`） |
| [engine/audio/audio.js](../engine/audio/audio.js) | AudioBus 增量：`fadeMs`/`fadeMusic`/`setMusicVolume`/`crossfadeTo`/`stopMusic({fadeMs})`/`getMusicName` |
| [engine/media/video.js](../engine/media/video.js) | `createVideoPlayer`：浏览器 HTMLVideoElement 封装；无 DOM 时 ended=true 可跳过 |
| [templates/game/tools/media-ingest.mjs](../templates/game/tools/media-ingest.mjs) | CLI：清单 → assets + music.json + video.json + PROVENANCE |
| [templates/game/tools/media-sources.json](../templates/game/tools/media-sources.json) | 示例清单（3 章 BGM/环境音 + 音效 + 过场视频） |
| [test/audiokit.test.js](../test/audiokit.test.js) / [test/engine-audio-fade.test.js](../test/engine-audio-fade.test.js) / [test/engine-video.test.js](../test/engine-video.test.js) | WAV fixture、manifest 校验、淡入淡出调用序列、无头视频 |

## 2. 素材来源与授权（红线）

`sourceType` 与美术 PROVENANCE 共用一套枚举，**不要新增字符串**：

- `original-work`：自有/用户提供的原创素材（“用户直接给音乐”写这个，`note` 里写来源）；
- `ai-generated`：模型合成，必须登记 `model`/`prompt`（尽量加 `seed`）才能复盘；
- `commissioned`：委托制作，`license` 写明买断范围（游戏内/宣传/是否可改）；
- `procedural-placeholder`：程序化占位（如 assetkit 合成音效）；**不得当作最终交付**，试听替换后再删。

`license` 缺失只 warning，但 `PROVENANCE.json` 交付前必须补齐。音频/视频与美术写同一个
`project/assets/PROVENANCE.json`：media-ingest 会**合并**已有条目（同 id 以新媒体为准），不会清掉美术条目。
引擎/游戏里“AI 生成音乐被下架”时，靠 `model/prompt` 复盘重新生成，而不是翻聊天记录。

## 3. 格式规范

| 用途 | 格式 | 说明 |
| --- | --- | --- |
| 音效 SFX | WAV PCM16，22.05/44.1kHz | 时长 <1s，首尾去静音；assetkit `sfx.js` 输出即此格式 |
| 短 BGM / 循环段 | WAV PCM16 | 需要精确循环点时用 WAV（零依赖可解析） |
| 长 BGM | mp3 / ogg | 包体小，浏览器可播；**零依赖无法算时长** → `duration:"unknown"` + warning |
| 环境音 | WAV 或 ogg | 循环点必须听不出接缝，优先 WAV 便于校验 |
| 过场视频 | mp4（H.264 + AAC）/ webm | 浏览器兼容 mp4 最稳；muted 播放避免自动播放限制 |

非 WAV 文件 `ingestAudio` 仍会登记并复制，但 duration 标为 unknown 并 warning。交付前建议：

```bash
ffmpeg -i in.mp3 -c:a pcm_s16le -ar 44100 out.wav   # 统一 PCM16
```

WAV 只解析 PCM：float/WMA/ADPCM 会明确报错（`WAV_FORMAT_UNSUPPORTED`），提示先用 ffmpeg 转格式。

## 4. 响度、循环、淡入淡出口径

- **响度近似**：以约 -16 LUFS 为目标；零依赖只算 RMS，RMS 0.1 约等于 -16 dBFS RMS，明显低于 0.005 视为“太小声”，峰值 ≥0.99 会 warning（削波风险）。
- **峰值**：导出峰值压到约 -1 dBFS（0.89），给混音留余量。
- **循环**：整个文件首尾循环（引擎 `source.loop=true`），没有自定义 loop 点；需要无缝循环就导出首尾对齐的 WAV 并试听 3 次接缝。
- **淡入淡出**：manifest 的 `fadeIn/fadeOut`（毫秒）只是意图登记；引擎播放用 `music(name,{fadeMs})`、`crossfadeTo`、`stopMusic({fadeMs})`，默认交叉淡化 500ms，长 BGM 用 600–1200ms。
- 章节切换保留环境音、只换 BGM：`crossfadeTo` 不动 ambience；ambience 用 `play(name,{volume,rate})` 或后续按场景懒加载。

## 5. 场景覆盖与 manifest

`project/audio/music.json`（由 CLI 生成）：

```json
{
  "schemaVersion": 1,
  "tracks": [
    { "id": "music_ch01_bamboo", "file": "audio/music_ch01_bamboo.wav", "kind": "music",
      "loop": true, "volume": 0.45, "scene": "ch01_bamboo", "fadeIn": 800, "fadeOut": 1200,
      "format": "wav", "duration": 42.5 }
  ]
}
```

- `kind`：`music` | `ambience` | `sfx`；`scene` 与章节 id 对齐（如 `ch01_bamboo`），chapter.bgm 直接引用 track id。
- `file` 是相对 `assets.base` 的路径：现有 atlas 的 audio 是相对 `assets/dist`（`sfx/shoot.wav`），正式项目建议跑 `--audio-dir assets/dist/audio`；脚手架默认 `assets/audio` 便于先入库审听，接入时再对齐 base。
- `buildSceneAudioPlan(manifest)` → `{scene: {music:[{trackId,volume,loop,fadeIn}], ambience:[], sfx:[]}}`，场景代码按计划播放。
- `validateAudioManifest({manifest, files, requiredScenes})`：
  - error：缺文件、id 重复、kind/格式/volume/loop 非法、**requiredScenes 里某场景缺 BGM**；
  - warning：缺环境音、mp3/ogg 时长未知、同场景多首 BGM、缺 duration、空清单。
- CLI 用清单里的 `scenes` 作为 `requiredScenes`，所以“新章节没配 BGM”会直接非零退出，不会悄悄上线。

## 6. 音频预算（手机首屏友好）

- SFX 单条 ≤ 50 KB；短 BGM ≤ 1.5 MB/首；长 BGM mp3 128kbps 约 1 MB/分钟。
- 垂直切片 3 章：BGM 3 首 + ambience 3 条 + SFX 10 条 ≈ 6–10 MB，可接受；量产前按章节分包。
- AudioBus 现状是 `atlas.json` 里所有 audio 在 unlock 后全量 decode：音频一多会拖慢首屏。
  量产扩展时按场景懒加载（`_load` 已支持单条重试），或让音乐走 `<audio>` 流式播，避免整包解码进内存。
- 视频过场单段 8–12s、≤ 5 MB；不要在过场里堆高码率 4K。

## 7. 引擎接入示例

```js
// 首次手势后解锁（无 AudioContext 环境全部 no-op）
game.audio.attachUnlock(canvas);

// 进场景：BGM 淡入 + 环境音
game.audio.crossfadeTo('music_ch01_bamboo', { fadeMs: 800, volume: 0.9 });
game.audio.play('amb_ch01_bamboo', { volume: 0.5 });

// 战斗切曲：500ms 交叉淡化，同一个音乐总线倍率
game.audio.crossfadeTo('music_ch02_river', { fadeMs: 500 });
game.audio.setMusicVolume(0.6);          // 立即调小音乐
game.audio.fadeMusic(0.2, 1200);         // 对话时 1.2s 淡到 20%

// 离场/暂停
game.audio.stopMusic({ fadeMs: 400 });  // 旧 stopMusic() 仍是立即停
```

```js
// 视频过场：createVideoPlayer 不依赖引擎其他模块
import { createVideoPlayer } from './engine/media/video.js';

const video = createVideoPlayer({ src: 'assets/video/ch01-opening.mp4', muted: true });
video.play();
// scene.update:  player.update(dt) 返回 ended；ended 后自动跳下一幕
// scene.draw:   player.draw(r, x, y, w, h)（Renderer.image 输出）
// 任意时刻跳过：if (input.wasPressed('Escape')) video.skip();
```

Node/无 DOM 时 `createVideoPlayer(...).ended === true`，过场逻辑在无头测试里直接走下一幕，不需要假装有 DOM。

## 8. 视频过场：视频 vs 图片序列

- **视频**：情绪浓度高、有运镜/粒子时用；成本是产线依赖外部工具、包体大、移动端解码不一。
- **图片序列**：用图集帧 + 代码动画（平移/闪白/文字）实现；零依赖、可热改、天然无头可测，适合首版。
- 二选一策略：**首版默认图片序列**（美术管线已能产帧），只在开场/章节高潮用一段视频；视频只放 `assets/video/` 并登记 PROVENANCE。
- 视频一律 `muted:true` 起播（浏览器自动播放限制），声音交给 AudioBus；过场可跳过，跳过时不阻塞存档。

## 9. 验证

```bash
node --test test/audiokit.test.js test/engine-audio-fade.test.js test/engine-video.test.js
cd templates/game && node tools/media-ingest.mjs --dry-run   # 看缺口，不写盘
node tools/media-ingest.mjs                                  # 落盘 assets + project/audio + PROVENANCE
```

WAV fixture 由 Buffer 直接拼 RIFF/PCM 头，不依赖外部音频文件；AudioBus 用 fake WebAudio 断言增益调度顺序。

## 10. 已知限制

- WAV 解析只支持 PCM；mp3/ogg 不解析时长，需 ffmpeg 转 WAV 或手填 `duration`。
- 没有响度标准化（LUFS）与自动裁静音；先用 ffmpeg `loudnorm` 粗处理再入库。
- 自定义 loop 点、音频闪避（ducking）、ambience 分层混音未实现；先靠 `fadeMusic` + 音量参数近似。
- 视频不解析元数据（时长/分辨率），CLI 只做复制与登记。

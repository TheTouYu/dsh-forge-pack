# 参考：剧情 / 演出（cutscene）

> 写一段故事 → 校验 → 播放器演出 → 验收。详见 `docs/STORY-PIPELINE.md`。

## 1. 最小接入

```js
import { CutscenePlayer } from '../../engine/story/player.js';
import { story } from '../content/story.example.js';

class StoryScene extends Scene {
  enter() {
    this.player = new CutscenePlayer({
      game: this.game,
      script: story,
      sceneId: 'ch01_intro',
      onEnd: () => this.game.setScene('battle'),
    });
    this.auto = 0;
  }
  update(dt) {
    this.player.update(dt);
    this.auto += dt;
    if (this.auto > 4 && this.player.waiting === 'dialogue') this.player.advance(); // 演示用自动推进
  }
  draw(r) { this.player.draw(r); }
}
```

点击/触摸映射（Input 在场景层，player 不读输入）：

```js
onPointer(x, y) {                       // 场景自己的输入回调
  const hit = this.player.hitTest(x, y);
  if (hit && hit.type === 'option') this.player.choose(hit.index);
  else if (this.player.waiting === 'dialogue') this.player.advance();
}
skip() { this.player.skip(); }          // 触发 onEnd({skipped:true})
```

## 2. 播放器 API（确定性）

| 方法/属性 | 说明 |
| --- | --- |
| new CutscenePlayer({game, script, sceneId?, handlers?, onEnd?, dialogue?}) | 构造即开始；非法剧本直接 throw |
| update(dt) | 推进节拍/打字机/fade；无真实时间依赖 |
| advance() | 对话：先跳过打字机，再进下一句；返回是否消费输入 |
| choose(index) | choice 分支；next 为场景 id |
| endVideo() / resolveQte(bool) | video / qte 节拍回调 |
| skip() | 立即结束，触发 onEnd({skipped:true, reason}) |
| draw(r) | DialogueBox + fade 黑幕 |
| hitTest(x,y) | 透传 DialogueBox 热区（需 draw/layout 过） |
| waiting / ended / line / progress / log | 状态机、当前台词、进度、事件时间线 |
| on('beat'/'line'/'choice'/'end') | 事件；日志同时进 player.log，便于回归 |

handlers（可选，覆盖默认引擎适配）：dialogue/camera/audio/fade/video，见 player.js 头注释。

## 3. 剧本校验

```js
import { validateStoryScript, summarizeStory, collectStoryAssetRefs } from '../../engine/story/script.js';
const report = validateStoryScript(story, { assets: { images: [...], audio: [...] } });
if (!report.ok) throw new Error(report.errors[0].path + '：' + report.errors[0].message);
```

CLI 门禁（游戏模板项目内）：

```bash
node tools/story-check.mjs --file src/content/story.example.js --json
node tools/story-check.mjs --dir src/content --assets assets/dist/atlas.json --strict-assets
```

error → exit 1；warning（无 dialogue 场景/资产缺失/不可达节拍/超长台词）不阻断但要在验收里解释。

## 4. 对话框（DialogueBox）

- 纯状态 + 绘制：`show / update / skipTypewriter / setLetterbox / showChoice / layout / draw / hitTest`。
- typewriter：`speed` 为 cps，`instant:true` 或 `speed:0` 直接全显；`update(dt)` 确定性推进。
- 换行：`wrapText(text, maxWidth, measure)` 支持 CJK 逐字断行、ASCII 单词不拆、`\n` 强制换行。
- 立绘：`portrait` 为图集帧名或 null；`portrait` beat 用 who/expression/side 切角色，不硬编码帧名。
- 选项：`showChoice(options)` 后 `layout(r)`/`draw(r)` 计算热区，`hitTest(x,y)` 返回 option/advance。
- letterbox 由 DialogueBox 画；fade 黑幕由 player.draw 画。

## 5. 易错点

- 场景结束后不处理 onEnd → 卡在 cutscene。检查 `player.ended`。
- 选项期间点面板不会 advance（必须 choose）；这是刻意的防误触。
- camera beat 的 duration 会阻塞后续节拍；只想瞬时切镜就省略 duration。
- jump 会立刻切场，jump 后面的 beat 不可达（story-check 会 warning）。
- 不要改 `engine/index.js` 的导出顺序；新导出由 Lead 统一接入。
- 无头测试用 `@napi-rs/canvas` + `Renderer`；player/dialogue 均不触 DOM。

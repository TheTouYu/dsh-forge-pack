# 叙事演出生产线（STORY-PIPELINE）

> 目标：故事是**数据**而不是死代码；从写剧本到进游戏有校验门禁、可回放验证。
> 适用：GameForge v0.3 叙事模块（`engine/story/` + `engine/render/dialogue.js` + `tools/story-check.mjs`）。

## 0. 一句话

剧本 = 场景 `scenes[]` + 节拍 `beats[]`；`validateStoryScript` 门禁数据，`CutscenePlayer` 确定性地演出，
`DialogueBox` 只负责状态与绘制；剧情里引用的每个立绘/音频都必须在演出中出现（引用率 100%）。

## 1. 数据流

```
story.example.js（写作）
   │  validateStoryScript(script, {assets})        ← CLI: tools/story-check.mjs（error 退出 1）
   ▼
CutscenePlayer({game, script, sceneId, handlers})  ← 场景层持有一个播放器实例
   │  update(dt) / advance() / choose(i) / skip()
   ▼
DialogueBox 状态 + draw(r)（打字机/名字条/立绘/选项/letterbox）+ fadeAlpha
   │  handlers.camera/audio/fade/video 适配引擎（无头测试可注入桩）
   ▼
体验验收：截图/录屏、文本量、引用率、覆盖率（见 §8）
```

## 2. 剧本科格式（schemaVersion 1）

```js
{ schemaVersion: 1, id: 'ch01', title: '长虹贯日', chapter: 1,
  scenes: [{ id: 'ch01_intro', bgm: 'music_loop', beats: [/* ... */] }] }
```

| beat | 字段 | 说明 |
| --- | --- | --- |
| dialogue | who, text, portrait?, expression?, speed?, voice? | 一句台词；portrait 是图集帧名或 null；speed=cps |
| wait | ms | 纯停顿；>8s 告警 |
| camera | x?, y?, zoom?, shake?, duration?, ease? | 至少一个运动量；ease 取 EASE 键 |
| fade | to:'black'\|null, duration? | null = 淡回画面 |
| letterbox | on | 电影黑边开关 |
| sfx / music | name, volume?, fadeMs? | 音频名 |
| portrait | who, expression, side? | 切换立绘角色/表情，side=left/right/center |
| choice | options:[{text, next?}] | next 跳到场景；不填则继续本场 |
| qte | prompt?, windowMs?, keys? | 预留：时间窗响应，场景层 resolveQte() |
| video | src, skippable? | 场景层播放完调 endVideo() |
| jump | scene | 立即切场景（后续节拍不可达） |
| end | — | 结束整段演出 |

错误（exit 1）：结构、类型、缺 who/text、jump/choice.next 指向不存在场景、重复 scene id、非法 ease。
警告：场景无 dialogue、整章无可演出节拍、资产缺失、end/jump 后的不可达节拍、单句 >80 字。

## 3. 写作规范

- 场次：每场 1 个目的（信息/冲突/情绪转折），2–6 分钟；一场至少 1 句 dialogue 或 1 个 choice。
- 节拍：一场 8–30 个 beat；连续 3 个以上无对话的非交互节拍必须配镜头运动，否则玩家会以为卡住。
- 台词：单句 ≤ 80 字（校验 warning 门限），一行 ≤ 2 句；一个角色一场 ≤ 12 句。
- 节奏：对话间用 wait 200–600ms 控呼吸；Boss 出场前 silence（无音乐）不超过 1.5s。
- 禁止：`Math.random`/`Date.now` 写进剧本或演出逻辑；每场结尾必须有 jump / choice / end 之一。
- 引用：portrait 用图集真实帧名；资产未产出前可 null，但必须在美术任务卡登记，不能永久占位。

## 4. 镜头语言（至少 5 种，camera beat 组合）

1. **推近**（zoom 1.0→1.5，ease outCubic）：强调台词/情绪。
2. **拉远**（zoom 1.5→1.0）：收束场景、露出环境。
3. **横移**（x 变化 + duration）：展示队伍/战场。
4. **上摇/下摇**（y 变化）：从武器摇到脸、从地面摇到 Boss。
5. **震屏**（shake 0.3–0.9，duration ≤0.5s，battle 张力）：Boss 吼叫/重击，避免连续使用。
6. **急停/顿帧**：duration 0 的 snap 只用于切镜，不用于运动。
7. **景别变化**：通过 zoom 模拟远景/中景/特写；不要在同一句台词里连续两次变焦。

## 5. Boss 对峙模板（可直接套）

```
music(低音量) → fade(black,0.6) → camera(推近 Boss,0.8) → fade(null,0.5)
→ portrait(Boss, rage, right) → dialogue(Boss 挑衅)
→ sfx(boss_roar) + camera(shake 0.8, 0.4) → dialogue(主角回应)
→ wait(300) → choice([拔剑/护人]) → [分支场景] → end
```
要点：Boss 先声后形（先吼再露面）、镜头只推不摇（压迫感）、玩家在 2 次对话内获得选择权。

## 6. 七侠归位演出模板

```
music(主题曲) → camera(拉远) → dialogue(旁白: 第 N 位)
→ portrait(归位角色, resolve, left) → dialogue(一句誓言 ≤40 字)
→ sfx(levelup) + fade(black,0.5) → fade(null,0.5) → end
```
要点：每位归位 40–70 秒、构图一致（左中右站位）、音乐只在集齐时升调；七人模板可参数化生成（who/expression/voice）。

## 7. 叙事资产引用率 100%（死代码检查）

- 演出里引用的每个 portrait/sfx/music/video 都必须存在于 `assets/dist/atlas.json`（`frames/images/audio`），
  `story-check --assets assets/dist/atlas.json --strict-assets` 缺失即失败。
- 反向：为剧情新做的立绘/配音/音乐必须至少被一个 beat 引用；只存在于美术清单却没有演出引用 = 死资产，不予验收。
- 占位策略：立绘未产出允许 `portrait: null`，但 `docs/ART-BIBLE` 或任务卡必须记录"待补帧名 + 期望表情"。

## 8. 演出覆盖率验收（垂直切片门槛）

| 指标 | 门槛 | 采集 |
| --- | --- | --- |
| 剧本校验 | 0 error；warning 逐条说明 | story-check --json |
| beat 类型覆盖 | 单章 ≥ 6 种（含 dialogue/camera/letterbox/fade/end） | summarizeStory().byType |
| 资产引用率 | 100%（strict-assets 通过） | collectStoryAssetRefs |
| 画面证据 | 每场至少 1 张无头截图/录屏 | examples 截图脚本 |
| 文本量 | 首章 ≥ 4000 字（七侠题材叙事密度） | summarizeStory().textLength |
| 演出时长 | 首章 8–15 分钟（预估 ±30%） | summarizeStory().estimatedMs |
| 玩家感知 | 至少 3 名玩家能复述 Boss 对峙与归位场面 | experience scan / 试玩反馈 |

与 `experience scan` 的关系：叙事是"体验契约"里**叙事感**证据的一种；扫描器不直接解析剧本，
但要求剧本产出的截图/录屏与反馈挂到对应体验项，避免"剧情写了但玩家没看到/看不懂"。

## 9. 配音 / 文本量 / 本地化预留

- voice 字段现在就填（音频名），没有配音时演出静音但数据不丢；`voice` 走 `Assets.audio` 命名空间。
- 文本全部走中文文案；portrait/expression 是语义 key，后期换语言不影响演出结构。
- 每句台词独立 beat，便于分句导出 CSV/JSON 给翻译/配音；不要在一句里塞两个角色。
- 本地化预留：dialog text 支持 `\n`；避免在文本里写死标点节奏，用 wait 控节奏。

## 10. 命令与接线

```bash
node templates/game/tools/story-check.mjs --file src/content/story.example.js --json
node templates/game/tools/story-check.mjs --dir src/content --assets assets/dist/atlas.json --strict-assets
node --test test/story-script.test.js test/story-player.test.js test/dialogue.test.js
```

接线（Lead 统一导出）：`engine/story/index.js` 已导出 `validateStoryScript / summarizeStory /
collectStoryAssetRefs / CutscenePlayer`；`DialogueBox / wrapText` 在 `engine/render/dialogue.js`。
场景层最小用法：

```js
this.player = new CutscenePlayer({ game, script: story, sceneId: 'ch01_intro',
  onEnd: () => game.setScene('battle') });
update(dt) { this.player.update(dt); }
draw(r) { this.player.draw(r); }
onPointerDown(x, y) { const hit = this.player.hitTest(x, y);
  if (hit?.type === 'option') this.player.choose(hit.index); else this.player.advance(); }
```

## 11. 反模式

- 把剧情写成 `if (chapter === 1) ...` 的硬编码分支 → 必须数据化。
- 在 player 里读 Input / DOM / 真实时间 → 破坏无头测试与确定性。
- 用 `skip()` 跳过无 onEnd 的演出 → 场景永远卡在 cutscene。
- 剧本没有 `end`/`jump` 就结束 → 可接受（scene-end），但要在场景层处理 onEnd。
- 静音演出不测：音画不同步要现在记录，不能等量产才发现。

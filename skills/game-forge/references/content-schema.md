# 内容契约速查（Agent 直接执行）

> 触发：新增/修改英雄、章节、Boss、成长维度、剧情/音频引用；内容写完准备合并；content-check 报错。
> 完整字段契约 → [docs/CONTENT-SCHEMA.md](../../../docs/CONTENT-SCHEMA.md)；体验硬规则 → [EXPERIENCE-ACCEPTANCE.md](../../../docs/EXPERIENCE-ACCEPTANCE.md)。
> 铁律：新增内容 = 数据 + 引用 + 玩家可见表面 + 验证证据，缺一不可。

## 1. 内容放哪、怎么被读到

- 放游戏仓库 `src/content/`：`heroes.js`（`HEROES`）、`chapters.js`（`CHAPTERS`+`BOSSES`）、
  `growth.js`（`GROWTH`）、`story*.js`（`STORY`/`story`）、可选 JSON（形状相同）。
- 校验器按导出**形状**识别（`mechanic`→hero、`newMechanic`→chapter、`phases`→boss、`scenes`→story、`dimensions`→growth）。
- 内容只放数据与 apply/钩子 id，**逻辑进场景**；不允许把内容硬编码进场景（七侠传七人同骨架教训）。

## 2. 新增英雄必填

```js
{ id, name, role,
  mechanic: { name, resource?, signature: ['专属机制签名', ...] }, // signature 必填 ≥1
  skills: [{ id, type }],                 // 必填 ≥1
  growthHook: { dimension: 'build', text: '…' }, // 必填，维度 id 必须存在
  stats?, portrait? }                     // portrait 是 atlas 键
```
- 每角色 ≥1 专属机制（资源/状态/操作），签名互不重复；**≥3 人时去重率 <70% 直接 error**。
- 技能 `type` 重复率 ≥50% 只 warning，但说明「加同质技能不加机制」，合并前必须解释。
- 遮住名字盲测 ≥6/7 才算过（R2）——content-check 只查结构，不替你过盲测。

## 3. 新增章节必填

```js
{ id, title,
  newMechanic: { name, surface },         // 必填：新玩法元素 + 玩家可见表面
  narrative: { intro, beats: ['…'], bossConfrontation, outro,
               storyScenes: ['ch01_intro', 'ch01_boss'] }, // 引用真实 story 场次
  bgm: 'music_ch01_bamboo',               // 必填：音频清单/计划里的 id
  ambience?, enemies?, boss?, objective?, bg? }
```
- 只换背景和数值 → `chapter-new-mechanic-missing` error；两章复用同名机制 → warning。
- `storyScenes` 悬空 → error；story 文件还没写 → warning（垂直切片早期允许，接演出前必须补）。
- Boss 放 `BOSSES`：`{ id, phases: [{ hp, patterns: ['behavior_id'] }, …], taunt?, storyRef? }`。

## 4. 新增成长维度必填

```js
GROWTH = { schemaVersion: 1,
  dimensions: [{ id, name, type: 'in-game'|'meta', visibility: 'visible'|'hidden', unlock?: {at}, description? }],
  unlock: [{ at: 'chapter:ch01_clear', dimension: ['meta'] }] }
```
- ≥3 维度、≥2 个 visible（visibility 非 hidden）否则 error；unlock 曲线缺失 warning。
- 每个维度必须能回答：玩家在哪看见、怎么提升、在哪回查（R4），只有数据不算。

## 5. 跑什么命令

```bash
node tools/content-check.mjs              # 当前游戏仓库根；有 error 退出码 1
node tools/content-check.mjs --json       # 机读，落盘当验证证据
node tools/content-check.mjs --strict     # 发布前：warning 也失败
```
在 game-forge 仓库里验证模板本身：`node templates/game/tools/content-check.mjs --dir templates/game`。
先跑 `tools/story-check.mjs`（剧本自身）再跑 content-check（章节→剧本引用）。

## 6. 报错怎么修（高频）

| finding | 修法 |
| --- | --- |
| `hero-signature-homogeneous` | 给角色补真正不同的机制签名，不要只换数值/换色 |
| `hero-signature-missing` | 每人 `mechanic.signature` 至少 1 个专属机制 id |
| `chapter-new-mechanic-missing` | 给本章设计 1 个玩家可感知的新玩法元素并写 `surface` |
| `chapter-narrative-missing` | narrative 四字段（intro/beats/bossConfrontation/outro）填满 |
| `story-scene-missing` | 对齐 `src/content/story*.js` 的 `scenes[].id`，或先在故事里加场次 |
| `chapter-bgm-missing` / `audio-track-missing` | 先登记 track id（media-sources/音频清单）再引用 |
| `atlas-key-missing` | 先出 atlas 帧/图（artkit/art-slice）再用键名，不要先写死 |
| `provenance-placeholder-delivered` | 占位符改 `delivered:false`，真实美术才可交付 |
| `growth-dimensions-low` / `growth-visible-low` | 补维度到 ≥3 且 ≥2 个 visible |

## 7. 交付前 checklist

- [ ] `content-check --strict` 通过（或每条 warning 有处置计划）。
- [ ] 新增叙事资产都能在对话/演出/结算里被玩家看见（引用率 100%，不是只写数据）。
- [ ] 新机制/新成长维度有截图或录屏；盲测/试玩证据进 `project/experience/ACCEPTANCE.json`。
- [ ] 有 `sourceType` + 授权；程序占位符清零；`PROVENANCE.json` 无 placeholder delivered。
- [ ] 存档 id 若改动，已写迁移映射（id 是存档引用键）。

## 8. 常见坑

- 先写内容后补引用 → 悬空 id 返工；先登记 story/audio/atlas 再引用。
- 用「加内容」代替「加机制」→ 第 2 章起重复；每章必须新机制。
- 角色只换技能名/颜色 → 签名去重率低；机制差异要能被玩家说出口。
- 成长只写数值表 → 玩家感知不到；先确定 UI 表面再写维度。
- 内容契约全绿 ≠ 好玩；validation 证据（真人试玩/评分）缺一不可。

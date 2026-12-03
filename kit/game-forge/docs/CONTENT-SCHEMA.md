# 内容契约 CONTENT-SCHEMA（v1 草案）

> 状态：v1 草案，**新增字段可选、旧字段冻结**。破坏性改动必须先改本文 + 校验器 + 迁移说明，再改数据。
> 执行版速查 → [skill/game-forge/references/content-schema.md](../skill/game-forge/references/content-schema.md)
> 体验硬规则 → [EXPERIENCE-ACCEPTANCE.md](./EXPERIENCE-ACCEPTANCE.md)（R2 角色差异 / R3 每章新机制 / R4 成长≥3 维）
> 模板与示例 → `templates/game/src/content/*.example.js`；校验器 → `templates/game/tools/content-check.mjs`

## 1. 定位：内容先是数据，再是代码

游戏内容（英雄/章节/Boss/成长/剧情/音频）写成 `src/content/` 下的数据模块或 JSON，由场景消费，
**不允许把内容硬编码进场景逻辑**（七侠传教训：七人共用同一战斗循环）。本契约保证：① 结构可校验；
② 引用不悬空（story/audio/atlas/Boss，文件存在才校验、存在后必严）；③ 差异可度量（英雄 `mechanic.signature`、
章节 `newMechanic`、成长 `dimensions`，供同质化/成长门禁读取）。

## 2. schemaVersion 与兼容规则

- 每个内容文件建议导出顶层常量；整包可带 `schemaVersion: 1`（对象型数据）。`content-check` 当前只认 v1 形状。
- **新增字段一律可选**：读取方必须忽略未知字段；校验器只对本文标「必填」的字段报 error。
- **修改语义等价于破坏性改动**：改字段含义、改必填、改 id 命名规则、改引用格式，都算破坏性。
- 破坏性改动流程（不可跳步）：① 先改本文（字段表 + 迁移说明 + 版本记录）并提 issue/ADR；② 改校验器，
  新字段给默认值或 warning 期、旧字段至少保留一个版本；③ 数据双写/脚本迁移（`content-check --json`
  前后对比 0 新增 error）；④ 更新模板示例与测试；⑤ 通知 Lead 接 `engine/index.js` 与文档链接，迁移完再删旧字段。

## 3. 文件布局（约定，不是硬限制）

| 文件 | 导出 | 内容 |
| --- | --- | --- |
| `src/content/heroes.js` | `HEROES` | hero[]（可选用对象 map） |
| `src/content/chapters.js` | `CHAPTERS`、`BOSSES` | chapter[]、boss[] |
| `src/content/growth.js` | `GROWTH` | {schemaVersion, dimensions[], unlock[]} |
| `src/content/story*.js` | `STORY` / `story` / default | story 剧本（字节契约见 docs/STORY-PIPELINE.md） |
| `src/content/*.json` | 任意 | 同形状数据（推荐未来做内容表时使用） |

校验器按**导出形状**识别（`mechanic`→hero、`newMechanic`→chapter、`phases`→boss、`scenes`→story），
不写死文件名；新游戏仍请按上表命名，便于人与 Agent 找到。

## 4. Hero（英雄）

```js
{
  id: 'hero_qing',            // 必填，全局唯一（与 story/存档/atlas 共同引用）
  name: '青锋',               // 必填，玩家可见
  role: '近战 · 连斩',        // 必填，选人页展示的定位词
  mechanic: {                 // 必填：角色差异的唯一判定源
    name: '剑气叠层',         // 必填
    resource: { id: 'sword_intent', name: '剑意', max: 5 }, // 可选：专属资源
    signature: ['charged_dash', 'combo_mark', 'parry_window'], // 必填 ≥1，专属机制签名（互不重复）
  },
  stats: { maxHp: 120, speed: 150 }, // 可选：数值表
  skills: [{ id: 'qing_slash', name: '破风斩', type: 'melee', icon: 'ui_skill_qing_slash' }], // 必填 ≥1
  growthHook: { dimension: 'build', text: '…' }, // 必填：字符串或 {dimension, text}
  portrait: 'hero_qing_portrait', // 可选：atlas 键，存在 atlas 时校验
}
```

判定：缺 `id/name/role/mechanic/signature/skills/growthHook` → error；
- **≥3 名英雄时**，`signature` 排序去重率 = 不同签名/角色数，**<70% → error**（角色同质化，R2）；
- 全部技能 `type` 重复率 **≥50% → warning**（技能原型重复，先做专属机制）；
- `growthHook.dimension` 必须存在于 growth 维度 id。

## 5. Boss（首领）

```js
{
  id: 'boss_shadow_guard',    // 必填
  name: '影卫',               // 可选
  phases: [{ hp: 160, patterns: ['shadow_dash', 'fan_blades'] }], // 必填 ≥1；hp>0，patterns ≥1
  taunt: '影卫：「借你剑一用。」', // 可选：对峙台词
  storyRef: 'ch01_boss',      // 可选：对应 story 场次 id；story 存在时校验
}
```
阶段 `patterns` 是「行为 id」而不是数值：新 Boss 的价值在行为组合，不在血量翻倍。

## 6. Chapter（章节）

```js
{
  id: 'ch01',                 // 必填
  title: '第一章 · 竹林试炼', // 必填
  newMechanic: {              // 必填：本章新玩法元素（R3），不能只换背景与数值
    name: '风向机关',
    surface: '关卡内竹阵：风向左推角色与弹体', // 玩家可见表面（缺失 warning）
  },
  narrative: {                // 必填：叙事资产必须接线
    intro: '…',               // 必填：章节开场
    beats: ['…', '…'],        // 必填 ≥1：剧情节拍
    bossConfrontation: '…',   // 必填：Boss 对峙
    outro: '…',               // 必填：章节收尾
    storyScenes: ['ch01_intro', 'ch01_boss', 'ch01_outro'], // 引用 story 场次（缺失 warning，悬空 error）
  },
  bgm: 'music_ch01_bamboo',   // 必填：曲目 id，与音频清单/计划对齐
  ambience: 'amb_ch01_bamboo',// 可选：环境音 id（存在清单时校验）
  enemies: ['bamboo_imp'],    // 可选但推荐：敌人/障碍 id（缺失 warning）
  boss: 'boss_shadow_guard',  // 可选但推荐：Boss id（引用不存在 → error）
  objective: '穿过竹林，在风眼中击败影卫。', // 可选但推荐：玩家目标（缺失 warning）
  bg: 'bg_ch01_bamboo',       // 可选：atlas 背景键（存在 atlas 时校验）
}
```
规则：
- **每章至少 1 个 newMechanic**（error），且不同章不可复用同名机制（warning）；
- 叙事四字段缺失 → error；`storyScenes` 引用的场次必须存在（story 数据不存在时降级 warning）；
- `bgm` 必须是音频清单/计划里的 track id（清单不存在时降级 warning）。

## 7. Growth（成长）

```js
export const GROWTH = {
  schemaVersion: 1,
  dimensions: [ // 必填 ≥3；至少 2 个 visible（visibility 非 hidden）
    { id: 'build', name: '局内构筑', type: 'in-game', visibility: 'visible', unlock: { at: 'run:first_levelup' }, description: '…' },
    { id: 'meta', name: '局外养成', type: 'meta', visibility: 'visible', unlock: { at: 'chapter:ch01_clear' }, description: '…' },
    { id: 'challenge', name: '章节挑战', type: 'meta', visibility: 'visible', unlock: { at: 'chapter:ch01_clear' }, description: '…' },
  ],
  unlock: [{ at: 'chapter:ch01_clear', dimension: ['meta', 'challenge'] }], // 解锁曲线；缺失 warning
};
```
- `type` 只认 `in-game`（局内）或 `meta`（局外）；`visibility: 'hidden'` 表示未解锁前隐藏。
「可见」指玩家在 HUD/面板/结算能看到并回查，不是数据里写了算（R4）。

## 8. 引用规则：story / audio / atlas / PROVENANCE

| 引用 | 来源文件 | 校验方式 | 缺失时 |
| --- | --- | --- | --- |
| story 场次 | `src/content/story*.js` 的 `scenes[].id` | 章节 `storyScenes` / Boss `storyRef` | story 数据不存在 → warning；存在但 id 不存在 → error |
| audio 曲目 | `project/audio/music.json`（回退 `tools/media-sources.json` 计划） | 章节 `bgm/ambience` | 清单与计划都没有 → warning；有清单/计划但 id 不存在 → error |
| atlas 键 | `assets/dist/atlas.json` | hero `portrait`/`frames`、skill `icon`、chapter `bg` 等 | atlas 不存在 → warning；存在但键不存在 → error |
| 美术来源 | `project/assets/PROVENANCE.json` | `assets[].sourceType/delivered` | 文件不存在 → warning；`procedural-placeholder + delivered:true` → error |

PROVENANCE 规则与 artkit 一致：**程序占位符（procedural-placeholder）不得 `delivered:true`**；
`delivered:false` 的资产数量在交付前清零（warning 提示）。生成/校验入口见 artkit 与 `docs/ART-PIPELINE.md`。

## 9. 校验器用法

```bash
node tools/content-check.mjs                 # 当前游戏目录（游戏仓库根执行）
node tools/content-check.mjs --dir <game>    # 指定游戏目录
node tools/content-check.mjs --json          # 机读：{schemaVersion, tool, root, ok, summary, content, findings, sources}
node tools/content-check.mjs --strict        # warning 也失败（发布前用；垂直切片早期不要开）
```
退出码 0 = 无 error；1 = 有 error/参数错/目录不存在/模块加载失败。也可 `import { checkProject } from
'./tools/content-check.mjs'` 复用 report。建议每轮迭代收尾跑一次，Lead 验收时把 `--json` 落盘当证据。

## 10. finding 清单（速查）

**error（阻塞）**：`content-dir-missing` `content-empty` `content-load-failed` `heroes-missing` `hero-missing-field`
`hero-mechanic-missing` `hero-signature-missing` `hero-skills-missing` `hero-skill-missing-field` `hero-growth-hook-missing`
`hero-signature-homogeneous` `hero-growth-hook-dangling` `chapters-missing` `chapter-missing-field`
`chapter-new-mechanic-missing` `chapter-narrative-missing` `story-scenes-missing` `story-scene-missing`
`chapter-bgm-missing` `audio-track-missing` `boss-missing-field` `boss-phases-missing` `boss-phase-invalid`
`boss-missing` `boss-story-ref-missing` `growth-missing` `growth-dimensions-low` `growth-visible-low`
`growth-dimension-invalid` `audio-manifest-invalid` `atlas-manifest-invalid` `atlas-key-missing`
`provenance-invalid` `provenance-placeholder-delivered`

**warning（交付前清零）**：`heroes-too-few` `skill-type-duplicate` `duplicate-content-id` `chapter-repeated-mechanic`
`chapter-new-mechanic-surface` `narrative-no-story-ref` `story-data-missing` `chapter-objective-missing`
`chapter-enemies-missing` `chapter-boss-missing` `boss-data-missing` `audio-manifest-missing` `atlas-manifest-missing`
`growth-unlock-missing` `provenance-missing` `provenance-undelivered`

## 11. 与 save 迁移 / experience scan 的关系

- **save 迁移**：`id` 是存档引用键。改 id = 破坏性改动，必须加存档迁移（旧→新 id 映射 + 旧存档可选读）并登记版本；
  新增可选字段不需要迁移。**experience scan** 看代码层接线，content-check 看数据层契约，互补（数据全绿但扫描 p0 仍不可交付）。
- **story-check** 校验剧本自身，content-check 校验章节→剧本引用，先 story-check 后 content-check。
- **双轨验收**：content-check 属于 Verification；通过不代表好玩，Validation 证据见 EXPERIENCE-ACCEPTANCE.md §5。

## 12. 反模式（七侠教训，看到就停）

| 反模式 | 后果 | 本契约的拦截 |
| --- | --- | --- |
| 角色共用同骨架、只换颜色 | 盲测识别失败（R2） | `hero-signature-homogeneous` / `skill-type-duplicate` |
| 章节只换背景和数值 | 第 2 章起重复（R3） | `chapter-new-mechanic-missing` |
| 叙事写完不接线 | dead code（narrative.js 0 引用） | `chapter-narrative-missing` / `story-scene-missing` |
| 无成长或只写数据 | 玩家感知不到（R4） | `growth-dimensions-low` / `growth-visible-low` |

## 13. 新增内容 checklist

- [ ] hero：签名与已有角色不重复、`growthHook.dimension` 存在；chapter：`newMechanic.surface` + narrative 四字段 +
  `storyScenes` 真实；boss：≥2 阶段且行为不同、`storyRef` 指向对峙场次；growth：type 合法、visible/hidden 明确、unlock 有触发点。
- [ ] 音频/美术新键先登记（media-sources/atlas）再引用；PROVENANCE 占位符清零。
- [ ] `node tools/content-check.mjs --json` 0 error，新增 warning 有处置计划；`project/experience/ACCEPTANCE.json` 补证据。

## 14. 版本记录
| v1 · 2026-12-03 | 冻结 hero/boss/chapter/growth 最小契约；content-check 首版；新增字段可选。 |

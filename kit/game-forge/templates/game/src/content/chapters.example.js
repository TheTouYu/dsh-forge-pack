// src/content/chapters.example.js — 内容契约示例：2 章 + 2 个 Boss。
// 字段契约见 docs/CONTENT-SCHEMA.md；改完跑 node tools/content-check.mjs。
// 注意：每章必须有 1 个 newMechanic（只换背景和数值不算）；
// narrative 四个字段必填，storyScenes 引用 src/content/story*.js 里真实存在的场次 id。
// 本示例的 story 只覆盖第一章（story.example.js 的 ch01_intro/ch01_boss/ch01_outro），
// 第二章接演出后补 storyScenes，否则 content-check 会给 narrative-no-story-ref warning。
export const CHAPTERS = [
  {
    id: 'ch01',
    title: '第一章 · 竹林试炼',
    newMechanic: {
      name: '风向机关',
      surface: '关卡内竹阵：风向左推角色与弹体，玩家可主动借风位移',
      desc: '可交互竹阵改变移动/弹道方向，需读风再出手；不是数值变化。',
    },
    narrative: {
      intro: '青锋踏入竹林，风里带着杀意。',
      beats: ['竹阵铃响，霜灵循声而来。', '风停的一瞬，竹海尽头现出影卫。'],
      bossConfrontation: '影卫：「借你剑一用。」',
      outro: '影卫遁入竹影，只留下一枚断刃。',
      storyScenes: ['ch01_intro', 'ch01_boss', 'ch01_outro'],
    },
    bgm: 'music_ch01_bamboo',
    ambience: 'amb_ch01_bamboo',
    enemies: ['bamboo_imp', 'wind_wisp'],
    boss: 'boss_shadow_guard',
    objective: '穿过竹林，在风眼中击败影卫。',
    bg: 'bg_ch01_bamboo',
  },
  {
    id: 'ch02',
    title: '第二章 · 夜渡寒潭',
    newMechanic: {
      name: '冰面追逐',
      surface: '冰面滑行 + 追逐战：冰面随时碎裂，追兵从后方逼近',
      desc: '移动惯性与地形塌陷构成新规则，需要规划路线而不是站桩输出。',
    },
    narrative: {
      intro: '寒潭之上浮着碎冰，追兵的马蹄声越来越近。',
      beats: ['霜灵以冰域封住追兵，冰面却开始碎裂。'],
      bossConfrontation: '寒潭主人：「你们不该来。」',
      outro: '寒潭主人收起杀意，指向上游的灯火。',
    },
    bgm: 'music_ch02_river',
    ambience: 'amb_ch02_river',
    enemies: ['ice_skater', 'frost_hound'],
    boss: 'boss_pond_keeper',
    objective: '在冰面碎裂前抵达寒潭深处。',
    bg: 'bg_ch02_river',
  },
];

export const BOSSES = [
  {
    id: 'boss_shadow_guard',
    name: '影卫',
    phases: [
      { hp: 160, patterns: ['shadow_dash', 'fan_blades'] },
      { hp: 120, patterns: ['shadow_clone', 'ribbon_snare'] },
    ],
    taunt: '影卫：「借你剑一用。」',
    storyRef: 'ch01_boss',
  },
  {
    id: 'boss_pond_keeper',
    name: '寒潭主人',
    phases: [
      { hp: 220, patterns: ['ice_wave', 'frozen_spikes'] },
      { hp: 180, patterns: ['frozen_mirror', 'ice_prison'] },
    ],
    taunt: '寒潭主人：「你们不该来。」',
  },
];

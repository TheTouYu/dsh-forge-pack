// 纯数据：1 章 + 1 Boss（含波次与叙事）
export const CHAPTERS = [
  {
    id: 'ch01',
    key: 'ch01',
    name: '第一章 · 灰烬林地',
    objective: '穿过灰烬林地，击败余火守卫。',
    length: 1280,
    duration: 45,
    narrative: {
      intro: ['烬羽踏入灰烬林地，空气里全是焦土味。'],
      beats: ['火光深处传来铁链拖动声。'],
      bossConfrontation: '余火守卫：「余烬未熄，你也别想走。」',
      outro: '守卫跪倒，余火化作一枚火种。',
      storyScenes: ['ch01_intro', 'ch01_boss'],
    },
    enemies: ['cinder_slime', 'ember_moth'],
    elite: 'ember_moth',
    boss: 'boss_cinder_warden',
    waves: [
      { at: 0, spawns: [{ kind: 'cinder_slime', count: 5, interval: 0.8, edge: 'right' }] },
      { at: 10, spawns: [{ kind: 'ember_moth', count: 2, interval: 1.2, edge: 'left' }] },
    ],
    bgm: 'music_ch01_ember',
    ambience: 'amb_ch01_ember',
    bg: 'bg_ch01_ember',
  },
];

export const BOSSES = [
  {
    id: 'boss_cinder_warden',
    name: '余火守卫',
    phases: [
      { hp: 140, patterns: ['ember_wave', 'shield_up'] },
      { hp: 90, patterns: ['ember_wave', 'cinder_rain'] },
    ],
    taunt: '余烬未熄，你也别想走。',
  },
];

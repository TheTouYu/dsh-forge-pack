// 纯数据：1 名英雄（含专属机制资源/技能/被动/内联武器）
export const HEROES = [
  {
    id: 'hero_ember',
    name: '烬羽',
    role: '远程 · 灼烧',
    mechanic: {
      name: '余烬印记',
      resource: { id: 'ember_mark', name: '余烬', max: 4 },
      signature: ['burn_stack', 'flare_dash', 'phoenix_guard'],
      description: '命中叠加余烬，满层引爆并刷新冲刺。',
    },
    stats: { maxHp: 95, speed: 168, attack: 10, defense: 2 },
    weapon: { name: '烬羽弩', kind: 'shot', cooldown: 0.5, damage: 4, speed: 420 },
    skills: [
      { id: 'ember_shot', name: '灼羽箭', type: 'ranged', cooldown: 0.8, icon: 'ui_skill_ember_shot' },
      { id: 'flame_field', name: '烬火域', type: 'zone', cooldown: 6, icon: 'ui_skill_flame_field' },
    ],
    passive: { name: '浴火', type: 'revive_once', desc: '每局首次重伤时以余烬护体免死。', power: 1 },
    growthHook: { dimension: 'build', text: '余烬满层三选一强化' },
    portrait: 'hero_ember_portrait',
  },
];

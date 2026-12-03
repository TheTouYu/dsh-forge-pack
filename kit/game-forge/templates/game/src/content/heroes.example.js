// src/content/heroes.example.js — 内容契约示例：2 名英雄（可复制为 heroes.js 后改数据）。
// 字段契约见 docs/CONTENT-SCHEMA.md；改完跑 node tools/content-check.mjs。
// 关键：mechanic.signature 是角色差异判定依据，每人至少 1 个专属机制签名且互不相同。
export const HEROES = [
  {
    id: 'hero_qing',
    name: '青锋',
    role: '近战 · 连斩',
    mechanic: {
      name: '剑气叠层',
      resource: { id: 'sword_intent', name: '剑意', max: 5 },
      signature: ['charged_dash', 'combo_mark', 'parry_window'],
      description: '冲刺穿身积攒剑意，格挡成功立即满层；满层进入强化连斩。',
    },
    stats: { maxHp: 120, speed: 150, attack: 12, defense: 3 },
    skills: [
      { id: 'qing_slash', name: '破风斩', type: 'melee', cooldown: 0.6, icon: 'ui_skill_qing_slash' },
      { id: 'qing_parry', name: '回风守', type: 'counter', cooldown: 4, icon: 'ui_skill_qing_parry' },
    ],
    growthHook: { dimension: 'build', text: '剑意满层时进入三选一强化（连斩/格挡/穿身）' },
    portrait: 'hero_qing_portrait',
  },
  {
    id: 'hero_shuang',
    name: '霜灵',
    role: '远程 · 标记',
    mechanic: {
      name: '寒霜标记',
      resource: { id: 'frost_mark', name: '霜印', max: 3 },
      signature: ['ranged_mark', 'freeze_field', 'snowling_summon'],
      description: '命中叠霜印，满层冻结并召唤雪灵协战，与近战角色玩法完全不同。',
    },
    stats: { maxHp: 90, speed: 165, attack: 9, defense: 2 },
    skills: [
      { id: 'shuang_arrow', name: '霜羽箭', type: 'ranged', cooldown: 0.8, icon: 'ui_skill_shuang_arrow' },
      { id: 'shuang_field', name: '冰域', type: 'zone', cooldown: 6, icon: 'ui_skill_shuang_field' },
    ],
    growthHook: { dimension: 'bond', text: '霜印满层后雪灵驻场，解锁羁绊成长线' },
    portrait: 'hero_shuang_portrait',
  },
];

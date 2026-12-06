// 纯数据 + 一个派生数值函数（验证 convert 的 safeJson 会丢弃函数）
export const WEAPONS = {
  ember_bow: {
    id: 'ember_bow',
    name: '烬羽弩',
    kind: 'shot',
    maxLevel: 5,
    icon: 'weapon_ember_bow',
    desc: '连续射击，满级双发。',
    stats(level) {
      return { damage: 4 + level, cooldown: Math.max(0.2, 0.5 - level * 0.05) };
    },
  },
};

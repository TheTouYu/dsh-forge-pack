// 故意在模块顶层抛错：验证 scaffold 的静态解析降级路径（纯数据 ESM 假设被打破）
export const HEROES = [
  { id: 'static_hero', name: '静态英雄', stats: { maxHp: 100 }, skills: [] },
];
throw new Error('fixture: content module is not pure data');

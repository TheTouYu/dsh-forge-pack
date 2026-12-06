// 纯数据：3 个成长维度
export const GROWTH = {
  schemaVersion: 1,
  dimensions: [
    { id: 'build', name: '局内构筑', type: 'in-game', visibility: 'visible', unlock: { at: 'run:first_levelup' }, description: '每局升级三选一。' },
    { id: 'meta', name: '局外养成', type: 'meta', visibility: 'visible', unlock: { at: 'chapter:ch01_clear' }, description: '通关后解锁养成。' },
    { id: 'challenge', name: '章节挑战', type: 'meta', visibility: 'hidden', unlock: { at: 'chapter:ch01_clear' }, description: '通关后解锁挑战。' },
  ],
  unlock: [{ at: 'chapter:ch01_clear', dimension: ['meta', 'challenge'] }],
};

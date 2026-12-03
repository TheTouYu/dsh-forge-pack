// src/content/growth.example.js — 内容契约示例：4 个成长维度（3 个可见）+ 解锁曲线。
// 字段契约见 docs/CONTENT-SCHEMA.md；改完跑 node tools/content-check.mjs。
// 硬规则：≥3 个维度、至少 2 个可见（visibility 非 hidden），见 docs/EXPERIENCE-ACCEPTANCE.md R4。
export const GROWTH = {
  schemaVersion: 1,
  dimensions: [
    {
      id: 'build',
      name: '局内构筑',
      type: 'in-game',
      visibility: 'visible',
      unlock: { at: 'run:first_levelup' },
      description: '每局升级三选一（连斩/格挡/穿身），本局内可感知变强。',
    },
    {
      id: 'meta',
      name: '局外养成',
      type: 'meta',
      visibility: 'visible',
      unlock: { at: 'chapter:ch01_clear' },
      description: '通关第一章后解锁角色养成面板，用素材提升基础属性。',
    },
    {
      id: 'challenge',
      name: '章节挑战',
      type: 'meta',
      visibility: 'visible',
      unlock: { at: 'chapter:ch01_clear' },
      description: '每章通关解锁无伤/限时挑战，结算页可回查成绩。',
    },
    {
      id: 'bond',
      name: '角色羁绊',
      type: 'meta',
      visibility: 'hidden',
      unlock: { at: 'chapter:ch02_clear' },
      description: '第二章后解锁羁绊养成（雪灵协战强化），未解锁前隐藏。',
    },
  ],
  unlock: [
    { at: 'chapter:ch01_clear', dimension: ['meta', 'challenge'] },
    { at: 'chapter:ch02_clear', dimension: ['bond'] },
  ],
};

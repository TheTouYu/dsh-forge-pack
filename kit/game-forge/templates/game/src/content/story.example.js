/**
 * story.example.js — 示例剧情（3 场：开场对白 → Boss 对峙 → 七侠归位）。
 *
 * 用途：游戏模板里的剧情数据样板；演示 13 种 beat 中的 9 种：
 *   music / letterbox / fade / camera / portrait / dialogue / wait / sfx / choice / jump / end
 * 校验：node tools/story-check.mjs（本目录所在游戏项目）；引擎侧 CutscenePlayer 直接播。
 *
 * 约定：
 *   - who 用中文角色名；portrait 是图集帧名或 null（立绘资产产出前可先 null）；
 *   - 台词单句 <= 80 字；镜头节拍必须有明确运动意图（推/拉/摇/震）；
 *   - scene id 供章节内容（chapters.example.js 的 narrative.storyScenes）引用。
 */

export const story = {
  schemaVersion: 1,
  id: 'ch01',
  title: '长虹贯日',
  chapter: 1,
  scenes: [
    {
      id: 'ch01_intro',
      bgm: 'music_loop',
      beats: [
        { type: 'music', name: 'music_loop', volume: 0.55 },
        { type: 'letterbox', on: true },
        { type: 'fade', to: 'black', duration: 0.6 },
        { type: 'camera', x: 180, y: 320, zoom: 1.5, duration: 0.9, ease: 'outCubic' },
        { type: 'fade', to: null, duration: 0.5 },
        { type: 'portrait', who: '虹猫', expression: 'calm', side: 'left' },
        {
          type: 'dialogue',
          who: '虹猫',
          text: '七剑合璧之后，山林安静得能听见风穿过松针的声音。',
          portrait: 'hero_idle_0',
          expression: 'calm',
          speed: 26,
        },
        { type: 'wait', ms: 400 },
        {
          type: 'dialogue',
          who: '蓝兔',
          text: '虹猫，你看东边的云——那不是雨云，是黑心虎的毒雾。',
          portrait: null,
          expression: 'alert',
          speed: 26,
        },
        { type: 'camera', x: 260, y: 300, zoom: 1.8, duration: 0.7, ease: 'outQuad' },
        {
          type: 'dialogue',
          who: '虹猫',
          text: '该来的躲不掉。蓝兔，跟我去七侠谷。',
          portrait: 'hero_idle_1',
          expression: 'resolve',
          speed: 24,
        },
        { type: 'jump', scene: 'ch01_boss' },
      ],
    },
    {
      id: 'ch01_boss',
      bgm: 'music_loop',
      beats: [
        { type: 'music', name: 'music_loop', volume: 0.7 },
        { type: 'sfx', name: 'boss_roar' },
        { type: 'camera', x: 180, y: 300, zoom: 1.2, shake: 0.8, duration: 0.4, ease: 'outQuad' },
        { type: 'portrait', who: '黑心虎', expression: 'rage', side: 'right' },
        {
          type: 'dialogue',
          who: '黑心虎',
          text: '长虹剑的传人？就凭你，也想拦住本座的毒瘴大军？',
          portrait: null,
          expression: 'rage',
          speed: 22,
        },
        {
          type: 'dialogue',
          who: '虹猫',
          text: '剑在手，侠在心。七侠谷前，一步不退。',
          portrait: 'hero_idle_0',
          expression: 'resolve',
          speed: 20,
        },
        { type: 'wait', ms: 300 },
        {
          type: 'choice',
          options: [
            { text: '拔剑迎战', next: 'ch01_outro' },
            { text: '先护住蓝兔', next: 'ch01_outro' },
          ],
        },
      ],
    },
    {
      id: 'ch01_outro',
      beats: [
        { type: 'music', name: 'music_loop', volume: 0.4 },
        { type: 'camera', x: 180, y: 320, zoom: 1, duration: 0.6, ease: 'inOutQuad' },
        { type: 'fade', to: 'black', duration: 0.4 },
        { type: 'fade', to: null, duration: 0.4 },
        { type: 'letterbox', on: false },
        {
          type: 'dialogue',
          who: '蓝兔',
          text: '毒雾散了。七侠归位，只差最后一位。',
          portrait: null,
          expression: 'soft',
          speed: 26,
        },
        {
          type: 'dialogue',
          who: '虹猫',
          text: '那就去找他。七剑归位，长虹贯日。',
          portrait: 'hero_idle_1',
          expression: 'resolve',
          speed: 24,
        },
        { type: 'sfx', name: 'levelup' },
        { type: 'end' },
      ],
    },
  ],
};

export default story;

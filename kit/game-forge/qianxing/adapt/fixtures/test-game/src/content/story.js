// 纯数据：2 场剧情（官方 GF story 契约子集）
export const story = {
  schemaVersion: 1,
  id: 'ch01',
  title: '灰烬火种',
  chapter: 1,
  scenes: [
    {
      id: 'ch01_intro',
      bgm: 'music_ch01_ember',
      beats: [
        { type: 'music', name: 'music_ch01_ember', volume: 0.5 },
        { type: 'fade', to: 'black', duration: 0.5 },
        { type: 'dialogue', who: '烬羽', text: '焦土之下，还有火在烧。', portrait: 'hero_ember_idle', expression: 'calm' },
        { type: 'sfx', name: 'chain_drag' },
        { type: 'jump', scene: 'ch01_boss' },
      ],
    },
    {
      id: 'ch01_boss',
      beats: [
        { type: 'camera', x: 180, y: 300, zoom: 1.6, duration: 0.6, ease: 'outCubic' },
        { type: 'dialogue', who: '余火守卫', text: '余烬未熄，你也别想走。', portrait: null, expression: 'rage' },
        { type: 'choice', options: [
          { text: '拔弩迎战', next: 'ch01_outro' },
          { text: '先护住火种', next: 'ch01_outro' },
        ] },
        { type: 'end' },
      ],
    },
  ],
};

export default story;

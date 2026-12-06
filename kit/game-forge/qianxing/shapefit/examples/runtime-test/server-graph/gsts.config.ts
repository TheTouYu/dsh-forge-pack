import type { GstsConfig } from '../../src/compiler/gsts_config.js'

// 隔离 fixture：qax_bgm(index) → 修改玩家背景音乐。inject 只用于读目标地图的信号注册表。
// 用法：node bin/gsts.mjs -c tests/qax_bgm/gsts.config.ts --noinject
const config: GstsConfig = {
  compileRoot: './src',
  entries: ['.'],
  outDir: '../../.scratch/qax-bgm/dist',
  inject: {
    gameRegion: 'China',
    playerId: 110170759,
    mapId: 1073741852
  }
}

export default config

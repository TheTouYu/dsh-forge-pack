// 由 game-forge qianxing/host 生成（确定性产物；改动请改 blueprint/spec 后重新生成）
// 宿主：xgenshin-ts（TheTouYu/genshin-ts fork）；前置：宿主仓库已构建（dist/src/cli/gsts.js 存在）。
import type { GstsConfig } from 'genshin-ts'

const config: GstsConfig = {
  compileRoot: '.',
  entries: ['./src'],
  outDir: './dist',
  inject: {
    gameRegion: "China",
    playerId: 110170759,
    mapId: 1073741829,
    nodeGraphId: 1073741825,
  },
}

export default config

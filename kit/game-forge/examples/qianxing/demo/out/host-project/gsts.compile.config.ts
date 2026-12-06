// 由 game-forge qianxing/host 生成（编译专用配置，确定性产物；无 inject，可在无游戏安装的机器编译）
// 注入请用 gsts.config.ts（含 inject），由 injectProject 调用。
import type { GstsConfig } from 'genshin-ts'

const config: GstsConfig = {
  compileRoot: '.',
  entries: ['./src'],
  outDir: './dist',
}

export default config

// tools/ai.adapter.mjs — 模板自带示例适配器：内置取数游戏。
//
// 接入真实游戏时：
//   1. 保留这里的接口形状，把规则换成你的游戏（initial/apply/status/key）；
//   2. 把 engine(level, {timeMs, seed}) 换成你的 AI 搜索/策略；
//   3. 用 --self-test 先验证工具，再跑 node tools/calibrate.mjs。
// 接口与门禁口径见 docs/DIFFICULTY.md。
import { createToyAdapter } from './toy-adapter.mjs';

export default createToyAdapter();

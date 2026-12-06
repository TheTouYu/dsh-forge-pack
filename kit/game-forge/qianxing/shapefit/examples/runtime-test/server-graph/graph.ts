// 服务端图：保留既有 qax_ping→qax_pong 闭环，新增 qax_bgm(music_index) → 修改玩家背景音乐。
// 节点 597「修改玩家背景音乐」(Execution.Sound_Effect.Set_BGM)。
import { EntityType } from 'genshin-ts/definitions/enum'
import { defineSignal, g } from 'genshin-ts/runtime/core'

const Ping = defineSignal('qax_ping', [['value', 'int']])
const Pong = defineSignal('qax_pong', [['value', 'int']])
const Bgm = defineSignal('qax_bgm', [['index', 'int'], ['duration', 'float']])

const GRAPH_ID = 1073741825
const ARM_PONG_VALUE = 1111n

g
  .server({ id: GRAPH_ID, name: '_GSTS_qax_server_signal' })
  .on('whenEntityIsCreated', (_evt, f) => {
    f.printString('qax-server-signal-armed')
    const players = f.getSpecifiedTypeOfEntitiesOnTheField(EntityType.Player)
    const player = f.getCorrespondingValueFromList(players, 0n)
    f.sendSignalToClientScript(Pong, player, ARM_PONG_VALUE)
  })
  .onSignal(Ping, (evt, f) => {
    f.printString('qax-server-signal-pong')
    const players = f.getSpecifiedTypeOfEntitiesOnTheField(EntityType.Player)
    const player = f.getCorrespondingValueFromList(players, 0n)
    f.sendSignalToClientScript(Pong, player, f.addition(evt.params.value, 1n))
  })
  .onSignal(Bgm, (evt, f) => {
    f.printString('qax-server-bgm')
    // 多人正确：用「信号来源实体」（发信号的那个玩家），不是 Player 列表第 0 个
    // 编译器当前无法连「监听信号」的 事件源实体/信号来源实体 输出（ir_to_gia: ordinary data edge pin missing 12.2->14.0），
    // 先退回 Player 列表第 0 个：单人正确；多人会错打到 0 号玩家（已记缺陷，等编译器修或改玩家模板变量）。
    const players = f.getSpecifiedTypeOfEntitiesOnTheField(EntityType.Player)
    const player = f.getCorrespondingValueFromList(players, 0n)
    // 参数照抄参考元件（千星音乐播放器 V1.2.0 的 MP-设置BGM 里 597 的接法）：
    //   InParam[1] 背景音乐索引 = 当前BGM索引；[2] 开始时间 = 进度条当前值(0)；
    //   [3] 结束时间 = 进度条最大值(曲长)；[4] 音量=MP-当前音量；[5] 循环=false；
    //   [6] 循环间隔=1；[7] 播放速度=clamp(0.5..2)=1；[8] 允许渐入渐出=false。
    // 上一版把 [2]/[3] 都填 0 且 loop=true，真机一声没有——结束时间 0 很可能等于"零长度"。
    // 参数照抄参考元件 MP-设置BGM：索引 / 开始0 / 结束=曲长 / 音量100 / 不循环 / 间隔1 / 速度1 / 无淡入淡出
    f.modifyPlayerBackgroundMusic(player, evt.params.index, 0, evt.params.duration, 100, false, 1, 1, false)
  })

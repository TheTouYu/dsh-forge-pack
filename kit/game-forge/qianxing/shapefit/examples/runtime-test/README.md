# shapefit 运行时交互测试（地图 1073741852 · QAX API 测试台）

> 目标：验证「图元模板进布局 → 运行时显示/隐藏/移动/全屏/旋转/缩放/置顶/置底/重建」。
> 2026-12-05 真机已验：模板导入、全屏 H/8、旋转/缩放/显隐、反弹；**按钮/标签可见性仍在收敛（v2 待验）**。

## 地图里的对象（由 host CLI + import.mjs 写入）

| 对象 | ID | 说明 |
| --- | --- | --- |
| 容器节点（脚本宿主） | 1073742503 | anchorMin(0,0)/anchorMax(1,1)/sizeDelta(0,0)＝铺满画布；21 个测试控件都是它的子 |
| girl-400c 模板 | 1073742952 | 401 控件（1 背景 + 400 圆），模板根 parent=null |
| girl-400c 实例 | 1073743354 | parent=2503，sizeDelta 1000×551，children 401 条（唯一，无重复——早期「2005 条」是把 packed 字节数当成条数的误读） |
| 按钮 | 1073742926–1073742935 | btn_show/hide/move/full/home/rot/scale/top/bottom/rebuild（ClientUIPresetButton，含 clickAudio 50888） |
| 标签 | 1073742936–1073742945 | lbl_*（textbox，f505.75 文本组件，占位「文本」） |
| 状态文本 | 1073742946 | txt_status，900×36 @ (0,330) |
| 脚本 | shapefit-runtime-test（guid 1073741831） | mount 在 2503；source 16,447B |

## 键盘 / 按钮动作

| 键 | 作用 |
| --- | --- |
| 1 / 2 | 显示 / 隐藏图元 |
| 3 | 开始/停止屏幕内反弹 |
| 4 | 全屏：GetUICanvasSize() + 每侧 H/8 出血，几何回读校验 |
| 5 | 还原（锚点/尺寸/位置/缩放/旋转/显隐），并重套一次按钮/标签 + dump 树 |
| 6 / 7 | 旋转 90° / 缩放 1.5× |
| 8 / 9 | 置顶 / 置底 |

## v1 试玩定谳（2026-12-05 23:27 日志 3628）

- 图元四项交互都成立：move/tick、bounce、full（scale=3.305 canvas=3080×900 pad=112.5 回读通过）、rot/scale/top/bottom。
- **无一条 ok=0、无 Lua error**（唯一 FAIL 是 fullscreen 后按 3 的 no-room-to-bounce，几何上确实没空间）。
- 21 个控件全部在 .gil root9：几何（anchor/pivot/pos/size）在 f505.503.13.12 里；文本占位是「文本」（非空）。
- 真机日志：bind.* 10/10 ok=1，label.* 10/10 ok=1 —— 控件在运行时树里、文本写入成功，但画面上只剩 6 个已有对象（小地图、hide ok 状态行、1、白星、紫色光环、等级条）。
- 结论：不是「找不到/写不进」，而是「找到了也写了，但没画出来」。三种可能未分：几何在画布外、被别的对象盖住、静态记录没进渲染列表。

## v2 判据（本轮改动）

1. 10 组按钮/标签从 (-560/-380, 280…40) 搬到 **x=-420 的同一列**（txt_status 所在列，真机可见），y=300…-96，步长 44，尺寸 260×40。
2. 文本改 ASCII（SHOW 1 … BOTTOM 9），只留 lbl_hide 用中文「显示 2」做**字体 A/B**；写后回读 text 打印 textread=…。
3. 每次套完打印 ui.<tag> + probe.lbl_show 几何回读（证明写入生效）。
4. dump_tree 打 2503 全部子控件：class/active/visible/pos/size/scale/rz（真机上看静态 UI 是否被注入、在哪）。
5. tick=45 再套一次（排除布局系统在 OnStart 后覆盖）。
6. 状态行改成运行时证据：READY v2 n=<子控件数> <画布WxH> —— **截图里就能读到子树数量和画布尺寸**。

判读：

- 出现 10 行 SHOW 1 … BOTTOM 9 → 之前是位置/层序问题，收敛。
- 出现 READY v2 n=22 但看不到 10 行 → 静态控件记录没进渲染列表（下一步改编辑器手工放置或用可见 image 控件）。
- 状态行还是旧的 hide ok / 无文字 → 脚本没热更，重开地图再试。

## 脚本挂载

    cd E:/h/genshin-ts
    npx tsx src/cli/gsts.ts assets:scripts update --gil <Save_Level>/1073741852/1073741852.gil \
      --name shapefit-runtime-test --source-file <lua> --write

- 只改 Lua 可热更（试玩读 external_lua_file）；改 f74/模板/实例需重载地图。
- 写盘后编辑器内存仍是旧脚本：**试玩前不要在编辑器里保存地图**，否则旧脚本被写回。

## v2 真机结果（2026-12-05 23:50 日志 3630，14,749B）

**十行标签全部出现**（截图：SHOW 1 / 显示 2 / MOVE 3 / FULL 4 / HOME 5 / ROT 6 / SCALE 7 / TOP 8 / BOTTOM 9 / REBUILD，黄字黑描边；中文那行正常，CJK 字形没问题）。

日志读数（无一条 ok=0）：

- boot version=v2，panel = ClientUIContainerControl:1，status = ClientUITextBoxControl:22
- tree.count n=32：2503 下 32 个子（btn 10 / lbl 10 / txt_status / t_* 11 / girl-400c）
- **OnStart 时旧坐标还在**：lbl_show (-560,306) 150×18、lbl_rot (-380,306) 150×18，act=true vis=true
- 套用后回读：probe.lbl_show (-420,300) **260×40**，textread=SHOW 1
- bind.* 10/10 ok=1，ui.start buttons=20 labels=10，状态行 READY v2 n=32 3080.0x900.0

⇒ 「静态 UI 没注入」被否掉：旧坐标下 active/visible 本来就是 true，控件一直在树里；**换了几何/字号之后才开始画**。

最可能的机制（未做单变量隔离）：v1 标签框 150×18 配字号 18，**框高小于行高 → 整行被裁掉**；同一批里能看见的 txt_status 是 900×36、t_textbox 是 100×40，都不小于行高。位置也未排除（x 从 -560/-380 到 -420），因为 v2 一次改了位置+尺寸+字号三件事；要做隔离就留一行回 150×18 但保持新位置/颜色。

两次截图的窗口尺寸不同（v1 3840×1080、v2 1676×825），跨截图比坐标没有意义——这也是本轮前期坐标反推一直对不上的原因。

## v3（2026-12-06 00:00，按 lua-2d-ui-game-build 的判据重做）

v2 证明了"能画出来"，v3 把它做成"合格的按钮"。依赖的技能判据：

- 04-text §1 **框高 h ≥ fontSize×1.45+4**（不满足引擎整行不画，正是 v1 的 150×18/字号18）；v3 用字号 22 + 框高 44（需 35.9）。
- 04-text §3 **valign 必须显式设 Middle**（模板缺省 Top，字贴顶被裁）；v3 同时设 horizontalAlignment/verticalAlignment。
- 04-text §2 框宽按最长文案：最长 "9  SEND BOTTOM" 在 320 宽内。
- 21-controls-factory 六件套：形状（文本框 bgColor 深蓝 0x1C2A3C/α220）+ 文字 + 键帽（文案前缀 "1  SHOW"）+ 热区 + 三态 + 音效。
- 21 §3 坑：热区必须是**同级兄弟**、与视觉件同一份 x/y；v3 让 btn 与 lbl 同父同级同坐标，并把 btn 抬到最上层（PresetButton 无 image，抬上去才有指针）。
- 03-input §5 事件双形态：先 Enum.CursorEventType[kind]，失败回落字符串，两条都失败打 cursor.listen ok=0。
- 残留对象（QAX 测试台 11 个 t_*）在 OnStart 与 tick=45 各隐藏一次，不再出现在 demo 画面。

三态与音效：Enter→悬停色(56,78,108)/播 50883；Down→按压色(16,22,34)+下沉 2px/播 50872；Up→悬停色；Click→回常态 + 执行动作（PresetButton 自带点击音 50888）。

模拟器闸：`node .work/sim-run2.mjs` 65 行 [shapefit-test] / 0 条 ok=0；cursor.listen 全过；row.lbl_show text=1  SHOW bg=3776850492。

判读：进图应看到状态行 READY v3 n=32，下面 10 条深蓝实心条（1 SHOW … 9 SEND BOTTOM / - REBUILD），星/环/「1」消失；鼠标划过变亮、按下变暗并下沉。

## v4（2026-12-06 00:05）弹跳三处修

真机 v3 读数里唯一一条失败是 \`op=move ok=0 err=no room\`，紧跟在一次 FULL（scale=3.305，图元 3305×1124 > 画布 3080×900）之后 —— 全屏后没有可弹的空间，属几何事实，不是回归。v4 把这件事变干净：

1. **按 3 自动复位再弹**：检测到 maxX/maxY 都为 0 时先还原尺寸/缩放/旋转/位置再起跳，日志 \`bounce on (auto reset from fullscreen)\`。
2. **显式 \`script:EnableUpdate(true)\`**：OnUpdate 只在「脚本逐帧更新开启时」才被调（官方 API 与模拟器一致，模拟器默认 false）。之前弹跳是否真在跑只能靠推断，现在启动打 \`enable.update ok=1\`。
3. **心跳**：弹跳中每 60 tick 打 \`op=tick n=.. x=.. y=..\`，日志自证位移；目标被隐藏时打 \`bounce hidden target\`。
4. 弹跳开始时若图元处于隐藏态，自动显示回来（\`bounce on (auto show)\`），避免"按了没反应"。

模拟器读数（\`node .work/sim-run3.mjs\`）：\`enable.update ok=1\` → \`move ok=1 bounce on\` → \`tick n=60 x=546.0 y=174.5\`（y 已顶到 maxY=174.5，x 在走）。

## v5（2026-12-06 00:20）BGM 切换行 + import 幂等

**第 11 行 = BGM 行**：复用测试台闲置的 t_button（热区）+ t_textbox（标签），零新增记录、零 .gil 风险；y = 280 - 10×46 = -180，绿底以示区别。

- 三条目录 BGM（catalog 2026-10-09-21-05-50）：bgm:10044 battle / bgm:10108 requiem / bgm:10159 night。
- 点一次切一首：battle → requiem → night → OFF → battle；切歌先 StopAudio(旧 handle) 再 PlayAudio2D(新 id)。
- 日志锚：op=bgm ok=1 battle id=10044 handle=N 与 op=bgm.stop ok=1 handle=N；弹跳/静置时每 180 tick 打 op=bgm.alive alive=true（**证明真的在响**，不只是拿到 handle）。
- T-13 的「bgm 目录 id 是否就是运行时 audioId」就靠这一行验证；失败会 ok=0 并带 PlayAudio2D(id): <err>。

**import.mjs 幂等**（同一提交）：同名模板已存在时默认**跳过**（打印 skipped:true 与已存在的 templateRoot，不写输出文件），--force 才追加。判据见 test/shapefit-import.test.js 第 3 条。

## v6（2026-12-06 00:35）两处真机失败的分诊与修法

v5 试玩日志（2026-12-06_00-30-44_3633）：

1. **移动失效**：op=move 有 48 条 ok=1，但 **op=tick 计数 0**，且 bgm.alive 探针一条都没有 → OnUpdate 根本没被调用，所以"开始弹跳"只是把标志位翻了一下。v1（不调 EnableUpdate）有 tick；v4/v5 在 OnStart 调 script:EnableUpdate(true) 之后 tick 归零。⇒ v6 不再碰 EnableUpdate，**弹跳改走补间**：两条 TweenSequence 各自在一条轴 ping-pong（Append 两段 + SetOnComplete 里 Restart），每轮到边打一行 op=bounce.leg（含坐标）。依据 D20：TweenSequence 的 Append/SetOnComplete 在真机真实时间下会触发。
2. **BGM 只响一首**：bgm battle id=10044 handle=2285（真的响）；requiem 10108 / night 10159 **handle=0**（PlayAudio2D 不认这个 id）。⇒ v6 把 handle=0 当失败：打 op=bgm.bad id=… 并自动跳过，候选扩到 5 条（+10061 willpower / +10117 laststand），日志会列出被拒的 id。

判据：按 3 之后必须出现 op=bounce.leg（Y 轴先到，X 轴 4 秒一轮）；点 BGM 行必须出现 op=bgm ok=1 … handle=N>0，且 op=bgm.bad 会点名哪些 id 不可播。

## v8（2026-12-06 00:50）音频 id 的真归因：PlayAudio2D 吃音效，不吃关卡音乐

用户追问「没听到声音 / 你的音乐 id 从哪来 / 中文名字是什么」，查官方文档与目录后定谳：

**官方原文**（research/千星知识图谱/learn-lua71/官方API文档-客户端控件.md:1236）：
game.PlayAudio2D(audioId: integer) —— 「按**已配置的音效 ID** 播放 2D 音效，并返回音效实例 ID」。
客户端 game 只有四组方法，音频只有 PlayAudio2D / StopAudio / IsAudioAlive，**没有播放/切换关卡音乐的接口**。

**id 来源**：本地插件缓存 %USERPROFILE%\.cache\ugc-asset-search-v1/catalog.json（release 2026-10-09-21-05-50，5378 条），
用 node qianxing/assets/cli.mjs search --query 战斗 --kind bgm 搜出来的。中文名：

| bgm id | 中文名 | 时长 | sound 侧同名 id |
|---|---|---|---|
| 10044 | 战斗的秘仪 | 261s | **有**：环境_夜晚_01（56s） |
| 10108 | 安魂的协奏曲 | 149s | 无 |
| 10159 | 俾夜为火 | 71s | 无 |
| 10061 | 不息的思志 | 103s | 无 |
| 10117 | 背水一战 | 246s | 无 |

**为什么没声音**：两个 kind 共用同一串数字 id。PlayAudio2D(10044) 实际命中 sound:环境_夜晚_01（夜晚环境底噪，很轻），
PlayAudio2D(10108/10159) 只有 bgm、没有 sound → **分配 handle 但不出声**（v5 日志 handle=2285 就是这样，我上一轮把 handle≠0 当成功是错的）。
音乐（bgm）在本作里是**关卡级配置**，不是运行时 API。

**v8 改法**：这一行改成**环境音切换**，五条都是目录里的 sound、都带时长，逐条切 + 1 秒后 TweenSequence 探活：
50884 点击音_基准(0.15s) → 10003 风声_重(107s) → 10031 树叶(79s) → 10045 夜晚_02(66s) → 10044 夜晚_01(56s)。

**真 BGM 唯一可行路径**：编辑器给地图配一首关卡音乐并保存一次，我拿前后 .gil 差出 wire 再写 CLI；在那之前不做"运行时切 BGM"的承诺。

## v9（2026-12-06 01:00）音乐走节点图：客户端发 qax_bgm，服务端图调 597

用户口径：「节点图里面可以切换，发个信号就行」。已按这条路实现，不再碰 PlayAudio2D 播音乐。

**链路**（全部已落到地图 1073741852）：

| 环节 | 事实 |
| --- | --- |
| 信号注册 | qax_bgm(index:int) send=1610612747 monitor=1610612748 server=1610612749 clientScript=1610612739（assets:signals register --write，备份 .gsts/backups/1073741852.gil.2026-12-05T16-53-13-755Z.bak） |
| 服务端图 | _GSTS_qax_server_signal（1073741825，挂关卡实体 1094713345），11→16 节点；新分支：监听信号(1610612748) → print "qax-server-bgm" → Set Player Background Music(597) |
| 597 参数 | InParam[0] Ety ← Player 列表第 0 个；InParam[1] Int ← 信号参数 OutParam[3]；volume=100、loop=true、fade=true、start/end/interval=0、speed=1 |
| 客户端 | game.ServerSignal('qax_bgm') → AddParam(Enum.ParamType.Int, idx) → SendSignal()；MUSIC 行循环 idx 0..4 |
| 写回 | 活图 1,332,136B（备份 1073741852.gil.before-bgm.bak，另有一份 Temp 同步） |

判据（**必须重载地图**：节点图 + 信号注册表都变了，Lua 热更不够）：

- 服务端日志出现 qax-server-bgm（f22 通道）→ 信号到了、597 被调用；
- 点 MUSIC 行 5 次 = idx 0..4，听关卡音乐是否随之变化；
- 若 5 个索引都不出声，说明这张图的「关卡音乐列表」是空的/只有 1 首 —— 需要编辑器里给关卡配音乐列表，索引才有意义（服务端图不用再改）。

注：信号注册表里的参数名是 index，DSL 里写成 music_index；wire 按位置传参，不影响执行，文档留痕。

## v10（2026-12-06 01:05）简易音乐播放器

用户要的是"能选、能自动播的播放器"，不是一个按钮。v10 把同一套控件复用成两种模式：

| 模式 | 行 1-9 | 第 10 行 | 绿色行 |
| --- | --- | --- | --- |
| 图元模式（默认） | SHOW / HIDE / BOUNCE / FULL / RESET / ROTATE / SCALE / SEND TOP / SEND BOTTOM | REBUILD | MUSIC > OPEN |
| 音乐模式（点绿色行进入） | 当前页 9 首（中文名 + ▶ 高亮） | NEXT PAGE n/N | MUSIC X CLOSE |

- 曲库：ugc 资源目录 kind=bgm 前 27 首（release 2026-10-09），带中文名与时长，代码里是硬表（PLAYLIST）。
- 分页：9 首/页，3 页；第 10 行翻页。
- 选中一首 → game.ServerSignal('qax_bgm') → AddParam(Int, 序号-1) → SendSignal() → 服务端图 597 切该索引的关卡音乐。
- **自动播放**：选中后按该曲时长起一个 TweenSequence（AppendInterval(dur) + AppendCallback），到点自动下一首；换歌/关列表会 Kill 旧计时器。
- 关闭列表（再点绿色行）→ 键 1-9 回到图元动作。

判据：日志 op=music.mode ok=1 true → op=music.play ok=1 track=1 辉闪驰行 id=10001 sent index=0；服务端 f22 出 qax-server-bgm 说明信号到图；到时长后出 op=music.auto ok=1 from=1 to=2 并自动切下一首。

已知边界：bgm_index 是**地图关卡音乐列表**的序号，不是目录 id；本图列表内容未知，若某首不出声就是索引越界/列表为空——那时只需在编辑器补音乐列表，图与脚本都不用改。

## v12（2026-12-06 01:35）照参考元件对齐 597 参数——静音的真因

用户给的参考：`千星音乐播放器 元件版 V1.2.0.gia`，在编辑器里装进新地图 1073741871（872,725B）后，用 `tools/parse-gil-node-graph.ts --composite 1073741846` 读出了它 `MP-设置BGM` 复合里 **597 的真实接法**：

| 597 引脚 | 参考元件接的变量 | 值（运行期） |
| --- | --- | --- |
| [0] 目标实体 | 外部「玩家实体」输入 | Player 列表第 0 个 |
| [1] 背景音乐索引 | `MP-当前BGM索引` | 由播放列表选中项写入 |
| [2] 开始时间 | `MP-进度条当前值` | 0 |
| [3] 结束时间 | `MP-进度条最大值` | 曲目时长（秒） |
| [4] 音量 | `MP-当前音量` | 通常是 100 |
| [5] 是否循环 | 字面量 false | false |
| [6] 循环间隔 | 字面量 1 | 1 |
| [7] 播放速度 | clamp(`MP-当前速度`, 0.5, 2) | 1 |
| [8] 允许渐入渐出 | 字面量 false | false |

**我的错**：v9 里我填的是 start=0、**end=0**、loop=true —— 结束时间 0 很可能等于"零长度片段"，所以 handle 级链路全通、真机却一声没有。v12 已对齐：start=0、**end=999**（播到素材结束）、volume=100、loop=false、interval=1、speed=1、fade=false。

参考元件的结构（学到的）：
- 数据放**自定义变量**：`MP-音乐`（结构体数组，含 音乐ID/时长/名称）、`MP-当前BGM索引`、`MP-进度条最大值/当前值`、`MP-是否暂停`、`MP-当前音量`、`MP-当前速度`。
- 控制用三个节点：595 启停、596 音量、**597 设置/切曲**；进度用全局计时器（310/311/313/314）+ 定时器（79/80）。
- 每个动作拆成薄复合：MP-切换BGM / MP-设置BGM / MP-获取音乐信息 / MP-终止音乐 / MP-选择上/下一曲 / MP-添加到播放列表 / MP-设置播放列表内容 / MP-获取当前BGM所在页 / MP-延迟执行 / MP-监听交互项 / MP-获取交互项索引。
- UI 是 `MP-播放器` 控件模板 + `MP-悬浮交互页`（159 节点）分离；数据库是独立节点图 `MP-音乐数据库`（13 节点）。

## v14（2026-12-06 10:35）索引定谳：597 的「背景音乐索引」= bgm 资产 id，不是列表序号

用户试玩给出的参考元件截图（列表行显示「索引：10027/04:20」）直接定案：

| 截图索引/时长 | catalog bgm | 中文名 | 目录时长 |
| --- | --- | --- | --- |
| 10027 / 04:20 | bgm:10027 | 疾如猛火 | 260s |
| 10028 / 03:57 | bgm:10028 | 余烬的顽抗 | 237s |
| 10029 / 01:13 | bgm:10029 | 追寻仙迹 | 73s |
| 10033 / 01:34 | bgm:10033 | 幽涧泠泠 | 94s |
| 10034 / 01:33 | bgm:10034 | 蓝岸铃语 | 93s |
| 10035 / 01:30 | bgm:10035 | 酣战之始 | 90s |
| 10037 / 02:01 | bgm:10037 | 宴语韵悠悠 | 121s |
| 10038 / 01:40 | bgm:10038 | 健行的膂力 | 100s |
| 10039 / 01:24 | bgm:10039 | 烟漫露结 | 84s |
| 10040 / 00:57 | bgm:10040 | 谨慎的探索 | 57s |

十条逐条吻合 ⇒ 597 的 bgm_index 就是 **bgm 资产 id**（10001…），不是"关卡音乐列表的第几个"。
我之前发的是列表序号 0..26，全程指不到任何资产——这才是没声音的真因（不是列表为空，那个判断是错的）。

v14 改：客户端发 t.id（10001…）+ t.dur；日志形如 sent index=10027 duration=260.0。

## 已知未验 / 风险

- 按钮本身还是不可见：btn_* 是 ClientUIPresetButtonControl，记录里只有按钮组件+点击音（无 image 组件、无文本组件），所以只显示它上面的标签文字；要「看得见的按钮」得给它加背景 image 或改用 image+cursor 组合。
- 401 控件模板超过 256 的客户端上限提示（editor 警告），实测导入/实例化未崩，但未做 >256 边界测试。
- 重复导入 import.mjs 是追加而非幂等（每次 +84 记录、容器多一个实例）；当前地图里只有一份实例，已用 test/shapefit-import.test.js 钉住现状。
- 全屏后按 3 反弹会报 no-room-to-bounce（几何正确，属预期）。

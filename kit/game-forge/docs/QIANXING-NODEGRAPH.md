# 千星节点图知识库（Q2）· 测试与规则速查

> 机器可读目录：qianxing/knowledge/nodes.json（558 节点 + 274 枚举 + 57 事件 + 55 目标节点映射）。
> 本文是给生成器（qianxing/generate/）、宿主编译器与人工适配用的规则摘要，所有结论带官方 doc id。官方 URL 模板：https://act.mihoyo.com/ys/ugc/tutorial/detail/<docId>。
> 来源分级：**机器权威** = 宿主 xgenshin-ts（master@4b2e262d，E:/h/genshin-ts）的 src/definitions/nodes.ts、src/thirdparty/.../node_data/{node_id,node_pin_records}.ts、resources/client_node_metadata.json、resources/node_definitions.json 与 GIA 参考数据 data.json（v2.1.0 / 游戏 6.2.0）；**语义权威** = 官方 guide 节点文档（7.x 快照）。4b2e262d 与 065966a4 在上述节点数据路径无 diff，本目录 558/274/57/55 的计数与 selfCheck 沿用（见 nodes.json.hostVerification）。

## 0. nodes.json 结构与自检

| 字段 | 含义 |
| --- | --- |
| nodes[] | 558 条：key(宿主风格名) / identifier / id / name / category / side / type / ref / summary / doc / flow / pins{flowIn,flowOut,inputs,outputs} |
| pins.inputs/outputs[] | {identifier,type,label,name,index,shellIndex,kernelIndex,hidden?}；index=ShellIndex 即 GIA 引脚序号 |
| categories[] | 7 类：Trigger(事件 57)/Execution(203)/Query(174)/Arithmetic(101)/Control(3)/Others(3)/Hidden(17)，含端分布与来源 doc |
| variables[] | 变量作用域与配套 设置/获取/事件 节点（见 §4） |
| events[] | 57 个 Trigger 事件的出参（事件负载 = 出参引脚） |
| hostOnlyNodes[] | 2 条 data.json 6.2 快照缺失、但宿主机器数据已定义的客户端节点（§12） |
| pendingNodes[] | 7 条 7.1 新增/变更（status=pending-7.1，只登记名称+来源，无 identifier） |
| targetFamilies[] | 事件/执行/流程控制/查询/运算 5 族 55 个目标 → 节点映射与宿主证据 |
| selfCheck | 生成期自检结果（下） |

宿主对齐（4b2e262d）：git diff 065966a4..4b2e262d 对 src/definitions、node_data、resources/node_definitions.json、resources/client_node_metadata.json 为空，节点数据未变；本目录不因宿主升级新增/删除节点。pendingNodes 7 条与 hostOnlyNodes 2 条仍标 legacy（等正式服 npm run gen）。

生成期自检（确定性，写入 selfCheck）：referenceConsistency.mismatches=0（558 节点 identifier/id/flow/pins 与 data.json 逐字段一致）；hostConsistency.server={total:434,idInHostDefinitions:433,pinRecordFound:434,pinCountMatch:413}、client={total:124,idInHostMetadata:120}；无法反查的 5 条均为 Hidden 类（GM 调用/相机/测试信号/图结束），宿主不对外暴露；pinCountMatch 413/434 的差异来自宿主 pin_records 对 hidden/hole 引脚的省略。目标节点族 55/55 覆盖（51 直连节点 + 2 组合模式 + 2 宿主专有节点）。文档来源：513 节点精确命中官方节点文档，45 个 6.x 隐藏/改名节点回退到分类文档（docApprox:true）；summary 558/558 有值（518 直接来自 data.json，40 个空描述节点回退官方节点文档的「节点功能」文本）。注意 **key 不是唯一主键**：558 条节点只有 492 个不同 key，66 组为服务端/客户端双端同名节点（如 Get_Custom_Variable 同时有 server 50 与 client 200016）——精确引用请一律用唯一的 identifier（或 key+side）。

## 1. 节点图类型与挂载（doc mhjwjrr5n73i）

| 节点图类型 | 端 | 挂载入口 | 生命周期 / 说明 |
| --- | --- | --- | --- |
| 实体节点图 | 服务端 | 实体或元件详情-节点图配置页签 | 跟随实体；实体销毁即失效 |
| 单位状态节点图 | 服务端 | 单位状态详情-通用信息-状态节点图 | 跟随单位状态；状态移除即失效 |
| 职业节点图 | 服务端 | 自定义职业详情-节点图页签（仅超限模式） | 可分别挂玩家/角色；切换职业时旧图失效 |
| 道具节点图 | 服务端 | 战斗预设-道具-基础设置 | 道具自身逻辑 |
| 技能节点图（角色/造物/角色操控） | 客户端 | 自定义技能-动画编辑-时间轴-节点图事件轨道 | 运行到事件轨道时点执行；角色技能仅超限，造物技能双模式 |
| 造物状态节点图 | 客户端 | 造物状态决策节点图-切换自身执行状态-状态节点图配置ID | 复杂造物当前自主状态的行为 |
| 本地过滤器节点图（布尔/整数） | 客户端 | 命中检测/选项卡等组件的“本地过滤器” | 布尔 TRUE 生效；整数属于业务配置的整数列表时生效 |
| 造物状态决策节点图 | 客户端 | 复杂造物-特化配置-造物状态决策节点图 | 按条件/优先级切换造物自主状态 |
| 角色操控技能节点图 | 客户端 | 角色操控技能编辑-时间轴 | 操控状态下可用、释放期间无技能动画 |

- 服务端图 = 实体/单位状态/职业/道具；客户端图 = 技能/造物状态/本地过滤器/造物状态决策/角色操控技能。服务端图能力最全，客户端图规则基本一致（mhjwjrr5n73i）。
- 一张图的两个要素：**节点**（功能单元）与**连线**（执行流白色、运算流蓝色；描述执行顺序与参数传递）。图由**事件节点**（触发器）驱动，事件出参即事件负载。

## 2. 编辑指引（doc mhb3ho0k5l2w）

- 编辑入口：千星沙箱；服务端图为左侧节点图管理界面，客户端图资源管理器默认关闭（窗口-客户端节点图资源管理器打开）。
- 新建：左侧选类型 → 右侧右键【创建节点图】→ 双击进入编辑。
- 建节点：编辑区右键菜单按分类选取；或从引脚拖出连线到空白处 → 自动筛选**类型匹配**的节点。
- 右键菜单：删除/剪切/复制/断开节点连线/注释/**生成复合节点**；快捷菜单：搜索节点/节点图变量页签/信号管理/操作记录/撤销/还原/保存/另存为。
- 连线必须类型合法；节点图整体**强类型**，泛型节点必须完成泛型确定（§9）。

## 3. 执行模型

- 每个逻辑子图由事件节点触发，沿执行流（flow）顺序执行；运算流（data）只传值、不决定执行顺序（mhjwjrr5n73i 节点日志“逻辑子图”概念，mhu951iz7wz8）。
- 同一事件可触发多条逻辑子图；调试时按“逻辑子图”查看（mhu951iz7wz8）。
- 客户端图在玩家本地运行，服务端图在服务器运行；跨端通信走信号（§5）与 7.1 客户端脚本信号（§12）。
- 循环：有限循环（id 5）、跳出循环（6）；列表遍历用列表迭代循环。

## 4. 变量作用域（核心表）

| 变量种类 | 生命周期 / 定义域 | 端 | 配套节点（identifier） | doc |
| --- | --- | --- | --- | --- |
| 自定义变量 | 跟随**实体**；同实体不可重名；全局可访问（需指定实体） | 服务端为主 | 设置 Execution.Custom_Variable.Set_Variable(22) / 获取 Query.Custom_Variable.Get_Variable(50) / 变化事件 Trigger.Custom_Variable.On_Variable_Change(36) / 快照 Query.Custom_Variable.Get_Snapshot | mhso1b9wjica |
| 节点图变量 | 跟随**节点图**；仅本图内可访问；可暴露至关卡覆写 | 仅服务端节点图 | 设置(323) / 获取(337) / 变化事件(351) | mhtshailzs7w |
| 局部变量 | 执行上下文局部值；【获取局部变量】→【设置局部变量】可覆写同一局部变量的值 | 双端 | 设置 Execution.Common_Node.Set_Local / 获取 Query.General.Get_Local | mhw66orrrfkm（7.x 执行节点） |
| 技能变量 | 持久化在**玩家**上；客户端值、改后立即生效；默认仅浮点数；角色倒下清零 | 客户端 | 设置/增加技能变量值/查询技能变量 | mhhzqw98264i |
| 全局计时器 | 关卡级；可预定义多组静态计时器；不同运行时实体各自独立 | 服务端 | 启动(311)/暂停(309)/恢复(312)/终止(313)/修改(314)/取值(310)/触发事件(315) | mhawd6rl5kpy |
| 信号 | 全局广播；不同信号名互相独立 | 双端（发送端决定） | 发送信号(300000)/监听信号(300001)/客户端向服务器发送(200124) | mhlaj0r9bldi |

自定义变量要点（mhso1b9wjica）：浮点设置精度 **0.0001**；有自定义变量组件后才有变量，**仅组件中默认创建的变量会同步本地**给界面/本地过滤器使用；改/删组件内变量定义会让引用它的节点无法执行；变化事件**只在关联实体推送**；任何形式修改（含同值重设）都会触发事件；**只有【设置自定义变量】触发变化事件**；容器类型为**引用传值**，容器变化事件无变化前/后值，需再获取。节点图变量要点（mhtshailzs7w）：生命周期跟随节点图、可在多个图里同名、可“对外暴露”后在关卡实体上覆写；推荐实体级通用数据用自定义变量、图内临时数据用节点图变量。

## 5. 信号（doc mhlaj0r9bldi）

- 信号 = 全局自定义结构；由**信号名**唯一标识，可声明任意数量任意类型参数（参数构成相同但信号名不同即不同信号）。
- 服务端图可**发送**信号（全局），任意实体服务端图可**监听接收**（全局广播，实体1发的信号关卡内任意实体都能收到）——用于实体间解耦。
- 技能节点图可用【向服务器节点图发送信号】把信号发给所有服务端图。配置入口：节点图快捷菜单-信号管理。
- 7.1 新增**脚本信号**桥（服务器图 ↔ 客户端 Lua 脚本）见 §12 pending-7.1。

## 6. 定时器与全局计时器

**定时器**（doc mhufb90zbnts）：实体会默认携带奇匠不可见的定时器组件，只能由节点图创建使用；按**定时器名称**唯一标识；由**定时器序列**（从小到大排列的秒数时间点，最小间隔 0.03s）组成；运行到时间点向挂载实体的节点图发【定时器触发时】(83) 事件（含序列序号）；是否循环=是时到最后一个点后从 0 秒重新计时。单个定时器序列最大数量 **100**（mh74ae9fsg8i 编辑项范围限制；mhw66orrrfkm 执行节点）。支持启动(79)/暂停(80)/恢复(81)/终止(82)。

**全局计时器**（doc mhawd6rl5kpy）：关卡级组件，多组静态计时器，运行时实体上各自独立；两种用法 = 实体组件配置引用（随实体创建激活）或节点图执行节点激活；支持同步界面控件显示；节点：启动/暂停/恢复/终止/修改/增加全局计时器的值/获取当前时间/全局计时器触发时。

## 7. 消息队列（doc mhs1f7ibtc6c）

- 消息队列是**界面控件**，配置在界面布局中，由节点图实时推送指定样式消息；**仅供信息展示、不可交互**；消息项入队/出队带渐入渐出动画。
- 唯一更新方式：**服务器节点【更新消息队列】**（宿主 nodeType refresh_notification_queue，id **833**，已收录于 xgenshin-ts；6.2 data.json 快照未含），入参为 玩家实体/消息队列索引/消息项序号/消息项内容，**以一份结构体数据整体推送**。
- 注意：消息队列最大数量不要超出控件显示范围（超出时消息项素材组里的界面动效无法被裁切）；一次更新大量消息会因动画造成显示延迟。

## 8. 复合节点（doc mhty17iqeht0）

- 复合节点 = 创作者自定义节点结构：把子节点图封装为节点，自行决定对外暴露参数和逻辑引脚（内部为**虚拟引脚**，序号与外部引脚一致）。
- **只能在服务器节点图中使用，无法在客户端节点图使用**。
- 创建：框选节点 → 右键【生成复合节点】；或窗口-节点管理器 → 复合节点页签右键创建。双击进入编辑。
- 复合节点调试用【复合节点图日志】（mhip8yit341o）：在节点图日志调试模式中选取逻辑树中已运行的复合节点，查看输入输出与内部运行信息；复合节点不能独立选取，须先在节点图日志筛选中选择其所属节点图。

## 9. 泛型引脚（doc mhkirfrna1fy）

- 泛型引脚（参数前小齿轮）允许连接多种类型；带泛型引脚的节点为泛型节点。节点图仍**强类型**：上传前必须完成**泛型类型确定**，否则节点不合法、试玩时不执行。
- 确定方式：① 点击齿轮手动选择；② 连线确定（连到的引脚类型须在该引脚允许集合内；两个泛型引脚相连会确定为一个默认类型，如整数）。
- **类型联动**：确定一个泛型引脚会缩小同节点其他引脚可选类型（如数据类型转换：输入定三维向量→输出只剩字符串）；多数节点确定一个引脚即确定全部。
- 事件节点的泛型出参常不被连线：如【自定义变量变化时】的前/后值必须确定类型，否则可能整节点变泛型态而无法被触发。

## 10. 日志与性能

- 节点图日志（mhu951iz7wz8）：窗口-日志 → 节点图日志页签；首次使用先在筛选页选要观察的节点图，关卡运行时返回日志；包含“节点图事件（生效图/时间点）+ 打印信息（【打印字符串】节点）”；双击生效图进入调试模式，可按逻辑子图高亮、悬停查看节点当前输入输出值。
- 客户端节点图日志（mhrnuz9izfne）：只能查看**本机**客户端日志，无法看其他玩家；筛选上限 **客户端 99 / 服务端 10**，未勾选的图不返回日志。生产环境应关闭日志筛选，避免逐帧日志开销。
- 性能注意：定时器序列最小间隔 0.03s、单序列 ≤100（mhufb90zbnts / mh74ae9fsg8i）；逐帧逻辑（大量循环、定时器高频触发、消息队列批量推送）是负载热点——官方示范关强调逐帧逻辑管理与定时器调度（xgenshin-ts 能力缺口.md §三“负载铁律仍适用”）；界面动效/消息队列大量更新有动画延迟（mhs1f7ibtc6c）。
- 【打印字符串】的日志在逻辑成功运行时总会打印（与是否勾选节点图无关），只用于调试（节点 doc 见 nodes.json 对应条目）。

## 11. 常见模式（生成器可复用；括号内为 nodes.json 的 id）

**11.1 波次生成（服务端，关卡实体）**

    定时器触发时(83, timer=wave_timer)
      → 获取自定义变量(50, "wave") → 加法运算 → 设置自定义变量(22, "wave"+1)
      → 是否大于(波次上限) → 双分支(2)
         否 → 有限循环(5, 本波数量)
                → 查询预设点位置旋转(270, 出生点)
                → 创建元件(252) / 创建实体(70)        // 生成敌人
                → 添加单位状态(297) / 发起攻击(303)    // 敌人初始行为
              → 发送信号(300000, "wave_started")       // 解耦：UI/机关各自监听
              → 更新消息队列(nodeType refresh_notification_queue, id 833)  // 推送“第N波”
         是 → 设置玩家结算成功状态(652) → 结算关卡(77)

**11.2 计分（服务端）**

    攻击命中时(305) / 角色倒下时(280)              // 事件负载：victim/attacker/damage
      → 获取自定义变量(50, "score") → 加法运算 → 设置自定义变量(22)
      → 设置玩家结算计分板展示数据(647)             // 局内计分板
      → 以整数设置玩家排行榜分数(761)               // 外围排行榜
      → 更新消息队列(833)                          // UI 消息队列推送

计分板/排名/成功状态共 10 个结算系列节点（647/650/651/652/653/654/655/656/657）；排行榜 761/762。计分变量建议放**自定义变量**（跨实体可读），图内临时态放节点图变量（mhtshailzs7w）。

**11.3 胜负结算（服务端）**

    胜利条件: 获取指定类型的实体列表 / 获取在场玩家实体列表(248) → 获取列表长度 → 是否相等(14, 0)
              → 双分支(2) → 设置阵营结算成功状态(656) 或 设置玩家结算成功状态(652, 胜利)
                           → 设置阵营排名数值(654) / 设置玩家排名数值(650)
                           → 结算关卡(77)
    失败条件: 玩家所有角色倒下时(284) → 设置玩家结算成功状态(652, 失败) → 结算关卡(77)
    时间到:   全局计时器触发时(315) → 按当前计分设置成功状态 → 结算关卡(77)

官方规则（mhx1du08nhwo）：结算由节点图触发后**整个关卡结束**，结果传入外围系统更新排行榜/段位；结算状态是玩家属性，由 逃跑合法性 + 结算状态（胜利/失败/未定）构成；排名展示顺序由关卡设置的“排名数值比较顺序”决定（由小到大/由大到小）；结算界面类型分阵营结算/个人结算。

## 12. 7.1 pending-7.1 与宿主专有节点

| pending 名称 | 形态 | 来源（xgenshin-ts research/千星知识图谱/learn-lua71/能力缺口.md） |
| --- | --- | --- |
| 发送脚本信号（服务器→客户端脚本） | node | #1，BV1Zten6VEeD 04:17；知识提炼.md:101 |
| 发送客户端脚本信号（脚本→服务器） | node | #2，BV1uBaP61Ekj 05:38；官方教程-客户端控件和客户端脚本.md:170 |
| 是否暴击（受击/攻击命中出参） | output | #3，BV1BYeF6JEPg 00:10 |
| 能力单元所属实体（发起攻击入参） | input | #4，BV1BYeF6JEPg 00:42；7.x 官方文档已含该入参 |
| 单位状态：角色禁止移动（不含冲刺） | unit-status | #5，BV1Zten6VEeD 03:43 |
| 单位状态：复杂造物浮空 | unit-status | #6，BV1Zten6VEeD 03:40 |
| 镜头忽略碰撞（原生碰撞配置项） | option | #7，BV1Zten6VEeD 03:56 |

宿主专有节点（hostOnlyNodes，6.2 data.json 快照缺失、宿主机器数据已定义，identifier=null 不编造）：切换自身执行状态（nodeType switch_to_self_execution_status，id 200128，客户端，造物状态决策图）、按顺序唯一执行（nodeType node_graph_begins，id 200126，造物状态/决策图起点，10 条顺序出流）。7.1 正式服上线后重跑宿主 npm run gen，这些条目应转为正式节点并补齐 identifier/pins。

## 12.5 运行时节点族（Runtime.*，不在 nodes.json 里）

宿主的 `addCharacterSkill` / `createCustomSkillInstance` / `castSpecifiedSkillInstance` 是 **beyond 模式的运行时辅助函数**
（`src/definitions/nodes.ts` + `node_modes.ts` 标 `beyond`），GIA 编辑器没有同款节点，所以不进 558 节点目录。
GIA 的「添加角色技能」(`Execution.Skill.Add_Skill`) 只有三参、没有原槽位处理，拿来冒充会编出缺参链。

| identifier | 宿主签名 | 说明 |
| --- | --- | --- |
| `Runtime.Skill.Add_Character_Skill` | `addCharacterSkill(char, configId, slot, handling) → bigint` | 装配；返回被切换出去的实例 ID |
| `Runtime.Skill.Create_Custom_Skill_Instance` | `createCustomSkillInstance(char, configId) → bigint` | 实例 ID 落玩家自定义变量或节点图变量 |
| `Runtime.Skill.Cast_Specified_Skill_Instance` | `castSpecifiedSkillInstance(char, instanceId, checkKey)` | 吃**实例 ID**，不是配置 ID |
| `Runtime.Signal.Print_Param` | `f.printString(evt.params.x)` | 验收 onSignal 收到参数 |

- 定义处：`qianxing/runtime-nodes.mjs`（含槽位线号表：CustomSkillSlot1=3121 … CustomSkillSlot12=3132，原槽位处理 2810/2811/2812）。
- 白名单：`qianxing/adapt/map.mjs` 的 `knownNodeIdentifiers` 并入 `runtimeNodeIdentifiers()`，否则 validate 判「不在知识库目录」。
- 编译器：`qianxing/generate/logic.mjs` 直出 `f.*` 调用，并在产物行尾写 `// @gsts:enum <enum>.<name>=<wire>`；`compileLogic().decode` 同时返回结构化事实。
- 硬约束：技能模板 6↔20002 / 36↔20010 / 28↔20008（宿主 fail closed）；程序化施放必须 **6 自定义技能 + 瞬发 + 20002**，
  36/20010 需要按键或操控状态，cast 帧全对也可能零 `f8`。
- **技能配置 ID 段**：6→0x41800001(1098907649)、36→0x49400001(1228931073)、28→0x47000001(1191182337)。
  用错段 CLI 照收，编辑器加载时迁 id，图里 `configId` 悬空 → add/create 返回空、客户端图零 `f8`（2026-12-04 实测）。
- `evt.params` 只在 `.onSignal(Signal.x, ...)` 时存在（宿主按注册表逐参 markPin）；传字符串字面量时 `evt.params` 是 undefined。
- 字节级验证：`node scripts/qianxing-decode-check.mjs --project <host-project> --graph-id <cast 图 id> --config-id <技能配置 id>`
  用宿主 `tools/decode-gia.ts` 解注入产物，断言节点 395/809/817 存在、添加角色技能引脚含 3121（原槽位处理 2810）、
  **反向断言不含 3132**、装配与创建节点都带同一技能配置 ID。纯断言实现在 `qianxing/decode-assert.mjs`（可单测）。

## 13. 维护与自检

- 基线生成：node scripts/qianxing-knowledge-build.mjs --nodes <data.json> --out qianxing/knowledge（Lead 维护，产出 nodes.json 原字段）；Q2 增补字段（doc/flow/pin 索引/categories/variables/events/targetFamilies/pendingNodes/hostOnlyNodes/selfCheck）由 Q2 增补步骤写入，结果可在 nodes.json.selfCheck 审计。
- 自检命令（零依赖，期望 558 57 55 0）：

    node -e "const n=require('./qianxing/knowledge/nodes.json');console.log(n.nodes.length,n.events.length,n.targetFamilies.flatMap(f=>f.targets).filter(t=>t.status==='covered').length,n.selfCheck.referenceConsistency.mismatches.length)"

- 生成器消费约定：优先按 identifier 精确取节点；宿主编译走 key/nodeType（宿主 defs 已用 §0 的 id 证据校验）；未知节点（pending/无 identifier）必须报错而非猜测；目标节点族缺失时回退查找 targetFamilies[].note 的组合方案。
- doc 字段为官方 doc id（图片 URL 提取；513 节点精确命中）；docApprox:true 表示 6.x 隐藏/改名节点回退到分类文档，引用前需回源核对。

## 14. 来源索引（doc id → 主题）

| doc | 主题 | doc | 主题 |
| --- | --- | --- | --- |
| mhjwjrr5n73i | 节点图（类型/挂载/要素） | mhb3ho0k5l2w | 节点图编辑指引 |
| mhso1b9wjica | 自定义变量 | mhtshailzs7w | 节点图变量 |
| mhlaj0r9bldi | 信号 | mhufb90zbnts | 定时器 |
| mhawd6rl5kpy | 全局计时器 | mhty17iqeht0 | 复合节点 |
| mhkirfrna1fy | 泛型引脚 | mhs1f7ibtc6c | 消息队列控件 |
| mhu951iz7wz8 | 节点图日志 | mhip8yit341o | 复合节点图日志 |
| mhrnuz9izfne | 客户端节点图日志 | mhx1du08nhwo | 关卡结算 |
| mhhzqw98264i | 技能变量 | mh74ae9fsg8i | 编辑项范围限制 |
| mhw66orrrfkm | 执行节点（7.x；含更新消息队列/发起攻击 7.1 入参） | mhubgk9yy8gy / mh3fmi0t99ns | 字典 / 结构体 |

> 说明：本文件 ≤250 行；机器可读细节以 nodes.json 为准，本文不复制官方原文。未决问题：7.1 pending 节点在正式服 definitions 重生成后回填 identifier/pins；更多 7.x 客户端节点与客户端 Lua 联动由 Q3 负责。

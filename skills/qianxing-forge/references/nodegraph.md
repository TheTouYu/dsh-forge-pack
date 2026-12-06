# 节点图：服务端调客户端图与 DSL 写图（nodegraph）

> 来源：宿主技能 `client-nodegraph-development` 与 `dsl-nodegraph-development`（含 `references/dsl-pitfalls.md`）@ 93957ae5 吸收；
> 套件侧：`qianxing/generate/nodegraph.mjs`（人读 DSL 规格 + logic-plan）、`qianxing/knowledge/nodes.json`、
> `qianxing/client-graph-kinds.mjs`、`docs/QIANXING-NODEGRAPH.md`、`docs/QIANXING-SKILL-CHANNEL.md`。

## 何时用

- 「把计算搬到客户端」「服务端调用客户端」「客户端图不触发」「客户端信号回传」。
- 写/改 `g.server`、`g.characterSkill`、`g.creationSkill` 等 DSL 图；编译报节点超限/值类型错误；
- 需要把玩法逻辑可靠变成游戏内行为（节点预算、复合、四层验证）。

## 输入

1. 计算形态：事件驱动单次 / 常驻高频循环 / 多变量批量下发（决定路线，见下表）。
2. 图类型与挂载宿主：服务端图、20002 角色技能图、20008 造物技能图、20009 状态图、20007 决策图、20010 操控图。
3. 信号与变量：信号必须先注册；实体自定义变量必须先资产预注册；图变量 DSL 声明即生效。
4. 真实 ID：图 id / configId / 信号名必须回填真值，占位 ID 编译能过但注入到错图位。

## 路线选型（先问计算形态）

| 计算形态 | 路线 | 频率/时序 | 不选它的理由 |
| --- | --- | --- | --- |
| 事件驱动单次 | 角色技能 20002 + 服务端 cast | 按需单次 | 常驻高频循环每次都要再 cast |
| 常驻高频循环 | 造物 20008 | 15~16/s 自主循环 | 单次触发属于牛刀杀鸡 |
| 多变量批量下发零丢失 | 造物 + seqlock 门 | ~5 任务/s 可靠通道 | 单变量单写者低频先走最简形态 |

## 最小通路（一条数据端到端）

```text
服务端写任务 → 客户端读到 → 计算 → 信号回传 → 服务端 onSignal 收到结果
```

角色技能路线骨架（可直接抄宿主 `verify/d2-client/` 模板）：

```text
1. 客户端图：g.characterSkill({id, name}) → 20002
2. 技能配置：assets:skill-config create → 6 模板 + 瞬发 → body-f5 绑 20002 图
   （模板 × 图类型硬约束：6↔20002、36↔20010、28↔20008，错配 fail closed）
3. 回传信号：assets:signals register
4. 服务端链：玩家列表[0] → 角色列表[0] → addCharacterSkill → createCustomSkillInstance
   → castSpecifiedSkillInstance(角色, 实例ID, false)   # 实例 ID 不是配置 ID
5. 客户端图「节点图开始」顺序执行 → sendSignalToServerNodeGraph → 服务端 onSignal
```

造物路线最小通路（宿主 `client-nodegraph-development/references/creation-path/README.md` ①~⑧）：
20008 技能图 + 20009 状态图 + 20007 决策图 + 20000 监听图挂载 + 28 瞬发技能配置；
编辑器一次性配置：复杂造物放置、自主逻辑参数模板（槽 82）、特化配置绑定决策图。

## 四条通用前置（缺一必炸）

1. **信号先注册**：必须在本次编译实际解析的存档注册表里；单独生成候选但仍读旧存档 = 信号编码错误。
2. **客户端读的实体自定义变量必须资产预注册**：声明落点决定可见性（root4 定义级不传导 root5 实例）。
3. **真实 ID 回填**：图 ID/configId/信号名；占位 ID 注入到错图位。
4. **引用型 ID 要对号**：技能绑定的图 ID、状态槽位号、服务端装配的槽位枚举三者必须指到同一处
   （E0 实测：状态指向 `CustomSkillSlot12`(3132)，按惯例写槽 1(3121) 会静默零帧）。

## DSL 写图铁律

- **先查 lookup**：宿主 `scripts/lookup-node.ts`（`dsl_available` / `editor_only` / `not_found` / `semantic_resource` 四态）；
  `not_found` 就如实报告，不臆造函数名。
- **复合化**：每层 5–7 个节点，超过就复合；识别复用型与封装型；删除复合定义危险（ID 前移 → 拒载），改名保留。
- **节点预算**：单图 `gameNodeCount <= 2000`（引擎拒载线），膨胀三源：helper 多分支展开、条件分支改变量、常量表走字面量。
- **受限子集**：exec 链首必须普通节点；有 outflows 必须显式声明；`start_timer` 不用 0.0；
  `finiteLoop` 完成流不自动续接；模板 ID 与图类型必须匹配。
- **capture 限制**：定时器回调不能 capture 外层实体变量——回调内字面量重建或节点现取。
- **str/int/bool 用客户端上下文的全局转换函数**：从 runtime/value 导入的类构造器会报错；别名必须全文件同步。

## 通信手段矩阵（摘要）

| 方向 | 手段 | 状态 | 备注 |
| --- | --- | --- | --- |
| S→C 触发 | 技能施放（角色 20002 / 造物 20008） | 已闭环 | 36 + 20010 需操控状态 |
| S→C 数据 | 自定义变量共享 | 已闭环 | 客户端读须预注册；批量走 seqlock 门 |
| C→S 数据 | `sendSignalToServerNodeGraph` | 已闭环 | 参数上限 10；超限合并 vec3 |
| C→S 事件 | `notifyServerNodeGraph` | 已闭环 | 三字面量参数 |
| C→S 结果节拍 | 拍门握手（服务端定时器置 gate → 客户端读到才积分 → 回传） | 结构层已验 | 与 seqlock 互补：一个管下发，一个管回传 |

**「这条消息是谁发的」不在信号里**：服务端监听三出参常为图宿主（广播语义）；多人身份走定向推送 + 回执，
不要只依赖 `PlayerSelf` 变量（真机实测可为空）。

## 套件命令

```bash
# 本地：蓝图逻辑 → 人读 DSL 规格 + TS 映射计划（不编译）
node bin/forge.mjs qianxing build <game-dir> --out qianxing/out
# 产物：nodegraph/<id>.dsl.md、nodegraph/logic-plan.json、host-project/src/*.ts
node bin/forge.mjs qianxing validate <game-dir> --gate

# 宿主：编译 + 注入（真正生成 .gia/.gil）
node <hostRoot>/bin/gsts.mjs -c <project>/gsts.compile.config.ts --noinject
node <hostRoot>/bin/gsts.mjs assets:node-graphs nodes --gil <map.gil>
```

## 验收断言（四层全齐才算通）

1. 编译：IR 断言 + `gameNodeCount <= 2000`；日志有 `[ok] <name>.json` 且 `GIA 全部生成完成（N 个）`。
2. 注入：图名变 `_GSTS_<gia基名>`；`list-gil-node-graphs` 能看到目标图。
3. 客户端拉通：cast 帧 `IN0:Entity=角色 IN1:Integer=实例ID`，随后 **f8=2097154** 客户端图记录。
4. 回传：服务端 onSignal 打印 / 变量写入。

## 客户端图「不触发」决策树（按命中概率排序）

1. **角色控制类单位状态（禁锢等）**：cast 帧全对但无 f8 记录，addCharacterSkill 同链返回空 = 状态拦截。
2. 技能模板：36 普通技能需操控状态（未受控 Cast 静默无效）→ 换 6 + 瞬发。
3. 绑定形态：body-f5（瞬发）/ 事件轨道 f4（普通）与技能类型匹配；同图被多技能重复绑定先去重。
4. 图类型与模板匹配（20002/20010 错配 fail closed）。

## 宿主不可用时怎么办

| 本地可做 | 必须宿主 |
| --- | --- |
| DSL 规格、节点预算检查（蓝图侧）、图知识查询（558 节点）、logic-plan | 编译、注入、读真实图、挂载、f8 日志 |

缺宿主时报：`CLIENT_GRAPH_TYPE_REQUIRED`（客户端图缺类型）、`GRAPH_ID_REQUIRED`、`GRAPH_NOT_FOUND`、
`HOST_INJECT_REQUIRED`（`compile`/`inject` 阶段）；模块缺失退出码 3。

## 已知限制

- 客户端图局部变量**不跨施放保持**（15Hz 反复施放下恒为默认值）；跨拍状态走实体自定义变量或降频。
- 造物客户端图执行权威是单客户端，跑在谁身上不由主机决定（20008 无 `getCurrentCharacter`）。
- 信号参数上限 10；超限合并为 vec3（注册能过但运行不可用）。
- 客户端图族只能读自定义变量、不能写（`setCustomVariable` 客户端零定义）。

## 来源

- 宿主：`client-nodegraph-development/SKILL.md`（路线、最小通路、通信矩阵、五节决策树）、
  `dsl-nodegraph-development/SKILL.md`（lookup 四态、复合铁律、节点预算、四层交叉验证）@ 93957ae5。
- 套件：`docs/QIANXING-NODEGRAPH.md`、`docs/QIANXING-SKILL-CHANNEL.md`、`qianxing/knowledge/nodes.json`、`client-graph-kinds.mjs`。

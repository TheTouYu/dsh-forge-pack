# 千星技能执行链：知识地图与我们的缺口（2026-12-04）

> 触发：用户反馈 **F-20261204-06**（原话见 project/feedback/F-20261204-06.json）。
> 这一页解决一件事：下次做技能/客户端图前，先读宿主已有的技能库，不要从零猜。

## 1. 结论先说

技能不是「建技能配置 + 绑图」就结束。完整链是：

```
技能配置（模板 6/36/28 × 瞬发/普通）
  → 装配到角色技能槽（addCharacterSkill，枚举要对号）
  → 创建技能实例（createCustomSkillInstance，返回实例 ID，不是配置 ID）
  → 施放（castSpecifiedSkillInstance / 按键 / 造物决策图驱动）
  → 客户端图「节点图开始」执行（f8 记录）
  → 信号/变量回传服务端（onSignal 收到）
```

我们上一版只做到第 1 步 + 图注入，没有 2~4，所以「配置存在、绑定回读通过」但玩家释放不出效果——这正是用户指出的问题。

## 2. 三条已验证路线（宿主 client-nodegraph-development 技能）

| 计算形态 | 路线 | 图类型 | 触发方式 | 编辑器前置 |
| --- | --- | --- | --- | --- |
| 事件驱动单次 | 角色技能 20002 | 20002 | 服务端 add→create→cast（CLI 可全做） | 无 |
| 常驻高频循环 | 造物 20008 | 20007 决策 + 20009 状态 + 20008 技能 | 客户端 AI 15~16Hz | 复杂造物 4 项编辑器配置 |
| 多变量可靠通道 | 造物 + 五D seqlock | 20008 + 邮箱/门控 | 客户端循环 | 同造物 |

角色控制类技能 20010（我们 slice 用的）没有「程序化施放」路径，需要按键/操控状态。

## 3. 模板 × 图类型 × 绑定位置（宿主实测表）

| 模板 | 图类型 | 瞬发绑定 | 普通绑定 | 可程序化施放 |
| --- | --- | --- | --- | --- |
| 6 自定义技能 | 20002 | body f5 | 事件轨道 f4（打点 1001/1004/1007） | ✅ 推荐 |
| 36 普通技能 | 20010 | body f5 | 事件轨道 f4（打点 3001） | ❌ 需按键/操控状态 |
| 28 自定义造物 | 20008 | body f4（root20 联动） | 事件轨道 f4（打点 7001001） | 造物用 |

## 4. 角色技能最小链路（照抄起点）

服务端图（`whenEntityIsCreated` / `whenTimerIsTriggered` 驱动）：

```ts
f.addCharacterSkill(character, configId(<配置ID>n), CharacterSkillSlot.CustomSkillSlot1, OriginalSlotSkillHandling.Destroy)
const inst = f.createCustomSkillInstance(character, configId(<配置ID>n))
f.setCustomVariable(owner, '技能实例ID', inst, false)
f.castSpecifiedSkillInstance(character, f.getCustomVariable(owner, '技能实例ID').asType('int'), false)
```

客户端图（20002，`g.characterSkill(...).on('start', ...)`）：

```ts
f.sendSignalToServerNodeGraph(<Signal>, 'set', 100n)
```

坑（宿主技能已写死）：角色不能用 GUID 寻址，要 `getAllCharacterEntitiesOfSpecifiedPlayer` 取；
槽位枚举必须对号（`CustomSkillSlot1`=3121 / `CustomSkillSlot12`=3132 写错会「全绿但零帧」）。

## 5. 验收与排查（客户端图到底跑没跑）

- 成功：日志出现 `f8=2097154` 客户端图记录（紧随 cast），服务端 onSignal 打印参数。
- 失败形态：cast 全对无 f8 → 角色禁锢状态 / 模板 36 需操控 / 绑定形态；create OUT 空 → 角色实体链；f8 有但无 onSignal → 信号定义；连 armed print 都无 → 服务端图没跑（挂载/图位）。

## 6. 必读清单（宿主仓库 E:/h/genshin-ts）

1. `.agents/skills/client-nodegraph-development/SKILL.md`（路线选型/前置/排查决策树）
2. `.agents/skills/client-nodegraph-development/references/cast-chain-template.md`（可抄的服务端+客户端源码）
3. `.agents/skills/client-nodegraph-development/references/creation-path/README.md`（造物路线 runbook）
4. `verify/d2-client/d2-skill.ts`、`d2-client-skill.ts`、`signals.ts`（工作版模板）
5. `tests/gil_client_graph_skillconfig_test.ts`（客户端图+技能配置字节级回归）
6. `docs/game-engine-knowledge/retrospective-2026-08-29-client-graph-skillconfig.md`
7. `.agents/skills/genshin-ts-asset-operations/SKILL.md`（skill-config/mounts 命令面）

## 7. 缺口清单（2026-12-04 夜更新，T-20261204-21）

| # | 缺口 | 状态 | 证据层级 |
| --- | --- | --- | --- |
| 1 | 编译器缺 `addCharacterSkill` / `createCustomSkillInstance` / `castSpecifiedSkillInstance` | **已关闭**：`qianxing/runtime-nodes.mjs` 定义 `Runtime.Skill.*` 运行时节点族，编译器直出 `f.*` 调用 | T1（编译产物逐字断言 + 宿主编译） |
| 2 | slice 用模板 36 + 20010，程序化施放不生效 | **已关闭**：改模板 6 自定义技能 + 瞬发 + 20002 客户端图 + 服务端施放图 | T1（编译/注入/回读）；T2 待试玩 |
| 3 | 槽位枚举与引用 ID 没有 decode 断言 | **已关闭**：编译层 `@gsts:enum` 注释 + `compileLogic().decode` 事实 + 校验器；注入产物用宿主 decode-gia 做字节级断言（395/809/817 三节点、3121、2810、configId、**反向断言无 3132**） | T1（真实 .gia 解码）：`scripts/qianxing-decode-check.mjs` |
| 4 | 客户端图类型只覆盖 20010/20002 | **已关闭（造物三型，T-20261204-23）**：20008/20009/20007 进 `client-graph-kinds` + 编译器（`g.creationSkill/creationStatus/creationStatusDecision`，入口 start/start1）+ 校验器；本地过滤器（bool/int）仍显式 KNOWLEDGE_GAP | T1：编译产物逐字断言 + 临时图 1073741870 注入回读（4 图共存、客户端三图未实体挂载） |
| 5 | 造物路线「编辑器 4 项配置」没有 runbook 入口 | **已关闭**：§11 给 CLI + 4 项配置 + f8=4194308 判读；plan 出 `bindings.creationDecision`（EDITOR_ONLY，不静默省略）；build-manual phase 5 五步；示例 `examples/qianxing/creation/build-creation.mjs` | T1：plan/apply 13 ok / 3 skipped(EDITOR_ONLY) / 0 fail；真机待用户按 §11.3-11.4 取 |
| 6 | 行为层证据（f8=2097154 + onSignal 参数） | **链路通、卡在职业配置**（2026-12-04 用户实机判定）：挂载/计时器/施放链真机全过；瞬发技能需要职业配置里绑定该技能类型才会放出来（§7.6）。角色技能按 ADR-0006 只做到配置/绑定/施放链，职业绑定引导玩家手动做；造物技能为主支持路线。造物链行为证据（f22 + 客户端 f8=4194308）待真机，地图 1073741870 已保留 | T2：角色技能 L1/L2 ✅ 真机、L3/L4 待职业绑定；造物链 T1 ✅、T2 待用户 |

补充：技能链的「哑计时器」坑（2026-12-04 新发现）——`Timer.Start` 缺时间序列曾静默生成 `f.startTimer(..., [])`，
计时器永不触发，日志只剩开机一行。现在引脚认 `定时器序列/时间序列/计时器序列`，空序列直接 KNOWLEDGE_GAP。

## 7.5 技能配置 ID 段（2026-12-04 实机踩到的第一号坑）

宿主实测（`docs/game-engine-knowledge/gil-nodegraph-semantics.md`）：技能配置 id 必须落在**模板对应的 ID 段**。

| 模板 | f2 | ID 段基址 | 例 |
| --- | --- | --- | --- |
| 6 自定义技能 | 6 | 0x41800001 = **1098907649** | 1098907649 / 1098907651 / 1098907660 |
| 36 普通技能 | 36 | 0x49400001 = **1228931073** | 1228931074 |
| 28 自定义造物 | 28 | 0x47000001 = **1191182337** | 1191182338 |

**用错段不会报错**：CLI 照收，编辑器加载地图时把配置迁到正确段（实测：模板 6 写 1228931074 → 编辑器改成
1098907649），但节点图里的 `configId` 常量不会跟着改 → 悬空引用。表现是：

- `addCharacterSkill` (395) OUT 空、`createCustomSkillInstance` (809) OUT 空；
- `castSpecifiedSkillInstance` (817) 的 IN1 实例 ID 为空、帧内 `diagnostic_f7=[2200003]`；
- 客户端图零记录（没有 `f8=2097154`）、服务端收不到回传信号。

现在 `qianxing/runtime-nodes.mjs` 有 `SKILL_CONFIG_ID_SEGMENT` + `skillConfigIdInSegment`，
校验器 `checkSkillChain` 对「模板 ↔ ID 段」fail closed。

## 7.6 角色技能的「可用类型」由职业配置决定（2026-12-04 用户实机确认）

角色能放哪几类技能，不是技能配置说了算，而是**职业配置**说了算。编辑器里角色技能类型下拉（用户截图）：

| 技能类型 | 动画槽位 |
| --- | --- |
| 瞬发技能 | 0 |
| 长按技能 | 自定义 |
| 普通技能 | 自定义 |
| 连段技能 | 5 |
| 瞄准技能 | 3 |
| 空中技能 | 自定义 |
| 套组技能 | 自适应 |

- 我们的 slice 用的是**瞬发技能（模板 6）**：即使配置/绑定/施放链全对，只要职业配置里没把「瞬发技能」绑给该角色，
  就放不出来——表现为 cast 链跑完、客户端图零 `f8=2097154`。
- 动画槽位数值（0/5/3 与「自定义/自适应」）的语义**未闭合**，需要回源官方文档后补；当前只作为界面事实记录。
- **套件边界（用户拍板，ADR-0006）**：
  1. **造物技能是主支持路线**（模板 28 + 20008/20009/20007，宿主已测通）；
  2. 角色技能（模板 6/36）只自动化到「技能配置 + 客户端图绑定 + 服务端装配/实例/施放」，
     **职业绑定由玩家在编辑器完成**——`build-manual.md` phase 5 会给出这一步，校验器输出 warning 提醒。
- 复验口径：角色技能要拿 `f8` 之前，先确认职业配置已绑定对应技能类型；否则零 `f8` 不是链路 bug。

## 8. 静态对号判据（编译器/校验器现在保证什么）

| 判据 | 谁保证 | 违反时 |
| --- | --- | --- |
| 槽位名合法（`CustomSkillSlot1..15` / 普通槽），线号 3121..3135、3100/3102/3111..3114 | 编译器 `slotNameOf` + 校验器 | KNOWLEDGE_GAP / validate 报错 |
| 原槽位处理合法（2810/2811/2812） | 同上 | 同上 |
| 技能配置 ID 必须在 `bindings.skillConfigs` | 校验器 `checkSkillChain` | 校验错误「引用 ID 必须对号」 |
| 模板 ↔ 客户端图类型：6↔20002 / 36↔20010 / 28↔20008 | 校验器 | 校验错误（宿主也是 fail closed） |
| 技能配置 ID 落在模板的 ID 段（6→0x41800001 / 36→0x49400001 / 28→0x47000001） | 校验器 `checkSkillChain` | 校验错误（用错段会被编辑器迁移，图里 configId 悬空） |
| 程序化 cast 绑 20010 | 校验器 | **警告**（需按键/操控状态，cast 全对也可能零 f8） |
| cast 读的实例变量同图内无人写入 | 校验器 | 警告（cast 读到 0 = 静默不施放） |
| 一条施放链只操作一个角色 | 编译器（`state.currentCharacter` 复用） | 显式 `目标实体`/`玩家ID` 才覆盖 |
| 宿主编译产物里真的落了 395/809/817 与 3121（而不是只写在 TS 里） | `scripts/qianxing-decode-check.mjs`（decode-gia 解码 .gia） | 断言失败退出码 1，build-slice 的 `ok` 变 false |
| 槽位不是 3132（E0 错号形态） | 同上，反向断言 | 命中即失败：装配写 3121、目标状态指 3132 = 静默零帧 |

## 9. 试玩 runbook（T2 行为证据怎么取）

前置：`node examples/qianxing/slice/build-slice.mjs` 跑完且 `evidence/slice.json` 的 `checks.skillChainOk=true`。

1. 进编辑器打开临时图（名字 `GF-Slice-*`）→ **重新打开地图**（编辑器内存会覆盖磁盘写）→ 试玩。
2. 服务端日志（宿主导出）应依次出现：
   - `slice-cast-armed`（进图装配图跑起来了）
   - 每 5s：`slice-cast-fired`（施放链跑完）
   - 客户端图执行：`f8=2097154` 记录紧随 cast 记录（客户端图「节点图开始」真跑了）
   - `slice-pong` + 参数值行（服务端 onSignal 收到参数）
3. 判负（对号 §5 决策树）——先看 §7.5 的 ID 段，再看下面三条：
   - 只有 `slice-cast-armed`、没有 `slice-cast-fired` → 计时器/角色寻址，查角色是否已生成
   - 有 `slice-cast-fired`、无 f8 → 模板 36/操控状态/绑定形态（本 slice 已是 6+20002，优先查角色禁锢状态）
   - 有 f8、无 `slice-pong` → 信号注册或客户端发信号参数
4. 把日志片段落 `experience/evidence/qianxing-slice-t2-<date>.json`，再改本表第 6 行。

## 10. 下一步

1. **造物技能链真机取证**（主支持路线）：跑 `node examples/qianxing/creation/build-creation.mjs` 出图与技能配置 →
   按 §11.3 做编辑器 4 项配置 → 按 §11.4 取服务端 f22 + 客户端 `f8=4194308`，落 §11.5 证据。
2. 角色技能复验前先在编辑器职业配置里绑定「瞬发技能」；之后按 §9 取 `f8=2097154` + `slice-pong`。
3. 旧图 1073741865（模板 36 版）与 1073741868（配置段错）可清理。
4. 本地过滤器（bool/int filter）图类型仍未接；与造物链无依赖，按需另开卡。

## 11. 造物技能链 runbook（主支持路线，2026-12-04）

> 依据：宿主 `E:/h/genshin-ts/.agents/skills/client-nodegraph-development/references/creation-path/README.md`
> （2026-08-31 首验通过，稳态 15~16 次/秒）与 `templates/zaowu-basic/`。本节是我们把它接进套件后的口径。

### 11.1 链路与各环归属

```
复杂造物实体（编辑器布设，小体型模型）
  → 20007 造物状态决策图（复杂造物「特化配置」里选：编辑器独占，无 CLI）
  → 20009 造物状态图（executeSkill(技能序号)）
  → 技能配置 模板 28 自定义造物 + 瞬发（body f4 绑 20008 图）
  → 20008 造物技能图（客户端 AI 每帧触发「节点图开始」）
  → f.sendSignalToServerNodeGraph(...)
  → 服务端监听图 onSignal（f22 打印参数）
```

- **CLI 能做**：20008/20009/20007 建图占位 + 注入、模板 28 技能配置建配与绑图、sync（地图可见性）。
- **只能人工**：复杂造物布设、造物技能管理引用、自主逻辑参数、特化配置选 20007 图。套件不自动化（无写入面）。
- **模板 28 的硬约束**：`--graph-id` 只能给 **1 个**（root20 造物模型容器联动按单图写，多图宿主 fail closed）；
  技能配置 id 必须落在 `0x47000001`(1191182337) 段（§7.5）。

### 11.2 蓝图声明（套件侧）

| 图 | `kind` | 判别字段 | 说明 |
| --- | --- | --- | --- |
| 20008 造物技能图 | `技能节点图` | `clientType: "creation_skill"` | 不写判别字段时 `技能节点图` 默认按角色技能 20002 处理 |
| 20009 造物状态图 | `造物状态节点图` | — | 入口是「按顺序唯一执行」引脚 start1..start10 |
| 20007 造物状态决策图 | `造物状态决策节点图` | — | 用「切换自身执行状态」指到 20009 的图 id |

技能配置（`template` 写 `自定义造物`，`graphIds` 只放那张 20008 图）：

```json
"bindings": {
  "skillConfigs": [{
    "id": 1191182338,
    "name": "造物技能",
    "template": "自定义造物",
    "skillType": "瞬发",
    "graphIds": [1082130436]
  }]
}
```

plan/apply 自动出的等价命令（手工复现用；先 `--output` 干跑再 `--write`）：

```bash
node bin/gsts.mjs assets:node-graphs create --gil "$MAP" --type 20008 --graph-id <20008> --name _GSTS_zaowuSkill --write
node bin/gsts.mjs assets:node-graphs create --gil "$MAP" --type 20009 --graph-id <20009> --name _GSTS_zaowuStatus --write
node bin/gsts.mjs assets:node-graphs create --gil "$MAP" --type 20007 --graph-id <20007> --name _GSTS_zaowuDecision --write
node bin/gsts.mjs assets:skill-config create --gil "$MAP" --id <28 段 id> --name 造物技能 \
  --template 自定义造物 --skill-type 瞬发 --graph-id <20008> --write
```

校验器（`checkSkillChain`）会拦：模板 28 绑非 20008 / 绑多张、决策图指向不存在的 20009、状态图没有合法的
`executeSkill(序号 ≥ 1)`；造物链缺环输出 warning（不阻断，允许分批装配）。

### 11.3 编辑器 4 项配置（一次性 ~2 分钟）

| # | 动作 | 路径 | 验收 |
| --- | --- | --- | --- |
| 1 | 复杂造物 → **小体型模型** → 放玩家出生点附近 | 元件库 → 复杂造物 | 带宽=模型：小体型 ≈15~16 次/秒，遗迹守卫 ≈7.5 次/秒；离远了引擎按距离节流（4~5 次/秒） |
| 2 | 引用造物技能并**记序号**（= 状态图 `executeSkill` 的参数）→ 冷却组 `0.01s` + 勾**忽略公共冷却** | 造物 → 造物技能管理 | 序号与蓝图 20009 的「技能序号」一致；不配冷却组会一直卡在 1 次/秒 |
| 3 | 新增 `模板_1` → 初始生效（= 决策图 `switchToSelfExecutionStatus` 第三参） | 造物属性 → 自主逻辑参数设置 | 序号 1 与蓝图一致 |
| 4 | 选 20007 图 | 造物 → 特化配置 → 造物状态决策节点图 | 选到 _GSTS_<决策图名>（蓝图声明的 20007） |
| 5 | **保存并完全关闭编辑器**再试玩 | — | 编辑器内存会覆盖磁盘写；不关编辑器等于没配 |

### 11.4 试玩判读：f22 + f8=4194308

| 读数 | 结论 | 处置 |
| --- | --- | --- |
| 服务端 f22 有 onSignal 参数行 + 客户端 `f8=4194308` 紧随 | 链路通（T2 达标） | 记频率：`f8 条数 ÷ 会话秒数` |
| 频率 15~16/s | 正常（小体型） | — |
| 频率 ≈1/s | 施放被冷却卡住 | 查造物技能管理：冷却组 0.01s + 忽略公共冷却 |
| 频率 4~5/s | 距离节流 | 把造物放到玩家活动范围 |
| `f8=0` 且服务器零 f22 | 技能根本没施放 | 查 20007 是否绑在特化配置、20009 的序号是否等于造物技能管理里的引用序号 |
| `f8` 有但零 f22 | 断在信号/服务端图 | 查信号是否已注册（`--write` 真写回地图）、服务端图是否挂关卡实体 |
| 出现 `f8=2097154`（20002 族） | 绑错图类型 | 模板 28 只能绑 20008 |

- 服务端图**不用开详情日志**：f22 打印关详情也有效（开详情只多帧明细）。
- **详情日志按图开**：只开目标 20008 图。同链的 20009/20007 与 20008 同频、纯重复记录；
  地图上旧的高频 loop 图**勿开**（2026-08-31 足球全量日志被踢）。测试 30 秒足够。
- 20008 图族的 f8 是 `4194308`(0x400006)，与角色技能 20002 族的 `2097154` 不同——别拿错数判负。

### 11.5 证据落盘

`experience/evidence/qianxing-creation-t2-<date>.json`，至少含：`mapId`、四张图 id、技能配置 id、
f22 onSignal 行数、`f8=4194308` 条数、会话秒数、实测频率、四项配置是否完成、日志原始片段。
判据回填 §7 第 6 行与 `project/state.json` 的 evidence。

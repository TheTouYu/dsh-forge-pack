# 千星可运行纵切骨架（slice）

一条命令在真实临时图上跑完整链路：建图 → 生成 → 计划 → 信号/占位/编译/注入/绑定/挂载 → 回读。

## 跑什么

```bash
node examples/qianxing/slice/build-slice.mjs
```

- 新建地图 `GF-Slice-<HHMMSS>` 并 `maps:init`；
- **4 张服务端实体图**（`boot` / `tick` / `cast` / `signal`，id 1073741830/31/32…33）：编译注入后挂到关卡实体 **1094713345**（kind=entity）；
- **1 张客户端技能图**（`client-skill`，id **1082130433**，类型 **20002 角色技能**）：编译为 `g.characterSkill(...).on("start", ...)`，注入后**不挂实体**，执行通道是技能配置 **1228931074** 的 `--graph-id` 绑定；
- 技能配置是 **模板 6 自定义技能 + 瞬发**，id **1098907660**（模板 6 的 ID 段从 0x41800001 起；用模板 36 的段 1228931074 会被编辑器迁移，图里 configId 变悬空——2026-12-04 实机踩到）；
- `cast` 图是技能执行链：`Runtime.Skill.Add_Character_Skill` → `Create_Custom_Skill_Instance`（写节点图变量 `sliceSkillId`）→ `Cast_Specified_Skill_Instance`，每 5s 一次；
- 注册信号 `slice_ping`；建 5 个 NodeGraph 占位（注入器按 id 找占位，缺了就 `target NodeGraph not found`）；
- 回读：服务端 `target=1094713345 kind=entity graphs=1073741830,1073741831,1073741832,1073741833`；客户端图在 root10（nodeCount 2）且**不在** entity 行；`skillConfigs[1228931074].bindings=[{kind:body-f5, graphId:1082130433}]`；
- **编译产物 decode 断言**（`checks.skillChain`）：`f.addCharacterSkill` / `f.createCustomSkillInstance` / `f.castSpecifiedSkillInstance` 三行都在、`configId(1228931074n)` 对号、`@gsts:enum CharacterSkillSlot.CustomSkillSlot1=3121`、enum import 存在、实例变量读的是 `sliceSkillId`；
- **字节级 decode 断言**（`checks.decodeAssert`）：`scripts/qianxing-decode-check.mjs` 用宿主 `tools/decode-gia.ts`
  解注入产物，断言 cast 图里真的有 395 添加角色技能 / 809 创建自定义技能实例 / 817 施放指定技能实例，
  引脚枚举 3121 + 2810，**反向断言没有 3132**，装配与创建都带 configId 1228931074；
- **地图可见性（sync 阶段）**：流水线最后一步是 `map.resync`（`gsts maps:resync --map-id <id>`），刷新
  `Temp/<id>.gil` 并注册 `.gip`——编辑器地图列表读的是这两处，漏了就会「看不到新地图」；证据里记 `checks.tempSynced`；
- 证据写到 `out/evidence/slice.json`，地图**保留**供试玩。

## 日志锚点（试玩时日志应出现）

| 锚点 | 何时 | 证明 |
| --- | --- | --- |
| `slice-boot` | 关卡实体创建时 | 服务端注入+挂载+事件链生效 |
| `slice-tick` | 每 2 秒 | 定时器图独立执行（多图协作） |
| `slice-cast-armed` | 进图 | 施放图跑起来了（挂载/图位） |
| `slice-cast-fired` | 每 5 秒 | 装配 → 实例 → 施放三节点整条链跑完 |
| `f8=2097154` | 紧随 cast 记录 | **客户端图「节点图开始」真的执行了**（T2 行为证据，只有真机能出） |
| `slice-pong` + 参数值 | 客户端 `slice_ping` 回传 | 服务端 onSignal 收到参数 |

## 触发 `slice-pong` 的前置

客户端图靠服务端 `castSpecifiedSkillInstance` 触发（不再需要在编辑器里手动装技能位——那条路是模板 36 的形态）。
但仍要注意：**角色带控制类单位状态（禁锢等）时 cast 帧全对、客户端图零执行**——先确认试玩角色没有这类状态。

## 已知边界（不夸大）

- 4 张图只证明装配与技能执行链骨架：**没有伤害/胜负/HUD**，还不是 5-8 分钟可玩闭环；
- 客户端控件动态数值需要 Lua 运行时（M4，用户负责），本骨架不依赖它；
- `f8=2097154` 与 onSignal 参数是 **T2 行为证据**，本机跑不出来（没有可驱动的游戏会话），必须真人试玩后补进 `experience/evidence/`；
- 注入后的 .gia 反向断言（槽位「非 3121」）未接，目前只做到编译产物静态对号。

## 前置

- 宿主 `E:/h/genshin-ts` 已构建；真实存档目录存在；
- 游戏/编辑器可以开着跑，但要先**在编辑器里打开这张地图再试玩**（编辑器内存会忽略磁盘写）。

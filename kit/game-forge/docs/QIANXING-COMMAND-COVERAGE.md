# 千星命令覆盖：23 个 assets 命令、6 个已接入、17 个清单的 M8 结果

> 人读版；机器可读源是 `qianxing/knowledge/command-catalog.json`（测试 `test/qianxing-command-catalog.test.js`）。
> 结论口径：**没有 T0/T1 证据的能力不许写“已接入”**。真机证据在 `experience/evidence/`。

## 1. 结论（2026-12-04，M8 收口）

| 读数 | 值 | 证据 |
| --- | --- | --- |
| `assets:*` 命令总数 | 23 | `qianxing/knowledge/host-capabilities.json` |
| M2/M3 起已接入 | 6（signals / level-variables / ui / scripts / mounts / node-graphs） | 既有 apply 证据 + L0 |
| 17 条清单中本轮接入并 T1 验证 | **12** | `experience/evidence/qianxing-l1-temp-map-20261204.json` |
| 条件接入（有步骤，缺外部配置/模板） | 2（static-assemblies / creations） | plan 显式 supported:false 分支 |
| 未编排（只读巡检/联网/素材注入） | 3（resources / gadgets / library-inject） | L0 覆盖只读路径 |
| L0 只读冒烟 | 18/18 通过 · 26.3s | `qianxing-l0-readonly-20261204.json` |
| L1 临时图回归 | 15/15 步成功（回读 13 pass / 2 partial）· 地图已删除 | 同上 |

**M8 状态字段**（每条命令的 `m8`）：
`integrated` = plan 产出可执行步骤且 L1 真机写盘+回读通过；`conditional` = 有步骤但需外部配置/模板；
`deferred` = 不编排（只读/联网），只做 L0 巡检。

## 2. 23 条命令总表

| 命令 | 读写 | 主要子命令 | M8 状态 | 批次 | plan 步骤 |
| --- | --- | --- | --- | --- | --- |
| assets:signals | readwrite | inspect / register | connected（M2） | none | resources.signal.* |
| assets:level-variables | readwrite | list / create | connected（M2） | none | resources.levelVariable.* |
| assets:ui | readwrite | list / container / create | connected（M3） | none | ui.container.* / ui.control.* |
| assets:scripts | readwrite | list / register / mount | connected（M3） | none | scripts.register.* / scripts.mount.* |
| assets:mounts | readwrite | list / attach / detach | connected（M5） | none | mount.* |
| assets:node-graphs | readwrite | read / create | connected（M2） | none | logic.inject 回读 |
| assets:entities | readwrite | export / import / patch / apply-candidate | integrated · L1 pass | world | world.entities |
| assets:prefabs | write | create / convert / update | integrated · L1 pass | world | world.prefab.<id> |
| assets:terrain | readwrite | set-range / list | integrated · L1 pass | world | world.terrain |
| assets:static-assemblies | readwrite | preview / plan / export | conditional | world | world.staticAssemblies |
| assets:aux | write | attach | integrated · L1 partial | world | world.aux.<host>.<res> |
| assets:creations | readwrite | create / inspect / skill / decision | conditional | world | world.creations |
| assets:achievements | readwrite | list / apply | integrated · L1 pass | resources | resources.achievements |
| assets:factions | readwrite | list / get / set | integrated · L1 pass | resources | resources.faction.<target> |
| assets:structs | readwrite | list / inspect / create / update | integrated · L1 pass | resources | resources.struct.<name> |
| assets:custom-variables | readwrite | --list / --vars / --delete | integrated · L1 pass | resources | resources.customVariables.<entity> |
| assets:global-timers | readwrite | list / create / attach / set-duration | integrated · L1 pass（attach partial） | resources | resources.timer.<name> |
| assets:skill-config | readwrite | list / create / delete | integrated · L1 pass | bindings | bindings.skillConfig.<id> |
| assets:unit-status | readwrite | list / create / add-effect | integrated · L1 pass | bindings | bindings.unitStatus.<id> |
| assets:skill-variables | readwrite | list / create | integrated · L1 pass | bindings | bindings.skillVariable.<id> |
| assets:resources | read | list | deferred（只读巡检） | inspector | — |
| assets:gadgets | readwrite | search / get / create-entity | deferred（联网） | inspector | — |
| assets:library-inject | readwrite | --list / 注入 | deferred（素材注入） | inspector | — |

## 3. world 批次（6 条：entities / prefabs / terrain / static-assemblies / aux / creations）

plan 阶段 `world`，顺序 **prefabs → entities → terrain → aux →（static-assemblies / creations 条件）**。

| 命令 | plan 步骤 | 回读断言 | 真机坑（实测） |
| --- | --- | --- | --- |
| entities | `world.entities` | `assets:entities --format json` 的 entities[] 含 name/id 且 definitionId 一致 | 导入 JSON 必须 `schemaVersion:1`，否则 `entities file schemaVersion must be 1` |
| prefabs | `world.prefab.<id>` | `assets:resources list --format json` 的 prefabs[] 含 id | `--base` 与 `--id` 必须显式；`--id >= 1077936129` |
| terrain | `world.terrain` | tiles 含 [rowMin,colMin]/[rowMax,colMax] 且数量=宽×高 | 返回是 **[row,col]**；set-range 是整表替换 |
| aux | `world.aux.<host>.<res>` | entities export 的 auxIds（实体宿主）；元件定义层无读命令 → partial | 关卡实体 1094713345 与玩家模板 1086324737 都报 `has no f5 slot 40` |
| static-assemblies | `world.staticAssemblies` | —（条件） | 宿主自带 `gsts.config.ts` 的 assets 不是对象；必须给 `assetConfig` |
| creations | `world.creations` | —（条件） | 只走字节透传克隆，模板必须是编辑器产出的干净造物 JSON |

## 4. resources 批次（5 条：achievements / factions / structs / custom-variables / global-timers）

| 命令 | plan 步骤 | 回读断言 | 真机坑（实测） |
| --- | --- | --- | --- |
| achievements | `resources.achievements` | list 文本含成就名（JSON 崩溃） | `--format json` 报 `canonical JSON does not support undefined`；spec 必须有 `extreme.name` |
| factions | `resources.faction.<target>` | `get --format json` 的 JSON.faction = 目标值 | 文本行走 stderr、JSON 在 stdout；关卡实体没有阵营槽 |
| structs | `resources.struct.<name>` | `list --json` 的 structs[] 含 name | 成员语法 `名:类型`，字典 `d:dict<str,int>` |
| custom-variables | `resources.customVariables.<entity>` | `--list --format json` 的 variables[] 含键 | 必须模块级 `--config`（全局 `-c` 掉 usage）；空列表输出空串 |
| global-timers | `resources.timer.<name>` | `list --json` 的 timers[] 含 name | attach 写 f7 type16，该类型不在 entities 导出白名单 → 只能 partial |

## 5. bindings 批次（3 条：skill-config / unit-status / skill-variables）

| 命令 | plan 步骤 | 回读断言 | 真机坑（实测） |
| --- | --- | --- | --- |
| skill-config | `bindings.skillConfig.<id>` | `list --json` 的 skillConfigs[] 含 id，且绑定 graphIds | `--id` 必须显式；技能图走 `--graph-id` 绑定，不是 mounts |
| unit-status | `bindings.unitStatus.<id>` | `list --json` 的 unitStatuses[] 含 id | `--effects` 至少一个效果 id |
| skill-variables | `bindings.skillVariable.<id>` | `list --json` 的 skillVariables[] 含 id | `--id` 显式（段起点 1207959553） |

## 6. 证据与复现

- L0（只读，26s）：`node scripts/qianxing-l0.mjs` → `experience/evidence/qianxing-l0-readonly-20261204.json`（18/18）。
- L1（临时图写盘，结束删图）：`node scripts/qianxing-l1.mjs` → `experience/evidence/qianxing-l1-temp-map-20261204.json`。
  - 本轮读数：apply 成功 15 步 / 0 失败；回读 13 pass + 2 partial（aux 元件定义层、timer attach type16 白名单）；
  - 清理：Save_Level/<id>/ 与 Temp/<id>.gil 删除，`maps` 列表不再出现（mapStillListed=false）。
- 只读盘点：`gsts maps --format json`、各命令 `usage()` 与 `src/cli/assets_*.ts` 源码逐条核对。

## 7. 未完成（显式记账，不写“支持”）

1. `static-assemblies` 与 `creations` 只有条件分支：缺真实 `assetConfig` / 编辑器造物模板，未跑 T1。
2. `aux` 与 `global-timers attach` 回读只能 partial：宿主没有对应读面（root27 / 组件 type16 不在导出白名单）。
3. `gadgets` 联网、`library-inject` 素材注入不属装配链，未进 plan；L0 只覆盖 `--list`。
4. 客户端图执行通道已接入：`g.characterControlSkill/characterSkill` 编译 + `--type 20010/20002` 占位 + `skill-config --graph-id` 绑定（回读 `skillConfigs[].bindings[{kind:"body-f5",graphId}]`）；T2 仍需把技能配置装到角色技能位并真人释放。

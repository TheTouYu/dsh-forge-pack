# L1 写入/回读底座契约（Foundation L1 Contract）

> 版本：v1（2026-12-07）· 依据：ADR-0014 + [FOUNDATION-COMPLETION-PLAN](../FOUNDATION-COMPLETION-PLAN.md) §2 L1 + 任务卡 T-20261207-07（+ T-20261207-07 子项 F1c 已独立完成）
> 前提：L0 感知门禁绿后才允许真实写盘（用户定「未过门禁不进下一级」）。失败判据先写。
> 一句话：所有写路径写后有回读——地图 create/init/resync、结构体 create/list、信号 4 定义、变量 create/list、编译产物命名契约；写前/写后 sha、回读 JSON、编辑器可见证据槽、每条命令可复跑。

## 1. 环境事实（2026-12-07 只读核实，写实现按此）

| 项 | 值 |
| --- | --- |
| 宿主 | `E:/h/genshin-ts`（已构建；**HEAD 会被外部推进**：本会话 Phase A 期间已 93957ae5 → 4d0d81b9，非本项目所为）。解析顺序用 `qianxing/adapters/host-tools.mjs#resolveHostRoot`（--host → QIANXING_HOST_ROOT → QIANXING_HOST → qianxing.config.json → knowledge/sources.json 记录值）。**证据记录实际 HEAD**，与知识基线 93957ae5 不同时写 `host.drift=true` + warning，不钉死、不静默。 |
| 存档根 | `%LOCALAPPDATA%/../LocalLow/miHoYo/原神/BeyondLocal/<playerId>/`，本机 playerId=110170759 |
| Save 侧 | `Beyond_Local_Save_Level/<mapId>/<mapId>.gil`（子目录式） |
| Temp 侧 | `<BeyondLocal>/<playerId>/Temp/<mapId>.gil` —— **Temp 是 Save_Level 的兄弟目录，不是子目录**（tempDirOf = join(saveLevelDir,'..','Temp')） |
| 临时图纪律 | 只写本次 `maps:create` 出来的图；名字前缀 `GF-F1-`；删除 = 逐项 unlink + rmdir（本机 rmSync 递归会静默不删）；`--keep` 才能留图给用户核验 |
| 命令面（宿主 usage 已核） | `maps`（列表）/ `maps:create --name <n>` / `maps:init --map-id <id> [--write]` / `maps:resync --map-id <id>` / `maps:rename` · `assets:structs list\|inspect\|create --name --member <名:类型>[=<引用>] … [--write\|--output]` · `assets:signals inspect\|register --name --param <名:类型> … [--write\|--output]`（register 必写四条内置复合定义 + registry）· `assets:level-variables list\|create --name --type --value [--entity]` · `assets:custom-variables --entity --vars "..." [--write] / --list / --delete` · `assets:node-graphs read --map-id <id> --json`（回读 composites[]） |
| stdout 帧（脚本解析依据） | `maps:create` → `created map <id>: <name>` + `written=<gil> size=<n> sha256=<hex>`；`maps:init --write` → `sourceSha256=… candidateSha256=… replacedRoots=… writePerformed=true` + `temp=<path>`；`maps:resync` → `resynced map <id>: <name>` + `gil=… size=…` + `temp=…` |
| Temp 自同步缺口（实测） | `assets:signals register --write` 在写 result **之前** sync（同步旧字节）；`assets:custom-variables --write` 完全不 sync Temp；`assets:structs create --write` 传错目录 ⇒ **任何写后必须 maps:resync 收口，再回读 Save/Temp 双 sha 断言同源**；写后立即对比 Temp 会假红 |
| 信号四定义最硬回读 | `gsts --config <cfg> assets:node-graphs read --map-id <id> --json` 的 `composites[]`：id→name 一一比对 send=发送信号 / monitor=监听信号 / server=向服务器节点图发送信号 / clientScript=发送客户端脚本信号；inspect 文本的 send/monitor/server/clientScript id 也要与 composites 的 id 对上 |
| 真实负例（缺 client-script 定义） | 地图 `1073741827` 的 signal `kit_state`/`zaowu_probe`：clientScript=(none)，composites 里没有对应「发送客户端脚本信号」条目（只读复现，不写该图） |

### 1.3 资源写入顺序（2026-12-07 实测教训，必须照做）

资源层正确顺序：**signals → structs → level-variables → custom-variables**。

- 宿主 `assignSignalIds`（gil_signal_registrations.ts）：`base = occupiedIds.length ? max(occupiedIds) : 1610612740; sendId = base+1`，occupiedIds 扫顶层定义容器 id。
- **先写结构体会把信号 id 挤到小号段**：structs create 物化节点族引入小 id（实测 max=9），随后注册信号得 send=10/monitor=11/server=12（非规范 0x60000000 段）。
- 先注册信号则回到规范段（1610612741/42/43）。
- verify-resources.mjs 已按此顺序实现并在证据里记 `groupOrder/groupOrderReason`，单测断言 signals 在 structs 之前。

### 1.4 已知边界与降级（用户保留否决权）

- **dict<str,int> 结构体成员**：CLI 无法新建（宿主报「地图里还没有 (键=6, 值=3) 组合的字典，无法确定其类型 id……请先用编辑器在本图建一个」；dict 类型 id 只能从本图已有 dict 成员反查，CLI 无注册入口；本机 14 图 0 dict ⇒ 无 clone donor）。L1 结构体验收降级为 `hp:int + label:str`（create/list/inspect 回读全绿），dict 记 debt `D-018`，证据保留宿主逐字错误 + `decision` 字段。用户可在编辑器给临时图 bootstrap 一个 dict 后要求严格重跑。
- **宿主 HEAD 漂移**：本会话期间 93957ae5 → 4d0d81b9（外部提交，仅 docs/治理，无 CLI 代码变化）。证据记实际 HEAD + `host.drift=true`；不钉宿主、不改知识基线，行为帧/usage 若变化导致断言失败则停下报 Lead，禁止放宽断言。
- **tracked 证据脱敏**：`--record` 入库的证据必须把 machine 绝对路径替换为 `<BeyondLocal>` / `<hostRoot>` / 仓库相对路径；`qianxing/out/` 下的详细副本保留绝对路径供本机复跑。

## 2. 失败判据（每条必须有负例并能演示一次红；exit 1 + 指定 code）

| code | 触发 | 负例 | 期望 |
| --- | --- | --- | --- |
| `E_MAP_CREATE_FAILED` | maps:create 非零退出或解析不出 mapId | 无 name / 宿主不可用 | 红，不产生图 |
| `E_MAP_READBACK_MISSING` | 列表回读不含新 mapId / name 不符 | 删除注册后回读 | 红 |
| `E_TEMP_SAVE_MISMATCH` | resync 后 Save 与 Temp sha 不一致 | 跳过 resync 直接对比 | 红（且 detail 提示「先 maps:resync 收口」） |
| `E_STRUCT_READBACK_MISSING` | structs inspect/list 回读缺成员或类型不符 | 写后立刻 inspect 旧 GIL / 错 map | 红 |
| `E_SIGNAL_DEFINITION_MISSING` | 该信号 composites 缺四条内置定义之一（尤其 client-script） | 真实负例 1073741827（只读）/ 伪造 inspect JSON 单测 | 红，detail 指名缺哪条 |
| `E_SIGNAL_REGISTRY_MISSING` | registry 条目缺 send/monitor/server/clientScript 任一 id | 伪造回读 | 红 |
| `E_VARIABLE_READBACK_MISSING` | level-variables / custom-variables 回读值/类型/实体不符 | 写错实体 / 写后不 resync | 红 |
| `E_WRITE_SHA_UNCHANGED` | 声称 `--write` 但 GIL sha 未变（幂等合法时除外，需显式声明 expected-unchanged） | 对不存在变量 update | 红 |
| `E_COMPILE_FAKE_GREEN` | `build --compile` 成功但 `compile.validated.gia===0`（F1c 回归） | 假宿主 0 .gia | 红（已由 F1c 的 exit 1 覆盖，L1 gate 复跑一次） |
| `E_CLEANUP_FAILED` | 临时图删除后 Save/Temp 仍存在 | 手动保留 | 红（--keep 时标记 skipped 而非红） |

## 3. 证据包 schema

```json
{
  "schemaVersion": 1,
  "kind": "foundation-l1-evidence",
  "generatedAt": "...",
  "hostCommit": "93957ae5",
  "map": { "mapId": 1073741901, "name": "GF-F1-20261207", "saveGil": "...", "tempGil": "...",
           "saveShaBefore": "...", "saveShaAfter": "...", "tempShaAfterResync": "...", "resyncOk": true,
           "editorVisibleSlot": "experience/foundation/user-evidence/U-L1-01/" },
  "structs": { "name": "GF_Struct_...", "members": ["hp:int","label:str","tags:dict<str,int>"], "readback": { "ok": true, "members": [] } },
  "signals": { "name": "gf_sig_...", "params": ["msg:str","n:int"],
               "definitions": { "send": 0, "monitor": 0, "server": 0, "clientScript": 0 },
               "readback": { "ok": true, "source": "node-graphs.read.composites" } },
  "variables": { "level": [{ "name": "gf_int", "type": "int", "value": 7, "readback": 7 }],
                 "custom": [{ "entity": 1094713345, "vars": "...", "readbackOk": true }] },
  "compile": { "requested": true, "exitCode": 1, "validated": { "ok": true, "gia": 1 } },
  "negative": [{ "id": "signal-missing-client-script", "pass": true, "detail": "..." }],
  "cleanup": { "status": "removed|kept", "removed": [] },
  "userEvidence": "experience/foundation/user-evidence/U-L1-01/"
}
```

## 4. 一条命令与验收

```bash
# 顺序：B1 全链自证（含删图）→ B2 --keep 留图 → B3 复用 B2 的 mapId（默认删图的脚本不能直接给 B3 复用）
node scripts/foundation/verify-map.mjs --player-id 110170759 --record experience/foundation/l1
node scripts/foundation/verify-map.mjs --player-id 110170759 --keep --record experience/foundation/l1
node scripts/foundation/verify-resources.mjs --map-id <B2 的 mapId> --player-id 110170759 --record experience/foundation/l1
node scripts/foundation/verify-map.mjs --delete-map-id <B2 mapId> --confirm-name GF-F1-<stamp> --player-id 110170759
# L1 全量（Lead 集成）：scripts/foundation/l1.mjs --case all（待实现）
```
退出码：0 全过；1 有断言不过；2 环境错误（宿主/存档目录不可用）。

验收（T-20261207-07）：
1. 地图 create/init/resync 后回读 mapId + Save/Temp sha（resync 后同源）；
2. 结构体/信号/变量写后回读通过；信号四条定义齐全；缺 client-script 负例红（真实负例或伪造回读 + 单测）；
3. 编译契约：`build --compile` 假绿已修（F1c，commit 5ae62f0）+ L1 gate 复跑一次；
4. 编辑器可见证据槽：`--keep` 留一张 `GF-F1-*` 图，给用户 U-L1-01（打开编辑器确认地图在列表里 + 结构体/信号/变量可见）。

## 5. 写域

| owner | 写域 |
| --- | --- |
| l1-owner | `scripts/foundation/verify-map.mjs`、`scripts/foundation/verify-resources.mjs`、`test/foundation-l1-*.test.js`、`experience/foundation/l1/**` |
| Lead | 本契约、`experience/foundation/user-evidence/U-L1-01/**`、集成脚本与提交 |

纪律：禁止 git 写；禁止改宿主/模拟器仓库；只写自建 `GF-F1-*` 临时图；真实写盘必须在 L0 门禁绿之后。

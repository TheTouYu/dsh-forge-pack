# .gil 资源写回、编译诊断与地图写回（gil-ops）

> 来源：宿主技能 `genshin-ts-asset-operations` 与 `genshin-ts-project-adapter` @ 93957ae5 吸收；
> 套件侧：`qianxing/apply.mjs`（fail-closed 执行器）、`qianxing/plan.mjs`（`map/resources/world/bindings` 阶段）、
> `docs/QIANXING-HOST.md`、`docs/QIANXING-GUIDE.md`、`qianxing/knowledge/host-capabilities.json`。

## 何时用

- 要改真实地图里的**资源**：变量（关卡/实体/技能变量）、信号、挂载、屏幕 UI、成就、阵营、技能配置。
- 编译诊断、静态 GIL 资产生产、地图写回、真实环境验证——需要先判断「查哪份权威、证据分几层」。
- 用户说「把变量写进去 / 把图挂到实体 / 注册信号 / 改 UI 控件 / 写回地图」。

## 输入

1. 目标地图 id/路径、资源种类、当前 SHA 与本轮写回授权（用户本轮明确指令）。
2. 地图所有权：新项目必须自己 `maps:create`；写前 `node <hostRoot>/scripts/assert-map-owner.mjs --map-id <id>`。
3. 已有 manifest/交接时先核对工件；不要自动恢复历史候选。

## 资源与命令分流（宿主）

| 任务 | 命令族 |
| --- | --- |
| 场景/元件只读盘点 | `assets:resources list`、`assets:entities export` |
| 关卡/实体/玩家变量 | `assets:level-variables`、`assets:custom-variables` |
| 挂载/空图 | `assets:mounts attach/list`、`assets:node-graphs create` |
| UI/信号 | `assets:ui list/clone/create/update/template`、`assets:signals register/inspect/repair/update` |
| 技能/技能变量 | `assets:skill-config`、`assets:skill-variables` |
| 成就/阵营 | `assets:achievements`、`assets:factions` |
| 造物配置 | `assets:creations skill add/bind`、`decision bind` |
| 未知编码 | 走 `diff.md`（编辑器差分），不猜形态 |

动作名不在 `--help` 里时，查 `usage()` 或 `src/cli/*.ts` 的 `.command("assets:x")`，不要凭 `--help` 断言「没有这个命令」。

## 通用安全写回七步（唯一权威）

```text
0. 定位地图：Save_Level/<id>/<id>.gil；Temp 同 UID 目录
1. 锁 SHA + 只读导出资源（技能变量/单位状态 ID 先盘点）
2. 生成工作区候选并回读（新信号可在隔离存档根注册，编译读同一注册表 + --noinject）
3. 展示目标/源 SHA/候选 SHA/大小/影响/备份/回滚；本轮明确写回指令即为确认
4. 备份真实 Save/Temp/外置文件，复查所有原件未变再写
5. 实际 GIL 独立回读：header/guard/变量 pin/复合引用/执行流；Save 与 Temp 同 SHA
5.5 保存存活门（目标图从未被编辑器保存过时必做）：编辑器打开保存一次再回读
6. 告诉用户「已写入并结构回读通过，请重载后试玩」；旧内存重载后再保存
7. 生成三栏状态（已验证 / 尚未验证 / 用户游戏确认）并精确提交
```

关键判据：**旧编辑器内存保存会覆盖磁盘写回**——「变更消失」先对 hash，不要直接怀疑结构或重做注入。

## 套件命令（本地的计划 + 执行）

```bash
# 只读计划：map → resources → world → ui → scripts → compile → inject → bindings → mount → sync → verify
node bin/forge.mjs qianxing plan <game-dir> --write
node bin/forge.mjs qianxing apply <game-dir> --dry-run
node bin/forge.mjs qianxing apply <game-dir> --stage resources,world    # 分阶段
node bin/forge.mjs qianxing apply <game-dir> --resume <planHash>        # 断点续跑
node bin/forge.mjs qianxing apply <game-dir> --rollback <ts>            # 回滚
```

- 每个 `--write` 步骤前有 `sha_locked` 与备份前置断言；失败 fail-closed，不静默跳过。
- 挂载只允许 `--entity`；`--def` 需蓝图显式 `acknowledgeNonExecuting`（玩家模板例外）。
- 写盘之后最后一步必须是 `sync`（`maps:resync`），否则编辑器列表看不到新地图。

## 资源特化判据（写前自查）

- **信号**：注册后 `inspect` 核版本一致（`v >= max(3, ceil(3N/4))`）；多参数信号的参数 n3 field2 必须是全局序号，
  布局错位会「参数错误」拒载（静态检查全过、游戏进不去、无日志）。
- **挂载**：`assets:mounts list` 出现 `kind=entity` 行才算执行面；def-only 只改模板、恒不执行（需显式 acknowledged）。
- **实体自定义变量**：声明层级决定客户端可见性（root4 定义级不传导 root5 实例）；客户端要读的必须声明在实例本层。
- **UI 容器**：客户端控件必须挂在「客户端控件容器」上；模板与实例用 `container save-template` / `instantiate` 两条命令。
- **地图可见性**：编辑器列表读 Temp + `.gip` 注册；任何 `--write` 之后都要 `maps:resync`。

## 编译诊断 / 项目记忆路由（吸收自 project-adapter）

宿主用 PKC（`tools/pkc.py progressive-query --context ... --intent ...`）做项目记忆路由；套件侧用等价的三条纪律：

1. **只选一个上下文**：本任务是 `static-gil-assembly-production`（资产/写回）还是 `compiler-diagnostics`（编译诊断）；
   先用确定的那一个，不要同时展开。
2. **只读最小权威**：先 `docs/` 对应篇 + `qianxing/knowledge/host-capabilities.json` 的命令面与缺口，再读源码；
   不预加载整套文档。
3. **证据分层**：当前源码 / 聚焦回归 / 候选与原始 wire / 真实 GIA 与地图观察 / 编辑器导入 / 写回与注入 / 游戏行为
   分别报告；STATUS、handoff、commit 只是指针，不单独证明实现或外部行为。

安全契约：不猜 map/player/region/path/ID 状态；安全关键的完整 SHA-256 必须从锁定 manifest 或当前工具输出里**复制**，
不凭记忆重打；任何不一致就停。写回/注入/删除/恢复前展示目标、当前 hash/ID、计划命令、改动范围、回滚路径。

> 宿主 PKC 是 host-only；套件不复制 PKC 运行时。缺宿主时用上面三条纪律 + `project/` 记忆代替。

## 验收断言

```bash
node <hostRoot>/bin/gsts.mjs maps --json                          # 地图可见
node <hostRoot>/bin/gsts.mjs assets:signals inspect --map-id <id> # 信号参数/版本
node <hostRoot>/bin/gsts.mjs assets:mounts list --gil <map.gil>   # entity 行存在
node <hostRoot>/scripts/py.mjs <hostRoot>/tools/gil-header-check.py <map.gil>
node <hostRoot>/scripts/py.mjs <hostRoot>/tools/gil-guard.py <Save.gil> --temp <Temp.gil>
node bin/forge.mjs qianxing validate <game-dir> --gate
```

结构通过 ≠ 行为通过：写回后必须让用户重载并试玩；报告写明验到哪一层。

## 宿主不可用时怎么办

| 本地可做 | 必须宿主 |
| --- | --- |
| `plan`（只读、确定性）、蓝图校验、手册、命令清单、错误码映射 | 所有 `maps:*` / `assets:*` 写回、编译、注入、GIL 回读 |

`apply` 在缺宿主时的阻断码：`MAP_ID_REQUIRED`（复用模式缺 mapId）、`HOST_INJECT_REQUIRED`、
`GRAPH_HOST_REQUIRED`、`GRAPH_NOT_FOUND`、`ENTITY_NOT_BOUND`、`SCRIPT_NOT_REGISTERED`；CLI 缺模块退出码 3。

## 已知限制

- `maps:create` 不会自动 resync（旧 `--player/--region` 已移除）；无 `temp=` 就补 `maps:resync`。
- 客户端控件只能 `--on container:<容器节点ID>`；`client-*` 控件文本暂不可写（经典文本框可用 `--text`）。
- 注入需要 Windows/WSL + 游戏安装；本机未验收。

## 来源

- 宿主：`genshin-ts-asset-operations/SKILL.md`（七步流程、资源分流、保存存活门）、
  `genshin-ts-project-adapter/SKILL.md`（单上下文、最小权威、证据契约、安全契约）@ 93957ae5。
- 套件：`qianxing/apply.mjs`、`qianxing/plan.mjs`（`STAGE_ORDER`）、`docs/QIANXING-HOST.md`、`docs/QIANXING-ASSEMBLY.md`。

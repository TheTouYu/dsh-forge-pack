# QIANXING-ASSEMBLY · 装配层与客户端 Lua 运行时设计（v0.1，草案）

> 定位：v0.6 的 qianxing 只做到「设计编译」（蓝图 + 产物）。本设计补齐右半边——**装配执行**与**Lua 运行时**，
> 目标是一条命令把蓝图变成可在千星里试玩的游戏，且每一步都有回读断言、可回滚、失败不静默。
>
> 分工红线（继承 ADR-0003）：资产二进制 / 地图 / 注入 / 真机工具一律调宿主 xgenshin-ts；GameForge 只负责
> 「设计编译 + 装配编排 + 官方 API 的 Lua 运行时」。**不移植 qxqy-ui 框架**，Lua 以官方 API 为唯一底座。

## 1. 架构（四段）

```text
设计层   GF 游戏/内容/叙事/体验契约
   │  adapt
   ▼
蓝图 v0.2  world · resources · logic · ui · scripts · assembly
   │  plan（纯函数，确定性，可 diff）
   ▼
装配计划   steps[] = {stage, requires, command, preconditions[], readback[], rollback, blocking}
   │  apply（执行器：spawn 宿主 CLI，逐步入账）
   ▼
宿主 gts   maps:* / assets:* / 编译 / 注入 / sim:import / client:sim
   │  verify
   ▼
证据       plan.json + 每步 stdout/JSON + 回读 sha + 日志断言 + 截图
```

四段各自的硬规则：

| 段 | 输入 | 输出 | 不做什么 |
| --- | --- | --- | --- |
| 蓝图 | GF 游戏 + 人工补充 | `blueprint.json`（唯一事实源） | 不写二进制、不做执行 |
| 计划 | 蓝图 + 宿主能力探测 | `plan.json`（有序 DAG，确定性） | 不执行、不做 IO |
| 执行 | 计划 + 宿主 | 改动后的 .gil/.gia/.lua + 证据 | 不猜参数、不跳回读 |
| 验证 | 证据 + 运行时 | pass/fail 三项分层（结构/行为/人眼） | 不把结构通过当行为通过 |

## 2. 蓝图 v0.2（新增四段，现有段不动）

现有 `scenes/templates/combat/nodeGraphs/ui/content/assets/limits/coverage/buildSteps/openQuestions/host/adapt` 保持；
新增：

### 2.1 `world`（场景里有什么）

```json
{
  "map": { "mode": "create|reuse", "name": "GF验收01", "mapId": 1073741847 },
  "terrain": { "style": "白盒|自定义地形|复用奇域资产", "size": [64, 64] },
  "prefabs": [{ "id": "core", "name": "守护水晶", "parts": [{ "shape": "box", "size": [2,3,2], "pos": [0,0,0], "material": "crystal" }] }],
  "entities": [{ "id": "core-1", "prefabRef": "core", "pos": [0,0,0], "rot": [0,0,0], "tags": ["target"] }],
  "aux": []
}
```

### 2.2 `resources`（逻辑能用的东西）

```json
{
  "levelVariables": [{ "name": "wave", "type": "int", "default": 0 }],
  "customVariables": [{ "entityRef": "core-1", "name": "hp", "type": "int", "default": 100 }],
  "signals": [{ "name": "hud_update", "params": [{ "name": "score", "type": "int" }] }],
  "achievements": [], "factions": [], "skillConfig": [], "unitStatus": [], "timers": [], "structs": []
}
```

### 2.3 `logic`（可编译的逻辑）

- 阶段一：沿用 `nodeGraphs[]` 的骨架，新增 `behavior`（事件 → 动作序列的最小 IR，见 M3）。
- 阶段零（M1）：`graphSource` 支持引用一个 TS 片段文件（`logic/*.ts`），由宿主 DSL 编译；
  GF 只保证「文件存在 + 有 id + 挂载点明确」，**不假装能生成任意逻辑**。

### 2.4 `wiring` 与 `scripts`

```json
{
  "wiring": {
    "graphMounts": [
      { "graphRef": "wave", "host": { "kind": "entity", "role": "level" } },
      { "graphRef": "render", "host": { "kind": "entity", "entityId": 1077936135 } },
      { "graphRef": "hud", "host": { "kind": "player", "role": "player" } }
    ],
    "uiMounts": [{ "panelRef": "hud", "layoutRef": "default" }],
    "scriptMounts": [{ "scriptRef": "hud", "hostRef": "hud-container" }]
  },
  "scripts": {
    "registry": [{ "name": "hud", "entryFile": "lua/hud.lua" }],
    "indexBindings": [{ "scriptRef": "hud", "key": "hud_score_text", "indexId": null }]
  }
}
```

`indexId=null` 表示由编辑器分配、需要回填；`apply` 只把相关 mount 标 `skip`（不执行、不假装通过），其余步骤照常——否则会陷入「先有索引才能建控件、先建控件才有索引」的死锁。

## 3. 装配计划（plan）

每一步是纯数据：

```json
{
  "id": "signals.register.hud_update",
  "stage": "resources",
  "requires": ["map.ready"],
  "command": ["gsts", "assets:signals", "register", "--gil", "<map>", "--name", "hud_update", "--param", "score:int", "--write"],
  "preconditions": ["host.built", "map.sha_locked", "signal.not_exists"],
  "readback": [["assets:signals", "inspect", "--gil", "<map>"], "json.signals[hud_update].params == ['score:int']"],
  "rollback": "restore .gsts/backups/<sha>.bak",
  "blocking": true
}
```

**排序规则（写死，不靠约定）**

1. `map` 永远第一步；
2. `resources.signals` 在 `logic.compile` 之前（编译器从地图提取信号类型）；
3. `ui` 在 `scripts` 之前（控件索引先存在，Lua 才能绑定）；
4. `scripts` 在 `wiring.scriptMounts` 之前（先注册再挂）；
5. `compile` 在 `inject` 之前；`inject` 在 `mount` 之前；`mount` 在 `verify` 之前（图不存在就没法挂）；
6. 每个 `--write` 步骤前必须有 `sha_locked` 与 `backup` 前置断言；
7. `mount` 只允许 `--entity`（服务端实体图）；`--def` 需蓝图显式 `acknowledgeNonExecuting`，玩家模板例外（def + 九副本双写，足球实测）。

**确定性**：plan 只依赖蓝图 + 宿主探测结果（版本/命令面），planHash 相同则产物相同；同一蓝图两次 plan 必须 byte-identical。

## 4. 执行器（`forge qianxing apply`）

```bash
# 1) 看计划（只读；--write 落盘 plan.json）
forge qianxing plan  <game-dir> --blueprint <path> [--write]

# 2) 预演：只列步骤表（零写盘、零宿主调用）
forge qianxing apply <game-dir> --blueprint <path> --dry-run

# 3) 真执行（必须显式给目标 .gil；执行器不猜存档路径）
forge qianxing apply <game-dir> --blueprint <path> --gil <目标.gil>
  [--host E:/h/genshin-ts] [--host-bin <gsts.mjs>] [--host-project <dir>]
  [--stage map,resources] [--check-game] [--ts <证据目录时间戳>]

# 4) 失败后从证据继续（planHash 见 plan.json / evidence.json）
forge qianxing apply <game-dir> --blueprint <path> --gil <目标.gil> --resume <planHash>

# 5) 回滚：逆序恢复执行器记录的备份
forge qianxing apply <game-dir> --rollback <ts>
```

**占位符解析**（`qianxing/adapters/host.mjs`）：`{hostBin}` `{outDir}` `{hostProject}` `{gil}` `{mapId}` `{createdMapId}`。
`{hostBin}` 默认 `E:/h/genshin-ts/bin/gsts.mjs`（`--host` 改根、`--host-bin` 改脚本；只给 `--host-bin` 时从脚本路径反推根）；`{outDir}` 默认 `<game-dir>/qianxing/out`；
`{hostProject}` 默认 `<outDir>/host-project`；`{gil}` 只来自 `--gil`；`{createdMapId}` 由 `map.create` 的 stdout 解析后回填。
缺值不猜：执行到该步直接 `PLACEHOLDER_UNRESOLVED` 停手（dry-run 里显示为 `[缺 {gil}]`）。

**执行规则**：

- 按 `STAGE_ORDER` 顺序执行，只跑 `supported:true`；`supported:false && blocking:true` 在动手前拒绝并给 `reason`；
  `supported:false && blocking:false` 记录跳过原因（world/ui/scripts/verify 当前属此类）。
- 每个写步骤前跑声明的前置断言（`host.built` / `map.exists` / `game.not_running`（`--check-game` 时 tasklist）/
  `map.sha_locked` / `backup.available` 等）；任一失败立即停手并把断言结果写进证据。
- 每步执行后跑 `step.readback` 的命令与 expect：命令失败或断言不符即 `readback-failed` 并停手。
  能自动核验的子句标 pass；需真机/编辑器核验的（Temp 同步、节点逐项 diff）标 `partial` 并写入 warnings，
  不把结构通过写成行为通过。
- 写步骤前把目标 `.gil` 复制到 `<证据>/backups/<序号>-<step>.gil.bak`；步骤之间源 sha 变化即 `SOURCE_SHA_CHANGED` 停手。
- `--resume <planHash>` 只跳过上次 `status=ok/resumed` 的步骤；`readback-failed`/`failed` 的写步骤会重跑，
  写命令需幂等或人工确认后再 resume。
- `node -e` 回读由适配器包一层 stdout 打印，并对引号内 Windows 反斜杠补转义（plan 模板不改）；`gsts` 参数原样透传，
  命令头只做 `gsts -> node <hostBin>` 映射。

**证据目录** `<game-dir>/qianxing/out/apply-<ts>/`：

```text
plan.json                  # 本次执行的 plan（含 planHash，resume 的键）
evidence.json              # 状态/原因/前后 sha/context(createdMapId,shaCurrent)/每步汇总/skipped/filtered/warnings
steps/<id>.json            # argv、exitCode、stdout/stderr 摘要、preconditions、readback、backup、耗时
backups/*.gil.bak          # 每个写步骤前的 .gil 备份（rollback 的唯一依据）
rollback.json              # --rollback 产物：逆序恢复记录；manual 条目只保留 plan 的 rollback 文本
```

`evidence.json` 的 `status`：`ok` / `failed`（带 stop 原因）/ `rejected`（blocking unsupported 前置拒绝）。
`--dry-run` 不创建 `apply-<ts>`、不调用宿主命令，只在 stdout 打印步骤表与未解析占位符。

## 5. 客户端 Lua 运行时（官方 API 优先，不照搬）

### 5.1 设计原则

1. **1:1 映射**：每个模块只包装官方 API，不引入框架语义（没有 scene 栈、没有 render.apply 抽象）；
2. **可组合**：模块之间只通过显式调用与共享 table 交互，不做继承；
3. **失败可读**：所有外部调用 pcall + 结构化日志锚点（`[qax] module=ui op=setText ok=1`）；
4. **真机优先**：以真机读数判对错，模拟器只用于快速回归。

### 5.2 模块

| 模块 | 职责 | 对应官方 API |
| --- | --- | --- |
| `boot` | 相位守卫（OnInit 禁止实例化）、错误边界、启动日志 | 生命周期 |
| `bind` | 控件索引解析（GetParam / 字面量）、缺失即报错 | 客户端脚本变量 |
| `ui` | 文本/可见性/图片/填充/网格/动效的薄封装 | ClientUIControl 各方法 |
| `tween` | 补间/序列/31 缓动、取消与完成回调 | Tween / TweenSequence |
| `input` | 光标事件、按键映射 | CursorEventArea / 按键 |
| `signal` | 客户端→服务端信号桥（参数打包/解码） | SendSignal / ListenSignal |
| `audio` | 2D 音效、节流、失败静默 | PlayAudio2D |
| `diag` | 断言、计数器、日志采样 | print / 日志 |

### 5.3 必须内建的硬规则（来自真机事故）

- `OnInit` 阶段 `InstantiateClientUIControl` 返回 nil → 实例化只能在 OnStart/运行期；
- 模板 GUID 必须烘成本图真值（`T.tpl`），导入后按 `controlGuidChanges` 重映射；
- `fillType` 必须先于 `fillAmount` 写入，否则真机整图照画；
- 脚本三同步：root50 内联 + `external_lua_file` + Temp，缺一不生效。

### 5.4 功能差分协作协议（用户提供 → 我们消化）

用户给的每条差分按此格式入 `qianxing/knowledge/diffs/FD-xxxx.json`：

```json
{
  "id": "FD-0001",
  "api": "ClientUIControl:SetFillVertical",
  "docId": "mhtakr07vej4",
  "current": "当前生成器只写 fillAmount",
  "expected": "先写 fillType 再写 fillAmount，并回读校验",
  "evidence": ["真机截图 2026-12-05", "官方段落摘录"],
  "affected": ["lua/ui.lua", "knowledge/client-api.json", "test/lua-fill.test.js"],
  "priority": "P0"
}
```

消化流程：更新知识库 → 改运行时/生成器 → 加回归用例 → 真机读数 → 写 evidence → 关闭差分票。
**未消化完的差分票挂在 `project/state.json` 的 `nextActions`，不允许静默跳过。**

## 6. 基础流程（apply 的十二个阶段）

| # | 阶段 | 宿主命令 | 回读断言 |
| --- | --- | --- | --- |
| 0 | 预检 | `maps` / `host detect` | 宿主已构建、地图可写、游戏未运行 |
| 1 | 地图 | `maps:create` / `maps:init` | 列表可见 + ClientUI 根在位 + Save=Temp |
| 2 | 资源 | `assets:level-variables/custom-variables/signals` | `list/inspect` 逐条对得上 |
| 3 | 场景 | `assets:prefabs/static-assemblies/entities/terrain` | `inspect` 闭包完整 + 视觉核验 |
| 4 | UI | `assets:ui create --type client-container --on layout:<ID/名>`；`--type client-<kind> --on container:<容器节点ID>`（均带 `--gil/--write/--yes`） | `assets:ui list --gil <gil> --flat --format json`：容器 `childId` / 控件 `newId` 出现在 flat |
| 5 | 脚本 | `assets:scripts register --name --path --source-file --write`；`mount --host <控件 guid> --script <脚本 guid> --write` | `assets:scripts list --gil <gil> --format json`（external 字节数=源文件）；`mounts --gil <gil> --format json`（host/script 配对） |
| 6 | 编译 | `gsts -c <config>` | `.gia` 存在 + 节点数 ≤2000 |
| 7 | 注入 | `gsts -c <config>`（去 `--noinject`） | 注入后回读 + 复合残留检查 + Save=Temp |
| 8 | 挂载 | `assets:mounts attach <targetId> --graph <gid> --entity --gil <gil> --write` | `assets:mounts list` 的 `kind=entity` 行含图 id；def-only 判失败 |
| 9 | **同步与注册（sync）** | `maps:resync --map-id <id>` | 输出含 `resynced map <id>` + `temp=`；Save/Temp sha 一致（构建脚本 evidence 断言） |
| 10 | 验证 | `client:sim` / 真机工具 | 日志锚点 + 截图 |
| 11 | 收尾 | —— | 证据入 `experience/evidence/`，写 retro |

**sync 阶段为什么必须在最后**（2026-12-04 用户两次踩到「编辑器看不到新地图」）：编辑器地图列表来自
`Temp/<id>.gil` + `Beyond_Local_Save_Player.gip` 注册。宿主只在部分命令里自动 resync
（`assets:entities/ui/static-assemblies`），`signals` / `skill-config` / `mounts` / 注入都不做；
sync 排在任何写盘之前，Temp/.gip 就会滞后，用户列表里看不到这张图。plan 把 `map.resync` 放在所有写盘步骤之后
（写盘阶段都结束、verify 之前），漏了它 `apply` 证据里就没有 `map.resync` 步骤。

**M3 UI/scripts 约束**：

- UI 创建 id 由 `assets:ui create --format json` 的 `childId`/`newId` 回填；控件 `--on container:<childId>`，脚本 mount 的
  `--host` 用控制/容器 guid（root9 f501，与 ui list flat[].id 同源）。
- `scripts.indexBindings[].indexId=null` 的 mount 步骤显式 `supported:false, blocking:false`（reason `INDEX_ID_MISSING`）：apply 跳过该步、其余继续；回填索引后重跑 `--stage scripts`。
  先在编辑器回填索引再重跑 plan，不冒充成功。
- 悬浮页面板、嵌套容器当前非阻断 deferred（`FLOATING_PAGE_DEFERRED` / `NESTED_CONTAINER_DEFERRED`），
  不硬塞进 layout 容器命令面。

## 7. 里程碑

| 里程碑 | 内容 | 验收 |
| --- | --- | --- |
| M1 | 蓝图 v0.2 + plan 模型 + 只读预检 | 同一蓝图两次 plan byte-identical；缺字段报错可读 |
| M2 | apply 的 map/resources/compile/inject 四段 | GF验收01 上从 0 到注入完成，回读全过 |
| M3 | UI + 脚本 + 索引回填 | 控件可见、Lua 执行、日志锚点出现 |
| M4 | Lua 运行时 v0.1 + 差分协议 | demo 用官方 API 重写，真机读数 |
| M4.5 | 节点图挂载（mount 阶段） | plan 产出 attach；verify.mountCoverage 只认 kind=entity；1073741850 从零挂载到关卡实体并回读 |
| M5 | 真机验证闭环 + 证据自动化 | 一条命令产出三层证据 |

## 8. 风险

- 宿主版本漂移（当前 4b2e262d）：知识库与命令面必须随宿主升级重生成，plan 带宿主版本戳；
- 信号布局/参数序号错位会静默拒载：注册后强制 `inspect` 校验；
- 编辑器保存语义（空容器剪除、root9 重写）：每次编辑器往返后做根级差分；
- Lua API 7.1 文档仍在演进：差分票是唯一入口，禁止凭记忆扩 API。

## 9. Windows 环境坑（2026-12-04 实证，必须按此排查）

### 9.1 esbuild 报 `remove %TEMP%\esbuild-<hash>: Access is denied`

**症状**：gsts 编译走到「开始生成 GIA…」时报 Access is denied；进程 **exit 0**，但 stdout 有 `[error] gs_to_ir_json failed`，不产出 .gia，注入后 nodeCount=0。

**根因**：宿主仓库 `E:\h\genshin-ts` 带 **Low Mandatory Level**（DSH 沙箱历史标记）。其下的 `esbuild.exe` 以低完整性运行，
无法删除中完整性 `%TEMP%` 里的临时文件（esbuild 插件缓存的 temp）。换 TMP/TEMP、换 cwd 都无效，因为限制在进程完整性等级，不在路径。

**修复**（已在本机执行）：
```powershell
icacls "E:\h\genshin-ts\node_modules\@esbuild\win32-x64\esbuild.exe" /setintegritylevel M
icacls "E:\h\genshin-ts" /setintegritylevel (OI)(CI)M   # 让 npm 重装的新文件也继承 Medium
```
回滚：把 M 改回 L。**判据**：编译输出 `game.gia`、`game.json` 非 `[]`、`assets:node-graphs read` 的 nodeCount>0、%TEMP% 不再新增 esbuild-* 残留。

### 9.2 外部工程三件套（缺一个，IR 就是空数组）

| 必需 | 原因 | 缺了会怎样 |
| --- | --- | --- |
| `package.json` 且 `"type":"module"` | tsx 按 ESM 加载；否则走 CJS，注册表分裂 | `import.meta` 不可用；g.server 注册为 0 |
| `tsconfig.json` extends `genshin-ts/tsconfig/base.json` | 带上 ts-plugin 与 gsts types | .gs.ts 未按 gs 语义生成，IR 空 |
| `node_modules/genshin-ts` 指向宿主仓库（junction） | 解析 `genshin-ts/runtime/core` | Cannot find module 'genshin-ts/runtime/core' |

**症状**：`game.json` 是 `[]`、GIA 生成 0 个、注入成功但 `nodeCount=0`。
**自动化状态（2026-12-04，T-20261204-13 独立验收）**：生成期 `createProject` → `ensureProjectBootstrap` 在产物根目录幂等写 `package.json` / `tsconfig.json`（不建 node_modules）；运行期 `apply` → `ensureHostLink` 在编译/注入前建 `node_modules/genshin-ts` 链接（dry-run 不建；宿主目录不存在时只 warning、不建悬空链接）。

### 9.3 写盘后必须确认 Save = Temp（已自动化，但要知道判据）

`assets:*` / 注入只写 Save_Level，Temp 可能滞后；`maps:resync --map-id <id>` 同时刷新 Temp 并写 `.gip` 注册
——**编辑器地图列表看不到新图，先跑这一条**。

- 自动化：plan 的 `sync` 阶段 → `map.resync` 是最后一步写盘；apply 证据里有该步骤且 `readbackStatus=pass`。
- 手工判据：`sha256sum` Save_Level/<id>/<id>.gil 与 Temp/<id>.gil 一致；两个 `.gip` 里能搜到图名。
- 反例（2026-12-04）：resync 排在注入后、bindings/mount 之前 → 之后又写盘，Temp 再次滞后；用户看到的是「图不存在」。
- 编辑器开着时注册可能被它自己回写覆盖：刷完再打开/刷新地图列表，不要边构建边指望列表实时刷新。

### 9.4 三件套边界与验收读数（2026-12-04，T-20261204-13）

- **生成期零 node_modules**：`forge qianxing build <game-dir>` 只写 `<out>/package.json`（`type=module`）与 `<out>/tsconfig.json`（extends `genshin-ts/tsconfig/base.json`），不建 `node_modules`；同一输入重复 build 内容不变（`written=[]`）。
- **运行期链接**：`apply` 在 compile/inject 前建 `<out>/node_modules/genshin-ts`（Windows 为 junction）。`--dry-run` 不建；`--host` 指向不存在目录时返回 warning（`宿主根目录不存在或不是目录…`）且不建链接，随后在 `host.built` 前置断言 fail-closed（`status=failed`，exit 1），不崩溃。已有链接指向旧宿主时会先 unlink 再重建。
- **独立验收证据（新临时图 1073741850「GSTS三件套验收」）**：
  - `maps:create` → `maps:init --write`（显式 `--template/--system-donor`，否则 cwd 下找不到 `resources/`）；
  - `forge qianxing build <game-dir> --host E:/h/genshin-ts`；`assets:node-graphs create --graph-id 1073741825 --write`；
  - `apply --dry-run`：0 个 `apply-*`、无 `node_modules`；
  - `apply --host E:/h/genshin-ts`：5 步 ok / 1 skip；`dist/src/game.gia` 366B；IR `game.json` 541B、数组长度 1；`assets:node-graphs read --json` → `nodeCount=2`；
  - `maps:resync --map-id 1073741850` 后 Save/Temp sha 同为 `9835ec97aad0…`。
- **判据/排查顺序**：IR 为 `[]` 先查三件套；`.gia` 缺失先查 esbuild 完整性（9.1）；链接存在但编译报 module not found，检查链接目标是否指向当前宿主（`ls -l <out>/node_modules`）。

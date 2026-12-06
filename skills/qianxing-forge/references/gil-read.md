# 读真实图与精准改图（gil-read）

> 来源：宿主技能 `gil-node-graph-reading` 与 `gil-node-graph-editing`（含 `references/patterns.md`、`wire-rules.md`）@ 93957ae5；
> 套件侧：`qianxing/tools/vendor/` 有 2 个零依赖只读工具（qax-diff / qax-scan），其余读图/改图工具在宿主 `<hostRoot>/tools/*.ts`，经 `qianxing/adapters/host-tools.mjs` 解析（vendor → hostRoot，缺失报 HOST_TOOL_MISSING）；
> 套件只提供 `plan/apply` 的只读校验与蓝图侧结构校验。

## 何时用

- 「看/读/查/追踪这个节点图的逻辑」「这个图是怎么写的」「帮我理解这个地图的玩法逻辑」。
- 核对代码生成的 `.gia` 与真实图写法是否一致；编译注入后的读图自检。
- 「改/优化/新增/删除节点」「加分支/连线/节点/出引脚」「清理旧逻辑」——真实图精准编辑。

## 输入

1. 真实 `.gil`（主图 + 复合 impl 图）或 `.gia`（素材/编译产物）路径。
2. 目标图名/id；地图所有权（写前跑宿主 `scripts/assert-map-owner.mjs --map-id <id>`）。
3. 写回授权：快照、备份目录、证据目录（`~/genshin-ts-evidence/<实验>/`）。

## 工具链（宿主 `<hostRoot>/tools/`，只读优先）

| 工具 | 用途 | 常用参数 |
| --- | --- | --- |
| `list-gil-node-graphs.ts` | 全景：主图列表 + 大小 | `<map.gil\|file.gia>` |
| `explain-gil-node-graph.ts` | 人读式解读：事件入口/控制流树/参数来源/复合内部 | `--graph <名\|id\|auto>` `--composite <名>` `--depth N` |
| `parse-gil-node-graph.ts` | 底层结构（变量/inputs/value/boundary） | `--graph` `--composite` `--json` `--list` |
| `trace-gil-dataflow.ts` | 某节点输入来源 | `--node <id>` `--all-inputs` |
| `scan-gil-signals.ts` | 信号全景（主图 + impl） | `--signal <名>` `--json` |
| `scan-gil-var-pins.ts` | 变量名 pin 完整性（交付候选前必跑） | `<map.gil> [--graph <id>]` |
| `check-gil-composite-refs.ts` | 复合引用完整性（注入后必跑） | `<map.gil> --incoming <本次.gia>` |
| `diff-gil-files.ts` | 文件级全量 diff | `<before> <after> [--detail <gid>]` |
| `decode-gia.ts` | 编译产物 `.gia` 快速解码（多主图会漏图） | `<file.gia>` |
| `assets:node-graphs read/patch` | 单图/单节点原始 pin 值；记录级局部替换 | `--gil --graph [--node]` |
| `assets:node-graphs layout --check` | 布局 lint（10 类违规） | `--gil --graph` |

运行：`npx tsx <hostRoot>/tools/<工具>.ts ...`；`gsts` 子命令优先 `node <hostRoot>/bin/gsts.mjs <子命令>`。

## 套件命令（只做计划与校验）

```bash
node bin/forge.mjs qianxing plan <game-dir> --write     # 挂载阶段只读检查
node bin/forge.mjs qianxing validate <game-dir> --gate
```

读/改真实图本身没有套件命令：全部走宿主工具（见上表）。

## 读图 playbook（按顺序，需要才深入）

1. **全景**：`list-gil-node-graphs` + `parse --list`（主图与复合 impl 是两个容器路径：root10.1.1 / root10.4.1）。
   复合目录出现同名多版本（`(1)` 后缀）时游戏会校验全部条目——零引用错误副本照样拒载。
2. **信号全景**：`scan-gil-signals`；信号藏在复合 impl 里也会被扫到。
3. **主图事件树**：`explain --graph <名>`；输出过长时只 grep 控制流行，或 `assets:node-graphs read --node <n>` 定点。
4. **追复合**：`explain --composite <名>` / `--depth N`；impl 图不能 `parse --graph <implId>` 直读（会报未找到）。
5. **数据流定点**：`trace-gil-dataflow --node <id> --all-inputs`；参数值来源在这里。
6. **语义验证**：变量名 pin 非空、图变量默认值、未连线条件的默认分支、写而不读的死代码。

## explain 词汇（逐符号）

```text
事件: n=1 When Entity Is Created        ← 事件入口（节点号 + 节点名）
  Branch[0] → n=4 Set Node Graph Variable [变量="pivot"]
    true → n=35 ...                     ← Double Branch 分支
    false → n=37 ... [条件: n=36 Equal.Bol]
  [信号="cube_turn"]                    ← 系统信号节点的信号名
  ← 接口 pivot                          ← 复合 impl 内输入来自外部接口
  ← n=10 复合:监听信号.伤害值            ← 数据来自节点输出
  ← 字面量 X / ← 未连线
```

- `[变量=...]` 注解缺失 = 变量名 pin 缺失，是交付硬伤（explain/layout 不报错，只有逐节点核 pin 才看得到）。
- 客户端图的「孤立执行链」是正常入口（节点图开始）；服务端孤立链才需警惕。
- 客户端图节点名不可信：`type != 20000` 时用 `generic_id` 查客户端元数据映射真名再读。

## 改图安全流程（固定七步）

```text
0. 动源图前先导出：parse --json 落盘（复制源 + 对比基准）
1. 快照：cp 真实 .gil → 证据目录 + sha256sum
2. 候选：patch --output <cand.gil>（或分步脚本），不碰真实文件
3. 回读：read/parse 验证候选；compare/diff 只出现预期改动
4. 写回前：sha256sum 真实文件 == 步骤 1 记录（变了就停下问）
5. 写回：cp 候选 → 真实 .gil（自动备份 .gsts/backups/<map>.<ts>.bak）
6. 复读：写回后再 read 一遍真实文件
7. 报告：备份路径 + 改动摘要 + 游戏核验点
```

## patch ops 速查（记录级局部替换）

```text
node <idx> pos <x> <y>                    设坐标
node <idx> param <shell> <typed>          Int:1 Flt:1.5 Str:abc Bol:true Vec:1,2,3 Gid:1 Cfg:1 EnumItem:1101
node <idx> link <shell> <src-idx>         数据连线（对已有 value 无 connects 的 Fixed pin 是静默 no-op）
node <idx> unlink <shell>                 断数据线
node <idx> flow <shell> <dst-idx>         控制流连线
node <idx> flow-rm <shell> <target>       断控制流线
node-add <generic-id> [<concrete-id>] <x> <y>
node-copy <src-idx> <x> <y> / node-del <idx> / graph-clear
node-copy-from <src-gid> <idx1,...> <x> <y>（配 --src-gil）
graph-var-add <name> <type>（仅 Str 闭合）
composite <def-id> rename|category|param ...
def-clean <def-id...> [--force] [--dry-run]
```

铁律：删节点前先 `flow-rm` 断源侧连线；`param` 设值会清 connects；节点索引会变；`def-clean` 前先建跨 gia 全量引用图。

## 验收断言（读图自检，逐项勾对）

1. `check-gil-composite-refs <map.gil> --incoming <本次.gia>`：0 悬空 + 无「残留引用被覆盖」。
2. `parse --list`：复合目录无多版本残留（`(1)` 后缀/旧 def）。
3. `scan-gil-var-pins`：0 违规（变量名 pin 完整）。
4. `assets:node-graphs nodes --gil <map>`：`gameNodeCount <= 2000`。
5. `layout --check`：0 违规。
6. `explain` 逐条与设计对账；改动复合调用点后逐个宿主确认 `OutFlow[cpi] → 下游 InFlow` 边存在。

## 宿主不可用时怎么办

- **全部读图/改图能力都是 host-only**：需要宿主 `tools/*.ts` 与 `gsts` CLI。
- 套件本地只能做：蓝图结构校验、`plan` 的挂载/预算检查（`GRAPH_HOST_REQUIRED` / `GRAPH_NOT_FOUND`）、
  以及把「要读什么/要改什么」写成可执行清单。
- 缺宿主时报告：无 `qianxing/tools`；请提供 `<hostRoot>` 并跑 `forge qianxing host detect`。

## 已知限制

- 未闭合 wire 规则一律 fail closed（不猜字节）；遇到先让用户做编辑器最小变化。
- `check-gil-composite-refs --incoming` 有已知误报（信号定义单元、旧 def 段、多 gia 视角），报错先人工核对。
- 只读工具会归一化差异：显示一致 ≠ 字节一致 ≠ 游戏接受；拒载时走原始字节对照。
- `.gia` 核不了节点身份（节点编码成常量三元组）；注入前读 IR json，注入后读 `parse --json` 的 `api` 字段。

## 来源

- 宿主：`gil-node-graph-reading/SKILL.md`（工具链、Step 0–6、词汇表、陷阱）、
  `gil-node-graph-editing/SKILL.md`（黄金原则、patch ops、安全流程、wire 规则、未闭合清单）@ 93957ae5。
- 套件：`qianxing/plan.mjs`（挂载阶段）、`docs/QIANXING-ASSEMBLY.md` §3、`qianxing/knowledge/nodes.json`。

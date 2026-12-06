# 差分取证（diff）

> 来源：宿主技能 `diff-capture-cli-builder`（含 `references/unit-status-cli-example.md`）与 `qax-diff` 工具 @ 93957ae5；
> 套件侧：`qianxing/shapefit/import.mjs` 仍动态 import 宿主 `tools/qax-diff.mjs`（已知缺口，见下）；
> `docs/QIANXING-ASSEMBLY.md`（证据分层）、`experience/evidence/` 目录约定。

## 何时用

- 要把「编辑器差分 + IPC 抓包」学到的真实 wire 变成/扩展 `gsts assets:*` CLI。
- 要证明一次写回/注入「只改了预期字段，其余逐字节不变」。
- 未知编码、游戏拒载无日志、结构回读一致但行为不对，需要原始字节对照。

## 输入

1. before/after 两份 `.gil`（用户保存前后的相邻快照）。
2. 实验目录（证据、快照、PROGRESS）。
3. 需要时：IPC 抓包（RawCap）与 type1017 帧目录。

## 核心原则（吸收自 diff-capture-cli-builder）

1. **一次抓包 = 多次差分**：type1017/IPC 帧流相邻帧就是最小差分，不需要每步保存一次 GIL。
2. **GIL 是落盘真值，IPC 是目录/定义/结构通道**：写回 CLI 以 GIL root 结构为准；IPC 用于对照、命名与发现规律。
3. **框架先行**：一类资产的 root 骨架已由真实差分确认后，先实现「创建/列出/添加」，未知 ID 用最小骨架。
4. **donor 按需补充**：已知 ID 用真实字节；未知 ID 出问题再做最小编辑器操作 + 差分提取 donor。
5. **安全写回**：默认 `--output` 候选，独立回读；`--write` 才写真实地图（自动备份 + Temp 同步）。
6. **证据分层**：候选回读=结构层；编辑器真值对拍=结构/默认参数层；游戏核验=行为层。

## 套件命令

本套件不提供差分命令（全部 host-only）；本地只做证据整理与结果复核：

```bash
node bin/forge.mjs qianxing validate <game-dir> --gate
node scripts/check.mjs
```

## 标准工作流

### 0. 前置判断

- 是否已有同类资产 CLI：查 `src/cli/assets_*.ts` 与命令族表。
- 是否已有真实 GIL 样本/Authority：先查 `docs/game-engine-knowledge/` 对应专题。

### 1. 启动差分（+ 抓包）

```bash
# 只差分（保存 before + sha）
python3 <hostRoot>/.agents/skills/editor-incremental-gia-investigator/scripts/quickstart_diff.py [实验名]
# 差分 + IPC 抓包（打印 READY 后让用户做最小操作并保存）
python3 <hostRoot>/.agents/skills/beyond-semantic-resource-reverse/scripts/quickstart_diff_ipc.py [实验名]
python3 <hostRoot>/.agents/skills/beyond-semantic-resource-reverse/scripts/quickstart_diff_ipc.py --finish <实验名>
```

### 2. 读证据

```bash
# GIL 差分（落盘真值）
python3 <hostRoot>/.agents/skills/editor-incremental-gia-investigator/scripts/gil-quick-diff.py <before.gil> <after.gil> --capture-dir <实验>/raw --snap <语义名>
# 文件级全量 diff（Node 工具，记录级逐字节）
npx tsx <hostRoot>/tools/diff-gil-files.ts <before.gil> <after.gil> [--detail <graphId>]
# 单图节点级 diff
npx tsx <hostRoot>/tools/compare-gil-node-graph.ts <before.gil> <after.gil> <graphId>
```

判读：期望 = 预期改动 + 其余记录逐字节相同；同 id 双记录（def+impl）必须按记录序号分开。

### 3. 定 CLI 范围

先做最小可用：`list`（只读回资产）+ `create`（按真实 root 骨架新增）+ 按需 `add-effect/update/delete`。
不要一开始追求任意参数编辑。

### 4. 实现（数据表 + 模块）

- 模块：`src/cli/assets_<name>.ts`；数据表：`src/cli/<name>_data.ts`；在 `gsts.ts` 注册命令。
- 写回模式：`--output` / `--write` + sha256 门禁 + `.gsts/backups` + `syncGilToTemp`。
- 用 wire helpers（`parseWireMessage` / `emitWireMessage`），不手拼字节；真实 donor 作模板，只替换 ID/名称/子项。
- 文件头与数据表注释写清：结构路径、donor 策略、安全边界、如何补 donor。

### 5. 核验

```bash
npx tsx <hostRoot>/src/cli/gsts.ts assets:<name> list --gil <真值.gil> --json
npx tsx <hostRoot>/src/cli/gsts.ts assets:<name> create --gil <before.gil> --id <新ID> --output <cand.gil>
```

与编辑器真值对拍：让用户创建同参数样本 → CLI 生成候选 → 对比目标记录字节；结构一致 = 框架通过，donor 差异记「待补」。

## qax-diff（零依赖 .gil 差分器）

- 宿主 `tools/qax-diff.mjs` 只 import `node:crypto/fs/path/url/process`，可原样搬（vendor 候选）。
- 输出 root/记录级 CHANGED/ADDED/REMOVED 与 sha；适合在无宿主 `tsx` 环境里做快速证据。
- **2026-12-06 已修复**：`qianxing/shapefit/import.mjs` 改走 `resolveHostTool('qax-diff.mjs')`（vendor 优先 → hostRoot/tools → HOST_TOOL_MISSING），
  宿主缺失时给出明确错误码而不是跳过；`qax-diff.mjs` 已 vendor 到 `qianxing/tools/vendor/`（MIT，宿主 93957ae5）。

## 证据目录与快照纪律

```text
<实验>/
  before/            不可变快照（物理复制 + SHA-256）
  raw/               抓包/帧目录
  PROGRESS.md        样本路径/hash、roots 变化、新增记录结构、未闭合项
```

- 快照一旦落盘不再覆盖；每轮新实验用新目录（不覆盖旧候选）。
- 报告写清「本次证据覆盖了哪些对象/窗口/记录」；没覆盖的显式标未验。
- 同一结论至少两条独立证据（如 GIL diff + 帧值/日志），单条结构观察不升级为规则。

## 验收断言

- diff 输出 = 预期改动集合；无关记录逐字节相同。
- 候选回读（`inspect`/`export`）与编辑器真值对拍一致。
- 写回前源 SHA 与锁定值一致；写后 Save/Temp 同 SHA。
- 报告分「结构 / 编辑器 / 游戏」三层，不把结构通过写成游戏通过。

## 宿主不可用时怎么办

| 本地可做 | 必须宿主 |
| --- | --- |
| 已有快照的文本级对比、证据目录整理、方法论复核 | `quickstart_diff*`、`gil-quick-diff.py`、`diff-gil-files.ts`、`qax-diff.mjs`、RawCap 抓包 |

- 无宿主的 `tsx` 时，`qax-diff.mjs` 是唯一的零依赖差分候选（需 vendor，见缺口）。
- 缺宿主时报「差分工具不可用」，不要凭结构印象断言「只改了一处」。

## 已知限制

- IPC 抓包是 Windows/RawCap 路径；Linux/Wine 口径已作废。
- type1017 帧语义需要帧级差分脚本，不是逐字节等价于 GIL。
- 差分为零不代表行为正确：编辑器/游戏可能还有内存态与版本漂移。

## 来源

- 宿主：`diff-capture-cli-builder/SKILL.md`（核心原则、五步工作流、核验、迭代补 donor）@ 93957ae5。
- 工具：`tools/qax-diff.mjs`、`tools/diff-gil-files.ts`、`compare-gil-node-graph.ts` @ 93957ae5。
- 套件：`qianxing/shapefit/import.mjs`（绝对路径缺口）、`experience/evidence/` 目录约定。

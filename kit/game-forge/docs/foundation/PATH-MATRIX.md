# 千星 UI 落链 · 路径矩阵（命令级能力，2026-12-07 更正版）

> 为什么有这个文件：P0-05（2026-12-07 只读取证轮）把「GIA CLI 导入不支持」写成了「客户端控件模板创建未实现 / UI 落地主阻断」，而用户在 2026-12-05「lua 会话」里已用**另一条路径**完成客户端容器/图元/控件并真机试玩。本文件按「命令 + 参数 + 目标对象」记录每条路径的真实状态（[ADR-0015](../../project/decisions/ADR-0015-reference-differential.md)），后续报告只能引用这里的行，不得用单路径失败下能力级结论。
> 举证：[`experience/foundation/reference/LUA-SESSION-PATH.md`](../../experience/foundation/reference/LUA-SESSION-PATH.md) · [TETRIS-REFERENCE.md](./TETRIS-REFERENCE.md) · [2026-12-05-shapefit-import/REPORT.md](../../experience/evidence/2026-12-05-shapefit-import/REPORT.md)

## 1. 路径总表

| # | 路径 | 命令面（关键参数） | 2026-12-07 状态 | 证据 | 适用/限制 |
| --- | --- | --- | --- | --- | --- |
| **P1** | GIA → **编辑器 GUI 导入** | 编辑器拖入 `.gia` → 保存 → 模板控件里看到图元 | ✅ **可用**（用户确认；八判据 8/8 PASS） | `experience/evidence/2026-12-05-shapefit-import/REPORT.md`（before/after .gil 入库） | 真机/编辑器交付件；需人工一步；实例要拖进布局才可见 |
| **P2** | shapefit → **直写 `.gil`**（模板+实例） | `node qianxing/shapefit/import.mjs --gia <g> --gil <m> --container <id> --write` | ✅ **可用**（不经 sim:import） | 2026-12-05 lua 会话；`test/shapefit-import.test.js` 4/4；401 控件模板/实例 deepEqual | 追加非幂等；>256 上限未验；实例需在布局内才渲染 |
| **P3** | **CLI 装配**（容器/控件/脚本） | `assets:ui container discover` → `… container instantiate … --layout <id> --write` → `assets:ui create --on container:<instance node>` → `assets:scripts register/update --write` → `assets:scripts mount --host <容器节点>` | ✅ **可用**（真机试玩：图元 显隐/移动/反弹/全屏 H/8/旋转/缩放/置顶/置底/重建；按钮/标签十行全出现） | `qianxing/shapefit/examples/runtime-test/README.md`；lua 会话 tool calls 与 writePerformed=true | 追加目标是**实例节点**（有 f503 成员表）或模板节点；对「新建裸 client-container 节点」直接追加会报 f503 缺失 |
| **P4** | GIA → **CLI 导入**（`sim:import --apply`） | `gsts sim:import --gia … --gil … --apply` | ❌ **CLIENT 模板创建未实现**：CLI 只读分析对**我们**的包 62/62 UNSUPPORTED、对 **tetris 官方整合包** 12 nodes/20 scripts 同样全 UNSUPPORTED | `experience/p0/capability-probes/logs/sim-import-analysis.json`；2026-12-07 对 tetris 包只读复核 | 只能走编辑器 GUI（P1）；**不要把 P4 不可用写成「模板创建不支持」** |
| **P5** | **tetris 部署配方**（2026-12-07 复核） | `assets:ui container instantiate --container <tpl> --layout <id> --system-donor <editor-saved.gil>` → 模板节点 create 原型 → `assets:ui template clone <src> --id <n> --name <n> --top-level` → scripts/mounts/节点图/Temp | 🟡 **待 L2 复刻**（tetris deploy-map.mjs 已上真机；本轮只做了只读复核） | `E:/h/tetris-win11/qxqy/deploy-map.mjs`；[TETRIS-REFERENCE.md](./TETRIS-REFERENCE.md) §5 | 与 P3 互补：P5 用 `--system-donor` 补 ClientUI 87/88 根，避免编辑器丢弃子树 |

## 2. 结论纪律（写进报告前自查）

1. 报「不支持」必须写：命令 + 参数 + 目标对象 + 失败原文；**禁止**从一条命令的 UNSUPPORTED 推到「能力未实现」。
2. 报「支持」必须写：哪条路径 + 证据路径 + 检查日期 + host commit；用户试玩 U 证据与工程 S 证据分开写。
3. 已知可复跑证据必须引用；引用不到就标 unknown，不许用「本轮只读没跑」当能力不存在。
4. P0-05 的 11 项 candidate 是**只读轮的取证状态**，不是能力终态；能力矩阵以 `experience/foundation/FOUNDATION-MATRIX.json`（F7）为准，路径状态以本文件为准。

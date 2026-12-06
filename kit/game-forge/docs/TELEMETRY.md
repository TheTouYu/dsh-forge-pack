# 玩家数据标准（Telemetry）

> 目标：玩家导出的对局数据有统一 schema、分析口径固定、隐私默认安全。
> 配套工具：[templates/game/tools/telemetry-analyze.mjs](../templates/game/tools/telemetry-analyze.mjs)（零依赖 / 无网络 / 中文输出）。
> 相关文档：[LAB_OS.md](LAB_OS.md)（反馈闭环）、[DIFFICULTY.md](DIFFICULTY.md)（用数据校准难度）。

## 1. 原则

- **本地优先**：数据默认只存在玩家设备上，由玩家主动导出；工具只读本地文件。
- **匿名**：不记录设备标识、账号、IP、精确位置，不记录可回溯到个人的信息。
- **不上传**：任何上传都必须玩家显式选择，且只允许局域网内（见 [DEPLOY.md](DEPLOY.md)）；不得默认联网。
- **可缺失**：新字段一律可选；分析工具遇到缺字段 WARN 不崩，旧导出仍可读。
- **可对照**：每局带 `level`、`difficultyVote`、`undo`/`hint` 等玩家视角字段，能把「数据」和「玩家感受」对上。

## 2. 导出 schema（schemaVersion = 1）

文件建议命名 `/sdcard/Download/<app>-数据.json`（复制到电脑后通常叫 `<app>-数据.json`）。

顶层字段：

| 字段 | 类型 | 必选 | 说明 |
| --- | --- | --- | --- |
| `app` | string | 是 | 应用名，与 project/config.json 的 name 一致 |
| `schemaVersion` | number | 是 | 当前为 1；升版本必须向后兼容 |
| `configVersion` | string | 否 | 数值/AI 配置版本，便于 TUNING 对照（见 DIFFICULTY.md） |
| `exportedAt` | string | 是 | ISO 8601 导出时间 |
| `matches` | object[] | 是 | 对局记录，按下文 match schema |
| `stats` | object | 否 | 汇总统计（最高分/总时长等，自由字段，分析工具只做存在性提示） |
| `achievements` | array | 否 | 成就/解锁列表（数量用于感知验收） |
| `aiMemory` | object | 否 | AI 成长/记忆快照（只用于难度与成长验收，不包含搜索细节） |

match 字段：

| 字段 | 类型 | 必选 | 说明 |
| --- | --- | --- | --- |
| `level` | number/string | 是 | 关卡或难度阶；用于分关统计 |
| `result` | `win`/`loss`/`draw` | 是 | 玩家视角结果 |
| `reason` | string | 否 | 结束原因（如 `checkmate` / `timeout` / `quit`） |
| `plies` | number | 是 | 总手数（回合数），必须 > 0 |
| `seconds` | number | 是 | 本局总耗时（秒），用于认真/快速口径 |
| `undo` | number | 否 | 撤销次数（0/缺失=没撤销） |
| `hint` | number | 否 | 提示次数 |
| `difficultyVote` | `tooEasy`/`justRight`/`tooHard` | 否 | 玩家对当关难度的一票 |
| `ts` | string | 否 | 本局开始时间（ISO 8601） |
| `moves` | array | 否 | 复盘用的着手列表；元素 `{side,from,to,notation?,captured?,check?}` |

### 2.1 完整示例

```json
{
  "app": "my-game",
  "schemaVersion": 1,
  "configVersion": "v1.2",
  "exportedAt": "2026-12-03T21:10:00+08:00",
  "matches": [
    {
      "level": 3,
      "result": "win",
      "reason": "checkmate",
      "plies": 42,
      "seconds": 168,
      "undo": 0,
      "hint": 1,
      "difficultyVote": "justRight",
      "ts": "2026-12-03T20:52:11+08:00",
      "moves": [{ "side": "red", "from": [4, 9], "to": [4, 4], "notation": "炮二平五" }]
    },
    {
      "level": 3,
      "result": "loss",
      "reason": "checkmate",
      "plies": 31,
      "seconds": 190,
      "undo": 1,
      "difficultyVote": "tooHard",
      "ts": "2026-12-03T21:01:03+08:00"
    },
    {
      "level": 2,
      "result": "win",
      "plies": 9,
      "seconds": 6,
      "difficultyVote": "tooEasy",
      "ts": "2026-12-03T21:05:40+08:00"
    }
  ],
  "stats": { "totalPlaySeconds": 364 },
  "achievements": ["first-win", "level-3-clear"]
}
```

> 第 3 局的 `seconds/plies` 只有 0.67s/手，会被算作快速局：计入总数、忽略胜负。

## 3. 隐私红线（硬约束）

1. 默认只读本地、匿名、不上传；工具不得发起网络请求。
2. 任何上传前必须由玩家显式选择，且仅限局域网（`lan-server` 只写本地文件）；禁止默认开启。
3. 不记录设备标识（IMEI/MAC/Android ID/IP）、账号、手机号、精确位置。
4. 导出文件只写玩家指定的下载目录（建议 `/sdcard/Download/<app>-数据.json`），不写系统目录。
5. 对外分享/贴 issue 前先脱敏：删掉自定义昵称、对话、任何可识别信息。

## 4. 分析口径

- **认真局**：`seconds * 1000 / plies >= --serious-min-ms`（默认 3000ms/手）。
- **快速局**：低于阈值，通常是刷局/试玩/挂机：**计数但忽略胜负**。
- **胜率**：`胜 / (胜 + 负)`，和棋单列；胜利条件不同（如计分制平局）在 `reason` 里注明。
- **样本量**：任何统计组认真局 < `--min-sample`（默认 30）时只能给方向，不能据此直接改数值。
- **分维度**：按关卡胜率、难度票分布、撤销/提示使用率、复盘长度（`moves`）统计。
- 输出是「建议观察清单」（实验建议），不是自动结论；改参数必须回到 TUNING 流程并记录样本量。

## 5. 工具用法

```bash
node tools/telemetry-analyze.mjs <数据.json> [--serious-min-ms 3000] [--min-sample 30] [--json] [--out report.md]
```

- `--json`：稳定结构（`totals` / `levels` / `votes` / `behavior` / `warnings` / `observations`），便于 CI 与测试。
- `--out`：额外写 Markdown 报告（中文表格 + WARN + 建议观察清单）。
- 退出码：`0` 分析完成（可能含 WARN）；`1` 参数/文件/JSON 错误（中文错误信息）。
- 缺字段容错：缺 `plies`/`seconds` 的局不计入两种口径；非法 `result`/`difficultyVote` 忽略并 WARN。

## 6. 「建议观察清单」怎么用

1. 先看 WARN 与样本量：`认真局 < min-sample` 时只登记观察，不改参。
2. 用「关卡胜率 + 难度票」交叉验证：例如胜率低且偏难票多 → 下一轮优先观察该关，而不是直接削弱 AI。
3. 快速局占比高时先改验收方式（请玩家认真玩 5 局），不要改数值。
4. 观察结论写进 `project/journal/` 或反馈系统（`forge feedback add --tag balance`），下一轮用同口径复测。

## 7. 验收

- `node tools/telemetry-analyze.mjs <导出> --json` 可解析、`--help` 可读、无网络请求。
- 测试：主仓库 `test/tools-telemetry.test.js`（认真/快速混合、小样本、缺字段、坏 JSON、--json 结构）。

## 8. 真实数据 → 缺陷复盘（六步，v0.7）

> 来源：象棋 v1.7 玩家上传的对局（含 `moves`）直接定位 **L10 根着法排序 P0** 与 **L9 长将送负 P1**（F-20261205-01/02；R-20261205-02）。数据不是用来「看看胜率」的，是缺陷输入。

前提：导出/上传若声称「可复盘」，**`moves` 必选**（逐手 `side/from/to/notation/captured/check`）。没有 `moves` 的快照只能做统计，不能定位缺陷；下一版先补字段再加功能。

1. **重放**：用游戏自己的规则重放 `moves`，核对结果/`reason` 是否与对局记录一致；不一致先记为规则或记录问题，不急着改 AI。
2. **最小复现**：截取缺陷着法前后的最小局面（局面 JSON/FEN + 一步坏着），写成固定回归用例；能一步复现就不要用整局。
3. **回归用例**：先红（修复前必失败）→ 修复 → 绿；用例进 `npm test`，不是一次性脚本，防止同类回归。
4. **基线**：aibench 固定局面确认「修 bug 未顺带改棋力」；同分并列局面单独记录（口径见 [DIFFICULTY.md](DIFFICULTY.md) §10）；修 bug 不 bump `configVersion`。
5. **校准**：calibrate 相邻阶矩阵 + playoff 自对弈确认阶梯未反转；只修缺陷不调参时数字应基本不变，变了要解释。
6. **发布记录**：`docs/TUNING.md` 记 根因 / 修复 / 验证命令与结果 / 发布版本 / 回滚目标；玩家可感知结论用一句话写清，**不贴原始 JSON**。

真实案例（照抄结构，不抄业务）：

- **L10 根着法排序 P0**：`noise=0 → exactRoot=false`，根着法 fail-low 返回上界 + 旧排序用 move 编码破并列 → 上界着法被顶到 PV 前并逐层污染，玩家 23 手被将死。修复：根着法仅按 `score` 降序稳定排序（并列保留上一深度顺序）。验证：同 nodeLimit 选「马2进3」与 `exactRoot=true` 最优一致。
- **L9 长将送负 P1**：搜索重复检测一律按和棋 0，未按规则判长将方负。修复：路径记录逐手将军标记，重复命中按 `rules.detectDraw` 同语义（单方全将军 → 该方负）。实测该着修前 0（送和）→ 修后 -99/-200（不再主动循环）。
- 修复后：`npm test` 199/199、aibench move 变化 0/32（2 个同分并列）、calibrate PASS 42s（L9→L10 未反转）、playoff PASS 72.5%；重放玩家 L10 两局不再复现旧坏着。
- **禁止**：把玩家原始 JSON / 完整棋谱贴进 issue、群聊或公开报告；汇报只给聚合结论 + 可复现路径（脱敏见 §3）。

## 9. 局域网匿名数据通道（opt-in，v0.7）

> 来源：象棋 `POST /api/feedback` 匿名快照 + `feedback-report` 成为数据闭环入口（R-20261204-04/05），而旧 DEPLOY 文档写「无上传」——工具与文档冲突，v0.7 统一为「默认只读，opt-in 可回传」。

- **两种模式**：只读静态（默认，无写接口）与 opt-in 匿名回传（部署方显式开启）。语义与安全边界见 [DEPLOY.md](DEPLOY.md) §6。
- **通道**：`/api/feedback` POST 把匿名快照追加到本地 JSONL（`{receivedAt, payload}` 每行一条）；GET/静态资源仍只读；`/__health` 增加 `feedbackCount` 便于核对；默认关闭。
- **限制**：单条 ≤512KB；校验 `app`/`schemaVersion`/`exportedAt`/`matches`；坏 JSON → 400、超大 → 413、未启用 → 405；只写本地，不转发公网。
- **玩家侧**：游戏里必须有「上传对局数据」按钮/开关 + 一句披露（上传什么、给谁、仅局域网、可关闭）；**不得自动上传**，不得在后台扫描存档。
- **部署侧**：JSONL 进 `.gitignore`；不记录设备标识/IP/账号；日志只留启动信息；回传开关写进发布记录。
- **汇总**：`templates/game/tools/feedback-report.mjs` 读 JSONL → 分关胜率 / 难度票 / 认真局 / 样本告警 / `moves` 可用性；`--json` 可进 CI，`--out` 写 Markdown。
- **闭环**：汇总结论进 `project/`（journal/retro/feedback），不要只贴终端输出；玩家可感知的问题回填 feedback 并关联任务（见 [LAB_OS.md](LAB_OS.md) §5.7）。

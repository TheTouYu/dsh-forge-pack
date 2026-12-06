# 难度校准与 AI 回归（DIFFICULTY）

> 目标：难度阶/强度不再靠手写数字和感觉，而是用「相邻阶自对弈矩阵 + 固定局面回归基线 + 样本量规则」门禁。
> 模板：[calibrate.mjs](../templates/game/tools/calibrate.mjs)、[aibench.mjs](../templates/game/tools/aibench.mjs)、示例适配器 [ai.adapter.mjs](../templates/game/tools/ai.adapter.mjs)。
> 零依赖、无网络、`--help`/`--json`、中文错误；模板自带玩具适配器，`--self-test` 不依赖任何游戏仓库。

## 1. 纯适配器驱动

工具本身不 import 任何游戏代码，只读 `--adapter`（默认 `tools/ai.adapter.mjs`）的 `export default`。
接入新游戏 = 写一个适配器文件，规则/AI 全部由游戏实现，工具只做编排与门禁。

### 1.1 calibrate 适配器接口（必需）

~~~js
export default {
  levels(),                          // → [{ id, label? }]；id 用于 --levels/相邻阶
  initial(),                         // → 先手方行动的状态（每次调用必须返回新对象）
  apply(state, move),                // → 新状态；必须切换行动方且改变 key()
  status(state),                     // → "red"|"black"|"draw"|null（"first"/"second" 同名别名）
  engine(level, { timeMs, seed }),   // → { move(state) }；每次落子都会用新 seed 调用一次
  key(state),                        // → 状态指纹（用于防死循环/验证落子生效）
  params(level),                     // → { timeMs }；未显式传 --time-ms 时作为每步预算
}
~~~

- `status` 返回 `red` = 先手胜、`black` = 后手胜；`null` = 未结束；`draw` = 和棋。
- 引擎必须尊重 `timeMs`（真实游戏用限时搜索）；`seed` 决定确定性，同 seed 同结果。
- 适配器可额外实现 `positions()` 供 aibench 使用（见 1.2）。

### 1.2 aibench 适配器扩展（在 1.1 基础上）

~~~js
positions(),                         // → [{ id, state }]；固定局面集（开局/中局/残局/杀法）
engine(level, { timeMs, seed }),     // 与 calibrate 相同；额外可返回 stats()
// stats() → { depth?, score?, nodes? }：上一次搜索的深度/评分/节点数（用于回归门禁）
~~~

## 2. calibrate：相邻阶自对弈矩阵

~~~bash
node tools/calibrate.mjs --levels 3,4 --games 6 --time-ms 120 --min-winrate 0.55 --json
node tools/calibrate.mjs --self-test        # 内置玩具适配器自检，CI 可用
~~~

- 每对相邻阶（弱, 强）轮流先后手各 `--games` 局；和棋不计入胜率分母。
- 判定：决出胜负 < `--min-decisive`（默认 4）→ **WARN（小样本只作方向）**；
  强阶胜率 < 50% → **FAIL（顺序反转）**；< `--min-winrate`（默认 0.55）→ **WARN（未达目标带）**；否则 PASS。
- 输出：矩阵行（强胜/弱胜/和/胜率/平均手数/判定）+ 汇总；`--json` 结构稳定（`pairs[]` / `summary`）。
- 退出码：0 = 无 FAIL（WARN 不阻塞）；1 = 有 FAIL 或适配器/参数错误。

## 3. aibench：固定局面回归基线

~~~bash
node tools/aibench.mjs --update        # 重建 project/metrics/aibench.json 基线
node tools/aibench.mjs                 # 对比基线（无基线时自动生成并提示）
node tools/aibench.mjs --allow-change  # 引擎升级：move 变化降级 WARN，人工确认后再 --update
node tools/aibench.mjs --self-test     # 内置玩具适配器自检，不写文件
~~~

- 记录每个局面的 `move / depth / score / nodes / timeMs`；固定 seed、确定性搜索。
- 门禁：**move 变化 → FAIL**（`--allow-change` 降级 WARN）；**depth 相对基线下降 >20% → WARN**；
  基线缺局面 / 当前缺基线局面 → WARN 并提示 `--update`；score 变化仅记录（平均 Δ 写入报告）。
- 退出码：0 = 无 FAIL；1 = 有 move 变化或适配器/参数错误。

## 4. 目标胜率带与 bot 玩家模型

| 阶梯 | 目标强阶胜率 | 说明 |
| --- | --- | --- |
| 低阶（教学/前 1/3） | 0.60 ~ 0.85 | 明确能赢，建立正反馈；>0.9 偏易 |
| 中阶（主力/中 1/3） | 0.55 ~ 0.70 | 有来有回，输赢可控 |
| 高阶（挑战/后 1/3） | 0.50 ~ 0.60 | 明显吃力但非不可能；<0.5 = 顺序反转 |

三档 bot 玩家模型（校准前先声明按哪档验收）：
1. **新手模型**：会走合法着法、不防守、平均 2~4s/手；
2. **普通模型**：会吃子/防守、平均 4~6s/手；
3. **高手模型**：会做小计划、平均 6s+/手。

同一条胜率带对不同 bot 模型应给出不同结论；报告里必须写明用的是哪档。模板矩阵只做「相邻阶顺序」门禁，
绝对强度用 aibench + 真人/模型样本佐证。

## 5. 样本量规则

- 每对局数默认 6（模板/PR 冒烟），发布前建议 ≥20；决出胜负 <4 局时只 WARN。
- `--self-test` 默认每对 30 局（内置玩具适配器），只证明工具可用，不代表真实强度。
- 胜率对比的结论必须带样本量（`n=`），`n < 30` 只能写「方向性证据」。
- 计时类测试与 bench/快照 **串行执行**：`npm test` 与 calibrate/aibench/snapshot 并行会因 CPU 争抢抖动；
  验收时一个个跑，数字才可比较。

## 6. 新旧引擎 A/B 自对弈（--baseline 目录约定）

~~~text
tools/
  ai.adapter.mjs                 # 当前引擎
  baselines/
    v1.2.0/
      ai.adapter.mjs             # 旧引擎：同 state 格式、同 levels() id，只替换 engine()
~~~

~~~bash
node tools/calibrate.mjs --levels 5,6 --games 8 --baseline tools/baselines/v1.2.0 --json
~~~

- 规则用**当前适配器**（`initial/apply/status/key`），基线只提供 `engine()`；两边 state 格式必须一致。
- 判定：当前胜率 < 40% → FAIL（明显回归）；< 50% → WARN（未占优）；决出胜负 < `--min-decisive` → WARN。
- 默认 6 局小样本，发布前加 `--games 20`；A/B 结论仍要注明样本量。

## 7. configVersion 与 TUNING 纪律

- 游戏内维护 `src/ai/levels.js`（或等价）为唯一调参源，并声明 `CONFIG_VERSION`；每次参数变更必须升版本。
- 在游戏仓库 `docs/TUNING.md` 追加一行：日期 · configVersion · 等级 · 参数变更 · 反馈样本 · 改前→改后胜率 · 发布版本。
- 发布门禁（缺一不可）：`npm test` 全绿、`node tools/calibrate.mjs`（无 FAIL）、`node tools/aibench.mjs`（无 FAIL）、
  `node tools/telemetry-analyze.mjs <玩家导出> --json` 看过 WARN。
- 玩家数据口径见 [TELEMETRY.md](TELEMETRY.md)：`difficultyVote` 与关卡胜率一起看，不要单看胜率调参。

## 8. 模板自检与接入步骤

模板 `templates/game/tools/` 自带 `toy-adapter.mjs`（取数游戏）与示例 `ai.adapter.mjs`：

~~~bash
node tools/calibrate.mjs --self-test      # 期望：3 对 PASS，无 FAIL
node tools/aibench.mjs --self-test        # 期望：8 局面两遍一致 PASS
~~~

接入真实游戏：
1. 复制 `templates/game/tools/` 到游戏仓库；
2. 用你的规则/引擎替换 `tools/ai.adapter.mjs`（保留接口；`positions()` 换成你的固定局面集）；
3. `node tools/calibrate.mjs` 跑矩阵，写 `docs/TUNING.md`；
4. `node tools/aibench.mjs --update` 建基线，之后每次引擎改动前先对比；
5. 把 `calibrate`/`aibench` 加进 `package.json` scripts 与发布门禁。

## 9. 验收

- `--help` 可读、`--json` 可解析、无网络调用、零新增依赖；
- 测试：主仓库 `test/tools-calibrate.test.js`（矩阵 PASS/WARN/FAIL、A/B、基线更新与回归、缺适配器中文报错）。

## 10. AI 缺陷复盘与根搜索稳定性（v0.7）

> 来源：象棋 v1.7 两个真实缺陷——L10 根着法排序（玩家 23 手被将死）与 L9 长将送负（R-20261205-02；F-20261205-01/02）。二者都是**引擎缺陷**，不是调参问题，`configVersion` 保持 4。

### 10.1 根着法稳定排序（硬规则）

- 根节点只按 `score` 降序**稳定排序**；并列时保留上一深度的着法顺序。
- **禁止**用 move 编码、着法生成顺序或插入顺序做 tie-break：`exactRoot=false` 时根着法 fail-low 会返回上界，大量着法并列在根 alpha；编码 tie-break 会把上界着法顶到 PV 前，逐层污染搜索结果。
- 改动根搜索/排序 → 必跑 aibench + 同分并列回归矩阵；用「同 nodeLimit 选着」与 `exactRoot=true` 最优着对比一致性（至少开局/中局/残局各 1 个局面）。

### 10.2 同分并列记录

- aibench 报告必须写明「move 变化数 / 其中同分并列数」（如 2/32 同分）；同分并列**可以接受**，但要记录并列集合。
- 修复根排序后若出现同分并列变化，先确认「换的是同分着」再判断是否回归；不得把同分变化解释成「棋力提升」。
- 同分并列的阈值/口径写进 TUNING.md；不同 nodeLimit/timeMs 下的同分集合要分开记录。

### 10.3 aibench 冷却后重建

- 只允许**计时字段**（timeMs / 节点速率）变化时重建基线（`--update`）；`move / depth / score / nodes` 必须不变，否则按回归处理。
- 重建原因、旧基线版本、重建前后差异写进发布记录；冷却（串行单跑、空闲机器）后重跑仍抖动，才允许调整计时基准。
- 计时类测试与 bench/快照 **串行执行**（§5 已要求），aibench 重建也遵守。

### 10.4 修 bug 与调参分开记录

- 修 bug：不 bump `configVersion`；提交信息写 `fix(ai)`；回归用例进 `npm test`。
- 调参：必须 bump `configVersion`，并在 TUNING.md 记 参数变更 / 玩家反馈样本 / 改前→改后胜率 / 发布版本。
- 一次提交只做一类；混在一起无法归因胜率变化，也无法决定回滚哪一层。

### 10.5 发布门禁补充（有玩家数据缺陷时）

修缺陷 → 回归用例（先红后绿）→ aibench → calibrate → playoff → **重放玩家对局确认不复现** → 才允许发布。样本 <30 只写方向，不据此宣称「难度曲线已修好」。数据口径见 [TELEMETRY.md](TELEMETRY.md) §8。

# 会成长的对手：人格、评分带、受限成长与分层视图

> 用途：把"AI/对手会成长"做成可复用模式，而不是把状态和文案塞满场景。
> 感知侧（呈现/公平/截图）见 [player-perception.md](player-perception.md)。
> 证据：v1.1 棋士人格 + 受限成长落地后，玩家仍觉得"自评 5-6 阶却冲到第 8 阶"；v1.3 要求"选关页一眼看到 AI 成长到什么程度"。

## 1. 问题

- 成长状态散落在场景与渲染里：改一句文案要改场景，视图与逻辑耦合；
- 没有硬边界：手风/复盘成长叠加后越阶，梯子失真，玩家觉得"被让棋/被阴"；
- 不可复现：视图或 AI 里用了 Date.now()/Math.random()，同 seed 结果不同，无法回归；
- 不披露、不可关：玩家不知道对手在学习，也不知道上限；
- 成长只在深层收藏页可见，选择对手时看不到，"会成长"卖点失效。

## 2. 模式（五个组成）

| 组成 | 内容 | 硬性要求 |
| --- | --- | --- |
| 人格 persona | 名号/风格/棋训（或等价身份信息） | 纯数据；只影响显示与风格倾向 |
| 评分带 band | 每阶 [lo, hi]，全程递增 | hi < 下一阶 lo，任何状态不得越界 |
| 每日手风 dailyForm | 当日状态浮动（时间/失误/噪声） | 由 dayKey 确定性生成，可复现 |
| 受限成长 learn | 复盘玩家赢法/记坏着/换谱/杀型防守 | 每局最多学 1 条；有 rate/cap/decay；低阶不学 |
| 披露/可关 | 一句披露 + 设置开关 | 关闭后行为固定、与基线一致 |

## 3. 成长规则（硬边界）

- 生效顺序：基础评分 → 每日手风 → 复盘成长 → **夹进本阶 band** → 断言 < 下一阶 lo。
- 学习内容只限"玩家可感知"的几类：换开局谱、避开被惩罚的坏着、加强被杀型的防守；不做对局内动态放水/加难。
- 每局学习 ≤1 条；低阶（新手保护段）不学习；连续 N 局未触发则衰减；成长有累计 cap。
- 关闭开关后不写成长、不应用手风，行为与无 persona 基线完全一致。
- 设置页/选关页给一句披露：从第几阶起会复盘、上限是什么、哪里可关。

## 4. 三层分层与依赖方向

```
数据模块 data/        levels 配置、progress/AI 记忆的只读快照、persona profile
   │  只被上层读；不得 import 场景/渲染
   ▼
纯 view-model view/   buildXxxView(data) → 普通对象；无 IO/DOM/Date/Math.random/存档写入
   │  可被测试直接调用；不得 import 场景/渲染/存储
   ▼
场景渲染 scenes/render/  取数据 → 调 view-model → 只负责排版与绘制；不重算规则
```

- 依赖方向只能向下：scenes → {view, data, render}；view 只依赖纯工具与数据常量；data 不依赖任何上层。
- 渲染 helper（render/）只接收 view-model 或 token，不读存档、不做成长计算。
- 反例（越层）：view-model import 了 scene；scene 里手算 band 夹取；render 直接读 AI 记忆；data 模块弹 UI。见 [ARCHITECTURE.md](../../../docs/ARCHITECTURE.md) §13。

## 5. 示例（≤100 行，通用；对照着抄结构，不要抄业务文案）

```js
// data/levels.js —— 数据模块：冻结配置，不 import 场景/渲染
export const LEVELS = [
  { id: 'L1', name: '新手', band: [1000, 1100], learn: null },
  { id: 'L2', name: '入门', band: [1120, 1220], learn: { rate: 0.2, cap: 40, decayGames: 20 } },
  { id: 'L3', name: '高手', band: [1240, 1340], learn: { rate: 0.3, cap: 60, decayGames: 20 } },
];

// view/growth-view.js —— 纯 view-model：纯函数、无 IO/DOM/Date/Math.random
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function buildGrowthView({ level, nextLevel, profile = {}, memory = [], dayForm = null, unlocked = false }) {
  const [lo, hi] = level.band;
  const cap = level.learn ? level.learn.cap : 0;              // 无成长能力 = 0
  const offset = clamp(profile.ratingOffset || 0, -30, cap);
  const rating = clamp((profile.rating || lo) + offset + (dayForm ? dayForm.ratingDelta : 0), lo, hi);
  const learned = memory.slice(0, 3);                          // 只暴露可感知信息
  return {
    id: level.id,
    name: level.name,
    unlocked,
    rating,
    growth: { offset, cap, label: cap === 0 ? '本阶无成长' : offset > 0 ? '已复盘成长 +' + offset : '尚未成长' },
    chips: [
      dayForm ? '今日手风：' + dayForm.label : '今日手风：平稳',
      '复盘 ' + (profile.reviewCount || 0) + ' 次',
      ...learned.map((m) => '已学会：' + m.name),
    ],
    detailRows: [
      ['评级', rating + '（本阶 ' + lo + '–' + hi + '）'],
      ['成长上限', cap === 0 ? '—' : '≤ ' + cap + '，不超过下一阶'],
      ['衰减', level.learn ? '连续 ' + level.learn.decayGames + ' 局未触发则回落' : '—'],
    ],
    hint: unlocked ? '击败 ' + (nextLevel ? nextLevel.name : '最终对手') + ' 解锁下一阶' : '先击败上一阶',
  };
}

// scenes/levels.js —— 场景渲染：取数据 → 调纯函数 → 交给渲染 helper，不自己算规则
import { LEVELS } from '../data/levels.js';
import { buildGrowthView } from '../view/growth-view.js';
import { drawGrowthRow } from '../render/growth-row.js';

export function drawLevels(r, { progress, memory, dayForm }) {
  LEVELS.forEach((level, i) => {
    const vm = buildGrowthView({
      level, nextLevel: LEVELS[i + 1], profile: progress[level.id],
      memory, dayForm, unlocked: progress.unlocked.includes(level.id),
    });
    drawGrowthRow(r, vm, 20, 40 + i * 56);   // 渲染层只排版
  });
}

// test/growth-view.test.js —— 纯函数测试，不需要 canvas/DOM
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('成长视图确定且不越阶', () => {
  const input = { level: LEVELS[2], nextLevel: null, profile: { rating: 1300, ratingOffset: 999 }, unlocked: true };
  const a = buildGrowthView(input);
  assert.deepEqual(a, buildGrowthView(input));   // 同输入同输出
  assert.ok(a.rating <= 1340);                   // band 硬边界
  assert.ok(a.growth.offset <= 60);              // cap 生效
});
```

## 6. 验收清单（提交前逐条勾）

- [ ] 同 seed + 同输入：view-model 输出与 AI 决策都一致（两次 deepEqual）
- [ ] 无 persona/关闭成长：旧测试全绿，AI 行为与基线一致
- [ ] view-model 是纯函数：测试里不 mock DOM/canvas，且无 Date/Math.random/IO
- [ ] band 单调门禁：叠加手风 + 成长后任意阶仍 hi < 下一阶 lo
- [ ] 学习上限：每局 ≤1 条、cap/decay 生效；低阶不学习
- [ ] 关闭开关后行为固定可复现，设置持久化；披露文案存在
- [ ] 选择点（选关/对局前）显示成长摘要；锁定项有解锁条件
- [ ] view-model 字段白名单测试：不泄露搜索深度/评分细节等内部信息
- [ ] data-only 快照：view-model JSON 可入 fixture，UI 改动可对比
- [ ] 360×640 中文不溢出/不遮挡；截图场景 growth-select 见 [player-perception.md](player-perception.md)

## 7. 反模式

| 反模式 | 后果 | 替代 |
| --- | --- | --- |
| 成长状态写进场景 draw | 文案/逻辑耦合，改一处崩多处 | 数据 + 纯 view-model |
| 成长无边界、无衰减 | 越阶、梯子失真 | band 夹取 + cap + decay |
| 用 Math.random/Date.now 生成手风 | 不可复现，无法回归 | 传 dayKey/seed，纯函数 |
| 只展示在深层收藏页 | 卖点失效 | 选择点展示 |
| 成长不披露、不可关 | 玩家觉得被耍 | 一句披露 + 设置开关 |
| view-model 直接读存档/画布 | 无法单测、双端不一致 | 输入参数化，纯函数 |
| 把搜索深度/评估细节当卖点 | 泄露内部信息、破坏公平 | 只展示玩家能感知的成长 |

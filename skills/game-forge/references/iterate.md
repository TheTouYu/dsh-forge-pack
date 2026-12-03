# 迭代闭环：改一版，看一版

> 目标：**每次改动 1–2 分钟内看到画面**，并且让 Agent 能自己验收，不用人肉截图。

## 1. 两种"看"

| 方式 | 给谁看 | 命令 | 特点 |
| --- | --- | --- | --- |
| 无头 PNG | Agent / CI / 对比 | `node examples/mini/snapshot.mjs --at 2` | 确定性可复现、可存盘 |
| 浏览器 | 人（调手感/交互） | `npm run serve` → 5174 | 实时 60fps、自动刷新 |

两者都过一遍才算验收完成。

## 2. 标准循环

```bash
# ① 改代码
# ② 逻辑回归
npm test
# ③ 截图（可以多个时间点 + 多 seed）
node examples/mini/snapshot.mjs --at 1,3 --seed 7
# ④ 看图（Agent 用 read_image；人直接打开）
#    输出在 examples/tmp/mini-1_00s.png 等
# ⑤ 浏览器确认交互与手感
npm run serve
# ⑥ 提交
git add -A && git commit -m "fix(mini): 背景接缝"
```

## 3. 写自己的快照脚本

任何场景都能 30 行内截出来（复制 `examples/mini/snapshot.mjs` 改）：

```js
import { readFileSync, writeFileSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { Game, Assets } from '../engine/index.js';

const assets = await Assets.load('assets/dist/', {
  fetchJson: async (url) => JSON.parse(readFileSync(url, 'utf8')),
  loadImage: async (url) => loadImage(url),
});
const canvas = createCanvas(360, 640);
const game = new Game({ canvas, assets, width: 360, height: 640, dpr: 1, audio: false,
                        font: '"Noto Sans CJK SC", sans-serif' });
game.addScene('demo', (g) => new DemoScene(g));
game.setScene('demo');

// 固定输入 → 固定画面
game.input.press('KeyD');
for (let i = 0; i < 120; i += 1) game.step(1 / 60);   // 2 秒
game.render();
writeFileSync('examples/tmp/demo.png', canvas.toBuffer('image/png'));

console.log('scene =', JSON.stringify({ t: game.scene.time, score: game.scene.score }));
```

关键：**截图同时打印数值**，否则"画面好看但逻辑错了"发现不了。

## 4. 看图检查表

1. 主角/敌人/新内容是否在画面里，且没被 HUD 盖住。
2. HUD 数字、图标、中文都清晰（360 宽下至少 12px）。
3. 反馈：命中、拾取、受伤有没有粒子/飘字/闪白/震屏。
4. 视觉缺陷：接缝、错位、半像素、纯色方框（缺字体）、黑边。
5. 构图：相机位置是否居中，背景是否有层次，边缘有没有露出世界外。

## 5. 浏览器预览

```bash
npm run serve
# 落地页          http://127.0.0.1:5174/
# 迷你示例        http://127.0.0.1:5174/examples/mini/
# 资产工作室      http://127.0.0.1:5174/studio/
# 契约            http://127.0.0.1:5174/docs/CONTRACT.md
# 状态 JSON       http://127.0.0.1:5174/__status
```

- 保存文件 → SSE 自动整页刷新。改 assets/dist 的 PNG 也会刷新。
- 5174 是本仓库；5173 是游戏仓库 dev server，不要抢。
- 手机与电脑同机：`npm run serve -- --host 0.0.0.0`，手机开 http://<电脑IP>:5174/examples/mini/。
- 只看状态不启动浏览器：`node -e "fetch('http://127.0.0.1:5174/__status').then(r=>r.json()).then(console.log)"`。

## 6. 调手感（浏览器里做）

- 移动/打击感：加速度、摩擦、受击闪白帧数、震屏量。
- 音效时机比音量重要：命中同帧播放。
- 相机 lerp 6–10；小事件 shake 0.05–0.1，大事件 0.4+。
- 用 `game.elapsed` 调慢动作：`game.step(dt * 0.25)` 不优雅但有效，正式实现用 timeScale。

## 7. 性能

- 手机上 60fps 是底线；掉帧先砍粒子数、每帧文字、阴影/发光。
- 用 `__status` 旁边的 HUD 临时显示 FPS/活跃粒子数（`fx.items.filter(active).length` 只用于调试）。
- 单帧预算 ~16.6ms；手机猎户座/天玑中端留 30% 余量。

## 8. 提交节奏

- 一个可回滚改动一个提交，信息写清"改了什么、为什么"。
- 改画面 → 附截图路径；改数据 → 附改前/改后数值；改引擎 → 附 `npm test` 输出。
- 汇报模板：分支 + commits + 改了什么 + 验证命令与结果 + 截图 + 风险/遗留。

## 9. 会话与交接（Lab OS）

- 迭代结束先复盘：`npm run forge:retro -- --notes "..." --next "..."`（摩擦用 `--friction "tag: detail"`）。
- 上下文接近上限或用户要交接：更新 `project/state.json` → `npm run forge:handoff` → `--check` 通过。
- 新会话第一句：**「读 HANDOFF.md 和 AGENTS.md，从 §2 继续」**。
- 完整流程 → [session-lifecycle.md](session-lifecycle.md)；命令 → [lab-os.md](lab-os.md)。

## 10. 产品验收步骤（感知 / 难度 / 数据）

改到对应功能时逐条勾，三项都过才算"改完"：

### 10.1 感知验收截图

- 场景：unlock（解锁/成就瞬间）、reward（结算收获，可一键装备）、collection（收藏/成长回查）、growth-select（选关/选择点成长可见）；equip 对照"装备前后"。
- 通过标准：360×640 + CJK 字体 + 同 seed + 固定输入；呈现可关闭、≤2.5s、不打断关键操作；默认外观与旧版本一致；装备后同页立即生效。
- 场景清单与公平红线 → [player-perception.md](player-perception.md)；成长数据/视图分层 → [opponent-growth.md](opponent-growth.md)。

### 10.2 难度校准门禁

- 改 AI/数值后必跑校准（相邻阶自对弈矩阵）与基准回归（固定局面基线），口径见 docs/DIFFICULTY.md。
- 硬门禁：最高两阶不得反转；小样本（<30 局）只作方向、不据此精确调参；改参必须记录 configVersion/TUNING。
- 样本不够时不要动刀：把"继续收集数据"写进 next，而不是凭感觉加强/削弱。

### 10.3 玩家数据导出分析

- 先固定导出路径/文件名再分析；认真局 = 每手 ≥3s（默认），快速局忽略胜负但计数。
- 看按关卡胜率、难度票分布、样本量；样本 <30 只给方向；隐私默认本地、不上传。
- 输出「建议观察清单」而不是结论；字段与工具口径见 docs/TELEMETRY.md 与 templates/game/tools/telemetry-analyze.mjs。

## 11. 测试稳定性（计时类测试串行）

- 性能/时限测试（depth、帧预算、timeout）对并行负载敏感：**npm test 与 bench/snapshot/校准不并行跑**。
- 推荐顺序：npm test → npm run check → 截图 → bench/校准（各自单跑）；需要时给计时用例加 --test-concurrency=1。
- 数字必须带环境（设备/Node 版本/是否并行）；数字抖动先复跑最相关的单个测试文件，再怀疑代码。
- 偶发不稳定：先固定并写清时限口径单跑复现，再决定调阈值还是改实现；摩擦写进 retro。


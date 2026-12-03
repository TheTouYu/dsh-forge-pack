# 迭代流程

> 核心闭环只有一句话：**改代码 → 无头渲染一张 PNG → 亲眼看 → 再改**。
> 浏览器里的实时预览是给人看的，PNG 截图是给 Agent 看的，两者必须能对上。
> 会话开局/交接见 [SESSION_LIFECYCLE.md](./SESSION_LIFECYCLE.md)；Lead 组织方式见 [TEAM_LEAD.md](./TEAM_LEAD.md)。

## 1. 最小闭环

```
 ①  改 engine / 场景 / 内容数据
      │
 ②  npm test                     契约不破、无 NaN、无头渲染不崩
      │
 ③  node examples/mini/snapshot.mjs --at 2
      │
 ④  看图（read_image / 图片查看器）→ 判断：构图、可读性、反馈是否到位
      │
 ⑤  npm run serve → 浏览器 http://127.0.0.1:5174/examples/mini/
      │       （保存文件自动刷新；手机同机访问同一 URL）
 ⑥  git commit（一个可回滚的改动一个提交）
```

## 2. 命令速查

| 命令 | 作用 | 何时跑 |
| --- | --- | --- |
| `npm test` | 引擎/资产/无头渲染冒烟测试 | 每次改 engine/assetkit |
| `npm run check` | 文档链接、技能结构、示例 import、资产键自检 | 改 docs/skill/examples 后 |
| `npm run assets` | 重新生成 assets/dist（PNG/WAV/atlas.json） | 改 assetkit 定义后 |
| `npm run assets:check` | 校验契约要求的帧/音效齐全 | 生成资产后 |
| `npm run serve` | 仓库静态服务 + 实时刷新，默认 5174 | 需要浏览器预览时 |
| `npm run snapshot:mini` | 无头渲染 examples/mini → examples/tmp/*.png | 改完之后看画面 |
| `bash scripts/install-skill.sh` | 把技能装进 `${DSH_HOME:-~/.dsh}/skills/game-forge` | 技能有更新时 |

## 3. 无头截图怎么用

最通用的写法（不依赖任何测试框架）：

```js
import { readFileSync, writeFileSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { Game, Assets } from './engine/index.js';

const assets = await Assets.load('assets/dist/', {
  fetchJson: async (url) => JSON.parse(readFileSync(url, 'utf8')),
  loadImage: async (url) => loadImage(url),
});
const canvas = createCanvas(360, 640);
const game = new Game({ canvas, assets, width: 360, height: 640, dpr: 1, audio: false });

game.addScene('demo', (g) => new MyScene(g));
game.setScene('demo');

for (let i = 0; i < 120; i += 1) game.step(1 / 60);   // 模拟 2 秒
game.render();
writeFileSync('examples/tmp/shot.png', canvas.toBuffer('image/png'));
```

要点：

- Node 必须显式传两个 loader（浏览器才有默认 loader）。
- 无头里 `dpr: 1`，字体传 `font: '"Noto Sans CJK SC", sans-serif'` 之类，否则中文可能变方框。
- 想看多个时间点：循环 `step` 到目标帧数再 `render`（现成实现：`examples/mini/snapshot.mjs --at 1,3,5`）。
- 固定输入：`game.input.press('KeyD')`、`game.input.setPointer(x, y, true)`、`scene.touch.setVector(1, 0)`，保证每次截图一致。
- 截图输出目录 `examples/tmp/` 已 gitignore，不要提交。

## 4. 看图的检查项

1. **主角在哪**：是否被 HUD 遮挡、是否在画面中心附近。
2. **可读性**：HUD 数值/图标是否在 360 宽下看得清；对比度够不够。
3. **反馈**：命中/拾取瞬间有没有粒子、飘字、震屏、闪白。
4. **构图**：背景、地砖、道具是否有层次；有没有穿模/接缝/错位。
5. **状态**：血条/进度/倒计时是否与逻辑一致（截图同时打印 `scene` 数值对照）。

## 5. 浏览器预览

    npm run serve
    # 落地页          http://127.0.0.1:5174/
    # 迷你示例        http://127.0.0.1:5174/examples/mini/
    # 资产工作室      http://127.0.0.1:5174/studio/     （studio/ 合并后可用）
    # 契约            http://127.0.0.1:5174/docs/CONTRACT.md

- 保存 HTML/JS/CSS/JSON/PNG 后浏览器自动整页刷新（SSE，零依赖实现）。
- 手机与电脑同机调试：手机浏览器打开电脑的局域网地址时，用 `--host 0.0.0.0` 启动服务。
- 不要为预览启动第二个重复服务；5173 归游戏仓库的 dev server，5174 归本仓库。

## 6. 常见故障 → 排查顺序

| 症状 | 先看 | 常见原因 |
| --- | --- | --- |
| 画面全黑 | `game.renderer.ctx` 是否为 null；scene 是否 setScene | 没传 canvas / 没 render / width 用了 0 |
| `sprite()` 不显示 | `assets.hasFrame(name)`；`assets.images` 是否有图 | 帧名拼错、atlas 未重新生成、image 加载失败 |
| 中文变方框 | headless 的 font 参数 | 无头环境缺 CJK 字体回退 |
| 位置越跑越远 / NaN | camera.follow target 是否被替换；dt 是否 >0.05 | 目标对象每次重建但没重新 follow |
| 手机点不到/拖不动 | canvas CSS 尺寸与逻辑尺寸比例；`touch-action` | 没写 `touch-action: none`、canvas 被其他元素盖住 |
| 声音不响 | `game.audio.unlock()` 或 `attachUnlock` | 浏览器要求用户手势后才能播放 |
| 改完没刷新 | `/__status` 的 watching 字段 | 直开了 file://、或用了 `--no-watch` |
| 测试通过但画面错 | 截图时间点太早/太晚 | 粒子已消失、敌人未生成，换 `--at` |

## 7. 性能排查

1. 在 `Scene.draw` 外侧计时：`const t0 = performance.now()`（仅浏览器）。
2. 看每帧 `drawImage` 次数、活跃粒子/敌人数量（HUD 上临时打印）。
3. 手机发烫/掉帧优先砍：粒子数量、每帧文字绘制、阴影/发光叠加。
4. 用 `game.frames / game.elapsed` 算实际 FPS，不要凭感觉。
5. 改动前后各截一张图 + 跑一次 30 秒模拟，记录分数/时长对比。

## 8. 提交与协作节奏

- 一个可回滚改动一个提交：`feat(engine): 命中震屏` / `fix(mini): 背景接缝` / `docs: 补充升级配方`。
- 提交前必须：`npm test`、`npm run check`（改文档时）、截图确认（改画面时）。
- 并行开发用独立 worktree + 分支，绝不直接改 main；详见 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- 改动公共 API 前先看 [CONTRACT.md](./CONTRACT.md)，它冻结着；破坏性改动必须先通知 Lead。

## 9. Agent 协作模式

1. 先加载技能 `game-forge`（`skill/game-forge/SKILL.md`），按其流程读契约与参考。
2. 用带 seed 的无头截图自检，把图放在 `examples/tmp/`，在汇报里给路径。
3. 只改自己写作用域内的文件；跨范围需求先发消息给 Lead（三行：要改什么/为什么/影响谁）。
4. 汇报模板：分支 + commit + 改了什么 + 验证命令与结果 + 截图路径 + 风险/遗留。

## 10. 产品验收场景清单（感知 / 成长类改动必跑）

功能"做了"不等于玩家"看见"：解锁、成就、皮肤、成长这类改动，除了引擎/数据测试，还要出图验收。

| 场景 | 拍什么 | 通过标准 |
| --- | --- | --- |
| unlock | 首次解锁 / 成就达成瞬间 | 自动呈现、可关闭、≤2.5s、不挡关键操作 |
| reward | 结算后多个收获 | 排队不重叠、可一键装备、不打断难度票等关键操作 |
| choice | 选关 / 选择对手页 | 已解锁/锁定/成长摘要清晰，原"开始"交互不受影响 |
| growth | 成长详情面板 | 评级/成长偏移/复盘次数/已学会与数据一致，不泄露内部信息 |
| equip | 一键装备前后 | 同页预览立即变化，默认外观与旧版本一致 |

- 场景规范与公平红线：[player-perception.md](../skill/game-forge/references/player-perception.md)。
- 成长数据/视图分层：[opponent-growth.md](../skill/game-forge/references/opponent-growth.md)。
- 截图路径写进汇报；"没截图"等于没验收。

## 11. 截图基线：360×640 + CJK + 同 seed

- 逻辑分辨率固定 **360×640**（无头 dpr=1）；无头字体显式传 CJK（如 `"Noto Sans CJK SC", sans-serif`），否则中文变方框。
- **同 seed + 同输入**：对比改前/改后画面时 seed 与输入必须一致，否则差异无意义。
- 截图同时打印数值（分数/评级/解锁 id/状态），避免"画面好看但状态错"。
- 多场景一起汇报时拼 contact sheet；截图输出到 examples/tmp（已 gitignore），不要提交进 git。

## 12. 测试稳定性（perf/timeout 串行）

- 性能/时限类测试（搜索 depth、帧预算、timeout）对并行负载敏感：**npm test 与 bench/snapshot/校准不并行跑**。
- 推荐验收顺序：npm test → npm run check（+ forge check）→ 截图 → bench/校准（各自单跑）；计时用例需要时加 `--test-concurrency=1`。
- 数字必须带环境（设备 / Node 版本 / 是否并行）；抖动先复跑最相关的单个文件，再怀疑代码。
- 偶发不稳定：先固定并写清时限口径单跑复现，再决定调阈值还是改实现；把摩擦写进 retro。

## 13. Validation 门禁：内部全绿 ≠ 可合并

> 来源：七侠传 v0.1 `npm test` 5/5 + 截图 10/10 + forge check 全绿，玩家评分 **10/100**。工程测试与截图只证明「没崩」，不证明「好玩」。
> 完整方法：[EXPERIENCE-ACCEPTANCE.md](./EXPERIENCE-ACCEPTANCE.md)；Agent 速查：[experience-contract.md](../skill/game-forge/references/experience-contract.md)。

**合并前按顺序跑（Verification → Validation）：**

1. `npm test`、`npm run check`、`npm run forge -- check` 全绿；
2. `npm run forge -- experience scan <game-dir> --gate` 无 p0（叙事死代码 / 角色机制同质 / 无成长 / 无镜头演出 / 无玩家证据）；
3. Validation 证据落 `project/experience/ACCEPTANCE.json`：playerScore、testers、verbatim、blindRecognition、wiringCoverage、newMechanicPerChapter、growthDimensions、playtestDate、evidencePaths 全部有值；
4. 真人试玩（Lead 亲自）与盲测完成，high 反馈已闭环。

**红线：**

- 玩家评分 <60 或存在未闭环 high 反馈 → **阻塞交付**，先 `npm run forge -- feedback add` 落原话 + retro，不允许宣称完成。
- 只有截图、没有真人试玩 → 不算 Validation 证据；「没截图/没试玩」等于没验收。
- 合并材料里必须写证据路径，Lead 签字后再合并。

## 14. 制作阶段门禁与生产线（v0.4，从零做高品质首版）

> 完整操作手册见 [KICKOFF.md](./KICKOFF.md)；方法论（M0–M4、quality bar、范围锁定）来自 meta-forge 的 spec/11-kickoff-production.md。

- **M0 立项**：GAME-BRIEF / QUALITY-BAR / PRODUCTION-PLAN 三份文档齐 + 用户确认；**未立项不写玩法代码**。
- **M1 垂直切片**：1 侠 / 1 章 / 1 Boss / 15–20 分钟，六维度达到 quality bar；通过后再横向扩展。
- **M2 系统扩展 → M3 内容量产 → M4 打磨发布**：每阶段 DoD 与范围锁定见 KICKOFF 与模板；跳阶段 = 返工。
- 每个内容迭代合并前至少跑：
  1. `npm test` + `npm run check` + `npm run forge -- check`
  2. `node tools/content-check.mjs`（英雄/章节/成长/引用契约）
  3. `node tools/story-check.mjs`（叙事接线与引用率）
  4. `node tools/media-ingest.mjs --dry-run`（音频覆盖/来源；改音频时）
  5. `npm run forge -- experience scan . --gate`（体验门禁，p0=0）
  6. Validation 证据进 `project/experience/ACCEPTANCE.json`（§13）
- 第一次真机试玩/盲测在垂直切片完成时做；之后每 1–2 章复验一次，不等到发布。

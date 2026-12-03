# KICKOFF · 从零做一款高品质游戏（电脑新会话操作手册）

> 用途：用 GameForge（L1）+ MetaForge（L0）从零做一款高质量游戏时，照着做即可。
> 铁律：**先立项（GAME-BRIEF / QUALITY-BAR / PRODUCTION-PLAN），再写玩法代码**；第一版先做「垂直切片」达到品质，再横向量产。
> 七侠传 v0.1 教训：30 分钟铺 7 侠 3 章 → 内部 10/10、玩家 10/100。不要重演。

## 0. 开局前（电脑上一次性）

1. 拉取/更新仓库（或插件包）：meta-forge、game-forge、dsh-forge-pack；在两个套件仓库跑 `bash scripts/install-skill.sh --force`（若用插件包，重装插件）。
2. 新建「设计工作区」目录（例：`qixia-design`），**不要在套件仓库里写游戏需求**。
3. 把旧诊断书、原著考据、参考图放进设计工作区（只读输入）。

## 1. 阶段 M0 · 立项（一次会话，只出文档）

新会话开在设计工作区，粘贴：

```text
读 game-forge 技能的 docs/EXPERIENCE-ACCEPTANCE.md、references/experience-contract.md，
以及 meta-forge 的 spec/11-kickoff-production.md（只读）。我要做《<游戏名>》高品质首版。
这一轮只立项：不写代码、不建仓库。
用模板产出 docs/GAME-BRIEF.md、docs/QUALITY-BAR.md、docs/PRODUCTION-PLAN.md、docs/ART-BIBLE.md：
- IP 核心体验（3 个词 + 依据）、genre-IP fit（候选玩法对比，选哪个/为什么）、核心动词（≤3）
- 垂直切片范围（1 侠 1 章 1 Boss 15-20 分钟；明确不做什么）、范围锁定
- 质量基准：每维度参考锚点 + 可测门槛（美术盲测≥6/7、音乐每场景覆盖、剧情理解测试、
  玩法首 5 分钟有趣、工程 experience scan --gate）
- 叙事/演出计划、美术生图计划（一图多素材 sheet 规范）、音乐/视频素材来源与授权登记
- 双轨验收（playerScore≥60 的真人试玩方案等）、风险与非目标
最后只问我 3 个必须拍板的问题（各给 2-3 选项）。不要一次问 10 个。
```

你只做：回答 3 个问题、说「按这个更新」。确认后同会话建仓：

```text
需求确认。用 dsh-forge-pack 的 scripts/init.mjs --kind game 创建新仓库（目录 ../<name>），
把设计文档写进 docs/，填好 project/state.json 与 AGENTS 约束，git init + 初始提交。
只搭骨架，不写玩法代码。给我「开发会话第一句」。
```

## 2. 阶段 M1 · 垂直切片（新会话开在游戏仓库）

第一句：

```text
读 HANDOFF.md 和 AGENTS.md，运行 forge:status。读 docs/GAME-BRIEF.md、QUALITY-BAR.md、
PRODUCTION-PLAN.md、ART-BIBLE.md。本轮目标：按 brief 实现垂直切片。
先复述理解与验收清单，给 3 步实施计划，我确认后开工。
```

按顺序做（每步都有门禁与证据）：

1. **美术（一图多素材）**
   - 填 `tools/art-plan.json`（角色三视图/动作序列、立绘+表情差分、场景分层、UI 图标；每张图多格）。
   - `node tools/art-generate.mjs` → 生成 `tools/art-requests.json`（prompt + sheetSpec + 输出路径）。
   - 用图片模型按请求生成，图片放到 `reference/generated/`（命名与 output 一致）；一张图可出多个素材。
   - `node tools/art-review.mjs`：尺寸/去背残色/格线/空格/色板一致性审核，errors 必须先修。
   - `node tools/art-slice.mjs`：切图 + 写 `project/assets/PROVENANCE.json` 草案（AI 来源/模型/prompt/seed，delivered=false）。
   - 人工筛选 + 裁切/修饰 + 盲测（遮名识别 ≥6/7）→ 把通过的条目标 `delivered:true`。
   - 后续接 API：`artkit/generate.mjs` 的 `createHttpProvider({ endpoint, apiKey, model })`，key 只从参数/环境变量读，不落盘。
2. **音频/视频**
   - 把模型合成或你提供的音频/视频登记进 `tools/media-sources.json`（kind/scene/sourceType/license/model/prompt）。
   - `node tools/media-ingest.mjs --dry-run` 看缺口 → 去 dry-run 落盘：复制到 `assets/audio|video`、生成 `project/audio/music.json`、合并 PROVENANCE。
   - 人工试听筛选；场景 BGM/环境音覆盖由 music.json 与 content-check 校验。
   - 引擎播放：`game.audio.music(id, { fadeMs })` / `crossfadeTo` / `stopMusic({ fadeMs })`；视频过场用 `createVideoPlayer`（无头自动跳过）。
3. **叙事/演出**
   - 按 `docs/STORY-PIPELINE.md` 写 `src/content/story.*.js`（场次/台词/镜头/立绘/表情/选项/结束）。
   - `node tools/story-check.mjs` 通过（schema + 资产引用；引用率 100%，无死代码）。
   - 场景里用 `CutscenePlayer` 播放、`DialogueBox` 绘制；hitTest 处理选项点击。
4. **玩法/内容**
   - 按 `docs/CONTENT-SCHEMA.md` 填英雄/章节/Boss/成长数据（可复制 `src/content/*.example.js`）。
   - `node tools/content-check.mjs` 通过（机制差异、每章新机制、成长≥3 维、引用不悬空）。
5. **验收**
   - `npm test`、`npm run check`、`npm run forge:check`、`npm run experience:check`、截图/录屏。
   - 真人试玩与盲测证据写进 `project/experience/ACCEPTANCE.json`（playerScore≥60、testers、verbatim、blindRecognition、evidencePaths）。
   - 玩家分 <60 或 high 反馈未闭环 = 阻塞交付。

日常迭代会话第一句：

```text
读 HANDOFF.md，运行 forge:status。本轮目标：<一句话>。改完跑 npm test + experience:check，
截图给我看；不要扩大范围。
```

## 3. 阶段 M2-M4 与长期扩展

- **M2 系统扩展**（3 侠 / 成长 / 解锁 / 构筑）：先冻结内容 schema 变更再并行；每章过 content-check + experience scan。
- **M3 内容量产**：章节模板化（叙事/关卡/Boss/演出/音频各一份模板）；记录每章工时与返工率；每 1-2 章做一次 playtest。
- **M4 打磨发布**：真机低端机性能、混音、可访问性、发行打包、反馈闭环（feedback → 任务 → retro）。
- **长期**：Lab OS 记忆/反馈/经验回流照常；每个大版本跑 `metaf lab sync` 与指标快照；技术债进 `project/debt.json`。

## 4. 常用命令表

| 场景 | 命令 |
| --- | --- |
| 状态/交接 | `npm run forge:status` / `npm run forge:handoff` |
| 体验门禁 | `npm run experience:check`（= `forge experience scan . --gate`） |
| 美术生成计划 | `node tools/art-generate.mjs --dry-run` → 出图 → `node tools/art-review.mjs` → `node tools/art-slice.mjs` |
| 音频/视频入库 | `node tools/media-ingest.mjs --dry-run` → 去 dry-run |
| 叙事校验 | `node tools/story-check.mjs` |
| 内容校验 | `node tools/content-check.mjs`（发布前加 `--strict`） |
| 工程检查 | `npm test` / `npm run check` / `npm run forge:check` |
| 收尾 | `npm run forge:retro -- --notes "..." --next "..."` → `npm run forge:handoff` → `handoff --check` |

## 5. 反模式（见到就停）

- 没 GAME-BRIEF/QUALITY-BAR 就写玩法；先实现后补设计。
- 内部测试全绿就宣布完成；玩家分 <60 或 high 负反馈未闭环仍发版。
- 程序化占位当美术交付；AI 生图不筛选、不登记、风格各异；一张图不按 sheet 规范生成导致无法程序化切图。
- 叙事写完不接线（死代码）；只有文字没有演出/镜头。
- 一章只换背景/数值，没有新机制；七侠同骨架换色。
- 音频/视频无来源/无授权登记；没有 BGM 的场景直接交付。
- 跳过真人试玩与盲测，拿截图数量当体验证据。

## 6. 新会话第一句（交付时告诉用户）

```text
读 HANDOFF.md 和 AGENTS.md，运行 npm run forge:status；从 §2 继续 M1 垂直切片：<当前一步>。
```

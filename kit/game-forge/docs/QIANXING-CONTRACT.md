# QIANXING-CONTRACT · 适配蓝图契约与转换引擎（Q5, v0.1）

> 目标：把 GameForge 游戏编译成「千星奇域适配蓝图（qianxing blueprint）」这个唯一事实来源，并提供
> 覆盖评分、限制校验、结构/域校验。生成层（Q6 generate）消费蓝图产出 .gia / Lua / 数据表 / 手册。
>
> 官方文档 URL 模板：`https://act.mihoyo.com/ys/ugc/tutorial/detail/<docId>`；
> 入口 `mh29wpicgvh0`，客户端控件 API `mhtakr07vej4`。知识库基线见 `qianxing/knowledge/`。

## 1. 分层（先读这一节）

| 层 | 位置 | 职责 | 不做什么 |
| --- | --- | --- | --- |
| 契约 | `contracts/qianxing-blueprint.schema.json` + `qianxing/blueprint/constants.mjs` | 蓝图 JSON Schema、枚举、11 类客户端控件、官方生命周期、覆盖权重 | 不含游戏数据 |
| 转换 | `qianxing/adapt/{spec,map,convert,coverage}.mjs` | GF 游戏 → spec → 蓝图；映射表；覆盖/限制 | **不填节点图节点/引脚、不写 Lua 正文、不碰 .gia** |
| 校验 | `qianxing/blueprint/validate.mjs` | 结构 + 域 + 限制 + 覆盖 + 客户端控件 + 知识库存在性 | 不修改蓝图 |
| 生成（Q6） | `qianxing/generate/` | 蓝图 → 节点图 nodes/connections、控件 indexIds、lua/*.lua、gsts 工程、手册 | 不重新定义契约 |
| 宿主（Q4） | `qianxing/host/` | xgenshin-ts 探测/编译/注入 | 不重造 GIA/地图/节点图编译 |

**骨架分层（关键不变量）**：convert 只保证 `nodeGraphs[].{kind,side,host,templateRef,variables}` 与
`ui[].{surface,controls,clientScript,bridge,indexIds}` 的骨架正确；`nodes`/`connections` 必须是 `[]`，
`indexIds[*].prefabIndex` 必须是 `null`。由 generate 按模板 + 知识库回填。测试会强制这条边界。

## 2. 模块与接口

### 2.1 `qianxing/adapt/spec.mjs`

```js
export async function scaffold(gameDir, opts = {}) → spec
export async function scaffoldToFile(gameDir, opts = {}) → { specPath, spec, warnings, written }
export function slug(value) → string          // 稳定 id slug
export function safeJson(value, depth) → JSON 安全拷贝（丢弃函数/NaN/undefined）
```

- `scaffold` 只读游戏仓库；`scaffoldToFile` 写 `<gameDir>/qianxing/spec.json`（不存在时创建目录）。
- 已存在 spec 时**默认不覆盖**（保留人工编辑），返回 `written:false` + warning；`opts.force:true` 才覆盖。
- 读取约定（文档化假设）：内容模块位于 `<game>/src/content/{heroes,chapters,growth,story,enemies,weapons,items,achievements}*.js`，
  既支持 `heroes.js` 也支持 `heroes.example.js`（模板工程）。模块必须是**纯数据 ESM**；scaffold 会动态 import 取导出，
  **不调用**任何玩法函数。导入失败（语法/顶层抛错）时回退静态解析（正则取 id/key/name），并在 `warnings`/`todos` 标注降级。
- 额外推断：HUD（数据驱动 + `src/**` 关键词扫描）、敌人（`enemies.js` 优先，章节 `enemyPool`/`enemies`/`elite` 引用补占位）、
  武器（`weapons.js` 优先，英雄内联 `weapon` 补）、Boss（`BOSSES` 导出 + 章节 `boss` 引用补占位）、
  剧情（`story.js` 优先，缺失时从章节 `narrative.intro/beats/bossConfrontation/outro` 合成）、
  收集/成就（`items.js`/`achievements.js`）、存档/遥测/难度（`src/**` 关键词 + `tools/telemetry-analyze.mjs`、`tools/calibrate.mjs` 存在性）。
- 目标默认值：`超限模式`、1 名玩家、编辑器版本取 `qianxing/knowledge/sources.json`（缺失时回退 7.2）。可在 spec.target 人工改。
- spec 无时间戳字段 → 同一游戏两次 scaffold 输出完全一致。

spec 结构（人工可编辑）：

```jsonc
{
  "specVersion": 1,
  "contract": "qianxing-blueprint/0.1.0",
  "game": { "id": "my-game", "name": "my-game", "description": "…",
            "source": { "dir": ".", "kind": "game|template|demo",
                        "contentFiles": ["src/content/heroes.example.js"],
                        "specFile": "qianxing/spec.json", "method": "mixed" } },
  "target": { "platform": "qianxing", "editorVersion": "7.2（2026-11-04 更新）",
              "mode": "超限模式", "players": 1,
              "docSnapshot": { "mirrorSha": "…", "officialVersion": "…" } },
  "concepts": {
    "heroes": [], "enemies": [], "weapons": [], "bosses": [], "chapters": [],
    "growth": { "dimensions": [], "unlock": [] },
    "story": { "scenes": [] },
    "items": [], "achievements": [],
    "hud": { "panels": [ { "id": "hud_main", "name": "战斗 HUD", "surface": "layout",
                           "elements": ["hpBar", "score", "skills", "…"], "confidence": "high" } ],
             "scan": { "hud": ["src/game/play-scene.js"], "view": { "width": 640, "height": 360 } } },
    "collect": { "detected": true, "items": [] },
    "save": { "detected": false, "evidence": [] },
    "telemetry": { "detected": false, "evidence": [] },
    "difficulty": { "detected": false, "evidence": [] }
  },
  "inferred": { "heroes": ["…"], "hudPanels": ["hud_main"], "storySource": "content:story",
                "telemetry": { "detected": false } },
  "todos": [ { "id": "todo_telemetry", "feature": "telemetry", "reason": "…", "suggestion": "…", "doc": "mho2rt9ir6ay" } ],
  "warnings": ["…"],
  "sourceStats": { "files": [ { "path": "src/content/heroes.example.js", "status": "esm", "bytes": 0 } ],
                   "methods": { "esm": 4, "static": 0, "failed": 0 },
                   "counts": { "heroes": 2, "chapters": 2 }, "view": { "width": 640, "height": 360 } }
}
```

`concepts` 同时挂在 `spec.content`（兼容别名，内容相同）。`spec.host` 可选：透传宿主探测结果
（`{ root, built, projectDir, commands, inject }`，commands 为字符串数组）。

### 2.2 `qianxing/adapt/map.mjs`

GF → 千星映射表与知识库访问器（零依赖、只读）：

- `GF_TO_QIANXING`：18 条映射（hero/hero.mechanic/weapon/enemy/enemy.behavior/boss/boss.phases/wave/chapter/growth/story/hud/hud.tween/collect/achievement/save/telemetry/difficulty），
  每条带 `layer`（supported/approximated/unsupported）、千星落点、官方 docId、注意事项与缺口缓解。
- `LOGIC_TEMPLATES`：generate 消费的逻辑模板（`wave-spawn`/`level-result`/`ui-bridge`/`boss-phases`/`hero-skills`/`creation-skills`/`weapon-basic`），
  含 kind/side/mount/doc/变量定义。蓝图 `nodeGraphs[].templateRef` 必须指向这里（新增模板请同步本表）。
- `HUD_ELEMENTS`：HUD 元素（hpBar/bossBar/score/wave/skills/weapon/inventory/dialog/toast/transition/result/cursor）
  → 11 类客户端控件组合 + Lua `requires`。
- `COMPONENTS`：组件中文名（基础战斗属性/单位状态组件/仇恨配置/受击盒设置/基础运动器/寻路阻挡/技能/职业）。
- 设计假设（不是平台数值）：`GF_PX_PER_METER = 16`、`DEFAULT_ARENA_PX = {960,540}`；只用于白盒地形/出生点换算，写入 `scenes[].terrain.notes`。
- 知识库容错加载：`loadKnowledge(opts)` 支持 `{ knowledge:false }`（显式跳过）、`{ knowledge:{data} }`（预加载）、
  `{ knowledgeDir }`、默认 `qianxing/knowledge/`。缺失文件只记 warning，不抛错。

### 2.3 `qianxing/adapt/convert.mjs`

```js
export async function convert(spec, opts = {}) → blueprint   // 契约 v0.1，确定性
export function assertSpec(spec)                              // 非法 spec 抛错（QX_SPEC_INVALID / QX_SPEC_DUPLICATE_ID / QX_SPEC_LIMIT）
export const BLUEPRINT_LAYERS                                 // 分层契约（convert 产骨架 / generate 填充）
```

opts：`knowledge`/`knowledgeDir`（透传 loadKnowledge）、`hostRoot`/`host`（宿主占位信息）、`analyzedAt`（默认不写，保证确定性）。

### 2.4 `qianxing/adapt/coverage.mjs`

```js
export const FEATURES                                     // 18 条特性目录（key/label/status/doc/from/to/note）
export function buildCoverage(decisions = {}) → { supported, approximated, unsupported, score }
export function computeCoverage(blueprint) → { considered, supported, approximated, unsupported, weighted, score }
export function buildReport(blueprint, opts?) → { coverage, limits, warnings, counts, openQuestions, … }
export function coverageAudit(decisions) → [{ feature, label, status, doc, count? }]   // 写入 blueprint.adapt.features
export function collectControls(controls, out?) → flat list
```

### 2.5 `qianxing/blueprint/validate.mjs`

```js
export function validateBlueprint(blueprint, opts = {}) → { ok, errors: string[], warnings: string[], meta? }  // 永不抛异常
export function validateAgainstSchema(value, schema, opts?) → string[]   // 最小 JSON Schema 校验器
export function validateDomain(blueprint, opts?) → { errors, warnings, knowledge }
export function validateCoverage(coverage, errors?, warnings?) → { errors, warnings, computed }
export function loadContractSchema(path?) → { schema, path }
export function scoreCoverage(coverage) → { considered, weighted, score, … }
```

opts：`schema`/`schemaPath`、`knowledge`/`knowledgeDir`、`maxErrors`、`strict`。

## 3. 蓝图契约（v0.1）字段表

顶层（schema.required 全部必填）：`schemaVersion`(const 1)、`game`、`target`、`scenes`、`templates`、`combat`、
`nodeGraphs`、`ui`、`content`、`assets`、`limits`、`coverage`、`buildSteps`；可选：`openQuestions`、`host`、`adapt`。

| 字段 | 必填 | 说明 / 不变量 |
| --- | --- | --- |
| `game` | ✓ | id/name 非空；source.{dir,kind,contentFiles,specFile,method}；kind ∈ game/template/demo |
| `target` | ✓ | platform const "qianxing"；mode ∈ 超限/经典；players 1..8（并受模式上限约束）；docSnapshot 记录知识库快照 |
| `scenes[]` | ✓ | 每章一个场景（无章节时合成 scene_main）。id 唯一；terrain.style ∈ 白盒/自定义地形/复用奇域资产；entities 全局 id 唯一；spawnPoints/regions；nodeGraphIds 必须可解析 |
| `templates[]` | ✓ | 实体模板（角色/造物/复杂造物）。category ∈ 物件/造物/角色/玩家/本地投射物/关卡；components[].type 来自组件目录；nodeGraphIds 可解析 |
| `combat` | ✓ | factions（id/name/relations.target 可解析）；abilities[].kind ∈ 攻击/治疗/状态施加/其它；unitStates；skills[].ownerType ∈ 角色/造物 且 nodeGraphId 可解析；classes 可选 |
| `nodeGraphs[]` | ✓ | kind ∈ 9 种挂载类型（constants.NODE_GRAPH_KINDS）；side ∈ server/client；host.{entityRef/unitStateRef/skillRef/classRef} 必须可解析；templateRef ∈ LOGIC_TEMPLATES；variables[].type 用中文类型；**nodes/connections 由 generate 填充，convert 输出空数组**；若有节点：key 唯一、identifier ∈ 知识库节点目录（知识库可用时）、连接端点必须存在 |
| `ui[]` | ✓ | 面板：surface ∈ layout/floating-page/library/container（客户端控件容器属服务器控件 → layout）；controls 树（根建议 ClientUIContainerControl）；控件 type ∈ 11 类官方客户端控件；indexIds key 必须是控件 id、value 形如 {prefabIndex:null,note}；clientScript.{path(.lua), entry, hooks(官方生命周期), requires(官方 API token)}；bridge.{scriptToServer[], serverToScript[]} |
| `content` | ✓ | items/quests/achievements/localization/story 数组；localization {key,zh_cn} key 唯一；story 保留 beats 供演出生成 |
| `assets[]` | ✓ | kind ∈ 模型/图标/贴图/特效/音效/动画/其它；status ∈ ready/todo/manual/dropped |
| `limits` | ✓ | estimates.{entityCount,uiControlCount,nodeGraphCount,loadScore}；warnings[]（code/severity/message/doc）；checkedRules[]（code/pass/detail）；pass=false → 校验失败 |
| `coverage` | ✓ | supported:string[]、approximated:[{feature,from,to,note?}]、unsupported:[{feature,reason,mitigation?}]、score；同一 feature 只能出现在一个桶；score 必须等于重算值 |
| `buildSteps[]` | ✓ | 构建手册阶段（phase/title/goal/steps[action/detail/verify/editorPath]） |
| `openQuestions` | | TODO/待人工确认（编辑器分配的控件索引、近似项验收、缺口确认） |
| `host` | | {toolchain:"xgenshin-ts", root?, version?, built, projectDir, commands: string[], inject?}；缺失=只出手册不编译注入 |
| `adapt` | | 适配审计块：contractVersion/mappingVersion/specVersion/specFile/generator/knowledge/features[]（可选，不参与生成） |

完整 JSON Schema 见 [contracts/qianxing-blueprint.schema.json](../contracts/qianxing-blueprint.schema.json)；
枚举/官方锚点常量见 [qianxing/blueprint/constants.mjs](../qianxing/blueprint/constants.mjs)。

## 4. 覆盖评分与限制

### 4.1 覆盖

- 权重：`supported = 1`、`approximated = 0.6`、`unsupported = 0`（唯一实现：`scoreCoverage`）。
- `score = round(加权和 / 参与评分的特性数 × 100, 1)`。参与评分的特性由 convert 按 **spec 实际内容**声明；
  游戏没有的能力不进分母（例如没有遥测工具的游戏不会被扣遥测分）。
- 每条缺失/近似都会写入 `limits.warnings`（COVERAGE_UNSUPPORTED=med / COVERAGE_APPROXIMATED=low）
  与 `openQuestions`，并在 `adapt.features` 留文档锚点供回查。
- 校验会拒绝：score 与重算值不一致、同一特性出现在多个桶、from/to/reason 缺失。

### 4.2 限制

- 玩家数：`target.players` 受模式上限约束（超限 8 / 经典 4；来源 `qianxing/knowledge/limits.json` known.players + 官方 `mh29wpicgvh0`），超限 = 错误。
- 知识库数值阈值：若 `knowledge.limits.thresholds` 提供 `{entityCount, uiControlCount, nodeGraphCount, loadScore}` 数值上限，
  校验与 convert 的 checkedRules 都会按阈值判定，超限 = 错误。
- `limits.estimates` 是**启发式估算**（`entityCount×1 + uiControlCount×0.5 + nodeGraphCount×2`），不是官方上限；
  校验会对与内容实际计数不一致的估算给 warning。
- 知识库缺失：能力/节点/控件存在性校验降级为 warning（容忍模式），结构与引用校验始终生效。

## 5. 客户端控件契约（本模块主战场）

依据官方 `mhtakr07vej4` / `mhbgxf0nynww` / `mhlz2lrly3dq`。11 类官方客户端控件（class 名 → 中文）：

| class | 中文 | code | 文档 |
| --- | --- | --- | --- |
| `ClientUIContainerControl` | 容器节点 | 91 | `mh3qqq9xc102` |
| `ClientUITextBoxControl` | 文本框 | 84 | `mhtakr07vej4` |
| `ClientUITextWindowControl` | 文本视窗 | 94 | `mhv38jig94kk` |
| `ClientUIImageControl` | 图片 | 96 | `mhtakr07vej4` |
| `ClientUIAnimationControl` | 界面动效 | 98 | `mhtakr07vej4` |
| `ClientUIFullscreenAnimationControl` | 全屏界面动效 | 99 | `mhtakr07vej4` |
| `ClientUIPresetButtonControl` | 预设按钮 | 93 | `mhdbkf04v6y8` |
| `ClientUIKeyHintControl` | 按键提示 | 95 | `mh265urgupye` |
| `ClientUICursorEventAreaControl` | 光标检测区域 | 85 | `mhd4fxr5v6la` |
| `ClientUIGridScrollerControl` | 网格视窗 | 92 | `mhfkrr0i7gds` |
| `ClientUIReferenceControl` | 模板引用控件 | 89 | `mhucb6reudwm` |

- 客户端脚本生命周期（官方固定名称，仅这些合法）：
  `OnInit / OnStart / OnEnable / OnDisable / OnUpdate / OnLevelUpdate / OnDestroy`。
  脚本映射需在「客户端脚本资源管理器」建立映射才会被打包上传；运行时通过控件模板索引（`prefabIndex`）拿运行时 ID。
- 补间：`game.Tween(obj, tweenDataTable, duration)` / `game.TweenSequence()`，31 种 `Enum.EaseType`
  （Linear/InSine/…/InOutBounce）。
- 信号桥：客户端→服务器用 `game.ServerSignal(name):AddXxx():SendSignal()`；服务器→客户端用 7.1 节点
  「发送客户端脚本信号」，脚本用 `script:RegisterServerSignalHandler` 监听。联机延迟最低 100ms（官方说明）。
- 宿主 xgenshin-ts 已有 `assets:ui create --type client-<kind>` / `assets:scripts`；缺的是「设计 → Lua 生成与校验」，
  由本模块 + generate 补（见 `research/千星知识图谱/learn-lua71/能力缺口.md` 设计缺口 #8/#9/#10）。

## 6. 确定性保证

- 不写入时间戳（`analyzedAt` 只在显式传参时写入；`scaffoldToFile` 无时间字段；`buildReport` 无 generatedAt）。
- 所有集合顺序来自确定性来源：文件排序、源数据顺序、`Object.keys` 顺序、显式排序（localization 按 key、requires 按字典序）。
- 知识库只影响可选审计字段与校验，不引入随机；同一游戏 + 同一知识库 → byte-identical。
- 测试 `convert` 两次、`scaffold` 两次、落盘文件两次均做 byte 级比较。

## 7. 如何扩展

1. **新增内容源**（如 `shop.js`）：在 `spec.mjs` 的 `CONTENT_SOURCES` 增条目（names/exports/required/normalize），
   convert 里加对应映射与覆盖特性；记得同步测试夹具与 `FEATURES`。
2. **新增 GF→千星映射**：在 `map.mjs` 的 `GF_TO_QIANXING` 增条目（必须带官方 docId），
   如需节点图模板则加 `LOGIC_TEMPLATES` 并让 generate 认识 templateRef。
3. **新增 HUD 元素**：`map.mjs` 的 `HUD_ELEMENTS` 增元素 → 控件组合；convert 无需改。
4. **新增覆盖特性**：`coverage.mjs` 的 `FEATURES` 增 key（status 三选一），convert 里按 spec 内容声明 `active`。
5. **新增客户端控件/生命周期/节点**：更新 `blueprint/constants.mjs` 与 `qianxing/knowledge/`（带 docId），
   校验会自动采用知识库优先、常量兜底；7.1 新节点等宿主 definitions 重生成后再补。
6. **契约扩展**：schema 只允许 **additive**（新增可选字段）；破坏性变更必须先报告 Lead 并升 `contractVersion`。
7. **收紧限制**：在 `knowledge/limits.json` 增 `thresholds`（数值）即可让 convert/validate 同时生效。

## 8. 验证

```bash
# 两个目标测试（本模块验收）
node --test test/qianxing-blueprint.test.js test/qianxing-convert.test.js

# 命令行（集成分支已接线）
node bin/forge.mjs qianxing scaffold <game-dir> --write   # 写 qianxing/spec.json
node bin/forge.mjs qianxing build <game-dir> --json        # scaffold→convert→generate
node bin/forge.mjs qianxing validate <game-dir> --gate     # 校验产物蓝图
```

测试覆盖：模板工程 + 夹具游戏 + 真实游戏（可选，存在则跑）的 scaffold→convert→validate 全绿；
错误用例（重复 id/悬空引用/超限/非法控件/非官方生命周期/覆盖篡改）被捕获；JSON 往返与 byte-identical 确定性；
知识库缺失容错；静态解析降级；生成层边界（nodes/connections 空数组、indexIds prefabIndex 为 null）。

## 9. 已知限制 / 待续

- 节点图节点/引脚、Lua 正文、.gia 产物由 Q6 generate 填充；本模块只给骨架与校验。
- 真实编辑器导入/挂载验收仍是最终标准；本模块的「supported」表示「有文档依据的概念映射」，不替代真机验收。
- 遥测/动态难度是明确的平台缺口（unsupported + mitigation），不会假装支持。
- 像素资产不能自动转 3D 模型：资产层给「需求清单 + 2D 图标可用 + 白盒原型」路径。
- `.example.js` 模板内容的推断只作演示；真实游戏需替换内容模块后重新 scaffold。

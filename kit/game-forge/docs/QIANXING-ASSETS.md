# QIANXING-ASSETS · 千星资源目录 → 选型清单 → 生成器引用

> 模块：`qianxing/assets`（任务卡 T-20261204-27；合流前为 lua 线 T-20261204-13，P0.5 重编号）
> 状态：v0.1（2026-12-05）· 目录同步与搜索/选型/引用链路已通；**运行时 id 映射未在编辑器/真机验证**
> 数据来源：DSH 插件 ugc-asset-search-dsh-plugin（作者 xiaomoL444）同步到本机的目录缓存。

一句话：把「千星目录里搜到的音效/特效/背景音乐」变成**一份带依据的选型清单**，再产出生成器与 Lua
可直接消费的 `assetId` 引用（`asset-refs.json/lua/md`）。目录缓存本身**不入库**（54MB），仓库只保留
schema、CLI/模块代码、fixture 子集与示例清单。

## 1. 边界与事实

| 项 | 事实 |
| --- | --- |
| 目录资源类型 | **sound 1997 / effect 3193 / bgm 188（合计 5378）**，release `2026-10-09-21-05-50`（2026-12-05 首次同步） |
| 缓存位置 | `%USERPROFILE%\.cache\ugc-asset-search-v1\catalog.json`（54,787,322 B，schema=1）；可用 `UGC_ASSET_CATALOG` 覆盖 |
| 图片资源 | **目录不含图片**：图片/静态图（100001 矩形 / 100002 圆 / 100003 三角等）只能手工登记为 `kind=image` |
| 预览链接 | 由缓存推导：sound→`…/SoundEffectPlayer/audio/<id>.mp3`；effect→`…/EffectPlayer/{icon,webm,audio}/…`；bgm→网易云 song 页 + 封面。仅供挑选，不保证长期可用 |
| 运行时映射 | **未验**：目录 id 是否等于 `game.PlayAudio2D(audioId)` 的 audioId、是否等于界面动效 `animationId`、如何进关卡音乐配置；清单里 `verified` 一律默认 false |
| 非确定性/离线 | 目录是只读快照；搜索是本地确定性关键词评分（不联网、不调用插件） |

## 2. 同步与状态

同步走 DSH 工具（非本仓库）：

```
miliastra_assets { action: "status" }   → { needsSync: true/false, cacheDir, release, counts }
miliastra_assets { action: "sync" }     → 首次约 54MB；完成后返回 release + counts
```

本仓库 CLI（零依赖，只读缓存）：

```bash
node qianxing/assets/cli.mjs status            # 缓存/release/数量/needsSync；缺失时退出码 3
node qianxing/assets/cli.mjs status --json
forge qianxing assets status                   # forge 转发（同上）
```

缺失时输出安装/同步指引；CI 或离线环境可用 `--catalog <fixture.json>` 指向测试子集。

## 3. 搜索 → 预览 → 入清单

### 3.1 搜索（本地 CLI）

```bash
# 关键词 + 类型过滤；--exclude 排除上一轮展示过的 id；--limit 默认 15
node qianxing/assets/cli.mjs search --query "按钮 点击" --kind sound --limit 6
node qianxing/assets/cli.mjs search --query "闪光 光晕" --kind effect --limit 6
node qianxing/assets/cli.mjs search --query "轻快 日常" --kind bgm --limit 5
# 单条详情 / JSON
node qianxing/assets/cli.mjs show --id sound:50884
node qianxing/assets/cli.mjs search --query "爆炸" --json
```

评分规则（确定性）：标题精确 120 / 标题包含 60 / 关键词 40 / 描述 20 / 详细描述 10 / 用途建议 10 / 音轨描述 10，
多 token 累加；同分按标题/id 排序。

### 3.2 预览（可感知）

- DSH 里用 `miliastra_assets` 的 search/details，结果**自带卡片**（图片/视频/音频/音乐播放器）。
- 本地 CLI 输出 `href`（官方工具页）+ `media`（推导 URL），可直接点开/贴给用户试听试看。
- 入清单前至少看一条证据：名称、描述、关键词、试听/试看结论之一，写进 `rationale`。

### 3.3 入清单

```bash
node qianxing/assets/cli.mjs pick \
  --selection qianxing/assets/examples/icon-256/assets-selection.json \
  --id sound:50884 --slot ui.click \
  --purpose "按钮/图标点击确认音" \
  --rationale "名称含「按钮点击」；描述「单次短促清脆点击，快速衰减」；关键词 短促/清脆/点击声"

# 图片类没有目录资源，手工登记游戏内图片/静态图 id
node qianxing/assets/cli.mjs pick --selection <file> --kind image --asset-id 100002 \
  --slot ui.icon.static --purpose "GIA 图元静态图（圆）" --rationale "容器节点模板图元使用静态图 100002"
```

清单 schema：`qianxing/knowledge/asset-selection.schema.json`。关键约束：

| 字段 | 规则 |
| --- | --- |
| `slot` | 用途槽位，`^[A-Za-z][A-Za-z0-9_.-]{0,63}$`；清单内唯一（同资源不同用途用 `alias.*` 槽位） |
| `kind` | `sound` / `effect` / `bgm` / `image` |
| `resourceId` | `<kind>:<数字id>`；`image` 为手工登记 |
| `assetId` | 生成器/Lua 只消费这个正整数 |
| `rationale` | **必填**：名称/描述/关键词/试听结论，一句话 |
| `verified` | 是否已编辑器/真机验证；默认 false，验证后再改 true |

## 4. 引用产出（生成器 / Lua）

```bash
node qianxing/assets/cli.mjs emit --selection <file> --out <dir>
# → asset-refs.json（稳定引用 + picks + integration 说明）
# → asset-refs.lua（可直接 require 的 Lua 表）
# → asset-refs.md（人读表格 + 运行时映射注意事项）
```

Lua 片段形态：

```lua
local ASSET_REFS = {
  sound  = { ['ui.click'] = 50884 },
  effect = { ['ui.icon.pop'] = 26 },
  bgm    = { ['scene.bgm'] = 10006 },
  image  = { ['ui.icon.static'] = 100002 },
}
```

生成器接入（`forge qianxing build`）：

```bash
node bin/forge.mjs qianxing build <game-dir> --assets <selection.json> --out <out-dir>
# 产物新增 assets/asset-refs.json / asset-refs.lua / asset-refs.md
# report.json 的 counts.assetRefs 计数
```

程序化接入：`generatePackage(blueprint, outDir, { assetSelection: "<file or object>" })`。

## 5. 运行时映射（全部未验，先记录候选）

| kind | 候选用法 | 验证状态 |
| --- | --- | --- |
| sound | `game.PlayAudio2D(assetId)`；目录 id 是否即编辑器 audioId | 未验（需编辑器音效配置/真机） |
| effect | 界面动效控件 `animationId` 或编辑器特效配置 | 未验（需差分确认 id 体系） |
| bgm | 关卡声音配置里的背景音乐 id | 未验 |
| image | 编辑器图片库/静态图 id（100001-100003） | 静态图 id 已在 GIA 中真实使用；图片库引用未验 |

> 报告口径：只写「候选 id + 未验证」，不得写「资源已接入游戏成功」。验证方式：编辑器配置后保存 .gil
> 做差分（root9/root50），或真机日志/试听读数。

## 6. 示例（已入库）

`qianxing/assets/examples/icon-256/`：图元拟合模板 demo 的资源选型

| 文件 | 内容 |
| --- | --- |
| `assets-selection.json` | 4 条：音效 `sound:50884`（ui.click）、特效 `effect:26`（ui.icon.pop）、音乐 `bgm:10006`（scene.bgm）、图片 `image:100002`（ui.icon.static） |
| `asset-refs.json / .lua / .md` | emit 产物 |

重建：

```bash
node qianxing/assets/cli.mjs validate --selection qianxing/assets/examples/icon-256/assets-selection.json
node qianxing/assets/cli.mjs emit --selection qianxing/assets/examples/icon-256/assets-selection.json \
  --out qianxing/assets/examples/icon-256
```

## 7. 测试

```bash
node --test test/qianxing-assets.test.js
```

覆盖：目录解析/规范化（fixture 9 条）、搜索排序与过滤、清单校验正负例、CLI 全链路（status/search/pick/
emit/validate、exit 0/1/2/3）、生成器接入产物与计数、真实目录存在时不崩。

## 8. 已知限制

- 目录无图片资源；image 类需手工登记。
- 预览 URL 为缓存结构推导，OSS/工具页变更可能失效。
- 运行时 id 映射未验证（见 §5）。
- 54MB 目录缓存不入库；仓库只带 9 条 fixture 子集（`qianxing/assets/fixtures/catalog-sample.json`）。
- BGM 媒体字段是网易云链接（插件行为），仅用于预览。

## 9. 来源与许可

- 目录数据：ugc-asset-search-dsh-plugin（xiaomoL444）；本仓库只读本机缓存，不重新分发全量目录。
- 官方入口：千星奇域编辑器资产导入/音效配置文档（见 qianxing/knowledge/sources.json 与插件说明）。

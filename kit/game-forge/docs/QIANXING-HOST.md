# QIANXING-HOST · 宿主工具链集成（xgenshin-ts）

> 模块：qianxing/host/ ｜ 任务卡：project/tasks/T-20261204-07.json ｜ 分支：feat/qianxing-host
> 宿主：xgenshin-ts（TheTouYu/genshin-ts fork，master@4b2e262d，2026-12-02，MIT）｜本机只读核对：E:/h/genshin-ts（知识库 sources.json.hostCommit=4b2e262d）
> 能力矩阵（机器可读）：qianxing/knowledge/host-capabilities.json ｜ 测试：test/qianxing-host.test.js
> 官方文档语料：/root/workspace/research/qianxing-docs/；客户端 API 锚点 mhtakr07vej4（客户端控件API文档）

## 1. 定位：分工与不重造

xgenshin-ts 已经把 **GIA/GIL 编解码、地图创建/写回、节点图编译注入、assets:* CLI、服务器控件体系**做到最强。
本模块只做它没有（或没做全）的那层，宿主能力一律通过子进程调用：

| 能力 | 承担方 | 本模块做法 |
| --- | --- | --- |
| .gia/.gil 编解码、地图创建/写回 | xgenshin-ts | 不实现；需要时调 assets:* / maps:* |
| 节点图编译（TS→GS→IR→GIA）、注入 | xgenshin-ts | createProject 生成 gsts 工程；compileProject/injectProject 调 CLI；validateArtifacts 校验产物 |
| 服务端控件体系、实体/地形/资产 | xgenshin-ts | 只产 blueprint/清单/手册 |
| 11 类客户端控件（容器节点 + 10 类） | xgenshin-ts（create/子树模板）+ 本模块（控件树/属性清单/Lua） | planClientUiCommands 产 CLI 命令；属性写回列手工步骤 |
| 客户端 Lua 脚本、Tween/序列/31 缓动、信号桥 | 本模块（宿主只登记文件） | generate/lua.mjs 生成 + 白名单校验；宿主 assets:scripts 登记/挂载 |

**红线**：不内嵌宿主源码、不复制 .gia 编码、不在 game-forge 内 npm install、不要求宿主出现在 game-forge 依赖里。

## 2. 集成契约

1. **零运行时依赖**：qianxing/host/*.mjs 只用 node:fs / node:child_process / node:path（Node >= 20）。
2. **子进程边界**：真实执行只有一种方式 ——
   node <xgenshin-ts>/bin/gsts.mjs -c <project>/gsts.config.ts [--noinject]
   - 编译（不注入）：带 --noinject；
   - 注入：不带 --noinject，由 gsts.config.ts 的 inject 决定目标 .gil（gameRegion/playerId/mapId/nodeGraphId）。
3. **结构化降级**：宿主缺失/未构建/超时/命令失败都返回对象（ok:false + skipped? + reason + warnings），**不抛未捕获异常**；调用方（generate/manual/pipeline）据此降级为「工程源码 + 手册」。
4. **不代构建**：本模块不会 npm install/build 宿主；未构建时 built=false 并给构建提示。
5. **确定性**：createProject 产物只由 blueprint 决定（无时间戳/随机数）；stub 假产物同输入重复运行字节一致。
6. **env 模式**：QIANXING_HOST_STUB=<dir> 时 compileProject/injectProject 改走 stub.mjs，供测试/演示，不污染真实宿主。

## 3. 探测：detect.mjs

```js
import { detectHost } from './qianxing/host/detect.mjs';
const host = await detectHost();               // 或 detectHost({ root: "/path/to/xgenshin-ts" })
// host.found / root / commit / version / built / commands / clientControlsSupport / warnings
```

- **探测顺序**：显式 root（显式即唯一，不静默回退）→ env QIANXING_HOST → /root/workspace/xgenshin-ts、/root/workspace/genshin-ts → node_modules/genshin-ts（自 cwd/本模块逐级向上）。
- **判定为宿主**：存在 bin/gsts.mjs 或 src/cli/gsts.ts，或 package.json name 含 genshin-ts。
- **commands[] 来源**：src/cli/gsts.ts 的 program.command(...)（4b2e262d：40 个，含 23 个 assets:*，行号见 host-capabilities.json.host.commands）；源码不可读时回退 docs/docs/zh/doc/cli/commands.md，再回退内置列表并告警。
- **built**：dist/src/cli/gsts.js 是否存在（bin/gsts.mjs 的 import 目标）；gstsBin 指向 bin/gsts.mjs。
- **clientControlsSupport**：源码级快照（不执行宿主）——类型码来自 ui/src/client-kinds.ts（84/85/89/91/92/93/94/95/96/98/99）、create donor 来自 ui/src/create-donors-client-controls.ts（10 类）、容器子树命令来自 src/cli/assets_ui_container.ts、Lua 登记来自 src/cli/assets_scripts.ts、which=70 模板导入来自 src/cli/sim_import.ts（--apply，4b2e262d 已实现；368-380 的「缺实现」注释已过时）。
- 兼容：detectHost() 返回「可 await 的 thenable 对象」，await detectHost() 与同步读字段都成立；JSON.stringify 只序列化字段（pipeline 写 host-report.json 安全）。
- 同步版本 detectHostSync() 供 compile/inject 内部使用。

## 4. 工程生成：createProject(blueprint, outDir)

工程落在 <outDir>/host-project/（与 blueprint.host.projectDir 约定一致）：

    host-project/
      gsts.config.ts          # compileRoot/entries/outDir/inject{gameRegion,playerId,mapId,nodeGraphId}（注入用）
      gsts.compile.config.ts  # 无 inject 的编译专用配置（纯编译用；无游戏安装的 Linux/CI 也可编译）
      qianxing-project.json   # 工程 manifest：inject/nodeGraphs/clientUi/lua/expectedArtifacts（默认 [] = 走 dist/**/*.gia 通配，不固化具体文件名）
      logic-plan.json         # 服务端节点图逻辑计划（generate/project.mjs 据此写 src/）
      resources.json          # 宿主消费资源清单：node-graph / lua-script / client-ui
      src/index.ts            # 入口占位（generate/project.mjs 替换）
      src/README.md
      README.md               # 构建/编译/注入命令

- inject 四位缺省 fallback：gameRegion=China、playerId=0、mapId=0、nodeGraphId=0，并逐项 WARN —— **真注入前必须按真实地图/节点图改**。
- 客户端侧节点图（side=client）不进服务端 logic-plan；客户端控件/Lua 由 generate/clientui.mjs、generate/lua.mjs 产出，宿主只负责落盘/登记。
- 返回 { projectDir, files, warnings, manifest }。

## 5. 编译 / 注入 / 校验

```js
import { compileProject, injectProject, validateArtifacts } from './qianxing/host/xgenshin.mjs';
const compiled = compileProject(projectDir);        // { ok, skipped?, reason?, exitCode, artifacts, stdout, stderr?, warnings }
const injected = injectProject(projectDir);         // 同构；config 无 inject 时 skipped(reason=inject-not-configured)
const validated = validateArtifacts(projectDir);    // { ok, artifacts, missing, expected, gia, hasGia, warnings }
```

- 编译配置分离：compileProject 优先用 gsts.compile.config.ts（无 inject）。原因=宿主批量模式即使 --noinject，只要 gsts.config.ts 带 inject 也会 resolveGilTarget 读信号注册表（src/cli/gsts.ts:614），无游戏安装的机器会直接失败；编译结果带 configUsed 便于排查。
- 超时：compile 默认 120s、inject 默认 180s（options.timeoutMs 可调）；超时返回 reason=timeout。
- 输出透传：stdout/stderr 截断到尾部 20KB，结构化返回；错误码来自子进程 exitCode。
- validateArtifacts 判定 = **manifest 显式 expectedArtifacts（若有）全部命中 且 dist 下至少 1 个 .gia**；默认期望是 `dist/**/*.gia`（宿主真实产物是 `dist/src/game.gia`，2026-12-07 P0 取证 667B + game.json 1193B；旧的 `dist/src/index.gia` 默认会把正确产物判红，已修为通配）。createProject 写 manifest 时 expectedArtifacts 默认 `[]`（空 = 不声明显式期望，走通配）；需要固定命名时人工/调用方填，支持 `*` 与 `**`。返回 `gia[]/hasGia` 便于门禁区分「有产物但显式期望缺失」与「0 产物」；0 个 .gia 时 warnings 明确「假绿判据：exit 0 不等于有产物」。
- `forge qianxing build --compile` 退出码（2026-12-07 修假绿）：成功 0；宿主未找到/未构建/编译能力不可用 → 3；编译尝试后失败或 `dist` 下 0 个 .gia → 1（stderr 一行可执行原因）。未带 `--compile` 时恒 0。`--json` 的 report 带 `compile/compileRequested/exitCode`（`compileExitCode()` 纯函数 + `QIANXING_BUILD_EXIT_CODES`），门禁消费方用 `report.exitCode` 或 `compile.validated.gia===0` 判假绿。
- stub 模式（QIANXING_HOST_STUB）下 compile/inject 会 spawn stub.mjs（假 CLI 子进程）写确定性假 .gia/日志；子进程失败自动回退进程内 stub。

## 6. env 变量

| 变量 | 作用 | 缺省 |
| --- | --- | --- |
| QIANXING_HOST | 宿主仓库路径（detect 候选） | 无（走已知路径/node_modules） |
| QIANXING_HOST_STUB | 设为目录即启用假宿主模式；该目录写 last-run.json 标记 | 未设置 = 走真实宿主 |

## 7. 蓝图 → CLI 命令映射（纯函数，不执行）

planClientUiCommands(blueprint) / planScriptCommands(blueprint) 只产命令数组，供 generate/manual/pipeline 渲染手册或后续执行：

| 蓝图节点 | 规划命令（宿主 CLI） | 说明 |
| --- | --- | --- |
| ui[].controls[] 容器（ContainerControl / client-container） | gsts assets:ui create --type client-container --on layout:<布局ID> [--name <名>] | 两件套（容器组 f502=23+82 + 容器节点 86+91）；布局 f503 尾部追加 |
| ui[].controls[] 10 类控件 | gsts assets:ui create --type client-<kind> --on container:<容器节点ID> [--name <名>] | kind 由官方类名映射（TextBoxControl→client-textbox 等 11 类） |
| ui[].clientScript / controls[].script | gsts assets:scripts register --name <id> --path <lua> | 登记 f50 + external_lua_file；挂载 assets:scripts mount --host <控件guid> --script <脚本guid> 需控件 guid，计划阶段用 mapping.md 占位 |
| 面板属性（position/size/文本/四态图标/行列/动效资源…） | 无 CLI 参数（见 §8 属性覆盖缺口） | 进 client-ui/mapping.md 手工步骤 |

占位约定：编辑器分配的数字 ID（布局/容器节点/控件/脚本 guid）在计划里写成 <布局ID>、<panelId:controlId:容器节点ID>；由 mapping.md 回填后人工执行或 generate 后续自动执行。

## 8. 宿主能力矩阵摘要（11 类客户端控件）

完整 11 行（含 evidence 行号/官方 doc id/ourPlan）见 qianxing/knowledge/host-capabilities.json。
官方来源：容器节点 mh3qqq9xc102、文本框 mhnltrr3g966、文本视窗 mhv38jig94kk、图片 mh2oih9jou22、界面动效 mh2iyk9fa4gy、全屏界面动效 mhbn4i09l5ns、预设按钮 mhdbkf04v6y8、按键提示 mh265urgupye、光标检测区域 mhd4fxr5v6la、网格视窗 mhfkrr0i7gds、模板引用控件 mhucb6reudwm；总览 mhbgxf0nynww；API mhtakr07vej4。

| # | 控件 | 宿主 kind / 类型码 | create | hostSupport | 缺口 |
| --- | --- | --- | --- | --- | --- |
| 1 | 容器节点 ContainerControl | client-container / 91（组 23+82） | create --type client-container + 子树 discover/instantiate/save-template | supported | 单控件属性面 |
| 2 | 文本框 TextBoxControl | client-textbox / 84 | create --type client-textbox | partial | 文本/字号/颜色/对齐/手柄 |
| 3 | 文本视窗 TextWindowControl | client-textwindow / 94 | create --type client-textwindow | partial | 滚动参数 |
| 4 | 图片 ImageControl | client-image / 96 | create --type client-image | partial | 素材/遮罩/手柄 |
| 5 | 界面动效 UIAnimationControl | client-animation / 98 | create --type client-animation | partial | 动效资源/播放参数 + 无 Tween |
| 6 | 全屏界面动效 FullscreenUIAnimationControl | client-fullscreen-animation / 99 | create --type client-fullscreen-animation | partial | 全屏动效资源 |
| 7 | 预设按钮 PresetButton | client-button / 93 | create --type client-button | partial | 四态图标+文本 |
| 8 | 按键提示 UIKeyHintControl | client-keyhint / 95 | create --type client-keyhint | partial | 键位映射 |
| 9 | 光标检测区域 CursorEventArea | client-cursor-area / 85 | create --type client-cursor-area | partial | 区域几何/穿透 |
| 10 | 网格视窗 GridScrollerControl | client-grid / 92 | create --type client-grid | partial | 行列/单元格/滚动 |
| 11 | 模板引用控件 ReferenceControl | client-reference / 89 | create --type client-reference | partial | 引用目标；模板导入走 sim:import --apply |

> 重要纠偏：research/千星知识图谱/learn-lua71/能力缺口.md（2026-09-30）的 #8 客户端控件容器/#9 Lua 资产已被宿主 10-23/10-28 UI 命令层部分关闭；本矩阵按宿主 master 源码重新定级，不照抄旧结论。

### 8.1 当前真实缺口（收敛后 5 项设计缺口 + 7 项版本缺口）

| 缺口 | 状态 | 收敛说明 |
| --- | --- | --- |
| G1 客户端控件属性/字段覆盖率 | partial | create 只传 kind/surface/--id/--name；update 通用分支可改 name/content/position/size，但 --font-size/--align 只放行服务端 textbox/input-box/message-queue，client-* 字段形态未验证；四态/行列/动效资源/键位仍需手工（assets_ui.ts:1065-1121, 1451-1465） |
| G2 客户端控件模板内创建/批量 | partial | 容器子树 discover/instantiate/save-template 有；GIA which=70 模板可由 sim:import --apply 导入（sim_import.ts:744-860）；模板内批量多控件与幂等/回滚仍缺 |
| G3 客户端 Lua 生成与校验 | missing | 宿主 assets:scripts 只登记 f50/external_lua_file/f74 挂载；TS→Lua、API 白名单、脚本映射/变量、沙箱校验均无（assets_scripts.ts:1-10,47-66） |
| G4 补间/序列/31 缓动 | missing | 官方 Tween/TweenSequence/EaseType（mhtakr07vej4 §补间动画）宿主零覆盖；本模块 Lua 层封装 + 白名单 |
| G5 客户端↔服务器信号桥 | partial | 客户端图体系在位；「发送脚本信号/发送客户端脚本信号」节点属 7.1 版本缺口 #1/#2 |

版本缺口 7 项（全部待宿主 definitions 由正式服资源 npm run gen 重生成后自动进入类型面，无需本模块开发）：
发送脚本信号节点、发送客户端脚本信号、受击/攻击命中「是否暴击」输出、发起攻击「能力单元所属实体」入参、
角色禁止移动（不含冲刺）、复杂造物浮空、镜头忽略碰撞。
证据与官方出处（BV 视频 + 0 命中 grep）见 host-capabilities.json versionGaps。

7.2 新能力（复杂造物 mhb8nl0w8cao、拍照功能 mhs2w008wf14 更新日志）与本模块边界无关，仅记录不排期。

### 8.2 ClientUI 层级根（87/88）与占位 ID 规则（4b2e262d 新增/固化）

| 规则 | 宿主事实 | 证据 |
| --- | --- | --- |
| 层级根族号 | 87=ClientUIRootHierarchyRoot（实例树）、88=ClientUIPrototypeHierarchyRoot（模板树） | ui/src/container-subtree.ts:734-741 |
| 缺根的后果 | 编辑器首次打开会自建两条根，并丢弃/重编号客户端容器子树（挂载随之丢失） | ui/src/container-subtree.ts:775-790 |
| maps:init | 初始化骨架后检查 87/88，缺根时从 resources/client-ui-root-donor.gil（或 --system-donor）只读克隆补齐；目标 root9 的 UI 记录数多于模板时拒绝覆盖，需 --force | src/cli/gsts.ts:1435-1490 |
| client-container create | 先预检 87/88；有 --system-donor/默认 donor 则补，否则 fail-closed | src/cli/assets_ui.ts:1127-1163 |
| sim:import --apply | 缺根时 fail-closed，需 --root-donor <含根地图.gil> 或先由编辑器打开保存一次 | src/cli/sim_import.ts:942-956 |
| container instantiate | 缺根默认 fail-closed；--system-donor 补根，--allow-missing-roots 才 WARN 继续 | src/cli/assets_ui_container.ts:304-335 |
| 安全 ID 段 | 新建 root9 记录 ID 必须 >= 1073742500（CONTAINER_SAFE_ID_FLOOR），否则被编辑器动态重分配 | ui/src/container-subtree.ts:42,636-638 |
| 占位子控件 | 空容器节点会被编辑器保存时剪掉；必须补 gsts_anchor，1×1、位置 (-2000,-2000)，写进 f503 成员表且 f504 指回容器 | ui/src/container-subtree.ts:654-728 |
| 占位符不猜 | 计划/手册中的布局/容器节点/控件/脚本 guid 用 <...> 占位，必须从 CLI 回读或编辑器回填；plan 的 {gil} 等占位符 fail-closed | qianxing/plan.mjs + mapping.md 规则 |

## 9. 宿主前置构建（一次性，宿主仓库内）

    cd E:/h/genshin-ts
    npm ci
    npm run build          # 产出 dist/src/cli/gsts.js，之后 bin/gsts.mjs 才可执行

- 本模块不代跑构建；未构建时 detectHost().built=false，compile/inject 返回 reason=host-not-built 并提示该命令。
- **构建证据（legacy，065966a4 时代）**：npm ci 205 包约 7s + npm run build 约 123s，产出 dist/src/cli/gsts.js（88.9KB，node v24.22.1）。4b2e262d 本机只读核对 bin/gsts.mjs + dist/src/cli/gsts.js 均存在，未重跑构建。
- **真实 E2E 证据（legacy，065966a4 时代；4b2e262d 未重跑）**：detect found=true/built=true/commit=065966a4/commands=40 → createProject（8 文件，含 gsts.compile.config.ts）→ compileProject 走编译专用配置 8.7s，产出 dist/src/index.gia(382B)+index.gs.ts+index.json（宿主日志 [ok] .gia id=1073741825）→ validateArtifacts ok=true missing=[]；可选测试 QIANXING_TEST_REAL_HOST=1 真实 E2E 亦通过（6.45s）。
- **注入部署前提**：injectProject 在 Linux/无游戏安装环境会结构化失败（宿主需要 Windows/WSL 的 LOCALAPPDATA + BeyondLocal 地图；错误 [error] LOCALAPPDATA not found / BeyondLocal folder not found）——这是宿主部署前提而非本模块缺陷；Windows/WSL + 真实地图上补验收。
- 若 10 分钟内构建未完成（网络/磁盘），记录为待续，不阻塞本模块交付（stub 测试已覆盖命令行契约）。

## 10. 版本漂移风险与应对

| 风险 | 表现 | 应对 |
| --- | --- | --- |
| 宿主 master 前移，CLI 参数/命令变更 | compile/inject 失败或命令缺失 | detect 记录 commit/commandsSource；矩阵记录 commit 4b2e262d；升级宿主后跑 test/qianxing-host.test.js + forge qianxing host detect；test/qianxing-knowledge.test.js 对 hostCommit 漂移只告警 |
| dist 缺失/构建失败 | built=false | 结构化降级为工程源码 + 手册；不静默失败 |
| 客户端控件类型码变化 | clientControlsSupport.kinds 与 11 不一致 | detect WARN；矩阵测试断言 11 行 |
| 属性命令面演进（update client-*） | 手工步骤可自动化 | 等宿主提供后更新 host-capabilities.propertyCoverage + planClientUiCommands 增加 edit 阶段 |
| 7.1 definitions 未同步 | 版本缺口节点/属性不可生成 | 标记 versionGaps pending-host-definitions，产物侧不生成 |
| 宿主目录变体（npm 包 node_modules/genshin-ts） | 探测不到 | env QIANXING_HOST 或 detectHost({root}) 显式指定；显式即唯一不改道 |
| 无游戏安装的 Linux/CI 环境 | 纯编译可跑（compile config 无 inject）；注入报 LOCALAPPDATA/BeyondLocal | 编译/注入配置分离；错误结构化返回；注入留到 Windows/WSL + 真实地图验收 |

## 11. 快速验证

    # 探测（JSON 可读）
    node -e "import('./qianxing/host/detect.mjs').then(async m => { const d = await m.detectHost(); console.log(JSON.stringify({found:d.found, root:d.root, commit:d.commit, built:d.built, commands:d.commands.length, cc:d.clientControlsSupport?.status}, null, 2)); })"

    # 测试（只跑目标测试，不跑全量 npm test）
    node --test test/qianxing-host.test.js

    # 经由 Lead 的 CLI（已接线时）
    node bin/forge.mjs qianxing host detect --json

## 12. 来源与证据

- 宿主源码（master@4b2e262d）：src/cli/gsts.ts（命令面 + maps:init 87/88 根合并）、src/cli/assets_ui.ts（客户端控件/容器 create + 根预检）、src/cli/assets_ui_container.ts（容器子树）、ui/src/client-kinds.ts（类型码）、ui/src/create-donors-client-controls.ts（10 类 donor）、src/cli/assets_scripts.ts（Lua 资产）、src/cli/sim_import.ts（which=70 模板导入 applyGiaPackage:744-860）、ui/src/container-subtree.ts（87/88 根 + gsts_anchor 占位 ID）、ui/DESIGN.md 与 ui/mappings.md（Surface/命令面）。
- 官方文档：https://act.mihoyo.com/ys/ugc/tutorial/detail/<docId>（docId 见上表与 host-capabilities.json），语料快照 /root/workspace/research/qianxing-docs/。
- 历史缺口对照：xgenshin-ts/research/千星知识图谱/learn-lua71/能力缺口.md（#8/#9/#10 历史编号保留在 matrix.designGaps[].fromGapDoc；结论按源码重新定级）。

## 附录 A：pipeline host 段与 generate 手册引用 commands（核对结论）

- detectHost 返回完整 commands（40 条）与 clientControlsSupport；`node bin/forge.mjs qianxing host detect --json` 实测可读。
- 现状（qianxing/pipeline.mjs:89-97）：buildGame 把 host 段写入 blueprint 时只保留 {toolchain, root, version, built, projectDir}，**未带 commands/commandsSource/clientControlsSupport**；generate 手册若只读 blueprint.host 拿不到命令面。
- 可用通路：generatePackage(blueprint, outDir, {...options, host, compile}) 的 options.host 是完整 detect 结果（含 commands）；且 outDir/host-report.json 落盘完整结果。
- 建议（Lead/后续）：① pipeline 透传 commands/commandsSource/clientControlsSupport 到 blueprint.host（schema additionalProperties=true 允许）；或 ② generate/manual 显式从 options.host 读；③ 本模块 planClientUiCommands/planScriptCommands 可作为手册命令来源，不依赖 pipeline。
- generate/ 当前未就绪（qianxing/generate/index.mjs 不存在，Q6 未合并）：以上为接口层核对 + notes，不阻塞 Q4 交付。

## 13. 待续（v0.2 建议）

1. 真实 CLI 纯编译 E2E 已完成（见 §9）；**注入**需 Windows/WSL + 游戏安装 + 真实地图，待在该环境补 compile→inject→编辑器导入验收。
2. pipeline 透传 commands 到 blueprint.host（或 generate 从 options.host 读），让手册能引用宿主命令面（见附录 A）。
3. 宿主补齐客户端控件属性写回后，扩展 planClientUiCommands 的 edit 阶段（position/size/文本/四态/动效资源）。
4. 客户端控件模板（which=70）已由 sim:import --apply 落地；下一步做「模板内批量多控件 + 幂等/回滚」验收。
5. Lua 生成器（Q6 generate/lua.mjs）与白名单校验联调；Tween/31 缓动枚举来自 client-api.json。


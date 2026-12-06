# 客户端控件索引映射与挂载手册（千星奇域 7.2）

> 由 GameForge qianxing 生成（qianxing/generate/clientui.mjs）：从适配蓝图 ui 面板生成 11 类客户端控件树、
> 控件索引 id ↔ Lua 引用映射，以及宿主 CLI / 编辑器手工两条挂载路径。
> 官方依据：客户端控件 API mhtakr07vej4（https://act.mihoyo.com/ys/ugc/tutorial/detail/mhtakr07vej4）；
> 客户端控件和客户端脚本教程 mhbgxf0nynww（https://act.mihoyo.com/ys/ugc/tutorial/detail/mhbgxf0nynww）。

## 1. 总览

| 项 | 值 |
| --- | --- |
| 游戏 | 像素守塔人（pixel-tower-guard） |
| 编辑器版本 | 7.2（2026-11-04 更新） |
| 面板数 | 2 |
| 控件数 | 14 |
| 已给出数值索引 id 的控件 | 1 / 14 |
| 官方控件类覆盖 | 11 / 11 |
| 宿主命令来源 | host（../host/xgenshin.mjs） |
| CLI 命令数 | 14 |

控件类型分布：

| 控件 | 类名 | 数量 | 来源 doc |
| --- | --- | --- | --- |
| 容器节点 | ClientUIContainerControl | 2 | mhtakr07vej4 |
| 文本框 | ClientUITextBoxControl | 2 | mhtakr07vej4 |
| 文本视窗 | ClientUITextWindowControl | 1 | mhtakr07vej4 |
| 图片 | ClientUIImageControl | 1 | mhtakr07vej4 |
| 界面动效 | ClientUIAnimationControl | 1 | mhtakr07vej4 |
| 全屏动效 | ClientUIFullscreenAnimationControl | 1 | mhtakr07vej4 |
| 预设按钮 | ClientUIPresetButtonControl | 2 | mhtakr07vej4 |
| 按键提示 | ClientUIKeyHintControl | 1 | mhtakr07vej4 |
| 光标检测区域 | ClientUICursorEventAreaControl | 1 | mhtakr07vej4 |
| 网格视窗 | ClientUIGridScrollerControl | 1 | mhtakr07vej4 |
| 模板引用控件 | ClientUIReferenceControl | 1 | mhtakr07vej4 |

## 2. 两条挂载路径（CLI 优先，手工兜底）

### 2.1 宿主 CLI 路径（xgenshin-ts gsts assets:ui）

前提：宿主机（xgenshin-ts）已构建，.gil 地图存在并在 gsts.config.ts 配置 inject.mapId。
所有 create 默认 dry-run；确认候选后追加 --write --yes 写回（宿主自动备份）。

```bash
# 1) 界面布局：客户端控件容器（服务器控件）挂到布局
gsts assets:ui create --type client-container --on layout:默认布局 --name HUD 容器 --output candidate.gil
gsts assets:ui create --type client-container --on layout:默认布局 --name 结算容器 --output candidate.gil
# 2) 客户端控件容器画布：逐控件创建（父容器=客户端控件容器）
gsts assets:ui create --type client-textbox --on container:<hud:hud-root:容器节点ID> --name 分数 --output candidate.gil
gsts assets:ui create --type client-image --on container:<hud:hud-root:容器节点ID> --name 标题图 --output candidate.gil
gsts assets:ui create --type client-textwindow --on container:<hud:hud-root:容器节点ID> --name 波次横幅 --output candidate.gil
gsts assets:ui create --type client-grid --on container:<hud:hud-root:容器节点ID> --name 道具列表 --output candidate.gil
gsts assets:ui create --type client-keyhint --on container:<hud:hud-root:容器节点ID> --name 交互提示 --output candidate.gil
gsts assets:ui create --type client-button --on container:<hud:hud-root:容器节点ID> --name 开始按钮 --output candidate.gil
gsts assets:ui create --type client-cursor-area --on container:<hud:hud-root:容器节点ID> --name 光标层 --output candidate.gil
gsts assets:ui create --type client-animation --on container:<hud:hud-root:容器节点ID> --name 开场动效 --output candidate.gil
gsts assets:ui create --type client-fullscreen-animation --on container:<hud:hud-root:容器节点ID> --name 受击闪屏 --output candidate.gil
gsts assets:ui create --type client-reference --on container:<hud:hud-root:容器节点ID> --name 教程模板 --output candidate.gil
gsts assets:ui create --type client-textbox --on container:<result:result-root:容器节点ID> --name 结算标题 --output candidate.gil
gsts assets:ui create --type client-button --on container:<result:result-root:容器节点ID> --name 再来一次 --output candidate.gil
```

可用完整命令清单见 client-ui/host-commands.json（commands = 宿主 planner 输出或内置 fallback；fallbackCommands = 内置逐控件明细）。

### 2.2 编辑器手工路径（官方教程顺序，CLI 不可用时兜底）

| 步骤 | 编辑器路径 | 动作 | 验证 |
| --- | --- | --- | --- |
| 1 | 界面控件组管理 → 界面控件组库 | 确认存在「客户端控件模板」；11 类客户端控件从这里添加 | 能看到客户端控件模板库 |
| 2 | 界面控件组管理 → 界面布局 | 添加界面控件 → 新建成「客户端控件容器」（服务器控件） | 布局中出现容器控件 |
| 3 | 选中容器 → 画布设置 → 前往编辑 | 进入容器详情，按本表添加客户端控件并设置父子层级 | 控件树与第 3 节一致 |
| 4 | 客户端脚本资源管理器 → 客户端脚本映射 | 新建脚本映射并关联本地 lua/*.lua 文件（CLI 可用 gsts assets:scripts register） | 映射显示已关联本地文件 |
| 5 | 客户端控件容器节点 → 脚本页签 | 添加脚本：把主脚本挂到容器节点上（如 main.lua） | 脚本页签出现挂载记录 |
| 6 | 试玩 | 确认容器 active 且 visible；错误看日志面板「客户端脚本」页签 | 控件显示且脚本日志正常 |

> 规则：客户端控件容器隐藏/销毁时，其中客户端控件随之销毁；传送/断线重连后客户端控件回到初始状态，需自行恢复界面。

## 3. 控件索引 id ↔ Lua 引用映射

索引 id 是编辑器中每个客户端控件分配的数字「控件模板索引」。生成器在蓝图给出 indexId 时直接写入数字，否则保留
script:GetParam("<key>") 运行时读取路径：在「客户端脚本资源管理器 → 编辑脚本变量」里为每个控件建一个变量
（客户端控件ID 类型），试玩前填好对应模板索引即可。

### 3.1 面板 hud（战斗 HUD，surface=layout）

| 项 | 值 |
| --- | --- |
| Lua 脚本 | lua/hud.lua |
| 客户端控件容器 | hud-root（HUD 容器） |
| 布局 | 默认布局 |
| 控件数 | 11 |
| 信号桥 | 脚本→服务器 2 条；服务器→脚本 1 条 |

| 控件 | 类名 | 索引 id | Lua 引用 | 父控件 |
| --- | --- | --- | --- | --- |
| HUD 容器（hud-root） | ClientUIContainerControl | 待填（脚本变量） | IDX.hud_hud_root | - |
| 分数（score-text） | ClientUITextBoxControl | 100001 | IDX.hud_score_text | hud-root |
| 标题图（title-image） | ClientUIImageControl | 待填（脚本变量） | IDX.hud_title_image | hud-root |
| 波次横幅（wave-banner） | ClientUITextWindowControl | 待填（脚本变量） | IDX.hud_wave_banner | hud-root |
| 道具列表（inventory-grid） | ClientUIGridScrollerControl | 待填（脚本变量） | IDX.hud_inventory_grid | hud-root |
| 交互提示（hint-interact） | ClientUIKeyHintControl | 待填（脚本变量） | IDX.hud_hint_interact | hud-root |
| 开始按钮（start-button） | ClientUIPresetButtonControl | 待填（脚本变量） | IDX.hud_start_button | hud-root |
| 光标层（cursor-layer） | ClientUICursorEventAreaControl | 待填（脚本变量） | IDX.hud_cursor_layer | hud-root |
| 开场动效（intro-animation） | ClientUIAnimationControl | 待填（脚本变量） | IDX.hud_intro_animation | hud-root |
| 受击闪屏（fullscreen-flash） | ClientUIFullscreenAnimationControl | 待填（脚本变量） | IDX.hud_fullscreen_flash | hud-root |
| 教程模板（tutorial-ref） | ClientUIReferenceControl | 待填（脚本变量） | IDX.hud_tutorial_ref | hud-root |

对应 Lua 片段（生成于 lua/hud.lua）：

```lua
-- 索引变量声明（编辑器「编辑脚本变量」同名变量填控件模板索引）
IDX.hud_hud_root = script:GetParam("hud_hud_root") -- HUD 容器 (ClientUIContainerControl)
IDX.hud_score_text = 100001 -- 分数 (ClientUITextBoxControl)
IDX.hud_title_image = script:GetParam("hud_title_image") -- 标题图 (ClientUIImageControl)
IDX.hud_wave_banner = script:GetParam("hud_wave_banner") -- 波次横幅 (ClientUITextWindowControl)
IDX.hud_inventory_grid = script:GetParam("hud_inventory_grid") -- 道具列表 (ClientUIGridScrollerControl)
IDX.hud_hint_interact = script:GetParam("hud_hint_interact") -- 交互提示 (ClientUIKeyHintControl)
IDX.hud_start_button = script:GetParam("hud_start_button") -- 开始按钮 (ClientUIPresetButtonControl)
IDX.hud_cursor_layer = script:GetParam("hud_cursor_layer") -- 光标层 (ClientUICursorEventAreaControl)
IDX.hud_intro_animation = script:GetParam("hud_intro_animation") -- 开场动效 (ClientUIAnimationControl)
IDX.hud_fullscreen_flash = script:GetParam("hud_fullscreen_flash") -- 受击闪屏 (ClientUIFullscreenAnimationControl)
IDX.hud_tutorial_ref = script:GetParam("hud_tutorial_ref") -- 教程模板 (ClientUIReferenceControl)
```

本面板 CLI 创建命令：

```bash
gsts assets:ui create --type client-container --on layout:默认布局 --name HUD 容器
gsts assets:ui create --type client-textbox --on container:<hud:hud-root:容器节点ID> --name 分数
gsts assets:ui create --type client-image --on container:<hud:hud-root:容器节点ID> --name 标题图
gsts assets:ui create --type client-textwindow --on container:<hud:hud-root:容器节点ID> --name 波次横幅
gsts assets:ui create --type client-grid --on container:<hud:hud-root:容器节点ID> --name 道具列表
gsts assets:ui create --type client-keyhint --on container:<hud:hud-root:容器节点ID> --name 交互提示
gsts assets:ui create --type client-button --on container:<hud:hud-root:容器节点ID> --name 开始按钮
gsts assets:ui create --type client-cursor-area --on container:<hud:hud-root:容器节点ID> --name 光标层
gsts assets:ui create --type client-animation --on container:<hud:hud-root:容器节点ID> --name 开场动效
gsts assets:ui create --type client-fullscreen-animation --on container:<hud:hud-root:容器节点ID> --name 受击闪屏
gsts assets:ui create --type client-reference --on container:<hud:hud-root:容器节点ID> --name 教程模板
```

信号桥：

| 方向 | 信号 | 动作 | 说明 |
| --- | --- | --- | --- |
| 脚本→服务器 | start_game | 事件触发 | 开始按钮 → 服务器开始波次 |
| 脚本→服务器 | interact | 事件触发 | 交互键 → 服务器事件 |
| 服务器→脚本 | score_changed | set-text | 服务器节点图发送客户端脚本信号 |

### 3.2 面板 result（结算面板，surface=floating-page）

| 项 | 值 |
| --- | --- |
| Lua 脚本 | lua/result.lua |
| 客户端控件容器 | result-root（结算容器） |
| 布局 | 默认布局 |
| 控件数 | 3 |
| 信号桥 | 脚本→服务器 1 条；服务器→脚本 1 条 |

| 控件 | 类名 | 索引 id | Lua 引用 | 父控件 |
| --- | --- | --- | --- | --- |
| 结算容器（result-root） | ClientUIContainerControl | 待填（脚本变量） | IDX.result_result_root | - |
| 结算标题（result-title） | ClientUITextBoxControl | 待填（脚本变量） | IDX.result_result_title | result-root |
| 再来一次（retry-button） | ClientUIPresetButtonControl | 待填（脚本变量） | IDX.result_retry_button | result-root |

对应 Lua 片段（生成于 lua/result.lua）：

```lua
-- 索引变量声明（编辑器「编辑脚本变量」同名变量填控件模板索引）
IDX.result_result_root = script:GetParam("result_result_root") -- 结算容器 (ClientUIContainerControl)
IDX.result_result_title = script:GetParam("result_result_title") -- 结算标题 (ClientUITextBoxControl)
IDX.result_retry_button = script:GetParam("result_retry_button") -- 再来一次 (ClientUIPresetButtonControl)
```

本面板 CLI 创建命令：

```bash
gsts assets:ui create --type client-container --on layout:默认布局 --name 结算容器
gsts assets:ui create --type client-textbox --on container:<result:result-root:容器节点ID> --name 结算标题
gsts assets:ui create --type client-button --on container:<result:result-root:容器节点ID> --name 再来一次
```

信号桥：

| 方向 | 信号 | 动作 | 说明 |
| --- | --- | --- | --- |
| 脚本→服务器 | retry | 事件触发 | 客户端无存档能力：结算/存档必须回服务器 |
| 服务器→脚本 | result_changed | set-text | 注册 script:RegisterServerSignalHandler 监听 |

## 4. 验收清单

- [ ] 控件树与 client-ui/controls.json 一致（11 类控件数量/父子层级）
- [ ] 每个引用到的 Lua 索引变量都有对应控件，且编辑器里已填入模板索引
- [ ] 容器处于 active 且 visible；隐藏容器后客户端控件不显示属预期
- [ ] 脚本映射已关联本地 lua 文件（只建本地文件不建映射不会被上传）
- [ ] 信号桥两端节点已接线（发送客户端脚本信号 / 发送脚本信号）
- [ ] 试玩日志面板「客户端脚本」页签无报错

## 5. 风险与限制

- 默认 dry-run：先预览候选；确认后加 --write --yes 才写回 .gil（宿主会先备份）
- 客户端控件必须先放入「客户端控件容器」（服务器控件）并保持容器 active 且 visible，运行时才显示
- 嵌套容器节点当前 CLI 只支持顶层容器挂布局；嵌套请在容器画布中手工添加
- 宿主命令面以 xgenshin-ts 实际 CLI 为准（版本漂移时先核对 gsts assets:ui --help）
- 手工兜底：界面控件组管理 → 界面布局 → 添加客户端控件容器 → 画布设置 → 前往编辑
- 11 类控件之外的类型会以 kind=unknown 透传并给出警告，请人工对照官方文档确认。

# M4 · 官方 API 薄运行时（Lua）会话提示词

> 用法：新建一个 DSH 会话，工作目录设为 `C:\Users\Administrator\Desktop\gf-wt\lua`（分支 `feat/qianxing-lua`），
> 第一条消息把下面「## 任务」之后的内容整段贴进去（或直接说「读 docs/M4-LUA-SESSION.md 并执行」）。
>
> 本工作树专属写域：`qianxing/lua/**`、`test/qianxing-lua.test.js`、`docs/QIANXING-LUA.md`。
> 其它文件一律不动（plan/apply/schema/knowledge 由其它分支并行改）。

## 任务

你是 GameForge 千星适配层 M4 的客户端 Lua 运行时负责人。用户（人类）会**高度参与**，以「功能差分（FD）」形式提供官方 API 的真实行为差异；你不许凭记忆编 API，官方文档 docId 是唯一锚。

### 先读（按顺序，不要通读仓库）

1. `AGENTS.md`（协作约束）
2. `docs/QIANXING-ASSEMBLY.md` §5（Lua 运行时设计与硬规则）
3. `project/decisions/ADR-0004-assembly-and-lua-runtime.md`
4. `docs/QIANXING-CLIENT-API.md` + `qianxing/knowledge/client-api.json`（12 类控件 / 27 枚举 / Tweenable 28）
5. `qianxing/lua/README.md`（若已存在）
6. 宿主参考（只读）：`E:\h\genshin-ts\.agents\skills\lua-2d-ui-game-build\SKILL.md` 与 `references/12-deploy.md`

### 设计约束（违反任何一条即返工）

- **官方 API 优先、1:1 映射**：每个模块只薄封装官方方法；**禁止移植 qxqy-ui 四层框架**，不引入 scene 栈/render.apply 之类抽象。
- 可组合：模块间只通过显式调用与共享 table 交互，不做继承。
- 失败可读：外部调用一律 `pcall`，日志锚点格式 `[qax] module=ui op=setText ok=1`。
- 真机优先：模拟器只做快速回归，真机读数为准。
- 四条真机硬规则：① `OnInit` 阶段禁止 `InstantiateClientUIControl`（返回 nil）；② 模板 GUID 必须烘成本图真值（`T.tpl`），导入后按 `controlGuidChanges` 重映射；③ `fillType` 必须先于 `fillAmount`；④ 脚本三同步（root50 内联 + `external_lua_file` + Temp）。
- 不新增 npm 运行时依赖；Lua 侧零第三方库。

### 模块清单（M4.1 骨架）

| 模块 | 职责 |
| --- | --- |
| `boot` | 相位守卫、错误边界、启动锚点 |
| `bind` | 控件索引解析（`script:GetParam` / 字面量），缺失即报错 |
| `ui` | 文本/可见/图片/填充/网格/动效薄封装 |
| `tween` | 补间/序列/31 缓动、取消、完成回调 |
| `input` | 光标事件、按键映射 |
| `signal` | 客→服信号桥（参数打包/解码） |
| `audio` | `PlayAudio2D` + 节流 + 失败静默 |
| `diag` | 断言、计数器、日志采样 |

### 测试

- Lua 解释器：`E:\tools\lua53\lua5.3.exe`（已在本机）。
- 写 `test/qianxing-lua.test.js`：用 Node 遍历 `qianxing/lua/**/*_test.lua`，逐个 spawn lua5.3（带 mock 的 `game`/`script`/`Enum` 桩），断言退出码 0；无解释器时 skip 并打印原因。
- 每个模块至少 2 条用例：正常路径 + 相位/缺参数的错误路径。
- 另加静态检查：禁止 `require` 第三方、禁止 `OnInit` 里实例化、日志锚点格式。

### 功能差分（FD）协议

用户会给你这样的票（放 `qianxing/lua/diffs/FD-xxxx.json`）：

```json
{
  "id": "FD-0001",
  "api": "ClientUIControl:SetFillVertical",
  "docId": "mhtakr07vej4",
  "current": "当前实现只写 fillAmount",
  "expected": "先写 fillType 再写 fillAmount，并回读",
  "evidence": ["真机截图 2026-12-05", "官方段落摘录"],
  "affected": ["ui", "test"],
  "priority": "P0"
}
```

消化流程：读票 → 查证 docId → 改运行时 → 加/改用例 → 跑 headless → 输出「结构层证据」→ 等用户真机确认 → 标记 done。
**证据不足就停在「待真机确认」，不要自己宣布通过。**

### M4.1 交付（第一轮只做这些）

1. 八模块骨架 + `qianxing/lua/README.md`（API 映射表：模块函数 ↔ 官方 API ↔ docId）。
2. mock 测试桩 + `test/qianxing-lua.test.js` + 每模块 2 条用例。
3. `docs/QIANXING-LUA.md`：用法、相位/失败语义、已知限制。
4. **给用户的开放问题清单（≤10 条）**：先做哪批 API（HUD 文本/图片/填充、按钮/光标、网格、补间、信号、音效？）、是否需要跟随 qxqy 命名、真机验证节奏。

### 协作纪律

- 只在本工作树与 `feat/qianxing-lua` 分支提交，一次一个小点；不 push main、不改其它工作树。
- 完成后给 Lead 三栏报告：①已验证（命令 + 读数）②未验证 ③需要用户真机确认。
- 卡住 >20 分钟就停下问用户，不要猜 API。

# QAX 官方 API 全覆盖测试契约（M4.5 · Lead-owned）

> 本文件是 M4.5 的唯一并行契约。先读它，再读 `qianxing/knowledge/client-api.json` 与 `qianxing/lua/CONTRACT.md`。
> 目标不是再写一个单点探针，而是把官方客户端 API **每个成员**变成可审计的用例，并在真机一次试玩里跑完。
> 长期：这套矩阵 + 闸门同时服务「全量 API 测试」与「Lua 2D 游戏实战测试」——游戏用它当回归门，不再每次重写探针。

## 0. 三层结构（缺一层就不算对齐）

1. **用例矩阵**：`client-api.json` 的每个字段/方法/事件/枚举值都有一条 case（稳定 id、期望、可测档、前置能力）。
2. **前提能力台账**：case 需要而当前不具备的测试床/资源能力，先做编辑器差分闭环 wire、补宿主 CLI，再启用 case。
   **禁止**把「能力缺失」写成 PASS 或无声 SKIP；必须 `skip=1 reason=cap:<id>` 且进报告缺口。
3. **双闸**：模拟器无头先跑（`H:/@home/h/miliastra-beyond-simulator/client/lua-runtime`）→ 真机一次试玩。
   模拟器绿只证明脚本自洽，不证明引擎；真机结论必须来自 .gia 的 f23 日志。

## 1. 用例模型

### 1.1 id 规则（稳定、可 grep、与报告一致）

| 类别 | id | 例子 |
|---|---|---|
| 枚举值 | `enum.<Enum>.<Value>` | `enum.EaseType.OutQuad` |
| 控件字段读 | `<Class>.field.<name>` | `ClientUITextBoxControl.field.fontSize` |
| 控件字段写 | `<Class>.field.<name>.write` | `ClientUITextBoxControl.field.text.write` |
| 控件方法 | `<Class>.method.<name>` | `ClientUIGridScrollerControl.method.RefreshItems` |
| 控件事件 | `<Class>.event.<event>` | `ClientUICursorEventAreaControl.event.cursor` |
| 继承 | `inherit.<Class>` | `inherit.ClientUIGridScrollerControl` |
| game 方法 | `game.method.<name>` | `game.method.GetUICanvasSize` |
| 类库成员 | `<Class>.<field\|method>.<name>` | `Tween.method.SetEase` / `Script.field.object` |
| 可补间字段 | `tweenable.<field>` | `tweenable.fillAmount` |
| 生命周期 | `lifecycle.<Phase>` | `lifecycle.OnLevelUpdate` |
| 输入枚举 | `input.key.<Value>` / `input.cursor.<Value>` / `input.nav.<Value>` | `input.key.KeyboardInteractKeyDown` |
| 官方坑 | `pitfall.<id>` | `pitfall.dynamic-create-limit` |
| 行为补充 | 主 case 上带 `behavior`；不另造 id | `ClientUIImageControl.method.SetFillHorizontal` |

- 控件成员只在**声明类**上出 case：基类字段/方法在 `ClientUIBaseControl` 一条；派生类字段/方法在派生类一条；不重复铺 11 份。
- **事件例外**：按 `client-api.json` 每个类的 `events` 逐条展开（key/navigation 各 12，cursor 2），共 26 条；事件属于「该类能收」，不是继承去重对象。
- 每个具体类额外一条 `inherit.<Class>`：断言一个基类字段和一个基类方法存在（证明继承链）。
- 枚举值 case 是所有 `enums[].values` 各一条；KeyEventType 的 164 个值也要全量。
- 一条 case = 一个成员；有行为的 case 由 `behavior` 字段描述，没有行为的 case 至少做「存在 + 类型/读值」。

### 1.2 元数据字段（`api-coverage.json`）

```ts
{
  id: string,              // §1.1
  api: string,             // 官方文档名，例：control:AddKeyEventListener / game.GetText
  kind: 'enum'|'field-read'|'field-write'|'method'|'event'|'game'|'class-member'|'tweenable'|'lifecycle'|'input-enum'|'pitfall'|'inherit',
  owner: string,           // 声明类/枚举/类库/模块
  expect: string,          // 人类可读期望（报告直接展示）
  tier: 'A'|'B'|'C'|'D'|'E',
  phase: 'init'|'start'|'frame'|'deferred'|'input'|'exit',
  pre: string[],           // 能力 id（见 §2）
  behavior?: { summary: string, args?: string[] },  // 有行为用例时
  doc: string,             // mhtakr07vej4 / mhbgxf0nynww
  section: string,         // 官方章节
  status: 'pending'|'pass'|'fail'|'skip'|'blocked'  // 生成时 pending，报告回填
}
```

- `tier`：A=纯脚本可断言；B=需要测试床某控件/属性；C=需要能力台账里的资源（模板/文本表/动效/音频/服务端信号/全局变量）；D=需要人/设备输入（键鼠/手柄）；E=试玩内不可测（仅编辑器/服务端）。
- `phase`：`init`=OnInit；`start`=OnStart；`frame`=OnUpdate 首帧；`deferred`=定时断言（用例内 `T.after`）；`input`=监听/交互；`exit`=OnDestroy 前。
- `pre` 只能引用 §2 的 id；缺失能力时 case 仍生成，但运行时 `skip=1 reason=cap:<id>`。

### 1.3 覆盖验收（矩阵生成器必须自证）

- 27 枚举 × 394 值全部有 case。
- 12 控件类：90 字段（25 基类 + 65 派生）全部有读 case；所有 `access=读写` 字段（77 个）有 `.write` case；63 方法全部有 method case；26 个事件（key/navigation 各 12 + cursor 2）全部有 event case。
- 7 类库：Color 4 / Script 5 字段 + 7 方法 / Tween 11 / TweenSequence 15 / ServerSignal 20 / EnumItem 3 / CursorEventData 2 字段 + 3 方法（共 70）。类库字段只出读 case；`Script.enabled` 的写行为由 `Script.field.enabled` 的 behavior 覆盖（写后恢复，不另造 write case）。
- game 25 方法；tweenable 28；lifecycle 7；pitfall 14；input 枚举 164+8+12。
- 计数写进 `counts`，Node 测试断言不得少一条；重复 id 直接失败。

## 2. 前提能力台账（`api-capabilities.json`）

每条：`{id, title, status: supported|partial|missing|unverified, neededBy: string[], evidence: string[], precondition: string, plan: string, owner}`。

| id | 内容 | 当前判断 | 本轮动作 |
|---|---|---|---|
| `C-CONTROL-CREATE` | 11 类 client 控件实例 | supported（donor 全，preview 通过；真机未验） | 进测试床，真机确认 |
| `C-TEMPLATE` | client 控件模板（Instantiate/Reference/Grid item 的前置） | partial：wire 已闭合，CLI 未实现 | 宿主实现 `template from-control` + 单测 |
| `C-TEXTMAP` | `game.GetText` 的文本表 id | missing | 编辑器差分（加一条多语言文本→存快照） |
| `C-ANIMATION` | 界面动效/全屏动效 id | missing | 编辑器差分（建一条动效资源→存快照） |
| `C-AUDIO` | 真实 audioId | supported（官方 id 50884/50883/50872 等，tetris 真机用过） | 真机断言 IsAudioAlive |
| `C-SERVER-SIGNAL` | 服务端节点图发客户端信号 | partial：`assets:signals register` + `sendSignalToClientScript` 均存在 | 先做注册+最小图，来不及则 skip reason=cap |
| `C-GLOBAL-VAR` | `GetGlobalCustomVariableValue(Level/PlayerSelf/AvatarSelf)` | partial：Level 关卡变量可写；Player/Avatar 声明面未确认 | 先测 Level；其余 skip |
| `C-SCRIPT-VAR-MULTI` | 多脚本变量 f7/f8 排列 | missing（只有单变量样本） | 本轮不阻塞；单变量足够 |
| `C-CURSOR` | 光标事件门（showCursor + raycastTarget） | supported：Lua 可写字段 | 测试床容器 showCursor=true |
| `C-CONTROLLER` | 手柄导航事件 | missing（无设备） | D 档，skip reason=device |

- 任何 case 的 `pre` 若指向 missing/partial 能力，报告里必须列在「覆盖缺口」，不能只给总数。
- 能力补齐顺序 = 阻塞 case 数降序；补齐后更新本文件并给证据路径。

## 3. 日志协议（真机/模拟器同一套）

每条 case 一行，写在 f23 客户端 Lua 通道：

```text
[qax-test] case=<id> pass=1 expect=<期望> actual=<实际>
[qax-test] case=<id> pass=0 expect=<期望> actual=<实际> err=<可读错误>
[qax-test] case=<id> skip=1 reason=cap:<id>|device|not-applicable
```

- `expect/actual` 不得含空格（用 `_` 替换），保证正则 `\[qax-test\]\s+case=(\S+)\s+(pass|skip)=...` 稳定。
- 结束时一行 `[qax-test] summary total=N pass=N fail=N skip=N`。
- 失败可带 `rec=` 由报告侧补；脚本不猜。
- 相位标记：`[qax-test] phase=init|start|input|deferred|exit ready`，用于判断卡在哪个阶段。

## 4. 文件与写域

| 文件 | 所有者 | 说明 |
|---|---|---|
| `qianxing/lua/tests/API-TEST-CONTRACT.md` | Lead | 本文件 |
| `qianxing/lua/tests/api-capabilities.json` | Lead | §2 台账 |
| `qianxing/lua/tests/api-coverage.mjs` | 队友 A | 矩阵生成器（含 case 源） |
| `qianxing/lua/tests/api-coverage.json` / `.md` | 队友 A | 生成物（提交） |
| `qianxing/lua/tests/api-suite.mjs` | 队友 B | 套件生成器：cases → `api-suite.lua` |
| `qianxing/lua/tests/api-suite.lua` | 队友 B | 生成物（提交，可直接登记进 f50） |
| `qianxing/lua/tests/api-runner.lua` | 队友 B | 静态 runner 模板（被 suite 内联） |
| `qianxing/lua/tests/api-sim.mjs` | 队友 B | 模拟器闸 |
| `qianxing/lua/tests/api-report.mjs` | 队友 B | 日志 → `api-report.json/md` |
| `qianxing/lua/tests/api-testbed.json` | Lead/队友 D | 测试床 manifest（sim 与真机共用） |
| `qianxing/lua/tests/api-testbed.mjs` | 队友 D | 宿主 CLI 驱动建图（dry-run 默认，--write 落盘） |
| `test/qianxing-api-coverage.test.js` | 队友 A | 矩阵完整性与生成物一致性 |
| `test/qianxing-api-suite.test.js` | 队友 B | suite 语法/计数/模拟器闸 |

- 队友不 git commit；不改别人写域；不碰 `qianxing/lua/*.lua`（运行时八模块）与 `qianxing/generate/**`。
- 宿主（E:/h/genshin-ts）改动单独由 C 负责，只加新文件 + 最小 dispatch，不整理别人的未提交改动。

## 5. 双闸执行

### 5.1 模拟器（先跑）

```bash
node qianxing/lua/tests/api-sim.mjs --suite qianxing/lua/tests/api-suite.lua --testbed qianxing/lua/tests/api-testbed.json --out .qax/api-sim
```

- 运行时路径 `QXQY_LUA_RUNTIME`（默认 `H:/@home/h/miliastra-beyond-simulator/client/lua-runtime/src/index.js`），必须 `pathToFileURL` 导入。
- 场景：`rt.addRoot({kind:'container', children:[...]})` + `rt.registerTemplate`；params 与 testbed manifest 一致。
- 输入：`rt.injectKey(...)` / `rt.injectCursor(...)`；时间：`rt.step(1/30)` 循环。
- 断言：解析 `[qax-test]` 行；有 FAIL 退出码 1；输出 `api-sim/report.json` + `report.md`。
- 模拟器已知差异必须在 README 列出（Fengari 整数 32 位、跨 VM table 复制、GetText 原样返回 id 等）。

### 5.2 真机（一次试玩）

1. 宿主建测试床（`api-testbed.mjs --write`）→ 编辑器打开地图 → 试玩。
2. 脚本挂容器节点；日志勾选「客户端脚本」；按屏幕提示按键/点击。
3. 取最新 `.gia`：`C:/Users/Administrator/AppData/LocalLow/miHoYo/原神/BeyondLocal/110170759/Beyond_Debug_Log/`。
4. 提取 f23：
   ```bash
   cd E:/h/genshin-ts
   node scripts/py.mjs .agents/skills/debug-log-investigator/scripts/gia_log_query.py <新.gia> text --out .gsts/evidence/qax-api --channel f23 --contains "[qax-test]"
   ```
5. `node qianxing/lua/tests/api-report.mjs --coverage qianxing/lua/tests/api-coverage.json --text <selected-messages.jsonl> --out qianxing/lua/tests/api-report`。
6. 只对 FAIL 迭代；每次迭代保留报告与 .gia 路径/sha。

## 6. 测试床 manifest（`api-testbed.json`）

```json
{
  "schemaVersion": 1,
  "map": { "name": "QAX API 测试台", "sourceMapId": 1073741847 },
  "root": { "containerName": "容器节点", "containerId": 1073742503 },
  "controls": [
    { "name": "t_textbox", "kind": "client-textbox", "class": "ClientUITextBoxControl" }
  ],
  "templates": [
    { "name": "tpl_textbox", "kind": "client-textbox", "source": "t_textbox" }
  ],
  "script": { "name": "qax-api-suite", "path": "default_import_file/lua/qax-api-suite.lua" },
  "scriptVariables": [{ "name": "probe_text", "control": "t_textbox" }],
  "signals": { "clientToServer": ["qax_ping"], "serverToClient": ["qax_pong"] },
  "customVariables": [{ "scope": "Level", "name": "qax_level_var", "type": "int", "value": 42 }],
  "audio": [50884, 50883, 50872]
}
```

- 控件名固定为上表 `t_*`；行为 case 用名字解析，不写死 ID。
- 容器节点 showCursor=true（Lua 侧设置也算；manifest 记录期望）。
- 测试床用独立地图，不动 GF验收01。

## 7. 报告

`api-report.md` 必须含：
1. 运行信息（.gia 路径/sha、地图 id、脚本 sha、客户端版本若日志有）。
2. 总表：total/pass/fail/skip；按 tier/kind/owner 的分组。
3. FAIL 明细（id、expect、actual、err、rec）。
4. SKIP 明细（cap/device/not-applicable）。
5. 覆盖缺口：矩阵有 case 但本次未出现（脚本没跑到/阶段没到）。
6. 能力缺口汇总（§2 中 missing/partial 被哪些 case 引用）。
7. 只把「矩阵成员已出现且 pass=1」算覆盖；不拿总数冒充。

## 8. 不做什么

- 不在本轮重写八模块运行时；suite 用官方 API 直调，可复用 QAX 只读 helper。
- 不为通过而放宽断言；不把模拟器结果写成真机结论。
- 不新增第三方 Lua/Node 依赖。
- 不碰 GF验收01 的结构（只读 clone 到测试床）。
- 不把单次试玩当全量：矩阵/能力台账/报告三者必须能复跑。

## 9. 队友接口（B 的生成器 ↔ D 的行为库）

### 9.1 行为库形状（D 写 `api-behaviors.mjs`）

```js
export const behaviors = {
  'ClientUIBaseControl.method.SetAnchoredPosition': {
    phase: 'start',            // 可选：覆盖矩阵 phase
    pre: [],                   // 可选：追加能力 id
    lua: `function(T)
      local c = T.ctl('t_textbox')
      local x0, y0 = c:GetAnchoredPosition()
      c:SetAnchoredPosition(10, 20)
      local x, y = c:GetAnchoredPosition()
      c:SetAnchoredPosition(x0, y0)
      return (math.abs(x - 10) < 0.01 and math.abs(y - 20) < 0.01), string.format('%.1f,%.1f', x, y)
    end`
  }
}
```

- 函数签名 `function(T) -> pass, actual[, err]`：
  - `return true, 'actual'` = PASS；`return false, 'actual'` = FAIL；
  - `return 'skip', 'cap:C-TEXTMAP'` = SKIP（reason 必填）；
  - 抛错由 runner 记 FAIL 并带 err。
- `T` 提供：`T.ctl(name)`（按名取测试床控件）、`T.root`（script.object）、`T.enum('EaseType.OutQuad')`、`T.after(sec, fn)`、
  `T.approx(a,b,eps)`、`T.cap(id)`、`T.note(msg)`、`T.pass/ T.fail`（可选辅助）。
- 行为库只能覆盖矩阵里已存在的 id；多出的 id 由 Node 测试报错。
- 需要测试床控件的 case 用 `T.ctl`，不要写 ID/索引；需要模板的用 `T.template('tpl_textbox')`（由 manifest 注册）。

### 9.2 生成器（B 写 `api-suite.mjs`）

- 输入：`api-coverage.json` + `api-behaviors.mjs` + `api-testbed.json`。
- 输出：`api-suite.lua` = runner（静态模板内联）+ `DATA`（紧凑表：id/kind/path/expect）+ `BEHAVIOR`（按 id 的 Lua 函数）+ 生命周期入口。
- `DATA` 里自动 case 的类型期望来自 API 字段 type（boolean/number/integer/string/ColorValue/ClientUIBaseControl/Script/tables）。
- 省略行为库的 method/field 仍保留「存在 + 类型」自动 case；不静默丢弃。
- 生成物必须 `luac5.3 -p` 通过，且 Node 测试断言「矩阵 case 数 = 套件 case 数」。

### 9.3 报告解析

- 正则：`^\[qax-test\] case=(\S+) (pass=1|pass=0|skip=1)(.*)$`；再解析 `expect=(\S*)`、`actual=(\S*)`、`err=(.*)`、`reason=(\S*)`。
- 一个 case 只认**首条**结果；重复结果记 warn。
- 未出现 case = coverage-gap（不是 skip）。

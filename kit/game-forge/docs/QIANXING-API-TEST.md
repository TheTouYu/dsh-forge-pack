# 千星客户端 Lua · 官方 API 全覆盖测试（M4.5）

> 目标：把 `qianxing/knowledge/client-api.json` 的每个字段/方法/事件/枚举值都变成可审计 case，
> 先在模拟器跑绿，再一次真机试玩跑完。**不是单点探针**。
> 契约：[qianxing/lua/tests/API-TEST-CONTRACT.md](../qianxing/lua/tests/API-TEST-CONTRACT.md)

## 1. 组成

| 文件 | 作用 |
|---|---|
| `qianxing/lua/tests/api-coverage.mjs/json/md` | 矩阵生成器与成品：989 条 case（enum 394 / 控件字段 90+写 77 / 方法 63 / 事件 26 / 继承 11 / game 25 / 类库 70 / tweenable 28 / 生命周期 7 / 输入枚举 184 / pitfall 14） |
| `qianxing/lua/tests/api-capabilities.json` | 前提能力台账：C-CONTROL-CREATE / C-TEMPLATE / C-TEXTMAP / C-ANIMATION / C-AUDIO / C-SERVER-SIGNAL / C-GLOBAL-VAR / C-VAR-MULTI / C-CURSOR / C-CONTROLLER |
| `qianxing/lua/tests/api-behaviors.mjs` | 303 条行为（控件方法/字段写、game、类库、tween、signal、audio、pitfall） |
| `qianxing/lua/tests/api-suite*.lua` | 生成的三件真机脚本：auto 686 + behavior 152 + behavior2 151（合计 989） |
| `qianxing/lua/tests/api-sim.mjs` | 模拟器闸：`H:/@home/h/miliastra-beyond-simulator/client/lua-runtime` |
| `qianxing/lua/tests/api-report.mjs` | f23 文本 → `api-report.json/md` |
| `qianxing/lua/tests/api-testbed.json` | 测试床 manifest（地图 1073741852 / 11 控件 / 模板 / 变量 / 信号 / audio） |
| `qianxing/lua/tests/api-testbed.mjs` | 测试床 adoption/dry-run 驱动（默认不写盘） |

## 2. 命令

```bash
# 矩阵（可复现）
node qianxing/lua/tests/api-coverage.mjs
node --test test/qianxing-api-coverage.test.js

# 生成三件套（依赖矩阵 + 行为库 + manifest）
node qianxing/lua/tests/api-suite.mjs

# 模拟器闸（一次挂三个脚本）
node qianxing/lua/tests/api-sim.mjs \
  --suite qianxing/lua/tests/api-suite.lua \
  --testbed qianxing/lua/tests/api-testbed.json --out .qax/api-sim

# 报告（模拟器 raw 或真机 f23 提取物）
node qianxing/lua/tests/api-report.mjs \
  --coverage qianxing/lua/tests/api-coverage.json \
  --text <selected-messages.jsonl|raw.log> --out .qax/api-report
```

模拟器 2026-12-04 最终基线：`989 cases / pass=957 / fail=0 / skip=32`（C-GLOBAL-VAR 在模拟器无 serverBridge，多 skip 1；真机 Level 变量通过）。
真机最终基线：`989 cases / pass=958 / fail=0 / skip=31 / coverage-gap=0`（.gia 2026-12-04_17-35-02_3613，sha256 c59940dd…）。

## 3. 真机

测试床：地图 **1073741852「QAX API 测试台」**（GF验收01 克隆；不动 GF验收01）。
容器节点 1073742503；控件 t_textbox 2504 / t_image 2505 / t_textwindow 2507 / t_button 2508 /
t_cursor 2509 / t_grid 2510 / t_keyhint 2511 / t_animation 2512 / t_fsanim 2513 / t_reference 2514；
模板 probe_text_tpl 2506；关卡变量 qax_level_var=42；信号 qax_ping/qax_pong。

三脚本已 register + mount：

| 脚本 | guid | source |
|---|---|---|
| qax-api-auto | 1073741828 | `api-suite.lua` |
| qax-api-behavior | 1073741829 | `api-suite-behavior.lua` |
| qax-api-behavior2 | 1073741830 | `api-suite-behavior2.lua` |

改动 source 后：

```bash
cd E:/h/genshin-ts
npx tsx src/cli/gsts.ts assets:scripts update --map-id 1073741852 --name qax-api-auto --source-file <api-suite.lua> --write
# behavior/behavior2 同理
```

真机只认**编辑器当前加载的地图内存**：
- CLI 新建地图后，在编辑器地图列表/注册信息处**主动刷新注册信息**即可看到，不需要退出编辑器（用户 2026-12-04 纠正）；
- CLI 改了已打开地图的 GIL（控件/挂载/变量）时，要**重新加载该地图**再试玩；不要在旧内存上保存；
- 只改 Lua 源（f50 f5 + external）可热更，不用重载（M4.4 已证）。
试玩期间：进图等约 4 秒 → 按 F 两下 / 空格一下 → **再等 10 秒**（key 监听窗口 8s，要让它自己收口）→ 退出。日志取最新 `.gia`：

```bash
cd E:/h/genshin-ts
node scripts/py.mjs .agents/skills/debug-log-investigator/scripts/gia_log_query.py <新.gia> text \
  --out .gsts/evidence/qax-api --channel f23 --contains "[qax-test]"
```

## 4. 判定

- `[qax-test] case=<id> pass=1|0 expect=... actual=...`；`skip=1 reason=cap:<id>|device|not-applicable`；末尾 `summary`。
- `passed` 只算「矩阵成员出现且 pass=1」；未出现的 case 是 coverage-gap，不是 skip。
- SKIP 必须归属能力缺口/设备/不适用；能力缺口先进 `api-capabilities.json`，不做单点补丁。
- 已知模拟器差异在 `api-sim.mjs` 的 `KNOWN_DIFFERENCES`；真机结论只来自 .gia f23。

## 5. 真机结果与当前边界（2026-12-04 17:35，3613）

- 总数：989 case，全出现；**958 pass / 0 fail / 31 skip / 0 coverage-gap**（96.87% 通过；skip 都是能力/设备缺口，不是“没跑到”）。
- 三脚本：auto 683/0/3；behavior 142/0/10；behavior2 133/0/18（skips）。
- 31 skip：C-ANIMATION 8、C-CONTROLLER 15（导航事件/摇杆）、C-TEXTMAP 1、not-applicable 4、device 3（2 个 focus + key-handled）。
- 真机确认：模板实例化/销毁、Grid itemPrefabIndex/RefreshItems、Level 变量 42、音频 Play/Alive、GetParam、按键到达（root=4/button=0，root 返回 true 消费事件）、Script.Invoke 顶层函数、TweenSequence 真实时间回调（Complete 不执行回调）、光标 SimulateCursorClick。
- 已知差异/FD：FD-0001（GetClientUIRoots 布局容器=0）、FD-0002（非模板父节点也可 Instantiate）、FD-0003（Complete 不执行序列回调）、FD-0004（颜色 tween ±1）、FD-0005（键鼠下 controller focus no-op）、FD-0006（RefreshItems 回调重复/不保证顺序：3 个 item 回调 6 次 0,1,2,0,1,2）。
- 待补能力：C-TEXTMAP（多语言文本）、C-ANIMATION（界面动效）、C-SERVER-SIGNAL（服务端图→客户端回调）、C-CONTROLLER（手柄）；对应差分动作见 `api-diff-plan.md`。
- 边界：C-GLOBAL-VAR 只验了 Level；PlayerSelf/AvatarSelf 未验。C-TEMPLATE 编辑器保存后是否重排记录仍待一次 roundtrip。

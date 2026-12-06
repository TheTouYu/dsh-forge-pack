# 真机试玩、注入核验与日志调查（playtest）

> 来源：宿主技能 `device-playtest-loop`、`verify-injection`、`debug-log-investigator`、`editor-incremental-gia-investigator`
> （`SKILL.md` + 各自 references）@ 93957ae5 吸收；
> 套件侧：`docs/VERIFICATION-REFLECTION.md`（L0–L3 验证栈）、`scripts/qianxing-l0.mjs`、`scripts/qianxing-l1.mjs`、
> `qianxing/knowledge/ledger-evidence.json`、`qianxing/apply.mjs` 的 `verify` 阶段。

## 何时用

- 要在**真实游戏**里验证玩法/资产/UI 行为；开试玩、退试玩、真机输入注入、取日志与负载。
- 「去核验 / 注入核验 / 帮我跑核验」：把最小 case 编译注入供用户核验。
- 「查日志 / 看日志 / 分析 .gia / 为什么没执行」；或 bug 调查卡住、生产规则未闭合，需要最小编辑器差分。

## 输入

1. 宿主 + 游戏安装 + 账号（试玩与日志都依赖本机环境）。
2. 目标窗口（千星编辑器在原神窗里；beyondeditor 三窗是辅助窗）。
3. 试玩周期计划：**一个周期 ≥3 分钟，所有实验一次做完**（UI 抖动 5~25s + 加载 30~60s）。
4. 屏幕占用授权（`ys-screen-grant`）；没有凭据时 `ys-gui-slot` 以 `NO_GRANT` 拒绝。

## 开工三问（顺序不能换）

1. **目标窗是哪个**：`ys-wins`；干活窗是原神窗（全屏），`ys-capture grab --target game --out /tmp/g.png`。
2. **这一帧可信吗**：同窗两次抓帧差 <1% 而期待画面在动 ⇒ 冻结帧；X11 读回可能是陈旧缓冲，干活窗走 portal。
3. **要不要占屏**：需要点击/按键才申请凭据；只读抓帧不占屏。

## 真实事故：API 全绿不等于会了（FN-010/019/020/024/035）

- FN-010：989 条 API 全绿，真实场景仍连续翻车——判据改成「玩家看见/听见/点得动」（ADR-0007）。
- FN-019：用户一次报两个 UI 问题+一个播放问题，要求「核验其他问题」——修完要附同屏全量巡检。
- FN-020：用户希望「一次试玩全测到」——修复按一屏/一局聚合，给「点哪里/看什么/期望什么」清单。
- FN-024：修复后自己先出图/看日志，再请用户试玩；同类问题一起查。
- FN-035：同屏多图/多控件要先分组命名，否则用户不知道看哪个。

工具：`forge qianxing verify <game-dir>` 生成逐控件/素材/宿主前置的试玩清单（含证据槽），阶段 B 每个功能点按它勾选。

## 铁律（违反 = 白烧十分钟以上）

0. 动手前先跑预检（`ys-preflight`）：仪器通道、窗在栈顶、画面停在哪个界面、节点图挂载还在不在。
1. **注入必须在 `ys-gui-slot` 槽内**：`ydotool` 只送事件，进哪个窗由焦点决定；槽内回读 active == 目标窗才算数。
2. **截图新鲜度**：按空格前后两帧差异 0 像素 ⇒ 不能推出「输入没生效」；用零打扰 peek 再抓。
3. **一个试玩周期跑完所有实验**：先把键盘/鼠标/拖拽整批注入完，再退出取日志。
4. **一个批次只切一次焦点**：`ys-gui-slot` 拿→跑→归还。
5. **取数走「爆发注入 + 退出落盘 + 离线解析」**：屏幕延迟 2s+ 甚至整帧冻结。
6. **等待用「轮询 + 判据」**：固定 sleep 会漏（弹窗约 7s、暂停菜单 >8s）。
7. **读界面用原生视觉（read_image）**：OCR 只是文本通道，图标/遮挡/同行关系只在图里。
8. **动作前身份断言，动作后同对象读回**：列表坐标不稳定，点前断言名字、点后读确认框。
9. **rc 与 stderr 不许吞**：`ys-pointer-click` rc=5 = 12 轮未命中，rc=4 = 步进过小。
10. **命令限时**：预计 >5s 先优化，单条 ≤20s，长任务放后台。

## 注入核验最小路径（verify-injection 吸收）

```text
1. 定位验证地图（名字含 GSTS核验；优先复用）
2. 确保分支 placeholder 图存在（不存在才建）
3. 写最小 case verify/<分支>/<分支>.ts
4. 编译：config 此时不配 inject，--noinject
5. 解码 .gia 断言目标 wire（预期 connects 与真实输出比对）
6. 加 inject 段（mapId + nodeGraphId）后单文件注入
7. 注入后检查：图存在 + 复合残留（带 --incoming）+ 信号形态
8. 通知用户看什么、正确/错误行为各是什么
```

- 编译阶段只要 inject 存在（即使 `--noinject`）就会解析目标 gil；`mapId=0` 直接报 `target gil not found`。
- **注入窗口纪律**：注入不要求关游戏；但运行中的编辑器/游戏主动保存旧内存会覆盖写回。
- 注入后收尾核对：主 `.gil` 与 `Temp/<mapId>.gil` 双 md5 一致。

## 日志调查（debug-log-investigator 吸收）

```bash
# 一次索引，反复查询（prefer 索引；只取一次 Lua/文本时直解）
node <hostRoot>/scripts/py.mjs <hostRoot>/.agents/skills/debug-log-investigator/scripts/gia_log_query.py <log.gia> prepare --out .gsts/evidence/<主题>/log
# 服务端打印 f22 / 客户端 Lua f23
gia_log_query.py <log.gia> text --out <dir> --channel f23 --contains "onstart"
# 帧值取证（保留原 rec 号）
gia_log_query.py <log.gia> frames --out <dir> --rec 5651
# 按图 + 会话秒窗口选记录
gia_log_query.py <log.gia> frames --out <dir> --graph <图ID> --sec 100:105 --max-records 5
```

证据边界（最常误判）：

- `f22` = 服务端节点打印；`f23` = 客户端 Lua；`text` 没命中不等于 Lua 没跑。
- 参数报错还要查帧内 `f7` 诊断值；无 f22/f23 错误文字不等于无节点异常。
- `f3` 是整秒不是逐帧时间戳；`f6` 缺失标「不可用」，实际存在的 0 与未记录字段分开汇总。
- 同文件多次试玩先用 onstart/实体创建/tick 重置划局；空/0/None/nan 依字段与上下文判断。

## 编辑器增量差分（editor-incremental-gia-investigator 吸收）

- 快速启动：`python3 <hostRoot>/.agents/skills/editor-incremental-gia-investigator/scripts/quickstart_diff.py [实验名]`；
  差分+抓包用 `beyond-semantic-resource-reverse/scripts/quickstart_diff_ipc.py`（见 `diff.md`）。
- 每轮**一个可唯一归因的编辑器变化**；分配类规律（pin/ID/序号/步长）未知时禁止静态推理，直接加差分轮。
- 前置闸：先查存量知识是否已覆盖（`references/ui-controls.md`、`docs/game-engine-knowledge/`），
  重复差分 = 浪费用户配合成本。
- 给用户的指令必须用游戏内真实显示名（先 `gsts maps --format json` 查地图显示名）。
- 状态分层：候选就绪 / 真实写回 / 编辑器导入 / 游戏验证，分别报告。

## 验收断言：「有日志」不等于「玩得通」

- 每轮必须交两样东西：**可复算的读数**（日志/帧值/截图）与**玩家能看到的行为**（录屏/截图/原话）。
- 试玩只验「点得到/看不看得见」不够：玩法闭环、胜负、结算、重开都要有断言。
- 界面类试玩三条附加判据：目标控件可见、可点、点击后有可见状态变化（不是只看日志 ok）。
- 被作废的结论要显式划掉，不要留在报告里与新结论并列。

## 套件命令：验证栈与门禁

```bash
node scripts/qianxing-l0.mjs --host <hostRoot>    # 只读冒烟（不写盘）
node scripts/qianxing-l1.mjs --host <hostRoot>    # 临时图写盘回归（结束删图）
node bin/forge.mjs qianxing apply <game-dir> --dry-run   # verify 阶段预览
```

- L0 只读、零写盘、可 CI；L1 只对本次新建的 `GF-L1-` 临时图写盘，删除前二次确认名字与 mapId。
- 验收分层：结构通过 / 写回成功 / 编辑器可见 / 游戏行为通过——四层不许混称。

## 宿主不可用时怎么办

| 本地可做 | 必须宿主/设备 |
| --- | --- |
| `plan` 的 verify 阶段、证据目录骨架、日志格式知识、差分方法论 | 编译/注入、试玩、窗口操作、日志取回、编辑器差分 |

- 缺宿主时报告：`verify` 阶段 skip；真机层写「未验」。不要用模拟器或静态校验冒充真机行为。

## 已知限制

- 游戏拒载可能**完全没有新日志**：改走三版本差分 + 原始字节对照，别等日志。
- 屏幕占用是共享桌面契约：长时间占用前先申请时长；失败/超时一律切回默认屏并非零退出。
- 真机输入注入与焦点强相关；没有槽内回读的「注入成功」不可信。

## 来源

- 宿主：`device-playtest-loop`（三问、铁律、取数通道）、`verify-injection`（最小注入路径与关键点）、
  `debug-log-investigator`（索引、f22/f23、证据边界）、`editor-incremental-gia-investigator`（前置闸、单变量轮次）@ 93957ae5。
- 套件：`docs/VERIFICATION-REFLECTION.md`、`scripts/qianxing-l0.mjs`、`scripts/qianxing-l1.mjs`。

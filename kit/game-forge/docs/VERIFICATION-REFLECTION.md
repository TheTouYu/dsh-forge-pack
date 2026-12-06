# 验证反思：我们测的是自家代码，不是迁移能力（2026-12-04）

> 触发：用户试玩后原话——「我测试到的功能，才完整功能的1%……大部分功能应该是可以的，之前就可用，
> 我们只是迁移，设计新的规范套件，关注的层级不一样。但是这个测试覆盖率，太让人担心了。」
> 本文只做一件事：把"为什么覆盖率让人担心"拆成可核对的事实与根因；修复方案见 §4。

## 1. 事实（当天可复现）

| 指标 | 读数 | 证据 |
| --- | --- | --- |
| 测试文件 / 用例 | 47 / 363（361 pass，2 skip） | `npm test` |
| 默认跑在真实宿主上的用例 | **0** | `test/qianxing-host.test.js:28` `REAL_HOST='/root/workspace/xgenshin-ts'`（Linux 路径）；:365 真机 E2E 需 `QIANXING_TEST_REAL_HOST=1` |
| 用 fake host 的文件 / 用例 | 2 / 27 | `qianxing-apply`、`qianxing-mounts` |
| fake host 覆盖的 assets 命令 | 6 个域 | 宿主知识库共 23 个 `assets:*`、40 个命令 |
| 知识库宣称面 | 272 能力 / 558 节点 / 162 限制 / 11 客户端控件 / 18 recipes | `qianxing/knowledge/*.json` |
| 真机证据文件 | 5 份手工 JSON | `experience/evidence/qianxing-*.json` |
| 真机行为 | 1 条（PrintString "boot"） | 1073741850 |
| 节点行为覆盖 | 1 / 558（0.18%） | 蓝图 3 个 identifier，真机只跑过 Print |
| 客户端控件真机创建 | 2 / 11 | 1073741849 score-text / start-button |
| 用户亲测 | 1 次、看到 1 条日志 | 2026-12-04 试玩 |
| playerScore | **0 次** | —— |

按能力域算，真机结构验证过的约 **9 个域 / 272 条 ≈ 3.3%**（地图 create/init、信号、关卡变量、
UI 容器+2 控件、Lua 注册+挂载、成就、注入、挂载）。用户看到的 1% 与这个数量级一致。

## 2. 根因：不是"测试写得少"，是四个结构性错位

1. **测试对象错位。** 363 个用例绝大多数在测**我们的适配器代码**（plan 纯函数、生成器产物、fake host 编排），
   不是在测**宿主真实能力面**。fake host 只覆盖 6/23 个 assets 命令，且已 4 次与真实契约不符
   （signals 文本 vs JSON、node-graphs 用 `--json`、ui list 才含层级根、悬空 junction）——绿是通过假设得到的。
2. **迁移基线缺失。** 这是迁移，不是新造。但我们没有"迁移前可用能力清单 + 各自证据"，
   于是无法证明"之前能用的，迁移后还在"。没有基线，"覆盖率"只能从零计。
3. **真机默认不跑。** 最贵的真机 E2E 被环境变量关掉，路径还写死在 Linux `/root/workspace`；
   Windows 本机 `npm test` 的 2 个 skip 正是"夹具/宿主缺失"。真机证据退化成 5 份一次性手工 JSON，
   不可重放、无趋势、无 CI。
4. **知识库只防幻觉，不当账本。** 272 能力/558 节点只有"宣称"字段，没有"最近一次真实证据"字段。
   覆盖率算不出来，绿灯也就无法翻译成能力。
5. **验收口径是结构。** 文件存在、回读通过、退出码 0 被当成完成；缺"能力→工件→行为→玩家"四段证据链。
   七侠 10/100 的假阳性教训，这次换了个外壳重演：不是玩家分低，而是根本没测到玩家面。

## 3. "之前就可用"意味着什么

迁移的正确判据是**保真**，不是"新结构看起来对"：

- 旧能力 → 新路径 → 同样的工件/行为（字节、回读、日志、玩家可见）；
- 任何没有对拍的迁移，都只是"看起来搬过来了"；
- 所以第一步不是加功能，是**盘点 + 对拍**；没有基线的绿灯一律降级为"未验证"。

## 4. 验证栈 v2（要改成什么）

1. **能力账本** `qianxing/knowledge/capability-ledger.json`：每能力一行
   `{id, claim, tier, evidence:[{path,at,reading}], status}`；tier = T0 只读 / T1 临时图写 / T2 行为 / T3 玩。
   覆盖率和"未验证清单"由账本算，不再由测试数推断。
2. **L0 只读冒烟（<60s，可 CI）**：maps list、mounts 全量 survey、node-graphs read、signals inspect、
   ui list、scripts list、achievements list、skill-config list。零写盘，每次 `forge check` 可跑。
3. **L1 一次性临时图回归**：create → 23 个 assets 写命令 → compile/inject/mount → survey → 删图；
   一份脚本产出 evidence JSON。覆盖宿主命令面的主路径。
4. **L2 行为夹具**：一张 meta 图（N 个节点族）+ UI/Lua + 信号，真机跑一次，用日志解析自动断言。
5. **L3 用户试玩**：playerScore + 原话 + 截图。
6. **迁移对拍**：用既有可用地图（1073741827 足球 / 1073741834 俄罗斯方块 / 1073741849 验收）做只读基线，
   记录 mounts/graphs/UI/变量读数；新工具跑完必须一致，差异要有解释。
7. **覆盖率门**：status/handoff 显示 `real-verified X/272 · behavior N/558 · user-tested M`；
   没有 T0/T1 证据的能力不许写 supported。
8. **假宿主合约**：把真实宿主输出录成 fixture；fake 与 fixture 不一致即失败。

## 5. 第一刀

1. 生成 capability-ledger（knowledge 自动 + 手工映射已有证据）；
2. 写 L0 只读脚本，接入 `forge check`（或独立 `npm run coverage:l0`）；
3. 录 3 个真实输出 fixture，加 fake conformance 测试；
4. 用账本重算当前覆盖率，写进 HANDOFF——不再口头说"大部分应该可以"。

## 6. 自检判据

汇报"完成"前必须能回答四问：这能力在账本哪一行？证据哪一天？T0/T1 跑过吗？用户玩到了吗？
任一为空 → 只能写"未验证"。

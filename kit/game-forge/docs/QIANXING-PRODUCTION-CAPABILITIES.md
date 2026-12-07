# 千星生产链路能力矩阵（PRODUCTION CAPABILITIES）

> 本文件由 `scripts/qianxing-p0.mjs --write` 从 `experience/p0/production-capabilities.json` 生成，不要手改。
> 状态：verified=本轮实际跑通且有可复现证据；candidate=仅有结构/历史证据或有阻断缺口；unknown=无证据。
> 依据：任务书 §6 生产线、§9 P0-05、附录 B。
> 原始取证：[capability-probes/REPORT.md](../experience/p0/capability-probes/REPORT.md) · [probes.json](../experience/p0/capability-probes/probes.json)。

## 1. 状态口径

- **verified**：证据路径存在、探测命令可复跑、没有阻断缺口；单测/结构检查不算真机。
- **candidate**：有测试或历史证据，但缺真机/端到端/本轮探测；必须写缺口与承接任务。
- **unknown**：没有可用证据，或宿主/模拟器不可达；必须写缺口与承接任务。

环境与基线：

| 项 | 值 |
| --- | --- |
| 仓库 head | 643e27e |
| Node | v24.9.0 |
| 宿主 | E:/h/genshin-ts · 93957ae5 · built=true · 40 命令 |
| 模拟器 | H:/@home/h/miliastra-beyond-simulator |
| 探测地图 | 1073741852 · sha256 e23567f4d1fede22d46fb828bb2afc3dfeb0ba02f7b70d95ffb626608588e277 |
| 约束 | 本轮只读：未运行 maps:* 写 / L1 / apply / inject；未改宿主与模拟器仓库；产物只写 experience/p0/capability-probes/** |

## 2. 矩阵

| id | 能力 | 状态 | 证据 | 缺口 | 承接 | 检查日期 |
| --- | --- | --- | --- | --- | --- | --- |
| simulator | 模拟器（save/playStart/PNG/日志） | candidate | experience/p0/capability-probes/artifacts/simulator-probe.mjs · experience/p0/capability-probes/logs/simulator-probe.json · experience/p0/capability-probes/artifacts/simulator-shot.png · skill/qianxing-forge/references/sim.md · qianxing/lua/tests/api-sim.mjs | 无模拟器适配器：blueprint/Lua → simulator save 的链路不存在（P1-01 未开工），save 可重开/playStart 只对既有存档验证过；本轮只加载仓库外既有工程 E:/h/chess-t1，未从套件产物生成 save；客户端日志 40 条来自该存档，非本轮生成逻辑；playScreenshot 需要 file:// 绝对路径 import 模拟器 controller，套件侧无稳定入口（未接插件/adapter） | P1-01 | 2026-12-07 |
| gia | GIA/import（控件模板/实例） | candidate | qianxing/shapefit/cli.mjs · qianxing/shapefit/export/gia.mjs · qianxing/shapefit/fixtures/gia/container-node-oracle.gia · experience/p0/capability-probes/tmp/shapefit/probe-shapes.container-node.gia · experience/p0/capability-probes/logs/sim-import-analysis.json · experience/evidence/2026-12-05-shapefit-import/REPORT.md · qianxing/shapefit/examples/runtime-test/README.md | GIA 生成与结构校验本轮通过，但落到地图不可行：sim:import 只读分析 62/62 UNSUPPORTED（宿主未实现客户端控件模板创建）；导入是追加非幂等（2026-12-05 差分报告限制 1/3）；实例挂 ClientUIPrototypeHierarchyRoot 不在默认布局成员表，游戏内渲染未验；shapefit 生产链未接 forge build；GIA 文件名含时间戳 → 两次导出字节不同（确定性只到结构级） | P2-02 | 2026-12-07 |
| map | 地图（create/init/resync/回读） | candidate | experience/evidence/qianxing-map-create-20261204.json · experience/evidence/qianxing-l1-temp-map-20261206.json · experience/evidence/stage-a-20261206/README.md · scripts/qianxing-l0.mjs · experience/p0/capability-probes/logs/l0-readonly-rerun.json · experience/p0/capability-probes/logs/l0-default-map-missing.json · experience/p0/capability-probes/logs/maps-list.json | 本轮禁写：create/init/resync 未复跑；只有历史证据（1073741847 创建+编辑器往返、L1 临时图 1073741872/1873）；编辑器可见性判据（Temp/<id>.gil 与 Save sha 一致 + 用户截图）需人工打开编辑器，本轮无；L0 脚本默认会写 experience/evidence/qianxing-l0-readonly-<UTC日期>.json（即使只传 --json）；本轮首跑曾覆盖该文件，已恢复并改用 --out | P2-01 | 2026-12-07 |
| ui | UI 落地（容器/控件树/回读） | candidate | qianxing/knowledge/ui-controls.json · qianxing/blueprint/validate.mjs · docs/QIANXING-FIELD-NOTES.md · qianxing/knowledge/host-capabilities.json · experience/p0/capability-probes/logs/l0-readonly-rerun.json · experience/p0/capability-probes/logs/sim-import-analysis.json · experience/evidence/2026-12-05-shapefit-import/REPORT.md | client-container 新建后子控件追加失败（上一轮会话实测 D37；仓库内无对应证据文件，host-capabilities.json 只记录 f503 成员表/容器子树语义），本轮未复跑写路径；模板批量创建宿主未实现：sim:import 62/62 UNSUPPORTED，GIA 通道也只到结构级；与 sim:import 分析一致：控件模板落地是当前主阻断；按钮六件套/层序/遮挡只在文档与单测，缺真机截图 | P2-02 | 2026-12-07 |
| lua | Lua（三同步/register/mount） | candidate | qianxing/generate/lua.mjs · test/qianxing-lua.test.js · test/qianxing-lua-generate.test.js · experience/evidence/qianxing-temp-map-acceptance-20261204.json · experience/evidence/qianxing-l1-temp-map-20261206.json · experience/p0/capability-probes/logs/qianxing-tests.txt · experience/p0/capability-probes/logs/demo-compile-host2.txt | 本轮未跑 register/mount（写操作）：三同步（inline + external_lua_file + Temp）与热更后重注入边界无本轮证据；历史证据只到 2026-12-04 临时图 external 6063B + mount 1073742506↔1073741825；L1 脚本会写临时图，本轮禁跑；缺 gate：只改 Lua 热更 vs 改控件/图必须重载，没有自动判据 | P2-03 | 2026-12-07 |
| signal | 信号（4 定义/注册/回读） | candidate | experience/evidence/qianxing-temp-map-acceptance-20261204.json · qianxing/knowledge/ledger-evidence.json · qianxing/shapefit/examples/runtime-test/README.md · experience/p0/capability-probes/logs/l0-readonly-rerun.json | register 是写操作，本轮禁止执行；上一条 4 定义读数来自 2026-12-05 的历史写入（1852 保留至今）；缺负例 gate：缺 client-script 条时编辑器拒载（历史教训）未机器化；信号参数类型/上限（≤12）只在 plan/单测，无真机失败用例 | P2-04 | 2026-12-07 |
| variable | 变量（创建/list 回读） | candidate | experience/evidence/qianxing-temp-map-acceptance-20261204.json · experience/evidence/qianxing-l1-temp-map-20261206.json · qianxing/knowledge/ledger-evidence.json · experience/p0/capability-probes/logs/l0-readonly-rerun.json | 本轮未跑 create（写操作）；类型/默认值/实体三项回读只在 2026-12-04 临时图（wave:int=0 / speed:float=1.5 / label:str=hello）；缺 gate：变量创建后 list 回读未与 plan 阶段绑定；1852 目标实体当前读回为空，不能用作变量存证地图 | P2-04 | 2026-12-07 |
| graph | 服务端图（g.server/onSignal/发送） | candidate | experience/evidence/qianxing-slice-20261204.json · experience/evidence/qianxing-skill-chain-20261204.json · experience/evidence/qianxing-creation-t1-20261204.json · scripts/qianxing-decode-check.mjs · experience/p0/capability-probes/logs/l0-readonly-rerun.json · experience/p0/capability-probes/logs/compile-probe-demo.json | 本轮未做 create/inject/mount（写操作）：图存在与挂载只能引用历史证据（1073741825 挂 1094713345，T2 日志 boot）；编译产物只到 .gia/game.json，未注入地图；客户端图执行通道仍缺（hud-score 未生成 g.server handler）；f22 行为断言缺 gate；decode 断言脚本存在但本轮只做只读检查，未对注入产物复跑 | P2-05 | 2026-12-07 |
| compile | 编译（带 mapId 的 .gia/game.json） | candidate | experience/p0/capability-probes/logs/compile-probe-demo.json · experience/p0/capability-probes/logs/demo-compile-host.txt · experience/p0/capability-probes/logs/build-test-game-compile.txt · qianxing/host/xgenshin.mjs · test/qianxing-host.test.js · experience/evidence/qianxing-real-host-compile-20261204.json | 套件入口 build --compile 独立运行会假绿：不建 node_modules/genshin-ts 链接 → 宿主编译失败但 exit 0、无 .gia，只有 warning；validateArtifacts 默认期望 dist/src/index.gia，与实际 dist/src/game.gia 不符 → 正确产物被判红；唯一直实宿主 E2E 测试默认 skip（QIANXING_TEST_REAL_HOST=1 才跑），且会写宿主仓库 .tmp-qx-test-<pid>，本轮按只读约束不跑 | P2-05 | 2026-12-07 |
| inject | 注入（node-graphs/injectProject） | candidate | qianxing/apply.mjs · qianxing/host/xgenshin.mjs · docs/QIANXING-ASSEMBLY.md · experience/evidence/qianxing-l1-temp-map-20261206.json · experience/evidence/qianxing-temp-map-acceptance-20261204.json · experience/p0/capability-probes/logs/plan-demo.txt | apply/inject 均为写操作，本轮按约束禁止执行；injectProject 需要 gsts.config.ts 带 inject（gameRegion/playerId/mapId/nodeGraphId）+ 真实地图；历史证据：L1 临时图 15/15 步成功（2026-12-06，1073741872 保留）、2026-12-04 1073741849 注入 nodeGraph 1073741825；均非本轮；plan 的 resources 阶段当前被 SKILL_BINDING_REQUIRED 阻断（demo 蓝图），inject 前序未全绿 | P2-05 | 2026-12-07 |
| device | 真机证据（f22/f23/截图/日志） | candidate | qianxing/shapefit/examples/runtime-test/README.md · docs/QIANXING-FIELD-NOTES.md · qianxing/knowledge/field-notes.json · experience/p0/capability-probes/logs/verify-demo.txt | 本轮无真机试玩：f22（服务端节点打印）/f23（客户端 Lua）日志、截图均未新取；A6 临时图 1073741873 截图仍待人工；设备日志是二进制 .gia（非文本），仓内无解析器/断言；读日志只能靠字符串检索；device evidence 规范（截图必须 playScreenshot/renderPaintPng，不是文件存在）只在文档与 field notes | P1-02 | 2026-12-07 |

## 3. 逐项探测记录

### simulator · 模拟器（save/playStart/PNG/日志）

- 状态：candidate
- 检查日期：2026-12-07
- 探测：`node experience/p0/capability-probes/artifacts/simulator-probe.mjs` → exit 0；加载既有存档 chess-t1.save.json(386,687B) → play('start') running=true canvas=pc-16-9 logs=40；playScreenshot 1600×900 PNG 97,670B（面 0）；505ms。证明模拟器本身可无头出图+出日志。
- 探测：`node --test test/qianxing-*.test.js（逐文件，28 个）` → 26 个 exit 0；本项无适配器测试。仓库无 blueprint/Lua→simulator save 的适配代码（grep miliastra/playScreenshot 仅命中 assets/catalog 与 lua/tests/api-sim.mjs）。
- 证据：`experience/p0/capability-probes/artifacts/simulator-probe.mjs` · `experience/p0/capability-probes/logs/simulator-probe.json` · `experience/p0/capability-probes/artifacts/simulator-shot.png` · `skill/qianxing-forge/references/sim.md` · `qianxing/lua/tests/api-sim.mjs`
- 缺口：无模拟器适配器：blueprint/Lua → simulator save 的链路不存在（P1-01 未开工），save 可重开/playStart 只对既有存档验证过；本轮只加载仓库外既有工程 E:/h/chess-t1，未从套件产物生成 save；客户端日志 40 条来自该存档，非本轮生成逻辑；playScreenshot 需要 file:// 绝对路径 import 模拟器 controller，套件侧无稳定入口（未接插件/adapter）
- 承接：P1-01
- 说明：模拟器本体（Playwright/adapter 之外的 studio host controller）本轮实测可用；缺口在套件侧适配器，不在模拟器。

### gia · GIA/import（控件模板/实例）

- 状态：candidate
- 检查日期：2026-12-07
- 探测：`node qianxing/shapefit/cli.mjs fit --input qianxing/shapefit/fixtures/images/shapes-96x96.png --out experience/p0/capability-probes/tmp/shapefit --count 60 --name probe-shapes --json` → exit 0；primitive 后端 <machine>/go/bin/primitive.exe；61 primitives，PSNR 29.84，coverage 0.961；产出 probe-shapes.container-node.gia 53,280B + .lua + preview/compare PNG。
- 探测：`node qianxing/shapefit/cli.mjs validate --gia experience/p0/capability-probes/tmp/shapefit/probe-shapes.container-node.gia --json` → exit 0；ok=true errors=[]；which=70 模板 guid=1073741850，children 61，gameVersion 7.1.0，payload 53,256B。结构级校验通过。
- 探测：`node E:/h/genshin-ts/bin/gsts.mjs sim:import --gia <我们的 GIA> --gil <1073741852.gil> --format json（只读分析，不带 --apply）` → exit 0；GIA 62 节点；目标 1073741852 默认布局 1073741825、现有容器 7；items 62/62 UNSUPPORTED，needs=「客户端控件模板创建（模板根 类2序6…）」→ 当前宿主不支持 which=70 落地。
- 证据：`qianxing/shapefit/cli.mjs` · `qianxing/shapefit/export/gia.mjs` · `qianxing/shapefit/fixtures/gia/container-node-oracle.gia` · `experience/p0/capability-probes/tmp/shapefit/probe-shapes.container-node.gia` · `experience/p0/capability-probes/logs/sim-import-analysis.json` · `experience/evidence/2026-12-05-shapefit-import/REPORT.md` · `qianxing/shapefit/examples/runtime-test/README.md`
- 缺口：GIA 生成与结构校验本轮通过，但落到地图不可行：sim:import 只读分析 62/62 UNSUPPORTED（宿主未实现客户端控件模板创建）；导入是追加非幂等（2026-12-05 差分报告限制 1/3）；实例挂 ClientUIPrototypeHierarchyRoot 不在默认布局成员表，游戏内渲染未验；shapefit 生产链未接 forge build；GIA 文件名含时间戳 → 两次导出字节不同（确定性只到结构级）
- 承接：P2-02
- 说明：本轮实跑的是「图元 PNG → primitives → 容器节点 GIA → 结构校验」段；到地图的 last mile 被宿主 which=70 创建缺口阻断，需 GIA/import 或编辑器手工导入。

### map · 地图（create/init/resync/回读）

- 状态：candidate
- 检查日期：2026-12-07
- 探测：`node scripts/qianxing-l0.mjs --map-id 1073741852 --json --out experience/p0/capability-probes/logs/l0-readonly-rerun.json` → exit 0；18/18 通过 · 22,583ms；地图 1073741852 sha256 e23567f4…e277；maps/mounts/node-graphs/signals/ui/scripts/resources/world/bindings 只读回读全绿。
- 探测：`node E:/h/genshin-ts/bin/gsts.mjs -c gsts.config.ts maps --format json` → exit 0；本机 14 张地图可读（1073741876…1073741825 段）。
- 探测：`node scripts/qianxing-l0.mjs --json（历史默认图 1073741850）` → exit 1；stderr「找不到地图 1073741850 的 .gil（用 --gil 指定）」→ 旧证据命令不能原样复跑，必须显式 --map-id/--gil。
- 证据：`experience/evidence/qianxing-map-create-20261204.json` · `experience/evidence/qianxing-l1-temp-map-20261206.json` · `experience/evidence/stage-a-20261206/README.md` · `scripts/qianxing-l0.mjs` · `experience/p0/capability-probes/logs/l0-readonly-rerun.json` · `experience/p0/capability-probes/logs/l0-default-map-missing.json` · `experience/p0/capability-probes/logs/maps-list.json`
- 缺口：本轮禁写：create/init/resync 未复跑；只有历史证据（1073741847 创建+编辑器往返、L1 临时图 1073741872/1873）；编辑器可见性判据（Temp/<id>.gil 与 Save sha 一致 + 用户截图）需人工打开编辑器，本轮无；L0 脚本默认会写 experience/evidence/qianxing-l0-readonly-<UTC日期>.json（即使只传 --json）；本轮首跑曾覆盖该文件，已恢复并改用 --out
- 承接：P2-01
- 说明：读路径本轮 verified 级：14 张图列表与 1852 全 18 探针可复跑。写路径（create/init/resync）凡本轮未跑，一律按 candidate 记。

### ui · UI 落地（容器/控件树/回读）

- 状态：candidate
- 检查日期：2026-12-07
- 探测：`L0 探针 ui.list：gsts assets:ui list --gil <1073741852.gil> --flat --format json` → exit 0；1,231ms；输出 2,602,643B JSON flat 控件树（含层级根）。读面可用。
- 探测：`gsts sim:import --gia <probe-shapes.container-node.gia> --gil <1073741852.gil> --format json（只读）` → 62/62 items UNSUPPORTED：模板根/子控件都需要「客户端控件模板创建」，当前宿主未实现 → 套件无法用 GIA 批量落 UI。
- 探测：`node qianxing/shapefit/cli.mjs doctor --json；node --test test/qianxing-blueprint.test.js` → doctor exit 0（模块 12 个 ready）；blueprint 测试 12/12 pass，含 TEXTBOX_FIT 校验（FN-001 框高 <1.45×font+4 报警）。
- 证据：`qianxing/knowledge/ui-controls.json` · `qianxing/blueprint/validate.mjs` · `docs/QIANXING-FIELD-NOTES.md` · `qianxing/knowledge/host-capabilities.json` · `experience/p0/capability-probes/logs/l0-readonly-rerun.json` · `experience/p0/capability-probes/logs/sim-import-analysis.json` · `experience/evidence/2026-12-05-shapefit-import/REPORT.md`
- 缺口：client-container 新建后子控件追加失败（上一轮会话实测 D37；仓库内无对应证据文件，host-capabilities.json 只记录 f503 成员表/容器子树语义），本轮未复跑写路径；模板批量创建宿主未实现：sim:import 62/62 UNSUPPORTED，GIA 通道也只到结构级；与 sim:import 分析一致：控件模板落地是当前主阻断；按钮六件套/层序/遮挡只在文档与单测，缺真机截图
- 承接：P2-02
- 说明：读面（ui list 2.6MB 树）本轮实跑通过；写面主路被宿主 which=70 缺口堵住，次路 client-container f503 追加失败只有会话记录（无仓内证据文件），需在 P2-02 先定路线。

### lua · Lua（三同步/register/mount）

- 状态：candidate
- 检查日期：2026-12-07
- 探测：`node --test test/qianxing-lua.test.js；node --test test/qianxing-lua-generate.test.js` → 两个文件均 exit 0：lua 23/23 pass；lua-generate 6/6 pass（3s）。仅静态/生成级。
- 探测：`QIANXING_HOST=E:/h/genshin-ts node examples/qianxing/demo/build.mjs --compile --out <tmp>` → exit 0；Lua 2 个脚本，静态校验通过 2 / 失败 0；lua/hud.lua、lua/result.lua 与 lua-check.json 落盘。
- 探测：`L0 探针 scripts.list：gsts assets:scripts list --gil <1073741852.gil>` → exit 0；registryEntries=7； guid=1073741825 name=probe path=default_import_file/lua/probe.lua external=2865B（既有地图读回，非本轮写入）。
- 证据：`qianxing/generate/lua.mjs` · `test/qianxing-lua.test.js` · `test/qianxing-lua-generate.test.js` · `experience/evidence/qianxing-temp-map-acceptance-20261204.json` · `experience/evidence/qianxing-l1-temp-map-20261206.json` · `experience/p0/capability-probes/logs/qianxing-tests.txt` · `experience/p0/capability-probes/logs/demo-compile-host2.txt`
- 缺口：本轮未跑 register/mount（写操作）：三同步（inline + external_lua_file + Temp）与热更后重注入边界无本轮证据；历史证据只到 2026-12-04 临时图 external 6063B + mount 1073742506↔1073741825；L1 脚本会写临时图，本轮禁跑；缺 gate：只改 Lua 热更 vs 改控件/图必须重载，没有自动判据
- 承接：P2-03
- 说明：生成/静态校验本轮通过；落地（注册+挂载+三同步回读）只有历史证据，按 candidate 记。

### signal · 信号（4 定义/注册/回读）

- 状态：candidate
- 检查日期：2026-12-07
- 探测：`L0 探针 signals.inspect：gsts assets:signals inspect --gil <1073741852.gil>` → exit 0；478B 文本：signals=3；qax_bgm send=1610612747 monitor=1610612748 server=1610612749 clientScript=1610612739 params=[index:int]。四条内置复合定义在真实地图可见。
- 探测：`node --test 相关：test/qianxing-plan.test.js / qianxing-apply.test.js` → 计划器/执行器测试 exit 0（plan 14/14、apply 17/17，19s），含 signals 步骤与回读命令结构；但默认不碰真机。
- 证据：`experience/evidence/qianxing-temp-map-acceptance-20261204.json` · `qianxing/knowledge/ledger-evidence.json` · `qianxing/shapefit/examples/runtime-test/README.md` · `experience/p0/capability-probes/logs/l0-readonly-rerun.json`
- 缺口：register 是写操作，本轮禁止执行；上一条 4 定义读数来自 2026-12-05 的历史写入（1852 保留至今）；缺负例 gate：缺 client-script 条时编辑器拒载（历史教训）未机器化；信号参数类型/上限（≤12）只在 plan/单测，无真机失败用例
- 承接：P2-04
- 说明：本轮拿到的是「注册后可回读」的只读半段（真实地图 1852，signals=3 四 id 齐）；注册写路径按历史证据记 candidate。

### variable · 变量（创建/list 回读）

- 状态：candidate
- 检查日期：2026-12-07
- 探测：`L0 探针 custom-variables.list：gsts assets:custom-variables --gil <1073741852.gil> --entity 1094713345 --list --format json` → exit 0；197B JSON：{entityId:1094713345, kind:"entity-custom-variables-list", …}。读面可用（本轮地图 1852 无自定义变量内容，历史图有 wave/hp/flag/tag 四变量）。
- 探测：`node --test test/qianxing-assets.test.js；test/qianxing-plan.test.js` → assets 11/11 pass；plan 14/14 pass。计划器含 resources/变量步骤，默认走 fake host，不验证真实写盘。
- 证据：`experience/evidence/qianxing-temp-map-acceptance-20261204.json` · `experience/evidence/qianxing-l1-temp-map-20261206.json` · `qianxing/knowledge/ledger-evidence.json` · `experience/p0/capability-probes/logs/l0-readonly-rerun.json`
- 缺口：本轮未跑 create（写操作）；类型/默认值/实体三项回读只在 2026-12-04 临时图（wave:int=0 / speed:float=1.5 / label:str=hello）；缺 gate：变量创建后 list 回读未与 plan 阶段绑定；1852 目标实体当前读回为空，不能用作变量存证地图
- 承接：P2-04
- 说明：与 signal 同源：读面本轮通过，写面（create）按历史证据记 candidate。

### graph · 服务端图（g.server/onSignal/发送）

- 状态：candidate
- 检查日期：2026-12-07
- 探测：`L0 探针 node-graphs.read / mounts.list：gsts assets:node-graphs read --gil <1073741852.gil> --json；assets:mounts list` → exit 0；graphs=1（1073741825 _GSTS_qax_server_signal）；mounts：== node graphs (1) == graph=1073741825 … definitions (2)。既有图未挂当前 1852 布局（只读快照）。
- 探测：`node experience/p0/capability-probes/artifacts/compile-probe-demo.mjs` → exit 0；demo 蓝图编译出 dist/src/game.json 1,193B（1 条 IR：node_graph server beyond entity id=1073741825 variables wave/coreHp/gameOver）+ game.gia 667B → 生成端 g.server 能编成非空 IR。
- 探测：`node --test test/qianxing-nodes.test.js；qianxing-creation-chain.test.js；qianxing-logic.test.js` → 全 exit 0：nodes 9/9、creation-chain 18/18、logic 17/17；客户端图执行通道仍标注未实现（M4）。
- 证据：`experience/evidence/qianxing-slice-20261204.json` · `experience/evidence/qianxing-skill-chain-20261204.json` · `experience/evidence/qianxing-creation-t1-20261204.json` · `scripts/qianxing-decode-check.mjs` · `experience/p0/capability-probes/logs/l0-readonly-rerun.json` · `experience/p0/capability-probes/logs/compile-probe-demo.json`
- 缺口：本轮未做 create/inject/mount（写操作）：图存在与挂载只能引用历史证据（1073741825 挂 1094713345，T2 日志 boot）；编译产物只到 .gia/game.json，未注入地图；客户端图执行通道仍缺（hud-score 未生成 g.server handler）；f22 行为断言缺 gate；decode 断言脚本存在但本轮只做只读检查，未对注入产物复跑
- 承接：P2-05
- 说明：阶段门在 P3-01（g.server/onSignal 非空编译）与 P3-03/P3-04（占位/注入/挂载）；P2-05 先补每步回读报告。

### compile · 编译（带 mapId 的 .gia/game.json）

- 状态：candidate
- 检查日期：2026-12-07
- 探测：`node -e 调用 ensureHostLink + compileProject（apply 等价序列，工程 experience/p0/capability-probes/tmp/demo-compile-host）` → exit 0；宿主 93957ae5 真编译：dist/src/game.gia 667B + game.json 1,193B（IR node_graph id=1073741825，variables wave/coreHp/gameOver）+ game.gs.ts/index.gs.ts。config=gsts.compile.config.ts。
- 探测：`QIANXING_HOST=E:/h/genshin-ts node bin/forge.mjs qianxing build qianxing/adapt/fixtures/test-game --compile --out <tmp>` → exit 0 但 dist 只有 game.gs.ts/index.gs.ts，无 .gia/game.json，且报告无失败（假绿）→ CLI build --compile 未建 node_modules/genshin-ts 链接，编译实际失败。
- 探测：`node .../compile-probe-demo.mjs → validateArtifacts` → compile.ok=true、artifacts 含 game.gia/game.json；但 validateArtifacts.ok=false：expected dist/src/index.gia，actual dist/src/game.gia（缺省期望名与实际产物不符，假红）。
- 证据：`experience/p0/capability-probes/logs/compile-probe-demo.json` · `experience/p0/capability-probes/logs/demo-compile-host.txt` · `experience/p0/capability-probes/logs/build-test-game-compile.txt` · `qianxing/host/xgenshin.mjs` · `test/qianxing-host.test.js` · `experience/evidence/qianxing-real-host-compile-20261204.json`
- 缺口：套件入口 build --compile 独立运行会假绿：不建 node_modules/genshin-ts 链接 → 宿主编译失败但 exit 0、无 .gia，只有 warning；validateArtifacts 默认期望 dist/src/index.gia，与实际 dist/src/game.gia 不符 → 正确产物被判红；唯一直实宿主 E2E 测试默认 skip（QIANXING_TEST_REAL_HOST=1 才跑），且会写宿主仓库 .tmp-qx-test-<pid>，本轮按只读约束不跑
- 承接：P2-05
- 说明：编译能力本体（宿主 93957ae5）本轮实跑成功并可复现；但套件入口两处假绿/假红构成阻断缺口，故记 candidate。阶段门在 P3-02。

### inject · 注入（node-graphs/injectProject）

- 状态：candidate
- 检查日期：2026-12-07
- 探测：`node bin/forge.mjs qianxing plan examples/qianxing/demo --blueprint examples/qianxing/demo/blueprint.json --out <tmp>` → exit 0；planHash 58bac098fa3a；阶段：map ✓2 / resources ✗1（SKILL_BINDING_REQUIRED）/ ui ◐12（FLOATING_PAGE_DEFERRED）/ scripts ✓3 / compile ✓1 / inject ✓3 / mount ✓1 / sync ✓1 / verify ◐2。
- 探测：`node --test test/qianxing-apply.test.js` → exit 0；17/17 pass（19s），fake host 覆盖执行器 dry-run/回读/回滚结构；默认不写真实地图。
- 证据：`qianxing/apply.mjs` · `qianxing/host/xgenshin.mjs` · `docs/QIANXING-ASSEMBLY.md` · `experience/evidence/qianxing-l1-temp-map-20261206.json` · `experience/evidence/qianxing-temp-map-acceptance-20261204.json` · `experience/p0/capability-probes/logs/plan-demo.txt`
- 缺口：apply/inject 均为写操作，本轮按约束禁止执行；injectProject 需要 gsts.config.ts 带 inject（gameRegion/playerId/mapId/nodeGraphId）+ 真实地图；历史证据：L1 临时图 15/15 步成功（2026-12-06，1073741872 保留）、2026-12-04 1073741849 注入 nodeGraph 1073741825；均非本轮；plan 的 resources 阶段当前被 SKILL_BINDING_REQUIRED 阻断（demo 蓝图），inject 前序未全绿
- 承接：P2-05
- 说明：阶段门在 P3-03（图存在、0 悬空）与 P3-04（挂载行存在）；本轮只验证到 plan 结构与执行器单测。

### device · 真机证据（f22/f23/截图/日志）

- 状态：candidate
- 检查日期：2026-12-07
- 探测：`node bin/forge.mjs qianxing verify examples/qianxing/demo/blueprint.json --out experience/p0/capability-probes/tmp/verify` → exit 0；真机试玩清单 23 项（面板 2/控件 14/按钮 2/文本 2/素材 6/音频 0）；写出 playtest-checklist.json + .md（只生成清单与证据槽，不产生真机日志）。
- 探测：`ls BeyondLocal/110170759/Beyond_Debug_Log（只读）` → 20 个 .gia 设备日志（最新 2026-12-06_10-30-56_3638_110170759.gia）；3633 号 254,316B 二进制内含 qax-server-signal-armed 等字符串。本轮无游戏会话，未产生新日志/截图。
- 探测：`读 qianxing/shapefit/examples/runtime-test/README.md（v1–v12 真机记录）` → 记录日志 3628/3630/3633 三份真机判读（f22/f23 锚点、控件树 n=32、字体 A/B），地图 1073741852；属历史证据，本轮不可复跑（需游戏客户端）。
- 证据：`qianxing/shapefit/examples/runtime-test/README.md` · `docs/QIANXING-FIELD-NOTES.md` · `qianxing/knowledge/field-notes.json` · `experience/p0/capability-probes/logs/verify-demo.txt`
- 缺口：本轮无真机试玩：f22（服务端节点打印）/f23（客户端 Lua）日志、截图均未新取；A6 临时图 1073741873 截图仍待人工；设备日志是二进制 .gia（非文本），仓内无解析器/断言；读日志只能靠字符串检索；device evidence 规范（截图必须 playScreenshot/renderPaintPng，不是文件存在）只在文档与 field notes
- 承接：P1-02
- 说明：清单生成器本轮可用；真机证据本体（截图+日志）需要人在游戏里跑，按 candidate 记。阶段门在 P3-05（f22 行为断言）与 P6-05（逐项证据）。

## 4. 维护

- 只有本轮实际跑通或仓库内有可复跑证据时才可标 verified；不得把历史宣称当验证。
- 宿主 commit 变化后，verified 需要重跑并更新 checkedAt；
- 校验：`node scripts/qianxing-p0.mjs --check`。

## 5. 勘误与路径级更正（2026-12-07 追加）

- **本文件是 P0-05 只读取证轮（2026-12-07 03:00）的快照**，其中 gia / ui 的「阻断」只对 **GIA CLI 导入（`sim:import --apply`）** 成立（我们的包 62/62 UNSUPPORTED，tetris 官方整合包同样全 UNSUPPORTED）；位置：`../docs/foundation/PATH-MATRIX.md`。
- 客户端控件模板/容器/控件落地**并非不支持**：2026-12-05 lua 会话已由用户+AI 用「shapefit `import.mjs` 直写 .gil 模板+实例」+「`assets:ui container instantiate`」+「`assets:ui create --on container:<实例节点>`」+「`assets:scripts register/update/mount`」完成并真机试玩（图元交互/按钮/标签）。证据：`../experience/foundation/reference/LUA-SESSION-PATH.md`、`../qianxing/shapefit/examples/runtime-test/README.md`、`../experience/evidence/2026-12-05-shapefit-import/REPORT.md`（八判据 8/8）。
- 「新建裸 client-container 后直接 `--on container:<id>` 追加」失败（f503 成员表缺失）也只代表这一种目标对象，不代表能力不可用；追加目标是**实例节点**或**模板节点**。
- 能力终态与证据以 `../experience/foundation/FOUNDATION-MATRIX.json`（F7）与 PATH-MATRIX 为准；本快照的 candidate 状态不代表能力终态。


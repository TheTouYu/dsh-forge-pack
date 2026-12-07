# 跨项目只读观察与 L2 环路迁移证据（2026-12-07）

> 本轮在 meta-forge（L0）只读观察三个接入项目，并在 xiangqi-master（L2）交付 RFC-20261205-02 的迁移。
> 环境：Windows 10/11 · Node v24.9.0 · git SSH 可用（代理环境）。

## 1. 环境恢复：缺失的 L2 两仓不是被删，是这台桌面没克隆

- 现象：`metaf lab sync` 只有 1/3 可用（xiangqi-master、stardust-survivors 路径不存在），`methodDrift`/REPORT 把两项目标为「不可用」。
- 根因：`metaf.config.json` 的 `../xiangqi-master` 与 `../stardust-survivors` 是另一台机器（手机 proot）的工作区布局；本机从未克隆。
- 证据：`git ls-remote git@github.com:TheTouYu/xiangqi-master.git` → master fba110b；`stardust-survivors` → main 995355b（私有仓，API 匿名 404，SSH 可读）。
- 处置：克隆到 `../xiangqi-master`（3.9M）与 `../stardust-survivors`（1.7M），`npm install` 走代理秒级完成；lab sync 变为 3/3 可用，仅剩 stardust 无 feedback 的真实数据缺口。
- 顺带审计：远端 `win11` 分支是 main 的祖先（merge-base = win11 尖端，win11 领先 0），不是并行线；本地 main 15 个提交已推送 origin（a5ad0f1..c472224）。

## 2. 四项目只读指标矩阵（metaf --project <dir> metrics --readonly --json）

| 项目 | reentryCost | toolEfficiency | feedbackClosure | methodDrift | acceptanceCoverage |
| --- | --- | --- | --- | --- | --- |
| meta-forge（本仓） | ok 6,450 tok（3,177/835/2,438） | bad（已知：窗口内 120,016ms 前台 git pull；12-14 复测） | bad（open 8 / high 5） | ok | warn |
| game-forge | bad 14,107 tok（7,437/1,273/5,397） | unknown（未启用 efficiency） | bad（open 8 / high 6） | warn | warn |
| stardust-survivors | ok 3,069 tok（1,511/1,128/430） | unknown（未启用） | unknown（无反馈） | unknown | warn |
| qianxing-xiangqi | ok 3,304 tok（1,476/1,090/738） | unknown（未启用） | unknown（无反馈） | warn | warn |

判定：

- toolEfficiency 对未启用项目输出 `unknown` + opt-in 动作（不判失败、不误报），跨项目泛化符合 spec/08 §2.2。「只读观察」不需要改目标仓库。
- reentryCost 能区分膨胀项目：game-forge 14.1k（HANDOFF 7.4k）为 bad，stardust 3.1k 为 ok；动作指向最大分项，可执行。
- 所有读取均零写入（`readonly: true`），目标仓库 git status 不变。

## 3. L2 xiangqi 迁移交付（RFC-20261205-02）

分支 `feat/loop-speedup-20261207`（4 commits：bf5aa55/7232cb8/8a571c4/bd08648），证据 `../xiangqi-master/docs/LOOP-SPEEDUP-EVIDENCE-2026-12-07.md`。

| 项 | 迁移前 | 迁移后 |
| --- | --- | --- |
| verify | 45.7s（重跑 test + snapshot dpr1；缺 dist 时端口重试 25s） | 1.2–1.45s（只校验 TAP + meta sha256） |
| 快照 all dpr2 | 25.8s/轮（含 35MB contact.png） | 冷 16.6–17.9s · 热 0.39s（0 渲染） |
| 联系表 | 每轮生成 | `--contact` 按需（默认不生成） |
| 测试 | 213（verify 内再跑一次） | 218 / 218（`test:report` 一次，9.3s） |
| 回接 | 17,645 tok（基线口径） | 7,528 tok（handoff 2,720 / agents 3,010 / state 1,798） |
| 两轮复测 | — | 冷 27.25s · 热 11.04s |

失败路径已被单测覆盖：输入变化 → 证据过期红；PNG 被改 → sha256 不一致红；产物缺失/场景不足/dpr≠1 终图口径 → 各自红；缓存删除/`--force` 回退全量。

## 4. 跨平台泛化缺口（本轮在 Windows 暴露，Linux 不触发）

1. **fs.cpSync(recursive) 原生崩溃**：Windows + Node v24.9，源/目标路径含非 ASCII（`Desktop/游戏/...`）时进程以 `-1073740791`（0xC0000409 STATUS_STACK_BUFFER_OVERRUN）退出。
   - xiangqi `tools/build.mjs` 只复制了 index.html/styles.css 就崩（dist 不完整），`tools/build-apk.mjs` 同风险；
   - stardust `tools/build.mjs` 与 `test/build-output.test.js` 因此整文件失败（不是业务回归）；
   - 最小复现：ASCII 临时树 60 文件稳定、单文件稳定、`cpSync('.')` 偶发能过；`cpSync('src'/'tools'/'tools/lib')` 及任一中文绝对路径必崩。
   - 已在 xiangqi 落地 `tools/lib/copy.mjs`（readdir + copyFileSync）并替换全部 cpSync；build 70 文件 exit 0。game-forge 模板 `templates/game/tools/build.mjs` 仍用 cpSync，见 RFC-20261207-02。
2. **ESM 动态 import 的 Windows 绝对路径**：`import('C:\\...')` 报 `Only URLs with a scheme in: file, data, and node`；需 `pathToFileURL()`。xiangqi verify 的 13 处已统一。
3. **Node 24.9 无内置 json test reporter**：`--test-reporter=json` 会去找名为 json 的包；证据改为 TAP + 摘要解析。
4. **默认测试发现越界**：`node --test`（不传路径）会扫进 `tools/android/test/desktop-http/run.mjs`，缺 APK 构建产物必红（214 tests/1 fail）；证据生产者必须显式列 `test/*.test.js`。
5. **新 clone 缺 dist 让 verify 假失败**：LAN 检查会重试 5 个端口 ×5s；已改为缺 `dist/index.html` 快速失败并提示 `npm run build`。
6. **第三方门禁抓出 4 个「单跑 ≠ all」**：用 game-forge 模板 snapshot-check 在 xiangqi 真实 69 场景跑（71 命令）：all×2 全稳定，但 collection-grove / collection-honor / collection-skins-frames / collection-profile-frame 单跑与 all 的 sha256 不一致（0xC 类差 3.4k–22k 像素），根因是 collection 场景「离开页签标记已读」的生命周期把上一场景状态带进截图——项目自称的「单场景=all 逐字节一致」并未覆盖这 4 个。
   - 收敛过程（每一轮都由外部工具指出，不靠自证）：4 个（collection 红点生命周期）→ 9 个（settings 时间档/动效、收藏分类、时间线时间戳）→ 2 个 → **0 个**。修复：snapshot.mjs 每个场景统一 `resetScenarioState`（progress/guide/timeControl/motion/collectionTab/collectionCategory/场景入口）+ 冻结 `Date.now`（recordWin 连续调用会撞毫秒，改变成长时间线排序）+ collection 场景强制干净入口。
   - 最终数字：71 命令 **cold 84.8s → warm 0.31s（cached:true / 0 命令）**，0 failures；69 场景内部门具单跑 18.6s/热 0.39s。
   - 意义：这证明 §6.5 的「外部证据门禁」能从真实项目里捞出项目自证漏掉的问题，模板工具本身在 69 场景/71 命令规模可用。

## 5. 判定与下一步

- RFC-20261205-02：L2 迁移完成（verify 去重/快照增量/联系表按需/回接 ≤8k 全部达成）；未在本机重跑 browser E2E 与 APK（需 Playwright chromium/Android 工具链），列入 xiangqi nextActions。
- 新增 RFC-20261207-02（跨平台文件复制原语）：L1 模板仍用 cpSync，Windows 用户首次构建必崩；需套件会话修模板并加中文路径回归。
- 迁移后必须用第三方 snapshot-check 全场景复核（all×2 + 单跑），项目自证只能证明它覆盖过的场景；本轮累计 9/69 的场景差异就是这么抓出来并收敛到 0 的。
- toolEfficiency 复测仍按原计划 2026-12-14（两个完整等长 7 天窗口；本轮不改阈值、不加例外）。
- lab sync 后 REPORT 更新：retro 59 / feedback 41 / RFC 候选 29；stardust feedback=0 作为真实缺口保留。

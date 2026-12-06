# M4.5 编辑器差分清单（前提能力）

> 目的：官方 API 里有 5 类测试有前提，而宿主 CLI 还没有写入面。**先差分闭环 wire，再补 CLI，再启用 case**；
> 不用 SKIP 冒充通过。测试床：地图 1073741852「QAX API 测试台」（GF验收01 的克隆）。
> 快照目录（宿主证据仓，不进 game-forge）：`E:/h/genshin-ts/evidence/2026-12-04-qax-api-testbed/`。

## 0. 操作纪律

1. 编辑器打开 1073741852；**打开后先不要保存**，等我们复制 before 快照。
2. 每个动作只做一个变化，保存一次；保存后立刻在会话里说「D<n> 存了」。
3. 我们复制 after 快照并做 root/记录级差分，给出 wire 结论后再进行下一个动作。
4. 差分期间不要用 CLI 写这张图（编辑器内存会覆盖盘外写入）。
5. 每次保存后记录：动作、编辑器版本、地图 sha256、大小。

快照命令（宿主仓库）：

```bash
cd E:/h/genshin-ts
node -e "const fs=require('fs'),c=require('crypto');const p='C:/Users/Administrator/AppData/LocalLow/miHoYo/原神/BeyondLocal/110170759/Beyond_Local_Save_Level/1073741852/1073741852.gil';const b=fs.readFileSync(p);fs.mkdirSync('evidence/2026-12-04-qax-api-testbed/raw',{recursive:true});fs.copyFileSync(p,'evidence/2026-12-04-qax-api-testbed/raw/<label>.gil');console.log(c.createHash('sha256').update(b).digest('hex'),b.length)"
```

## D1 · 客户端控件模板（阻塞 InstantiateClientUIControl / grid item / reference）

- 动作：在布局里选中容器节点下的文本框（probe_text；或先在控件组库新建一个客户端控件模板），
  用编辑器「存为模板 / 保存为模板」功能存成模板；保存地图。
- 期望 wire（我们已从 GIA 导入样本推得，待编辑器确认）：
  模板记录 = 实例副本去 `f504` + 追加 `f502{12{seq}}` + `f502{14{}}`，fam 5/6/4，记录进 root9 顶层索引；
  seq = 图内模板序号 max+1；模板 GUID 即模板索引。
- 我们要确认：① 模板记录与实例的字段差异；② 是否写其他 root（模板列表/库）；③ 原实例是否被升格/改指；
  ④ 模板是否出现在 root9 索引以及哪个父级（若有）。
- 差分命令（宿主）：`quickstart_diff.py before.gil --after after.gil` 或 `ui/src/record.ts` 自写 dump；
  对照我们生成的候选（C 的 `template from-control`）。

## D2 · 多语言文本（阻塞 GetText）· 仍需用户差分（唯一未闭合）

- 入口判读（2026-12-04，用户截图确认）：「多语言文本管理」有两个页签——
  - 「编辑器内提取文本」：自动从存档提取已有文本（成就/聊天/阵营/控件组），只服务翻译上传工作流，**列表不暴露 ID**；
  - 「脚本文本变量」：**+新增文本变量**，才是 `game.GetText(textMapId: string)` 的数据源（client-api.json 官方 mhtakr07vej4 §6 note）。
- 动作：在「脚本文本变量」页签 +新增文本变量：变量名 `qax_text_hello`、简中值 `QAX本地化OK`（无空格）、是否需要翻译=否；保存地图。
- 要拿到：编辑器显示的文本映射 ID（string）与它在 GIL 里的 root/记录形态（**可能是 .gil 内新 root，也可能是 sidecar 文件**——差分时同时 `ls -la`+sha 地图目录）。
- 差分：`node E:/h/genshin-ts/tools/qax-diff.mjs before.gil after.gil`（先用 --root 50/9 看，若出现新 root 再 --root N --depth 8）。
- 用途：`game.GetText(textMapId)` 真机断言返回该文本；同时更新 C-TEXTMAP 台账与宿主 CLI 计划。

## D3 · 界面动效资源（阻塞 AnimationControl.PlayAnimation / FullscreenAnimation）· **已由存量样本闭合，无需用户差分**

- 2026-12-04 wire-scout 存量扫描结论（证据 `E:/h/genshin-ts/.scratch/qax-wire/REPORT.md`）：
  - 真实已选资源样本 = 地图 1073741846「中国象棋」记录 1073742513/1073742514，组件 43B：
    `记录.f505[type=98].f503.f86 = { f501: 10001001 }`（hex `b20506 a81fe9b4e204`）；
    未选资源 = 37B 空 message（`f86 len=0`）。语义名 10001001 = 「雷能量满值1」（resources/ui_semantic_names.json UI_EFFECT_NAME_BY_ID）。
  - 全屏 99 资源槽为 `f503.f87`，对称推断（无已选资源样本，真机 read 会暴露）。
  - 创建 donors（ui/src/create-donors-client-controls.ts）只写 37B 空槽 → CLI 能建控件但不能选资源。
- 注入工具：`E:/h/genshin-ts/tools/qax-anim-set.mjs`（wire-scout task-4；--input/--output，把 t_animation(98/f86)、t_fsanim(99/f87) 写成 {f501:10001001}，37B→43B）。
- 仍需（可选）：若 `playSoundEffect` / `layer` 字段 wire 也要断言，再让用户在已有动效控件上各保存一次并 diff 98 组件 f503 内新增字段；本轮字段写读用 Lua 往返即可。

## D4 · 第二个客户端控件ID脚本变量（阻塞多变脚本变量，不影响本轮主套件）

- 动作：客户端脚本资源管理器 → probe 脚本（或新脚本）→ 再加一个「客户端控件ID」变量
  （例：`probe_text_2 = 1073742504` 或另一个控件），保存地图。
- 要确认：f50 条目里多个 `f7/f8` 的排列顺序（是每变量 f7+f8 相邻，还是全部 f7 后全部 f8）。
- 本轮套件只用单变量；这个差分是给生成器/同一脚本多控件回退用。

## D5 · 模板引用控件（ReferenceControl.referencedPrefabIndex）

- 动作：在容器节点下建一个「模板引用控件」，在编辑器里把它的引用模板设为 D1 的模板；保存地图。
- 要确认：`referencedPrefabIndex` 指向模板 GUID 还是模板序号；用于 reference 字段/实例化断言。

## D6 · 动画/文本/按钮素材的可选补充

- 若 D2/D3 之外还有「预设按钮点击音效 clickAudioId」「图片素材 source/id」的默认值样本，顺带保存；
  这些字段可以运行时写读，但需要一个真实素材 id 才能断言画面/声音。

## 差分后产出（写入本仓库）

- `qianxing/lua/tests/api-capabilities.json` 更新 status/evidence/plan。
- 若发现与现有假设不一致：落 `qianxing/lua/diffs/FD-00xx.json`（title/evidence/expected/actual/impact/fix）。
- 宿主新增/修改的 CLI 命令写进 `qianxing/knowledge/host-capabilities.json` 的 lua.supported/missing。
- 差分报告：`E:/h/genshin-ts/evidence/2026-12-04-qax-api-testbed/README.md`（每轮：动作/大小/sha/增量/规则状态）。

## M4.6 注入流水线（D2 保存后的安全窗口执行，全部先候选后写活图）

前置：D2 保存完成、after 快照与差分做完、textMapId 已确认；编辑器**已关闭该地图或重新加载盘上状态**（防旧内存覆盖）。

0) 锁基线：`sha256sum` 活图 = after-D2 sha；备份活图到 `.scratch/qax-final/live-before-apply.gil`；
   `assets:scripts list --map-id 1073741852` 确认三脚本仍在（D2 保存若覆盖旧内存会丢，丢了就重新 register）。
1) 修脚本源（game-forge）：api-capabilities.json 把 C-TEXTMAP/C-ANIMATION/C-SERVER-SIGNAL/C-GLOBAL-VAR 升 supported；
   api-behaviors.mjs 的 GetText 用真实 textMapId 断言；api-suite.mjs 重新生成三件套。
2) 候选链（宿主，`.scratch/qax-final/`）：
   a. `node tools/qax-anim-set.mjs --input step0.gil --output step1-anim.gil`（t_animation/t_fsanim 写 10001001，+12B）
   b. `node_modules/.bin/tsx src/cli/assets_custom_variables.ts --config .../global-vars.gsts.config.ts --gil step1-anim.gil --output step2-vars.gil`（qax_player_var=7/qax_avatar_var=9，+504B）
   c. `node bin/gsts.mjs assets:node-graphs create --gil step2-vars.gil --output step3-graph.gil --name _GSTS_qax_server_signal`（图 id 由 preflight 读回）
   d. `node_modules/.bin/tsx tests/qax_server_signal/tools/inject-candidate.mts --gil step3-graph.gil --gia .scratch/qax-server-signal/dist/graph.gia --target 1073741825 --out step4-inject.gil`
   e. `node bin/gsts.mjs assets:mounts attach 1094713345 --graph 1073741825 --gil step4-inject.gil --output step5-mounted.gil`
   每步回读判据：animset=qax-diff 只两条 root9 记录 changed/+12B；vars=回读 9+1 实例；graph=list-gil-node-graphs 1 张/11 节点 + mounts entity 1094713345 + signals 不变。
3) 写活图：`cp step5-mounted.gil 活图`（保留 .bak）；然后 `assets:scripts update --write` ×3（更新 f5 源码 + external_lua_file + Temp），
   `maps:resync --map-id 1073741852`。若 assets:scripts update 的 --output 路径不可靠，就先把候选写成活图再 `--write` 更新脚本（顺序不能反）。
4) 写后回读：`assets:scripts list`（三脚本 sha=新生成）、`assets:signals inspect`（2 条）、`assets:mounts list`、`assets:node-graphs read`、qax-diff(活图 vs step5) 只差脚本段。
5) 真机：一次试玩 → 取 .gia f23 日志 → `node qianxing/lua/tests/api-report.mjs` 出报告：预期 989 全出现、skip 从 31 → C-CONTROLLER 15 + not-applicable 4 + device 3 = 22，pass ≈ 967。


### M4.6 注入流水线排练结果（2026-12-04 18:25，基线 d2c59126，未写活图）

- step0 445133 `d2c59126` → step1 anim 445145（+12B）→ step2 vars 445649（+504B）→ step3 graph wrapper 445708（+59B）→ step4 inject 447414（+1706B）→ step5 mount 447431（+17B，sha `51d80994…`）。
- 回读：root9 仅 2 条 CHANGED（t_animation 702→708B / t_fsanim 555→561B，各 +f86/f87.f501=10001001）；4.1.8.11 有 qax_player_var / qax_avatar_var（9+1 实例）；图 1073741825 `_GSTS_qax_server_signal` 11 节点；`assets:mounts list` = `target=1094713345 kind=entity graphs=1073741825`；信号注册 2 条不变。
- 候选留档：`E:/h/genshin-ts/evidence/2026-12-04-qax-api-testbed/raw/rehearsal-combined-d2c59126.gil`（sha 51d80994…，447431B）。
- 结论：D2 保存后只需把 step0 换成新基线重跑同一链；写活图后最后一步 `assets:scripts update --write` ×3 + `maps:resync`。


## M4.6 真机结果（2026-12-04 19:10，日志 3616）

- 两次试玩：3615（首轮）989 / pass=966 / fail=1 / skip=22；3616（修正断言后）**989 / pass=967 / fail=0 / skip=22 / gaps=0**（sha256 fefa77dc…；报告 `.qax/report-3616.{json,md}`）。
- 9 条目标 skip 全部转实测 PASS：GetText=QAX本地化OK；两控件 animationId=10001001（全屏 f87 推断正确）；playSoundEffect 读 false/写 true；PlayAnimation/StopAnimation played/stopped_id=10001001；GetGlobalCustomVariableValue level=42_player=7_avatar=9；RegisterServerSignalHandler hits=21_last=1_saw42=true（f22 服务端 armed×1 + pong×21）。
- 首轮唯一 FAIL 是测试侧断言缺陷（只看最后一条 pong，被其他 ServerSignal.Add* 用例的 pong 覆盖）；已改为窗口内 saw42 追踪，模拟器闸同步 967/0/22。
- 实时链：D2 保存 ba4d3c19 → 注入后 7aa93929（448861B）→ 编辑器保存 854b2a5e → 修正脚本 84247bc1 → 试玩后编辑器保存 45c0ab0c；每次保存后注入结构均保留（图/挂载/变量/动效/textmap 回读通过）。
- 剩余 22 skip = C-CONTROLLER 15（无手柄）+ not-applicable 4（script-upload/log-debug/per-frame-print/reconnect-destroy）+ device 3（Set/GetControllerFocus、key-handled）。


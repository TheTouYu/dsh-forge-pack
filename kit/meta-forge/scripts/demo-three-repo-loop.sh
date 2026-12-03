#!/usr/bin/env bash
# demo-three-repo-loop.sh — 在 /tmp 隔离复现「L2 游戏 → L1 套件 → L0 元方法」三层反馈环路
# 用法：bash scripts/demo-three-repo-loop.sh [--keep]
# 不写任何真实仓库；全部数据落在 mktemp 目录（--keep 时保留并打印路径）。
set -euo pipefail

WORKSPACE=/root/workspace
KEEP=0
if [ "$#" -ge 1 ] && [ "$1" = "--keep" ]; then KEEP=1; fi
DEMO=$(mktemp -d /tmp/metaf-loop-XXXXXX)
FORGE="node $WORKSPACE/game-forge/bin/forge.mjs"
METAF="node $WORKSPACE/meta-forge/bin/metaf.mjs"

step() { echo; echo "========== $* =========="; }
run()  { echo "$ $*"; "$@"; }

step "0. 准备工作区：$DEMO"

mkdir -p "$DEMO/game"
cp -R "$WORKSPACE/xiangqi-master/project" "$DEMO/game/project"
cp "$WORKSPACE/xiangqi-master/package.json" "$DEMO/game/package.json"
cp "$WORKSPACE/xiangqi-master/AGENTS.md" "$DEMO/game/AGENTS.md" 2>/dev/null || true
node -e "const fs=require('fs');const p='$DEMO/game/project/config.json';const c=JSON.parse(fs.readFileSync(p,'utf8'));c.name='demo-game';if(c.lab)delete c.lab.toolkitPath;fs.writeFileSync(p,JSON.stringify(c,null,2)+'\n')"
git -C "$DEMO/game" init -q 2>/dev/null || true
git -C "$DEMO/game" add -A 2>/dev/null || true
git -C "$DEMO/game" -c user.name=demo -c user.email=demo@local commit -qm "demo: base game repo" 2>/dev/null || true
echo '{"app":"xiangqi-master","schemaVersion":1,"matches":[]}' > "$DEMO/export.json"

step "1. L2 游戏仓库：玩家试玩几小时后，把反馈录入 project/feedback/（一等公民）"
run $FORGE --repo "$DEMO/game" feedback add \
  --summary "又玩了几个小时：第 8-9 阶偏难、前 5 阶偏简单；希望选关时一眼看到棋士成长" \
  --verbatim "今天又下了十几局，卡在第八阶打不过去，前面又太简单；而且我看不出 AI 到底成长了什么。" \
  --source player --channel export --tag balance --tag perception --severity high \
  --evidence "$DEMO/export.json" --json
run $FORGE --repo "$DEMO/game" feedback add \
  --summary "结算后的收获弹层会打断我点难度票/下一局" \
  --verbatim "打完想马上再开一局，但弹层挡住按钮。" \
  --source player --channel session --tag ux --severity med --json
run $FORGE --repo "$DEMO/game" feedback list

step "2. L2 游戏仓库：triage + 建任务卡（反馈 → 任务 → 复盘双向关联）"
FID=$(node -e "const fs=require('fs');const d='$DEMO/game/project/feedback';const f=fs.readdirSync(d).filter(x=>x.endsWith('.json')).sort()[0];console.log(JSON.parse(fs.readFileSync(d+'/'+f,'utf8')).id)")
echo "第一条反馈 id：$FID"
run $FORGE --repo "$DEMO/game" feedback triage "$FID" --status planned --note "进下一轮迭代"
run $FORGE --repo "$DEMO/game" task new --title "v1.4：AI 再强化 + 成长可视化 + 结算弹层延迟" \
  --role game-dev --goal "把玩家真实反馈转成可验收改动" \
  --scope "src/ai/**" --scope "src/scenes/levels.js" \
  --acceptance "L8/L9 自对弈胜率变化有数字" --acceptance "选关页成长状态截图" \
  --feedback "$FID" --branch feat/v1.4
TID=$(node -e "const fs=require('fs');const d='$DEMO/game/project/tasks';const f=fs.readdirSync(d).filter(x=>x.endsWith('.json')).sort().pop();console.log(JSON.parse(fs.readFileSync(d+'/'+f,'utf8')).id)")
run $FORGE --repo "$DEMO/game" task claim "$TID" --owner demo-game-dev
run $FORGE --repo "$DEMO/game" task close "$TID" --result "demo：改动已验收（假设）"

step "3. L2 游戏仓库：关反馈（验收口径 = 玩家是否感知到）+ 写 retro"
run $FORGE --repo "$DEMO/game" feedback close "$FID" \
  --resolution "demo：难度重调 + 选关页成长条；等待下一轮玩家确认" \
  --commit demo1a2b --verified-by "shots/levels-growth.png（假设已截图）"
run $FORGE --repo "$DEMO/game" retro --no-share \
  --notes "demo 轮：玩家 3 小时试玩反馈 → 难度/感知/弹层三件事" \
  --next "1. 用 telemetry-analyze 分析 20+ 局真实数据" \
  --friction "balance: 玩家自评 5-6 阶却卡在 L8，梯子仍失真（样本 14 局，需更多数据）" \
  --friction "perception: 成长可视化做完需在选择点截图验收" \
  --feedback "$FID"
run $FORGE --repo "$DEMO/game" handoff

step "4. L1 套件仓库：聚合游戏经验（lab sync → REPORT + RFC 候选）"
mkdir -p "$DEMO/toolkit/project" "$DEMO/toolkit/experience/records"
cp -R "$WORKSPACE/game-forge/bin" "$DEMO/toolkit/bin"
cp -R "$WORKSPACE/game-forge/lib" "$DEMO/toolkit/lib"
cat > "$DEMO/toolkit/project/config.json" <<'JSON'
{ "schemaVersion": 1, "name": "demo-toolkit", "kind": "toolkit",
  "keyFiles": [], "handoff": { "maxLines": 160 }, "health": {},
  "lab": { "experienceDir": "experience" } }
JSON
cat > "$DEMO/toolkit/lab.config.json" <<'JSON'
{ "schemaVersion": 1, "games": [ { "name": "demo-game", "path": "../game" } ] }
JSON
cat > "$DEMO/toolkit/project/state.json" <<'JSON'
{ "schemaVersion": 1, "updatedAt": "2026-12-03T18:00:00+08:00", "phase": "demo toolkit",
  "goals": [], "nextActions": [] }
JSON
cat > "$DEMO/toolkit/project/debt.json" <<'JSON'
{ "schemaVersion": 1, "items": [] }
JSON
run node "$DEMO/toolkit/bin/forge.mjs" --repo "$DEMO/toolkit" lab sync
echo "--- REPORT 摘录 ---"
sed -n '1,18p' "$DEMO/toolkit/experience/REPORT.md"
grep -n -A4 "反馈闭环" "$DEMO/toolkit/experience/REPORT.md" | head -12 || true

step "5. L0 元仓库：聚合 L1+L2 经验 + 算元指标（metaf lab sync / metrics）"
mkdir -p "$DEMO/meta/project" "$DEMO/meta/experience/records" "$DEMO/meta/metrics"
cp -R "$WORKSPACE/meta-forge/bin" "$DEMO/meta/bin"
cp -R "$WORKSPACE/meta-forge/lib" "$DEMO/meta/lib"
cp "$WORKSPACE/meta-forge/VERSION" "$DEMO/meta/VERSION"
cat > "$DEMO/meta/project/config.json" <<'JSON'
{ "schemaVersion": 1, "name": "demo-meta", "kind": "toolkit", "adapter": "toolkit",
  "keyFiles": [], "handoff": { "maxLines": 160 }, "health": {},
  "lab": { "experienceDir": "experience" },
  "acceptance": [ { "id": "self", "cmd": "node bin/metaf.mjs status", "kind": "verify" } ] }
JSON
cat > "$DEMO/meta/project/state.json" <<'JSON'
{ "schemaVersion": 1, "updatedAt": "2026-12-03T18:00:00+08:00", "phase": "demo",
  "goals": [ { "id": "G1", "title": "demo 环路", "status": "active", "priority": 1 } ],
  "nextActions": [ "1. 看 REPORT/RFC" ] }
JSON
cat > "$DEMO/meta/project/debt.json" <<'JSON'
{ "schemaVersion": 1, "items": [] }
JSON
cat > "$DEMO/meta/metaf.config.json" <<'JSON'
{ "schemaVersion": 1,
  "projects": [
    { "name": "demo-toolkit", "path": "../toolkit", "adapter": "toolkit" },
    { "name": "demo-game", "path": "../game", "adapter": "game" }
  ],
  "experience": { "dir": "experience" } }
JSON
run node "$DEMO/meta/bin/metaf.mjs" --repo "$DEMO/meta" lab sync
run node "$DEMO/meta/bin/metaf.mjs" --repo "$DEMO/meta" feedback add   --summary "元层缺少可复现的三仓环路演练" --source team --tag docs --severity med
MID=$(node -e "const fs=require('fs');const d='$DEMO/meta/project/feedback';const f=fs.readdirSync(d).filter(x=>x.endsWith('.json')).sort()[0];console.log(JSON.parse(fs.readFileSync(d+'/'+f,'utf8')).id)")
run node "$DEMO/meta/bin/metaf.mjs" --repo "$DEMO/meta" feedback close "$MID"   --resolution "已补 docs/THREE-REPO-LOOP.md + scripts/demo-three-repo-loop.sh" --verified-by "demo 全流程跑通"
run node "$DEMO/meta/bin/metaf.mjs" --repo "$DEMO/meta" retro   --notes "元层本轮：聚合 L2 三轮反馈 + L1 REPORT，决定把跨仓库操作手册固化成文档与演练脚本"   --friction "docs: 三层环路缺实操手册与演练脚本，已在 docs/THREE-REPO-LOOP.md 固化"   --feedback "$MID"
run node "$DEMO/meta/bin/metaf.mjs" --repo "$DEMO/meta" handoff
run node "$DEMO/meta/bin/metaf.mjs" --repo "$DEMO/meta" metrics --json
echo "--- METHOD-REPORT 摘录 ---"
sed -n '1,22p' "$DEMO/meta/metrics/METHOD-REPORT.md" 2>/dev/null || true

step "6. 闭环完成：数据在哪、下一步谁做什么"
echo "L2 游戏仓库：$DEMO/game/project/{feedback,retro,tasks,journal}"
echo "L1 套件聚合：$DEMO/toolkit/experience/REPORT.md"
echo "L0 元聚合：  $DEMO/meta/experience/REPORT.md"
echo "L0 元指标：  $DEMO/meta/metrics/METHOD-REPORT.md"
echo
echo "真实用法：把 DEMO/game 换成一个真实游戏仓库，命令清单见 docs/THREE-REPO-LOOP.md §3。"
if [ "$KEEP" = "1" ]; then echo; echo "已保留 demo 目录：$DEMO"; else echo; echo "清理 demo 目录（--keep 可保留）"; rm -rf "$DEMO"; fi
# 部署与发布

> GameForge 游戏是纯静态的：部署 = 构建静态产物 + 放到能发文件的 HTTP 服务上；没有服务端、没有运行时依赖。
> 发布模板（零依赖）：`templates/game/tools/build.mjs`、`deploy.mjs`、`lan-server.mjs`；
> 完整说明见仓库 `docs/DEPLOY.md`（安装技能后可回游戏仓库/工具仓库对应文档查）。

## 1. 目录约定

```
game/                          # 游戏仓库
  index.html                   # import map: /forge/engine/index.js → 短名
  src/
  dist -> .releases/v-...      # deploy 维护的运行时符号链接（只读）
  .releases/                   # 每个版本一份完整静态产物，可回滚
  tools/
    deploy.config.json         # files/required/entry/keep/health/rewrites
    build.mjs  deploy.mjs  lan-server.mjs
```

两种形态：
1. **游戏与引擎一起发**：构建时把 game-forge 的 `engine/`、必要资产复制进产物（import map 指向 `./vendor/...`）；
2. **只发游戏**：沿用游戏仓库自己的引用方式，确保产物内相对路径一致。

## 2. 发布（原子切换 + 健康检查）

```bash
node tools/build.mjs --dry-run       # 校验 files/required 清单
node tools/deploy.mjs                # 构建 → 原子切 dist → 健康检查 → 失败回滚
node tools/deploy.mjs --check        # 状态检查（symlink/入口/版本数）
node tools/deploy.mjs --rollback --prev
```

- `dist` 是符号链接；切换用「临时 symlink + rename」原子完成，没有半成品窗口。
- 旧版本保留 `keep` 个（当前 + 上一版始终保留），可随时回滚。
- deploy 会起临时 `lan-server` 校验 `/__health`（version/head/releases），失败自动切回上一版。

## 3. 局域网只读服务

```bash
node tools/lan-server.mjs                       # 打印本机/局域网 URL 与 /__health
node tools/lan-server.mjs --port 8090           # 换端口
node tools/lan-server.mjs --host 127.0.0.1      # 只允许本机
```

- 同一 Wi-Fi 下手机打开局域网地址即可试玩；`/__health` 探活；`dist` 缺失返回 503。
- 安全边界：只读、只接受 GET/HEAD、无上传/无写接口/无外呼；路径穿越 403；HTML 带 CSP；
- 玩家数据不通过局域网服务回传：让玩家主动导出遥测 JSON（见 `docs/TELEMETRY.md`），本地匿名只读。

## 4. 静态服务要求（自建服务时）

- `.js` 用 `text/javascript`、`.json` 用 `application/json`；MIME 错会导致模块不执行。
- `index.html` 不要长缓存；`assets` 可长缓存（内容变化时改文件名或加版本 query）。
- 支持 `HEAD`；拒绝目录穿越；HTML 加 CSP；不要给隐藏文件/源码目录开口子。

## 5. 开发期预览（本仓库）

```bash
npm run serve                                  # 5174，带实时刷新
npm run serve -- --host 0.0.0.0 --port 8080    # 给局域网/手机看
```

Agent/脚本做无头验收不需要 dev server：直接 `node examples/mini/snapshot.mjs` 或游戏仓库的快照脚本。

## 6. 发布前检查清单

- [ ] `npm test` 全绿；`npm run check` 全绿；校准/基准无 FAIL
- [ ] `node tools/build.mjs --dry-run` 通过；required 覆盖入口与关键资源
- [ ] 手机竖屏（360×640）打开无横向滚动、无白屏；CSP 未拦截自有脚本
- [ ] 资源 404 = 0；ETag/304 正常；刷新后存档仍在
- [ ] 回滚演练一次（--rollback --prev）；回滚方案写进发布记录
- [ ] 版本号/更新说明已写；不把玩家数据写在公网或局域网服务上

## 7. 版本与兼容

- 引擎公开 API 以 `docs/CONTRACT.md` 为真相源；破坏性变更必须 Lead 批准 + 通知所有写作者。
- 发布 tag 建议 `v0.x.0`，附：变更摘要、截图、验证命令、已知问题。
- 发布后跑 `npm run forge:retro` → `npm run forge:handoff`，把结论落盘。

## 8. 多环境与回传模式（v0.7）

- **环境链**：dev（本地）→ preview（如 8000，给玩家实玩）→ production（8080）；不直接从 dev 发生产，promote 用 preview 的同一构建产物（同 version/builtAt/commit）。
- **回滚预算**：`--keep` 至少保留上一发布版（推荐 5–8）；发布前 `--check` 确认回滚目标，发布后演练 `--rollback --prev`；发布记录写 `version/builtAt/commit/env/rollbackTo`。
- **跳过版本声明**：版本跳号/合并发布（如 v1.4.0 并入 v1.5.0）必须在 README/发布记录写一句「未单独发布，原因」，避免版本混淆。
- **归档兼容**：产物目录打 `tar.gz`（含 build.json）用于分发/比对，附 sha256；`.releases/` 仍是唯一运行时真相源。
- **每批一次发布窗口**：P0 止血批先发 → 体验批 → 系统批；多批不攒一次发布，出问题才能按批回滚归因。
- **数据回传两种模式**：只读静态（默认，无写接口）与 opt-in 匿名回传（`--feedback data/feedback.jsonl` 显式开启，POST 追加本地 JSONL、512KB 限制、GET 仍只读）；默认关闭，玩家侧必须显式上传按钮 + 披露。
- 发布前独立审计与串行终验：见 docs/ITERATION.md §15、docs/TEAM_LEAD.md §4.6。

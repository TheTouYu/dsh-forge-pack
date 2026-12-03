# 发布与局域网部署（DEPLOY）

> 目标：构建/原子发布/回滚/局域网服务不再每次重写；模板零依赖、无网络外呼、只读生产。
> 模板：[build.mjs](../templates/game/tools/build.mjs)、[deploy.mjs](../templates/game/tools/deploy.mjs)、[lan-server.mjs](../templates/game/tools/lan-server.mjs)、配置 [deploy.config.json](../templates/game/tools/deploy.config.json)。
> 相关：[TELEMETRY.md](TELEMETRY.md)（玩家数据导出与隐私红线）、[DIFFICULTY.md](DIFFICULTY.md)（发布前校准门禁）。

## 1. 目录约定

```
game/
  dist -> .releases/v-20261203-090612123-abc1234   # 运行时只读的符号链接
  .releases/
    v-20261203-090612123-abc1234/                   # 每个版本一份完整静态产物
    v-20261203-091530000-def5678/
    legacy-*.…                                      # 首次迁移保留的旧 dist 目录
  tools/
    deploy.config.json                              # 构建/发布/健康检查配置
    build.mjs  deploy.mjs  lan-server.mjs
```

发布 = 构建新版本目录 → 原子切换 `dist` 符号链接 → 旧版本保留可回滚。任意时刻 `dist` 都指向一个完整版本，
不会出现「复制到一半」的窗口；已打开的页面继续用旧资源，刷新才进入新版本。

## 2. 配置字段（tools/deploy.config.json）

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `name` / `version` / `versionFrom` | 0.0.0 / package.json | 构建信息；`versionFrom=false` 时不读 package.json |
| `dist` / `releases` | dist / .releases | 符号链接位置与版本目录 |
| `files[]` | — | 要复制的文件/目录（相对仓库根），缺失即构建失败（中文报错） |
| `required[]` | [] | 构建产物里必须存在的文件（相对输出目录），校验失败即失败 |
| `entry` | index.html | 入口文件，deploy --check 会验证 |
| `rewrites[]` | [] | `[{ file, from, to }]` 构建后字符串替换（如 importmap 引擎路径、去掉 live-reload 探针） |
| `keep` | 2 | 保留旧版本数（当前版本与上一版始终保留） |
| `health { enabled, path, timeoutMs }` | /__health / 5000 | deploy 起的临时 lan-server 健康检查；失败自动回滚 |

模板配置面向脚手架（`files: ["src"]`）；真实游戏通常改成 `files: ["index.html", "styles.css", "src", "public"]`、
并把引擎/资产按相对路径复制进去（与游戏仓库的 import map 约定一致）。

## 3. build：按清单复制 + 清单校验

```bash
node tools/build.mjs                    # 输出 .releases/v-<ts>-<short>/
node tools/build.mjs --dry-run          # 只校验源文件与清单，不复制
node tools/build.mjs --json             # 稳定 JSON（out/version/short/files/missing）
node tools/build.mjs --out /tmp/out     # 指定输出目录（部署/测试用）
```

- 缺源文件 / 缺 required 文件 → 退出码 1，中文列出缺了哪些；不会留下半成品。
- 输出目录里写 `build.json`（name/version/builtAt/stamp/commit/files），供 lan-server 的 `/__health` 汇报。
- `rewrites` 未命中只 WARN，不失败（配置漂移可见）。

## 4. deploy：原子发布 / 回滚 / 状态检查

```bash
node tools/deploy.mjs                   # 构建 + 原子切换 dist + 清理旧版本 + 健康检查
node tools/deploy.mjs --dry-run         # 只做构建预检，不切换
node tools/deploy.mjs --keep 3          # 保留最近 3 个版本
node tools/deploy.mjs --check           # 只检查当前发布状态（符号链接/入口/版本数）
node tools/deploy.mjs --rollback --prev # 回滚上一版（健康检查失败自动切回）
node tools/deploy.mjs --rollback v-20261203-090612123-abc1234
```

流程：
1. 调 `build.mjs` 构建到独立版本目录（不动正在服务的 dist）；
2. 原子切换：先建临时符号链接，再 `rename()` 覆盖 dist（同目录 rename 原子）；首次遇到真实目录时先把它移入 `.releases/legacy-*`；
3. 清理超出 keep 的旧版本（当前版本与上一版始终保留，可回滚）；
4. 起临时 `lan-server --port 0` 校验 `/__health`；失败自动切回上一版并退出码 1。

回滚 = 原子切换 + 健康检查；`--prev` 取当前版本在版本列表里的前一个，`--rollback <name>` 支持完整名/前缀/相对路径。

## 5. lan-server：局域网只读生产

```bash
node tools/lan-server.mjs                          # 0.0.0.0:8080 → dist/
node tools/lan-server.mjs --host 127.0.0.1 --port 0 # 随机端口，测试/本机预览用
node tools/lan-server.mjs --json                   # 启动后输出一行 JSON（实际端口），供 deploy/测试解析
```

- 同一 Wi-Fi 下手机/平板/电脑打开终端里打印的 http://<局域网 IP>:<端口>/ 即可试玩。
- `/__health` 返回 `{ ok, name, version, head, releases, root, uptimeMs }`；`dist` 缺失时 `/__health` 与页面都返回 **503**（服务不崩，提示先构建）。
- 静态资源带 `ETag`（`If-None-Match` → 304）；HTML 与代码 `Cache-Control: no-cache`，图片/字体可长缓存。
- HTML 响应带 CSP：`default-src 'self'; script-src 'self' 'unsafe-inline'; …`，并统一 `X-Content-Type-Options: nosniff`。
- 只接受 GET/HEAD（其它方法 405）；路径穿越（解码后的 `..`）返回 403；目录自动找 `index.html`。

## 6. 安全边界（重要）

- **只读生产**：lan-server 没有写接口、没有上传、没有外呼；玩家数据不要通过局域网服务回传。
- 需要玩家数据时：让玩家在游戏里主动导出 JSON（见 [TELEMETRY.md](TELEMETRY.md)），本地只读、匿名、不上传。
- 仅限同一局域网使用，不要把端口暴露到公网；确需公网时用反向代理 + HTTPS + 只暴露只读静态文件。
- 不记录设备标识、IP、账号；日志只保留启动信息。
- 服务进程不写业务文件；发布产物、版本目录都由 deploy 管理。

## 7. 发布 / 回滚检查清单

发布前：
- [ ] npm test 全绿；npm run check 全绿；校准/基准无 FAIL（见 [DIFFICULTY.md](DIFFICULTY.md)）
- [ ] `node tools/build.mjs --dry-run` 通过；`required` 清单覆盖入口与关键资源
- [ ] `node tools/deploy.mjs --check` 当前状态正常
- [ ] 手机 360×640 打开无横向滚动/白屏；资源 404 = 0；刷新后存档仍在

发布后：
- [ ] `node tools/deploy.mjs` 退出码 0，健康检查通过（version/head/releases 符合预期）
- [ ] 浏览器 Network：HTML no-cache、资源 ETag/304 正常；CSP 未拦截自有脚本
- [ ] 回滚演练一次：`node tools/deploy.mjs --rollback --prev`，再刷新确认回到上一版
- [ ] 版本记录写进游戏仓库 docs/TUNING.md 或 journal

## 8. 与技能文档同步

Skill 的部署入口：`skill/game-forge/references/deploy.md`（安装技能后指向本模板与本文）；
开发期本仓库预览仍用 `npm run serve`，生产发布用本模板三件套。
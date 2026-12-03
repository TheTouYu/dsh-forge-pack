# 贡献指南

> 本仓库为多人/多 Agent 并行开发设计。**先读 [CONTRACT.md](./CONTRACT.md)，再读本文**。
> 核心规则：一个任务一个 worktree 分支、只改自己的写作用域、提交永远可回滚。
> Lab OS 任务/交接：[TEAM_LEAD.md](./TEAM_LEAD.md)、[SESSION_LIFECYCLE.md](./SESSION_LIFECYCLE.md)；规格：[LAB_OS.md](./LAB_OS.md)。

## 1. 开始之前

1. 读 `docs/CONTRACT.md`（冻结接口）与 `README.md`。
2. 找到自己的任务卡，确认 **write scopes**（哪些目录归你）。
3. 建独立 worktree，不要在 main 上直接改：

```bash
cd /path/to/game-forge          # 主仓库
git worktree add ../worktrees/game-forge/<scope> -b feat/<scope>
cd ../worktrees/game-forge/<scope>
npm install                     # 只装 devDependency（@napi-rs/canvas）
npm test
```

4. 任务完成：在自己分支上提交 → 报告 Lead（分支/commit/验证/截图/风险）→ 由 Lead 合并。**不要自己 merge main，不要 push。**

## 2. 分支与提交

分支命名：`feat/<scope>`、`fix/<scope>`、`chore/<scope>`。`<scope>` 用写作用域名（engine / asset-kit / skill-docs / game / ui / qa）。

提交信息（Conventional Commits 风格，中文正文即可）：

```
feat(engine): 命中停顿与震屏强度曲线
fix(mini): 背景平铺接缝
docs(skill): 补升级配方和截图流程
chore(scripts): serve.mjs 增加 /__status
```

要求：

- 一个提交只做一件事，**每个提交都要能跑**（至少 `npm test` 通过）。
- 不提交 `node_modules`、`examples/tmp`、`*.log`、编辑器配置。
- 若 `npm install` 改动了 `package-lock.json`，提交前 `git restore package-lock.json`（工作树路径差异会造成无意义 diff）。
- 不提交 `docs/CONTRACT.md` 的改动（只有 Lead 能改契约）。

## 3. 并行所有权地图

| 写作用域 | 目录 | 典型负责人 |
| --- | --- | --- |
| 引擎 | `engine/**`、`test/**` | engine-dev |
| 资产 | `assetkit/**`、`assets/**`、`studio/**` | asset-smith |
| 技能/文档/工具 | `skill/**`、`docs/**`（除 CONTRACT）、`scripts/**`、`examples/**`、`README.md` | skill-writer |
| 游戏玩法 | 游戏仓库 `src/game/**`、`src/content/**`、`src/config.js` | game-dev |
| 游戏 UI | 游戏仓库 `src/ui/**`、`index.html`、`styles.css`、`public/**` | ui-dev |
| 游戏 QA | 游戏仓库 `tools/**`、`test/**`、快照与模拟 | qa-dev |
| 集成 | 主仓库、`docs/CONTRACT.md`、最终交付 | Lead |

**共享文件（package.json、README、test/）** 最容易冲突：谁的写作用域包含就谁改；两边都要改时先在任务卡或消息里协商，Lead 合并时兜底。

## 4. 接口变更规则

- 契约冻结的是 **公开 API**（`engine/index.js` 导出、atlas 字段名、渲染顺序、坐标约定）。
- 允许且鼓励：新增可选参数、新增导出、新增 manifest 字段、新增资产键。
- 不允许（除非 Lead 批准并同步 CONTRACT）：改名/删除导出、改默认值语义、改渲染顺序、改坐标系统。
- 变更流程：先发消息给 Lead（三行：改什么/为什么/影响谁）→ 改 CONTRACT → 改实现与测试 → 通知其他写作者。

## 5. 代码风格

- 纯 ESM（`type: module`），浏览器可原生加载；**不许 import npm 包**（engine/assetkit 运行时）。
- 2 空格缩进、单引号、语句末尾分号；文件名 kebab-case（`touch-stick.js`），导出名 PascalCase/camelCase。
- 引擎模块顶部不访问 `window/document/localStorage/performance`；需要时在函数体内用 `typeof window !== 'undefined'` 保护。
- 模拟逻辑禁止 `Math.random()`，用 `createRng(seed)` / `game.rng`。
- 玩家可见文字用中文；像素资产里的文字只用 ASCII。
- 注释写"为什么"，不写"是什么"；复杂公式给出处。

## 6. 提交前验证

```bash
npm test                 # 必跑
npm run check            # 改 docs/skill/examples 时必跑
npm run assets:check     # 改 assets 时必跑
node examples/mini/snapshot.mjs --at 2   # 改画面时看一眼图
git status --short       # 确认没有越界文件
```

## 7. 合并检查清单（Lead / 自查）

- [ ] 分支基于最新 main，diff 只落在自己的写作用域
- [ ] `npm test` 全绿；无新增运行时依赖
- [ ] 公共 API 无破坏性改动；若有一并更新 CONTRACT 并广播
- [ ] 新文件有注释/文档；新增命令写进 README
- [ ] 有画面变化就附截图（路径 + 说明）
- [ ] commit message 能看出"做了什么、为什么"
- [ ] 不修改 `docs/CONTRACT.md`（除非 Lead）

## 8. 冲突与沟通

- 发现别人正在改同一文件：先发消息，**不要强行写**；按任务卡依赖顺序等待。
- 被卡住 >20 分钟：给 Lead 发三行状态（阻塞点/已试过什么/需要谁做什么）。
- 需要新增目录/脚本/依赖：先问 Lead，确认写作用域后再动手。

## 9. 文档风格

- 中文优先，命令/代码保留英文原样。
- 结论先行，命令可复制，路径用仓库相对路径。
- 新增命令同步到 README「命令」表；新增 API 同步到 `docs/CONTRACT.md` 与 `skill/game-forge/references/engine-api.md`。

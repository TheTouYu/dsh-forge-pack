# 适配器 · 应用/服务（app）

> 注册表：`lib/core/adapters.mjs` 的 `ADAPTERS.app`。适配器是**数据 + 约定**，不是代码插件；新增/修改领域先改注册表再改本文件。

| 字段 | 值 |
| --- | --- |
| name | `app` |
| label | 应用/服务 |
| requiredProjectFiles | `[]` |
| checks | `["app-acceptance"]` |
| acceptanceHints | `test, verify, screenshot` |
| templates | `templates/app/` |
| experience | `true` |

## 1. 适用场景

- Web/移动/桌面应用、服务、后台系统：核心是可操作流程与端到端可用性。
- 没有游戏式的平衡数据，但同样要求"用户能感知"的交付。

## 2. 接入清单

1. `metaf init --kind app` 或 `adopt --kind app`；确认 `adapter: "app"`。
2. 写 `health`：单测 + 构建 + E2E 命令。
3. `acceptance[]` 覆盖：test、verify、screenshot（关键页面/空态/错误态）。
4. 用户反馈（bug/易用性）当轮落 `project/feedback/`，high 立即 triage。
5. 每次改动跑端到端冒烟并留截图/日志路径。

## 3. 验收建议

- test：单元 + 集成；关键用户路径有 E2E。
- verify：构建产物/健康检查/版本号可复现。
- screenshot：关键页面与状态（成功/空/错误/加载）截图，人工查看。
- 可访问性/窄屏等不适用时写进任务卡说明，不假装覆盖。

## 4. 模板与生成

- init/adopt 使用 `templates/app/**` 作为骨架；缺失时回退通用骨架。
- `project/config.json` 的 `adapter` 字段写 `app`；缺省时由 kind 推断（game→game，toolkit/toolbox→toolkit，app/lib/research→同名，其余 generic）。
- 验收条目写进 `acceptance[]`，每条含 `id/cmd/kind/artifact`；kind 用 `test/verify/screenshot`。

## 5. 检查项

- 声明检查 id：["app-acceptance"]（`metaf check` 的 `adapter-required` 校验适配器一致性；领域检查的具体实现由套件/项目提供）。

## 6. 案例与参考

- 案例：v0.1 暂无独立真实案例；`templates/app/` 为脚手架自测。
- 参考：spec/07 的感知验收与数据验收；spec/04 反馈闭环。

## 7. 反模式

- 只跑单测不做端到端；或 E2E 偶发绿就合。
- 错误态/空态没有截图，用户第一次遇到就报障。
- UI 改动不亲自看截图。

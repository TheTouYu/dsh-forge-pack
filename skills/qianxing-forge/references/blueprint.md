# 静态 GIL 模型：规划、拼装与写回（blueprint）

> 来源：宿主技能 `static-gil-model-builder`（含 `references/calibration-and-geometry.md`、`production-workflow.md`）@ 93957ae5；
> 套件侧：`qianxing/blueprint/validate.mjs`、`qianxing/plan.mjs` 的 `world` 阶段、`docs/QIANXING-ASSEMBLY.md` §2.1、
> `docs/QIANXING-GUIDE.md`。

## 何时用

- 「制作复杂元件/实体」「用基础元件拼模型」「空模型加装饰物」「足球/魔方/字母/建筑模型」。
- 「校准三棱柱/五棱柱朝向」「调整既有复杂元件的装饰物尺寸」。
- 「`assets:static-assemblies` / `assets:entities`」或要把静态模型写进指定地图。

不用于：只读节点图逻辑、运行时 createPrefab 玩法、纯 GIA NodeGraph 注入。

## 输入

1. 交付对象：可复用自定义元件 / 场景实体 / 校准 demo / 只改既有模型。
2. 目标地图与所有权；布局（成品在元件页怎么摆）。
3. 已知资源表（尺寸/朝向/pivot）；未知的必须先校准。

## 路由表（先判断目标对象）

| 情况 | 路径 | 关键约束 |
| --- | --- | --- |
| 新建复杂静态 prefab/元件 | `assets:static-assemblies` | root 4/8/27 闭包；plan → candidate → inspect/export → 写回门 |
| 已有 prefab/entity 只改位置/颜色/装饰物 | `assets:entities patch` 或记录级 patch | 不建新闭包；三侧 aux 同步 |
| 已有 definition，新建场景实体 | `assets:entities import` | 只复用已有 definition；确认 root 5/6 |
| 直接摆官方预定义元件 | `assets:entities import`（definitionId 填官方资源号） | 一次性摆放不必先造自定义元件 |
| 动态/静态元件与页面模型 | `assets:prefabs create [--static]` | 动态 = root4 定义；静态 = root8 页面模型 |
| 切换动态↔静态 | `assets:prefabs convert` | 定义/模型/实体联动 |
| 挂装饰物 | `assets:aux attach --host <实体\|定义\|模型ID>` | root27 aux；f502 宿主引用必须替换 |

## 总流程

```text
目标与输出语义 → 只读盘点（inspect + entities export 双查）→ 基础资源已知？
  ├─ 已知：直接设计模型
  └─ 未知：最小校准元件 → 候选 → 写回 → 用户截图
→ 几何拆分与 Transform 计划 → 正式 CLI plan → 不覆盖候选 → 最小闭包回读
→ 安全门（新地图：展示后写回；既有地图：等确认）→ hash-gated 写回 + 备份
→ 写后回读 → 用户重载截图 → 视觉反馈分类（未知规则转差分）→ 知识回填
```

四个状态不许混称「完成」：`计划就绪` / `候选就绪` / `写回成功` / `用户视觉核验`。

## 设计约束（每条都有返工代价）

### 两层坐标

- assembly 级 `position/rotation/scale` = 场景层 Transform；item 级 = 装饰物相对模型原点的局部 Transform。
- 先锁模型原点、外形尺寸、朝向，再算所有 item；**不要把场景坐标写进局部坐标**。
- pivot 未闭合时只给公式 `t = c - R·(S⊙g)`，禁止出现任何数值 `item.position`。

### 多件套成品布局（强制）

- 同一模型的多个元件**必须按最终成品布局摆开**（如 2×2 魔方 = 中心 ± 半块宽的三向偏移），禁止全堆原点。
- 理由：页面布局是用户核验第一对象，也是节点图动态创建实体的逻辑坐标来源。
- 每块留缝（块间 scale 0.965），薄片外贴 = 表面 + 半厚 + 间隙 0.005~0.01。

### 场景落地

- 地面从 y=0 开始：**模型中心 y ≥ 半高 + 裕量**，禁止模型陷入地面。
- 装饰物作锚点/挂载点时缩到 0.01 级（近似一个点，坐标 ≈ 偏移值本身）。

### ID 计划

- 自定义元件 def/inst/entity ID **必须 ≥ 1077936129（0x40400001）**；0x4000xxxx 区间的元件会被整体丢弃（地图打开为空）。
- aux ID 无此限制，但必须避开骨架占位 `1073741828` / `1073741829`（回链替换会改写 ID）。
- `inspect` 的 occupiedIds **不覆盖 root5 场景实体 ID**：分配新 ID 前必须 `assets:entities export` 双查。
- root4 definition 与 root8 instance 可同 ID；root5 实体 ID 必须避免与三者冲突。

## 候选验证预算（只做能阻止坏写回的检查）

1. `plan.status=ready`，源 SHA 与盘点一致。
2. 候选输出不覆盖旧文件，记录 SHA/大小。
3. `inspect` 找到新 definition/instance，闭包 `complete`，aux 数量正确。
4. `export` 回读资源、两层 Transform、item 顺序（`transform: None` 不是缺陷）。
5. 必要时 root raw diff 只出现计划字段。
6. 当前地图仍保持源 SHA。

既有模型 patch 还要：patch 前存闭包/export 摘要与源 SHA；目标 aux 按资源/owner/挂接关系分类；
definition-side、prefab-instance-side、scene-entity-side 三侧数量与资源分布一致；未声明字段不变。

## 写回安全门

展示：地图 ID/名字/路径、当前源 SHA、候选路径/SHA/大小、新 ID、场景 Transform 与 item 摘要、
触及 roots、精确命令、自动备份位置与回滚方式。

- **任务内新地图**：本轮 `maps:create` 创建的图，展示完即可 hash-gated 写回（任务指令即授权）。
- **其余地图**：必须得到针对该候选的明确确认；优先用固定候选的原子入口
  `assets:entities apply-candidate --map-id <id> --candidate <cand> --expect-source-hash <sha>`。
- 写后通知用户**重新加载地图再保存**；旧编辑器内存保存会覆盖磁盘写回。

## 套件命令

```bash
node bin/forge.mjs qianxing plan <game-dir> --write     # world 阶段：元件/实体/地形计划
node bin/forge.mjs qianxing apply <game-dir> --stage world
node bin/forge.mjs qianxing validate <game-dir> --gate  # 蓝图结构/引用校验
node --test test/qianxing-blueprint.test.js test/qianxing-plan.test.js
```

## 验收断言

- `inspect`：身份 + 闭包 complete + aux 数量；`export`：两层 Transform/颜色/item 顺序与计划一致。
- 配色自查：大面积禁纯白/近白/纯饱和（亮度 ≥ 0xE0 刺眼）；用带色偏中灰 + 降饱和点缀，最亮面 ≤ 0xC4。
- 远观整体轮廓、近看细节层次；多元件位置互不相同且构成目标形状。

## 宿主不可用时怎么办

| 本地可做 | 必须宿主 |
| --- | --- |
| 蓝图 side 的模型/元件/实体结构校验、几何与 ID 计划、候选参数表 | `assets:static-assemblies` / `assets:entities` / `assets:aux` 的生成与写回 |

缺宿主时 `apply` 的 `world` 阶段阻断（`ENTITY_NOT_BOUND` 等）；报告写「计划就绪，未写回」。

## 已知限制

- 编辑器保存会规范化默认字段；候选验证比较目标闭包，不要求整文件 hash 不变。
- 新资源类型/新厚度先做颜色小样再堆完整模型（wire 回读一致不代表游戏显示）。
- 长不是一层的验证：静态截图不能证明碰撞/运动/多人同步。

## 来源

- 宿主：`static-gil-model-builder/SKILL.md`（路由表、两层坐标、成品布局、ID 纪律、候选预算、写回门）@ 93957ae5。
- 套件：`qianxing/blueprint/validate.mjs`、`docs/QIANXING-ASSEMBLY.md` §2.1、`docs/QIANXING-GUIDE.md`。

# 数据表清单（GameForge → 千星奇域）

由 qianxing/generate/tables.mjs 从适配蓝图 combat/content 段生成；CSV 供编辑器逐表配置/人工复核。
官方入口：https://act.mihoyo.com/ys/ugc/tutorial/detail/mh29wpicgvh0

| 表 | 文件 | 行数 | 编辑器位置 |
| --- | --- | --- | --- |
| 能力单元 | data/abilities.csv | 2 | 战斗预设 → 能力单元 |
| 单位状态 | data/unit-states.csv | 1 | 战斗预设 → 单位状态 |
| 技能 | data/skills.csv | 1 | 战斗预设 → 技能 |
| 阵营 | data/factions.csv | 2 | 战斗预设 → 阵营关系 |
| 道具 | data/items.csv | 2 | 内容 → 道具/背包 |
| 多语言 | data/localization.csv | 5 | 多语言文本管理 |

总数据行数：13。

## 使用方式

1. 打开编辑器对应配置界面，按 CSV 逐行新建/核对，或作为人工录入清单。
2. 多语言表：key 为文本映射 ID；zh_cn 为简体中文，其余语言列按蓝图 content.localization 自动并集。
3. 能力/状态/技能中的 nodeGraphId 对应 nodegraph/*.dsl.md 里的图；宿主注入后用 assets:mounts list 校验挂载。

## 来源与限制

- 数值只能来自蓝图（Q5 转换时对照 qianxing/knowledge/）；缺失字段留空表示需人工补。
- 知识库存在：能力/限制引用见 qianxing/knowledge/capabilities.json 与 limits.json。

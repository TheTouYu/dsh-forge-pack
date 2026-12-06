# 功能差分（FD）票据

来源：用户真机配置 + 编辑器差分 + 客户端日志（f23）。每张票一条可验证的官方行为差异，先落证据再改运行时。

## 字段

| 字段 | 说明 |
| --- | --- |
| id | FD-0001 起 |
| api | 涉及的官方 API / 字段 |
| docId | 官方文档锚（mhtakr07vej4 API / mhbgxf0nynww 教程） |
| current | 当前实现假设 |
| expected | 真机/官方证据支持的期望行为 |
| evidence | 日志文件 + sha + rec 号 / 编辑器差分读数 / 官方段落 |
| affected | 受影响模块（运行时 / 生成器 / 知识库） |
| priority | P0/P1/P2 |
| status | open / device-confirmed / runtime-fixed / verified |
| resolution | 定案实现策略（一句话） |

## 规则

- 没真机读数不标 verified；结构层和真机行为分开写。
- 票不删；状态只前进（open → device-confirmed → runtime-fixed → verified）。
- 每条票对应至少一个回归用例（mock 桩里复现 current 的失败形态）。

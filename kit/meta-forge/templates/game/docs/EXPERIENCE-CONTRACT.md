# 体验契约（Experience Contract）

> 本文件是新游戏开局必须填写的「玩家价值验收」契约。工程测试全绿 ≠ 玩家满意：
> 内部 verification 只能证明系统没坏，不能证明玩家觉得好玩。缺本契约的验收视为「验收假阳性」。

## 1. 双轨验收

| 轨道 | 回答的问题 | 证据 | 失败处置 |
| --- | --- | --- | --- |
| verification（工程） | 系统是否按规格运行？ | npm test / 截图 / 性能数据 | 修复后重跑 |
| validation（玩家） | 玩家是否感知到并认可？ | 玩家评分（>=60）、>=3 人试玩、盲测、问卷 | 交付阻塞，回炉迭代 |

project/config.json 的 acceptance 必须登记一条 kind 为 validation 的条目（本项目已带
node project/experience/check.mjs 与 project/experience/ACCEPTANCE.json）。玩家 high
反馈未闭环时，不得把 health.ok 置为 true。

## 2. 体验契约表（每个体验模块一行）

| 资产/内容 | 玩家可见表面 | 触发时点 | 验收证据 | owner |
| --- | --- | --- | --- | --- |
| 例：新手引导 | 首屏教学弹层 | 首次进入 | 3 人试玩录屏 | Lead |

规则：内容资产必须声明玩家可见表面与触发时点；导出但无人引用的资产 = 未交付。

## 3. 素材来源

玩家可见素材目录（assets/、assetkit/、artkit/）必须登记
project/assets/PROVENANCE.json：sourceType（original-work | ai-generated |
commissioned | procedural-placeholder）、license、model、prompt、delivered。
原著参考、AI 生成、委托、程序占位都要写明授权与交付状态。

## 4. 门禁

```bash
node project/experience/check.mjs   # validation 门禁：评分 <60 / 样本 <3 / 缺证据 → exit 1
npm run metaf:check                 # L0 契约：validation-evidence 缺失或素材未登记 → warning
```

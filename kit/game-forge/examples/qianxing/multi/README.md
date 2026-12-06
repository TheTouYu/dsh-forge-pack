# 多图协作挂载示例（仿提瓦特足球）

这个示例只做两件事：**证明多图不是把逻辑塞进一张图**，以及 **plan 会给每张图产出正确宿主与挂载步骤**。

运行：

```bash
node examples/qianxing/multi/build.mjs          # validate + plan（零写盘）
node examples/qianxing/multi/build.mjs --write  # 另写 out/plan.json
```

期望：蓝图校验通过；plan 部分就绪；13 个挂载点。

| 图 | 宿主 | 为什么 |
| --- | --- | --- |
| logic（服务端实体图） | 关卡实体 1094713345 | 全局流程/监听信号只执行一次；挂玩家会按人数重复 |
| input（服务端实体图） | 球实体 1077936135 | 选项卡/输入事件属于该实体 |
| render（服务端实体图） | 球实体 1077936135 | 与 input 同实体多图，按挂载顺序追加；只读黑板 |
| hud（服务端实体图） | 玩家模板 def 1086324737 + 玩家实体 1086324737..745 | UI 控件组事件只有玩家图收得到；def 与九副本缺一不可 |
| dash（客户端技能图） | 技能配置 body-f5 | 客户端图零实体挂载；本示例只登记 SKILL_BINDING_REQUIRED |

图间通信只有两种：**信号**（ball_impulse/state_changed/render_now）与**球实体自定义变量黑板**（pos/vel/state，仅 logic 写）。

口径来源：`qianxing/knowledge/graph-mounts.json`、`project/decisions/ADR-0005-graph-mounts.md`；
真实对照：`E:/h/teyvat-football`（12 图、4 实挂、8 走技能/状态配置或实验）。

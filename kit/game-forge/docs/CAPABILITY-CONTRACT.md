# 千星套件能力合同（CAPABILITY-CONTRACT）

> 版本：v0.1（2026-12-07，P0-02）
> 主体：QianxingForge（L1）对 L2 游戏项目的承诺；MetaForge（L0）的通用能力不在此重复。
> 依据：[QIANXING-AGI-SUITE-TASKBOOK.md](./QIANXING-AGI-SUITE-TASKBOOK.md) §5、§11；[QIANXING-SUITE.md](./QIANXING-SUITE.md)；[QIANXING-FIELD-NOTES.md](./QIANXING-FIELD-NOTES.md)。
> 判定：本合同只承认「可复跑证据 + 玩家可观察结果」。没有证据的完成一律是 candidate，不是 done。
> 机器门禁：`node scripts/qianxing-p0.mjs --check`（test/qianxing-p0.test.js 含负例）。

## 1. 输入

套件接受一段游戏 brief。brief 至少包含五项，缺项必须被显式分类，不能由执行者脑补：

| 字段 | 要求 | 缺失时 |
| --- | --- | --- |
| 给谁玩（audience） | 目标玩家、场景、单次时长 | 可给默认值，但必须写入项目 brief |
| 核心体验（core loop） | 一句话说清玩家重复做什么、为什么继续 | **必须用户拍板** |
| 范围（scope） | 首版 / 完整版；哪些系统进首版 | **必须用户拍板** |
| 平台（platform） | 手机 / PC / 双端；输入方式 | 默认双端，需用户确认 |
| 参考锚点（reference） | 视觉/玩法/品质锚点，允许「像 X 但 Y」 | 可空，但质量基准要补锚点 |

输入验收：

1. 五项都有值，或明确标为「默认值 + 待确认」；
2. 创作方向、质量目标、降级批准三类决策只属于用户，套件不得代拍；
3. brief 落盘为项目内 `brief.md` 或等价文件，后续阶段只读它，不靠聊天记忆；
4. 缺核心体验或范围时，套件停止并提问，不进入 Design。

## 2. 输出

一次完整的 L1 生产必须交付四件东西，缺一不算交付：

1. **可运行的 L2 项目**：代码、资产、配置、构建产物；能在千星宿主/编辑器/真机里打开并操作。
2. **证据包**：地图 id 与 sha、图 id、脚本/文件 sha、控件树回读、截图、日志、变量/信号回读、试玩记录；目录形态见 [QIANXING-AGI-SUITE-TASKBOOK.md](./QIANXING-AGI-SUITE-TASKBOOK.md) §8.4。
3. **质量报告**：逐功能矩阵，每行是「功能 → 状态 → 场景 → 证据 → 断言」；状态只允许 verified / candidate / unknown。
4. **经验报告**：本轮新教训 → 经验账本条目 → 落点（gate/template/test/skill/knowledge/tool）→ 状态；P0/P1 教训不允许只写文档。

输出验收以证据包和真机/模拟器可观察结果为准；文件存在、单测全绿、结构检查通过都只是工程轨，不替代价值轨。

## 3. 保证

以下承诺是套件的产品定义。状态只有三种：`enforced-now`（当前有机器门禁）、`planned-gate`（已排期，有任务 id）、`gap-with-task`（已知缺口，有任务 id，发布前必须关闭或经用户批准降级）。

### G-01 输入可判定
- 承诺：brief 缺核心体验/范围时拒绝开工；默认值必须落盘并可见。
- 验证：本合同 §1；P0 门禁检查合同六节齐全且输入表五字段存在。
- 当前状态：enforced-now
- 证据：`docs/CAPABILITY-CONTRACT.md`、`scripts/qianxing-p0.mjs`

### G-02 构建可复现
- 承诺：同一份 blueprint 连续生成两次，产物字节一致（除显式时间戳字段）；差异必须能解释。
- 验证：`node --test test/qianxing-generate.test.js`（确定性用例）。
- 当前状态：enforced-now
- 证据：`test/qianxing-generate.test.js`、`qianxing/generate/`

### G-03 地图可见
- 承诺：建图或任何写盘之后执行 `maps:resync`，且它是最后一步；回读地图列表包含目标 mapId。
- 验证：`node --test test/qianxing-plan.test.js`（sync 顺序与回读断言）。
- 当前状态：planned-gate
- 任务：P2-01
- 证据：`qianxing/plan.mjs`、`test/qianxing-plan.test.js`

### G-04 UI 落地可回读
- 承诺：客户端控件树写入后，容器 discover 的子控件数量与蓝图一致；新增容器缺 f503 时不得假装追加成功。
- 验证：P2-02 的 container discover 回读 + 控件树 diff。
- 当前状态：planned-gate
- 任务：P2-02
- 证据：`qianxing/blueprint/validate.mjs`、`qianxing/knowledge/ui-controls.json`

### G-05 Lua 三同步
- 承诺：脚本 inline、external_lua_file、Temp 三处一致；register/mount 成对；只改 Lua 时标明热更路径，改控件/图时必须重新注入。
- 验证：P2-03 的 external 字节数 + mounts 配对回读。
- 当前状态：planned-gate
- 任务：P2-03
- 证据：`qianxing/apply.mjs`、`qianxing/knowledge/client-api.json`

### G-06 信号与变量可回读
- 承诺：信号注册写全四条内置复合定义；关卡变量创建后 list 回读类型/默认值/实体；缺 client-script 条会报「信号有问题」。
- 验证：P2-04 的信号 4 定义 + variables list 回读。
- 当前状态：planned-gate
- 任务：P2-04
- 证据：`qianxing/plan.mjs`、`qianxing/knowledge/field-notes.json`（FN-007/008）

### G-07 图/编译/注入/挂载闭环
- 承诺：服务端图编译产物非空；注入后图存在；挂载到 level 实体；f22 至少一条行为日志；0 悬空。
- 验证：P3-02/P3-03/P3-04 的 `.gia`/`game.json`/图列表/挂载行/f22 断言。
- 当前状态：planned-gate
- 任务：P3-03
- 证据：`qianxing/apply.mjs`、`qianxing/knowledge/graph-mounts.json`

### G-08 感知证据优先
- 承诺：任何「看得见/点得动/听得到」的完成声明，必须有截图/录屏/日志/回读之一；`ok=1` 读数不算玩家可见。
- 验证：P1-04 的感知门禁；缺图/缺日志/文本不显示时红。
- 当前状态：planned-gate
- 任务：P1-04
- 证据：`qianxing/verify/checklist.mjs`、`docs/QIANXING-FIELD-NOTES.md`（FN-001/002/010）

### G-09 假绿门禁
- 承诺：工程轨与价值轨必须同时过；单轨全绿只能标 candidate，不能发布；验收报告必须同时给出「已验证 / 仅文档」两个数。
- 验证：`node scripts/qianxing-p0.mjs --check` 的失败案例覆盖 + 能力账本口径；P1-04 的游戏层门禁。
- 当前状态：planned-gate
- 任务：P1-04
- 证据：`test/qianxing-p0.test.js`、`qianxing/knowledge/capability-ledger.json`

### G-10 经验必须回填
- 承诺：每条 P0/P1 教训有账本条目，状态为 machine（有可执行门禁）或 docs-only 但挂明确任务 id；不允许「记下了」。
- 验证：`node scripts/qianxing-p0.mjs --check` 的账本覆盖/状态规则。
- 当前状态：enforced-now
- 证据：`qianxing/knowledge/experience-ledger.json`、`test/qianxing-p0.test.js`

### G-11 失败即停，不静默降级
- 承诺：缺能力/缺证据/缺权限/质量不过时停止，输出失败证据、影响、可选路径，等用户决定；禁止用网页/Canvas/假数据/假截图替代千星交付。
- 验证：`node --test test/qianxing-p0.test.js` 的失败合同负例。
- 当前状态：enforced-now
- 证据：`docs/CAPABILITY-CONTRACT.md` §5、`docs/FAILURE-CASES.md`

### G-12 复用可度量
- 承诺：第二个游戏复用同一生产线 ≥70%；复用率按阶段/命令/模板/门禁计数，不按主观感受。
- 验证：P7-01 的复用清单与计数。
- 当前状态：gap-with-task
- 任务：P7-01
- 证据：`docs/QIANXING-AGI-SUITE-TASKBOOK.md` §8.1

## 4. 边界与不保证

边界不是免责声明，是带证据的能力边界。越界必须走 §5，不允许静默替换。

### B-01 宿主未公开/未验证能力
- 不保证：宿主没有公开 API、或知识库没有真机证据的能力。
- 证据：`qianxing/knowledge/knownGaps`（capabilities.json）、`docs/QIANXING-LIMITS.md`

### B-02 注入依赖 Windows/WSL 与游戏安装目录
- 不保证：没有 Windows/WSL、没有原神安装目录的机器能完成 injectProject。
- 证据：`docs/QIANXING-HOST.md`、`qianxing/knowledge/sources.json`

### B-03 客户端 Lua 无服务端音乐 API
- 不保证：客户端直接切 BGM；必须走「客户端信号 → 服务端图 597」，索引是 bgm 资产 id。
- 证据：`qianxing/shapefit/examples/runtime-test/README.md`、FN-005

### B-04 客户端控件模板创建：分路径（2026-12-07 更正）
- 不保证：**GIA CLI 导入**（`sim:import --apply`）不会替我们创建客户端控件模板（我们的包与 tetris 官方整合包都全 UNSUPPORTED）。
- **保证（已实测）**：模板/实例可通过 **shapefit `import.mjs` 直写 .gil**（不经 GIA 导入）创建；控件可通过 **`assets:ui container instantiate` + `assets:ui create --on container:<实例节点>`** 落地；脚本 `assets:scripts register/update/mount` 可用。2026-12-05 lua 会话真机试玩通过（图元交互/按钮/标签）。
- 证据：`docs/foundation/PATH-MATRIX.md`、`experience/foundation/reference/LUA-SESSION-PATH.md`、`qianxing/shapefit/examples/runtime-test/README.md`、`experience/evidence/2026-12-05-shapefit-import/REPORT.md`

### B-05 资源目录不含图片
- 不保证：从资源目录搜到静态图/图片控件素材；图片只能手工登记 kind=image。
- 证据：`qianxing/knowledge/asset-selection.schema.json`、`docs/QIANXING-ASSETS.md`

### B-06 不保证一次 brief 达到商业神作
- 不保证：首版即商业品质；质量基准、迭代轮次与取舍由用户确认。
- 证据：`docs/QUALITY-BAR.md` §4 待确认项

### B-07 不保证零人工试玩
- 不保证：不需要真人试玩就能证明玩家价值；模拟器/单测只能证明工程轨。
- 证据：`docs/CAPABILITY-CONTRACT.md` §6、`docs/EXPERIENCE-ACCEPTANCE.md`

### B-08 不保证宿主升级后无需重验
- 不保证：宿主 commit 变化后旧证据仍有效；知识基线带 hostCommit 戳，漂移必须重验。
- 证据：`qianxing/knowledge/sources.json`、`docs/QIANXING-SUITE.md` §5

## 5. 失败合同

触发条件（任一命中即停）：

- 宿主/编辑器/模拟器缺少所需能力，或探测失败；
- 阶段门禁缺少 P（感知）或 S（结构）证据；
- 权限不足（系统权限、账号、安装目录、用户授权）；
- 质量基准不达标，或 AI/性能目标经基准证明不可达；
- 证据互相矛盾，或无法区分「没画」与「画了看不见」。

动作顺序（不可跳步）：

1. **停止**当前阶段，不进入下一阶段；
2. 输出**失败证据**：命令、退出码、原始日志片段、截图/回读路径、sha；
3. 说明**影响**：影响哪些功能/阶段/验收项；
4. 给出**可选路径**：修宿主 / 换已支持方案 / 降级 / 缩范围，并标注各自代价；
5. 等用户决定；只有用户批准后才能降级。

**禁止**：用网页/Canvas 假实现冒充千星；用假数据/假截图/假日志；把单测或结构检查当作真机证据；静默换方案；把「以后再说」留在对话里。

降级记录：证据 + 影响 + 替代 + 用户批准 → 写入 `project/debt.json` 与经验账本；重大降级另开 ADR。

## 6. 验收

套件验收（L1）：

1. 新会话 + 一段 brief，按技能走完生产线，不需要用户逐条教命令；
2. 模拟器纵切有截图/日志；真机地图有回读；UI/Lua/信号/变量/图有证据；
3. 质量基准逐项过；假绿门禁为 0；
4. 证据包完整；经验账本更新；
5. 第二个游戏复用率 ≥70%。

游戏验收（L2，象棋首作）：

1. 功能矩阵全绿；逐功能真机证据；无 P0/P1；
2. 玩家试玩 playerScore ≥70，至少 3 人；
3. 规则/AI/皮肤/系统/平台逐项过；无假按钮；
4. 双轨都过：工程轨（测试/回读/编译）+ 价值轨（玩家可观察/可试玩）。

元验收（L0）：

1. 至少一次真实反馈 → 账本 → 套件升级 → 下一个项目受益；
2. 套件版本可安装、可升级、可移除；adapter/templates/skill 同步；
3. 元指标趋势改善（TTF/TTM/介入/假绿/复用）。

## 7. 变更控制

- 本合同 v0.1 由 P0-02 建立；目标、质量门槛、验收标准的变更需要 ADR + 用户确认。
- 兼容增量（新增保证/边界/证据字段）可直接提交，但必须同步 `scripts/qianxing-p0.mjs` 与 `test/qianxing-p0.test.js`。
- 任何「降级」必须按 §5 留痕；没有留痕的降级视为假绿。
- 合同与 [QUALITY-BAR.md](./QUALITY-BAR.md)、[FAILURE-CASES.md](./FAILURE-CASES.md)、[QIANXING-PRODUCTION-CAPABILITIES.md](./QIANXING-PRODUCTION-CAPABILITIES.md) 互锁：改一处必须检查其余三处。

# qianxing · 千星奇域特供适配层

> 目标：把 GameForge 的通用游戏（数据驱动内容 + 2D Canvas 玩法）编译成 **千星奇域（千星沙箱）支持的形态**：
> 可导入资产（节点图 .gia / 客户端控件）、可粘贴客户端 Lua、数据表、实体布设方案、构建手册与校验报告。

状态：v0.2（2026-12-06，分支 feat/qianxing-suite）· game-forge v0.8.0

## 1. 与通用 GameForge 的差异

| 维度 | 通用 GameForge | 千星奇域 |
| --- | --- | --- |
| 运行时 | 浏览器 Canvas 2D / Node 无头 | 原神内置千星沙箱（3D；服务端节点图 + 客户端图 + 客户端 Lua） |
| 逻辑 | JS 场景代码 | 节点图（9 种挂载类型）+ 7.1 客户端 Lua 脚本 |
| 界面 | Canvas HUD / DOM | 服务器界面控件 + 7.1 客户端控件（11 类） |
| 战斗 | 自研实体/武器/敌人 | 单位/角色/造物/物件/关卡 + 组件 + 能力单元/单位状态/技能 |
| 交付 | 静态站点 | .gia/.gil 资产 + 编辑器内配置 + 发布 |

转换 = **设计编译**：GF 数据/内容/玩法/UI → 千星工程文件 + 手册 + 校验。

## 2. 宿主分工（不重造轮子）

宿主 = xgenshin-ts（TheTouYu/genshin-ts fork，MIT）。宿主根**不写死**：运行时按 `QIANXING_HOST_ROOT`（MetaForge 口径）→ `QIANXING_HOST`（套件原生名）→ 项目根 `qianxing.config.json`（兼容旧名 `qianxing.host.json`）→ `sources.json.hostRoot`（记录值兜底，source=recorded）解析，统一入口 `qianxing/adapters/host-tools.mjs`；知识库基准 commit `4b2e262d`，宿主实采 HEAD `93957ae5`。

| 能力 | 归属 |
| --- | --- |
| .gia/.gil 编解码、地图创建/写回、节点图编译注入、assets:* CLI、服务器控件体系 | **xgenshin-ts**（子进程） |
| 7.1 客户端控件 11 类 + 客户端 Lua + 控件索引映射 + 信号桥 | **本模块**（qianxing/generate/clientui+lua） |
| 能力/限制/节点/客户端 API 知识库（每条带官方 doc id） | 本模块 qianxing/knowledge/ |

宿主已真实构建并跑通编译 E2E（证据：experience/evidence/qianxing-real-host-compile-20261204.json）；
注入（injectProject）需 Windows/WSL + 原神安装目录，本机未验收（结构化降级）。

## 3. 模块布局（实际文件）

    qianxing/
      README.md                   本文件
      pipeline.mjs                scaffold → convert → host → generate 编排
      cli.mjs                     forge qianxing 子命令实现（host/scaffold/build/validate/plan/apply；shapefit/assets 转发）
      plan.mjs                    装配计划（纯函数、确定性；planHash/阶段/阻断项）
      apply.mjs                   装配执行（fail-closed、逐步回读、备份回滚、证据落盘）
      index.mjs                   公开 API
      knowledge/                  机器可读知识库（生成器可复现，见 README.md §5.2）
        capabilities.json         272 条官方文档条目 + 模式差异矩阵(20) + knownGaps(7)
        limits.json               162 条限制原句 + 编辑项范围限制(158) + 适配预算(110)
        nodes.json                558 节点 / 274 枚举 / 57 事件 / 55 目标族 / 7 待补 7.1 节点
        client-api.json           12 控件类 / 27 枚举(394 值) / Tweenable 28 / 生命周期 / 信号桥
        ui-controls.json          11 客户端控件 + 20 服务器控件 + 13 固有控件
        lua-recipes.json          18 条生成器配方 + 12 条幻觉 API 对照
        host-capabilities.json    宿主命令面(40) + 11 控件支持矩阵 + 5 设计缺口 + 7 版本缺口
        host-migration.json       154 条宿主迁移矩阵（38 技能/99 工具/3 目录/14 知识；status+evidence+reason）
        sources.json              官方 URL/镜像 commit/宿主 commit/宿主知识 14 主题索引
        index.mjs                 加载器（容错）
      adapt/
        spec.mjs                  GF 游戏 → 适配 spec（ESM 纯数据导入 + 静态降级）
        map.mjs                   GF→千星映射表（18 条，带 docId）+ 逻辑模板(7)
        convert.mjs               spec → blueprint（确定性 id）
        coverage.mjs              覆盖评分 1/0.6/0 + 报告
        fixtures/                 测试夹具游戏（纯数据）
      blueprint/
        constants.mjs             枚举/11 类控件/生命周期/31 缓动/官方锚点
        validate.mjs              结构+域+引用+限制+覆盖+客户端控件校验（永不抛异常）
      generate/
        index.mjs                 generatePackage(blueprint,outDir,opts)
        clientui.mjs              控件树 → controls.json/mapping.md/host-commands.json
        lua.mjs                   Lua 生成 + 静态校验（生命周期/禁用库/控件引用/Tween）
        project.mjs               xgenshin-ts 工程（gsts.config.ts + TS 骨架）
        nodegraph.mjs             逻辑模板 → 节点图 DSL/TS 计划
        tables.mjs                能力单元/单位状态/技能/道具/多语言 CSV
        manual.mjs                分阶段编辑器构建手册
        asset-plan.mjs            2D→千星资产需求计划
        util.mjs                  确定性/文件工具
      assets/                     千星资源目录 + 选型清单（T-13）
        catalog.mjs               ugc-asset-search 本地缓存：状态/加载/规范化/搜索/预览 URL
        selection.mjs             选型清单 schema 校验 + asset-refs.json/lua/md 产出
        cli.mjs                   status | search | show | pick | emit | validate
        fixtures/catalog-sample.json  测试用目录子集（9 条，不含全量 54MB 缓存）
        examples/icon-256/        示例选型清单 + 引用产物
      lua/                        客户端 Lua 薄运行时（QAX 八模块；生成物内联来源）
        CONTRACT.md               模块 API/写域/硬约束（唯一契约）
        qax.lua                   可选 require 入口（装配 diag/boot/bind/ui/tween/input/signal/audio）
        boot|diag|bind|ui|tween|input|signal|audio.lua   八模块，零跨模块 require、deps 注入
        build.mjs                 单 bundle / inline 打包器（generate/lua.mjs 从 inline 取源）
        diffs/FD-0001..0006.json  真机差分票（GetParam=prefabIndex / control.id / Roots 0 等）
        tests/                    Lua 5.3 mock 套件 + 成员级 API 矩阵（模拟器/真机双闸）
      shapefit/                   图元拟合 → 客户端控件容器节点模板（GIA/Lua/JSON/SVG）
        cli.mjs                   doctor | fit | gia | lua | validate
        fit|model|backend|raster|metrics|image|png.mjs   拟合管线（primitive 外部后端）
        export/{gia,gia-read,lua,scene,svg}.mjs   容器节点 GIA（which=70）/Lua/SVG 导出
        import.mjs                GIA 模板 → .gil 导入（编辑器差分验证）
        fixtures/ examples/       黄金样本 + 示例产物（icon-256/poster-512/watercolor 等）
      host/
        detect.mjs                探测宿主（40 命令/构建/11 控件支持）
        xgenshin.mjs              createProject/compileProject/injectProject/validateArtifacts/plan*
        stub.mjs                  假宿主 CLI（QIANXING_HOST_STUB，测试/演示）
      adapters/
        host.mjs                  宿主 CLI 薄适配器（spawn / 占位符 / stdout 解析）
        host-tools.mjs            宿主根与宿主工具解析（env → qianxing.host.json → sources 记录值；vendor 优先）
      tools/
        vendor/qax-diff.mjs        .gil 语义差分（宿主 MIT，零依赖，原样 vendor）
        vendor/qax-scan.mjs        存量 .gil 证据扫描（依赖同目录 qax-diff）
        README.md                 vendor 来源/授权/宿主 commit/已验证命令/未搬清单
      knowledge/README.md         知识库 schema 与维护规则（Q1）

契约：contracts/qianxing-blueprint.schema.json · 说明：docs/QIANXING-CONTRACT.md
示例：examples/qianxing/demo（像素守塔人 blueprint + 34 个产物）
测试：test/qianxing-{knowledge,nodes,host,generate,pipeline,blueprint,convert,lua,assets,api-suite,api-coverage}.test.js
      test/shapefit-{core,export,cli,import}.test.js

## 4. 命令

    node bin/forge.mjs qianxing host detect [--host <xgenshin-ts>]
    node bin/forge.mjs qianxing scaffold <game-dir> [--write]
    node bin/forge.mjs qianxing build <game-dir> [--out qianxing/out] [--host <dir>] [--compile] [--assets <selection.json>]
    node bin/forge.mjs qianxing validate <game-dir> [--gate]
    node bin/forge.mjs qianxing plan  <game-dir> [--write]                # 装配计划（只读）
    node bin/forge.mjs qianxing apply <game-dir> [--dry-run] [--stage a,b] [--resume <planHash>] [--rollback <ts>]
                                                                          # 装配执行（证据落 qianxing/out/apply-<ts>/）
    node bin/forge.mjs qianxing shapefit <doctor|fit|gia|lua|validate>   # 图元拟合（T-12）
    node bin/forge.mjs qianxing assets <status|search|show|pick|emit|validate>  # 资源目录/选型（T-13）
    node scripts/qianxing-host-tools.mjs [--json]   # 宿主根/工具解析报告（vendor|host|missing）

产物（<game-dir>/qianxing/out/）：blueprint.json / report.json / build-manual.md /
client-ui/{controls.json,mapping.md,host-commands.json,script-commands.json} / lua/*.lua /
host-project/（gsts 工程）/ nodegraph/*.dsl.md / data/*.csv / assets/asset-plan.*
（传 --assets 时另出 assets/asset-refs.{json,lua,md}，见 docs/QIANXING-ASSETS.md）

## 5. 边界与红线

- 只读被测游戏仓库；产物写 <game-dir>/qianxing/out，不改游戏源码。
- .gia/.gil/地图/节点图注入一律走 xgenshin-ts；本模块零运行时依赖、不内嵌宿主代码。
- 知识库条目必须带官方 doc id；不编造 API/数值；缺依赖显式 fallback + 警告。
- 客户端 Lua 以官方 API 为准（mhtakr07vej4）；qxqy-ui 框架模式仅可选。
- 生成物需真实编辑器导入/挂载验收；失败降级为手册指引（不伪造通过）。
- 不承诺像素资产自动转 3D 模型（资产层给需求清单 + 2D 图标沿用 + 白盒路径）。

## 6. 验证证据（2026-12-04 采集；2026-12-06 合流复跑）

- 合流后复跑（feat/qianxing-suite-merge）：npm test 590 tests / 588 pass / 0 fail / 2 skip；node bin/forge.mjs check ok；scripts/check 237 条相对链接全部可解析
- 分线基线（2026-12-04）：Lua 线 460/458/0/2、集成线 454/452/0/2（宿主真实 E2E 默认 skip，QIANXING_TEST_REAL_HOST=1 通过）
- 分线能力证据：Lua 薄运行时（[QIANXING-LUA.md](../docs/QIANXING-LUA.md)，真机 qax smoke 通过）· 图元拟合（[SHAPEFIT.md](../docs/SHAPEFIT.md)，79 测试 + 编辑器导入差分 8/8）· 资源目录（[QIANXING-ASSETS.md](../docs/QIANXING-ASSETS.md)，5378 条目录 + 11 测试）
- 千星知识库 7 个 JSON 校验通过（8 文件门禁含 sources 由 test/qianxing-knowledge.test.js 覆盖）
- 真实宿主：构建成功（gsts.js 88879B）→ forge qianxing build --compile 产出 host-project/dist/src/{index.gs.ts,game.gs.ts}；validate --gate 通过
- 流水线：scaffold 夹具游戏 → build → validate 5/5（确定性：两次 blueprint byte-identical）
- 示例：examples/qianxing/demo 34 文件，2 面板/14 客户端控件/2 Lua（静态校验 0 失败）/2 节点图/13 数据行/6 资产
- 详细证据：experience/evidence/qianxing-real-host-compile-20261204.json；缺口见 knowledge/host-capabilities.json

## 7. 来源与许可

- 官方文档：https://act.mihoyo.com/ys/ugc/tutorial/detail/<docId>（入口 mh29wpicgvh0；客户端 API mhtakr07vej4）
- 文档语料镜像：Miliastra-knowledge（社区，commit 0973567…，只派生结构化知识）
- 宿主：TheTouYu/genshin-ts（fork of josStorer/genshin-ts，MIT）
- 客户端 API 转写参考：xgenshin-ts research/千星知识图谱/learn-lua71/（研究对照，产物以官方文档为准）

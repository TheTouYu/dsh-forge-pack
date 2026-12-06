# qianxing/tools · 宿主工具吸收索引

> 口径（ADR-0010 / docs/QIANXING-ABSORB.md D1/D2）：**能 vendor 的零依赖只读工具原样 vendor；
> 不能 vendor 的写清「为什么不能、调用方式、影响哪条用例」**。逐文件状态见
> [host-migration.json](../knowledge/host-migration.json)（99 文件 + 3 目录，status 100% 覆盖）。

## 1. 来源与授权

| 项 | 值 |
| --- | --- |
| 上游 | TheTouYu/genshin-ts（fork of josStorer/genshin-ts，npm: genshin-ts），宿主路径由 `QIANXING_HOST_ROOT` / `qianxing.host.json` 配置 |
| 授权 | MIT（宿主仓库根 LICENSE：Copyright (c) 2025 josStorer；vendor 文件保留原注释与文件名） |
| 实采宿主 HEAD | `93957ae58049ffd5f0a3569931e5c3aaa7d75228`（2026-12-06） |
| 文件最后变更 | `d17f880c`（2026-12-04，feat(qxqy): M4.6） |
| vendor 方式 | 逐字节复制，**未改一行**；sha256 与宿主一致（2026-12-06 核对） |

## 2. 已 vendor（2 个，零依赖只读 Node）

| 文件 | sha256 | 字节 | 验证命令（2026-12-06，node v24.9.0） | 退出码 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `vendor/qax-diff.mjs` | `25c656c9de6fcc5d7c7f84173df534d216ca0d9add1c3a9bf95f84d9b28b04e4` | 30516 | `node qianxing/tools/vendor/qax-diff.mjs --help` | 0 | 输出「用法: node tools/qax-diff.mjs <before.gil> <after.gil>」；只 import node:crypto/fs/path/url/process |
| `vendor/qax-scan.mjs` | `4f1fbf9c8e912615cacef127061300a108908e8bc95930496d8f2780f63d0d41` | 9089 | `node qianxing/tools/vendor/qax-scan.mjs --help` | 0 | 输出工具说明头（含「用法」）；依赖同目录 `./qax-diff.mjs`，两件必须一起搬 |

复验（任一条失败即说明 vendor 被改动或依赖漂移）：

```bash
node qianxing/tools/vendor/qax-diff.mjs --help      # exit 0，含「用法」
node qianxing/tools/vendor/qax-scan.mjs --help      # exit 0，含「用法」
node scripts/qianxing-host-tools.mjs                # vendor/host/missing 解析表
node --test test/qianxing-absorption.test.js        # 门禁（计数/状态/硬编码/vendor smoke）
```

注意（`qax-scan.mjs`）：输入 .gil 只读，但**默认**会写 `<repo>/.scratch/qax-wire/scan-report.json`
（`--no-save` 关闭）；其内置默认存档目录是原作者机器路径，换机时显式传目录或 `--no-save`。

## 3. 解析顺序（套件不写死宿主路径）

`qianxing/adapters/host-tools.mjs` 是唯一入口：

```text
resolveHostRoot():  env QIANXING_HOST_ROOT（MetaForge 口径）
                 → env QIANXING_HOST（套件原生名）
                 → <projectRoot>/qianxing.config.json 的 hostRoot（兼容旧名 qianxing.host.json；
                   相对路径按项目根解析，不按 shell cwd）
                 → qianxing/knowledge/sources.json 的 hostRoot（记录值兜底，source=recorded，不是默认值）
                 → HostToolError(HOST_ROOT_MISSING)
resolveHostTool(name): env QIANXING_HOST_TOOLS 的目录列表
                 → qianxing/tools/vendor/<name>
                 → <hostRoot>/tools/<name>
                 → HostToolError(HOST_TOOL_MISSING)
```

错误对象带 `code` / `searched` / `remedy` / `affectedUseCases`；remedy 同时写出
`QIANXING_HOST_ROOT`、`QIANXING_HOST` 与 `qianxing.config.json`，affectedUseCases 至少覆盖 plan / apply / 真机 smoke。CLI 报告：

```bash
node scripts/qianxing-host-tools.mjs          # 文本：vendor/host/missing
node scripts/qianxing-host-tools.mjs --json   # 机器可读；host.source ∈ env|config|recorded|explicit
```

## 4. 没搬的（为什么）

宿主 `tools/` 实采 **99 文件 + 3 目录**（`__pycache__`、`ys-docops`、`ys-editor`）。逐文件状态在
host-migration.json：tool 99 = **absorbed 2 / adapted 1 / host-only 66 / out 30**；tool-dir 3 = host-only 1 / out 2。

| 类别 | 数量（约） | 状态 | 理由 |
| --- | --- | --- | --- |
| 只读 .ts 分析器（decode-gil-raw / list-gil-node-graphs / parse-gil-node-graph / trace-* / scan-* 等） | 27 | host-only | 都 import 宿主 `../src/...`（如 `decode-gil-raw.ts → ../src/injector/binary.js`），单文件搬进套件会 `ERR_MODULE_NOT_FOUND`；套件未封装调用。例外：`decode-gia.ts` → adapted（scripts/qianxing-decode-check.mjs 用宿主 tsx 调用） |
| 写回/注入（qax-anim-set.mjs、inject-composite-pin.ts、merge-gil-composite.ts、gil-pin-value-to-link.ts） | 4 | host-only | ADR-0010 D4 红线：不重写宿主 .gil/.gia 写回内核；套件走 `qianxing/apply` 的宿主 CLI 契约 |
| Python GUI 采集/标注/编辑器自动化（gui*、ys-*） | 25+ | host-only | 依赖 Windows 桌面、游戏/编辑器窗口与宿主 Python 栈；套件不复刻 GUI 自动化（qianxing/verify 尚未接入） |
| Python 校验/自检（gil-guard / gil-header-check / codec-selftest） | 3 | host-only | 只读校验脚本；套件 apply 用自身回读断言，未接此脚本 |
| .tmp-* 临时原型 | 15 | out | 一次性调试脚本，不是宿主稳定接口；依赖宿主 src/ 或本机模拟器路径 |
| 宿主内部运营（agent-coach / cmdmon / coach / failure-ledger / round-report / subagent-verdict） | 6 | out | 教练/命令监控/失败账本/轮次报告/子代理裁决，不产出千星产物 |
| PKC 检索评测（pkc.py / evaluate_pkc_retrieval.py / validate_pkc_bundle.py / pkc-lock.json） | 4 | out | 宿主特性检索研究实验，与千星生产链路无关 |
| 数据/文档附属（AGENTS.md / *.tsv） | 4 | host-only/out | AGENTS.md 留宿主作索引（本 README 不复制正文）；tsv 是内部基线数据 |
| `log-tail.mjs` | 1 | out | 宿主工作树未跟踪（HEAD 93957ae5 无此文件），`--help` 被忽略直接读日志，无用法契约 |
| `export-hmlt-qixia.mjs` + `.tmp-gen/official` | 3 | out | import `/home/h/miliastra-beyond-simulator/studio/index.js`（本机不存在，实测 exit 1） |
| `gil-ui-diff.mjs` | 1 | host-only | 内部 `npx tsx src/cli/gsts.ts`，依赖宿主 cwd/src，不能零依赖 vendor |
| `ys-editor/` | 1 目录（136 条目） | host-only | GUI 编辑器自动化栈（模型/校准/测试/夹具），依赖宿主桌面会话 |
| `ys-docops/`、`__pycache__/` | 2 目录 | out | 文档运营 CLI；Python 字节码缓存（非源码能力） |

## 5. 许可正文（MIT）

```text
MIT License

Copyright (c) 2025 josStorer

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

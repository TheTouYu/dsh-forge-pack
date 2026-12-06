# 事故记录：清理脚本沿 junction 进入宿主仓库误删文件（2026-12-04）

> 这是本会话最严重的一次操作失误。记录下来不是为了追责，是因为同类清理脚本还会被写出来。

## 发生了什么

1. 为清理 `examples/qianxing/slice/out`（纵切运行期产物），写了一个递归 `walk()+unlink()` 清理脚本；
2. 该目录里有 apply 建的 `node_modules/genshin-ts` **junction**，指向宿主仓库 `E:/h/genshin-ts`；
3. `lstat/readdir` 后未识别 junction，walk 进入宿主仓库并按序 unlink，先从 `.agents/`、`.git/` 开始；
4. 120s 超时被系统杀掉时，已删除宿主仓库 421 个受版本控制的文件，并清空 `.git/objects` 的 pack/refs（Git 元数据损坏）。

## 损害与恢复（全部在本机完成）

| 项 | 结果 |
| --- | --- |
| 受控文件 | 421 个被删；420 个从远端 `4b2e262d` 的 .git 恢复；1 个含 `:` 的路径用 `core.protectNTFS=false` 以 ADS 恢复 |
| `.git` | 原 .git 已损坏不可修；从 `git@github.com:TheTouYu/genshin-ts.git` 重新 clone（HEAD=4b2e262d，与事故前一致）并替换；损坏目录已删除 |
| 未提交修改 | 29 个 M 文件（docs/longtask、examples/football、src/cli 等）**未受影响**；另有 3 个被删文件的未提交修改从 `H:/@home/h/genshin-ts` 工作副本拷回（13-device.md / football BOARD / 票32 报告） |
| 宿主可用性 | `node bin/gsts.mjs maps --format json` 正常；`git status` 显示 33 个 M、0 个 D |

## 根因

- 递归删除没有先断链接：Windows junction 对 `statSync/lstatSync` 的行为与普通目录不同，`rmSync(recursive)` 会跟进去；
- 清理目标在仓库内，但 junction 指向仓库外（宿主仓库）；
- 清理脚本没有白名单校验（路径必须在 game-forge 内、且不得越过链接）。

## 判据（下次写清理脚本前）

1. 先 `lstatSync`：`isSymbolicLink()` 的条目**只 unlink，不递归**；
2. 递归删除前解析 `realpath` 并断言仍在允许根内；
3. 运行期产物目录（如 `slice/out`）优先用 apply 自带的增量清理，或整体 `git clean`，不要手写 walk；
4. 删除前打印将要删除的条目数与根路径，超过 N 条即停。

## 证据

- 恢复后宿主 HEAD：`git -C E:/h/genshin-ts rev-parse HEAD` = 4b2e262d46af25e38bca808bd2b747bc518957d8；
- `git -C E:/h/genshin-ts status --porcelain | grep -v '^??'` = 33 M / 0 D；
- 远端可达：`git ls-remote https://github.com/TheTouYu/genshin-ts.git HEAD` 同 commit。

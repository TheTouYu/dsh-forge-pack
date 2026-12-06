# 音效选型、接入与验证（audio）

> 来源：宿主技能 `game-sfx-kit/SKILL.md`（+ `references/sfx-web.md`）@ 93957ae5；
> 套件侧：`qianxing/assets/`（catalog/selection/cli）、`docs/QIANXING-ASSETS.md`、`qianxing/knowledge/asset-selection.schema.json`。

## 何时用

- 「给游戏加音效 / 加 BGM」「挑个音效 / 换个音色 / 声音不好听」。
- 「音效没声音 / 播了听不到 / 拖尾 / 占 voice」「音效用例报红 / audioExpect 失败」。
- 要把资源目录里的 id 接进生成器或 Lua。

## 输入

1. 事件清单（移动/点击/锁定/消行/结束/奖励），每条一个 id。
2. 时长预算（见下表）与是否需要 BGM/环境底噪。
3. 资源目录缓存：`forge qianxing assets status` 显示是否已 sync（缺失时提示用 `miliastra_assets sync`，约 54MB，需用户同意）。

## 音效 id 的三条来源（id 猜不出来）

| 通道 | 内容 | 用法 |
| --- | --- | --- |
| 官方 `data.json`（1997 条） | `id / duration / category / path`，**不含中文名** | 时长与类目筛选 |
| 中文名库（1196 条） | 7 类分节 `id -> 名称` | 按名字找 id |
| 模拟器音频缓存 | 白名单内 id 可试听 | 挑音色 |

类目：1 环境 / 2 生物 / 3 角色动作 / 4 战斗 / 5 物件 / 6 界面 / 7 操控对象。
常用档在 **category=6（界面音效）**：移动/点击 47ms 起，结束/提示 0.5~2s 密集。

## 时长预算（时长错是手感崩的头号原因）

| 事件 | 预算 | 说明 |
| --- | --- | --- |
| 移动 / 旋转 / 悬停 | 50~180ms | 超过 200ms 会连成一片 |
| 落地 / 锁定 / 点击确认 | 300ms~1s | 1s 以上会盖住下一个动作 |
| 消行 / 奖励 / 成功 | 0.5~2s | 随连击档位可加长 |
| 结束 / 失败 | ≤1s | 结算页同帧播，长音会拖尾 |
| 环境底噪 / BGM 尝试 | 5~107s（cat 1） | 必配 `StopAudio` |

反例：把 9.745s 的界面音效用在「消 1 行」——拖尾盖住后续音 + 长期占 voice。
判据：`duration > 预算上限` 直接淘汰，不因为「听着好听」留下。

## 套件命令

```bash
node bin/forge.mjs qianxing assets status
node bin/forge.mjs qianxing assets search --query "按钮 点击" --kind sound --limit 15
node bin/forge.mjs qianxing assets show --id sound:50884
node bin/forge.mjs qianxing assets pick --selection <file> --id sound:50884 --slot ui.click --rationale "描述：短促清脆点击"
node bin/forge.mjs qianxing assets emit --selection <file> --out <dir>
node bin/forge.mjs qianxing assets validate --selection <file>
node bin/forge.mjs qianxing build <game-dir> --assets <selection.json>   # 产物带 asset-refs.{json,lua,md}
```

- 选型清单里每条必须带 `slot`、`kind`、`assetId` 与 `rationale`（依据）；`--verified` 才表示已试听/已验证。
- `emit` 产出稳定引用（json/lua/md），生成器与 Lua 消费同一份。

## Lua 接入（官方 API）

| API | 签名 | 语义 |
| --- | --- | --- |
| `game.PlayAudio2D` | `(audioId: integer) -> integer` | 播 2D 音效，返回**音效实例 ID** |
| `game.StopAudio` | `(audioInstanceId: integer) -> —` | 停止指定实例 |
| `game.IsAudioAlive` | `(audioInstanceId: integer) -> boolean` | 实例是否还在播 |

- 官方只给签名不给 id 表；`audioId` 必须是整数，传 nil/字符串真机会抛错 ⇒ **全部 pcall**。
- `PlayAudio2D` 是 2D（无空间衰减）；3D 定位音效不在本 API。

### SFX 表 + 帧闸 + pcall（模板见宿主 `assets/sfx-template.lua`）

```lua
local SFX = {
  move = 50884,   -- 按钮点击_轻_卡通_03 (0.151s)
  lock = 50872,   -- 按钮点击_重_通用_01 (1.024s)
  over = 50929,   -- 提示性UI_轻_整理背包 (0.978s)
}
local sfxFrame, frameSeq = -1, 0
local function sfx(id, force)
  if SFX_MUTE or not id then return false end
  if not force and frameSeq > 0 and sfxFrame == frameSeq then return false end
  sfxFrame = frameSeq
  local ok, err = pcall(function() game.PlayAudio2D(id) end)
  if not ok then noteFail("PlayAudio2D", err) return false end
  return true
end
```

三条纪律：只在动作真的发生时播（不每帧）；同帧最多一条（`force=true` 用于必须响的）；
`frameSeq == 0` 不做帧闸（宁可多响，不要静音）。

### 套件 QAX 封装

生成物走 `qianxing/lua/audio.lua`（CONTRACT §10）：`a.play(audioId, {throttle_ms})` / `a.stop` / `a.is_alive` / `a.stop_all`，
内部已 pcall；节流是模块级，不要在外面再写一套。

## 真实事故索引（音频）

| 事故 | 症状 | 判据/修复 |
| --- | --- | --- |
| FN-005 | PlayAudio2D 放 bgm 没声 | bgm 必须走服务端图 597；客户端只发信号 |
| FN-006 | 597 收到信号仍没声 | 索引 = bgm 资产 id，不是 0..N 列表下标 |
| FN-007 | 又想改图/差分切歌 | 运行时切换先想信号 + 服务端图；差分只取证 |
| FN-008 | 不能自动下一首 | 597 → Start Timer(曲长) → 结束事件 → 下一首 |
| FN-009 | 曲名对不上/缺字 | 曲名来自目录逐条核对；列表标记用 ASCII |

完整事故库：[docs/QIANXING-FIELD-NOTES.md](../../../docs/QIANXING-FIELD-NOTES.md)。

## 验收断言

- 模拟器唯一可靠通道是 runner 层 `audio.recent`（用例断言 `audioExpect` / `audioExclude`），
  `kind:"lua"` 拿不到播放历史。
- 选型清单 `validate` 通过 + `emit` 产物被生成器消费。
- **试听通过才删「占位」标注**；没试听的条目在报告里写「语义未确认」。
- 真机听感只能由用户确认；模拟器绿 ≠ 真机听得到。

## 真机 vs 模拟器

| 维度 | 模拟器 | 真机 |
| --- | --- | --- |
| id 白名单 | 模拟器内置 GROUPS | 游戏内建音效库（不同源） |
| 不在库里的 id | 静默不播，只有 warn | 行为未知（可能报错/静默） |
| API 缺失 | 方法存在 | `PlayAudio2D` 可能不存在 ⇒ 必须 pcall |
| 时长 | 与官方 data.json 同源 | 以实测为准 |

## 宿主不可用时怎么办

| 本地可做 | 必须宿主/编辑器 |
| --- | --- |
| 目录 status/search/show/pick/emit/validate（需本地目录缓存）、asset-refs 产物 | 运行时 id 映射（PlayAudio2D/动效/音乐配置）、真机听感 |

- 目录缺失：`assets status` 退出码 3 + `needsSync`；不要伪造 id。
- 缺宿主/真机：报告写「静态选型完成，运行时映射未验」。

## 已知限制

- 官方库没有 BGM 素材（cat 1 最长 106.857s 可当环境底噪，不是乐句）；没有音量/淡入淡出 API。
- BGM 编排只能循环播 + `StopAudio`。
- 运行时资源 id 映射未在编辑器/真机验证。

## 来源

- 宿主：`game-sfx-kit/SKILL.md`（三条 id 来源、时长预算、PlayAudio2D 语义、帧闸、audioExpect、差异表）@ 93957ae5。
- 套件：`docs/QIANXING-ASSETS.md`、`qianxing/assets/cli.mjs`、`qianxing/knowledge/asset-selection.schema.json`。

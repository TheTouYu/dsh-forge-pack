# qx-fixture-game

Q5 转换引擎（qianxing/adapt）的测试夹具：一份最小但完整的 GameForge 风格游戏内容，
用于验证 scaffold → convert → validate 全链路。**不是真实游戏**，只被 node --test 使用。

- src/content/*.js 全部为纯数据 ESM（weapons.js 的 stats 函数用于验证 safeJson 会丢弃函数）。
- tools/telemetry-analyze.mjs / tools/calibrate.mjs 故意存在，用于验证遥测/动态难度缺口检测。

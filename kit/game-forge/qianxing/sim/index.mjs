// qianxing/sim/index.mjs — L0 模拟器适配器统一出口（会话层 + 存档构造层）。
// 调用方也可直接 import ./session.mjs / ./save.mjs；本文件只做 re-export，避免两处 API 漂移。
export * from "./session.mjs";
export * from "./save.mjs";

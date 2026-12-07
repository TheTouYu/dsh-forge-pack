#!/usr/bin/env node
// scripts/foundation/run-e2e.mjs — 跨平台跑 L0 重负载 E2E（设置 FOUNDATION_E2E=1 后 spawn node --test）。
// 默认 npm test 会跳过 test/foundation-l0-integration.test.js（重负载 + 限时测试并发纪律），
// 真实 E2E 用：npm run foundation:e2e（等价 FOUNDATION_E2E=1 node --test test/foundation-l0-integration.test.js）。
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const files = process.argv.slice(2);
const targets = files.length > 0 ? files : ["test/foundation-l0-integration.test.js"];
const result = spawnSync(process.execPath, ["--test", ...targets], {
  cwd: ROOT,
  stdio: "inherit",
  env: { ...process.env, FOUNDATION_E2E: "1" },
});
process.exit(result.status ?? 1);

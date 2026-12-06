#!/usr/bin/env node
// scripts/qianxing-host-tools.mjs — 打印宿主根与套件依赖的宿主工具解析结果
//
// 用法：
//   node scripts/qianxing-host-tools.mjs          # 文本表：vendor / host / missing
//   node scripts/qianxing-host-tools.mjs --json   # 机器可读（含 host.source：env|config|recorded|explicit）
//   node scripts/qianxing-host-tools.mjs --strict # 有 missing 时退出码 1
//
// 解析规则见 qianxing/adapters/host-tools.mjs：env QIANXING_HOST_ROOT → QIANXING_HOST →
// 项目根 qianxing.config.json（兼容 qianxing.host.json）→ sources.json.hostRoot（记录值兜底，source=recorded）。
// 工具顺序：env QIANXING_HOST_TOOLS → vendor → 宿主 tools/。
import path from "node:path";

import { HostToolError, TOOL_CATALOG, VENDOR_DIR, resolveHostRoot, resolveHostTool } from "../qianxing/adapters/host-tools.mjs";

function hasFlag(argv, name) {
  return argv.includes(name);
}

function main(argv) {
  const asJson = hasFlag(argv, "--json");
  const strict = hasFlag(argv, "--strict");
  let host;
  try {
    host = resolveHostRoot();
  } catch (error) {
    if (!(error instanceof HostToolError)) throw error;
    const payload = { ok: false, ...error.toJSON(), vendorDir: VENDOR_DIR };
    if (asJson) console.log(JSON.stringify(payload, null, 2));
    else {
      console.error("[" + error.code + "] " + error.message);
      console.error("补救：" + error.remedy);
    }
    process.exitCode = 2;
    return;
  }

  const tools = TOOL_CATALOG.map((entry) => {
    try {
      const resolved = resolveHostTool(entry.name, { hostRoot: host });
      return {
        name: entry.name,
        source: resolved.source,
        path: resolved.path,
        useCases: entry.useCases,
      };
    } catch (error) {
      if (!(error instanceof HostToolError)) throw error;
      return {
        name: entry.name,
        source: "missing",
        path: null,
        code: error.code,
        useCases: entry.useCases,
        remedy: error.remedy,
        searched: error.searched,
      };
    }
  });
  const summary = {
    tools: tools.length,
    vendor: tools.filter((tool) => tool.source === "vendor").length,
    host: tools.filter((tool) => tool.source === "host").length,
    env: tools.filter((tool) => tool.source === "env").length,
    missing: tools.filter((tool) => tool.source === "missing").length,
  };
  const payload = { ok: summary.missing === 0, host: { root: host.root, source: host.source }, vendorDir: VENDOR_DIR, summary, tools };

  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log("宿主根 " + host.root + "（source=" + host.source + "）");
    console.log("vendor " + VENDOR_DIR);
    for (const tool of tools) {
      const mark = tool.source === "missing" ? "missing" : tool.source;
      console.log("  " + mark.padEnd(7) + " " + tool.name.padEnd(28) + (tool.path ? path.relative(process.cwd(), tool.path) : "（" + tool.code + "）"));
    }
    console.log("汇总：" + summary.vendor + " vendor / " + summary.host + " host / " + summary.env + " env / " + summary.missing + " missing");
  }
  if (strict && summary.missing > 0) process.exitCode = 1;
}

main(process.argv.slice(2));

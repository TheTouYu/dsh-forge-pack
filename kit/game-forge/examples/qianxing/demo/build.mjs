#!/usr/bin/env node
// examples/qianxing/demo/build.mjs — 用 demo 蓝图跑通 generatePackage（端到端示例）
//
// 用法：
//   node examples/qianxing/demo/build.mjs            # 产物写到 examples/qianxing/demo/out
//   node examples/qianxing/demo/build.mjs --out /tmp/qx-demo
//   node examples/qianxing/demo/build.mjs --compile  # 宿主已构建时尝试编译（默认关闭）
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { generatePackage } from "../../../qianxing/generate/index.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const blueprintPath = join(HERE, "blueprint.json");

function parseArgs(argv) {
  const opts = { outDir: join(HERE, "out"), compile: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--out") {
      const value = argv[i + 1];
      if (!value) throw new Error("--out 需要一个目录参数");
      opts.outDir = resolve(value);
      i += 1;
    } else if (token === "--compile") {
      opts.compile = true;
    } else if (token === "-h" || token === "--help") {
      console.log("用法：node examples/qianxing/demo/build.mjs [--out <目录>] [--compile]");
      process.exit(0);
    } else {
      throw new Error("未知参数：" + token);
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const blueprint = JSON.parse(readFileSync(blueprintPath, "utf8"));
  const result = await generatePackage(blueprint, opts.outDir, { compile: opts.compile });
  const report = result.report;
  console.log("千星工程包已生成：" + result.outDir);
  console.log("  游戏：" + report.game.name + "（" + report.game.id + "）");
  console.log("  产物：" + result.files.length + " 个文件");
  console.log("  面板/控件：" + report.counts.panels + " / " + report.counts.controls + "（索引 id 已给 " + report.counts.explicitIndexIds + "）");
  console.log("  Lua：" + report.lua.summary.files + " 个脚本，静态校验通过 " + report.lua.summary.ok + "，失败 " + report.lua.summary.failed);
  console.log("  节点图：" + report.nodegraph.graphs + "（服务端 " + report.nodegraph.server + "）");
  console.log("  数据表行数：" + report.counts.dataRows);
  console.log("  资产需求：" + report.counts.assets);
  console.log("  宿主工程：" + (report.project.hostUsed ? "qianxing/host createProject" : "内置 fallback"));
  console.log("  知识库：" + (report.knowledge.present ? "已加载 " + report.knowledge.loaded.length + " 个文件" : "缺失（按内置基线）"));
  if (report.warnings.length > 0) console.log("  警告：\n" + report.warnings.map((warning) => "    ! " + warning).join("\n"));
  if (report.todos.length > 0) console.log("  待办：\n" + report.todos.map((todo) => "    - " + todo).join("\n"));
  console.log("  文件清单：\n" + result.files.map((file) => "    " + file).join("\n"));
}

main().catch((error) => {
  console.error("生成失败：" + (error && error.stack ? error.stack : error));
  process.exitCode = 1;
});

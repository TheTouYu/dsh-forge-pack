#!/usr/bin/env node
// 套件边界门禁 CLI（实现在 lib/suite/boundaries.mjs，composition 层只做入口）。
// 用法：node scripts/check-boundaries.mjs [--root <dir>] [--json] [--quiet]
// 退出码：0 无违规；1 有违规；2 配置/用法错误。
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as B from "../lib/suite/boundaries.mjs";

export * from "../lib/suite/boundaries.mjs";

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const cli = { root: process.cwd(), json: false, quiet: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") {
      i += 1;
      if (!argv[i]) throw new Error("--root 需要一个目录参数");
      cli.root = argv[i];
    } else if (arg.startsWith("--root=")) {
      cli.root = arg.slice("--root=".length);
    } else if (arg === "--json") {
      cli.json = true;
    } else if (arg === "--quiet") {
      cli.quiet = true;
    } else if (arg === "--help" || arg === "-h") {
      cli.help = true;
    } else {
      throw new Error("未知参数：" + arg);
    }
  }
  return cli;
}

const HELP_TEXT = [
  "用法：node scripts/check-boundaries.mjs [选项]",
  "  --root <dir>   仓库根目录（默认 cwd；用于测试夹具）",
  "  --json         输出机器可读 JSON",
  "  --quiet        只输出违规与汇总",
  "  --help         显示帮助",
  "",
  "退出码：0 无违规；1 有违规；2 配置/用法错误。",
].join("\n");

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(resolve(entry)).href;
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  let cli;
  try {
    cli = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error("[check-boundaries] " + error.message);
    process.exitCode = 2;
  }
  if (cli) {
    if (cli.help) {
      console.log(HELP_TEXT);
    } else {
      const result = B.checkBoundaries({ root: cli.root });
      if (cli.json) {
        const output = {
          ok: result.ok,
          exitCode: result.exitCode,
          suite: result.suite,
          files: result.files,
          skippedFiles: result.skippedFiles,
          imports: result.imports,
          stats: result.stats,
          platform: result.platform,
          violations: result.violations,
          warnings: result.warnings,
          configErrors: result.configErrors,
          durationMs: result.durationMs,
        };
        console.log(JSON.stringify(output, null, 2));
      } else if (cli.quiet) {
        for (const violation of result.violations) console.log("x " + violation.file + ":" + violation.line + " [" + violation.kind + "] " + violation.fromLayer + (violation.toLayer ? " → " + violation.toLayer : ""));
        console.log("[check-boundaries] " + (result.ok ? "OK — 0 违规" : "失败 — " + result.violations.length + " 违规") + "（" + result.durationMs + "ms）");
      } else {
        console.log(B.formatResult(result).join("\n"));
      }
      process.exitCode = result.exitCode;
    }
  }
}

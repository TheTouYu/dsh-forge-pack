#!/usr/bin/env node
// scripts/qianxing-decode-check.mjs — 用宿主 decode-gia 解注入产物，做字节级断言
//
// 用法：
//   node scripts/qianxing-decode-check.mjs --gia <file.gia> [--graph-id <id>] [--config-id <id>] [--json]
//   node scripts/qianxing-decode-check.mjs --project <host-project> --graph-id <id> [--config-id <id>]
//
// 退出码：0 = 断言通过 / 1 = 断言失败 / 2 = 宿主或解码器不可用（skip）
//
// 判据见 qianxing/decode-assert.mjs：三个技能执行链节点（395/809/817）+ 槽位 3121 +
// 反向断言不含 3132 + 技能配置 ID。
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { assertSkillChain, graphIdOf } from "../qianxing/decode-assert.mjs";
import { HostToolError, resolveHostRoot, resolveHostTool } from "../qianxing/adapters/host-tools.mjs";

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}
function hasFlag(name) {
  return process.argv.includes(name);
}

function decode(hostRoot, giaPath) {
  let decoder;
  try {
    decoder = resolveHostTool("decode-gia.ts", {
      hostRoot,
      useCases: ["注入产物字节级断言（395/809/817 + 引脚 3121 + 技能配置 ID）"],
    }).path;
  } catch (error) {
    if (error instanceof HostToolError) {
      return { ok: false, code: error.code, reason: error.message + "；补救：" + error.remedy };
    }
    throw error;
  }
  // decode-gia 以宿主目录为 cwd 跑，路径必须是绝对路径。
  // 不调 npx：Windows 上 npx 是 .cmd，spawn 不带 shell 会 ENOENT；直接跑 tsx/cli.mjs 的 node 进程。
  const tsxCli = path.join(hostRoot, "node_modules", "tsx", "dist", "cli.mjs");
  const result = existsSync(tsxCli)
    ? spawnSync(process.execPath, [tsxCli, decoder, path.resolve(giaPath)], {
        cwd: hostRoot,
        encoding: "utf8",
        timeout: 240000,
        maxBuffer: 64 * 1024 * 1024,
      })
    : spawnSync("npx", ["tsx", decoder, path.resolve(giaPath)], {
        cwd: hostRoot,
        encoding: "utf8",
        timeout: 240000,
        maxBuffer: 64 * 1024 * 1024,
        shell: process.platform === "win32",
      });
  if (result.status !== 0) {
    return { ok: false, reason: "decode-gia 退出码 " + result.status + "：" + String(result.stderr ?? "").slice(0, 400) };
  }
  try {
    return { ok: true, decoded: JSON.parse(result.stdout) };
  } catch (error) {
    return { ok: false, reason: "decode-gia 输出不是 JSON：" + String(error && error.message ? error.message : error) };
  }
}

function candidates(projectDir) {
  const dirs = [path.join(projectDir, "dist", "src"), path.join(projectDir, "src")];
  const files = [];
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (name.endsWith(".gia")) files.push(path.join(dir, name));
    }
  }
  return files;
}

function main() {
  let hostRoot;
  const explicitHost = arg("--host", null) || process.env.QIANXING_HOST;
  try {
    hostRoot = explicitHost ? path.resolve(explicitHost) : resolveHostRoot().root;
  } catch (error) {
    if (error instanceof HostToolError) {
      console.error("[" + error.code + "] " + error.message);
      console.error("补救：" + error.remedy);
      process.exitCode = 2;
      return;
    }
    throw error;
  }
  const projectDir = arg("--project", null);
  const graphId = Number(arg("--graph-id", "0"));
  const configId = Number(arg("--config-id", "1098907660"));
  const asJson = hasFlag("--json");
  let gia = arg("--gia", null);
  const files = gia ? [path.resolve(gia)] : projectDir ? candidates(path.resolve(projectDir)) : [];
  if (files.length === 0) {
    console.error("缺少 --gia 或 --project 下没有 .gia");
    process.exitCode = 2;
    return;
  }
  const attempts = [];
  for (const file of files) {
    const result = decode(hostRoot, file);
    if (!result.ok) {
      attempts.push({ file, ok: false, reason: result.reason });
      continue;
    }
    const id = graphIdOf(result.decoded);
    if (Number.isSafeInteger(graphId) && graphId > 0 && id !== graphId) continue;
    const assertion = assertSkillChain(result.decoded, { configId });
    attempts.push({ file, ok: assertion.ok, graphId: id, nodeCount: assertion.nodeCount, checks: assertion.checks });
    if (assertion.ok) break;
  }
  const passed = attempts.find((item) => item.ok) || null;
  const payload = { ok: Boolean(passed), graphId: graphId || null, attempts };
  if (asJson) console.log(JSON.stringify(payload, null, 2));
  else {
    if (passed) {
      console.log("decode 断言通过：" + path.basename(passed.file) + "（图 " + passed.graphId + "，节点 " + passed.nodeCount + "）");
      for (const check of passed.checks) console.log("  " + (check.ok ? "✓" : "✗") + " " + check.id + " · " + check.detail);
    } else {
      console.error("decode 断言失败（未找到同时满足三节点/3121/无3132/配置ID 的图）");
      for (const attempt of attempts) {
        if (attempt.reason) console.error("  - " + path.basename(attempt.file) + "：" + attempt.reason);
        else console.error("  - " + path.basename(attempt.file) + "（图 " + attempt.graphId + "，节点 " + attempt.nodeCount + "）");
      }
    }
  }
  process.exitCode = passed ? 0 : 1;
}

main();

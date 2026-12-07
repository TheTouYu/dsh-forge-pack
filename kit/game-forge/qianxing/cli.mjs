// qianxing/cli.mjs — forge qianxing <子命令> 的实现（由 lib/lab/cli.mjs 分发）
// host detect | scaffold | build | validate；全部零依赖，模块按需动态 import。
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { buildGame, compileExitCode, detectHost, outDirOf, scaffoldGame, specPathOf, validateGame } from "./pipeline.mjs";

export const QIANXING_USAGE = `qianxing — 千星奇域特供适配（GameForge → 千星沙箱）

用法：forge qianxing <子命令> [选项]

子命令：
  host detect [--host <xgenshin-ts 目录>]     探测宿主：位置/commit/构建状态/CLI 命令面
  verify <game-dir|blueprint.json> [--out <dir>] [--asset-refs <file>]
                                              生成真机试玩清单（控件/素材/音频/宿主前置 + 证据槽）
  scaffold <game-dir> [--write]               生成适配 spec（qianxing/spec.json），--write 落盘
  build <game-dir> [--out <dir>] [--host <dir>] [--compile]
                                              编译千星工程包（blueprint/手册/客户端控件/Lua/xgenshin-ts 工程）
                                              --compile 按编译产物给退出码：宿主不可用 3 / 编译失败或 0 个 .gia 1 / 成功 0
  validate <game-dir> [--blueprint <path>] [--out <dir>] [--gate]
                                              校验蓝图（结构/能力/限制/产物），--gate 失败退出码 1
  plan <game-dir> [--blueprint <path>] [--out <dir>] [--write]
                                              生成装配计划（只读；--write 落盘 plan.json）
  apply <game-dir> [--blueprint <path>] [--dry-run] [--stage a,b] [--resume <planHash>] [--rollback <ts>]
        [--host <dir>] [--host-bin <path>] [--gil <file>] [--host-project <dir>] [--host-config <file>] [--check-game]
                                              执行装配计划（fail-closed；证据落 qianxing/out/apply-<ts>/）
  shapefit <子命令> [选项]                    图元拟合：doctor | fit | gia | lua | validate
                                              （详见 forge qianxing shapefit --help）
  assets <子命令> [选项]                      千星资源目录：status | search | show | pick | emit | validate
                                              （详见 forge qianxing assets --help）

通用：--json 机器可读输出 · -h/--help 帮助
退出码：0 成功 · 1 校验失败 · 2 用法错误 · 3 模块缺失/宿主不可用`;

const QIANXING_VALUE_OPTIONS = {
  "--host": "host",
  "--out": "out",
  "--blueprint": "blueprint",
  "--stage": "stage",
  "--resume": "resume",
  "--rollback": "rollback",
  "--ts": "ts",
  "--host-bin": "hostBin",
  "--host-project": "hostProject",
  "--host-config": "hostConfig",
  "--gil": "gil",
  "--timeout": "timeout",
  "--assets": "assets",
  "--asset-refs": "assetRefs",
};

function parseQianxingArgs(argv) {
  const parsed = { _: [], help: false, write: false, compile: false, gate: false, json: false, dryRun: false, checkGame: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "-h" || token === "--help") parsed.help = true;
    else if (token === "--write") parsed.write = true;
    else if (token === "--compile") parsed.compile = true;
    else if (token === "--gate") parsed.gate = true;
    else if (token === "--json") parsed.json = true;
    else if (token === "--dry-run") parsed.dryRun = true;
    else if (token === "--check-game") parsed.checkGame = true;
    else if (QIANXING_VALUE_OPTIONS[token]) {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) throw Object.assign(new Error(`${token} 需要一个参数值`), { exitCode: 2 });
      parsed[QIANXING_VALUE_OPTIONS[token]] = value;
      i += 1;
    } else if (token.startsWith("--")) {
      throw Object.assign(new Error(`未知选项：${token}（forge qianxing --help 查看用法）`), { exitCode: 2 });
    } else parsed._.push(token);
  }
  return parsed;
}

function summarizeSpec(spec) {
  const inferred = spec?.inferred ?? {};
  const lines = [];
  for (const [key, value] of Object.entries(inferred)) {
    if (Array.isArray(value)) lines.push(`  ${key}: ${value.length}`);
    else if (value && typeof value === "object") lines.push(`  ${key}: ${Object.keys(value).length} 项`);
  }
  const todos = Array.isArray(spec?.todos) ? spec.todos : [];
  return lines.concat(todos.length ? [`  TODO: ${todos.length} 条`] : []);
}

/** 编译结果的一行摘要（--compile 非 JSON 输出用；确定性，不含绝对路径）。 */
function compileStatusLabel(compile) {
  if (!compile) return "未尝试（无编译信号）";
  if (compile.ok) {
    const validated = compile.validated;
    if (validated && typeof validated.gia === "number") {
      return "成功（.gia " + validated.gia + " 个 / 产物 " + validated.artifacts + " 个）";
    }
    return "成功（未做产物校验）";
  }
  return "失败（reason=" + (compile.reason ?? compile.error ?? "unknown") + "）";
}

/** 编译失败的一行可执行原因（stderr；按 compile.reason/validated 给出下一步动作）。 */
function compileFailureMessage(compile) {
  const reason = compile && typeof compile === "object" ? String(compile.reason ?? "") : "";
  if (!compile || reason === "host-compile-unavailable" || (compile && compile.attempted === false)) {
    return "编译失败：编译模块不可用（qianxing/host 缺失或分支未合并），先确认分支并重试";
  }
  if (reason === "host-not-found") {
    return "编译失败：未找到 xgenshin-ts 宿主，先设置 QIANXING_HOST 或 --host <宿主目录>";
  }
  if (reason === "host-not-built") {
    return "编译失败：宿主未构建，先 cd <xgenshin-ts> && npm ci && npm run build";
  }
  if (reason === "config-missing") {
    return "编译失败：host-project 缺少 gsts 配置，重新 forge qianxing build 生成工程";
  }
  if (reason === "timeout") {
    return "编译失败：宿主编译超时，可在宿主目录用 gsts.compile.config.ts 手工复跑";
  }
  if (compile && compile.ok) {
    const validated = compile.validated;
    if (validated && validated.ok === false) {
      if (Number(validated.gia) === 0) {
        return "编译声称成功但 dist 下 0 个 .gia（假绿）：确认 src/ 入口产生节点图、宿主 outDir 配置，及工程内 node_modules/genshin-ts 链接";
      }
      const missing = Array.isArray(validated.missing) ? validated.missing : [];
      return "编译声称成功但预期产物缺失（假绿）：" + (missing.length > 0 ? missing.join(", ") : "manifest 显式期望未满足");
    }
    return "编译失败：无产物校验信号，先确认 qianxing/host validateArtifacts 可用";
  }
  return "编译失败：宿主命令返回非零退出码，检查 src/ TS 源码与 gsts.compile.config.ts";
}

export async function main(argv, io = {}) {
  // shapefit 子命令整体转发给 qianxing/shapefit/cli.mjs（参数含 --count/--modes 等，
  // 不经过 qianxing 的通用参数解析，避免未知选项报错）。退出码沿用 shapefit CLI：0/1/2/3。
  if (argv[0] === "shapefit" || argv[0] === "assets") {
    const writeErr = io.writeErr ?? ((text) => process.stderr.write(text));
    const sub = argv[0];
    try {
      const { main: subMain } = await import("./" + sub + "/cli.mjs");
      return await subMain(argv.slice(1), io);
    } catch (error) {
      writeErr("forge qianxing " + sub + ": " + (error?.message ?? error) + "\n");
      return error?.exitCode ?? 3;
    }
  }
  const json = Boolean(io.json);
  const out = io.out ?? ((text) => process.stdout.write(text.endsWith("\n") ? text : text + "\n"));
  const jsonOut = io.jsonOut ?? ((value) => process.stdout.write(JSON.stringify(value) + "\n"));
  const writeErr = io.writeErr ?? ((text) => process.stderr.write(text));
  const printable = (value) => {
    if (json) jsonOut(value);
    else out(typeof value === "string" ? value : JSON.stringify(value, null, 2));
  };

  let parsed;
  try {
    parsed = parseQianxingArgs(argv);
  } catch (error) {
    writeErr(`forge qianxing: ${error.message}\n`);
    return error.exitCode ?? 2;
  }
  if (parsed.help || parsed._.length === 0) {
    out(QIANXING_USAGE);
    return parsed._.length === 0 && !parsed.help ? 2 : 0;
  }

  const [subcommand, ...rest] = parsed._;
  try {
    if (subcommand === "host") {
      const action = rest[0];
      if (action && action !== "detect") {
        writeErr(`forge qianxing: 未知 host 子命令：${action}（支持 detect）\n`);
        return 2;
      }
      // 宿主根统一走解析器（--host → QIANXING_HOST_ROOT → QIANXING_HOST → qianxing.config.json → sources 记录值）；
      // 解析不到时退回 detectHost 自己的候选扫描（node_modules / 已知路径），保持旧行为。
      let hostOption = parsed.host;
      if (!hostOption) {
        try {
          const { resolveHostRoot } = await import("./adapters/host-tools.mjs");
          const resolved = resolveHostRoot({ projectRoot: process.cwd(), env: process.env });
          hostOption = resolved.root;
        } catch {
          hostOption = undefined;
        }
      }
      const result = await detectHost({ host: hostOption });
      if (json) jsonOut(result);
      else {
        const lines = [
          `宿主：${result.found ? "已找到" : "未找到"}`,
          `  路径：${result.root ?? "-"}`,
          `  commit/版本：${result.commit ?? result.version ?? "-"}`,
          `  已构建：${result.built ? "是" : "否（需在宿主仓库 npm ci && npm run build）"}`,
          `  命令面：${(result.commands ?? []).length} 个${result.commands?.length ? "（" + result.commands.slice(0, 8).join(", ") + (result.commands.length > 8 ? " …" : "") + "）" : ""}`,
        ];
        for (const warning of result.warnings ?? []) lines.push(`  ! ${warning}`);
        out(lines.join("\n"));
      }
      return result.found ? 0 : 1;
    }

    if (subcommand === "verify") {
      const source = rest[0] ?? ".";
      const { runVerify } = await import("./verify/cli.mjs");
      try {
        const result = runVerify({ source, outDir: parsed.out, audioRefs: parsed.assetRefs });
        if (json) jsonOut(result.checklist);
        else {
          const summary = result.checklist.summary;
          out("真机试玩清单：" + summary.items + " 项（面板 " + summary.panels + " / 控件 " + summary.controls + " / 按钮 " + summary.buttons + " / 文本 " + summary.textboxes + " / 素材 " + summary.assets + " / 音频 " + summary.audio + "）");
          if (result.checklist.textFitViolations.length > 0) out("阻断：文本框高度不足 " + result.checklist.textFitViolations.length + " 处（FN-001，先修蓝图）");
          out("写入：" + result.written.jsonPath + " · " + result.written.mdPath);
        }
        return 0;
      } catch (error) {
        writeErr("forge qianxing verify: " + (error && error.message ? error.message : error) + "\n");
        return 1;
      }
    }

    if (subcommand === "plan") {
      const gameDir = rest[0] ?? ".";
      const result = await validateGame(gameDir, { blueprint: parsed.blueprint, outDir: parsed.out });
      if (!result.blueprint) {
        for (const error of result.errors ?? []) writeErr(`forge qianxing plan: ${error}\n`);
        return 1;
      }
      const { planAssembly, summarizePlan } = await import("./plan.mjs");
      const outDir = outDirOf(gameDir, parsed.out);
      const host = result.blueprint.host?.root
        ? { root: result.blueprint.host.root, built: Boolean(result.blueprint.host.built), commit: result.blueprint.host.version ?? null }
        : null;
      const plan = planAssembly(result.blueprint, { outDir, host });
      if (parsed.write) {
        const { mkdirSync, writeFileSync } = await import("node:fs");
        const { join } = await import("node:path");
        mkdirSync(outDir, { recursive: true });
        const planPath = join(outDir, "plan.json");
        writeFileSync(planPath, JSON.stringify(plan, null, 2) + "\n");
        if (!json) out(`计划已写入：${planPath}`);
      }
      if (json) jsonOut(plan);
      else out(summarizePlan(plan));
      return plan.status === "blocked" ? 1 : 0;
    }

    if (subcommand === "apply") {
      const gameDir = rest[0] ?? ".";
      const outDir = outDirOf(gameDir, parsed.out);
      const { applyPlan, rollbackApply, summarizeApply, summarizeDryRun, summarizeRollback } = await import("./apply.mjs");
      if (parsed.rollback) {
        const result = await rollbackApply({ outDir, ts: parsed.rollback });
        if (json) jsonOut(result);
        else out(summarizeRollback(result));
        return result.ok ? 0 : 1;
      }
      const result = await validateGame(gameDir, { blueprint: parsed.blueprint, outDir: parsed.out });
      if (!result.blueprint) {
        for (const error of result.errors ?? []) writeErr("forge qianxing apply: " + error + "\n");
        return 1;
      }
      const { planAssembly } = await import("./plan.mjs");
      const host = result.blueprint.host?.root
        ? { root: result.blueprint.host.root, built: Boolean(result.blueprint.host.built), commit: result.blueprint.host.version ?? null }
        : null;
      const plan = planAssembly(result.blueprint, { outDir, host });
      const applied = await applyPlan({
        gameDir,
        blueprint: result.blueprint,
        plan,
        options: {
          outDir,
          host: parsed.host,
          hostBin: parsed.hostBin,
          hostProject: parsed.hostProject,
          hostConfig: parsed.hostConfig,
          gil: parsed.gil,
          stages: parsed.stage,
          resume: parsed.resume,
          ts: parsed.ts,
          checkGame: parsed.checkGame,
          dryRun: parsed.dryRun,
          timeoutMs: parsed.timeout ? Number(parsed.timeout) : undefined,
        },
      });
      if (json) jsonOut(applied);
      else out(applied.dryRun ? summarizeDryRun(applied) : summarizeApply(applied));
      return applied.ok ? 0 : 1;
    }

    if (subcommand === "scaffold") {
      const gameDir = rest[0];
      if (!gameDir) {
        writeErr("forge qianxing: scaffold 需要游戏目录\n");
        return 2;
      }
      const result = await scaffoldGame(gameDir, { write: parsed.write });
      if (json) jsonOut(result);
      else {
        const lines = [`适配 spec（${resolve(gameDir)}）`, ...summarizeSpec(result.spec)];
        if (result.specPath) lines.push(`已写入：${result.specPath}`);
        else lines.push("未落盘（加 --write 写入 qianxing/spec.json）");
        for (const warning of result.warnings ?? []) lines.push(`  ! ${warning}`);
        out(lines.join("\n"));
      }
      return 0;
    }

    if (subcommand === "build") {
      const gameDir = rest[0];
      if (!gameDir) {
        writeErr("forge qianxing: build 需要游戏目录\n");
        return 2;
      }
      const result = await buildGame(gameDir, {
        outDir: parsed.out,
        host: parsed.host,
        compile: parsed.compile,
        assetSelection: parsed.assets,
      });
      const report = result.report ?? {};
      // 只有显式 --compile 才按编译结果判定退出码；非 --compile 恒 0（不把没要求编译的调用变红）。
      const exitCode = parsed.compile ? compileExitCode(report.compile) : 0;
      report.exitCode = exitCode;
      if (json) jsonOut(report);
      else {
        const lines = [
          `千星工程包已生成：${result.outDir}`,
          `  产物：${result.files.length} 个`,
          `  宿主：${result.host?.found ? result.host.root + "（" + (result.host.built ? "已构建" : "未构建") + "）" : "未接入"}`,
          `  覆盖：${result.blueprint?.coverage?.score ?? "-"}`,
        ];
        if (parsed.compile) lines.push(`  编译：${compileStatusLabel(report.compile)}`);
        for (const file of result.files) lines.push(`  - ${file}`);
        for (const warning of result.warnings ?? []) lines.push(`  ! ${warning}`);
        if (exitCode !== 0) lines.push(`  退出码：${exitCode}（原因见 stderr）`);
        out(lines.join("\n"));
      }
      if (exitCode !== 0) writeErr(`forge qianxing build: ${compileFailureMessage(report.compile)}\n`);
      return exitCode;
    }

    if (subcommand === "validate") {
      const gameDir = rest[0] ?? ".";
      const result = await validateGame(gameDir, { blueprint: parsed.blueprint, outDir: parsed.out });
      if (json) jsonOut({ ok: result.ok, errors: result.errors, warnings: result.warnings, blueprintPath: result.blueprintPath });
      else {
        const lines = [`蓝图校验：${result.ok ? "通过" : "失败"}（${result.blueprintPath}）`];
        for (const error of result.errors) lines.push(`  ✗ ${error}`);
        for (const warning of result.warnings) lines.push(`  ! ${warning}`);
        out(lines.join("\n"));
      }
      return result.ok ? 0 : 1;
    }

    writeErr(`forge qianxing: 未知子命令：${subcommand}（forge qianxing --help 查看用法）\n`);
    return 2;
  } catch (error) {
    const exitCode = error?.exitCode ?? 1;
    if (json) jsonOut({ ok: false, error: error?.message ?? String(error), exitCode });
    else writeErr(`forge qianxing: ${error?.message ?? error}\n`);
    return exitCode;
  }
}

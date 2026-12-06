// qianxing/pipeline.mjs — 千星适配集成编排（Lead 拥有）
// scaffold → convert → host detect → generatePackage → blueprint/report/host-report 落盘
// 零运行时依赖；所有模块按需动态 import，缺失时给出结构化错误而不是崩溃。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const SPEC_REL = "qianxing/spec.json";
export const OUT_REL = "qianxing/out";

export function specPathOf(gameDir) {
  return join(resolve(gameDir), SPEC_REL);
}

export function outDirOf(gameDir, outDir) {
  return outDir ? resolve(outDir) : join(resolve(gameDir), OUT_REL);
}

function usageError(message, exitCode = 2) {
  return Object.assign(new Error(message), { exitCode });
}

async function requireModule(spec, label) {
  try {
    return await import(spec);
  } catch (error) {
    const err = usageError(`千星模块缺失：${label}（${spec}）— 请先完成对应工作流或确认分支已合并`, 3);
    err.cause = error;
    throw err;
  }
}

export function readSpec(gameDir) {
  const path = specPathOf(gameDir);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8"));
}

export async function scaffoldGame(gameDir, options = {}) {
  const dir = resolve(gameDir);
  if (!existsSync(dir)) throw usageError(`目录不存在：${dir}`, 2);
  const mod = await requireModule("./adapt/spec.mjs", "Q5 adapt/spec");
  if (options.write && typeof mod.scaffoldToFile === "function") {
    const result = await mod.scaffoldToFile(dir, options);
    return {
      spec: result?.spec ?? result,
      specPath: result?.specPath ?? specPathOf(dir),
      warnings: result?.warnings ?? [],
    };
  }
  const spec = await mod.scaffold(dir, options);
  return { spec, specPath: options.write ? specPathOf(dir) : null, warnings: spec?.todos ? [] : [] };
}

export async function detectHost(options = {}) {
  try {
    const { detectHost: detect } = await requireModule("./host/detect.mjs", "Q4 host/detect");
    return await detect({ root: options.host ?? options.root });
  } catch (error) {
    return {
      found: false,
      root: null,
      commit: null,
      version: null,
      built: false,
      commands: [],
      warnings: [error.message],
    };
  }
}

export async function buildGame(gameDir, options = {}) {
  const dir = resolve(gameDir);
  if (!existsSync(dir)) throw usageError(`目录不存在：${dir}`, 2);
  const warnings = [];
  const outDir = outDirOf(dir, options.outDir);

  let spec = readSpec(dir);
  if (!spec) {
    const scaffolded = await scaffoldGame(dir, options);
    spec = scaffolded.spec;
    warnings.push("未找到 qianxing/spec.json：使用 scaffold 推断结果（建议先 scaffold --write 并人工补全）");
    warnings.push(...(scaffolded.warnings ?? []));
  }

  const { convert } = await requireModule("./adapt/convert.mjs", "Q5 adapt/convert");
  const blueprint = await convert(spec, options);

  const host = await detectHost(options);
  if (host.found) {
    blueprint.host = {
      ...(blueprint.host ?? {}),
      toolchain: "xgenshin-ts",
      root: host.root,
      version: host.commit ?? host.version ?? null,
      built: Boolean(host.built),
      projectDir: blueprint.host?.projectDir ?? "host-project",
      // 命令面透传（generate 手册/CLI 规划可直接消费；additionalProperties 允许）
      commands: host.commands ?? [],
      commandsSource: host.commandsSource ?? null,
      clientControlsSupport: host.clientControlsSupport ?? null,
    };
    if (!host.built) warnings.push("xgenshin-ts 未构建（dist/src/cli/gsts.js 缺失）：只产工程源码/手册，跳过编译注入");
  } else {
    warnings.push("未找到 xgenshin-ts 宿主：只产工程源码/手册，跳过编译注入");
  }
  warnings.push(...(host.warnings ?? []));

  const { generatePackage } = await requireModule("./generate/index.mjs", "Q6 generate/index");
  mkdirSync(outDir, { recursive: true });
  const generated = await generatePackage(blueprint, outDir, {
    ...options,
    host,
    compile: Boolean(options.compile),
  });
  warnings.push(...(generated.warnings ?? []));

  const files = ["blueprint.json", ...(generated.files ?? [])];
  writeFileSync(join(outDir, "blueprint.json"), JSON.stringify(blueprint, null, 2) + "\n");

  if (host.found) {
    writeFileSync(join(outDir, "host-report.json"), JSON.stringify(host, null, 2) + "\n");
    files.push("host-report.json");
  }

  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    game: blueprint.game?.id ?? null,
    outDir,
    host: host.found
      ? { found: true, root: host.root, commit: host.commit ?? null, built: Boolean(host.built) }
      : { found: false },
    coverage: blueprint.coverage ?? null,
    warnings,
    files,
  };
  writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
  files.push("report.json");

  return { ok: true, outDir, blueprint, report, files, warnings, host };
}

export async function validateGame(gameDir, options = {}) {
  const outDir = outDirOf(gameDir, options.outDir);
  const blueprintPath = options.blueprint ? resolve(options.blueprint) : join(outDir, "blueprint.json");
  if (!existsSync(blueprintPath)) {
    return {
      ok: false,
      errors: [`缺少蓝图：${blueprintPath}（先运行 forge qianxing build）`],
      warnings: [],
      blueprintPath,
    };
  }
  let blueprint;
  try {
    blueprint = JSON.parse(readFileSync(blueprintPath, "utf8"));
  } catch (error) {
    return { ok: false, errors: [`蓝图不是合法 JSON：${error.message}`], warnings: [], blueprintPath };
  }
  const { validateBlueprint } = await requireModule("./blueprint/validate.mjs", "Q5 blueprint/validate");
  const result = await validateBlueprint(blueprint, options);
  const errors = Array.isArray(result?.errors) ? result.errors : [];
  const warnings = Array.isArray(result?.warnings) ? result.warnings : [];
  return { ok: errors.length === 0, errors, warnings, blueprintPath, blueprint };
}

// qianxing/generate/project.mjs — 千星宿主工程（xgenshin-ts）源码生成
//
// 职责边界：
// - 本模块只产 host-project/ 源码（gsts.config.ts + src/*.ts + 说明），不做 .gia 编解码/地图创建/注入；
// - 宿主接口对齐 qianxing/host（Q4）：
//     createProject(blueprint, outDir, options) → { projectDir, files, warnings }
//     compileProject(projectDir, options) → { ok, skipped, reason, artifacts, warnings }
// - 宿主可用时调用 createProject；宿主缺失/异常时用内置 fallback 产同构工程并记录 warnings；
// - opts.compile 为真且宿主 compileProject 可用时才编译，否则 warnings 记录跳过。
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { FENCE, asObject, asString, ensureArray, mdTable, sanitizeId } from "./util.mjs";
import { buildLogicPlan } from "./nodegraph.mjs";
import { compileLogic } from "./logic.mjs";

function listFilesRecursive(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  function walk(current) {
    for (const name of readdirSync(current).sort()) {
      if (name === "node_modules" || name === ".gsts") continue;
      const abs = join(current, name);
      let stat;
      try { stat = statSync(abs); } catch { continue; }
      if (stat.isDirectory()) walk(abs);
      else out.push(abs);
    }
  }
  walk(dir);
  return out;
}

async function loadHostModule() {
  const candidates = ["../host/xgenshin.mjs", "../host/index.mjs"];
  for (const candidate of candidates) {
    try {
      const mod = await import(new URL(candidate, import.meta.url).href);
      if (mod && (typeof mod.createProject === "function" || typeof mod.compileProject === "function")) {
        return { module: mod, path: candidate };
      }
    } catch {
      // 宿主未提供时走内置 fallback
    }
  }
  return null;
}

function injectConfig(blueprint) {
  const host = asObject(asObject(blueprint).host);
  const inject = asObject(host.inject);
  return {
    gameRegion: asString(inject.gameRegion, "China"),
    playerId: Number.isFinite(Number(inject.playerId)) ? Number(inject.playerId) : 0,
    mapId: Number.isFinite(Number(inject.mapId)) ? Number(inject.mapId) : 0,
    nodeGraphId: Number.isFinite(Number(inject.nodeGraphId)) ? Number(inject.nodeGraphId) : 0,
  };
}

function gstsConfigSource(blueprint) {
  const inject = injectConfig(blueprint);
  const lines = [];
  lines.push("// 由 GameForge qianxing 生成；宿主：xgenshin-ts（TheTouYu/genshin-ts）");
  lines.push("// 编译：node <host>/bin/gsts.mjs -c gsts.config.ts");
  lines.push("import type { GstsConfig } from \"genshin-ts/compiler/gsts_config\";");
  lines.push("");
  lines.push("const config: GstsConfig = {");
  lines.push("  compileRoot: \".\",");
  lines.push("  entries: [\"./src/game.ts\"],");
  lines.push("  outDir: \"./dist\",");
  lines.push("  inject: {");
  lines.push("    gameRegion: " + JSON.stringify(inject.gameRegion) + ",");
  lines.push("    playerId: " + inject.playerId + ",");
  lines.push("    mapId: " + inject.mapId + ",");
  lines.push("    nodeGraphId: " + inject.nodeGraphId + ",");
  lines.push("  },");
  lines.push("};");
  lines.push("");
  lines.push("export default config;");
  lines.push("");
  return lines.join("\n");
}

function tsVariableName(name) {
  const raw = asString(name);
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(raw)) return raw;
  return JSON.stringify(raw);
}

function tsValueForVariable(variable) {
  const type = asString(variable.type);
  const value = variable.value;
  const hasValue = value !== undefined && value !== null;
  if (type === "布尔的") return hasValue ? (value ? "true" : "false") : "false";
  if (type === "整数" || type === "实体" || type === "GUID") {
    const num = Number(value);
    return (hasValue && Number.isFinite(num) ? String(num) : "0") + "n";
  }
  if (type === "浮点数") {
    const num = Number(value);
    return hasValue && Number.isFinite(num) ? String(num) : "0";
  }
  if (type === "字符串") return JSON.stringify(hasValue ? String(value) : "");
  if (type === "三维向量") {
    const vec = asObject(value);
    const x = Number(vec.x);
    const y = Number(vec.y);
    const z = Number(vec.z);
    return "{ x: " + (Number.isFinite(x) ? x : 0) + ", y: " + (Number.isFinite(y) ? y : 0) + ", z: " + (Number.isFinite(z) ? z : 0) + " }";
  }
  return "undefined as unknown";
}

function graphTsId(graph, index, blueprint) {
  if (Number.isFinite(graph.numericId) && graph.numericId > 0) return graph.numericId;
  const base = injectConfig(blueprint).nodeGraphId;
  return base > 0 ? base + index : 1073741825 + index;
}

export function renderGameTs(blueprint, logicPlan, ctx, compiledLogic) {
  const plan = logicPlan || buildLogicPlan(blueprint);
  const logic = compiledLogic || compileLogic(blueprint, ctx);
  const lines = [];
  lines.push("// ==========================================================================");
  lines.push("// 千星服务端节点图（事件处理链）— 由 GameForge qianxing 生成（qianxing/generate/project.mjs）");
  lines.push("// 宿主：xgenshin-ts（g.server 链式 API）；节点图编译/注入由宿主承担。");
  lines.push("// 图逻辑规格：nodegraph/*.dsl.md；映射表：host-project/logic-mapping.md");
  lines.push("// ==========================================================================");
  lines.push("import { g } from \"genshin-ts/runtime/core\";");
  // 运行时节点用到的枚举（技能槽位/原槽位处理）按需补 import；没有就不加，保持产物最小
  const enumImports = ensureArray(logic.imports).filter((name) => typeof name === "string" && name.trim() !== "");
  if (enumImports.length > 0) {
    lines.push("import { " + enumImports.join(", ") + " } from \"genshin-ts/definitions/enum\";");
  }
  // 已注册信号：.onSignal(Signal.x) 才能拿到 evt.params（字符串形式 evt.params 为 undefined）
  const usedSignals = ensureArray(logic.signals).filter((name) => typeof name === "string" && name.trim() !== "");
  if (usedSignals.length > 0) {
    lines.push("import { Signal } from \"./resources/signals.js\";");
  }
  lines.push("");
  const serverGraphs = ensureArray(plan.graphs).filter((graph) => graph.side === "server");
  const clientGraphs = ensureArray(plan.graphs).filter((graph) => graph.side !== "server");
  const symbols = [];
  serverGraphs.forEach((graph, index) => {
    const id = graphTsId(graph, index, blueprint);
    const planIndex = ensureArray(plan.graphs).indexOf(graph);
    const graphKey = asString(graph.id) || "graph-" + (planIndex + 1);
    const compiled = logic.byGraph.get(graphKey);
    const variables = ensureArray(graph.variables).map((variable) => {
      const name = tsVariableName(variable.name);
      const value = tsValueForVariable(variable);
      if (value.includes("undefined as unknown") && ctx) {
        ctx.warn("服务端图 " + graph.id + " 的变量 " + variable.name + " 类型 " + variable.type + " 无法映射到 TS 字面量，已置 undefined");
      }
      return name + ": " + value;
    });
    lines.push("// 图：" + graph.name + "（" + graph.kind + "）— 挂载：" + graph.mount);
    lines.push("// 规格：" + graph.dslFile + "（节点 " + graph.nodeCount + " / 连线 " + graph.connectionCount + "）");
    if (compiled && compiled.errors.length > 0) {
      // 关键：不能生成空 g.server。宿主 ir_to_gia 要求每个 node_graph 至少 1 个节点，
      // 一张空图会让**整个工程**编译失败（实测 IR document must have at least one node）。
      lines.push("// [KNOWLEDGE_GAP] 图 " + graph.id + " 未生成（编译错误 " + compiled.errors.length + " 条；空图会让宿主 IR 校验失败）");
      for (const error of compiled.errors) {
        lines.push("// [KNOWLEDGE_GAP] " + error.message + "（节点 " + (error.nodeKey || "-") + " / " + (error.identifier || "-") + "）");
      }
      lines.push("");
      return;
    }
    lines.push("export const " + graph.tsSymbol + " = g.server({");
    lines.push("  id: " + id + ",");
    lines.push("  variables: { " + variables.join(", ") + " },");
    if (compiled && compiled.code.length > 0) {
      lines.push("})");
      for (const line of compiled.code) lines.push(line);
      lines[lines.length - 1] = lines[lines.length - 1] + ";";
    } else {
      lines.push("});");
      if (!compiled) lines.push("// [KNOWLEDGE_GAP] 未找到图编译结果：" + graph.id);
    }
    lines.push("");
    symbols.push(graph.tsSymbol);
  });
  if (clientGraphs.length > 0) {
    lines.push("// --------------------------------------------------------------------------");
    lines.push("// 客户端节点图（不生成 g.server handler：由宿主/编辑器侧处理；客户端玩法优先用 lua/*.lua）");
    for (const graph of clientGraphs) {
      const planIndex = ensureArray(plan.graphs).indexOf(graph);
      const graphKey = asString(graph.id) || "graph-" + (planIndex + 1);
      const compiled = logic.byGraph.get(graphKey);
      if (compiled && compiled.code.length > 0) {
        for (const line of compiled.code) lines.push(line);
      } else {
        lines.push("// 客户端图执行通道未实现（M4 负责）：" + graph.id + "（" + graph.kind + "）");
      }
      lines.push("// - " + graph.id + "（" + graph.kind + "）— 挂载：" + graph.mount + "；规格：" + graph.dslFile);
    }
    lines.push("// --------------------------------------------------------------------------");
    lines.push("");
  }
  if (symbols.length === 0) lines.push("export default {};");
  else lines.push("export default " + symbols[0] + ";");
  lines.push("");
  return lines.join("\n");
}

function renderIndexTs() {
  return [
    "// 入口：由 qianxing/generate/project.mjs 生成（服务端节点图骨架）",
    "export * from \"./game.js\";",
    "",
  ].join("\n");
}

function renderLogicMapping(logicPlan) {
  const lines = [];
  lines.push("# 节点图 ↔ 宿主工程映射");
  lines.push("");
  lines.push("由 qianxing/generate/project.mjs 生成。");
  lines.push("");
  lines.push(mdTable(
    ["图", "类型", "端", "挂载", "DSL", "TS 符号"],
    logicPlan.graphs.map((graph) => [
      graph.id + "（" + graph.name + "）",
      graph.kind,
      graph.side,
      graph.mount,
      graph.dslFile,
      graph.side === "server" ? "src/game.ts → " + graph.tsSymbol : "编辑器/宿主侧",
    ])
  ));
  lines.push("");
  lines.push("## 后续动作");
  lines.push("");
  lines.push("1. 按各图 DSL 的执行流把节点逻辑改写为 g.server(...).on(...) 处理函数。");
  lines.push("2. 需要地图创建/节点图注入时走宿主：node <host>/bin/gsts.mjs -c gsts.config.ts（去掉 --noinject 才会写回）。");
  lines.push("3. .gia/.gil 编解码、地图创建、assets:* CLI 一律由宿主承担，本工程不重复实现。");
  lines.push("");
  return lines.join("\n");
}

function renderProjectReadme(blueprint, options) {
  const blue = asObject(blueprint);
  const lines = [];
  lines.push("# 千星宿主工程（xgenshin-ts）");
  lines.push("");
  lines.push("由 GameForge qianxing 生成。服务端逻辑/节点图/地图编译注入交给宿主工具链。");
  lines.push("");
  lines.push("## 游戏");
  lines.push("");
  lines.push("- id：" + asString(asObject(blue.game).id));
  lines.push("- 名称：" + asString(asObject(blue.game).name));
  lines.push("- 编辑器版本：" + asString(asObject(blue.target).editorVersion, "-"));
  lines.push("");
  lines.push("## 前置（一次性）");
  lines.push("");
  lines.push(FENCE + "bash");
  lines.push("cd <xgenshin-ts 仓库>");
  lines.push("npm ci");
  lines.push("npm run build");
  lines.push(FENCE);
  lines.push("");
  lines.push("## 编译（只校验不注入）");
  lines.push("");
  lines.push(FENCE + "bash");
  lines.push("node <host>/bin/gsts.mjs -c host-project/gsts.config.ts --noinject");
  lines.push(FENCE);
  lines.push("");
  lines.push("## 编译并注入地图（写回 .gil，宿主会备份）");
  lines.push("");
  lines.push(FENCE + "bash");
  lines.push("node <host>/bin/gsts.mjs -c host-project/gsts.config.ts");
  lines.push(FENCE);
  lines.push("");
  lines.push("## 产物");
  lines.push("");
  lines.push("- gsts.config.ts：工程配置（inject.mapId 等由蓝图 host.inject 生成，需按实际地图改）");
  lines.push("- src/game.ts：服务端节点图骨架（每个 server 图一个 g.server 导出）");
  lines.push("- src/index.ts：入口聚合");
  lines.push("- logic-plan.json：节点图中间契约（generate/project.mjs 生成）");
  lines.push("- logic-mapping.md：节点图 ↔ TS 符号映射");
  lines.push("");
  lines.push("## 说明");
  lines.push("");
  lines.push("- 客户端控件树与客户端 Lua 不在本工程：见 ../client-ui/controls.json 与 ../lua/*.lua。");
  lines.push("- 客户端控件容器/Lua 脚本的宿主 CLI 命令面见 ../client-ui/host-commands.json 与 ../client-ui/script-commands.json。");
  if (options && options.hostUsed) lines.push("- 本工程由 qianxing/host（Q4）createProject 生成，并追加 GameForge 服务端骨架。");
  else lines.push("- 宿主 qianxing/host 不可用：本工程由内置 fallback 生成（结构同构，编译需宿主就绪后重跑生成）。");
  lines.push("");
  return lines.join("\n");
}

function writeFallbackProject(blueprint, ctx) {
  const files = [];
  files.push(ctx.write("host-project/gsts.config.ts", gstsConfigSource(blueprint)));
  files.push(ctx.write("host-project/src/index.ts", renderIndexTs()));
  return files;
}

export async function generateProject(blueprint, outDir, ctx, logicPlan) {
  const warnings = [];
  const plan = logicPlan || buildLogicPlan(blueprint);
  const projectDir = join(outDir, "host-project");
  const host = await loadHostModule();
  let hostUsed = false;
  let hostWarnings = [];
  const files = [];
  if (host && typeof host.module.createProject === "function") {
    try {
      const created = await host.module.createProject(blueprint, outDir, {});
      hostUsed = true;
      hostWarnings = ensureArray(created && created.warnings).map(String);
      if (created && created.projectDir) {
        for (const abs of listFilesRecursive(created.projectDir)) {
          const rel = relative(outDir, abs).replace(/\\/g, "/");
          if (!files.includes(rel)) files.push(rel);
        }
      }
    } catch (error) {
      warnings.push("qianxing/host createProject 调用失败，已回退内置工程生成：" + String(error && error.message ? error.message : error));
    }
  }
  if (!hostUsed) files.push(...writeFallbackProject(blueprint, ctx));
  const logic = compileLogic(blueprint, ctx);
  for (const error of logic.errors) {
    const message = "节点图逻辑未编译（KNOWLEDGE_GAP）：图 " + error.graphId + " 节点 " + (error.nodeKey || "-") + "（" + (error.identifier || "-") + "）：" + error.message;
    if (!warnings.includes(message)) warnings.push(message);
    ctx.warn(message);
  }
  const gameTs = renderGameTs(blueprint, plan, ctx, logic);
  files.push(ctx.write("host-project/src/game.ts", gameTs));
  files.push(ctx.write("host-project/src/index.ts", renderIndexTs()));
  files.push(ctx.writeJson("host-project/logic-plan.json", plan));
  files.push(ctx.write("host-project/logic-mapping.md", renderLogicMapping(plan)));
  files.push(ctx.write("host-project/README.md", renderProjectReadme(blueprint, { hostUsed })));
  if (!hostUsed && !existsSync(join(projectDir, "gsts.config.ts"))) {
    files.push(ctx.write("host-project/gsts.config.ts", gstsConfigSource(blueprint)));
  }
  for (const file of files) {
    if (!ctx.writer.files.includes(file)) ctx.writer.files.push(file);
  }
  for (const warning of hostWarnings) ctx.warn(warning);

  let compile = null;
  if (ctx.options && ctx.options.compile) {
    if (!host || typeof host.module.compileProject !== "function") {
      warnings.push("opts.compile=true 但宿主 qianxing/host compileProject 不可用：跳过编译（已产出工程源码）");
      compile = { attempted: false, ok: false, skipped: true, reason: "host-compile-unavailable" };
    } else {
      try {
        const compiled = await host.module.compileProject(projectDir, { host: ctx.options.host });
        compile = {
          attempted: true,
          ok: Boolean(compiled && compiled.ok),
          skipped: Boolean(compiled && compiled.skipped),
          reason: compiled && compiled.reason ? String(compiled.reason) : null,
          artifacts: ensureArray(compiled && compiled.artifacts).length,
        };
        for (const warning of ensureArray(compiled && compiled.warnings)) ctx.warn("宿主编译：" + String(warning));
        if (!compile.ok) warnings.push("宿主编译未成功（reason=" + (compile.reason || "unknown") + "）：保留工程源码，按 README 在宿主仓库执行");
      } catch (error) {
        compile = { attempted: true, ok: false, skipped: false, reason: "exception", error: String(error && error.message ? error.message : error) };
        warnings.push("宿主编译异常：" + compile.error);
      }
    }
    if (host && typeof host.module.validateArtifacts === "function") {
      try {
        const validated = host.module.validateArtifacts(projectDir);
        const validatedArtifacts = ensureArray(validated && validated.artifacts).map(String);
        // gia 计数是「假绿」判据：编译 exit 0 但 0 个 .gia 时 compile.ok=true / validated.ok=false，
        // CLI 据此给退出码 1 并输出可执行原因（产物契约 T-20261207-07）。
        compile = {
          ...compile,
          validated: {
            ok: Boolean(validated && validated.ok),
            artifacts: validatedArtifacts.length,
            gia: validatedArtifacts.filter((file) => file.endsWith(".gia")).length,
            expected: ensureArray(validated && validated.expected).map(String),
            missing: ensureArray(validated && validated.missing).map(String),
          },
        };
      } catch {
        // 产物校验失败不阻断生成
      }
    }
  }
  ctx.models.project = { hostUsed, hostModule: host ? host.path : null, projectDir, compile, files };
  return { files, warnings, projectDir, hostUsed, hostModule: host ? host.path : null, compile, logicPlan: plan };
}

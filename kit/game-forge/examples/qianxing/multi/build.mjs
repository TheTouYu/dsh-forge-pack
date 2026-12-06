#!/usr/bin/env node
// examples/qianxing/multi/build.mjs — 多图协作挂载示例（仿足球 v5：logic/input/render/hud + 客户端技能图）
// 只做 validate + plan（零写盘）；--write 落 plan.json 到 out/。
// 用法：node examples/qianxing/multi/build.mjs [--write]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { validateBlueprint } = await import("../../../qianxing/blueprint/validate.mjs");
const { planAssembly, summarizePlan } = await import("../../../qianxing/plan.mjs");

const HERE = dirname(fileURLToPath(import.meta.url));
const blueprintPath = join(HERE, "blueprint.json");
const write = process.argv.includes("--write");

const blueprint = JSON.parse(readFileSync(blueprintPath, "utf8"));
const validation = validateBlueprint(blueprint);
console.log("蓝图校验：" + (validation.ok ? "通过" : "失败"));
for (const error of validation.errors) console.log("  ✗ " + error);
for (const warning of validation.warnings) console.log("  ! " + warning);

const plan = planAssembly(blueprint, { outDir: resolve(HERE, "out") });
console.log("");
console.log(summarizePlan(plan));
console.log("");
console.log("挂载点（" + plan.mounts.length + "）：");
for (const mount of plan.mounts) {
  console.log("  · " + mount.graphRef + "（" + mount.graphName + "）→ " + mount.layer + " " + mount.targetId + "（" + mount.role + "）");
}
const deferred = plan.steps.filter((step) => step.stage === "mount" && !step.supported);
if (deferred.length > 0) {
  console.log("");
  console.log("非实体挂载（登记不执行）：");
  for (const step of deferred) console.log("  · " + step.id + " — " + step.reason);
}

if (write) {
  const outDir = resolve(HERE, "out");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "plan.json"), JSON.stringify(plan, null, 2) + "\n");
  console.log("");
  console.log("已写入：" + join(outDir, "plan.json"));
}
process.exitCode = validation.ok && plan.status !== "blocked" ? 0 : 1;

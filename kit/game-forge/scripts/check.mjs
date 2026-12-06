#!/usr/bin/env node
// GameForge 仓库自检：文档链接、技能结构、示例 import、资产清单、npm scripts。
// 零依赖，不用构建。CI 或提交前跑：npm run check
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
const warnings = [];
let checkedLinks = 0;

function fail(message) {
  errors.push(message);
}

function warn(message) {
  warnings.push(message);
}

function read(relPath) {
  return readFileSync(join(ROOT, relPath), "utf8");
}

function requireFile(relPath, label) {
  if (!existsSync(join(ROOT, relPath))) fail("缺少文件 " + relPath + (label ? "（" + label + "）" : ""));
}

function walkMarkdown(dir, output) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return output;
  for (const name of readdirSync(abs)) {
    if (name === "node_modules" || name === ".git") continue;
    const rel = dir + "/" + name;
    const stats = statSync(join(ROOT, rel));
    if (stats.isDirectory()) walkMarkdown(rel, output);
    else if (/\.md$/i.test(name)) output.push(rel);
  }
  return output;
}

// 1. 必备文件
const required = [
  "README.md",
  "package.json",
  "docs/CONTRACT.md",
  "docs/ARCHITECTURE.md",
  "docs/CONTENT_GUIDE.md",
  "docs/ITERATION.md",
  "docs/ROADMAP.md",
  "docs/CONTRIBUTING.md",
  "docs/LAB_OS.md",
  "docs/SESSION_LIFECYCLE.md",
  "docs/TEAM_LEAD.md",
  "docs/QIANXING.md",
  "qianxing/README.md",
  "contracts/qianxing-blueprint.schema.json",
  "AGENTS.md",
  "HANDOFF.md",
  "scripts/serve.mjs",
  "scripts/check.mjs",
  "scripts/install-skill.sh",
  "skill/game-forge/SKILL.md",
  "skill/game-forge/references/engine-api.md",
  "skill/game-forge/references/add-content.md",
  "skill/game-forge/references/asset-guide.md",
  "skill/game-forge/references/iterate.md",
  "skill/game-forge/references/deploy.md",
  "examples/mini/index.html",
  "examples/mini/main.js",
  "examples/mini/scene.js",
  "examples/mini/snapshot.mjs",
  "templates/game/docs/EXPERIENCE-ACCEPTANCE.md",
  "templates/game/docs/PLAYER-FEEDBACK.md",
  "templates/game/tools/snapshot-check.mjs",
  "templates/game/tools/feedback-report.mjs",
  "assets/dist/atlas.json",
];
for (const file of required) requireFile(file);

// 2. package.json scripts（只做存在性检查，不改 package.json）
try {
  const pkg = JSON.parse(read("package.json"));
  const needed = ["test", "assets", "assets:check", "serve", "check", "snapshot:mini", "skill:install"];
  for (const name of needed) {
    if (!pkg.scripts || !pkg.scripts[name]) fail("package.json scripts 缺少 \"" + name + "\"");
  }
  if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
    fail("package.json 不允许运行时 dependencies（零依赖约束），发现 " + Object.keys(pkg.dependencies).join(", "));
  }
} catch (error) {
  fail("package.json 不是合法 JSON：" + error.message);
}

// 3. 技能结构：frontmatter + references 完整且都被 SKILL.md 引用
const SKILL = "skill/game-forge/SKILL.md";
if (existsSync(join(ROOT, SKILL))) {
  const text = read(SKILL);
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!match) {
    fail(SKILL + " 缺少 YAML frontmatter（--- ... ---）");
  } else {
    const front = match[1];
    for (const key of ["name", "description", "whenToUse"]) {
      if (!new RegExp("^" + key + ":", "m").test(front)) fail(SKILL + " frontmatter 缺少 " + key + ":");
    }
    const nameMatch = front.match(/^name:\s*(.+)$/m);
    if (!nameMatch || nameMatch[1].trim() !== "game-forge") fail(SKILL + " frontmatter 的 name 必须是 game-forge");
    const descMatch = front.match(/^description:\s*(.+)$/m);
    if (!descMatch || descMatch[1].trim().length < 60) {
      warn(SKILL + " description 偏短（建议 >= 60 字符，含用户会说的中文意图词）");
    }
  }
  const refs = [
    "engine-api.md",
    "add-content.md",
    "asset-guide.md",
    "iterate.md",
    "deploy.md",
    "session-lifecycle.md",
    "team-lead.md",
    "lab-os.md",
  ];
  for (const ref of refs) {
    const rel = "skill/game-forge/references/" + ref;
    if (!existsSync(join(ROOT, rel))) fail("缺少技能参考文件 " + rel);
    else if (text.indexOf("references/" + ref) === -1) warn(SKILL + " 没有链接 references/" + ref);
  }
  // 技能里声称的入口脚本必须真实存在
  const claimed = ["scripts/serve.mjs", "scripts/install-skill.sh", "examples/mini/snapshot.mjs", "docs/CONTRACT.md",
    "docs/LAB_OS.md", "docs/SESSION_LIFECYCLE.md", "docs/TEAM_LEAD.md",
    "references/session-lifecycle.md", "references/team-lead.md", "references/lab-os.md"];
  for (const file of claimed) {
    if (text.indexOf(file) === -1) warn(SKILL + " 没有提到 " + file + "（新 Agent 会找不到）");
  }
}

// 3.6 千星知识库：JSON 可解析 + schemaVersion + 关键字段（缺失/损坏即失败）
const QIANXING_KNOWLEDGE = [
  ["capabilities.json", (d) => Array.isArray(d.entries) && d.entries.length >= 200 && d.modes],
  ["limits.json", (d) => Array.isArray(d.rules) && d.rules.length >= 100],
  ["nodes.json", (d) => Array.isArray(d.nodes) && d.nodes.length >= 500 && Array.isArray(d.enums)],
  ["client-api.json", (d) => Array.isArray(d.controls) && d.controls.length >= 11 && Array.isArray(d.lifecycle)],
  ["ui-controls.json", (d) => Array.isArray(d.clientControls) && d.clientControls.length === 11],
  ["lua-recipes.json", (d) => Array.isArray(d.recipes) && d.recipes.length >= 10],
  ["host-capabilities.json", (d) => Array.isArray(d.clientControls) && d.clientControls.length === 11 && Array.isArray(d.designGaps)],
];
for (const [name, predicate] of QIANXING_KNOWLEDGE) {
  const rel = "qianxing/knowledge/" + name;
  if (!existsSync(join(ROOT, rel))) { fail("缺少千星知识库 " + rel); continue; }
  let data;
  try { data = JSON.parse(read(rel)); } catch (error) { fail("千星知识库 " + rel + " 不是合法 JSON：" + error.message); continue; }
  if (!data.schemaVersion) fail("千星知识库 " + rel + " 缺 schemaVersion");
  if (!predicate(data)) fail("千星知识库 " + rel + " 关键字段不完整");
}
if (!existsSync(join(ROOT, "docs/QIANXING.md"))) fail("缺少 docs/QIANXING.md");

// 3.5 Lab OS 文档：行数上限、关键命令、命令白名单（以 docs/LAB_OS.md §5 为准）
const skillText = existsSync(join(ROOT, SKILL)) ? read(SKILL) : "";
if (skillText) {
  const lines = skillText.replace(/\n$/, "").split("\n").length;
  if (lines > 200) fail(SKILL + " 超过 200 行（当前 " + lines + "），渐进披露请下沉到 references/");
}
const NEW_REFS = ["session-lifecycle.md", "team-lead.md", "lab-os.md"];
for (const ref of NEW_REFS) {
  const rel = "skill/game-forge/references/" + ref;
  if (!existsSync(join(ROOT, rel))) continue;
  const lines = read(rel).replace(/\n$/, "").split("\n").length;
  if (lines > 150) fail(rel + " 超过 150 行（当前 " + lines + "），参考文件请保持紧凑");
}

const labFiles = [
  SKILL,
  "docs/SESSION_LIFECYCLE.md",
  "docs/TEAM_LEAD.md",
  "skill/game-forge/references/session-lifecycle.md",
  "skill/game-forge/references/team-lead.md",
  "skill/game-forge/references/lab-os.md",
];
const ALLOWED_FORGE = new Set([
  "npm run forge", // 通用转发形态（如 npm run forge -- <子命令>）
  "npm run forge:status",
  "npm run forge:handoff",
  "npm run forge:retro",
  "npm run forge -- status",
  "npm run forge -- handoff",
  "npm run forge -- retro",
  "npm run forge -- task",
  "npm run forge -- feedback",
  "npm run forge:feedback",
  "npm run forge -- check",
  "npm run forge -- lab",
]);
const forgeCommand = /npm run forge(?::[a-z]+)?(?: -- [a-z]+)?/g;
let forgeCommands = 0;
for (const relFile of labFiles) {
  if (!existsSync(join(ROOT, relFile))) continue;
  const content = read(relFile);
  let match;
  while ((match = forgeCommand.exec(content)) !== null) {
    forgeCommands += 1;
    if (!ALLOWED_FORGE.has(match[0])) {
      fail(relFile + " 出现未知 Lab OS 命令「" + match[0] + "」，以 docs/LAB_OS.md §5 为准");
    }
  }
}
const requiredMentions = [
  ["skill/game-forge/references/session-lifecycle.md", ["npm run forge:status", "npm run forge:handoff"]],
  ["docs/SESSION_LIFECYCLE.md", ["npm run forge:status", "npm run forge:handoff"]],
  ["docs/TEAM_LEAD.md", ["npm run forge -- task pack", "npm run forge -- task new"]],
  ["skill/game-forge/references/lab-os.md", ["npm run forge -- check", "npm run forge:retro"]],
];
for (const [relFile, needles] of requiredMentions) {
  if (!existsSync(join(ROOT, relFile))) continue;
  const content = read(relFile);
  for (const needle of needles) {
    if (content.indexOf(needle) === -1) warn(relFile + " 缺少关键命令说明：" + needle);
  }
}

// 4. 所有 Markdown 的相对链接都能落到真实文件
const markdownFiles = ["README.md"];
for (const dir of ["docs", "skill", "examples"]) walkMarkdown(dir, markdownFiles);
const linkPattern = /\[[^\]]*\]\(([^)]+)\)/g;
for (const relFile of markdownFiles) {
  const text = read(relFile);
  const baseDir = dirname(join(ROOT, relFile));
  let match;
  while ((match = linkPattern.exec(text)) !== null) {
    let target = match[1].trim();
    if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1);
    if (/^(https?:|mailto:|tel:|#|data:)/i.test(target)) continue;
    const clean = target.split("#")[0].split("?")[0];
    if (!clean) continue;
    checkedLinks += 1;
    const abs = resolve(baseDir, clean);
    const rel = relative(ROOT, abs).split("\\").join("/");
    if (rel.startsWith("..")) {
      fail(relFile + " 链接到了仓库外：" + target);
    } else if (!existsSync(abs)) {
      fail(relFile + " 链接失效：" + target + "（" + rel + "）");
    }
  }
}

// 5. 示例的 import 路径都能解析
const exampleFiles = ["examples/mini/main.js", "examples/mini/scene.js", "examples/mini/snapshot.mjs"];
for (const relFile of exampleFiles) {
  if (!existsSync(join(ROOT, relFile))) continue;
  const text = read(relFile);
  const importPattern = /from\s+["']([^"']+)["']/g;
  let match;
  while ((match = importPattern.exec(text)) !== null) {
    const spec = match[1];
    if (spec.startsWith("node:") || spec.startsWith(".")) continue;
    if (spec === "gameforge" || spec === "@napi-rs/canvas") continue;
    fail(relFile + " import 了未知模块 " + spec);
  }
}

// 6. 资产清单至少覆盖契约里的关键键
try {
  const manifest = JSON.parse(read("assets/dist/atlas.json"));
  const frames = ["hero_idle_0", "hero_run_0", "slime_0", "gem_s", "spark_0", "icon_kill", "tile_floor_0"];
  const audio = ["shoot", "pickup", "hurt", "levelup"];
  for (const name of frames) if (!manifest.frames || !manifest.frames[name]) fail("atlas.json 缺少帧 " + name);
  for (const name of audio) if (!manifest.audio || !manifest.audio[name]) fail("atlas.json 缺少音效 " + name);
  if (!manifest.images || !manifest.images.bg) warn("atlas.json 没有 bg 背景图（示例会退回纯色背景）");
} catch (error) {
  fail("assets/dist/atlas.json 读取失败：" + error.message);
}

// 7. 报告
if (warnings.length > 0) {
  console.log("[check] 警告 " + warnings.length + " 条：");
  for (const message of warnings) console.log("  ! " + message);
}
if (errors.length > 0) {
  console.log("[check] 失败 " + errors.length + " 条：");
  for (const message of errors) console.log("  x " + message);
  process.exit(1);
}
console.log(
  "[check] OK — 文件齐全，技能结构正确，" + checkedLinks + " 条相对链接全部可解析，Lab OS 文档 (命令 " + forgeCommands + " 处) / 行数 / package.json / 示例 / 资产清单正常。"
);

// qianxing/adapt/spec.mjs — GameForge 游戏 → 千星适配 spec（推断 + TODO，可人工编辑）
//
// 读取约定（文档化假设）：
//   - 内容模块位于 <game>/src/content/{heroes,chapters,growth,story,enemies,weapons,items,achievements}*.js
//   - 内容模块是「纯数据」ESM：允许 export const HEROES = [...]; 不允许在模块顶层执行玩法代码。
//   - 动态 import 失败时回退静态解析（只取 id/key/name，降级并在 warnings/todos 标注）。
// 不执行游戏玩法代码、不修改被测游戏仓库；只写 <game>/qianxing/spec.json。

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { CONTRACT_VERSION } from "../blueprint/constants.mjs";
import { GF_PX_PER_METER, KNOWLEDGE_DIR_REL, REPO_ROOT, SPEC_REL, SPEC_VERSION } from "./map.mjs";

const MAX_SOURCE_BYTES = 256 * 1024;
const MAX_SOURCE_FILES = 250;
const SCAN_DIRS = ["src", "tools"];
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "qianxing", "coverage", ".cache"]);

// 内容模块候选（按顺序尝试；文件名匹配 <name>.js / <name>.*.js）
const CONTENT_SOURCES = [
  {
    key: "heroes",
    names: ["heroes", "roster"],
    exports: ["HEROES", "HERO", "heroes"],
    required: true,
    normalize: (value, file) => normalizeEntryList(value, file, { kind: "hero" }),
  },
  {
    key: "chapters",
    names: ["chapters", "levels", "stages"],
    exports: ["CHAPTERS", "LEVELS", "chapters"],
    required: true,
    extraExports: [{ name: "BOSSES", target: "bosses" }],
    normalize: (value, file) => normalizeEntryList(value, file, { kind: "chapter" }),
  },
  {
    key: "bosses",
    names: ["bosses"],
    exports: ["BOSSES", "bosses"],
    required: false,
    normalize: (value, file) => normalizeEntryList(value, file, { kind: "boss" }),
  },
  {
    key: "growth",
    names: ["growth", "progression"],
    exports: ["GROWTH", "growth"],
    required: true,
    normalize: normalizeGrowth,
  },
  {
    key: "story",
    names: ["story", "narrative", "cutscenes"],
    exports: ["story", "STORY", "SCENES", "NARRATIVE"],
    required: true,
    normalize: normalizeStory,
  },
  {
    key: "enemies",
    names: ["enemies", "mobs"],
    exports: ["ENEMIES", "enemies"],
    required: false,
    extraExports: [{ name: "BOSSES", target: "bosses" }],
    normalize: (value, file) => normalizeEntryList(value, file, { kind: "enemy" }),
  },
  {
    key: "weapons",
    names: ["weapons", "arms"],
    exports: ["WEAPONS", "weapons"],
    required: false,
    normalize: (value, file) => normalizeEntryList(value, file, { kind: "weapon" }),
  },
  {
    key: "items",
    names: ["items", "collectibles"],
    exports: ["ITEMS", "COLLECTIBLES", "items"],
    required: false,
    normalize: (value, file) => normalizeEntryList(value, file, { kind: "item" }),
  },
  {
    key: "achievements",
    names: ["achievements", "trophies"],
    exports: ["ACHIEVEMENTS", "TROPHIES", "achievements"],
    required: false,
    normalize: (value, file) => normalizeEntryList(value, file, { kind: "achievement" }),
  },
];

const HUD_ORDER = ["hpBar", "bossBar", "score", "wave", "skills", "weapon", "inventory", "toast", "dialog", "transition", "result", "cursor"];

const TEXT_KEYWORDS = {
  hud: ["hud", "HUD", "drawHud", "血条", "分数", "计分", "界面", "waveText", "scoreText"],
  save: ["save", "存档", "localStorage", "persist"],
  telemetry: ["telemetry", "遥测", "analytics", "trackEvent", "track("],
  difficulty: ["difficulty", "难度", "calibrat", "balance"],
  collect: ["collect", "收集", "pickup", "inventory", "背包", "loot"],
};

// ---------- 基础工具 ----------

function toPosix(path) {
  return String(path).split("\\").join("/");
}

function relPath(base, path) {
  return toPosix(relative(base, path)) || ".";
}

export function slug(value) {
  const text = String(value == null ? "" : value).trim().toLowerCase();
  const ascii = text.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (ascii) return ascii;
  return text.replace(/[^0-9a-zA-Z\u4e00-\u9fa5]+/g, "-").replace(/^-+|-+$/g, "") || "x";
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

function finiteNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

// 把任意导出数据裁剪为 JSON 安全值（丢弃函数/undefined/NaN）；保持对象键顺序
export function safeJson(value, depth = 8) {
  if (value === null) return null;
  const type = typeof value;
  if (type === "string" || type === "boolean") return value;
  if (type === "number") return Number.isFinite(value) ? value : null;
  if (type === "bigint") return Number(value);
  if (type === "function" || type === "symbol" || type === "undefined") return undefined;
  if (depth <= 0) return null;
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      const safe = safeJson(item, depth - 1);
      if (safe !== undefined) out.push(safe);
    }
    return out;
  }
  if (type === "object") {
    const out = {};
    for (const key of Object.keys(value)) {
      const safe = safeJson(value[key], depth - 1);
      if (safe !== undefined) out[key] = safe;
    }
    return out;
  }
  return undefined;
}

function compact(object) {
  const out = {};
  for (const [key, value] of Object.entries(object)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

// 容器型导出（数组 / id 映射对象 / {list} / {scenes}）→ 条目数组
function listOf(value, innerKeys = []) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    for (const key of innerKeys) {
      if (Array.isArray(value[key])) return value[key];
    }
    const entries = Object.keys(value).map((key) => [key, value[key]]);
    const objects = entries.filter(([, item]) => item && typeof item === "object");
    if (objects.length === entries.length && objects.length > 0) {
      return objects.map(([key, item]) => {
        if (item.id || item.key || item.name) return item;
        return { ...item, key };
      });
    }
  }
  return [];
}

function normalizeEntryList(value, file, options) {
  const kind = options.kind;
  const innerKeys = kind === "chapter" ? ["chapters", "levels", "list"] : ["list", "items", "entries"];
  return listOf(value, innerKeys)
    .map((raw, index) => normalizeEntry(raw, file, kind, index))
    .filter((entry) => entry && entry.id);
}

function normalizeEntry(raw, file, kind, index) {
  if (!raw || typeof raw !== "object") return null;
  const data = safeJson(raw, 8) || {};
  const id = firstString(
    kind === "chapter" ? raw.key : undefined,
    raw.id,
    raw.key,
    raw.slug,
    raw.name,
    "item_" + (index + 1),
  );
  if (!id) return null;
  const name = firstString(raw.name, raw.title, raw.label, id);
  const entry = compact({ ...data, id: String(id), name });
  entry.sourceFile = file;
  return entry;
}

function normalizeGrowth(value, file) {
  const data = safeJson(value, 8);
  if (!data || typeof data !== "object") return null;
  const dimensionsSource = Array.isArray(data) ? data : data.dimensions;
  const dimensions = (Array.isArray(dimensionsSource) ? dimensionsSource : [])
    .map((raw, index) => normalizeEntry(raw, file, "growth", index))
    .filter(Boolean);
  const unlock = Array.isArray(data.unlock) ? safeJson(data.unlock, 6) : [];
  return {
    schemaVersion: finiteNumber(data.schemaVersion) ?? 1,
    dimensions,
    unlock,
    sourceFile: file,
  };
}

function normalizeStory(value, file) {
  const data = safeJson(value, 10);
  if (!data) return null;
  if (Array.isArray(data)) {
    return { id: slug(basename(file, ".js")), title: basename(file, ".js"), scenes: data, sourceFile: file };
  }
  if (typeof data !== "object") return null;
  const scenesSource = Array.isArray(data.scenes) ? data.scenes : (Array.isArray(data) ? data : []);
  const scenes = scenesSource
    .map((raw, index) => normalizeEntry(raw, file, "story", index))
    .filter(Boolean);
  return compact({
    schemaVersion: finiteNumber(data.schemaVersion),
    id: firstString(data.id, slug(basename(file, ".js"))),
    title: firstString(data.title, data.name),
    chapter: finiteNumber(data.chapter) ?? data.chapter,
    scenes,
    sourceFile: file,
  });
}

// ---------- 模块发现 / 导入 ----------

function listContentFiles(contentDir) {
  try {
    return readdirSync(contentDir)
      .filter((file) => file.endsWith(".js") && !file.endsWith(".d.js"))
      .sort();
  } catch {
    return [];
  }
}

function candidateFilesFor(files, names) {
  const candidates = [];
  for (const name of names) {
    for (const file of files) {
      const base = file.slice(0, -3);
      if (base === name || base.startsWith(name + ".")) candidates.push(file);
    }
  }
  return [...new Set(candidates)];
}

function resolveExport(mod, exportNames) {
  for (const name of exportNames) {
    if (mod && mod[name] !== undefined) return { value: mod[name], exportName: name, viaDefault: false };
  }
  if (mod && mod.default !== undefined) return { value: mod.default, exportName: "default", viaDefault: true };
  return null;
}

async function importModule(filePath) {
  try {
    const mod = await import(pathToFileURL(filePath).href);
    return { mod, error: null };
  } catch (error) {
    return { mod: null, error };
  }
}

// 静态回退：只抽取 id/key/name（ESM 不可用时的降级路径）
function staticParseEntries(filePath, kind) {
  let text = "";
  try {
    text = readFileSync(filePath, "utf8");
  } catch {
    return [];
  }
  const ids = [];
  const idRe = /(?:^|[\s{,])(?:id|key|slug)\s*:\s*['"]([^'"]+)['"]/g;
  let match = idRe.exec(text);
  while (match) {
    if (!ids.includes(match[1])) ids.push(match[1]);
    match = idRe.exec(text);
  }
  const seen = new Set();
  return ids
    .filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .map((id) => ({ id, name: id, staticParse: true, sourceFile: toPosix(basename(filePath)), kind }));
}

async function collectContent(gameDir) {
  const contentDir = join(gameDir, "src", "content");
  const files = existsSync(contentDir) ? listContentFiles(contentDir) : [];
  const modules = {};
  const warnings = [];
  const errors = [];
  const fileStats = [];

  for (const source of CONTENT_SOURCES) {
    const candidates = candidateFilesFor(files, source.names);
    if (candidates.length === 0) {
      if (!(source.key in modules)) modules[source.key] = null;
      continue;
    }
    const chosen = candidates[0];
    if (candidates.length > 1) {
      warnings.push("内容来源 " + source.key + " 有多个候选文件（" + candidates.join(", ") + "），取 " + chosen + "（其余忽略）");
    }
    const filePath = join(contentDir, chosen);
    let bytes = 0;
    try {
      bytes = statSync(filePath).size;
    } catch {
      bytes = 0;
    }
    const result = { path: "src/content/" + chosen, file: chosen, bytes };
    if (!source.required) {
      // 可选来源按需尝试一次 import；仍失败则跳过（不产生噪音 todo）
    }
    const imported = await importModule(filePath);
    let resolved = null;
    if (imported.mod) {
      resolved = resolveExport(imported.mod, source.exports);
    }
    if (resolved) {
      modules[source.key] = { value: resolved.value, file: result.path, exportName: resolved.exportName };
      result.status = "esm";
      result.exports = [resolved.exportName];
      if (source.extraExports) {
        for (const extra of source.extraExports) {
          if (imported.mod[extra.name] !== undefined) {
            modules[extra.target] = { value: imported.mod[extra.name], file: result.path, exportName: extra.name };
            result.exports.push(extra.name);
          }
        }
      }
    } else if (imported.error) {
      errors.push({ source: source.key, file: result.path, message: String(imported.error.message || imported.error) });
      const fallback = staticParseEntries(filePath, source.key);
      if (fallback.length > 0) {
        modules[source.key] = { value: fallback, file: result.path, exportName: "static", static: true };
        result.status = "static";
        result.exports = [];
        warnings.push(
          "内容模块 ESM 导入失败，已回退静态解析：" + result.path + "（" + String(imported.error.message || imported.error) + "）",
        );
      } else {
        modules[source.key] = null;
        result.status = "failed";
      }
    } else {
      modules[source.key] = null;
      result.status = "no-export";
      warnings.push("内容模块未找到期望导出（" + source.exports.join("/") + "）：" + result.path);
    }
    fileStats.push(result);
  }

  return { contentDir, files, modules, warnings, errors, fileStats };
}

// ---------- 源码扫描（HUD/存档/遥测/难度推断） ----------

function walkSourceFiles(gameDir) {
  const collected = [];
  const stack = SCAN_DIRS.map((dir) => ({ abs: join(gameDir, dir), depth: 0, rel: dir }));
  while (stack.length > 0 && collected.length < MAX_SOURCE_FILES) {
    const item = stack.shift();
    if (!existsSync(item.abs)) continue;
    let entries = [];
    try {
      entries = readdirSync(item.abs, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const abs = join(item.abs, entry.name);
      const rel = item.rel + "/" + entry.name;
      if (entry.isDirectory()) {
        if (item.depth >= 3 || SKIP_DIRS.has(entry.name)) continue;
        stack.push({ abs, depth: item.depth + 1, rel });
        continue;
      }
      if (!/\.(js|mjs)$/.test(entry.name)) continue;
      let size = 0;
      try {
        size = statSync(abs).size;
      } catch {
        continue;
      }
      if (size > MAX_SOURCE_BYTES) continue;
      collected.push({ abs, rel, size });
      if (collected.length >= MAX_SOURCE_FILES) break;
    }
  }
  collected.sort((a, b) => a.rel.localeCompare(b.rel));
  return collected;
}

function scanGameSources(gameDir) {
  const files = walkSourceFiles(gameDir);
  const texts = new Map();
  for (const file of files) {
    try {
      texts.set(file.rel, readFileSync(file.abs, "utf8"));
    } catch {
      // 忽略读失败（只影响推断置信度）
    }
  }
  const matches = {};
  for (const [key, keywords] of Object.entries(TEXT_KEYWORDS)) {
    const hits = [];
    for (const [rel, text] of texts) {
      if (keywords.some((keyword) => text.includes(keyword))) hits.push(rel);
    }
    matches[key] = hits.sort();
  }
  let view = null;
  const configCandidates = ["src/config.js", "src/config.mjs", "src/main.js"];
  for (const rel of configCandidates) {
    const text = texts.get(rel);
    if (!text) continue;
    const match = text.match(/VIEW\s*=\s*\{[^}]*?width\s*:\s*(\d+)[^}]*?height\s*:\s*(\d+)/s);
    if (match) {
      view = { width: Number(match[1]), height: Number(match[2]), source: rel };
      break;
    }
  }
  return { files, matches, view };
}

function toolEvidence(gameDir) {
  const rels = ["tools/telemetry-analyze.mjs", "tools/calibrate.mjs"];
  const found = {};
  for (const rel of rels) {
    if (existsSync(join(gameDir, rel))) found[rel] = true;
  }
  return found;
}

// ---------- HUD 推断 ----------

function inferHud(concepts, scan) {
  const elements = new Set();
  const reasons = {};
  const add = (element, reason) => {
    if (!elements.has(element)) {
      elements.add(element);
      reasons[element] = reason;
    }
  };
  if (concepts.heroes.length > 0) {
    add("hpBar", "英雄有生命值属性");
    add("skills", "英雄有技能列表");
  }
  if (concepts.weapons.length > 0) add("weapon", "存在武器/基础攻击数据");
  if (concepts.chapters.length > 0) {
    add("wave", "章节含波次数据");
    add("score", "章节含击杀/计分玩法");
  }
  if (concepts.bosses.length > 0 || concepts.chapters.some((chapter) => chapter.boss)) add("bossBar", "章节含 Boss");
  if (concepts.growth && Array.isArray(concepts.growth.dimensions) && concepts.growth.dimensions.length > 0) add("toast", "成长维度含局内构筑");
  if (concepts.story && Array.isArray(concepts.story.scenes) && concepts.story.scenes.length > 0) add("dialog", "剧情场次需要对白界面");
  if (concepts.items.length > 0 || scan.matches.collect.length > 0) add("inventory", "存在收集物/背包线索");
  if (scan.matches.hud.length > 0) {
    add("score", "源码含 HUD 绘制线索");
    add("hpBar", "源码含 HUD 绘制线索");
  }
  const elementList = [...elements].sort((a, b) => HUD_ORDER.indexOf(a) - HUD_ORDER.indexOf(b));
  const panels = [];
  if (elementList.length > 0) {
    const confidence = scan.matches.hud.length > 0 && elementList.length >= 3 ? "high" : "medium";
    panels.push({
      id: "hud_main",
      name: "战斗 HUD",
      surface: "layout",
      elements: elementList,
      confidence,
      reasons,
    });
  }
  if (concepts.chapters.length > 0) {
    panels.push({
      id: "hud_result",
      name: "关卡结算界面",
      surface: "layout",
      elements: ["result"],
      confidence: "high",
      reasons: { result: "章节需要结算页" },
    });
  }
  return {
    panels,
    scan: {
      hud: scan.matches.hud,
      collect: scan.matches.collect,
      view: scan.view,
      sourceFiles: scan.files.length,
    },
    assumptions: scan.view
      ? []
      : ["未从 src/config.js 读到 VIEW 画布尺寸：白盒地形使用 16:9 兜底（见 adapt/map.mjs DEFAULT_ARENA_PX）"],
  };
}

// ---------- 主流程 ----------

export function detectGameKind(gameDir) {
  const posix = toPosix(resolve(gameDir));
  if (posix.includes("/templates/")) return "template";
  if (posix.includes("/examples/")) return "demo";
  return "game";
}

function readGameIdentity(gameDir) {
  let pkg = null;
  const pkgPath = join(gameDir, "package.json");
  if (existsSync(pkgPath)) {
    try {
      pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    } catch {
      pkg = null;
    }
  }
  let readmeTitle;
  const readmePath = join(gameDir, "README.md");
  if (existsSync(readmePath)) {
    try {
      const text = readFileSync(readmePath, "utf8");
      const heading = text.match(/^#\s+(.+)$/m);
      if (heading) readmeTitle = heading[1].split(" · ")[0].trim();
    } catch {
      readmeTitle = undefined;
    }
  }
  const id = slug(firstString(pkg && pkg.name, basename(resolve(gameDir))));
  const name = firstString(readmeTitle, pkg && pkg.description, id);
  return { id, name, package: pkg };
}

function readDocSnapshot(gameDir) {
  const sourcesPath = join(REPO_ROOT, KNOWLEDGE_DIR_REL, "sources.json");
  let local = null;
  if (existsSync(sourcesPath)) {
    try {
      local = JSON.parse(readFileSync(sourcesPath, "utf8"));
    } catch {
      local = null;
    }
  }
  const snapshot = compact({
    mirrorSha: local && local.corpusSnapshot && local.corpusSnapshot.commit,
    officialVersion: local && local.official && local.official.editorVersion,
  });
  return snapshot;
}

function mergeEntryLists(primary, secondary) {
  const seen = new Set();
  const out = [];
  for (const item of [...primary, ...secondary]) {
    if (!item || !item.id) continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function enemyIdsFromChapters(chapters) {
  const ids = new Set();
  for (const chapter of chapters) {
    for (const key of ["enemies", "enemyPool"]) {
      const list = chapter[key];
      if (!Array.isArray(list)) continue;
      for (const id of list) if (typeof id === "string" && id) ids.add(id);
    }
    if (typeof chapter.elite === "string" && chapter.elite) ids.add(chapter.elite);
  }
  return [...ids].sort();
}

function storyFromChapters(chapters) {
  const scenes = [];
  for (const chapter of chapters) {
    const narrative = chapter.narrative && typeof chapter.narrative === "object"
      ? chapter.narrative
      : {
        intro: chapter.intro,
        beats: chapter.beats,
        bossConfrontation: chapter.bossConfrontation,
        outro: chapter.outro,
      };
    if (!narrative || typeof narrative !== "object") continue;
    const beats = [];
    const pushLines = (value) => {
      const lines = Array.isArray(value) ? value : (typeof value === "string" ? [value] : []);
      for (const line of lines) {
        if (typeof line === "string" && line.trim()) beats.push({ type: "text", text: line });
      }
    };
    pushLines(narrative.intro);
    for (const line of Array.isArray(narrative.beats) ? narrative.beats : []) pushLines(line);
    if (typeof narrative.bossConfrontation === "string" && narrative.bossConfrontation.trim()) {
      beats.push({ type: "text", text: narrative.bossConfrontation });
    }
    pushLines(narrative.outro);
    if (beats.length === 0) continue;
    scenes.push({
      id: String(chapter.id) + "_narrative",
      name: (chapter.name || chapter.title || chapter.id) + " · 章节叙事",
      bgm: chapter.bgm,
      beats,
      inferredFrom: "chapters.narrative",
    });
  }
  if (scenes.length === 0) return null;
  return {
    id: "inferred_chapters",
    title: "章节叙事（推断）",
    scenes,
    inferredFrom: "chapters.narrative",
    sourceFile: "src/content/chapters",
  };
}

function asArrayLength(value) {
  return Array.isArray(value) ? value.length : 0;
}

function weaponsFromHeroes(heroes) {
  const out = [];
  const seen = new Set();
  for (const hero of heroes) {
    const weapon = hero.weapon;
    if (!weapon) continue;
    const name = typeof weapon === "string" ? weapon : firstString(weapon.name);
    if (!name) continue;
    const id = (typeof weapon === "object" && firstString(weapon.id)) || hero.id + "_weapon";
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(compact({
      ...(typeof weapon === "object" ? safeJson(weapon, 5) : {}),
      id,
      name,
      inferredFrom: "hero.weapon",
      sourceFile: hero.sourceFile,
    }));
  }
  return out;
}

function buildTodos(context) {
  const todos = [];
  const push = (feature, reason, suggestion, doc) => {
    todos.push(compact({ id: "todo_" + slug(feature), feature, reason, suggestion, doc }));
  };
  for (const source of CONTENT_SOURCES) {
    if (!source.required) continue;
    const found = context.content.fileStats.find((file) => context.sourceOfFile(file) === source.key);
    if (!found && !context.concepts[source.key]) {
      push(
        "content." + source.key,
        "未找到内容模块 src/content/" + source.names[0] + "*.js",
        "按 docs/CONTENT-SCHEMA.md 补充数据后重新 scaffold，或手工编辑 qianxing/spec.json 的 concepts." + source.key,
      );
    }
  }
  for (const error of context.content.errors) {
    push(
      "content." + error.source + ".esm",
      "内容模块 ESM 导入失败：" + error.message,
      "把内容模块改为纯数据导出（不要在模块顶层执行玩法代码），或检查语法错误。当前使用静态解析降级结果。",
    );
  }
  if (context.concepts.heroes.length === 0) {
    push("heroes", "没有推断出英雄", "在 concepts.heroes 手工补充英雄/角色数据", "mh3ecor1x5cm");
  }
  if (context.concepts.chapters.length === 0) {
    push("chapters", "没有推断出章节", "在 concepts.chapters 手工补充关卡数据", "mh3pgiraqkiu");
  }
  if (context.hud.panels.length === 0) {
    push("hud", "没有推断出 HUD", "在 concepts.hud.panels 手工声明界面元素（hpBar/score/skills 等）", "mhtakr07vej4");
  }
  if (context.concepts.telemetry.detected) {
    push("telemetry", "GF 遥测管线在千星无对应上报 API（平台缺口）", "保留构建期静态校验；局内统计改落局内存档/排行榜后导出分析", "mho2rt9ir6ay");
  }
  if (context.concepts.difficulty.detected) {
    push("difficulty", "千星无运行时动态难度 API（平台缺口）", "难度用关卡数值/单位状态静态配置；构建期做难度校准", "mhd7nxrfa8im");
  }
  if (context.concepts.telemetry.detected || context.concepts.difficulty.detected) {
    // 缺口已在 coverage 记录，无需重复 TODO 之外的噪音
  }
  if (!context.scan.view && context.concepts.chapters.every((chapter) => !Number.isFinite(Number(chapter.length)))) {
    push("arena.size", "未读到画布尺寸且章节无 length 字段", "在 spec.concepts.chapters[].length 或 src/config.js VIEW 提供竞技场尺寸；否则白盒地形用 16:9 兜底");
  }
  if (context.kind === "template") {
    push("template.data", "当前是 templates/game 模板工程，内容是 .example.js 示例数据", "复制为真实游戏内容模块（heroes.js/chapters.js/growth.js/story.js）后重新 scaffold");
  }
  return todos;
}

function sourceOfFile(file) {
  const name = file.path.slice("src/content/".length).replace(/\.js$/, "");
  for (const source of CONTENT_SOURCES) {
    if (source.names.some((candidate) => name === candidate || name.startsWith(candidate + "."))) return source.key;
  }
  return null;
}

export async function scaffold(gameDir, options = {}) {
  const dir = resolve(gameDir);
  if (!existsSync(dir)) {
    const error = new Error("游戏目录不存在：" + dir);
    error.code = "QX_GAME_DIR_MISSING";
    throw error;
  }
  const kind = detectGameKind(dir);
  const identity = readGameIdentity(dir);
  const content = await collectContent(dir);

  const moduleValue = (key) => (content.modules[key] ? content.modules[key].value : null);
  const normalize = (key) => {
    const found = content.modules[key];
    if (!found) return null;
    const source = CONTENT_SOURCES.find((item) => item.key === key);
    try {
      return source.normalize(found.value, found.file);
    } catch (error) {
      return null;
    }
  };

  const heroes = normalize("heroes") || [];
  const chapters = normalize("chapters") || [];
  const bossesFromFile = normalize("bosses") || [];
  const bossesFromChapters = normalize("chapters") ? [] : [];
  const growth = normalize("growth");
  let story = normalize("story");
  let storyInferred = false;
  if (!story || asArrayLength(story.scenes) === 0) {
    const synthesized = storyFromChapters(chapters);
    if (synthesized) {
      story = synthesized;
      storyInferred = true;
    }
  }
  const enemiesFromFile = normalize("enemies") || [];
  const weaponsFromFile = normalize("weapons") || [];
  const items = normalize("items") || [];
  const achievements = normalize("achievements") || [];

  // 章节文件的额外导出（BOSSES）在 collectContent 里合并到 modules.bosses；这里再合并去重
  const bossRefs = chapters.map((chapter) => chapter.boss).filter((id) => typeof id === "string" && id);
  const bossPlaceholders = bossRefs
    .filter((id) => !bossesFromFile.some((boss) => boss.id === id))
    .map((id) => ({ id, name: id, inferredFrom: "chapter", sourceFile: "src/content/chapters" }));
  const bosses = mergeEntryLists(bossesFromFile, bossPlaceholders);

  // 敌人：显式数据优先，章节引用补占位
  const referencedEnemyIds = enemyIdsFromChapters(chapters);
  const enemyPlaceholders = referencedEnemyIds
    .filter((id) => !enemiesFromFile.some((enemy) => enemy.id === id))
    .map((id) => ({ id, name: id, inferredFrom: "chapter", sourceFile: "src/content/chapters" }));
  const enemies = mergeEntryLists(enemiesFromFile, enemyPlaceholders);

  // 武器：显式数据优先，英雄内联 weapon 补
  const weapons = mergeEntryLists(weaponsFromFile, weaponsFromHeroes(heroes));

  const scan = scanGameSources(dir);
  const tools = toolEvidence(dir);
  const concepts = {
    heroes,
    enemies,
    weapons,
    bosses,
    chapters,
    growth,
    story,
    items,
    achievements,
  };
  const hud = inferHud(concepts, scan);

  const telemetryDetected = Boolean(tools["tools/telemetry-analyze.mjs"]) || scan.matches.telemetry.length > 0;
  const difficultyDetected = Boolean(tools["tools/calibrate.mjs"]) || scan.matches.difficulty.length > 0;
  const saveDetected = scan.matches.save.length > 0;
  const collectDetected = items.length > 0 || scan.matches.collect.length > 0;

  const conceptsPlus = {
    ...concepts,
    hud,
    hudPanels: hud.panels,
    collect: {
      detected: collectDetected,
      evidence: scan.matches.collect,
      items,
    },
    save: {
      detected: saveDetected,
      evidence: scan.matches.save,
      storage: scan.matches.save.some((rel) => true) ? "localStorage/自定义变量" : "unknown",
    },
    telemetry: {
      detected: telemetryDetected,
      evidence: mergeEntryLists(
        scan.matches.telemetry.map((rel) => ({ id: rel })),
        Object.keys(tools).filter((rel) => rel.includes("telemetry")).map((rel) => ({ id: rel })),
      ).map((item) => item.id),
      note: telemetryDetected ? "平台缺口：千星无自定义遥测上报 API（见 coverage.unsupported）" : "",
    },
    difficulty: {
      detected: difficultyDetected,
      evidence: mergeEntryLists(
        scan.matches.difficulty.map((rel) => ({ id: rel })),
        Object.keys(tools).filter((rel) => rel.includes("calibrate")).map((rel) => ({ id: rel })),
      ).map((item) => item.id),
      note: difficultyDetected ? "平台缺口：千星无动态难度 API（见 coverage.unsupported）" : "",
    },
  };

  const warnings = content.warnings.slice();
  if (kind === "template") {
    warnings.push("目标是模板工程（templates/game）：内容来自 .example.js 示例数据，用于演示推断；真实游戏请替换内容模块。");
  }
  if (content.contentDir && !existsSync(content.contentDir)) {
    warnings.push("未找到 src/content 目录：" + join(dir, "src", "content"));
  }
  // 静态降级警告已在 content.warnings 内
  if (hud.assumptions.length > 0) warnings.push(...hud.assumptions);

  const inferred = {
    heroes: heroes.map((hero) => hero.id),
    enemies: enemies.map((enemy) => enemy.id),
    weapons: weapons.map((weapon) => weapon.id),
    bosses: bosses.map((boss) => boss.id),
    chapters: chapters.map((chapter) => chapter.id),
    growthDimensions: growth ? growth.dimensions.map((dimension) => dimension.id) : [],
    storyScenes: story ? story.scenes.map((scene) => scene.id) : [],
    storySource: storyInferred ? "inferred:chapters.narrative" : (story ? "content:story" : "none"),
    hudPanels: hud.panels.map((panel) => panel.id),
    items: items.map((item) => item.id),
    achievements: achievements.map((achievement) => achievement.id),
    collect: { detected: collectDetected },
    save: { detected: saveDetected },
    telemetry: { detected: telemetryDetected },
    difficulty: { detected: difficultyDetected },
  };

  const docSnapshot = readDocSnapshot(dir);
  const target = compact({
    platform: "qianxing",
    editorVersion: options.editorVersion || docSnapshot.officialVersion || "7.2（2026-11-04 更新）",
    mode: options.mode || "超限模式",
    players: Number.isFinite(Number(options.players)) ? Number(options.players) : 1,
    docSnapshot: Object.keys(docSnapshot).length > 0 ? docSnapshot : undefined,
  });

  const contentFiles = content.fileStats.map((file) => file.path);
  const spec = {
    specVersion: SPEC_VERSION,
    contract: "qianxing-blueprint/" + CONTRACT_VERSION,
    game: {
      id: identity.id,
      name: identity.name,
      description: firstString(identity.package && identity.package.description, "由 GameForge 游戏推断的千星适配 spec"),
      source: compact({
        dir: relPath(process.cwd(), dir) || ".",
        kind,
        contentFiles,
        specFile: SPEC_REL,
        method: "mixed",
      }),
    },
    target,
    concepts: conceptsPlus,
    inferred,
    todos: [],
    warnings,
    sourceStats: {
      dir: relPath(process.cwd(), dir) || ".",
      kind,
      contentDir: content.contentDir ? "src/content" : null,
      files: content.fileStats,
      contentFileCount: content.fileStats.length,
      sourceFilesScanned: scan.files.length,
      view: scan.view,
      arena: {
        pxPerMeter: GF_PX_PER_METER,
        defaultPx: hud.scan.view || null,
      },
      methods: {
        esm: content.fileStats.filter((file) => file.status === "esm").length,
        static: content.fileStats.filter((file) => file.status === "static").length,
        failed: content.fileStats.filter((file) => file.status === "failed").length,
      },
      counts: {
        heroes: heroes.length,
        enemies: enemies.length,
        weapons: weapons.length,
        bosses: bosses.length,
        chapters: chapters.length,
        growthDimensions: growth ? growth.dimensions.length : 0,
        storyScenes: story ? story.scenes.length : 0,
        items: items.length,
        achievements: achievements.length,
        hudPanels: hud.panels.length,
      },
    },
  };
  spec.content = spec.concepts; // 兼容：部分调用方习惯 spec.content.*
  spec.todos = buildTodos({
    content,
    concepts: conceptsPlus,
    hud,
    scan,
    kind,
    sourceOfFile,
  });

  if (options.host && typeof options.host === "object") {
    spec.host = safeJson(options.host, 5);
  }
  return spec;
}

export async function scaffoldToFile(gameDir, options = {}) {
  const dir = resolve(gameDir);
  const spec = await scaffold(dir, options);
  const specPath = join(dir, SPEC_REL);
  const warnings = spec.warnings.slice();
  let written = false;
  if (existsSync(specPath) && !options.force) {
    warnings.push("已存在 " + SPEC_REL + "：未覆盖（保留人工编辑；传 force:true 可覆盖）");
  } else {
    mkdirSync(dirname(specPath), { recursive: true });
    writeFileSync(specPath, JSON.stringify(spec, null, 2) + "\n");
    written = true;
  }
  warnings.push(...spec.todos.map((todo) => "TODO[" + todo.feature + "] " + todo.reason));
  return { specPath, spec, warnings, written };
}

export { CONTENT_SOURCES, HUD_ORDER };

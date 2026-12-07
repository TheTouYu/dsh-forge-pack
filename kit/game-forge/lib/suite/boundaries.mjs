#!/usr/bin/env node
// 套件边界门禁 —— 单仓三层 + 双剖面（canvas / qianxing）的依赖方向与平台词检查。
//
// 规则来源：suite.json（机器可读契约）+ docs/QIANXING-SUITE.md §2。
// 用法：node scripts/check-boundaries.mjs [--root <dir>] [--json] [--quiet]
// 退出码：0 无违规；1 有违规；2 配置/用法错误。
//
// 判定：
//   - core→core、同层 import：允许
//   - canvas/qianxing → core：允许（剖面只依赖 core）
//   - composition → 任意层：允许（组合入口是唯一双引层）
//   - core→canvas/qianxing、canvas↔qianxing：违规
//   - 跨剖面 import 未走对方 publicEntry：违规（composition 作为组合根允许深引）
//   - platformFree 层（core）出现平台词标识符：违规（allowlist 必须在 suite.json 写理由）
//   - 解析失败的相对 import、非字面量动态 import、未归属目标：warning（不 fail，但全部列出）
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { posix, relative, resolve, sep } from "node:path";

export const SUITE_FILE = "suite.json";
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", "shots", ".scratch", ".gsts"]);
// 仓库级 gitignored 运行期产物目录：里面是本地探针/复跑产物，不属于任何套件层，边界检查不应扫。
const SKIP_PATHS = new Set(["qianxing/out", "examples/tmp", ".qax", ".work"]);
const SOURCE_EXTENSIONS = [".js", ".mjs", ".cjs"];
const BACKTICK = String.fromCharCode(96);

function readText(root, rel) {
  try {
    return readFileSync(resolve(root, rel), "utf8");
  } catch {
    return null;
  }
}

export function readJson(root, rel) {
  const text = readText(root, rel);
  if (text === null) return { ok: false, missing: true, error: "缺少文件 " + rel };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, missing: false, error: rel + " 不是合法 JSON：" + error.message };
  }
}

export function toPosix(value) {
  return String(value).split(sep).join("/");
}

function lineOf(text, index) {
  let line = 1;
  let i = 0;
  while (i < index && i < text.length) {
    if (text[i] === "\n") line += 1;
    i += 1;
  }
  return line;
}

function walkSourceFiles(root) {
  const out = [];
  const walk = (rel) => {
    let entries;
    try {
      entries = readdirSync(resolve(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const childRel = rel === "" ? entry.name : rel + "/" + entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (SKIP_PATHS.has(childRel)) continue;
        walk(childRel);
      } else if (entry.isFile()) {
        for (const ext of SOURCE_EXTENSIONS) {
          if (entry.name.endsWith(ext)) {
            out.push(childRel);
            break;
          }
        }
      }
    }
  };
  walk("");
  return out;
}

// 剥注释（保留长度，字符串内容原样保留），用于 import 提取。
export function stripComments(source) {
  let out = "";
  let i = 0;
  const n = source.length;
  let quote = null;
  while (i < n) {
    const c = source[i];
    if (quote) {
      out += c;
      if (c === "\\" && i + 1 < n) {
        out += source[i + 1];
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === '"' || c === "'" || c === BACKTICK) {
      quote = c;
      out += c;
      i += 1;
      continue;
    }
    if (c === "/" && source[i + 1] === "/") {
      while (i < n && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (c === "/" && source[i + 1] === "*") {
      out += "  ";
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < n) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function stringSpans(clean) {
  const spans = [];
  let i = 0;
  const n = clean.length;
  while (i < n) {
    const c = clean[i];
    if (c === '"' || c === "'" || c === BACKTICK) {
      const quote = c;
      const start = i;
      i += 1;
      while (i < n) {
        const ch = clean[i];
        if (ch === "\\" && i + 1 < n) {
          i += 2;
          continue;
        }
        if (ch === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      spans.push([start, i]);
      continue;
    }
    i += 1;
  }
  return spans;
}

function inAnySpan(spans, index) {
  for (const span of spans) {
    if (index >= span[0] && index < span[1]) return true;
  }
  return false;
}

const IMPORT_PATTERNS = [
  { kind: "from", re: /\bfrom\s*["']([^"']+)["']/g },
  { kind: "import", re: /\bimport\s*["']([^"']+)["']/g },
  { kind: "dynamic", re: /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g },
  { kind: "require", re: /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g },
];

// 返回 [{ spec, index, kind }]；字符串字面量里写着的 import 语句不算（诊断文案/测试夹具常见）。
export function extractImports(source) {
  const clean = stripComments(source);
  const spans = stringSpans(clean);
  const found = [];
  for (const pattern of IMPORT_PATTERNS) {
    pattern.re.lastIndex = 0;
    let match;
    while ((match = pattern.re.exec(clean)) !== null) {
      if (inAnySpan(spans, match.index)) continue;
      found.push({ spec: match[1], index: match.index, kind: pattern.kind });
    }
  }
  return found;
}

// 无法静态解析的 import(表达式)：只报 warning，列出来；返回 [{ index }]
export function extractNonLiteralDynamic(source) {
  const clean = stripComments(source);
  const spans = stringSpans(clean);
  const found = [];
  const re = /\bimport\s*\(\s*/g;
  let match;
  while ((match = re.exec(clean)) !== null) {
    if (inAnySpan(spans, match.index)) continue;
    const next = clean[match.index + match[0].length];
    if (next === '"' || next === "'") continue;
    found.push({ index: match.index });
  }
  return found;
}

// 平台词扫描用：去字符串与注释（保留长度；正则字面量保守吞掉）。
const REGEX_PREFIX_CHARS = "=(:,![&|?{};+-*%^~<>";
const REGEX_PREFIX_WORDS = new Set(["return", "typeof", "case", "in", "of", "new", "delete", "void", "instanceof", "do", "else", "yield", "await"]);

function regexAllowedAt(source, index) {
  let j = index - 1;
  while (j >= 0 && /\s/.test(source[j])) j -= 1;
  if (j < 0) return true;
  const c = source[j];
  if (REGEX_PREFIX_CHARS.indexOf(c) !== -1) return true;
  if (/[A-Za-z0-9_$]/.test(c)) {
    let k = j;
    while (k >= 0 && /[A-Za-z0-9_$]/.test(source[k])) k -= 1;
    return REGEX_PREFIX_WORDS.has(source.slice(k + 1, j + 1));
  }
  return false;
}

export function stripStringsAndComments(source) {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    if (c === "/" && source[i + 1] === "/") {
      while (i < n && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (c === "/" && source[i + 1] === "*") {
      out += "  ";
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < n) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (c === '"' || c === "'" || c === BACKTICK) {
      const quote = c;
      out += " ";
      i += 1;
      while (i < n) {
        const ch = source[i];
        if (ch === "\\" && i + 1 < n) {
          out += "  ";
          i += 2;
          continue;
        }
        if (ch === quote) {
          out += " ";
          i += 1;
          break;
        }
        out += ch === "\n" ? "\n" : " ";
        i += 1;
      }
      continue;
    }
    if (c === "/" && regexAllowedAt(source, i)) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n) {
        const ch = source[j];
        if (ch === "\n") break;
        if (ch === "\\") {
          j += 2;
          continue;
        }
        if (ch === "[") inClass = true;
        else if (ch === "]") inClass = false;
        else if (ch === "/" && !inClass) {
          closed = true;
          j += 1;
          break;
        }
        j += 1;
      }
      if (closed) {
        while (j < n && /[a-z]/i.test(source[j])) j += 1;
        while (i < j) {
          out += " ";
          i += 1;
        }
        continue;
      }
    }
    out += c;
    i += 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// suite.json：结构校验 + 层归属（最长路径优先）
// ---------------------------------------------------------------------------

function matchPath(rel, entry) {
  if (entry.endsWith("/")) return rel === entry.slice(0, -1) || rel.startsWith(entry);
  return rel === entry;
}

function isExcluded(rel, exclude) {
  if (!Array.isArray(exclude)) return false;
  return exclude.some((entry) => typeof entry === "string" && matchPath(rel, entry));
}

export function resolveLayer(suite, rel) {
  const layers = (suite && suite.layers) || {};
  let best = null;
  let bestLength = -1;
  for (const [name, layer] of Object.entries(layers)) {
    if (!layer || !Array.isArray(layer.paths)) continue;
    if (isExcluded(rel, layer.exclude)) continue;
    for (const entry of layer.paths) {
      if (typeof entry !== "string" || !matchPath(rel, entry)) continue;
      if (entry.length > bestLength) {
        best = name;
        bestLength = entry.length;
      }
    }
  }
  return best;
}

function isCjk(text) {
  return /[\u3400-\u9fff]/.test(text);
}

function escapeRegExp(value) {
  const special = ".*+?^$()[]{}|" + String.fromCharCode(92);
  let out = "";
  for (const ch of String(value)) out += special.indexOf(ch) === -1 ? ch : String.fromCharCode(92) + ch;
  return out;
}

function dependencyCycle(suite) {
  const deps = suite.dependencies || {};
  const state = new Map();
  const stack = [];
  let cycle = null;
  const visit = (node) => {
    if (cycle) return;
    state.set(node, 1);
    stack.push(node);
    for (const dep of Array.isArray(deps[node]) ? deps[node] : []) {
      if (!suite.layers || !suite.layers[dep]) continue;
      if (state.get(dep) === 1) {
        cycle = stack.slice(stack.indexOf(dep)).concat(dep);
        return;
      }
      if (!state.has(dep)) visit(dep);
      if (cycle) return;
    }
    stack.pop();
    state.set(node, 2);
  };
  for (const name of Object.keys(deps)) {
    if (!state.has(name)) visit(name);
    if (cycle) break;
  }
  return cycle;
}

export function validateSuite(suite, root) {
  const errors = [];
  if (!suite || typeof suite !== "object" || Array.isArray(suite)) return ["suite.json 必须是 JSON 对象"];
  if (suite.schemaVersion !== 1) errors.push("suite.json schemaVersion 必须为 1（当前 " + suite.schemaVersion + "）");
  const layers = suite.layers;
  if (!layers || typeof layers !== "object" || Array.isArray(layers)) return errors.concat(["suite.json layers 必须是对象"]);
  const layerNames = Object.keys(layers);
  if (layerNames.length === 0) errors.push("suite.json layers 不能为空");
  const pathOwners = new Map();
  for (const name of layerNames) {
    const layer = layers[name];
    if (!layer || typeof layer !== "object" || Array.isArray(layer)) {
      errors.push("layers." + name + " 必须是对象");
      continue;
    }
    if (!Array.isArray(layer.paths) || layer.paths.length === 0) {
      errors.push("layers." + name + ".paths 必须是非空数组");
      continue;
    }
    for (const entry of layer.paths) {
      if (typeof entry !== "string" || entry.trim() === "") {
        errors.push("layers." + name + ".paths 只能包含非空字符串");
        continue;
      }
      if (!existsSync(resolve(root, entry))) errors.push("layers." + name + ".paths 路径不存在：" + entry);
      if (pathOwners.has(entry) && pathOwners.get(entry) !== name) {
        errors.push("路径 " + entry + " 同时被层 " + pathOwners.get(entry) + " 与 " + name + " 声明（层归属必须唯一）");
      } else {
        pathOwners.set(entry, name);
      }
    }
    if (layer.exclude != null && (!Array.isArray(layer.exclude) || layer.exclude.some((item) => typeof item !== "string"))) {
      errors.push("layers." + name + ".exclude 必须是字符串数组");
    }
    for (const key of ["platformFree", "profile", "enforce"]) {
      if (key in layer && typeof layer[key] !== "boolean") errors.push("layers." + name + "." + key + " 必须是布尔值");
    }
    if ("external" in layer && (!Array.isArray(layer.external) || layer.external.some((item) => typeof item !== "string"))) {
      errors.push("layers." + name + ".external 必须是字符串数组");
    }
    if ("publicEntry" in layer) {
      if (typeof layer.publicEntry !== "string" || layer.publicEntry === "") errors.push("layers." + name + ".publicEntry 必须是非空字符串");
      else if (!existsSync(resolve(root, layer.publicEntry))) errors.push("layers." + name + ".publicEntry 文件不存在：" + layer.publicEntry);
    }
    if (layer.platformFree === true && layer.enforce === false) errors.push("layers." + name + " 不能同时 platformFree:true 与 enforce:false");
  }
  const deps = suite.dependencies;
  if (!deps || typeof deps !== "object" || Array.isArray(deps)) {
    errors.push("suite.json dependencies 必须是对象");
  } else {
    for (const [name, list] of Object.entries(deps)) {
      if (!layers[name]) errors.push("dependencies." + name + " 引用了未知层");
      if (!Array.isArray(list) || list.some((item) => typeof item !== "string")) {
        errors.push("dependencies." + name + " 必须是字符串数组");
        continue;
      }
      for (const dep of list) {
        if (!layers[dep]) errors.push("dependencies." + name + " 引用了未知层：" + dep);
        if (dep === name) errors.push("dependencies." + name + " 不能包含自身（同层 import 默认允许）");
      }
    }
    const cycle = dependencyCycle(suite);
    if (cycle) errors.push("suite.json 依赖图存在环：" + cycle.join(" → "));
    for (const name of layerNames) {
      if (!(name in deps)) errors.push("dependencies." + name + " 缺失（每一层都要显式声明，用 [] 表示只允许同层）");
    }
  }
  if (suite.profiles != null) {
    if (typeof suite.profiles !== "object" || Array.isArray(suite.profiles)) {
      errors.push("suite.json profiles 必须是对象");
    } else {
      for (const [id, profile] of Object.entries(suite.profiles)) {
        if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
          errors.push("profiles." + id + " 必须是对象");
          continue;
        }
        if (!Array.isArray(profile.layers) || profile.layers.some((name) => !layers[name])) {
          errors.push("profiles." + id + ".layers 必须是已知层数组");
        }
        if ("entry" in profile && (typeof profile.entry !== "string" || !existsSync(resolve(root, profile.entry)))) {
          errors.push("profiles." + id + ".entry 文件不存在：" + profile.entry);
        }
        if ("commands" in profile && (!Array.isArray(profile.commands) || profile.commands.some((item) => typeof item !== "string"))) {
          errors.push("profiles." + id + ".commands 必须是字符串数组");
        }
      }
    }
  }
  if (suite.platformWords != null) {
    const platform = suite.platformWords;
    if (typeof platform !== "object" || Array.isArray(platform)) {
      errors.push("suite.json platformWords 必须是对象");
    } else {
      if (!Array.isArray(platform.appliesTo) || platform.appliesTo.some((name) => !layers[name])) {
        errors.push("platformWords.appliesTo 必须是已知层数组");
      }
      if (!Array.isArray(platform.words) || platform.words.length === 0 || platform.words.some((item) => typeof item !== "string")) {
        errors.push("platformWords.words 必须是非空字符串数组");
      }
      if (platform.allow != null) {
        if (!Array.isArray(platform.allow)) {
          errors.push("platformWords.allow 必须是数组");
        } else {
          for (const entry of platform.allow) {
            if (!entry || typeof entry.word !== "string" || typeof entry.reason !== "string" || entry.reason.trim() === "") {
              errors.push("platformWords.allow 每项必须含 word 与非空 reason");
              continue;
            }
            if (Array.isArray(platform.words) && platform.words.indexOf(entry.word) === -1) {
              errors.push("platformWords.allow 的 word 不在 platformWords.words 中：" + entry.word);
            }
            if (entry.files != null && (!Array.isArray(entry.files) || entry.files.some((file) => typeof file !== "string"))) {
              errors.push("platformWords.allow.files 必须是字符串数组（word=" + entry.word + "）");
            }
          }
        }
      }
    }
  }
  if (suite.dynamicImports != null) {
    const dynamic = suite.dynamicImports;
    if (typeof dynamic !== "object" || Array.isArray(dynamic)) {
      errors.push("suite.json dynamicImports 必须是对象");
    } else if (dynamic.declared != null) {
      if (!Array.isArray(dynamic.declared)) {
        errors.push("dynamicImports.declared 必须是数组");
      } else {
        for (const entry of dynamic.declared) {
          if (!entry || !Array.isArray(entry.files) || entry.files.length === 0 || entry.files.some((file) => typeof file !== "string")) {
            errors.push("dynamicImports.declared 每项必须含非空 files 字符串数组");
            continue;
          }
          if (typeof entry.reason !== "string" || entry.reason.trim() === "") errors.push("dynamicImports.declared 每项必须写 reason");
        }
      }
    }
  }
  if (suite.exceptions != null && !Array.isArray(suite.exceptions)) errors.push("suite.json exceptions 必须是数组");
  return errors;
}

// ---------------------------------------------------------------------------
// specifier 解析
// ---------------------------------------------------------------------------

function resolveRelative(root, fromRel, spec) {
  const base = posix.normalize(posix.join(posix.dirname(fromRel), spec));
  if (base === ".." || base.startsWith("../")) return { target: null, outside: true };
  const candidates = [base, base + ".mjs", base + ".js", base + ".cjs", base + "/index.mjs", base + "/index.js"];
  for (const candidate of candidates) {
    try {
      if (statSync(resolve(root, candidate)).isFile()) return { target: candidate, outside: false };
    } catch {
      // 尝试下一个候选
    }
  }
  return { target: null, outside: false };
}

function buildSelfRefs(pkg) {
  const info = { name: null, map: new Map() };
  if (!pkg || typeof pkg !== "object") return info;
  info.name = typeof pkg.name === "string" ? pkg.name : null;
  const exportsField = pkg.exports;
  if (!info.name) return info;
  if (typeof exportsField === "string") {
    info.map.set(info.name, exportsField.replace(/^\.\//, ""));
  } else if (exportsField && typeof exportsField === "object") {
    for (const [key, value] of Object.entries(exportsField)) {
      if (typeof value !== "string") continue;
      const spec = key === "." ? info.name : info.name + key.slice(1);
      info.map.set(spec, value.replace(/^\.\//, ""));
    }
  }
  return info;
}

function resolveSpecifier(root, selfRefs, fromRel, spec) {
  if (spec.startsWith("node:")) return { kind: "builtin" };
  if (/^(https?:|data:)/.test(spec)) return { kind: "builtin" };
  if (spec.startsWith(".") || spec.startsWith("/")) {
    const resolved = resolveRelative(root, fromRel, spec);
    return { kind: "relative", target: resolved.target, outside: resolved.outside };
  }
  if (selfRefs.name && (spec === selfRefs.name || spec.startsWith(selfRefs.name + "/"))) {
    if (selfRefs.map.has(spec)) return { kind: "self", target: selfRefs.map.get(spec) };
    const sub = spec.slice(selfRefs.name.length + 1);
    if (sub) {
      const resolved = resolveRelative(root, "package.json", "./" + sub);
      if (resolved.target) return { kind: "self", target: resolved.target };
    }
    return { kind: "self", target: null };
  }
  return { kind: "external" };
}

// ---------------------------------------------------------------------------
// 检查器
// ---------------------------------------------------------------------------

function violationKind(fromLayer, toLayer, suite) {
  const from = suite.layers[fromLayer] || {};
  const to = suite.layers[toLayer] || {};
  if (fromLayer === "core") return "reverse-dependency";
  if (from.profile && to.profile) return "profile-cross-import";
  return "layer-dependency";
}

function fixHint(kind, fromLayer, toLayer, suite) {
  if (kind === "reverse-dependency") return "core 不得 import canvas/qianxing；共享能力按 RFC §2 D3 晋升到 core，或由 composition/消费者注入";
  if (kind === "profile-cross-import") return "canvas 与 qianxing 互不 import；跨剖面组合放在 composition，共享部分晋升 core";
  if (kind === "non-public-entry") {
    const targetDef = suite.layers[toLayer] || {};
    return "跨剖面只走公开入口 " + (targetDef.publicEntry || "(未声明)") + "，不要穿透剖面内部文件";
  }
  if (kind === "external-dependency") return "零依赖套件：确需外部包请写进 suite.json 的 layers." + fromLayer + ".external 并经评审";
  if (kind === "platform-word") return "core 必须平台无关：把平台相关代码移到对应剖面，或用注入/参数接收；确属误报请在 suite.json platformWords.allow 补 word/files + reason";
  return "按 suite.json dependencies 调整依赖方向";
}

function messageFor(kind, fromLayer, toLayer, spec, target) {
  if (kind === "reverse-dependency") return "core 层反向依赖剖面层（" + fromLayer + " → " + toLayer + "）";
  if (kind === "profile-cross-import") return "剖面互穿（" + fromLayer + " → " + toLayer + "）";
  if (kind === "non-public-entry") return "跨剖面 import 未走公开入口：" + target;
  if (kind === "external-dependency") return "未登记外部依赖：" + spec;
  return "层依赖不允许（" + fromLayer + " → " + toLayer + "）";
}

function declaredDynamicFiles(suite) {
  const out = new Set();
  const dynamic = (suite && suite.dynamicImports) || {};
  for (const entry of Array.isArray(dynamic.declared) ? dynamic.declared : []) {
    for (const file of Array.isArray(entry.files) ? entry.files : []) out.add(file);
  }
  return out;
}

function platformAllowEntry(suite, word, file) {
  const platform = (suite && suite.platformWords) || {};
  const allow = Array.isArray(platform.allow) ? platform.allow : [];
  for (const entry of allow) {
    if (entry.word !== word) continue;
    if (Array.isArray(entry.files)) {
      if (entry.files.indexOf(file) !== -1) return entry;
      continue;
    }
    return entry;
  }
  return null;
}

function emptyWarningBuckets() {
  return { unresolved: [], unowned: [], nonLiteralDynamic: [] };
}

export function checkBoundaries(options) {
  const opts = typeof options === "string" ? { root: options } : options || {};
  const root = resolve(opts.root || process.cwd());
  const startedAt = Date.now();
  const suiteRead = readJson(root, SUITE_FILE);
  const base = {
    root: toPosix(relative(process.cwd(), root)) || ".",
    ok: false,
    exitCode: 2,
    files: 0,
    imports: 0,
    stats: { layers: {}, pairs: {}, crossLayerEdges: 0, externalAllowed: 0, byKind: { builtin: 0, relative: 0, self: 0, externalAllowed: 0, externalBlocked: 0, unresolved: 0, unowned: 0 }, nonLiteralDynamic: { total: 0, declared: 0, undeclared: 0 } },
    violations: [],
    warnings: emptyWarningBuckets(),
    platform: { applied: false, files: 0, words: [], allowlisted: 0, unallowed: 0 },
    configErrors: [],
    durationMs: 0,
  };
  if (!suiteRead.ok) {
    base.configErrors = [suiteRead.error];
    base.durationMs = Date.now() - startedAt;
    return base;
  }
  const suite = suiteRead.value;
  const configErrors = validateSuite(suite, root);
  if (configErrors.length > 0) {
    base.suite = { name: suite.name, schemaVersion: suite.schemaVersion };
    base.configErrors = configErrors;
    base.durationMs = Date.now() - startedAt;
    return base;
  }
  base.suite = { name: suite.name, schemaVersion: suite.schemaVersion };
  const pkgRead = readJson(root, "package.json");
  const selfRefs = buildSelfRefs(pkgRead.ok ? pkgRead.value : null);
  const declaredDynamic = declaredDynamicFiles(suite);
  const allFiles = walkSourceFiles(root);
  const files = allFiles.filter((file) => {
    const layerName = resolveLayer(suite, file);
    if (!layerName) return false;
    const layer = suite.layers[layerName];
    return !layer || layer.enforce !== false;
  });
  base.files = files.length;
  base.skippedFiles = allFiles.length - files.length;
  const stats = base.stats;
  const platformApplies = new Set((suite.platformWords && Array.isArray(suite.platformWords.appliesTo)) ? suite.platformWords.appliesTo : []);
  const platformWords = (suite.platformWords && Array.isArray(suite.platformWords.words)) ? suite.platformWords.words : [];
  const buckets = new Map();
  for (const word of platformWords) buckets.set(word, { hits: 0, allowlisted: 0, unallowed: 0, files: new Set() });

  for (const file of files) {
    const layerName = resolveLayer(suite, file);
    const layer = suite.layers[layerName];
    if (!stats.layers[layerName]) stats.layers[layerName] = { files: 0, intra: 0, crossOut: 0, edges: {} };
    const layerStat = stats.layers[layerName];
    layerStat.files += 1;
    const text = readText(root, file);
    if (text === null) continue;

    for (const found of extractImports(text)) {
      base.imports += 1;
      const line = lineOf(text, found.index);
      const resolved = resolveSpecifier(root, selfRefs, file, found.spec);
      if (resolved.kind === "builtin") { base.stats.byKind.builtin += 1; continue; }
      if (resolved.kind === "external") {
        const allowed = Array.isArray(layer.external) ? layer.external : [];
        if (allowed.indexOf(found.spec) !== -1) {
          stats.externalAllowed += 1;
          base.stats.byKind.externalAllowed += 1;
          continue;
        }
        base.stats.byKind.externalBlocked += 1;
        const kind = "external-dependency";
        base.violations.push({
          kind: kind,
          file: file,
          line: line,
          spec: found.spec,
          fromLayer: layerName,
          toLayer: null,
          target: null,
          message: messageFor(kind, layerName, null, found.spec, null),
          fix: fixHint(kind, layerName, null, suite),
        });
        continue;
      }
      const target = resolved.target;
      if (!target) {
        base.stats.byKind.unresolved += 1;
        base.warnings.unresolved.push({ file: file, line: line, spec: found.spec, kind: found.kind, reason: resolved.outside ? "指向仓库外" : "文件不存在" });
        continue;
      }
      const targetLayer = resolveLayer(suite, target);
      if (!targetLayer) {
        base.stats.byKind.unowned += 1;
        base.warnings.unowned.push({ file: file, line: line, spec: found.spec, target: target, reason: "目标文件不属于任何层" });
        continue;
      }
      base.stats.byKind[resolved.kind] += 1;
      if (targetLayer === layerName) {
        layerStat.intra += 1;
        continue;
      }
      const pair = layerName + "->" + targetLayer;
      stats.pairs[pair] = (stats.pairs[pair] || 0) + 1;
      stats.crossLayerEdges += 1;
      layerStat.crossOut += 1;
      layerStat.edges[targetLayer] = (layerStat.edges[targetLayer] || 0) + 1;
      const allowedDeps = Array.isArray(suite.dependencies[layerName]) ? suite.dependencies[layerName] : [];
      const targetDef = suite.layers[targetLayer] || {};
      if (allowedDeps.indexOf(targetLayer) === -1) {
        const kind = violationKind(layerName, targetLayer, suite);
        base.violations.push({
          kind: kind,
          file: file,
          line: line,
          spec: found.spec,
          fromLayer: layerName,
          toLayer: targetLayer,
          target: target,
          message: messageFor(kind, layerName, targetLayer, found.spec, target),
          fix: fixHint(kind, layerName, targetLayer, suite),
        });
        continue;
      }
      if (targetDef.profile === true && targetDef.publicEntry && target !== targetDef.publicEntry && layerName !== "composition") {
        const kind = "non-public-entry";
        base.violations.push({
          kind: kind,
          file: file,
          line: line,
          spec: found.spec,
          fromLayer: layerName,
          toLayer: targetLayer,
          target: target,
          message: messageFor(kind, layerName, targetLayer, found.spec, target),
          fix: fixHint(kind, layerName, targetLayer, suite),
        });
      }
    }

    for (const found of extractNonLiteralDynamic(text)) {
      base.warnings.nonLiteralDynamic.push({ file: file, line: lineOf(text, found.index), declared: declaredDynamic.has(file) });
    }

    if (layer.platformFree === true && platformApplies.has(layerName)) {
      base.platform.applied = true;
      base.platform.files += 1;
      const clean = stripStringsAndComments(text);
      for (const word of platformWords) {
        const bucket = buckets.get(word);
        const hit = (index) => {
          bucket.hits += 1;
          bucket.files.add(file);
          const allow = platformAllowEntry(suite, word, file);
          if (allow) {
            bucket.allowlisted += 1;
            base.platform.allowlisted += 1;
            return;
          }
          bucket.unallowed += 1;
          base.platform.unallowed += 1;
          base.violations.push({
            kind: "platform-word",
            file: file,
            line: lineOf(text, index),
            spec: null,
            fromLayer: layerName,
            toLayer: null,
            target: null,
            word: word,
            message: "core 出现平台词标识符「" + word + "」",
            fix: fixHint("platform-word", layerName, null, suite),
          });
        };
        if (isCjk(word)) {
          let index = clean.indexOf(word);
          while (index !== -1) {
            const previous = index > 0 ? clean[index - 1] : "";
            if (previous !== ".") hit(index);
            index = clean.indexOf(word, index + word.length);
          }
          continue;
        }
        const re = new RegExp("(^|[^A-Za-z0-9_$])" + escapeRegExp(word) + "(?![A-Za-z0-9_$])", "g");
        let match;
        while ((match = re.exec(clean)) !== null) {
          const at = match.index + match[1].length;
          const previous = at > 0 ? clean[at - 1] : "";
          if (previous === ".") continue;
          hit(at);
        }
      }
    }
  }

  for (const [word, bucket] of buckets.entries()) {
    if (bucket.hits === 0) continue;
    base.platform.words.push({ word: word, hits: bucket.hits, allowlisted: bucket.allowlisted, unallowed: bucket.unallowed, files: Array.from(bucket.files).sort() });
  }
  base.stats.nonLiteralDynamic = {
    total: base.warnings.nonLiteralDynamic.length,
    declared: base.warnings.nonLiteralDynamic.filter((item) => item.declared).length,
    undeclared: base.warnings.nonLiteralDynamic.filter((item) => !item.declared).length,
  };
  base.ok = base.violations.length === 0;
  base.exitCode = base.ok ? 0 : 1;
  base.durationMs = Date.now() - startedAt;
  return base;
}

export function formatResult(result) {
  const lines = [];
  if (result.configErrors.length > 0) {
    lines.push("[check-boundaries] 配置错误 " + result.configErrors.length + " 条（suite.json 不可用）：");
    for (const message of result.configErrors) lines.push("  x " + message);
    lines.push("[check-boundaries] 失败（exit 2）");
    return lines;
  }
  const stats = result.stats;
  lines.push("[check-boundaries] suite=" + (result.suite ? result.suite.name : "?") + " · 扫描 " + result.files + " 文件 / " + result.imports + " import（跳过 enforce:false " + result.skippedFiles + " 文件）");
  const layerNames = Object.keys(stats.layers).sort();
  lines.push("  层 | 文件 | 同层 import | 跨层出边");
  for (const name of layerNames) {
    const stat = stats.layers[name];
    lines.push("  " + name + " | " + stat.files + " | " + stat.intra + " | " + stat.crossOut);
  }
  const pairs = Object.keys(stats.pairs).sort();
  if (pairs.length > 0) {
    lines.push("  跨层边（" + stats.crossLayerEdges + " 条）：");
    for (const pair of pairs) lines.push("    " + pair.replace("->", " → ") + " " + stats.pairs[pair]);
  } else {
    lines.push("  跨层边：0 条");
  }
  if (result.platform.applied) {
    lines.push("  平台词（core）：扫描 " + result.platform.files + " 文件；命中 " + (result.platform.allowlisted + result.platform.unallowed) + "（allowlist " + result.platform.allowlisted + " / 未豁免 " + result.platform.unallowed + "）");
    for (const word of result.platform.words) {
      lines.push("    " + word.word + "：" + word.hits + " 次（allowlist " + word.allowlisted + " / 未豁免 " + word.unallowed + "）" + (word.files.length > 0 ? " [" + word.files.join(", ") + "]" : ""));
    }
  }
  const dynamic = stats.nonLiteralDynamic;
  lines.push("  动态 import：非字面量 " + dynamic.total + "（已声明 " + dynamic.declared + " / 未声明 " + dynamic.undeclared + "，未声明只 warning）");
  lines.push("  未解析相对 import：" + result.warnings.unresolved.length + "（warning）· 未归属目标：" + result.warnings.unowned.length + "（warning）· 已登记外部依赖：" + stats.externalAllowed);
  if (result.violations.length > 0) {
    lines.push("  违规 " + result.violations.length + " 条：");
    for (const violation of result.violations) {
      const where = violation.file + ":" + violation.line;
      const route = violation.fromLayer + (violation.toLayer ? " → " + violation.toLayer : "");
      lines.push("  x " + where + " [" + violation.kind + "] " + route + (violation.spec ? "  " + violation.spec : "") + (violation.word ? "  word=" + violation.word : ""));
      lines.push("    " + violation.message + "（修复：" + violation.fix + "）");
    }
  }
  const warningLines = [];
  for (const item of result.warnings.unresolved) warningLines.push(item.file + ":" + item.line + " 无法解析 " + item.spec + "（" + item.reason + "）");
  for (const item of result.warnings.unowned) warningLines.push(item.file + ":" + item.line + " → " + item.target + "（" + item.reason + "）");
  for (const item of result.warnings.nonLiteralDynamic) {
    if (item.declared) continue;
    warningLines.push(item.file + ":" + item.line + " 非字面量 import() 未在 suite.json dynamicImports.declared 声明");
  }
  if (warningLines.length > 0) {
    lines.push("  warning " + warningLines.length + " 条：");
    for (const message of warningLines) lines.push("  ! " + message);
  }
  lines.push("[check-boundaries] " + (result.ok ? "OK — 0 违规" : "失败 — " + result.violations.length + " 违规") + "（" + result.durationMs + "ms）");
  return lines;
}


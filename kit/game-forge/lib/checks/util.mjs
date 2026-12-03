// Forge Lab OS 契约检查 — 共享工具（零依赖，纯 Node 24）。
// 供 lib/checks/index.mjs 及子模块使用；契约见 docs/LAB_OS.md §6。
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve, sep } from 'node:path';

const BACKTICK = String.fromCharCode(96);

// 遍历时跳过的目录（构建产物 / 依赖 / git）。
export const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'shots']);

// ---------------------------------------------------------------------------
// 文件与 JSON
// ---------------------------------------------------------------------------

export function absPath(root, rel) {
  return resolve(root, rel);
}

export function readText(root, rel) {
  try {
    return readFileSync(resolve(root, rel), 'utf8');
  } catch {
    return null;
  }
}

// 返回 { ok, value } 或 { ok:false, missing:boolean, error }；不抛异常。
export function readJson(root, rel) {
  const text = readText(root, rel);
  if (text === null) return { ok: false, missing: true, error: '缺少文件 ' + rel };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, missing: false, error: rel + ' 不是合法 JSON：' + error.message };
  }
}

// 递归排序对象键，保证生成物可重复（同输入同输出）。
export function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = sortDeep(value[key]);
    return out;
  }
  return value;
}

export function writeText(root, rel, text) {
  const file = resolve(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

export function writeJson(root, rel, value) {
  writeText(root, rel, JSON.stringify(sortDeep(value), null, 2) + '\n');
}

export function exists(root, rel) {
  return existsSync(resolve(root, rel));
}

// 计数与 wc -l 对齐（末尾换行不算额外一行）。
export function countLines(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  const lines = text.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.length;
}

export function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

export function toPosix(pathValue) {
  return String(pathValue).split(sep).join('/');
}

// ---------------------------------------------------------------------------
// 目录遍历
// ---------------------------------------------------------------------------

// 列出 startRel 下所有文件（相对 root 的 posix 路径，已排序）。
export function walkFiles(root, startRel, options) {
  const opts = options || {};
  const extensions = opts.extensions ? new Set(opts.extensions) : null;
  const out = [];
  const start = startRel === '' || startRel == null ? '.' : startRel;
  const walk = (rel) => {
    let entries;
    try {
      entries = readdirSync(resolve(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const childRel = rel === '.' ? entry.name : rel + '/' + entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(childRel);
      } else if (entry.isFile()) {
        if (extensions) {
          const dot = entry.name.lastIndexOf('.');
          const ext = dot === -1 ? '' : entry.name.slice(dot);
          if (!extensions.has(ext)) continue;
        }
        out.push(childRel);
      }
    }
  };
  walk(start);
  return out;
}

// ---------------------------------------------------------------------------
// JS 源码静态扫描（导入 / 顶层浏览器全局）
// ---------------------------------------------------------------------------

// 去掉注释（保留字符串内容与长度/换行位置），用于提取 import。
export function stripComments(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  let quote = null;
  while (i < n) {
    const c = source[i];
    if (quote) {
      out += c;
      if (c === '\\' && i + 1 < n) {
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
    if (c === '/' && source[i + 1] === '/') {
      while (i < n && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      out += '  ';
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < n) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

const REGEX_PREFIX_CHARS = '=(:,![&|?{};+-*%^~<>';
const REGEX_PREFIX_WORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void', 'instanceof', 'do', 'else', 'yield', 'await']);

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

// 把字符串与注释替换为空格（保留换行与总长度），并对正则字面量保守处理。
export function stripStringsAndComments(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    if (c === '/' && source[i + 1] === '/') {
      while (i < n && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      out += '  ';
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < n) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    if (c === '"' || c === "'" || c === BACKTICK) {
      const quote = c;
      out += ' ';
      i += 1;
      while (i < n) {
        const ch = source[i];
        if (ch === '\\' && i + 1 < n) {
          out += '  ';
          i += 2;
          continue;
        }
        if (ch === quote) {
          out += ' ';
          i += 1;
          break;
        }
        out += ch === '\n' ? '\n' : ' ';
        i += 1;
      }
      continue;
    }
    if (c === '/' && regexAllowedAt(source, i)) {
      // 尝试按正则字面量整体吞掉；遇到换行则回退为普通字符。
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n) {
        const ch = source[j];
        if (ch === '\n') break;
        if (ch === '\\') {
          j += 2;
          continue;
        }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) {
          closed = true;
          j += 1;
          break;
        }
        j += 1;
      }
      if (closed) {
        while (j < n && /[a-z]/i.test(source[j])) j += 1;
        while (i < j) {
          out += ' ';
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

// 返回 [{ spec, index }]；覆盖静态 import/export-from、动态 import()、require()。
export function extractImportSpecifiers(source) {
  const clean = stripComments(source);
  const found = [];
  const patterns = [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(clean)) !== null) {
      found.push({ spec: match[1], index: match.index });
    }
  }
  return found;
}

const BROWSER_GLOBALS = /\b(window|document|localStorage|performance)\b/g;

// 检测模块顶层（函数/类/对象体之外）对浏览器全局的访问。
export function findTopLevelGlobals(source) {
  const clean = stripStringsAndComments(source);
  const spans = [];
  let depth = 0;
  let segmentStart = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const c = clean[i];
    if (c === '{') {
      if (depth === 0) spans.push([segmentStart, i]);
      depth += 1;
    } else if (c === '}') {
      if (depth > 0) depth -= 1;
      if (depth === 0) segmentStart = i + 1;
    }
  }
  if (depth === 0) spans.push([segmentStart, clean.length]);
  const hits = [];
  for (const span of spans) {
    const piece = clean.slice(span[0], span[1]);
    BROWSER_GLOBALS.lastIndex = 0;
    let match;
    while ((match = BROWSER_GLOBALS.exec(piece)) !== null) {
      const previous = match.index > 0 ? piece[match.index - 1] : '';
      if (previous === '.') continue;
      hits.push({ name: match[1], index: span[0] + match.index });
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// git 与子进程
// ---------------------------------------------------------------------------

export function gitHead(root) {
  const result = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 5000,
  });
  if (result.status !== 0) return null;
  const head = (result.stdout || '').trim();
  return head === '' ? null : head;
}

export function headsMatch(a, b) {
  if (!a || !b) return false;
  const left = String(a).trim().toLowerCase();
  const right = String(b).trim().toLowerCase();
  if (left === right) return true;
  return left.startsWith(right) || right.startsWith(left);
}

export function runNodeScript(root, scriptRel, args, timeoutMs) {
  const result = spawnSync(process.execPath, [scriptRel].concat(args || []), {
    cwd: root,
    encoding: 'utf8',
    timeout: timeoutMs || 20000,
    env: Object.assign({}, process.env),
  });
  return {
    status: result.status,
    signal: result.signal || null,
    error: result.error || null,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  };
}

// ---------------------------------------------------------------------------
// 检查结果
// ---------------------------------------------------------------------------

// 统一检查结果：{ id, ok, detail, errors:[], warnings:[], skipped }。
// errors 非空即 ok=false；消息里应带修复命令。
export function checkResult(id, options) {
  const opts = options || {};
  const errors = (opts.errors || []).filter((message) => Boolean(message));
  const warnings = (opts.warnings || []).filter((message) => Boolean(message));
  let detail = opts.detail;
  if (!detail) {
    if (opts.skipped) detail = 'skipped：' + (opts.skipReason || '不适用');
    else if (errors.length > 0) detail = errors[0];
    else if (warnings.length > 0) detail = 'ok（' + warnings.length + ' 条 warning）';
    else detail = 'ok';
  }
  return { id, ok: errors.length === 0, detail, errors, warnings, skipped: Boolean(opts.skipped) };
}

export function pass(id, detail) {
  return checkResult(id, { detail });
}

export function skip(id, reason) {
  return checkResult(id, { skipped: true, skipReason: reason });
}

export function fail(id, errors, detail) {
  return checkResult(id, { errors: Array.isArray(errors) ? errors : [errors], detail });
}

// 给错误消息追加修复提示。
export function withFix(message, fix) {
  return fix ? message + '（修复：' + fix + '）' : message;
}

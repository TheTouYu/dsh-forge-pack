import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

import { LabError } from './errors.mjs';

export function toPosix(path) {
  return String(path).split(sep).join('/');
}

export function readText(file, fallback = null) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return fallback;
  }
}

export function readJson(file, fallback = null) {
  const text = readText(file, null);
  if (text === null) return fallback;
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new LabError(`JSON 解析失败：${file}：${error.message}`, 1);
  }
}

export function writeText(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}`;
  writeFileSync(temp, content);
  renameSync(temp, file);
}

export function writeJson(file, value) {
  writeText(file, `${JSON.stringify(value, null, 2)}\n`);
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

export function listDirFiles(dir, filter = null) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && (!filter || filter(entry.name)))
    .map((entry) => join(dir, entry.name))
    .sort((a, b) => a.localeCompare(b));
}

export function walkFiles(root, options = {}) {
  const skipDirs = options.skipDirs ?? new Set(['node_modules', '.git']);
  const relativeRoot = options.relativeTo ?? root;
  const out = [];
  const visit = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        visit(join(dir, entry.name));
      } else if (entry.isFile()) {
        out.push(toPosix(relative(relativeRoot, join(dir, entry.name))));
      }
    }
  };
  visit(root);
  return out;
}

export function globToRegExp(glob) {
  const normalized = String(glob).replace(/\\/g, '/').replace(/^\.\//, '');
  let source = '';
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    if (char === '*') {
      if (normalized[index + 1] === '*') {
        index += 1;
        if (normalized[index + 1] === '/') {
          index += 1;
          source += '(?:.*/)?';
        } else {
          source += '.*';
        }
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else if ('\\^$+.()|{}[]'.includes(char)) {
      source += `\\${char}`;
    } else {
      source += char;
    }
  }
  return new RegExp(`^${source}$`);
}

export function listFilesMatching(root, scopePatterns) {
  const patterns = scopePatterns.filter((pattern) => typeof pattern === 'string' && pattern.trim());
  if (patterns.length === 0) return [];
  const regexes = patterns.map(globToRegExp);
  return walkFiles(root)
    .filter((rel) => regexes.some((regex) => regex.test(rel)))
    .sort((a, b) => a.localeCompare(b));
}

export function stripRepoPrefix(scope, repoName) {
  const normalized = String(scope).replace(/\\/g, '/').replace(/^\.\//, '');
  if (repoName && normalized.startsWith(`${repoName}/`)) {
    return normalized.slice(repoName.length + 1);
  }
  return normalized;
}

export function uniqueStrings(values) {
  const seen = new Set();
  const out = [];
  for (const value of values) {
    const text = String(value ?? '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

export function clampLines(lines, max) {
  const clean = lines.filter((line) => typeof line === 'string');
  return clean.slice(0, max);
}

export function asLines(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  return text.replace(/\r\n/g, '\n').split('\n');
}

export function escapeMarkdown(value) {
  return String(value ?? '').replace(/\|/g, '\\|');
}

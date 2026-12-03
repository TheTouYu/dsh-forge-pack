import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

export function readText(file, fallback = null) {
  try {
    return readFileSync(file, 'utf8');
  } catch (err) {
    return fallback;
  }
}

export function readJson(file, fallback = null) {
  const text = readText(file, null);
  if (text == null) return fallback;
  try {
    return JSON.parse(text);
  } catch (err) {
    return fallback;
  }
}

export function writeText(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
}

export function writeJson(file, value) {
  writeText(file, JSON.stringify(value, null, 2) + '\n');
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

export function pathExists(file) {
  try {
    return existsSync(file);
  } catch (err) {
    return false;
  }
}

export function isDir(file) {
  try {
    return statSync(file).isDirectory();
  } catch (err) {
    return false;
  }
}

export function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch (err) {
    return false;
  }
}

export function listDirFiles(dir, filter = () => true) {
  try {
    return readdirSync(dir)
      .filter((name) => !name.startsWith('.'))
      .map((name) => join(dir, name))
      .filter((file) => isFile(file))
      .filter(filter)
      .sort();
  } catch (err) {
    return [];
  }
}

export function listDirDirs(dir) {
  try {
    return readdirSync(dir)
      .filter((name) => !name.startsWith('.'))
      .map((name) => join(dir, name))
      .filter((file) => isDir(file))
      .sort();
  } catch (err) {
    return [];
  }
}

export function toPosix(p) {
  return String(p).split('\\').join('/');
}

export function relPosix(root, file) {
  return toPosix(relative(root, file));
}

export function countLines(text) {
  if (!text) return 0;
  const normalized = String(text).replace(/\n$/, '');
  if (normalized === '') return 0;
  return normalized.split('\n').length;
}

export function tokenEstimate(text) {
  const source = String(text || '');
  let cjk = 0;
  let ascii = 0;
  for (const ch of source) {
    if (/[\u3000-\u9fff\uff00-\uffef]/.test(ch)) cjk += 1;
    else ascii += 1;
  }
  return Math.round(cjk + ascii * 0.25);
}

export function nowIso(date = new Date()) {
  return date.toISOString();
}

export function localIso(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  return (
    date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
    'T' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds()) +
    sign + pad(Math.floor(abs / 60)) + ':' + pad(abs % 60)
  );
}

export function localDateStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

export function compactDateStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return '' + date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate());
}

export function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isString(value) {
  return typeof value === 'string';
}

export function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function isIsoDate(value) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

export function truncate(text, max = 80) {
  const value = String(text == null ? '' : text);
  if (value.length <= max) return value;
  return value.slice(0, Math.max(0, max - 1)) + '…';
}

export function normalizeSpace(text) {
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
}

export function slugify(text) {
  return normalizeSpace(text)
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fff-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'item';
}

export function sortByName(items) {
  return [...items].sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

export function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

export function sha256File(file) {
  const text = readText(file, null);
  if (text == null) return null;
  return sha256(text);
}

export function fingerprint(summary, tag) {
  const normalized = normalizeSpace(summary).toLowerCase().replace(/[，。；、,.!?！？:：;'"()（）\[\]【】]/g, '');
  return normalized + '#' + String(tag || 'other');
}

export function splitLines(text) {
  return String(text || '').replace(/\r\n/g, '\n').split('\n');
}

export function joinAndTrim(lines) {
  return lines.filter((line) => line != null).join('\n').replace(/\n+$/, '');
}

// Forge Lab OS 契约检查 — engine API 导出面快照（LAB_OS.md §6 toolkit）。
// 快照为稳定、可重复的 JSON：导出名 / 类型 / 类方法 / namespace 成员。
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, readText, stripComments, sortDeep, writeJson, checkResult, withFix } from './util.mjs';

export const SNAPSHOT_PATH = 'contracts/api.snapshot.json';
export const UPDATE_API = 'npm run forge:check -- --update-api';
const BREAKING_NOTE = '如属有意的破坏性变更，先按 docs/CONTRACT.md 更新契约与版本';

let importCounter = 0;

function readConfigValue(root) {
  const read = readJson(root, 'project/config.json');
  return read.ok ? read.value : null;
}

// 解析 API 入口：config.apiEntry -> package.json exports["."] -> engine/index.js。
export function resolveApiEntry(root, config) {
  if (config && typeof config.apiEntry === 'string' && config.apiEntry.trim() !== '') {
    return config.apiEntry.trim().replace(/^\.\//, '');
  }
  const pkg = readJson(root, 'package.json');
  if (pkg.ok && pkg.value && pkg.value.exports && typeof pkg.value.exports === 'object') {
    const dot = pkg.value.exports['.'];
    let candidate = null;
    if (typeof dot === 'string') candidate = dot;
    else if (dot && typeof dot === 'object') candidate = dot.import || dot.node || dot.default || dot.browser || null;
    if (typeof candidate === 'string' && candidate !== '') return candidate.replace(/^\.\//, '');
  }
  if (existsSync(resolve(root, 'engine/index.js'))) return 'engine/index.js';
  return null;
}

// 从入口文件静态解析「导出名 -> 来源模块」，写入快照便于定位（仅启用时存在）。
export function parseExportSources(text) {
  const sources = {};
  const clean = stripComments(text);
  let match;
  const named = /export\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g;
  while ((match = named.exec(clean)) !== null) {
    for (const part of match[1].split(',')) {
      const piece = part.trim();
      if (piece === '') continue;
      const bits = piece.split(/\s+as\s+/);
      const exported = (bits[1] || bits[0]).trim();
      if (exported !== '') sources[exported] = match[2];
    }
  }
  const star = /export\s*\*\s*as\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s*["']([^"']+)["']/g;
  while ((match = star.exec(clean)) !== null) sources[match[1]] = match[2];
  const declared = /export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  while ((match = declared.exec(clean)) !== null) sources[match[1]] = null;
  return sources;
}

// 把导出值描述为稳定结构（同输入同输出）。
export function describeValue(value) {
  const type = typeof value;
  if (type === 'function') {
    const source = Function.prototype.toString.call(value);
    const isClass = /^class[\s{]/.test(source);
    if (isClass && value.prototype) {
      const methods = Object.getOwnPropertyNames(value.prototype)
        .filter((name) => name !== 'constructor')
        .sort();
      return { kind: 'class', methods };
    }
    return { kind: 'function', arity: value.length };
  }
  if (value && type === 'object') {
    const tag = Object.prototype.toString.call(value);
    if (tag === '[object Module]') {
      const members = {};
      for (const key of Object.keys(value).sort()) members[key] = describeValue(value[key]);
      return { kind: 'namespace', members };
    }
    return { kind: 'object', keys: Object.keys(value).sort() };
  }
  return { kind: 'value', type };
}

// 动态 import API 入口，返回 { entry, exports }。
export async function collectApiSurface(root, config) {
  const resolvedConfig = config === undefined ? readConfigValue(root) : config;
  const entry = resolveApiEntry(root, resolvedConfig);
  if (!entry) {
    const error = new Error('无法解析 API 入口（project/config.json apiEntry、package.json exports["."]、engine/index.js 均不存在）');
    error.code = 'NO_ENTRY';
    throw error;
  }
  const file = resolve(root, entry);
  if (!existsSync(file)) {
    const error = new Error('API 入口不存在：' + entry);
    error.code = 'NO_ENTRY';
    throw error;
  }
  const href = pathToFileURL(file).href + '?forge-api=' + (importCounter += 1);
  let namespace;
  try {
    namespace = await import(href);
  } catch (error) {
    const wrapped = new Error('无法 import API 入口 ' + entry + '：' + (error && error.message ? error.message : String(error)));
    wrapped.code = 'IMPORT_FAILED';
    throw wrapped;
  }
  const sources = parseExportSources(readFileSync(file, 'utf8'));
  const exports = {};
  for (const key of Object.keys(namespace).sort()) {
    const described = describeValue(namespace[key]);
    if (sources[key]) described.from = sources[key];
    exports[key] = sortDeep(described);
  }
  return { entry, exports };
}

// 生成快照对象（不含时间戳，保证可重复）。
export async function buildApiSnapshot(root, options) {
  const opts = options || {};
  const config = opts.config === undefined ? readConfigValue(root) : opts.config;
  const surface = await collectApiSurface(root, config);
  return sortDeep({
    schemaVersion: 1,
    project: config && typeof config.name === 'string' ? config.name : null,
    entry: surface.entry,
    exports: surface.exports,
  });
}

export function writeApiSnapshot(root, snapshot) {
  writeJson(root, SNAPSHOT_PATH, snapshot);
  return SNAPSHOT_PATH;
}

// 校验快照文件结构；返回错误字符串或 null。
export function validateSnapshot(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '必须是 JSON 对象';
  if (value.schemaVersion !== 1) return 'schemaVersion 必须为 1';
  if (typeof value.entry !== 'string' || value.entry.trim() === '') return '缺少 entry';
  if (!value.exports || typeof value.exports !== 'object' || Array.isArray(value.exports)) return '缺少 exports 对象';
  for (const [name, entry] of Object.entries(value.exports)) {
    const invalid = validateNode(entry);
    if (invalid) return 'exports.' + name + ' ' + invalid;
  }
  return null;
}

function validateNode(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return '必须是对象';
  if (node.kind === 'class') {
    if (!Array.isArray(node.methods) || !node.methods.every((item) => typeof item === 'string')) return 'class 需要 methods 字符串数组';
    return null;
  }
  if (node.kind === 'function') {
    if (typeof node.arity !== 'number') return 'function 需要 arity 数字';
    return null;
  }
  if (node.kind === 'object') {
    if (!Array.isArray(node.keys) || !node.keys.every((item) => typeof item === 'string')) return 'object 需要 keys 字符串数组';
    return null;
  }
  if (node.kind === 'namespace') {
    if (!node.members || typeof node.members !== 'object' || Array.isArray(node.members)) return 'namespace 需要 members 对象';
    for (const [name, member] of Object.entries(node.members)) {
      const invalid = validateNode(member);
      if (invalid) return 'members.' + name + ' ' + invalid;
    }
    return null;
  }
  if (node.kind === 'value') {
    if (typeof node.type !== 'string') return 'value 需要 type';
    return null;
  }
  return 'kind 必须是 class|function|object|namespace|value';
}

function removedMessage(path, what, label) {
  return what + '被删除或改名：' + path + '（修复：恢复' + label + '；' + BREAKING_NOTE + '，确认后 ' + UPDATE_API + '）';
}

function addedMessage(path, what) {
  return '新增' + what + '：' + path + '（如确认稳定，运行 ' + UPDATE_API + ' 更新快照）';
}

function compareMembers(prefix, label, snapshotMembers, currentMembers, errors, warnings) {
  for (const key of Object.keys(snapshotMembers).sort()) {
    const path = prefix === '' ? key : prefix + '.' + key;
    if (!Object.prototype.hasOwnProperty.call(currentMembers, key)) {
      errors.push(removedMessage(path, label, '该' + label));
      continue;
    }
    compareNode(path, label, snapshotMembers[key], currentMembers[key], errors, warnings);
  }
  for (const key of Object.keys(currentMembers).sort()) {
    if (!Object.prototype.hasOwnProperty.call(snapshotMembers, key)) {
      const path = prefix === '' ? key : prefix + '.' + key;
      warnings.push(addedMessage(path, label));
    }
  }
}

function compareNode(path, label, snapshotNode, currentNode, errors, warnings) {
  if (!snapshotNode || typeof snapshotNode !== 'object' || !currentNode || typeof currentNode !== 'object') return;
  if (snapshotNode.kind !== currentNode.kind) {
    errors.push('导出类型变化：' + path + ' ' + snapshotNode.kind + ' -> ' + currentNode.kind + '（修复：恢复原类型；' + BREAKING_NOTE + '，确认后 ' + UPDATE_API + '）');
    return;
  }
  if (snapshotNode.kind === 'class') {
    const snapshotMethods = Array.isArray(snapshotNode.methods) ? snapshotNode.methods : [];
    const currentMethods = Array.isArray(currentNode.methods) ? currentNode.methods : [];
    for (const method of snapshotMethods) {
      if (currentMethods.indexOf(method) === -1) {
        errors.push(removedMessage(path + '.' + method, '类方法', '该方法'));
      }
    }
    for (const method of currentMethods) {
      if (snapshotMethods.indexOf(method) === -1) warnings.push(addedMessage(path + '.' + method, '类方法'));
    }
    return;
  }
  if (snapshotNode.kind === 'function') {
    if (snapshotNode.arity !== currentNode.arity) {
      warnings.push('函数参数个数变化：' + path + ' ' + snapshotNode.arity + ' -> ' + currentNode.arity + '（如为有意变更，运行 ' + UPDATE_API + '）');
    }
    return;
  }
  if (snapshotNode.kind === 'object') {
    const snapshotKeys = Array.isArray(snapshotNode.keys) ? snapshotNode.keys : [];
    const currentKeys = Array.isArray(currentNode.keys) ? currentNode.keys : [];
    for (const key of snapshotKeys) {
      if (currentKeys.indexOf(key) === -1) errors.push(removedMessage(path + '.' + key, '对象字段', '该字段'));
    }
    for (const key of currentKeys) {
      if (snapshotKeys.indexOf(key) === -1) warnings.push(addedMessage(path + '.' + key, '对象字段'));
    }
    return;
  }
  if (snapshotNode.kind === 'namespace') {
    compareMembers(path, 'namespace 成员', snapshotNode.members || {}, currentNode.members || {}, errors, warnings);
  }
}

// 对比快照与当前导出面：删除/改名 => errors；新增 => warnings。
export function compareApiSurface(snapshot, current) {
  const errors = [];
  const warnings = [];
  compareMembers('', '导出', snapshot.exports || {}, current.exports || {}, errors, warnings);
  return { errors, warnings };
}

// runChecks 的 toolkit API 快照检查项。
export async function apiSnapshotCheck(env) {
  const id = 'toolkit-api-snapshot';
  try {
    if (env.options && env.options.updateApi) {
      const snapshot = await buildApiSnapshot(env.root, { config: env.config });
      writeApiSnapshot(env.root, snapshot);
      return checkResult(id, { detail: '已更新 ' + SNAPSHOT_PATH + '（' + Object.keys(snapshot.exports).length + ' 个导出）' });
    }
    const current = await collectApiSurface(env.root, env.config);
    const read = readJson(env.root, SNAPSHOT_PATH);
    if (!read.ok) {
      return checkResult(id, {
        errors: [withFix(SNAPSHOT_PATH + (read.missing ? ' 缺失' : ' 不可用：' + read.error), UPDATE_API + ' 生成初版快照')],
      });
    }
    const schemaError = validateSnapshot(read.value);
    if (schemaError) {
      return checkResult(id, {
        errors: [withFix(SNAPSHOT_PATH + ' ' + schemaError, UPDATE_API + ' 重新生成')],
      });
    }
    const warnings = [];
    if (read.value.entry && read.value.entry !== current.entry) {
      warnings.push('API 入口变化：' + read.value.entry + ' -> ' + current.entry + '（确认后 ' + UPDATE_API + '）');
    }
    const diff = compareApiSurface(read.value, current);
    return checkResult(id, {
      errors: diff.errors,
      warnings: warnings.concat(diff.warnings),
      detail: Object.keys(current.exports).length + ' 个导出（' + read.value.entry + '）',
    });
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    const fix = error && error.code === 'NO_ENTRY'
      ? '在 project/config.json 配置 apiEntry，或提供 engine/index.js（参考 docs/LAB_OS.md §6）'
      : '确保 engine 入口浏览器/Node 双端可加载（npm test），修复后 ' + UPDATE_API;
    return checkResult(id, { errors: [withFix('API 快照检查失败：' + message, fix)] });
  }
}

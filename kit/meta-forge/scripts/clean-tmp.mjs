#!/usr/bin/env node
// meta-forge 测试临时目录清理器（L0-1 测试卫生）。
//
// 允许删除的范围（白名单；每个候选路径删除前都用真实路径校验）：
//   1) <repoRoot>/test/.tmp              —— 历史 loop-* 测试写过的仓库内临时目录
//   2) <os tmpdir>/metaf-test-*          —— helpers.makeTmp() 默认前缀
//   3) <os tmpdir>/metaf-fixture-*       —— core-fixtures.fixture() 前缀
//   4) <os tmpdir>/metaf-src-*           —— scaffold-upgrade 测试的升级源夹具（makeTmp('metaf-src-')）
// 以上前缀经 grep 确认为 test/ 夹具专用（lib/、bin/ 不创建任何 /tmp 临时目录）。
// 白名单以外的路径一律不删；符号链接导致真实路径越界的候选一律跳过并记录，不跟随删除。
// 并发安全：默认跳过最近 3 分钟内仍被修改的候选（可能属于同机并发运行的测试进程），
// 避免 A 的 pretest 删掉 B 正在用的夹具；--force 强制全清（串行收尾用）。
//
// 用法：
//   node scripts/clean-tmp.mjs            # 清理并输出摘要（跳过刚创建的）
//   node scripts/clean-tmp.mjs --force    # 忽略并发保护，强制全清
//   node scripts/clean-tmp.mjs --dry-run  # 只统计将清理什么
//   node scripts/clean-tmp.mjs --json     # 机器可读输出（Before/After 实测用）
//
// 由 package.json 的 pretest 调用：npm test 会先清残留，再跑测试。

import { existsSync, lstatSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
// 只允许清理 meta-forge 测试自己创建的 OS 临时目录前缀。
export const OS_TMP_PREFIXES = ['metaf-test-', 'metaf-fixture-', 'metaf-src-'];
// 并发保护：最近 3 分钟内被修改的候选视为「可能仍在用」，默认跳过（--force 绕过）。
export const DEFAULT_GRACE_MS = 3 * 60 * 1000;

const SELF = fileURLToPath(import.meta.url);

function tryRealpath(target) {
  try {
    return realpathSync(target);
  } catch (err) {
    return null;
  }
}

function sizeOf(target) {
  let total = 0;
  const visit = (current) => {
    let stat;
    try {
      stat = lstatSync(current);
    } catch (err) {
      return;
    }
    if (stat.isSymbolicLink()) return; // 不跟随符号链接。
    if (stat.isDirectory()) {
      let names;
      try {
        names = readdirSync(current);
      } catch (err) {
        return;
      }
      for (const name of names) visit(join(current, name));
      return;
    }
    total += stat.size;
  };
  visit(target);
  return total;
}

function makeBucket(path) {
  return { path, existed: false, removed: 0, bytes: 0, skipped: [], errors: [] };
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return (unit === 0 ? String(Math.round(value)) : value.toFixed(1)) + ' ' + units[unit];
}

// 清理 <repoRoot>/test/.tmp（仓库内历史残留）。
export function cleanRepoTestTmp(repoRoot = REPO_ROOT, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);
  const graceMs = options.graceMs === undefined ? DEFAULT_GRACE_MS : options.graceMs;
  const expected = join(resolve(repoRoot), 'test', '.tmp');
  const result = makeBucket(expected);
  if (!existsSync(expected)) return result;
  result.existed = true;

  const repoReal = tryRealpath(resolve(repoRoot));
  const baseReal = tryRealpath(expected);
  // 白名单校验：真实路径必须正好是 <repo真实路径>/test/.tmp，防止 .tmp 是符号链接时越界删除。
  const allowed = repoReal !== null && baseReal !== null && baseReal === join(repoReal, 'test', '.tmp');
  if (!allowed) {
    result.skipped.push(expected + '（真实路径不在白名单内，跳过）');
    return result;
  }

  try {
    result.removed = readdirSync(baseReal).length;
  } catch (err) {
    result.errors.push(expected + '：' + (err && err.message ? err.message : String(err)));
    return result;
  }
  // 并发保护：刚被写过的 test/.tmp 可能属于并发测试进程，默认不删。
  if (!force && graceMs > 0) {
    let mtimeMs = 0;
    try {
      mtimeMs = statSync(baseReal).mtimeMs;
    } catch (err) {
      mtimeMs = 0;
    }
    if (mtimeMs > 0 && Date.now() - mtimeMs < graceMs) {
      result.removed = 0;
      result.skipped.push(expected + '（最近 ' + Math.round(graceMs / 60000) + ' 分钟内被修改，可能被并发测试占用，跳过；--force 可强制清理）');
      return result;
    }
  }
  result.bytes = sizeOf(baseReal);
  if (dryRun) return result;
  try {
    rmSync(baseReal, { recursive: true, force: true });
  } catch (err) {
    result.removed = 0;
    result.bytes = 0;
    result.errors.push(expected + '：' + (err && err.message ? err.message : String(err)));
  }
  return result;
}

// 清理 OS 临时目录下的 meta-forge 测试残留（metaf-test-* / metaf-fixture-*）。
export function cleanOsTmp(options = {}) {
  const root = options.tmpRoot || tmpdir();
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);
  const graceMs = options.graceMs === undefined ? DEFAULT_GRACE_MS : options.graceMs;
  const prefixes = Array.isArray(options.prefixes) && options.prefixes.length ? options.prefixes : OS_TMP_PREFIXES;
  const result = { path: root, prefixes: [...prefixes], removed: [], bytes: 0, skipped: [], errors: [] };

  const rootReal = tryRealpath(root);
  if (rootReal === null) {
    result.errors.push(root + '：临时目录不可用');
    return result;
  }
  let names;
  try {
    names = readdirSync(rootReal);
  } catch (err) {
    result.errors.push(root + '：' + (err && err.message ? err.message : String(err)));
    return result;
  }

  for (const name of names.sort()) {
    if (!prefixes.some((prefix) => name.startsWith(prefix))) continue;
    const candidate = join(rootReal, name);
    const candidateReal = tryRealpath(candidate);
    // 白名单校验：必须真实地是 <os tmpdir 真实路径>/<允许前缀> 的目录，且不是指向别处的符号链接。
    const allowed = candidateReal !== null
      && dirname(candidateReal) === rootReal
      && prefixes.some((prefix) => basename(candidateReal).startsWith(prefix));
    if (!allowed) {
      result.skipped.push(candidate + '（真实路径不在白名单内，跳过）');
      continue;
    }
    // 并发保护：刚被写过的候选可能属于并发测试进程，默认不删。
    if (!force && graceMs > 0) {
      let mtimeMs = 0;
      try {
        mtimeMs = lstatSync(candidateReal).mtimeMs;
      } catch (err) {
        mtimeMs = 0;
      }
      if (mtimeMs > 0 && Date.now() - mtimeMs < graceMs) {
        result.skipped.push(candidate + '（最近 ' + Math.round(graceMs / 60000) + ' 分钟内被修改，可能被并发测试占用，跳过；--force 可强制清理）');
        continue;
      }
    }
    const bytes = sizeOf(candidateReal);
    if (!dryRun) {
      try {
        rmSync(candidateReal, { recursive: true, force: true });
      } catch (err) {
        result.errors.push(candidate + '：' + (err && err.message ? err.message : String(err)));
        continue;
      }
    }
    result.removed.push(name);
    result.bytes += bytes;
  }
  return result;
}

// 一次清理全部白名单范围；返回机器可读的 Before/After 数字。
export function cleanTmp(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);
  const graceMs = options.graceMs === undefined ? DEFAULT_GRACE_MS : options.graceMs;
  const repoTestTmp = cleanRepoTestTmp(options.repoRoot || REPO_ROOT, { dryRun, force, graceMs });
  const osTmp = cleanOsTmp({ tmpRoot: options.tmpRoot, prefixes: options.prefixes, dryRun, force, graceMs });
  const totalRemoved = repoTestTmp.removed + osTmp.removed.length;
  const totalBytes = repoTestTmp.bytes + osTmp.bytes;
  return { dryRun, force, graceMs, repoTestTmp, osTmp, totalRemoved, totalBytes };
}

function main(argv) {
  const dryRun = argv.includes('--dry-run');
  const force = argv.includes('--force');
  const json = argv.includes('--json');
  const result = cleanTmp({ dryRun, force });
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const verb = dryRun ? '待清理' : '已清理';
  const repo = result.repoTestTmp;
  if (!repo.existed) {
    console.log('[clean-tmp] test/.tmp：无残留（' + repo.path + '）');
  } else if (repo.errors.length === 0) {
    console.log('[clean-tmp] test/.tmp：' + verb + ' ' + repo.removed + ' 项 / ' + formatBytes(repo.bytes) + '（' + repo.path + '）');
  } else {
    console.log('[clean-tmp] test/.tmp：清理失败（' + repo.path + '）');
  }

  const os = result.osTmp;
  if (os.removed.length === 0 && os.errors.length === 0) {
    console.log('[clean-tmp] ' + os.path + ' 残留：无残留（前缀 ' + os.prefixes.join(', ') + '）');
  } else {
    console.log('[clean-tmp] ' + os.path + ' 残留：' + verb + ' ' + os.removed.length + ' 个目录 / ' + formatBytes(os.bytes) + '（前缀 ' + os.prefixes.join(', ') + '）');
  }

  for (const item of [...repo.skipped, ...os.skipped]) console.log('[clean-tmp] 跳过：' + item);
  for (const item of [...repo.errors, ...os.errors]) console.warn('[clean-tmp] 警告：' + item);
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) main(process.argv.slice(2));

import { copyFileSync, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from '../core/args.mjs';
import { usageError, runtimeError, validationError } from '../core/errors.mjs';
import { toPosix, writeJson, writeText } from '../core/util.mjs';
import * as shared from './shared.mjs';
import { diagnose } from './doctor.mjs';

export const help = [
  'metaf upgrade · 升级 vendored kit（sha256 清单保护本地修改）',
  '',
  '用法：metaf upgrade [--check] [--dry-run] [--source <meta-forge>] [--force] [--json]',
  '',
  '  --check         只报告版本/漂移/合并/冲突，不写文件（exit 0，漂移为 warning）',
  '  --dry-run       列出将变动的 kit 文件（含自动合并/冲突），不写文件',
  '  --source <dir>  MetaForge 源仓库路径；缺省用 .metaf/config.json 的 sourcePath，',
  '                  或当前运行 kit（在源仓库运行 upgrade --repo <目标> 时）',
  '  --force         覆盖本地修改过的 kit 文件，并允许降级',
  '',
  '目标定位：--repo <目标> 优先；否则从 cwd 向上找 .metaf/config.json。',
  '受管文件：metaf/{bin,lib,VERSION,templates}/**（通过 .metaf/manifest.json 的 sha256 检测本地修改）。',
  '默认拒绝覆盖本地修改；v0.3 起对「本地修改 + 上游更新」用 .metaf/base 基线做行级三方合并，',
  '冲突保留本地并把上游候选写到 .metaf/conflicts/<相对路径>；升级后刷新 .metaf/base 并跑 doctor 摘要。',
  '',
  '示例：metaf upgrade --repo ../my-app --source ../meta-forge --check',
  '退出码：0 成功；1 目标未接入/拒绝降级/缺清单；2 用法错误；3 运行时错误'
].join('\n');

function countActions(actions) {
  const counts = { add: 0, update: 0, keep: 0, conflict: 0, delete: 0, 'delete-conflict': 0, merge: 0 };
  for (const item of actions) counts[item.action] = (counts[item.action] || 0) + 1;
  return counts;
}

function conflictCount(counts) {
  return counts.conflict + counts['delete-conflict'];
}

const ACTION_LABELS = {
  add: '新增',
  update: '更新',
  keep: '不变',
  merge: '自动合并（本地+上游改动不重叠）',
  conflict: '冲突：本地修改（默认保留）',
  delete: '删除（上游已移除）',
  'delete-conflict': '冲突：上游已移除但本地有修改（默认保留）'
};

const ACTION_MARKS = { add: '+', update: '~', keep: '=', merge: '⇄', conflict: '!', delete: '-', 'delete-conflict': '!' };

function resolveTarget(ctx, globals) {
  const cwd = ctx.cwd || process.cwd();
  if (globals.repo) return resolve(cwd, globals.repo);
  if (ctx.root) return ctx.root;
  const found = shared.findInstallRoot(cwd);
  return found || resolve(cwd);
}

function resolveSource(ctx, target, options) {
  const cwd = ctx.cwd || process.cwd();
  if (options.source) {
    return { root: resolve(cwd, options.source), origin: '--source' };
  }
  const meta = shared.readMetafConfig(target);
  const recorded = meta && meta.sourcePath ? meta.sourcePath : null;
  if (recorded && existsSync(recorded)) {
    return { root: recorded, origin: '.metaf/config.json sourcePath' };
  }
  const kitRoot = ctx.kit.root;
  if (kitRoot && resolve(kitRoot) !== resolve(join(target, 'metaf'))) {
    return { root: kitRoot, origin: '当前运行 kit' };
  }
  return { root: null, origin: null };
}

function planUpgrade(sourceRoot, target, manifest, force) {
  const kitDir = join(target, 'metaf');
  const manifestFiles = manifest && manifest.files ? manifest.files : {};
  const sourceFiles = [];
  for (const entry of shared.KIT_ENTRIES) {
    const source = join(sourceRoot, entry);
    if (!existsSync(source)) continue;
    const files = statSync(source).isDirectory() ? shared.walkFiles(source) : [source];
    sourceFiles.push(...files);
  }
  const actions = [];
  const planned = new Set();
  const relOf = (abs) => toPosix(relative(sourceRoot, abs));
  for (const abs of sourceFiles) {
    const rel = relOf(abs);
    planned.add(rel);
    const sourceHash = shared.sha256FileHex(abs);
    const targetFile = join(kitDir, rel.split('/').join('/'));
    const expected = Object.prototype.hasOwnProperty.call(manifestFiles, rel) ? manifestFiles[rel] : null;
    if (!existsSync(targetFile)) {
      actions.push({ file: rel, action: 'add', sourceHash });
      continue;
    }
    const currentHash = shared.sha256FileHex(targetFile);
    if (currentHash === sourceHash) {
      actions.push({ file: rel, action: 'keep', sourceHash, expected });
      continue;
    }
    const baseBuffer = shared.readBaseBuffer(target, rel);
    if (!baseBuffer) {
      // 无 .metaf/base 的旧项目（及二进制文件）：退回 v0.2 整文件保留行为。
      if (expected && currentHash !== expected) {
        actions.push({ file: rel, action: 'conflict', sourceHash, expected, reason: '本地修改' });
      } else if (expected && currentHash === expected) {
        actions.push({ file: rel, action: 'update', sourceHash, expected });
      } else {
        actions.push({ file: rel, action: 'conflict', sourceHash, expected: null, reason: '未在清单中' });
      }
      continue;
    }
    const baseHash = shared.sha256FileHex(shared.baseFileOf(target, rel));
    if (baseHash === sourceHash) {
      // 上游自基线后未变：本地修改保留（v0.2 语义）；上次合并已接受时视为不变（二次升级幂等）。
      if (currentHash === expected) {
        actions.push({ file: rel, action: 'keep', sourceHash, expected, merged: true });
      } else {
        actions.push({ file: rel, action: 'conflict', sourceHash, expected, reason: '本地修改（上游未变）' });
      }
      continue;
    }
    if (currentHash === baseHash) {
      actions.push({ file: rel, action: 'update', sourceHash, expected });
      continue;
    }
    if (force) {
      actions.push({ file: rel, action: 'conflict', sourceHash, expected, reason: '双方修改（--force 覆盖）' });
      continue;
    }
    const localBuffer = shared.readBuffer(targetFile);
    const upstreamBuffer = shared.readBuffer(abs);
    if (shared.isBinaryBuffer(baseBuffer) || shared.isBinaryBuffer(localBuffer) || shared.isBinaryBuffer(upstreamBuffer)) {
      actions.push({ file: rel, action: 'conflict', sourceHash, expected, reason: '二进制文件或无法解码（含 NUL 字节）' });
      continue;
    }
    const merged = shared.mergeThreeWay(baseBuffer.toString('utf8'), localBuffer.toString('utf8'), upstreamBuffer.toString('utf8'));
    if (!merged.ok) actions.push({ file: rel, action: 'conflict', sourceHash, expected, reason: merged.reason });
    else actions.push({ file: rel, action: 'merge', sourceHash, expected, baseHash });
  }
  for (const rel of Object.keys(manifestFiles)) {
    if (planned.has(rel)) continue;
    const targetFile = join(kitDir, rel.split('/').join('/'));
    if (!existsSync(targetFile)) {
      continue;
    }
    const currentHash = shared.sha256FileHex(targetFile);
    const baseBuffer = shared.readBaseBuffer(target, rel);
    if (baseBuffer) {
      const baseHash = shared.sha256FileHex(shared.baseFileOf(target, rel));
      if (currentHash === baseHash) actions.push({ file: rel, action: 'delete', expected: manifestFiles[rel] });
      else actions.push({ file: rel, action: 'delete-conflict', expected: manifestFiles[rel], reason: '本地修改' });
    } else if (currentHash === manifestFiles[rel]) {
      actions.push({ file: rel, action: 'delete', expected: manifestFiles[rel] });
    } else {
      actions.push({ file: rel, action: 'delete-conflict', expected: manifestFiles[rel], reason: '本地修改' });
    }
  }
  actions.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return { sourceFiles, actions, counts: countActions(actions) };
}

export async function run(ctx, argv, globals) {
  const { options } = parseArgs(argv, { booleans: ['check', 'dry-run', 'force'] });
  const cwd = ctx.cwd || process.cwd();
  const target = resolveTarget(ctx, globals);
  if (!existsSync(target)) {
    throw usageError('目标目录不存在：' + target + '（修复：--repo <已接入项目目录>）');
  }
  const hasMeta = existsSync(join(target, '.metaf', 'config.json'));
  const hasKit = existsSync(join(target, 'metaf', 'bin', 'metaf.mjs'));
  if (!hasMeta && !hasKit) {
    throw validationError('目标不是已接入项目：' + target + ' 缺少 .metaf/config.json 与 metaf/（修复：先运行 metaf adopt --dir ' + target + '）');
  }
  const installedMeta = shared.readMetafConfig(target) || {};
  const installedVersion = installedMeta.kitVersion || shared.kitVersionOf(join(target, 'metaf')) || '0.0.0';
  const source = resolveSource(ctx, target, options);
  if (!source.root) {
    throw usageError('找不到升级源（修复：加 --source <MetaForge 仓库路径>，或在 MetaForge 源仓库运行 metaf upgrade --repo ' + target + '）');
  }
  if (resolve(source.root) === resolve(join(target, 'metaf'))) {
    throw usageError('升级源不能是目标项目内的 metaf/（修复：--source 指向 MetaForge 源仓库，或在源仓库运行 upgrade --repo <目标>）');
  }
  const sourceRoot = shared.assertKitSource(source.root);
  const sourceVersion = shared.kitVersionOf(sourceRoot) || ctx.kit.version || '0.0.0';
  const versionCmp = shared.compareVersions(sourceVersion, installedVersion);
  const drift = versionCmp > 0;
  const downgrade = versionCmp < 0;
  const manifest = shared.readManifest(target);
  const force = Boolean(options.force);
  if (!manifest && hasKit && !force) {
    throw validationError('缺少 .metaf/manifest.json，无法检测本地修改（修复：先运行 node metaf/bin/metaf.mjs adopt --dir ' + target + ' 重建清单，或加 --force 全量覆盖）');
  }
  if (downgrade && !force && !options.check && !options['dry-run']) {
    throw validationError('拒绝降级：源版本 ' + sourceVersion + ' 低于已安装 ' + installedVersion + '（修复：用正确 --source，或加 --force 允许降级）');
  }
  const plan = planUpgrade(sourceRoot, target, manifest, force);
  const conflicts = plan.actions.filter((item) => item.action === 'conflict' || item.action === 'delete-conflict');
  const versionLine = installedVersion === sourceVersion
    ? '一致（' + installedVersion + '）'
    : (drift ? installedVersion + ' → ' + sourceVersion + '（可升级）' : installedVersion + ' → ' + sourceVersion + '（源更旧：降级）');

  if (options.check) {
    const totalConflicts = conflictCount(plan.counts);
    const mergeFiles = plan.actions.filter((item) => item.action === 'merge').map((item) => item.file);
    if (globals.json) {
      process.stdout.write(JSON.stringify({
        schemaVersion: 1,
        command: 'upgrade',
        check: true,
        ok: true,
        target,
        source: { root: sourceRoot, origin: source.origin, version: sourceVersion },
        installedVersion,
        sourceVersion,
        drift,
        downgrade,
        counts: plan.counts,
        conflicts: conflicts.map((item) => ({
          file: item.file,
          reason: item.reason || '',
          action: item.action,
          candidate: item.action === 'conflict' && shared.readBaseBuffer(target, item.file)
            ? toPosix(join('.metaf', 'conflicts', item.file))
            : null
        })),
        mergeFiles,
        modified: conflicts.map((item) => item.file)
      }, null, 2) + '\n');
      return 0;
    }
    console.log('metaf upgrade --check · ' + target);
    console.log('  已安装：' + installedVersion + '（.metaf/config.json）');
    console.log('  升级源：' + sourceVersion + '（' + source.origin + '：' + sourceRoot + '）');
    console.log('  版本：' + versionLine);
    console.log('  文件：新增 ' + plan.counts.add + ' · 更新 ' + plan.counts.update + ' · 不变 ' + plan.counts.keep +
      ' · 合并 ' + plan.counts.merge + ' · 冲突 ' + totalConflicts + ' · 删除 ' + plan.counts.delete);
    console.log('  将合并 ' + plan.counts.merge + ' · 冲突 ' + totalConflicts);
    if (mergeFiles.length) {
      console.log('  可自动合并：' + mergeFiles.length + ' 个（本地与上游改动不重叠，升级时写入合并结果）');
      for (const file of mergeFiles.slice(0, 8)) console.log('    ⇄ ' + file);
      if (mergeFiles.length > 8) console.log('    … 另有 ' + (mergeFiles.length - 8) + ' 个');
    }
    if (conflicts.length) {
      console.log('  本地修改/冲突：' + conflicts.length + ' 个（默认保留；--force 覆盖）');
      for (const item of conflicts.slice(0, 8)) console.log('    ! ' + item.file + '（' + (item.reason || '本地修改') + '）');
      if (conflicts.length > 8) console.log('    … 另有 ' + (conflicts.length - 8) + ' 个');
    }
    console.log('  结论：' + (drift ? '有可用升级' : (downgrade ? '源版本更旧' : '已是最新版本')) + '（exit 0，漂移为 warning）');
    return 0;
  }

  if (options['dry-run']) {
    const totalConflicts = conflictCount(plan.counts);
    const mergeFiles = plan.actions.filter((item) => item.action === 'merge').map((item) => item.file);
    if (globals.json) {
      process.stdout.write(JSON.stringify({
        schemaVersion: 1,
        command: 'upgrade',
        dryRun: true,
        ok: true,
        target,
        source: { root: sourceRoot, origin: source.origin, version: sourceVersion },
        installedVersion,
        sourceVersion,
        drift,
        downgrade,
        counts: plan.counts,
        actions: plan.actions,
        conflicts: conflicts.map((item) => ({ file: item.file, reason: item.reason || '', action: item.action })),
        mergeFiles
      }, null, 2) + '\n');
      return 0;
    }
    console.log('metaf upgrade --dry-run · ' + target);
    console.log('  版本：' + versionLine + ' · 源：' + source.origin + ' ' + sourceRoot);
    for (const item of plan.actions.slice(0, 60)) {
      if (item.action === 'keep') continue;
      console.log('  ' + ACTION_MARKS[item.action] + ' ' + item.file + '（' + ACTION_LABELS[item.action] + (force && item.action === 'conflict' ? '；--force 覆盖' : '') + '）');
    }
    const shown = plan.actions.filter((item) => item.action !== 'keep').slice(0, 60).length;
    const total = plan.actions.filter((item) => item.action !== 'keep').length;
    if (total > shown) console.log('  … 另有 ' + (total - shown) + ' 项');
    console.log('  汇总：新增 ' + plan.counts.add + ' · 更新 ' + plan.counts.update + ' · 合并 ' + plan.counts.merge +
      ' · 冲突 ' + totalConflicts + ' · 删除 ' + plan.counts.delete + '（不写文件）');
    console.log('  将合并 ' + plan.counts.merge + ' · 冲突 ' + totalConflicts + '（不写文件）');
    return 0;
  }

  // 执行升级：写受管文件；本地修改+上游更新做行级三方合并，其余按 v0.2 语义保留/覆盖。
  const kitDir = join(target, 'metaf');
  const changed = [];
  const mergedFiles = [];
  const keptConflicts = [];
  const newManifestFiles = {};
  let candidateCount = 0;
  // 每次成功升级先清旧冲突候选，再写本轮候选（FORMATS §14：旧候选清理/覆盖）。
  shared.clearConflictCandidates(target);
  for (const item of plan.actions) {
    const targetFile = join(kitDir, item.file.split('/').join('/'));
    const sourceFile = join(sourceRoot, item.file.split('/').join('/'));
    if (item.action === 'add' || item.action === 'update') {
      mkdirSync(dirname(targetFile), { recursive: true });
      copyFileSync(sourceFile, targetFile);
      changed.push(item.file);
      newManifestFiles[item.file] = item.sourceHash;
    } else if (item.action === 'keep') {
      // 普通不变记录上游期望；上次合并已接受状态保留本机内容 hash，保证二次升级幂等。
      newManifestFiles[item.file] = item.merged ? shared.sha256FileHex(targetFile) : item.sourceHash;
    } else if (item.action === 'merge') {
      const baseBuffer = shared.readBaseBuffer(target, item.file);
      const localBuffer = shared.readBuffer(targetFile);
      const upstreamBuffer = shared.readBuffer(sourceFile);
      const merged = baseBuffer && localBuffer && upstreamBuffer && !shared.isBinaryBuffer(localBuffer)
        ? shared.mergeThreeWay(baseBuffer.toString('utf8'), localBuffer.toString('utf8'), upstreamBuffer.toString('utf8'))
        : { ok: false, reason: '无法读取三方内容' };
      if (merged.ok) {
        writeText(targetFile, merged.text);
        changed.push(item.file);
        mergedFiles.push(item.file);
        // 记录合并后的本机内容 hash：二次 upgrade 视为已接受，不再误判为本地修改（幂等）。
        newManifestFiles[item.file] = shared.sha256Text(merged.text);
      } else {
        keptConflicts.push(item.file);
        if (upstreamBuffer) {
          shared.writeConflictCandidate(target, item.file, upstreamBuffer);
          candidateCount += 1;
        }
        newManifestFiles[item.file] = item.sourceHash;
      }
    } else if (item.action === 'conflict') {
      if (force) {
        mkdirSync(dirname(targetFile), { recursive: true });
        copyFileSync(sourceFile, targetFile);
        changed.push(item.file);
        newManifestFiles[item.file] = item.sourceHash;
      } else {
        keptConflicts.push(item.file);
        // 有 .metaf/base 的三方合并冲突写上游候选；无 base 的旧项目保持 v0.2 行为（只保留本地）。
        if (shared.readBaseBuffer(target, item.file)) {
          const upstreamBuffer = shared.readBuffer(sourceFile);
          if (upstreamBuffer) {
            shared.writeConflictCandidate(target, item.file, upstreamBuffer);
            candidateCount += 1;
          }
        }
        // 基线仍记为上游期望内容，下次仍能识别本地修改。
        newManifestFiles[item.file] = item.sourceHash;
      }
    } else if (item.action === 'delete' || item.action === 'delete-conflict') {
      if (item.action === 'delete' || force) {
        unlinkSync(targetFile);
        changed.push(item.file + '（删除）');
      } else {
        keptConflicts.push(item.file);
        newManifestFiles[item.file] = item.expected;
      }
    }
  }
  const sortedManifest = {};
  for (const key of Object.keys(newManifestFiles).sort()) sortedManifest[key] = newManifestFiles[key];
  const newManifest = { schemaVersion: 1, files: sortedManifest };
  writeJson(join(target, '.metaf', 'manifest.json'), newManifest);
  writeJson(join(target, '.metaf', 'config.json'), {
    schemaVersion: 1,
    kitVersion: sourceVersion,
    installedAt: shared.nowLocalIso(),
    sourcePath: sourceRoot.split('\\').join('/'),
    template: installedMeta.template || null,
    manifestVersion: 1
  });

  // 升级成功后刷新 .metaf/base 基线（上游文本快照；上游已删除的文件移除快照）。
  const baseEntries = Object.keys(sortedManifest)
    .map((rel) => ({ rel, sourceFile: join(sourceRoot, rel.split('/').join('/')) }))
    .filter((entry) => existsSync(entry.sourceFile));
  const baseStats = shared.rebuildBaseSnapshot(target, baseEntries);

  const diag = diagnose(target, { currentKitRoot: sourceRoot, currentKitVersion: sourceVersion });
  const next = [
    'node metaf/bin/metaf.mjs doctor --repo ' + target,
    'node metaf/bin/metaf.mjs status --repo ' + target,
    'git add .metaf metaf && git commit -m "chore: upgrade metaf kit ' + installedVersion + ' → ' + sourceVersion + '"'
  ];

  if (globals.json) {
    process.stdout.write(JSON.stringify({
      schemaVersion: 1,
      command: 'upgrade',
      ok: true,
      target,
      source: { root: sourceRoot, origin: source.origin, version: sourceVersion },
      installedVersion,
      sourceVersion,
      drift,
      downgrade,
      counts: plan.counts,
      changed,
      merged: mergedFiles,
      conflicts: keptConflicts,
      base: { files: baseStats.written.length },
      manifestFiles: Object.keys(sortedManifest).length,
      doctor: { ok: diag.ok, summary: diag.summary, findings: diag.findings },
      next
    }, null, 2) + '\n');
    return 0;
  }

  console.log('✓ upgrade 完成：' + target);
  console.log('  版本：' + versionLine + ' · 源：' + source.origin + ' ' + sourceRoot);
  console.log('  变更文件：' + changed.length + ' 个（含自动合并 ' + mergedFiles.length + ' 个；清单 ' + Object.keys(sortedManifest).length + ' 项已更新）');
  console.log('  基线：.metaf/base/ ' + baseStats.written.length + ' 个文本文件已刷新');
  if (mergedFiles.length) {
    console.log('  ⇄ 自动合并 ' + mergedFiles.length + ' 个（本地与上游改动不重叠，已写入合并结果）：');
    for (const file of mergedFiles.slice(0, 8)) console.log('    ' + file);
    if (mergedFiles.length > 8) console.log('    … 另有 ' + (mergedFiles.length - 8) + ' 个');
  }
  if (keptConflicts.length) {
    console.log('  ⚠ 保留本地修改 ' + keptConflicts.length + ' 个（默认拒绝覆盖；--force 可强制更新）：');
    for (const file of keptConflicts.slice(0, 8)) console.log('    ! ' + file);
    if (keptConflicts.length > 8) console.log('    … 另有 ' + (keptConflicts.length - 8) + ' 个');
    if (candidateCount) console.log('  上游候选：.metaf/conflicts/<相对路径>（' + candidateCount + ' 个，人工合并后可删除）');
  }
  if (!changed.length) console.log('  已是最新（无文件变化）');
  console.log('  升级后自检：error ' + diag.summary.error + ' · warn ' + diag.summary.warn + ' · info ' + diag.summary.info);
  for (const finding of diag.findings.filter((item) => item.severity === 'error').slice(0, 5)) {
    console.log('  ✗ ' + finding.id + '：' + finding.message);
    if (finding.action) console.log('     建议：' + finding.action);
  }
  console.log('');
  console.log('下一步：');
  next.forEach((line, index) => console.log('  ' + (index + 1) + ') ' + line));
  return 0;
}

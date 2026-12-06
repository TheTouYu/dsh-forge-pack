import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { parseArgs } from '../core/args.mjs';
import { usageError, runtimeError } from '../core/errors.mjs';
import { readJson, readText, toPosix, writeJson, writeText } from '../core/util.mjs';
import { KINDS } from '../core/schema.mjs';
import * as shared from './shared.mjs';
import { diagnose } from './doctor.mjs';

export const help = [
  'metaf adopt · 已有项目补记忆层 + vendored kit（只补缺失、不覆盖源码）',
  '',
  '用法：metaf adopt --dir <已有项目> [--kind <kind>] [--name <名称>] [--force] [--json]',
  '',
  '  --dir <目录>   已有项目目录（必填；不需要是 git 仓库）',
  '  --kind <kind>  缺省沿用 project/config.json 的 kind，再缺省 generic',
  '  --name <名称>  缺省沿用 project/config.json / package.json 的 name，再缺省目录名',
  '  --force        重建 .metaf/manifest.json 与 .metaf/base/（把当前 kit 作为升级基线）',
  '',
  '只做增量：不改源码、不覆盖已有文件；AGENTS.md 约束块为追加式（已有标记块跳过）；',
  'package.json 存在时只补缺失的 metaf:* 脚本。产物：project/ 缺失文件、AGENTS 约束块、',
  'HANDOFF.md、metaf/（vendored kit）、.metaf/（版本+sha256 清单+base 三方合并基线）。',
  '',
  '示例：metaf adopt --dir ../xiangqi-master',
  '退出码：0 成功；1 校验失败；2 用法错误；3 运行时错误'
].join('\n');

function displayPath(cwd, target) {
  const rel = relative(cwd, target);
  if (!rel) return '.';
  return rel.startsWith('..') ? target : rel;
}

function tryGenerateHandoff(target) {
  const bin = join(target, 'metaf', 'bin', 'metaf.mjs');
  if (!existsSync(bin)) return 'init-template';
  const result = spawnSync(process.execPath, [bin, 'handoff', '--quiet'], {
    cwd: target,
    encoding: 'utf8',
    timeout: 30000
  });
  return result.status === 0 ? 'metaf-handoff' : 'init-template';
}

function isKnownKind(value) {
  return KINDS.includes(value);
}

export async function run(ctx, argv, globals) {
  const { options } = parseArgs(argv, { booleans: ['force'] });
  const dirArg = options.dir;
  if (!dirArg) {
    throw usageError('缺少 --dir <目录>（修复：metaf adopt --dir ../existing-project）');
  }
  if (options.kind !== undefined && !isKnownKind(options.kind)) {
    throw usageError('--kind 不合法：' + options.kind + '（可用：' + KINDS.join(' | ') + '）');
  }
  const cwd = ctx.cwd || process.cwd();
  const target = resolve(cwd, dirArg);
  if (!existsSync(target) || !statSync(target).isDirectory()) {
    throw usageError('目录不存在：' + target + '（修复：新项目用 metaf init；已有目录确认路径）');
  }
  const kitRoot = shared.assertKitSource(ctx.kit.root);
  const kitVersion = shared.kitVersionOf(kitRoot) || ctx.kit.version || '0.0.0';
  const force = Boolean(options.force);

  const existingConfig = readJson(join(target, 'project', 'config.json'), null);
  const pkgLoaded = shared.readPackageJson(join(target, 'package.json'));
  const pkg = pkgLoaded.value || null;
  const kind = options.kind || (existingConfig && isKnownKind(existingConfig.kind) ? existingConfig.kind : 'generic');
  const name = options.name || (existingConfig && existingConfig.name) || (pkg && pkg.name) || basename(target);
  const templateKind = shared.templateKindFor(kind);
  if (!existsSync(join(kitRoot, 'templates', templateKind))) {
    throw runtimeError('模板缺失：templates/' + templateKind + '（修复：确认 kit 源完整）');
  }

  const warnings = [];
  if (existingConfig && options.kind && existingConfig.kind !== options.kind) {
    warnings.push('保留已有 project/config.json（kind=' + existingConfig.kind + '，忽略 --kind=' + options.kind + '）');
  }

  const vars = shared.makeVars({
    name,
    slug: shared.slugifyName(name),
    kind,
    adapter: existingConfig && existingConfig.adapter ? existingConfig.adapter : kind,
    kitVersion,
    acceptanceSummary: 'npm test + 项目验收命令'
  });

  const changes = {
    created: [],
    skipped: [],
    appended: [],
    packageScriptsAdded: [],
    warnings
  };

  shared.ensureProjectDirs(target);

  // 1) 记忆层缺失文件（只补缺失）。
  const memoryFiles = [
    { rel: 'project/config.json', template: templateKind + '/project/config.json' },
    { rel: 'project/state.json', template: '_shared/project/state.json' },
    { rel: 'project/debt.json', template: '_shared/project/debt.json' }
  ];
  for (const item of memoryFiles) {
    const out = join(target, item.rel.split('/').join('/'));
    if (existsSync(out)) {
      changes.skipped.push(item.rel);
      continue;
    }
    writeText(out, shared.renderTemplateFile(kitRoot, item.template, vars));
    changes.created.push(item.rel);
  }

  // 2) AGENTS.md：缺失则生成；已存在则只追加约束块（幂等）。
  const agentsFile = join(target, 'AGENTS.md');
  if (!existsSync(agentsFile)) {
    writeText(agentsFile, shared.renderTemplateFile(kitRoot, '_shared/AGENTS.md', vars));
    changes.created.push('AGENTS.md');
  } else {
    const text = readText(agentsFile, '');
    if (shared.hasConstraintsBlock(text)) {
      changes.skipped.push('AGENTS.md（约束块已存在）');
    } else {
      writeText(agentsFile, shared.appendConstraintsBlock(text));
      changes.appended.push('AGENTS.md · forge:constraints 约束块');
    }
  }

  // 3) HANDOFF.md：缺失则生成。
  const handoffFile = join(target, 'HANDOFF.md');
  let handoffSource = 'existing';
  if (existsSync(handoffFile)) {
    changes.skipped.push('HANDOFF.md');
  } else {
    writeText(handoffFile, shared.renderTemplateFile(kitRoot, '_shared/HANDOFF.md', vars));
    changes.created.push('HANDOFF.md');
    handoffSource = 'init-template';
  }

  // 4) vendored kit（只补缺失文件，绝不覆盖）。
  const kitCopy = shared.copyKit(kitRoot, join(target, 'metaf'), { skipExisting: true });

  // 5) .metaf 元数据（缺失才写；--force 重建清单）。
  const metaConfig = shared.readMetafConfig(target);
  const existingManifest = shared.readManifest(target);
  let metaCreated = false;
  let manifestRebuilt = false;
  if (!metaConfig) {
    const manifest = existingManifest || shared.buildManifest(join(target, 'metaf'));
    shared.writeMetafMeta(target, {
      kitVersion,
      sourcePath: kitRoot,
      template: templateKind,
      manifest,
      installedAt: vars.generatedAt
    });
    metaCreated = true;
  } else if (force) {
    const manifest = shared.buildManifest(join(target, 'metaf'));
    writeJson(join(target, '.metaf', 'manifest.json'), manifest);
    manifestRebuilt = true;
  } else if (!existingManifest) {
    writeJson(join(target, '.metaf', 'manifest.json'), shared.buildManifest(join(target, 'metaf')));
    manifestRebuilt = true;
  }

  // 5b) v0.3 基线快照：首次写入；--force 以当前 kit 重建（upgrade 三方合并 base）。
  const hasBaseDir = existsSync(join(target, '.metaf', 'base'));
  let baseSnapshot = null;
  if (force || !hasBaseDir) {
    const baseManifest = shared.readManifest(target);
    let baseRels = baseManifest && baseManifest.files
      ? Object.keys(baseManifest.files)
      : shared.walkFiles(join(target, 'metaf')).map((abs) => toPosix(relative(join(target, 'metaf'), abs)));
    // 旧项目非 --force 接入：manifest 存的是上游期望 hash，本地改过的文件不写基线，
    // 让它们继续走 v0.2 保护路径（否则本地修改会被当成基线而在升级时被静默覆盖）。
    if (!force && existingManifest && baseManifest && baseManifest.files) {
      baseRels = baseRels.filter((rel) => {
        const installed = join(target, 'metaf', rel.split('/').join('/'));
        return existsSync(installed) && shared.sha256FileHex(installed) === baseManifest.files[rel];
      });
    }
    baseSnapshot = shared.rebuildBaseSnapshot(target, baseRels.map((rel) => ({
      rel,
      sourceFile: join(target, 'metaf', rel.split('/').join('/'))
    })));
  }

  // 6) package.json：存在时只补缺失 metaf:* 脚本。
  if (pkgLoaded.exists) {
    if (pkgLoaded.invalid) {
      warnings.push('package.json 不是合法 JSON，已跳过脚本注入（修复后重跑 adopt）');
    } else {
      const merged = shared.mergeMetafScripts(pkg, { overwrite: false });
      if (merged.added.length) {
        writeJson(join(target, 'package.json'), merged.pkg);
        changes.packageScriptsAdded.push(...merged.added);
      }
    }
  } else {
    warnings.push('未找到 package.json，跳过 metaf:* 脚本注入（非 Node 项目可忽略）');
  }

  // 7) 若 kit 中已有 handoff 命令，且刚才只用了模板，尝试 canonical 覆盖。
  if (handoffSource === 'init-template') {
    handoffSource = tryGenerateHandoff(target);
  }

  const diag = diagnose(target, { currentKitRoot: ctx.kit.root, currentKitVersion: ctx.kit.version });

  const next = [];
  if (existsSync(join(target, 'package.json')) && changes.packageScriptsAdded.length) {
    next.push('npm run metaf:status（npm 脚本已补齐）');
  } else {
    next.push('node metaf/bin/metaf.mjs status（或先补 package.json 脚本：重跑 metaf adopt）');
  }
  next.push('node metaf/bin/metaf.mjs doctor --repo ' + target);
  if (handoffSource !== 'existing') next.push('node metaf/bin/metaf.mjs handoff --repo ' + target + '（生成 HANDOFF.json 与最新交接内容）');
  next.push('读 AGENTS.md 的约束块，把客户/项目约束补进 project/config.json 后开始迭代');

  if (globals.json) {
    const payload = {
      schemaVersion: 1,
      command: 'adopt',
      ok: true,
      generatedAt: vars.generatedAt,
      name,
      kind,
      adapter: vars.adapter,
      dir: target,
      force,
      changes: {
        created: changes.created,
        appended: changes.appended,
        skipped: changes.skipped,
        packageScriptsAdded: changes.packageScriptsAdded,
        warnings,
        kit: { created: kitCopy.copied.length, skipped: kitCopy.skipped.length, version: kitVersion, template: templateKind },
        metaf: {
          created: metaCreated,
          manifestRebuilt,
          baseFiles: baseSnapshot ? baseSnapshot.written.length : 0
        }
      },
      handoffSource,
      doctor: { ok: diag.ok, summary: diag.summary, findings: diag.findings },
      next
    };
    process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
    return 0;
  }

  const displayDir = displayPath(cwd, target);
  console.log('✓ adopt 完成：' + name + '（kind=' + kind + ' · adapter=' + vars.adapter + '）');
  console.log('  目录：' + displayDir);
  const created = changes.created;
  console.log('  新增文件：' + created.length + (created.length ? ' 个（' + shared.joinLimited(created) + '）' : ''));
  if (changes.appended.length) console.log('  追加：' + changes.appended.join('；'));
  console.log('  vendored kit：新增 ' + kitCopy.copied.length + ' 个文件 · 跳过 ' + kitCopy.skipped.length + ' 个已存在（metaf ' + kitVersion + '）');
  console.log('  .metaf：' + (metaCreated ? '已写入 config.json + manifest.json' : (manifestRebuilt ? '清单已重建，config.json 保留' : '已存在，保留')));
  console.log('  .metaf/base：' + (baseSnapshot ? '已写入 ' + baseSnapshot.written.length + ' 个文本文件（三方合并基线）' : '已存在，保留'));
  if (pkgLoaded.exists) {
    console.log('  package.json：' + (changes.packageScriptsAdded.length ? '补 scripts ' + changes.packageScriptsAdded.join('、') : '无需变更（metaf:* 已齐全）'));
  } else {
    console.log('  package.json：不存在，已跳过脚本注入');
  }
  console.log('  HANDOFF：' + (handoffSource === 'existing' ? '已存在，保留' : (handoffSource === 'metaf-handoff' ? '由 metaf handoff 生成' : '由模板生成')));
  if (changes.skipped.length) console.log('  跳过（已存在）：' + changes.skipped.length + ' 项');
  for (const warning of warnings) console.log('  ⚠ ' + warning);
  console.log('  自检：error ' + diag.summary.error + ' · warn ' + diag.summary.warn + ' · info ' + diag.summary.info);
  if (!diag.ok) {
    for (const finding of diag.findings.filter((item) => item.severity === 'error').slice(0, 5)) {
      console.log('  ✗ ' + finding.id + '：' + finding.message);
      if (finding.action) console.log('     建议：' + finding.action);
    }
  }
  console.log('');
  console.log('下一步：');
  next.forEach((line, index) => console.log('  ' + (index + 1) + ') ' + line));
  return 0;
}

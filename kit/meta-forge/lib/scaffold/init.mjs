import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { parseArgs } from '../core/args.mjs';
import { usageError, runtimeError } from '../core/errors.mjs';
import { writeJson, writeText } from '../core/util.mjs';
import { ADAPTER_NAMES } from '../core/adapters.mjs';
import * as shared from './shared.mjs';
import { diagnose } from './doctor.mjs';

export const help = [
  'metaf init · 新项目脚手架 + vendored kit',
  '',
  '用法：metaf init --dir <目录> [--kind generic|game|app|lib|research|toolkit|qianxing]',
  '                  [--name <名称>] [--git-init] [--force] [--json]',
  '',
  '  --dir <目录>   目标目录（必填；非空目录需加 --force）',
  '  --kind <kind>  领域模板，缺省 generic；决定 AGENTS/验收建议/adapter',
  '  --name <名称>  项目名，缺省取目录名（字母/数字开头，只含字母数字 . _ -）',
  '  --git-init     在目标目录执行 git init（不做提交）',
  '  --force        目标目录非空时覆盖模板/kit 中的同名文件（不删除其他文件）',
  '',
  '产物：templates/<kind>/** + _shared、project/（config/state/debt/…）、AGENTS.md、',
  'HANDOFF.md、package.json 的 metaf:* 脚本、metaf/（vendored kit）、',
  '.metaf/（版本 + sha256 清单 + base/ 三方合并基线快照）。',
  '',
  '示例：metaf init --kind app --name my-app --dir ../my-app --git-init',
  '退出码：0 成功；2 用法错误；3 运行时错误'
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

export async function run(ctx, argv, globals) {
  const { options } = parseArgs(argv, { booleans: ['git-init', 'force'] });
  const dirArg = options.dir;
  if (!dirArg) {
    throw usageError('缺少 --dir <目录>（修复：metaf init --kind app --name my-app --dir ../my-app）');
  }
  const kind = options.kind || 'generic';
  if (!shared.INIT_KINDS.includes(kind)) {
    throw usageError('--kind 不合法：' + kind + '（可用：' + shared.INIT_KINDS.join(' | ') + '）');
  }
  const cwd = ctx.cwd || process.cwd();
  const target = resolve(cwd, dirArg);
  const name = options.name || basename(target);
  if (!shared.isValidName(name)) {
    throw usageError('--name 不合法：' + name + '（修复：用字母/数字开头，只含字母数字 . _ -）');
  }
  const slug = shared.slugifyName(name);
  const force = Boolean(options.force);

  if (existsSync(target) && !statSync(target).isDirectory()) {
    throw usageError('目标路径不是目录：' + target + '（修复：换一个目录，或删除该文件）');
  }
  if (existsSync(target)) {
    let entries = [];
    try {
      entries = readdirSync(target);
    } catch (err) {
      throw runtimeError('目标目录不可读：' + target + '（' + err.message + '）');
    }
    if (entries.length > 0 && !force) {
      throw usageError('目标目录非空：' + target + '（修复：加 --force 覆盖模板/kit 文件，或换一个空目录）');
    }
  }

  const kitRoot = shared.assertKitSource(ctx.kit.root);
  const kitVersion = shared.kitVersionOf(kitRoot) || ctx.kit.version || '0.0.0';
  const templateKind = shared.templateKindFor(kind);
  if (!existsSync(join(kitRoot, 'templates', templateKind))) {
    throw runtimeError('模板缺失：templates/' + templateKind + '（修复：确认 kit 源完整）');
  }
  if (shared.isInside(kitRoot, target)) {
    throw usageError('目标目录不能位于 kit 源目录内：' + target + '（换一个仓库外的目录）');
  }

  const requestedGit = Boolean(options['git-init']);
  const vars = shared.makeVars({
    name,
    slug,
    kind,
    adapter: kind,
    kitVersion,
    gitInfo: requestedGit ? '已初始化（尚无提交）' : '未初始化（可运行 git init）',
    acceptanceSummary: 'npm test + 项目验收命令'
  });

  mkdirSync(target, { recursive: true });
  shared.ensureProjectDirs(target);
  const layer = shared.copyTemplateLayer(kitRoot, templateKind, target, vars, { skipExisting: false });

  // package.json：模板自带基础字段，init 负责注入/覆盖 metaf:* 脚本。
  const pkgFile = join(target, 'package.json');
  const pkgLoaded = shared.readPackageJson(pkgFile);
  if (pkgLoaded.invalid) {
    throw runtimeError('package.json 不是合法 JSON：' + pkgFile + '（' + pkgLoaded.error + '）');
  }
  const basePkg = pkgLoaded.value || { name: slug, version: '0.1.0', private: true, type: 'module' };
  const merged = shared.mergeMetafScripts(basePkg, { overwrite: true });
  writeJson(pkgFile, merged.pkg);

  // git init（可选；失败降级为 warning，不阻塞初始化）。
  let gitInit = requestedGit;
  let gitInitError = null;
  if (requestedGit) {
    const result = spawnSync('git', ['init', '-q'], { cwd: target, encoding: 'utf8' });
    if (result.status !== 0) {
      gitInit = false;
      gitInitError = (result.stderr || result.error && result.error.message || 'git init 失败').trim();
      // 修正 HANDOFF 中的 git 描述。
      const fixed = shared.makeVars({ ...vars, gitInfo: '未初始化（git init 失败，可手动执行）' });
      const handoffText = shared.renderTemplateFile(kitRoot, '_shared/HANDOFF.md', fixed);
      writeText(join(target, 'HANDOFF.md'), handoffText);
    }
  }

  // vendored kit + .metaf 元数据（版本 + sha256 清单）。
  const kitCopy = shared.copyKit(kitRoot, join(target, 'metaf'), { skipExisting: false });
  const manifest = shared.buildManifest(join(target, 'metaf'));
  shared.writeMetafMeta(target, {
    kitVersion,
    sourcePath: kitRoot,
    template: templateKind,
    manifest,
    installedAt: vars.generatedAt
  });
  // v0.3：.metaf/base/ 上游文本快照（upgrade 行级三方合并基线，FORMATS §14）。
  const baseSnapshot = shared.rebuildBaseSnapshot(
    target,
    Object.keys(manifest.files).map((rel) => ({ rel, sourceFile: join(target, 'metaf', rel.split('/').join('/')) }))
  );

  // 若 kit 中已有 handoff 命令，则用 canonical 实现覆盖初始模板（失败保留模板）。
  const handoffSource = tryGenerateHandoff(target);

  const diag = diagnose(target, {
    currentKitRoot: join(target, 'metaf'),
    currentKitVersion: kitVersion
  });

  const displayDir = displayPath(cwd, target);
  const commit = 'git add -A && git commit -m "chore: init ' + name + '"';
  const next = [
    'cd ' + displayDir,
    'npm test',
    'npm run metaf:status',
    'npm run metaf:doctor',
    gitInit ? commit : 'git init && ' + commit,
    '读 AGENTS.md 与 HANDOFF.md，开始第一轮迭代（首张任务卡：npm run metaf -- task new --title "..."）'
  ];

  if (globals.json) {
    const payload = {
      schemaVersion: 1,
      command: 'init',
      ok: true,
      generatedAt: vars.generatedAt,
      name,
      slug,
      kind,
      adapter: kind,
      dir: target,
      gitInit,
      gitInitError,
      kit: {
        version: kitVersion,
        sourcePath: kitRoot,
        template: templateKind,
        files: kitCopy.copied.length,
        manifestFiles: Object.keys(manifest.files).length,
        baseFiles: baseSnapshot.written.length,
        handoff: handoffSource
      },
      changes: {
        created: layer.created,
        skipped: layer.skipped,
        packageScripts: { added: merged.added, changed: merged.changed, kept: merged.kept }
      },
      doctor: { ok: diag.ok, summary: diag.summary, findings: diag.findings },
      next
    };
    process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
    return 0;
  }

  console.log('✓ 已创建' + shared.KIND_LABELS[kind] + '项目 ' + name + '（kind=' + kind + ' · adapter=' + kind + '）');
  console.log('  目录：' + displayDir);
  console.log('  模板：' + layer.created.length + ' 个文件（templates/_shared + templates/' + templateKind + '）');
  console.log('  kit：metaf ' + kitVersion + '（vendored ' + kitCopy.copied.length + ' 个文件，清单 ' + Object.keys(manifest.files).length + ' 项）');
  console.log('  基线：.metaf/base/ ' + baseSnapshot.written.length + ' 个文本文件（upgrade 三方合并用）');
  console.log('  脚本：package.json 注入 metaf:* 共 ' + (merged.added.length + merged.changed.length) + ' 个');
  console.log('  HANDOFF：' + (handoffSource === 'metaf-handoff' ? '由 metaf handoff 生成' : '由 init 模板生成'));
  console.log('  自检：error ' + diag.summary.error + ' · warn ' + diag.summary.warn + ' · info ' + diag.summary.info + '（npm run metaf:doctor 查看详情）');
  if (gitInitError) console.log('  ⚠ git init 失败：' + gitInitError + '（修复：cd ' + displayDir + ' && git init）');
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

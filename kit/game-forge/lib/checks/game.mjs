// Forge Lab OS 契约检查 — game 仓库专项（LAB_OS.md §6）。
import { readJson, readText, walkFiles, extractImportSpecifiers, lineOf, exists, checkResult, skip, withFix } from './util.mjs';

const RECOMMENDED_SCRIPTS = ['forge:status', 'forge:handoff', 'forge:check'];
const LAB_FIX = '接入方式见 docs/LAB_OS.md §5/§8，或运行 npm run forge -- --help';

function readPackage(root) {
  return readJson(root, 'package.json');
}

export function gameScriptsCheck(env) {
  const id = 'game-scripts';
  const read = readPackage(env.root);
  if (!read.ok) {
    return checkResult(id, { errors: [withFix(read.error, 'game 仓库需要 package.json 的 forge:* 脚本（' + LAB_FIX + '）')] });
  }
  const pkg = read.value || {};
  if (!pkg.scripts || typeof pkg.scripts !== 'object' || Array.isArray(pkg.scripts)) {
    return checkResult(id, { errors: [withFix('package.json 缺少 scripts 对象（需要 forge:* 脚本）', LAB_FIX)] });
  }
  const forgeScripts = Object.keys(pkg.scripts)
    .filter((name) => name === 'forge' || name.startsWith('forge:'))
    .sort();
  const errors = [];
  const warnings = [];
  if (forgeScripts.length === 0) {
    errors.push(withFix('package.json 没有任何 forge:* 脚本（Lab OS 可运行入口缺失）', LAB_FIX));
  } else {
    for (const name of RECOMMENDED_SCRIPTS) {
      if (!pkg.scripts[name]) warnings.push('package.json 缺少推荐脚本 "' + name + '"（Phase 1 验收要求可运行；' + LAB_FIX + '）');
    }
  }
  return checkResult(id, {
    errors,
    warnings,
    detail: forgeScripts.length + ' 个 forge:* 脚本' + (forgeScripts.length > 0 ? '（' + forgeScripts.join(', ') + '）' : ''),
  });
}

export function gameDeepImportCheck(env) {
  const id = 'game-deep-imports';
  const files = walkFiles(env.root, '.', { extensions: ['.js', '.mjs'] });
  const errors = [];
  for (const rel of files) {
    const text = readText(env.root, rel);
    if (text === null) continue;
    for (const found of extractImportSpecifiers(text)) {
      const spec = found.spec;
      const deep = spec.startsWith('game-forge/engine/') || spec.indexOf('/game-forge/engine/') !== -1;
      if (!deep) continue;
      errors.push(withFix(
        rel + ':' + lineOf(text, found.index) + ' 深层 import "' + spec + '"（只允许 game-forge 包入口）',
        '改为 import { ... } from "game-forge"；不要穿透 engine/**（docs/LAB_OS.md §6）'
      ));
    }
  }
  return checkResult(id, { errors, detail: files.length + ' 个源文件' });
}

export function gameDeterminismCheck(env) {
  const id = 'game-determinism';
  const config = env.config || {};
  const configured = config.game && Array.isArray(config.game.deterministicDirs) ? config.game.deterministicDirs : null;
  const dirs = configured || ['src/game', 'src/content'];
  const files = [];
  for (const dir of dirs) {
    if (!exists(env.root, dir)) continue;
    for (const rel of walkFiles(env.root, dir, { extensions: ['.js', '.mjs'] })) files.push(rel);
  }
  if (files.length === 0) return skip(id, '未找到确定性源码目录（' + dirs.join(' / ') + '）');
  const errors = [];
  for (const rel of files) {
    const text = readText(env.root, rel);
    if (text === null) continue;
    const pattern = /Math\.random/g;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      errors.push(withFix(
        rel + ':' + lineOf(text, match.index) + ' 使用了 Math.random（破坏确定性）',
        '改用引擎的 createRng(seed)（见 docs/LAB_OS.md §6）'
      ));
    }
  }
  return checkResult(id, { errors, detail: files.length + ' 个玩法/内容源文件' });
}

export function gameRuntimeDepsCheck(env) {
  const id = 'game-runtime-deps';
  const read = readPackage(env.root);
  if (!read.ok) return checkResult(id, { errors: [withFix(read.error, 'game 仓库需要 package.json（' + LAB_FIX + '）')] });
  const config = env.config || {};
  const configured = config.allowedRuntimeDeps != null ? config.allowedRuntimeDeps : config.runtimeDeps;
  const whitelist = Array.isArray(configured) ? configured.filter((item) => typeof item === 'string') : [];
  const pkg = read.value || {};
  const dependencies = pkg.dependencies && typeof pkg.dependencies === 'object' ? Object.keys(pkg.dependencies).sort() : [];
  const errors = [];
  for (const dep of dependencies) {
    if (whitelist.indexOf(dep) === -1) {
      errors.push(withFix(
        'package.json dependencies 出现未登记运行时依赖 "' + dep + '"（白名单：' + (whitelist.length > 0 ? whitelist.join(', ') : '空') + '）',
        '移到 devDependencies；确需运行时依赖请更新 project/config.json 的 allowedRuntimeDeps 并经评审（零运行时依赖约束）'
      ));
    }
  }
  return checkResult(id, {
    errors,
    detail: dependencies.length + ' 个运行时依赖（白名单 ' + whitelist.length + ' 个）',
  });
}

export function gameChecks(env) {
  return [
    gameScriptsCheck(env),
    gameDeepImportCheck(env),
    gameDeterminismCheck(env),
    gameRuntimeDepsCheck(env),
  ];
}

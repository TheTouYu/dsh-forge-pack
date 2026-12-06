#!/usr/bin/env node
// dsh-forge-pack · kit/skills 同步脚本（开发工具）
//
// 把相邻仓库的最新实现同步进插件包：
//   node scripts/sync-kit.mjs [--meta ../meta-forge] [--game ../game-forge] [--dry-run]
//
// 同步范围：
//   kit/meta-forge  ← meta-forge 的 bin/lib/templates/spec/contracts/adapters/docs/scripts + README/VERSION/package.json
//   kit/game-forge  ← game-forge 的 engine/assetkit/artkit/audiokit/assets/templates/docs/bin/lib/contracts/scripts/examples
//                       + qianxing 剖面（qianxing/ suite.json）+ README/package.json
//   skills/meta-forge ← meta-forge/skill/meta-forge 的 SKILL.md + references
//   skills/game-forge ← game-forge/skill/game-forge 的 SKILL.md + references
//   skills/qianxing-forge ← game-forge/skill/qianxing-forge 的 SKILL.md + references
//
// 排除：test/ project/ experience/ metrics/ HANDOFF* .git node_modules 等开发数据。
// 目标目录先清空再复制，避免旧文件残留；--dry-run 只打印计划。
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACK_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const META_ITEMS = ['bin', 'lib', 'templates', 'spec', 'contracts', 'adapters', 'docs', 'scripts', 'README.md', 'VERSION', 'package.json'];
const GAME_ITEMS = ['engine', 'assetkit', 'artkit', 'audiokit', 'assets', 'templates', 'docs', 'bin', 'lib', 'contracts', 'scripts', 'examples', 'qianxing', 'suite.json', 'README.md', 'package.json'];
const SKILL_ITEMS = ['SKILL.md', 'references'];

function parseArgs(argv) {
  const opts = { meta: '../meta-forge', game: '../game-forge', dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--meta') opts.meta = argv[++i];
    else if (arg === '--game') opts.game = argv[++i];
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '-h' || arg === '--help') {
      console.log('用法：node scripts/sync-kit.mjs [--meta ../meta-forge] [--game ../game-forge] [--dry-run]');
      process.exit(0);
    } else {
      console.error('未知参数：' + arg);
      process.exit(2);
    }
  }
  return opts;
}

function countFiles(dir) {
  if (!existsSync(dir)) return 0;
  const stat = statSync(dir);
  if (!stat.isDirectory()) return 1;
  let n = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    n += entry.isDirectory() ? countFiles(join(dir, entry.name)) : 1;
  }
  return n;
}

function mirrorDir(srcRoot, dstRoot, items) {
  const plans = [];
  for (const item of items) {
    const src = join(srcRoot, item);
    if (!existsSync(src)) {
      plans.push({ item, src, dst: null, files: 0, missing: true });
      continue;
    }
    const dst = join(dstRoot, item);
    plans.push({ item, src, dst, files: countFiles(src), missing: false });
  }
  return plans;
}

// 插件包只收源码/文档/模板：跳过依赖、缓存、运行期产物与符号链接
// （qianxing/out 里的 L1 证据有 node_modules 链接，跟上会复刻宿主仓库）。
const SKIP_DIRS = new Set(['node_modules', '.git', '.scratch', '.work', '.qax', 'out']);

function copyTree(src, dst) {
  const stat = statSync(src);
  if (stat.isSymbolicLink()) return 0;
  if (stat.isDirectory()) {
    mkdirSync(dst, { recursive: true });
    let count = 0;
    for (const entry of readdirSync(src, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
      count += copyTree(join(src, entry.name), join(dst, entry.name));
    }
    return count;
  }
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  return 1;
}

function apply(plan, dryRun) {
  if (plan.missing) return;
  if (dryRun) return;
  rmSync(plan.dst, { recursive: true, force: true });
  mkdirSync(dirname(plan.dst), { recursive: true });
  copyTree(plan.src, plan.dst);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const metaRoot = resolve(PACK_ROOT, opts.meta);
  const gameRoot = resolve(PACK_ROOT, opts.game);
  for (const [name, root] of [['meta-forge', metaRoot], ['game-forge', gameRoot]]) {
    if (!existsSync(root)) {
      console.error('找不到 ' + name + ' 仓库：' + root);
      process.exit(2);
    }
  }
  const groups = [
    { label: 'kit/meta-forge', src: metaRoot, dst: join(PACK_ROOT, 'kit/meta-forge'), items: META_ITEMS },
    { label: 'kit/game-forge', src: gameRoot, dst: join(PACK_ROOT, 'kit/game-forge'), items: GAME_ITEMS },
    { label: 'skills/meta-forge', src: join(metaRoot, 'skill/meta-forge'), dst: join(PACK_ROOT, 'skills/meta-forge'), items: SKILL_ITEMS },
    { label: 'skills/game-forge', src: join(gameRoot, 'skill/game-forge'), dst: join(PACK_ROOT, 'skills/game-forge'), items: SKILL_ITEMS },
    { label: 'skills/qianxing-forge', src: join(gameRoot, 'skill/qianxing-forge'), dst: join(PACK_ROOT, 'skills/qianxing-forge'), items: SKILL_ITEMS },
  ];
  let total = 0;
  for (const group of groups) {
    console.log('== ' + group.label);
    for (const plan of mirrorDir(group.src, group.dst, group.items)) {
      if (plan.missing) {
        console.warn('  跳过（仓库缺少）：' + plan.item);
        continue;
      }
      total += plan.files;
      console.log('  ' + (opts.dryRun ? '[dry-run] ' : '') + plan.item + '  ' + plan.files + ' 文件');
      apply(plan, opts.dryRun);
    }
  }
  console.log('完成：' + (opts.dryRun ? '（dry-run，未写入）' : '已同步 ' + total + ' 个文件') + '；下一步跑 npm test。');
}

main();

#!/usr/bin/env node
// dsh-forge-pack · 新工程入口
//
//   node scripts/init.mjs --kind game --dir ../my-game     # 新游戏（Lab OS + forge-kit + 可玩示例）
//   node scripts/init.mjs --kind qianxing --dir ../my-qx   # 千星奇域游戏（Lab OS + 套件 qianxing 剖面 + 宿主探测）
//   node scripts/init.mjs --kind app --dir ../my-app       # 其他领域（metaf init，自动 vendored kit）
//   node scripts/init.mjs --adopt ../existing-repo         # 给已有仓库补记忆层
//
// 目标目录必须在套件目录之外。现有文件默认不覆盖，--force 才覆盖模板/kit 同名文件。
import { spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACK_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const METAF = join(PACK_ROOT, 'kit', 'meta-forge', 'bin', 'metaf.mjs')
const GAME_FORGE = join(PACK_ROOT, 'kit', 'game-forge')
const KINDS = ['generic', 'game', 'qianxing', 'app', 'lib', 'research', 'toolkit']

const FORGE_SCRIPTS = {
  forge: 'node forge-kit/bin/forge.mjs',
  'forge:status': 'node forge-kit/bin/forge.mjs status',
  'forge:handoff': 'node forge-kit/bin/forge.mjs handoff',
  'forge:retro': 'node forge-kit/bin/forge.mjs retro',
  'forge:task': 'node forge-kit/bin/forge.mjs task',
  'forge:check': 'node forge-kit/bin/forge.mjs check',
  'forge:feedback': 'node forge-kit/bin/forge.mjs feedback',
  'forge:experience': 'node forge-kit/bin/forge.mjs experience',
  'experience:check': 'node forge-kit/bin/forge.mjs experience scan . --gate',
}

const GAME_TEMPLATE = join(GAME_FORGE, 'templates', 'game')

// 游戏项目额外需要的生产线脚本（模板 package.json 里的工具入口）
const TEMPLATE_SCRIPTS = {
  'art:generate': 'node tools/art-generate.mjs',
  'art:review': 'node tools/art-review.mjs',
  'art:slice': 'node tools/art-slice.mjs',
  'media:ingest': 'node tools/media-ingest.mjs',
  'story:check': 'node tools/story-check.mjs',
  'content:check': 'node tools/content-check.mjs',
}

function usage() {
  return [
    'dsh-forge-pack · 新工程入口',
    '',
    '用法：',
    '  node scripts/init.mjs --kind game --dir <目录> [--name <名称>] [--git-init] [--force]',
    '  node scripts/init.mjs --kind qianxing --dir <目录> [--name <名称>] [--git-init] [--force]',
    '  node scripts/init.mjs --kind <generic|app|lib|research|toolkit> --dir <目录> [...]',
    '  node scripts/init.mjs --adopt <已有仓库>',
    '',
    '  --kind <kind>   领域模板（默认 generic）；game / qianxing 会额外铺好内置套件 forge-kit/',
    '  --dir <目录>    新项目目录（必须在套件目录之外）',
    '  --name <名称>   项目名；缺省取目录名',
    '  --git-init      在目标目录 git init（不做提交）',
    '  --force         目标目录非空时覆盖模板/kit 同名文件（不删除其他文件）',
    '',
    '  --adopt <目录>  只给已有仓库补 Lab OS 记忆层（metaf adopt，不动源码）',
    '',
    '示例：',
    '  node scripts/init.mjs --kind game --dir /root/workspace/my-game --name my-game --git-init',
  ].join('\n')
}

function parseArgs(argv) {
  const opts = { adopt: null, kind: 'generic', dir: null, name: null, gitInit: false, force: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--adopt') opts.adopt = argv[++i]
    else if (arg === '--kind') opts.kind = argv[++i]
    else if (arg === '--dir') opts.dir = argv[++i]
    else if (arg === '--name') opts.name = argv[++i]
    else if (arg === '--git-init') opts.gitInit = true
    else if (arg === '--force') opts.force = true
    else if (arg === '-h' || arg === '--help') opts.help = true
    else throw new Error('未知参数：' + arg)
  }
  return opts
}

function runMetaf(args, cwd) {
  const result = spawnSync(process.execPath, [METAF, ...args], { cwd, stdio: 'inherit' })
  if (result.error) throw new Error('无法运行内置 metaf：' + result.error.message)
  if (result.status !== 0) throw new Error('内置 metaf 退出码 ' + result.status)
}

function patchTextFile(file, replacements) {
  if (!existsSync(file)) return
  let text = readFileSync(file, 'utf8')
  let changed = false
  for (const [from, to] of replacements) {
    if (text.includes(from)) { text = text.split(from).join(to); changed = true }
  }
  if (changed) writeFileSync(file, text)
}

/** Copy the playable mini example and retarget it at the project's forge-kit. */
function copyMiniExample(target) {
  const src = join(GAME_FORGE, 'examples', 'mini')
  if (!existsSync(src)) return false
  const dest = join(target, 'examples', 'mini')
  rmSync(dest, { recursive: true, force: true })
  cpSync(src, dest, { recursive: true })
  const retarget = [
    ['../../engine/', '../../forge-kit/engine/'],
    ['../../assets/', '../../forge-kit/assets/'],
  ]
  for (const entry of readdirSync(dest)) {
    if (/\.(mjs|js|html|md)$/.test(entry)) patchTextFile(join(dest, entry), retarget)
  }
  return true
}

function writeForgeScripts(target) {
  const pkgFile = join(target, 'package.json')
  if (!existsSync(pkgFile)) throw new Error('目标目录缺少 package.json，不是 metaf init 产物：' + target)
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
  pkg.scripts = { ...(pkg.scripts || {}), ...FORGE_SCRIPTS, serve: 'python3 -m http.server 5173' }
  writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n')
}

/** 把模板里的文件按「不存在才复制」合并进新项目，避免覆盖 metaf init 产物。 */
function copyMissingDir(src, dst) {
  if (!existsSync(src)) return 0
  let copied = 0
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const from = join(src, entry.name)
    const to = join(dst, entry.name)
    if (entry.isDirectory()) copied += copyMissingDir(from, to)
    else if (!existsSync(to)) {
      mkdirSync(dirname(to), { recursive: true })
      copyFileSync(from, to)
      copied += 1
    }
  }
  return copied
}

/** 给游戏项目补齐生产线工具、内容示例与脚本入口（美术/音频/叙事/内容门禁）。 */
function mergeGameTemplate(target) {
  let copied = 0
  copied += copyMissingDir(join(GAME_TEMPLATE, 'tools'), join(target, 'tools'))
  copied += copyMissingDir(join(GAME_TEMPLATE, 'src', 'content'), join(target, 'src', 'content'))
  const pkgFile = join(target, 'package.json')
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
  pkg.scripts = { ...(pkg.scripts || {}), ...TEMPLATE_SCRIPTS }
  writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n')
  return copied
}

/** Lay out the bundled GameForge kit inside a freshly created Lab OS project. */
function wireGameForge(target) {
  const kitDest = join(target, 'forge-kit')
  rmSync(kitDest, { recursive: true, force: true })
  cpSync(GAME_FORGE, kitDest, { recursive: true })
  writeForgeScripts(target)
  const templateFiles = mergeGameTemplate(target)
  const hasMini = copyMiniExample(target)
  return { kitDest, hasMini, templateFiles }
}

/** Lay out the bundled suite for a qianxing project (same kit, qianxing profile). */
function wireQianxing(target) {
  const kitDest = join(target, 'forge-kit')
  rmSync(kitDest, { recursive: true, force: true })
  cpSync(GAME_FORGE, kitDest, { recursive: true })
  writeForgeScripts(target)
  const pkgFile = join(target, 'package.json')
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
  pkg.scripts = {
    ...(pkg.scripts || {}),
    'forge:qianxing': 'node forge-kit/bin/forge.mjs qianxing',
    qianxing: 'node forge-kit/bin/forge.mjs qianxing',
    'qianxing:host': 'node forge-kit/bin/forge.mjs qianxing host detect',
    'qianxing:build': 'node forge-kit/bin/forge.mjs qianxing build .',
    'qianxing:validate': 'node forge-kit/bin/forge.mjs qianxing validate . --gate',
  }
  writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n')
  return { kitDest }
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) { console.log(usage()); return }
  if (opts.adopt) {
    const dir = resolve(opts.adopt)
    if (!existsSync(dir)) throw new Error('目标目录不存在：' + dir)
    runMetaf(['adopt', '--dir', dir], dir)
    console.log('\n✓ 已为已有仓库补上 Lab OS 记忆层：' + dir)
    return
  }

  if (!opts.dir) { console.error(usage()); process.exitCode = 2; return }
  if (!KINDS.includes(opts.kind)) throw new Error('--kind 不合法：' + opts.kind + '（可用：' + KINDS.join(' | ') + '）')
  const target = resolve(opts.dir)
  if (target === PACK_ROOT || target.startsWith(PACK_ROOT + '/')) {
    throw new Error('目标目录不能位于插件/套件目录内：' + target)
  }

  const metafArgs = ['init', '--kind', opts.kind, '--dir', target]
  if (opts.name) metafArgs.push('--name', opts.name)
  if (opts.gitInit) metafArgs.push('--git-init')
  if (opts.force) metafArgs.push('--force')
  mkdirSync(dirname(target), { recursive: true })
  runMetaf(metafArgs, PACK_ROOT)

  if (opts.kind === 'qianxing') {
    const wired = wireQianxing(target)
    console.log('\n✓ 千星奇域游戏项目已创建：' + target)
    console.log('  · Lab OS 记忆层：project/ · metaf/（vendored）· 首张任务卡')
    console.log('  · 套件（qianxing 剖面）：forge-kit/（forge qianxing / 知识库 / 客户端 Lua / 资源目录）')
    console.log('  · 宿主配置：qianxing.config.json（hostRoot 为空时用 QIANXING_HOST_ROOT；缺宿主会明确报错）')
    console.log('  · 脚本：npm run qianxing:host / qianxing:build / qianxing:validate / forge:status')
    console.log('\n下一步：')
    console.log('  1) 读 AGENTS.md / HANDOFF.md；按 docs/GAME-BRIEF.md 立项（先设计再写 Lua）')
    console.log('  2) 配宿主：export QIANXING_HOST_ROOT=/path/to/genshin-ts 或编辑 qianxing.config.json')
    console.log('  3) npm run qianxing:host && npm run qianxing:build')
    return
  }

  if (opts.kind !== 'game') {
    console.log('\n✓ 完成：' + target)
    console.log('  内置 MetaForge kit 已 vendored 到 metaf/；先跑 npm test、npm run metaf:status。')
    return
  }

  const wired = wireGameForge(target)
  console.log('\n✓ 游戏项目已创建：' + target)
  console.log('  · Lab OS 记忆层：project/ · metaf/（vendored）')
  console.log('  · 内置引擎套件：forge-kit/（engine / assets / CLI / docs）')
  if (wired.hasMini) console.log('  · 可玩起步示例：examples/mini/（npm run serve → http://127.0.0.1:5173/examples/mini/）')
  console.log('  · 生产线工具：tools/（美术生成/切图/审核、媒体入库、叙事/内容校验）+ src/content/*.example.js')
  console.log('  · 脚本：npm run forge:status / experience:check / art:generate / media:ingest / story:check / content:check')
  console.log('  · 开工手册：forge-kit/docs/KICKOFF.md（先立项：GAME-BRIEF / QUALITY-BAR / PRODUCTION-PLAN，再写玩法代码）')
  console.log('\n下一步：在新会话里说「读 AGENTS.md 和 HANDOFF.md，先按 KICKOFF 立项」，')
  console.log('game-forge 技能会接手立项、引擎、美术/音频/叙事/内容生产线与验收。')
}

try {
  main()
} catch (error) {
  console.error('\n[dsh-forge-pack] ' + (error && error.message ? error.message : error))
  process.exitCode = 2
}

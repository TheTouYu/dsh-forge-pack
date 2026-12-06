// qianxing/host/detect.mjs — 探测宿主工具链 xgenshin-ts（零依赖、只读、JSON 化）
//
// 设计约束（对应 docs/QIANXING-HOST.md）：
// - game-forge 零运行时依赖：只用 node:fs / node:child_process / node:path；
// - 探测顺序：显式 root > env QIANXING_HOST > 已知路径 > node_modules/genshin-ts（自 cwd/本模块向上）；
// - 宿主未构建不失败：dist/src/cli/gsts.js 缺失 => built=false + 构建提示；
// - 命令面以宿主源码 src/cli/gsts.ts 为准（docs 仅 fallback，硬编码列表仅兜底并告警）。
// 证据基准：xgenshin-ts master@4b2e262d（2026-12-02）；065966a4 时代的构建/编译证据保留在 host-capabilities.legacy。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url))

export const HOST_CANDIDATES = ['/root/workspace/xgenshin-ts', '/root/workspace/genshin-ts']
export const HOST_MARKERS = ['bin/gsts.mjs', 'src/cli/gsts.ts', 'src/compiler/gsts_config.ts']

// 宿主真实命令面（src/cli/gsts.ts program.command() 注册）；仅在源码不可读时作为兜底。
export const FALLBACK_COMMANDS = [
  'dev', 'maps', 'maps:rename', 'maps:create', 'maps:init', 'maps:clone', 'maps:resync',
  'assets:static-assemblies', 'assets:library-inject', 'assets:entities', 'assets:terrain',
  'assets:ui', 'assets:scripts', 'sim:import', 'client:sim', 'assets:level-variables',
  'assets:prefabs', 'assets:creations', 'assets:factions', 'assets:achievements', 'assets:gadgets',
  'assets:resources', 'assets:aux', 'assets:mounts', 'assets:node-graphs', 'assets:skill-config',
  'assets:unit-status', 'assets:skill-variables', 'assets:global-timers', 'assets:structs',
  'assets:signals', 'assets:custom-variables', 'variables:verify', 'image:import', 'image:export',
  'image:serve', 'image:games', 'image:inject', 'open', 'help',
]

// 11 类客户端控件（官方：容器节点 + 10 类；类型码=ui/src/client-kinds.ts 84-99）。
// code 为 GIA 组件类型码；container 行为容器节点 91（容器组判别=23+82，无 91）。
export const CLIENT_CONTROL_KINDS = [
  { kind: 'client-container', name: '客户端控件容器/容器节点', code: 91, cliSupported: true, officialName: 'ContainerControl', officialDocId: 'mh3qqq9xc102' },
  { kind: 'client-textbox', name: '文本框', code: 84, cliSupported: true, officialName: 'TextBoxControl', officialDocId: 'mhnltrr3g966' },
  { kind: 'client-textwindow', name: '文本视窗', code: 94, cliSupported: true, officialName: 'TextWindowControl', officialDocId: 'mhv38jig94kk' },
  { kind: 'client-image', name: '图片', code: 96, cliSupported: true, officialName: 'ImageControl', officialDocId: 'mh2oih9jou22' },
  { kind: 'client-animation', name: '界面动效', code: 98, cliSupported: true, officialName: 'UIAnimationControl', officialDocId: 'mh2iyk9fa4gy' },
  { kind: 'client-fullscreen-animation', name: '全屏界面动效', code: 99, cliSupported: true, officialName: 'FullscreenUIAnimationControl', officialDocId: 'mhbn4i09l5ns' },
  { kind: 'client-button', name: '预设按钮', code: 93, cliSupported: true, officialName: 'PresetButton', officialDocId: 'mhdbkf04v6y8' },
  { kind: 'client-keyhint', name: '按键提示', code: 95, cliSupported: true, officialName: 'UIKeyHintControl', officialDocId: 'mh265urgupye' },
  { kind: 'client-cursor-area', name: '光标检测区域', code: 85, cliSupported: true, officialName: 'CursorEventArea', officialDocId: 'mhd4fxr5v6la' },
  { kind: 'client-grid', name: '网格视窗', code: 92, cliSupported: true, officialName: 'GridScrollerControl', officialDocId: 'mhfkrr0i7gds' },
  { kind: 'client-reference', name: '模板引用控件', code: 89, cliSupported: true, officialName: 'ReferenceControl', officialDocId: 'mhucb6reudwm' },
]

function readText(file) {
  try { return readFileSync(file, 'utf8') } catch { return null }
}
function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}
function isFile(file) {
  try { return statSync(file).isFile() } catch { return false }
}
function isDir(dir) {
  try { return statSync(dir).isDirectory() } catch { return false }
}

/** 探测候选（保持顺序，去重），每项记来源便于报错。 */
export function hostCandidates(explicitRoot) {
  const out = []
  const push = (root, source) => {
    if (!root || typeof root !== 'string') return
    const abs = path.resolve(root)
    if (out.some((item) => item.root === abs)) return
    out.push({ root: abs, source })
  }
  push(explicitRoot, 'option')
  // 显式指定（detectHost({root}) / --host）即只探测它：配错要显性失败，不静默回退到默认路径
  if (explicitRoot && typeof explicitRoot === 'string' && explicitRoot.trim()) return out
  push(process.env.QIANXING_HOST, 'env')
  for (const candidate of HOST_CANDIDATES) push(candidate, 'default')
  const starts = new Set([process.cwd(), MODULE_DIR])
  for (const start of starts) {
    let dir = path.resolve(start)
    for (;;) {
      push(path.join(dir, 'node_modules', 'genshin-ts'), 'node_modules')
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return out
}

function looksLikeHost(root) {
  if (!isDir(root)) return false
  if (HOST_MARKERS.some((marker) => existsSync(path.join(root, marker)))) return true
  const pkg = readJson(path.join(root, 'package.json'))
  return Boolean(pkg && typeof pkg.name === 'string' && pkg.name.includes('genshin-ts'))
}

function gitInfo(root) {
  if (!existsSync(path.join(root, '.git'))) return { commit: null, branch: null }
  const run = (args) => {
    try {
      return execFileSync('git', ['-C', root, ...args], {
        encoding: 'utf8',
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
    } catch { return null }
  }
  return {
    commit: run(['rev-parse', '--short', 'HEAD']),
    branch: run(['rev-parse', '--abbrev-ref', 'HEAD']),
  }
}

/** 从宿主源码提取 CLI 命令面；源码不可读时回退 docs，最后回退内置列表。 */
export function extractCommands(root) {
  const sourcePath = path.join(root, 'src/cli/gsts.ts')
  const source = readText(sourcePath)
  if (source) {
    const commands = []
    const re = /\.command\(\s*['"]([^'"]+)['"]\s*\)/g
    let match
    while ((match = re.exec(source)) !== null) {
      if (!commands.includes(match[1])) commands.push(match[1])
    }
    if (commands.length > 0) return { commands, source: 'src/cli/gsts.ts' }
  }
  const docsPath = path.join(root, 'docs/docs/zh/doc/cli/commands.md')
  const docs = readText(docsPath)
  if (docs) {
    const commands = []
    const re = /'gsts\s+([a-z][a-z0-9:_-]*)'/g
    let match
    while ((match = re.exec(docs)) !== null) {
      if (!commands.includes(match[1])) commands.push(match[1])
    }
    if (commands.length > 0) return { commands, source: 'docs/docs/zh/doc/cli/commands.md' }
  }
  return { commands: [...FALLBACK_COMMANDS], source: 'fallback' }
}

/** 客户端控件 / 脚本 / 模板 / 属性面的源码级支持快照（不执行宿主）。 */
export function inspectClientControls(root) {
  const kindsFile = readText(path.join(root, 'ui/src/client-kinds.ts'))
  const createFile = readText(path.join(root, 'ui/src/create.ts'))
  const donorFile = readText(path.join(root, 'ui/src/create-donors-client-controls.ts'))
  const uiCli = readText(path.join(root, 'src/cli/assets_ui.ts'))
  const containerCli = readText(path.join(root, 'src/cli/assets_ui_container.ts'))
  const scriptsCli = readText(path.join(root, 'src/cli/assets_scripts.ts'))
  const simImport = readText(path.join(root, 'src/cli/sim_import.ts'))

  const kinds = []
  if (kindsFile) {
    const re = /(\d{2,3}):\s*'(client-[a-z-]+)'/g
    let match
    while ((match = re.exec(kindsFile)) !== null) {
      kinds.push({ code: Number(match[1]), kind: match[2] })
    }
  }
  kinds.sort((a, b) => a.code - b.code)
  const donorCount = donorFile ? (donorFile.match(/kind:\s*'client-/g) ?? []).length : 0
  const containerCreate = Boolean(uiCli && uiCli.includes("'client-container'"))
  const controlCreate = Boolean(uiCli && donorFile && donorCount >= 10)
  const createKindsDeclared = Boolean(createFile && createFile.includes('CLIENT_CONTROL_KINDS'))
  const containerSubtree = Boolean(
    containerCli &&
      containerCli.includes('discover') &&
      containerCli.includes('instantiate') &&
      containerCli.includes('save-template')
  )
  const templateCreationMissing = Boolean(simImport && simImport.includes('客户端控件模板创建'))
  const scriptRegister = Boolean(scriptsCli && scriptsCli.includes('registerScriptInPayload'))
  const scriptMount = Boolean(scriptsCli && scriptsCli.includes('mountScriptInPayload'))
  const propertyUpdate = Boolean(uiCli && uiCli.includes('updateUiControl') && uiCli.includes('--font-size/--align'))

  const warnings = []
  if (!kindsFile) warnings.push('未找到 ui/src/client-kinds.ts：客户端控件类型码无法从源码确认')
  if (!uiCli) warnings.push('未找到 src/cli/assets_ui.ts：客户端控件 CLI 无法从源码确认')
  if (!donorFile) warnings.push('未找到 ui/src/create-donors-client-controls.ts：客户端控件 create donor 无法确认')
  if (!scriptsCli) warnings.push('未找到 src/cli/assets_scripts.ts：Lua 脚本资产 CLI 无法确认')
  if (templateCreationMissing) warnings.push('客户端控件模板（GIA which=70）创建仍未实现（见 src/cli/sim_import.ts 覆盖分析）')

  return {
    // 总体：create/容器子树/脚本登记已支持，属性编辑、模板创建、Lua 生成校验仍缺 => partial
    status: containerCreate && controlCreate ? 'partial' : 'missing',
    controlCount: CLIENT_CONTROL_KINDS.length,
    kinds,
    create: { container: containerCreate, controls: controlCreate, donorCount, kindsDeclared: createKindsDeclared },
    containerSubtree: { discover: containerSubtree, instantiate: containerSubtree, saveTemplate: containerSubtree },
    templateCreate: !templateCreationMissing,
    propertyUpdate,
    scriptAssets: { register: scriptRegister, mount: scriptMount },
    tween: false,
    evidence: [
      'ui/src/client-kinds.ts（类型码 84/85/89/91/92/93/94/95/96/98/99）',
      'ui/src/create.ts（CLIENT_CONTROL_KINDS 10 类）',
      'ui/src/create-donors-client-controls.ts（10 类 donor）',
      'src/cli/assets_ui.ts（create --type client-container / client-<kind>）',
      'src/cli/assets_ui_container.ts（discover / instantiate / save-template）',
      'src/cli/assets_scripts.ts（register / update / mounts / mount / unmount）',
    ],
    warnings,
  }
}

/** 同步探测实现（供 compile/inject 等同步路径使用）。 */
export function detectHostSync({ root } = {}) {
  const warnings = []
  const attempts = hostCandidates(root)
  let found = null
  for (const attempt of attempts) {
    if (!looksLikeHost(attempt.root)) continue
    found = attempt
    break
  }
  if (!found) {
    const tried = attempts.map((item) => item.root)
    return {
      schemaVersion: 1,
      found: false,
      root: null,
      source: null,
      name: 'xgenshin-ts',
      version: null,
      commit: null,
      branch: null,
      built: false,
      gstsBin: null,
      distEntry: null,
      commands: [],
      commandsSource: null,
      clientControlsSupport: null,
      attempts,
      warnings: [
        '未找到 xgenshin-ts 宿主：可用 detectHost({root}) / env QIANXING_HOST 指定；未接入时只产工程源码 + 手册，跳过编译注入',
      ],
      candidatesTried: tried,
    }
  }

  const hostRoot = found.root
  const pkg = readJson(path.join(hostRoot, 'package.json')) ?? {}
  const { commit, branch } = gitInfo(hostRoot)
  const distEntry = path.join(hostRoot, 'dist/src/cli/gsts.js')
  const gstsBin = path.join(hostRoot, 'bin/gsts.mjs')
  const built = isFile(distEntry)
  const extracted = extractCommands(hostRoot)
  const clientControlsSupport = inspectClientControls(hostRoot)

  if (!built) {
    warnings.push('宿主未构建：dist/src/cli/gsts.js 缺失 => 在宿主仓库执行 npm ci && npm run build 后才能编译/注入（本模块不代构建）')
  }
  if (!commit) warnings.push('无法读取宿主 commit（非 git 仓库或 git 不可用）：版本漂移风险需人工核对')
  if (extracted.source === 'fallback') warnings.push('未能从宿主源码/docs 提取命令面：使用内置兜底列表，可能随宿主版本漂移')
  warnings.push(...clientControlsSupport.warnings)
  if (clientControlsSupport.create.controls && !clientControlsSupport.templateCreate) {
    warnings.push('客户端控件模板（GIA which=70）创建未实现：模板批量只能手工或等宿主补齐')
  }
  if (clientControlsSupport.controlCount !== clientControlsSupport.kinds.length) {
    warnings.push(
      '宿主 ui/src/client-kinds.ts 类型码数量 ' + clientControlsSupport.kinds.length + ' 与 11 类官方控件不一致：核对宿主版本'
    )
  }

  return {
    schemaVersion: 1,
    found: true,
    root: hostRoot,
    source: found.source,
    name: typeof pkg.name === 'string' ? pkg.name : 'xgenshin-ts',
    version: typeof pkg.version === 'string' ? pkg.version : null,
    commit,
    branch,
    built,
    gstsBin: isFile(gstsBin) ? gstsBin : null,
    distEntry,
    commands: extracted.commands,
    commandsSource: extracted.source,
    clientControlsSupport,
    // 兼容旧字段：detect 用轻量矩阵视图；完整矩阵见 qianxing/knowledge/host-capabilities.json
    clientControls: CLIENT_CONTROL_KINDS.map((row) => ({
      ...row,
      hostSupport: clientControlsSupport.create.controls ? 'partial' : 'missing',
    })),
    attempts,
    warnings,
  }
}

/**
 * 异步入口（契约锁定签名）：await detectHost({ root })。
 * 实现是同步的，返回“可 await 的 thenable 对象”：同时支持 await detectHost() 与同步读字段，
 * pipeline/CLI 无论 await 与否都不会误用 Promise。JSON.stringify 只序列化字段。
 */
export function detectHost({ root } = {}) {
  let result
  try {
    result = detectHostSync({ root })
  } catch (error) {
    result = {
      schemaVersion: 1,
      found: false,
      root: null,
      commit: null,
      version: null,
      built: false,
      commands: [],
      clientControlsSupport: null,
      warnings: ['宿主探测异常（已降级）：' + (error && error.message ? error.message : String(error))],
      attempts: [],
    }
  }
  return Object.assign(Promise.resolve(result), result)
}

export const detect = detectHost
export default detectHost

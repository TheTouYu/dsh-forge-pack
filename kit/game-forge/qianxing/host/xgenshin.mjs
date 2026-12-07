// qianxing/host/xgenshin.mjs — xgenshin-ts 适配器：工程生成 / 编译 / 注入 / 产物校验（零依赖）
//
// 契约（docs/QIANXING-HOST.md）：
// - 本模块不内嵌宿主、不复制宿主实现；宿主缺失/未构建 => 结构化 unavailable（不抛未捕获异常）；
// - 真实执行 = 子进程 node <host>/bin/gsts.mjs -c <gsts.config.ts> [--noinject]；
// - env QIANXING_HOST_STUB=<dir> 时改走 stub.mjs（确定性假产物，测试/演示用）；
// - 纯函数 planClientUiCommands / planScriptCommands 只产出命令行数组，不执行，供 generate/manual/pipeline 消费。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { detectHostSync } from './detect.mjs'
import { ensureProjectBootstrap } from './bootstrap.mjs'
import { runStub, stubEnabled, stubRootDir } from './stub.mjs'

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_SUBDIR = 'host-project'
const MANIFEST_FILE = 'qianxing-project.json'
// 默认期望产物：宿主真实产物是 dist/src/game.gia（2026-12-07 P0 取证 667B + game.json 1193B），
// 不是旧的 dist/src/index.gia。用通配兜住单图 game.gia 与多图 game_<n>.gia。
const DEFAULT_EXPECTED = ['dist/**/*.gia']
const STDOUT_LIMIT = 20000

const CLIENT_KIND_BY_CLASS = {
  ContainerControl: 'client-container',
  ClientUIContainerControl: 'client-container',
  TextBoxControl: 'client-textbox',
  ClientUITextBoxControl: 'client-textbox',
  TextWindowControl: 'client-textwindow',
  ClientUITextWindowControl: 'client-textwindow',
  ImageControl: 'client-image',
  ClientUIImageControl: 'client-image',
  UIAnimationControl: 'client-animation',
  ClientUIAnimationControl: 'client-animation',
  FullscreenUIAnimationControl: 'client-fullscreen-animation',
  ClientUIFullscreenAnimationControl: 'client-fullscreen-animation',
  PresetButton: 'client-button',
  ClientUIPresetButtonControl: 'client-button',
  KeyHintControl: 'client-keyhint',
  UIKeyHintControl: 'client-keyhint',
  ClientUIKeyHintControl: 'client-keyhint',
  CursorEventArea: 'client-cursor-area',
  ClientUICursorEventAreaControl: 'client-cursor-area',
  GridScrollerControl: 'client-grid',
  ClientUIGridScrollerControl: 'client-grid',
  ReferenceControl: 'client-reference',
  ClientUIReferenceControl: 'client-reference',
}
const CLIENT_KIND_SET = new Set(Object.values(CLIENT_KIND_BY_CLASS))
const CLIENT_CLASS_ALIAS = {
  Container: 'client-container',
  TextBox: 'client-textbox',
  TextWindow: 'client-textwindow',
  Image: 'client-image',
  Animation: 'client-animation',
  FullscreenAnimation: 'client-fullscreen-animation',
  PresetButton: 'client-button',
  KeyHint: 'client-keyhint',
  CursorEventArea: 'client-cursor-area',
  GridScroller: 'client-grid',
  Reference: 'client-reference',
}

function readText(file) {
  try { return readFileSync(file, 'utf8') } catch { return null }
}
function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}
function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
}
function writeFileAndFiles(file, content, projectDir, files) {
  ensureDir(path.dirname(file))
  writeFileSync(file, content)
  files.push(path.relative(projectDir, file).replace(/\\/g, '/'))
}
function trimOutput(text) {
  const value = String(text ?? '')
  return value.length > STDOUT_LIMIT ? value.slice(-STDOUT_LIMIT) : value
}
function slugOf(value, fallback) {
  const text = String(value ?? '').trim()
  if (!text) return fallback
  const slug = text.replace(/[^0-9A-Za-z_-]+/g, '-').replace(/^-+|-+$/g, '')
  return slug || fallback
}
function listFilesRecursive(dir) {
  const out = []
  if (!existsSync(dir)) return out
  const walk = (current) => {
    for (const name of readdirSync(current).sort()) {
      const abs = path.join(current, name)
      let stat
      try { stat = statSync(abs) } catch { continue }
      if (stat.isDirectory()) walk(abs)
      else out.push(abs)
    }
  }
  walk(dir)
  return out
}
function relPosix(base, abs) {
  return path.relative(base, abs).replace(/\\/g, '/')
}
function configPathOf(projectDir) {
  const ts = path.join(projectDir, 'gsts.config.ts')
  if (existsSync(ts)) return ts
  const js = path.join(projectDir, 'gsts.config.js')
  return existsSync(js) ? js : ts
}
function configOutDir(projectDir) {
  const config = readText(configPathOf(projectDir))
  if (config) {
    const match = config.match(/outDir\s*:\s*['"]([^'"]+)['"]/)
    if (match) return path.resolve(projectDir, match[1])
  }
  return path.join(projectDir, 'dist')
}
function expectedArtifactsOf(projectDir) {
  const manifest = readJson(path.join(projectDir, MANIFEST_FILE))
  const list = Array.isArray(manifest?.expectedArtifacts) && manifest.expectedArtifacts.length > 0
    ? manifest.expectedArtifacts
    : DEFAULT_EXPECTED
  return list.map((rel) => String(rel).replace(/\\/g, '/'))
}
function globMatch(pattern, actual) {
  const escaped = String(pattern)
    .replace(/[.+^$()|[\]{}]/g, (ch) => '\\' + ch)
    .replace(/\*\*\//g, '\u0000SLASHSTAR\u0000')
    .replace(/\*\*/g, '\u0000STARSTAR\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000SLASHSTAR\u0000/g, '(?:.*/)?')
    .replace(/\u0000STARSTAR\u0000/g, '.*')
  try { return new RegExp('^' + escaped + '$').test(actual) } catch { return pattern === actual }
}
function kindOfControlClass(name) {
  const key = String(name ?? '').trim()
  if (!key) return null
  if (CLIENT_KIND_SET.has(key)) return key
  if (CLIENT_KIND_BY_CLASS[key]) return CLIENT_KIND_BY_CLASS[key]
  const alias = key.replace(/^ClientUI/, '').replace(/Control$/, '').replace(/^UI/, '')
  if (CLIENT_CLASS_ALIAS[alias]) return CLIENT_CLASS_ALIAS[alias]
  return null
}
function hostOf(options = {}) {
  if (options.host && typeof options.host === 'object' && typeof options.host.found === 'boolean') return options.host
  const root = options.hostRoot ?? (typeof options.host === 'string' ? options.host : undefined)
  return detectHostSync({ root })
}
function listArtifacts(projectDir) {
  return listFilesRecursive(configOutDir(projectDir)).sort()
}
function unavailable(reason, warnings) {
  return { ok: false, skipped: true, reason, artifacts: [], warnings: warnings ?? [] }
}
function countControls(controls) {
  if (!Array.isArray(controls)) return 0
  let total = 0
  for (const control of controls) {
    total += 1 + countControls(control?.children)
  }
  return total
}
function normalizeInject(blueprint) {
  const source = blueprint?.host?.inject ?? {}
  const warnings = []
  const pickString = (key, fallback) => {
    const value = source[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
    return fallback
  }
  const pickInt = (key, fallback, label) => {
    const value = source[key]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.trunc(value)
    warnings.push('blueprint.host.inject.' + key + ' 缺失或非法：' + label + ' 用 fallback ' + fallback + '（注入前必须按真实地图/节点图改）')
    return fallback
  }
  const gameRegion = pickString('gameRegion', 'China')
  if (gameRegion !== source.gameRegion) {
    warnings.push('blueprint.host.inject.gameRegion 未提供：fallback China（非国服请改 Global）')
  }
  return {
    inject: {
      gameRegion,
      playerId: pickInt('playerId', 0, 'playerId'),
      mapId: pickInt('mapId', 0, 'mapId'),
      nodeGraphId: pickInt('nodeGraphId', 0, 'nodeGraphId'),
    },
    warnings,
  }
}

/**
 * 生成 xgenshin-ts 工程骨架：gsts.config.ts + src/ + resources 清单 + 工程 manifest。
 * @param {object} blueprint qianxing blueprint（可缺省字段；缺 inject 会 fallback 并 WARN）
 * @param {string} outDir 产物根目录；工程落在 <outDir>/host-project
 * @returns {{projectDir:string, files:string[], warnings:string[], manifest:object}}
 */
export function createProject(blueprint, outDir, options = {}) {
  if (!outDir || typeof outDir !== 'string') {
    return { projectDir: null, files: [], warnings: ['createProject 缺少 outDir：传入产物根目录（如 qianxing/out）'], manifest: null }
  }
  const warnings = []
  const rootDir = path.resolve(outDir)
  const projectDir = options.projectDir ? path.resolve(options.projectDir) : path.join(rootDir, PROJECT_SUBDIR)
  ensureDir(path.join(projectDir, 'src'))
  const files = []
  const game = blueprint?.game ?? {}
  const gameId = typeof game.id === 'string' && game.id ? game.id : slugOf(game.name, 'game-forge-game')
  const { inject, warnings: injectWarnings } = normalizeInject(blueprint)
  warnings.push(...injectWarnings)

  const config = [
    '// 由 game-forge qianxing/host 生成（确定性产物；改动请改 blueprint/spec 后重新生成）',
    '// 宿主：xgenshin-ts（TheTouYu/genshin-ts fork）；前置：宿主仓库已构建（dist/src/cli/gsts.js 存在）。',
    "import type { GstsConfig } from 'genshin-ts'",
    '',
    'const config: GstsConfig = {',
    "  compileRoot: '.',",
    "  entries: ['./src'],",
    "  outDir: './dist',",
    '  inject: {',
    '    gameRegion: ' + JSON.stringify(inject.gameRegion) + ',',
    '    playerId: ' + inject.playerId + ',',
    '    mapId: ' + inject.mapId + ',',
    '    nodeGraphId: ' + inject.nodeGraphId + ',',
    '  },',
    '}',
    '',
    'export default config',
    '',
  ].join('\n')
  writeFileAndFiles(path.join(projectDir, 'gsts.config.ts'), config, projectDir, files)

  // 编译专用配置：宿主批量模式在 config 带 inject 时、即使 --noinject 也会 resolveGilTarget
  // 读信号注册表（xgenshin-ts src/cli/gsts.ts:614），会让纯编译依赖游戏安装目录。
  // 去掉 inject 的配置让 compileProject 在 Linux/CI（无原神安装）也可编译；注入仍走 gsts.config.ts。
  const compileConfig = [
    '// 由 game-forge qianxing/host 生成（编译专用配置，确定性产物；无 inject，可在无游戏安装的机器编译）',
    '// 注入请用 gsts.config.ts（含 inject），由 injectProject 调用。',
    "import type { GstsConfig } from 'genshin-ts'",
    '',
    'const config: GstsConfig = {',
    "  compileRoot: '.',",
    "  entries: ['./src'],",
    "  outDir: './dist',",
    '}',
    '',
    'export default config',
    '',
  ].join('\n')
  writeFileAndFiles(path.join(projectDir, 'gsts.compile.config.ts'), compileConfig, projectDir, files)

  const serverGraphs = (Array.isArray(blueprint?.nodeGraphs) ? blueprint.nodeGraphs : [])
    .filter((graph) => (graph?.side ?? 'server') !== 'client')
    .map((graph) => ({
      id: graph?.id ?? null,
      name: graph?.name ?? null,
      kind: graph?.kind ?? null,
      side: graph?.side ?? 'server',
      templateRef: graph?.templateRef ?? null,
      variables: (Array.isArray(graph?.variables) ? graph.variables : []).map((variable) => ({
        name: variable?.name ?? null,
        type: variable?.type ?? null,
      })),
    }))
  const panels = Array.isArray(blueprint?.ui) ? blueprint.ui : []
  const luaScripts = []
  for (const panel of panels) {
    const script = panel?.clientScript
    if (script && typeof script === 'object') {
      luaScripts.push({
        id: script.id ?? null,
        panel: panel?.id ?? null,
        path: script.path ?? null,
        entry: script.entry ?? null,
        hooks: Array.isArray(script.hooks) ? script.hooks.slice() : [],
      })
    }
  }
  const logicPlan = {
    schemaVersion: 1,
    kind: 'qianxing-host-logic-plan',
    note: '服务端逻辑计划：generate/project.mjs 或人工据此在 src/ 补全 gsts TS 源；本文件是宿主编译前的中间契约，不是可编译源码。',
    game: gameId,
    nodeGraphs: serverGraphs,
  }
  writeFileAndFiles(
    path.join(projectDir, 'logic-plan.json'),
    JSON.stringify(logicPlan, null, 2) + '\n',
    projectDir,
    files
  )

  const resources = {
    schemaVersion: 1,
    kind: 'qianxing-host-resources',
    note: '宿主消费的资源清单：nodeGraphs=服务端逻辑（gsts TS），lua-scripts=客户端 Lua（assets:scripts 登记），client-ui=客户端控件树（assets:ui create）。',
    resources: [
      ...serverGraphs.map((graph) => ({
        kind: 'node-graph',
        id: graph.id,
        source: 'logic-plan.json#nodeGraphs',
        owner: 'qianxing/generate/project.mjs',
        hostCommand: 'gsts -c gsts.config.ts（批量编译）',
      })),
      ...luaScripts.map((script) => ({
        kind: 'lua-script',
        id: script.id,
        panel: script.panel,
        source: script.path,
        owner: 'qianxing/generate/lua.mjs',
        hostCommand: 'gsts assets:scripts register --path <lua> && gsts assets:scripts mount --host <控件guid> --script <脚本guid>',
      })),
      ...panels.map((panel) => ({
        kind: 'client-ui',
        id: panel?.id ?? null,
        source: 'client-ui/controls.json',
        owner: 'qianxing/generate/clientui.mjs',
        hostCommand: 'gsts assets:ui create --type client-container --on layout:<ID> / create --type client-<kind> --on container:<容器节点ID>',
      })),
    ],
  }
  writeFileAndFiles(
    path.join(projectDir, 'resources.json'),
    JSON.stringify(resources, null, 2) + '\n',
    projectDir,
    files
  )

  // 不再把具体产物名固化进 manifest（旧默认 dist/src/index.gia 与宿主真实产物不符 => 假红）。
  // 空列表 = 不声明显式期望，validateArtifacts 走默认 dist/**/*.gia 通配；
  // 需要固定命名时由调用方/人工在 manifest 里填 expectedArtifacts（支持 * 与 **）。
  const expectedArtifacts = []
  const manifest = {
    schemaVersion: 1,
    kind: 'qianxing-host-project',
    generator: 'game-forge/qianxing/host',
    toolchain: 'xgenshin-ts',
    game: { id: gameId, name: typeof game.name === 'string' ? game.name : gameId },
    compileRoot: '.',
    entries: ['./src'],
    outDir: './dist',
    compileConfig: 'gsts.compile.config.ts',
    inject,
    nodeGraphs: serverGraphs,
    clientUi: { panels: panels.length, controls: panels.reduce((sum, panel) => sum + countControls(panel?.controls), 0) },
    lua: { scripts: luaScripts },
    expectedArtifacts,
  }
  writeFileAndFiles(
    path.join(projectDir, MANIFEST_FILE),
    JSON.stringify(manifest, null, 2) + '\n',
    projectDir,
    files
  )

  writeFileAndFiles(
    path.join(projectDir, 'src/index.ts'),
    [
      '// 入口占位：由 qianxing/generate/project.mjs 生成的 gsts 源应放到 src/ 并在此入口聚合。',
      '// 宿主编译前请替换本文件；保留 export {} 不会产生节点图（宿主会警告未找到入口）。',
      'export {}',
      '',
    ].join('\n'),
    projectDir,
    files
  )
  writeFileAndFiles(
    path.join(projectDir, 'src/README.md'),
    [
      '# src/ — 服务端逻辑源码（gsts TS）',
      '',
      '由 qianxing/generate/project.mjs 生成，或按 logic-plan.json 人工补全。',
      '宿主编译：node <xgenshin-ts>/bin/gsts.mjs -c <本工程>/gsts.compile.config.ts --noinject',
      '宿主注入：node <xgenshin-ts>/bin/gsts.mjs -c <本工程>/gsts.config.ts（需 inject 指向真实地图/节点图 + 游戏安装）。',
      '',
    ].join('\n'),
    projectDir,
    files
  )
  writeFileAndFiles(
    path.join(projectDir, 'README.md'),
    [
      '# 千星宿主工程（xgenshin-ts）',
      '',
      '由 GameForge qianxing 生成；GIA/GIL 编解码、地图写回、节点图编译注入、assets:* CLI 全部交给宿主。',
      '',
      '## 前置（一次性）',
      '',
      '    cd <xgenshin-ts> && npm ci && npm run build',
      '',
      '未构建时本模块只产工程源码/手册，不编译不注入。',
      '',
      '## 命令',
      '',
      '    node <xgenshin-ts>/bin/gsts.mjs -c gsts.compile.config.ts --noinject   # 纯编译（无游戏安装也可）',
      '    node <xgenshin-ts>/bin/gsts.mjs -c gsts.config.ts                      # 编译 + 注入（需游戏安装）',
      '',
      '## 产物',
      '',
      '- gsts.config.ts：compileRoot/entries/outDir/inject（由 blueprint.host.inject 生成；注入用）。',
      '- gsts.compile.config.ts：同上但无 inject（纯编译用；无游戏安装的 Linux/CI 也能编译）。',
      '- logic-plan.json：服务端节点图逻辑计划（生成器/人工据此写 src/）。',
      '- resources.json：宿主消费资源清单（node-graph/lua-script/client-ui）。',
      '- qianxing-project.json：工程 manifest（含 expectedArtifacts，供 validateArtifacts 校验）。',
      '- src/：入口占位；generate/project.mjs 生成实际 gsts 源。',
      '- 宿主命令面与客户端控件矩阵：qianxing/knowledge/host-capabilities.json。',
      '',
    ].join('\n'),
    projectDir,
    files
  )

  files.sort()
  // 外部工程三件套：package.json(type=module) / tsconfig(extends base) / node_modules/genshin-ts
  // 缺一 IR 就是空数组（2026-12-04 实证，见 docs/QIANXING-ASSEMBLY.md §9.2）。
  const bootstrap = ensureProjectBootstrap({ outDir: rootDir, hostRoot: blueprint?.host?.root, gameId })
  warnings.push(...bootstrap.warnings)
  for (const file of bootstrap.written) files.push(file)
  manifest.projectBootstrap = { written: bootstrap.written, warnings: bootstrap.warnings }

  return { projectDir, files, warnings, manifest }
}

function runStubMode(projectDir, action, options = {}) {
  const stubRoot = stubRootDir()
  const stubScript = path.join(MODULE_DIR, 'stub.mjs')
  const args = [stubScript, '--project', projectDir, '--action', action]
  if (stubRoot) args.push('--stub-root', stubRoot)
  try {
    const stdout = execFileSync(process.execPath, args, {
      cwd: projectDir,
      encoding: 'utf8',
      timeout: options.timeoutMs ?? 30000,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const lines = String(stdout).trim().split(/\r?\n/)
    const parsed = JSON.parse(lines[lines.length - 1])
    return {
      ok: true,
      stub: true,
      mode: action,
      artifacts: Array.isArray(parsed.artifacts) ? parsed.artifacts : [],
      files: Array.isArray(parsed.files) ? parsed.files : [],
      stdout: trimOutput(stdout),
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
    }
  } catch (error) {
    const fallback = runStub(projectDir, action, { stubRoot })
    return {
      ...fallback,
      mode: action,
      warnings: ['stub CLI 子进程失败，已回退进程内 stub：' + String(error?.message ?? error)],
    }
  }
}

function runHost(host, projectDir, configPath, options = {}) {
  const timeoutMs = options.timeoutMs ?? 180000
  const extraArgs = Array.isArray(options.extraArgs) ? options.extraArgs : []
  const bin = host.gstsBin ?? path.join(host.root, 'bin/gsts.mjs')
  try {
    const stdout = execFileSync(process.execPath, [bin, '-c', configPath, ...extraArgs], {
      cwd: projectDir,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return {
      ok: true,
      mode: options.mode ?? 'compile',
      exitCode: 0,
      artifacts: listArtifacts(projectDir),
      stdout: trimOutput(stdout),
      warnings: [],
    }
  } catch (error) {
    const timedOut = error?.code === 'ETIMEDOUT' || (error?.killed === true && Boolean(error?.signal))
    return {
      ok: false,
      mode: options.mode ?? 'compile',
      errorReason: timedOut ? 'timeout' : 'compile-failed',
      reason: timedOut ? 'timeout' : 'compile-failed',
      exitCode: typeof error?.status === 'number' ? error.status : null,
      artifacts: listArtifacts(projectDir),
      stdout: trimOutput(error?.stdout),
      stderr: trimOutput(error?.stderr ?? String(error?.message ?? error)),
      warnings: [
        timedOut
          ? '宿主编译超时（' + timeoutMs + 'ms）：可调大 options.timeoutMs，或在宿主目录手工复跑'
          : '宿主命令失败：检查 src/ 源码与 gsts.config.ts；宿主版本漂移时先核对 CLI 参数（docs/QIANXING-HOST.md §版本漂移）',
      ],
    }
  }
}

/**
 * 编译工程（宿主 built 时 spawn gsts -c config --noinject；stub 模式走假 CLI）。
 * 永不抛未捕获异常：宿主缺失/未构建/超时 => {ok:false, skipped?/reason, warnings}
 */
export function compileProject(projectDir, options = {}) {
  const dir = path.resolve(projectDir)
  const configPath = configPathOf(dir)
  const compileConfigPath = path.join(dir, 'gsts.compile.config.ts')
  const hasCompileConfig = existsSync(compileConfigPath)
  if (!hasCompileConfig && !existsSync(configPath)) {
    return unavailable('config-missing', ['缺少 gsts.config.ts / gsts.compile.config.ts：先调用 createProject(blueprint, outDir)'])
  }
  if (stubEnabled()) return runStubMode(dir, 'compile', options)
  const host = hostOf(options)
  if (!host.found) return unavailable('host-not-found', host.warnings)
  if (!host.built) return unavailable('host-not-built', host.warnings)
  // 编译优先用无 inject 的 gsts.compile.config.ts：宿主批量模式即便 --noinject 也会因 inject
  // 去 resolveGilTarget 读信号注册表（src/cli/gsts.ts:614），无游戏安装的机器会因此失败。
  const activeConfig = hasCompileConfig ? compileConfigPath : configPath
  const result = runHost(host, dir, activeConfig, { ...options, mode: 'compile', extraArgs: ['--noinject'] })
  return { ...result, configUsed: relPosix(dir, activeConfig) }
}

/**
 * 编译 + 注入（走 gsts.config.ts 的 inject；config 无 inject 时结构化跳过，避免宿主报错）。
 */
export function injectProject(projectDir, options = {}) {
  const dir = path.resolve(projectDir)
  const configPath = configPathOf(dir)
  if (!existsSync(configPath)) {
    return unavailable('config-missing', ['缺少 gsts.config.ts：先调用 createProject(blueprint, outDir)'])
  }
  const config = readText(configPath) ?? ''
  if (!/\binject\s*:/.test(config)) {
    return unavailable('inject-not-configured', [
      'gsts.config.ts 未配置 inject：先在 blueprint.host.inject 填 gameRegion/playerId/mapId/nodeGraphId 后重新 createProject',
    ])
  }
  if (stubEnabled()) return runStubMode(dir, 'inject', options)
  const host = hostOf(options)
  if (!host.found) return unavailable('host-not-found', host.warnings)
  if (!host.built) return unavailable('host-not-built', host.warnings)
  return runHost(host, dir, configPath, { ...options, mode: 'inject', extraArgs: [] })
}

/**
 * 校验产物：dist 下至少有 1 个 .gia，且 manifest 显式 expectedArtifacts（若声明）全部命中。
 * 默认期望 = dist/**\/*.gia：宿主真实产物是 dist/src/game.gia（2026-12-07 P0 取证：667B + game.json 1193B），
 * 旧默认 dist/src/index.gia 会把正确产物判红（假红）。manifest 显式期望支持 * 与 ** 通配。
 * @returns {{ok:boolean, artifacts:string[], missing:string[], expected:string[], gia:string[], hasGia:boolean, warnings:string[]}}
 */
export function validateArtifacts(projectDir) {
  const dir = path.resolve(projectDir)
  const warnings = []
  const expected = expectedArtifactsOf(dir)
  const artifacts = listArtifacts(dir).map((abs) => relPosix(dir, abs))
  const gia = artifacts.filter((rel) => rel.endsWith('.gia'))
  const hasGia = gia.length > 0
  const missing = expected.filter((rel) => !artifacts.some((actual) => globMatch(rel, actual)))
  const ok = missing.length === 0 && hasGia
  if (!existsSync(path.join(dir, MANIFEST_FILE))) {
    warnings.push('缺少 ' + MANIFEST_FILE + '：按默认 dist/**/*.gia 校验')
  }
  if (!hasGia) {
    warnings.push('dist 下 0 个 .gia 产物：编译未产生节点图、宿主 outDir 配置不符，或工程缺 node_modules/genshin-ts 链接（假绿判据：exit 0 不等于有产物）')
  }
  if (missing.length > 0) {
    warnings.push('预期产物缺失：' + missing.join(', ') + (hasGia ? '（已有 .gia，但 manifest 显式期望未满足）' : ''))
  }
  if (!ok && !existsSync(path.join(dir, MANIFEST_FILE)) && !hasGia) {
    warnings.push('先执行 generate + compile；宿主不可用时按 docs/QIANXING-HOST.md 手工导入步骤')
  }
  return { ok, artifacts, missing, expected, gia, hasGia, warnings }
}

/**
 * 纯函数：blueprint.ui -> gsts assets:ui create 命令规划（不执行、无副作用、确定性）。
 * 容器/控件节点 ID 在编辑器里才分配，计划阶段用 <...> 占位符，由 client-ui/mapping.md 人工替换。
 */
export function planClientUiCommands(blueprint) {
  const commands = []
  const panels = Array.isArray(blueprint?.ui) ? blueprint.ui : []
  for (const panel of panels) {
    const panelId = String(panel?.id ?? panel?.name ?? 'panel')
    const layoutRef = panel?.layoutId ?? panel?.host?.layoutId ?? '<布局ID>'
    const panelControls = Array.isArray(panel?.controls) ? panel.controls : []
    const explicitContainer = panelControls.some((control) => kindOfControlClass(control?.type) === 'client-container')
    let fallbackContainerId = null
    if (!explicitContainer) {
      fallbackContainerId = '<' + panelId + ':容器节点ID>'
      commands.push({
        cmd: 'assets:ui',
        args: ['create', '--type', 'client-container', '--on', 'layout:' + layoutRef, ...(panel?.name ? ['--name', String(panel.name)] : [])],
        phase: 'create-container',
        panel: panelId,
        note: '容器两件套（组 f502=23 + 容器节点 f502=86）；布局 f503 尾部追加',
      })
    }
    const walk = (control, parentContainerId) => {
      const kind = kindOfControlClass(control?.type)
      if (kind === 'client-container') {
        const containerId = '<' + panelId + ':' + String(control?.id ?? 'container') + ':容器节点ID>'
        commands.push({
          cmd: 'assets:ui',
          args: ['create', '--type', 'client-container', '--on', 'layout:' + layoutRef, ...(control?.name ? ['--name', String(control.name)] : [])],
          phase: 'create-container',
          panel: panelId,
          control: control?.id ?? null,
        })
        for (const child of control?.children ?? []) walk(child, containerId)
        return
      }
      const containerRef = parentContainerId ?? fallbackContainerId ?? '<容器节点ID>'
      if (!kind) {
        commands.push({
          cmd: 'assets:ui',
          args: ['create', '--type', String(control?.type ?? 'unknown'), '--on', 'container:' + containerRef],
          phase: 'unsupported-kind',
          panel: panelId,
          control: control?.id ?? null,
          warning: '未知客户端控件类：对照官方客户端控件API文档 mhtakr07vej4 人工核对',
        })
        return
      }
      const args = ['create', '--type', kind, '--on', 'container:' + containerRef]
      if (control?.name) args.push('--name', String(control.name))
      const deferredProps = control?.props && typeof control.props === 'object' ? Object.keys(control.props).sort() : []
      commands.push({
        cmd: 'assets:ui',
        args,
        phase: 'create-control',
        panel: panelId,
        control: control?.id ?? null,
        deferredProps,
        note: deferredProps.length > 0 ? '属性（' + deferredProps.join('/') + '）宿主 create 未覆盖：编辑器手工或后续宿主 update 演进' : undefined,
      })
      for (const child of control?.children ?? []) walk(child, parentContainerId)
    }
    for (const control of panelControls) walk(control, null)
  }
  return commands
}

/**
 * 纯函数：blueprint.ui[].clientScript -> gsts assets:scripts register 命令规划（不执行）。
 * 脚本 mount 需要控件 guid，计划阶段不臆造，交给 client-ui/mapping.md 或宿主编译后回填。
 */
export function planScriptCommands(blueprint) {
  const commands = []
  const seen = new Set()
  const panels = Array.isArray(blueprint?.ui) ? blueprint.ui : []
  for (const panel of panels) {
    const scripts = []
    if (panel?.clientScript && typeof panel.clientScript === 'object') scripts.push(panel.clientScript)
    const walk = (control) => {
      if (control?.script && typeof control.script === 'object') scripts.push(control.script)
      for (const child of control?.children ?? []) walk(child)
    }
    for (const control of panel?.controls ?? []) walk(control)
    for (const script of scripts) {
      const scriptId = script.id ?? script.name ?? script.path ?? null
      const scriptPath = script.path ?? null
      if (!scriptPath) {
        commands.push({
          cmd: 'assets:scripts',
          args: ['register'],
          phase: 'missing-path',
          panel: panel?.id ?? null,
          script: scriptId,
          warning: 'clientScript 缺少 path：无法登记 lua 资产',
        })
        continue
      }
      const key = String(scriptId ?? scriptPath)
      if (seen.has(key)) continue
      seen.add(key)
      commands.push({
        cmd: 'assets:scripts',
        args: ['register', '--name', String(scriptId ?? path.basename(scriptPath)), '--path', String(scriptPath)],
        phase: 'register-lua',
        panel: panel?.id ?? null,
        script: scriptId,
        note: '仅登记 f50 + external_lua_file；脚本←→控件的 f74 挂载需控件 guid，见 mapping.md',
      })
    }
  }
  return commands
}

export { kindOfControlClass }
export default {
  createProject,
  compileProject,
  injectProject,
  validateArtifacts,
  planClientUiCommands,
  planScriptCommands,
  kindOfControlClass,
}

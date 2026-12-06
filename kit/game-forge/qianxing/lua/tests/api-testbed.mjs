#!/usr/bin/env node
/**
 * QAX API 测试台 manifest 驱动器（队友 D 写域）
 * 契约：qianxing/lua/tests/API-TEST-CONTRACT.md §6
 *
 * 默认 adoption / dry-run：读取 api-testbed.json + 真实地图，按名字核对控件/模板/脚本/变量，
 * 已存在就复用，只打印宿主命令，不写任何游戏文件。--write 才执行缺失步骤。
 *
 * 用法：
 *   node qianxing/lua/tests/api-testbed.mjs --dry-run
 *   node qianxing/lua/tests/api-testbed.mjs --json
 *   node qianxing/lua/tests/api-testbed.mjs --write
 *   node qianxing/lua/tests/api-testbed.mjs --fresh --write
 *
 * 环境变量：QAX_HOST_REPO、QAX_SAVE_LEVEL_DIR、QAX_SUITE。
 * 宿主根解析：QAX_HOST_REPO → QIANXING_HOST_ROOT → qianxing.host.json → sources.json 记录值
 * （走 qianxing/adapters/host-tools.mjs；本文件不再写死绝对路径）。
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { resolveHostRoot } from '../../adapters/host-tools.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../../..')
const DEFAULT_SAVE = 'C:/Users/Administrator/AppData/LocalLow/miHoYo/原神/BeyondLocal/110170759/Beyond_Local_Save_Level'
const DEFAULT_SOURCE_ID = 1073741847
const IDS_OUT = path.join(REPO, '.qax', 'api-testbed.ids.json')
const NEWLINE = String.fromCharCode(10)

function parseArgs(argv) {
  const opts = { write: false, fresh: false, json: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => {
      const value = argv[++i]
      if (value === undefined) throw new Error(arg + ' requires a value')
      return value
    }
    if (arg === '--write') opts.write = true
    else if (arg === '--dry-run') opts.write = false
    else if (arg === '--fresh') opts.fresh = true
    else if (arg === '--json') opts.json = true
    else if (arg === '--help' || arg === '-h') opts.help = true
    else if (arg === '--manifest') opts.manifest = next()
    else if (arg === '--map-id') opts.mapId = Number(next())
    else if (arg === '--gil') opts.gil = next()
    else if (arg === '--suite') opts.suite = next()
    else if (arg === '--host') opts.host = next()
    else if (arg === '--save-level-dir') opts.saveLevelDir = next()
    else throw new Error('unknown argument: ' + arg)
  }
  return opts
}

function usage() {
  console.log([
    'QAX API testbed manifest driver (adoption / dry-run by default).',
    '',
    'Usage: node qianxing/lua/tests/api-testbed.mjs [--dry-run|--write] [options]',
    '',
    '  --dry-run             plan only (default); no game files are written',
    '  --write               execute missing steps (host CLI does backup + Temp sync)',
    '  --fresh               clone a new map from sourceMapId instead of adopting testbedId',
    '  --map-id <id>         target map id (default: manifest.map.testbedId)',
    '  --gil <file>          explicit .gil path',
    '  --suite <file>        api-suite.lua path (default: qianxing/lua/tests/api-suite.lua)',
    '  --manifest <file>     manifest path',
    '  --host <dir>          genshin-ts host checkout (default: host-tools resolver; QAX_HOST_REPO overrides)',
    '  --save-level-dir <d>  official Beyond_Local_Save_Level directory',
    '  --json                print the plan as JSON',
    '',
    'Adoption is name-based: existing t_* controls/template/scripts are reused, never re-created.'
  ].join(NEWLINE))
}

function quote(value) {
  const text = String(value)
  if (text.indexOf(' ') < 0 && text.indexOf(String.fromCharCode(9)) < 0) return text
  return '\"' + text + '\"'
}

function commandLine(hostRepo, argv) {
  return 'cd ' + quote(hostRepo) + ' && npx tsx src/cli/gsts.ts ' + argv.map(quote).join(' ')
}

function gilPathOf(saveLevelDir, mapId) {
  const nested = path.join(saveLevelDir, String(mapId), String(mapId) + '.gil')
  if (fs.existsSync(nested)) return nested
  const flat = path.join(saveLevelDir, String(mapId) + '.gil')
  if (fs.existsSync(flat)) return flat
  return nested
}

function runHost(hostRepo, argv, allowFail) {
  const tsx = path.join(hostRepo, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  const result = spawnSync(process.execPath, [tsx, 'src/cli/gsts.ts', ...argv], {
    cwd: hostRepo,
    encoding: 'utf8',
    timeout: 600000,
    maxBuffer: 128 * 1024 * 1024
  })
  const stdout = result.stdout === null ? '' : result.stdout
  const stderr = result.stderr === null ? '' : result.stderr
  const ok = result.status === 0 && !result.error
  if (!ok && !allowFail) {
    const detail = (stderr.length > 0 ? stderr : stdout).trim().split(NEWLINE).slice(-8).join(' | ')
    throw new Error('host command failed: ' + argv.join(' ') + ' :: ' + detail)
  }
  return { ok: ok, status: result.status, stdout: stdout, stderr: stderr }
}

function hostJson(hostRepo, argv, allowFail) {
  const res = runHost(hostRepo, [...argv, '--format', 'json'], allowFail)
  if (!res.ok) return { ok: false, value: null, res: res }
  const text = res.stdout.trim()
  if (text.length === 0) return { ok: false, value: null, res: res }
  try {
    return { ok: true, value: JSON.parse(text), res: res }
  } catch (error) {
    return { ok: false, value: null, res: res, parseError: String(error) }
  }
}

function findNode(tree, name) {
  if (tree === null || !Array.isArray(tree.flat)) return null
  for (const node of tree.flat) if (node.name === name) return node
  return null
}

function inspect(hostRepo, gil) {
  return {
    tree: hostJson(hostRepo, ['assets:ui', 'list', '--tree', '--gil', gil], true),
    scripts: hostJson(hostRepo, ['assets:scripts', 'list', '--gil', gil], true),
    mounts: hostJson(hostRepo, ['assets:scripts', 'mounts', '--gil', gil], true),
    vars: hostJson(hostRepo, ['assets:level-variables', 'list', '--gil', gil], true)
  }
}

function planFor(manifest, state, gil, containerId, opts) {
  const plan = { controls: [], templates: [], script: null, variables: [], steps: [], blocked: [], warnings: [] }
  const tree = state.tree.ok ? state.tree.value : null
  for (const control of manifest.controls || []) {
    const found = findNode(tree, control.name)
    const item = {
      name: control.name,
      kind: control.kind,
      expected: control.prefabIndex,
      actual: found === null ? null : found.id,
      status: found === null ? 'missing' : 'present'
    }
    if (found !== null && control.prefabIndex !== undefined && found.id !== control.prefabIndex) {
      plan.warnings.push('control ' + control.name + ' id mismatch manifest=' + control.prefabIndex + ' actual=' + found.id)
    }
    if (found === null) {
      plan.steps.push({
        kind: 'control',
        name: control.name,
        title: 'create ' + control.name,
        argv: ['assets:ui', 'create', '--type', control.kind, '--on', 'container:' + containerId, '--name', control.name, '--gil', gil, '--write', '--yes'],
        needed: true
      })
    }
    plan.controls.push(item)
  }
  for (const template of manifest.templates || []) {
    const editorName = template.editorName === undefined ? template.name : template.editorName
    const found = findNode(tree, editorName) || findNode(tree, template.name)
    const source = findNode(tree, template.source)
    const item = {
      name: template.name,
      editorName: editorName,
      expected: template.prefabIndex,
      actual: found === null ? null : found.id,
      source: template.source,
      status: found === null ? 'missing' : 'present'
    }
    if (found === null && source !== null) {
      plan.steps.push({
        kind: 'template',
        name: template.name,
        title: 'create template ' + template.name,
        argv: ['assets:ui', 'template', 'from-control', String(source.id), '--name', template.name, '--gil', gil, '--write', '--yes'],
        needed: true
      })
    }
    if (found === null && source === null) plan.blocked.push('template ' + template.name + ': source ' + template.source + ' not found')
    plan.templates.push(item)
  }
  const scripts = state.scripts.ok ? state.scripts.value : null
  const entries = scripts === null || !Array.isArray(scripts.entries) ? [] : scripts.entries
  const scriptName = manifest.script === undefined ? 'qax-api-suite' : manifest.script.name
  // M4.5 真机是 3 个脚本（auto/behavior/behavior2）；plan 仍以主脚本为锚，
  // 但 scripts[] 里声明的其它脚本不能当 stray 解挂（Lead 已手工 register/mount）。
  const declaredScripts = Array.isArray(manifest.scripts) && manifest.scripts.length > 0
    ? manifest.scripts
    : [{ name: scriptName }]
  const declaredScriptNames = new Set(declaredScripts.map((item) => item.name))
  let ours = null
  for (const entry of entries) if (entry.name === scriptName) ours = entry
  const mountData = state.mounts.ok ? state.mounts.value : null
  const mounts = mountData === null || !Array.isArray(mountData.mounts) ? [] : mountData.mounts
  let oursMount = null
  const stray = []
  for (const mount of mounts) {
    if (mount.hostGuid !== containerId) continue
    if (ours !== null && mount.scriptGuid === ours.guid) oursMount = mount
    else if (mount.scriptName !== null && declaredScriptNames.has(mount.scriptName)) continue
    else stray.push(mount)
  }
  const suiteExists = fs.existsSync(opts.suite)
  plan.script = {
    name: scriptName,
    guid: ours === null ? null : ours.guid,
    registered: ours !== null,
    mounted: oursMount !== null,
    suite: opts.suite,
    suiteExists: suiteExists,
    stray: stray
  }
  if (!suiteExists) plan.blocked.push('suite file not found: ' + opts.suite)
  for (const mount of stray) {
    plan.steps.push({
      kind: 'unmount',
      title: 'unmount stray ' + (mount.scriptName === null ? mount.scriptGuid : mount.scriptName),
      argv: ['assets:scripts', 'unmount', '--gil', gil, '--host', String(containerId), '--script', String(mount.scriptGuid), '--write'],
      needed: true
    })
  }
  if (suiteExists) {
    const scriptPath = String(manifest.script === undefined ? 'default_import_file/lua/qax-api-suite.lua' : manifest.script.path).replace('default_import_file/', '')
    if (ours === null) {
      const variable = (manifest.scriptVariables || [])[0]
      const value = plan.controls.length > 0 ? plan.controls[0].actual : variable === undefined ? '' : variable.prefabIndex
      plan.steps.push({
        kind: 'register',
        title: 'register ' + scriptName,
        argv: ['assets:scripts', 'register', '--gil', gil, '--name', scriptName, '--path', scriptPath, '--source-file', opts.suite, '--var', 'probe_text=' + String(value), '--write'],
        needed: true
      })
    } else {
      plan.steps.push({
        kind: 'update',
        title: 'update ' + scriptName,
        argv: ['assets:scripts', 'update', '--gil', gil, '--name', scriptName, '--source-file', opts.suite, '--write'],
        needed: true
      })
    }
    if (oursMount === null) {
      plan.steps.push({
        kind: 'mount',
        title: 'mount ' + scriptName,
        argv: ['assets:scripts', 'mount', '--gil', gil, '--host', String(containerId), '--script', ours === null ? '<auto>' : String(ours.guid), '--write'],
        needed: true
      })
    }
  }
  const varData = state.vars.ok ? state.vars.value : null
  const existingVars = varData === null || !Array.isArray(varData.variables) ? [] : varData.variables
  for (const variable of manifest.customVariables || []) {
    if (variable.scope !== 'Level') {
      plan.variables.push({ name: variable.name, scope: variable.scope, status: 'not-applicable', value: variable.value })
      continue
    }
    let found = null
    for (const existing of existingVars) if (existing.name === variable.name) found = existing
    plan.variables.push({
      name: variable.name,
      scope: variable.scope,
      type: variable.type,
      value: found === null ? variable.value : found.value,
      status: found === null ? 'missing' : 'present'
    })
    if (found === null) {
      plan.steps.push({
        kind: 'variable',
        title: 'create level variable ' + variable.name,
        argv: ['assets:level-variables', 'create', '--gil', gil, '--name', variable.name, '--type', variable.type === undefined ? 'int' : variable.type, '--value', String(variable.value), '--write'],
        needed: true
      })
    }
  }
  return plan
}

function printPlan(plan, manifest, opts, gil, mapId) {
  console.log('QAX API 测试台 · ' + (opts.write ? 'WRITE' : 'DRY-RUN (adoption only; no writes)'))
  console.log('manifest=' + opts.manifest)
  console.log('host=' + opts.hostRepo)
  console.log('gil=' + gil)
  console.log('map=' + mapId + ' container=' + manifest.root.containerId + ' (' + manifest.root.containerName + ')')
  console.log('')
  console.log('[controls] ' + plan.controls.filter((c) => c.status === 'present').length + '/' + plan.controls.length + ' present')
  for (const control of plan.controls) {
    console.log('  ' + (control.status === 'present' ? 'ok  ' : 'MISS') + ' ' + control.name.padEnd(14) + ' id=' + (control.actual === null ? '?' : control.actual))
  }
  console.log('')
  console.log('[templates]')
  for (const template of plan.templates) {
    console.log('  ' + (template.status === 'present' ? 'ok  ' : 'MISS') + ' ' + template.name.padEnd(14) + ' id=' + (template.actual === null ? '?' : template.actual) + ' editor=' + template.editorName + ' source=' + template.source)
  }
  console.log('')
  console.log('[script] ' + plan.script.name + ' registered=' + plan.script.registered + ' mounted=' + plan.script.mounted)
  console.log('  suite=' + plan.script.suite + (plan.script.suiteExists ? '' : ' (MISSING)'))
  const declaredNames = (Array.isArray(manifest.scripts) ? manifest.scripts : []).map((item) => item.name)
  if (declaredNames.length > 0) {
    console.log('  declared scripts[]: ' + declaredNames.join(', ') + ' (builder plans primary only; others are adopted, never unmounted)')
  }
  if (plan.script.stray.length > 0) console.log('  stray mounts on container: ' + plan.script.stray.length)
  console.log('')
  console.log('[level-variables]')
  for (const variable of plan.variables) {
    console.log('  ' + (variable.status === 'present' ? 'ok  ' : variable.status === 'missing' ? 'MISS' : 'n/a ') + ' ' + variable.name + ' type=' + variable.type + ' value=' + variable.value)
  }
  console.log('')
  console.log('[signals] ' + JSON.stringify(manifest.signals.clientToServer) + ' -> ' + JSON.stringify(manifest.signals.serverToClient) + ' (manifest-only)')
  console.log('[audio] ' + JSON.stringify(manifest.audio))
  console.log('')
  console.log('[canonical commands] (adopted steps marked NOT-RUN)')
  console.log('  clone: ' + commandLine(opts.hostRepo, ['maps:clone', '--from', '<GF验收01.gil>', '--name', manifest.map.name]))
  for (const control of manifest.controls) {
    const done = plan.controls.find((c) => c.name === control.name)
    console.log('  ' + (done.status === 'present' ? 'NOT-RUN (present) ' : 'RUN         ') + 'create ' + control.name + ': ' + commandLine(opts.hostRepo, ['assets:ui', 'create', '--type', control.kind, '--on', 'container:' + manifest.root.containerId, '--name', control.name, '--gil', gil, '--write', '--yes']))
  }
  for (const template of manifest.templates) {
    const done = plan.templates.find((t) => t.name === template.name)
    console.log('  ' + (done.status === 'present' ? 'NOT-RUN (present) ' : 'RUN         ') + 'template ' + template.name + ': ' + commandLine(opts.hostRepo, ['assets:ui', 'template', 'from-control', '<sourceId>', '--name', template.name, '--gil', gil, '--write', '--yes']))
  }
  console.log('')
  if (plan.steps.length === 0) {
    console.log('[steps] none — testbed already matches manifest')
  } else {
    console.log('[steps] ' + plan.steps.length + ' needed host command(s):')
    for (const step of plan.steps) {
      console.log('  - ' + step.title)
      console.log('    $ ' + commandLine(opts.hostRepo, step.argv))
    }
  }
  if (plan.warnings.length > 0) {
    console.log('')
    console.log('[warnings]')
    for (const warning of plan.warnings) console.log('  - ' + warning)
  }
  if (plan.blocked.length > 0) {
    console.log('')
    console.log('[blocked]')
    for (const message of plan.blocked) console.log('  - ' + message)
  }
  console.log('')
  console.log(opts.write ? '[write] executing missing steps...' : '[dry-run] no game files written; --write executes the steps above.')
}

function executeSteps(hostRepo, plan, gil) {
  const executed = []
  for (const step of plan.steps) {
    let argv = step.argv.slice()
    if (step.kind === 'mount' && argv.indexOf('<auto>') >= 0) {
      if (plan.script.guid === null) {
        plan.blocked.push('mount skipped: script guid unknown')
        continue
      }
      argv = argv.map((part) => part === '<auto>' ? String(plan.script.guid) : part)
    }
    if (step.kind === 'control' || step.kind === 'template' || step.kind === 'register') {
      argv = argv.concat(['--format', 'json'])
    }
    const res = runHost(hostRepo, argv, false)
    executed.push({ kind: step.kind, title: step.title, status: res.status })
    const jsonText = res.stdout.trim()
    let parsed = null
    if (jsonText.startsWith('{')) {
      try { parsed = JSON.parse(jsonText) } catch (error) { parsed = null }
    }
    if (step.kind === 'control' && parsed !== null && parsed.newId !== undefined) {
      const control = plan.controls.find((c) => c.name === step.name)
      if (control !== undefined) { control.actual = parsed.newId; control.status = 'created' }
    } else if (step.kind === 'template' && parsed !== null && parsed.templateId !== undefined) {
      const template = plan.templates.find((t) => t.name === step.name)
      if (template !== undefined) { template.actual = parsed.templateId; template.status = 'created' }
    } else if (step.kind === 'register' && parsed !== null && parsed.entry !== undefined) {
      plan.script.guid = parsed.entry.guid
      plan.script.registered = true
    } else if (step.kind === 'mount') {
      plan.script.mounted = true
    }
  }
  return executed
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) { usage(); return 0 }
  opts.manifest = path.resolve(opts.manifest === undefined ? path.join(HERE, 'api-testbed.json') : opts.manifest)
  opts.hostRepo = path.resolve(opts.host === undefined ? (process.env.QAX_HOST_REPO === undefined ? resolveHostRoot().root : process.env.QAX_HOST_REPO) : opts.host)
  const saveLevelDir = path.resolve(opts.saveLevelDir === undefined ? (process.env.QAX_SAVE_LEVEL_DIR === undefined ? DEFAULT_SAVE : process.env.QAX_SAVE_LEVEL_DIR) : opts.saveLevelDir)
  opts.suite = path.resolve(opts.suite === undefined ? (process.env.QAX_SUITE === undefined ? path.join(HERE, 'api-suite.lua') : process.env.QAX_SUITE) : opts.suite)
  const manifest = JSON.parse(fs.readFileSync(opts.manifest, 'utf8'))
  const sourceId = manifest.map.sourceMapId === undefined ? DEFAULT_SOURCE_ID : manifest.map.sourceMapId
  const sourceGil = gilPathOf(saveLevelDir, sourceId)
  if (!fs.existsSync(sourceGil)) throw new Error('source map not found: ' + sourceGil)
  let mapId = opts.mapId === undefined ? manifest.map.testbedId : opts.mapId
  let gil = opts.gil === undefined ? gilPathOf(saveLevelDir, mapId) : path.resolve(opts.gil)
  const result = { mode: opts.write ? 'write' : 'dry-run', mapId: mapId, gil: gil, map: 'adopt', controls: [], templates: [], script: null, variables: [], steps: [], blocked: [], warnings: [], canonical: [] }

  if (opts.fresh || !fs.existsSync(gil)) {
    result.map = 'clone'
    result.steps.push({
      kind: 'clone',
      title: 'clone ' + manifest.map.name,
      argv: ['maps:clone', '--from', sourceGil, '--name', manifest.map.name],
      needed: true
    })
    if (opts.write) {
      const res = runHost(opts.hostRepo, result.steps[0].argv, false)
      const lines = res.stdout.split(NEWLINE)
      let newId = null
      let written = null
      for (const line of lines) {
        if (line.indexOf('cloned map ') === 0) newId = Number(line.split(' ')[2].split(':')[0])
        if (line.indexOf('written=') === 0) written = line.slice(8).split(' size=')[0]
      }
      if (newId === null) throw new Error('cannot parse clone id')
      mapId = newId
      const nested = path.join(saveLevelDir, String(mapId), String(mapId) + '.gil')
      if (written !== null && path.dirname(path.resolve(written)) === saveLevelDir) {
        fs.mkdirSync(path.dirname(nested), { recursive: true })
        fs.renameSync(path.resolve(written), nested)
        runHost(opts.hostRepo, ['maps:resync', '--map-id', String(mapId)], false)
        result.warnings.push('clone wrote flat ' + written + '; moved to ' + nested + ' + resync')
      }
      gil = gilPathOf(saveLevelDir, mapId)
      result.mapId = mapId
      result.gil = gil
    } else {
      result.gil = '<Save_Level>/<newMapId>/<newMapId>.gil'
      result.blocked.push('--fresh dry-run: new map id is assigned by maps:clone; create commands below use <newMapId>')
    }
  }

  if (fs.existsSync(gil)) {
    const state = inspect(opts.hostRepo, gil)
    if (!state.tree.ok) result.warnings.push('UI tree read failed: ' + (state.tree.res.stderr.trim().split(NEWLINE).pop()))
    if (!state.scripts.ok) result.warnings.push('script registry read failed')
    if (!state.mounts.ok) result.warnings.push('mount read failed')
    if (!state.vars.ok) result.warnings.push('level variable read failed')
    const plan = planFor(manifest, state, gil, manifest.root.containerId, opts)
    result.controls = plan.controls
    result.templates = plan.templates
    result.script = plan.script
    result.variables = plan.variables
    result.steps = result.steps.concat(plan.steps)
    result.blocked = result.blocked.concat(plan.blocked)
    result.warnings = result.warnings.concat(plan.warnings)
  }

  if (opts.write && fs.existsSync(gil)) {
    const plan = { controls: result.controls, templates: result.templates, script: result.script, steps: result.steps, blocked: result.blocked }
    const executed = executeSteps(opts.hostRepo, plan, gil)
    const mapping = { controls: {}, templates: {}, script: null }
    for (const control of result.controls) mapping.controls[control.name] = control.actual
    for (const template of result.templates) mapping.templates[template.name] = template.actual
    mapping.script = result.script === null ? null : result.script.guid
    fs.mkdirSync(path.dirname(IDS_OUT), { recursive: true })
    fs.writeFileSync(IDS_OUT, JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(), mapId: mapId, gil: gil, controls: mapping.controls, templates: mapping.templates, script: result.script, executed: executed }, null, 2) + NEWLINE)
    result.idsOut = IDS_OUT
    result.executed = executed
    result.mapping = mapping
  }

  const mapping = result.mapping === undefined ? (() => {
    const value = { controls: {}, templates: {}, script: null }
    for (const control of result.controls) value.controls[control.name] = control.actual
    for (const template of result.templates) value.templates[template.name] = template.actual
    value.script = result.script === null ? null : result.script.guid
    return value
  })() : result.mapping

  if (opts.json) {
    console.log(JSON.stringify({ mode: result.mode, mapId: result.mapId, gil: result.gil, map: result.map, mapping: mapping, controls: result.controls, templates: result.templates, script: result.script, variables: result.variables, steps: result.steps.map((s) => ({ kind: s.kind, title: s.title, command: commandLine(opts.hostRepo, s.argv) })), blocked: result.blocked, warnings: result.warnings, idsOut: result.idsOut === undefined ? null : result.idsOut }, null, 2))
    return 0
  }

  console.log('QAX API 测试台 · ' + (opts.write ? 'WRITE' : 'DRY-RUN (adoption only; no writes)'))
  console.log('manifest=' + opts.manifest)
  console.log('host=' + opts.hostRepo)
  console.log('map=' + result.mapId + ' (' + result.map + ') gil=' + result.gil)
  console.log('container=' + manifest.root.containerId + ' (' + manifest.root.containerName + ') showCursor=' + String(manifest.root.showCursor === true))
  console.log('')
  if (result.controls.length === 0) {
    console.log('[controls] (not inspected' + (result.map === 'clone' ? '; clone not executed in dry-run' : '') + ')')
  } else {
    console.log('[controls] ' + result.controls.filter((c) => c.status === 'present').length + '/' + result.controls.length + ' present')
    for (const control of result.controls) {
      console.log('  ' + (control.status === 'present' ? 'ok  ' : 'MISS') + ' ' + control.name.padEnd(14) + ' id=' + (control.actual === null ? '?' : control.actual))
    }
  }
  console.log('')
  console.log('[templates]')
  for (const template of result.templates) {
    console.log('  ' + (template.status === 'present' ? 'ok  ' : 'MISS') + ' ' + template.name.padEnd(14) + ' id=' + (template.actual === null ? '?' : template.actual) + ' editor=' + template.editorName + ' source=' + template.source)
  }
  if (result.script !== null) {
    console.log('')
    console.log('[script] ' + result.script.name + ' registered=' + String(result.script.registered) + ' mounted=' + String(result.script.mounted))
    console.log('  suite=' + result.script.suite + (result.script.suiteExists ? '' : ' (MISSING)'))
    if (result.script.stray.length > 0) console.log('  stray mounts on container: ' + result.script.stray.length)
  }
  console.log('')
  console.log('[level-variables]')
  for (const variable of result.variables) {
    console.log('  ' + (variable.status === 'present' ? 'ok  ' : variable.status === 'missing' ? 'MISS' : 'n/a ') + ' ' + variable.name + ' type=' + variable.type + ' value=' + variable.value)
  }
  console.log('')
  console.log('[signals] ' + JSON.stringify(manifest.signals.clientToServer) + ' -> ' + JSON.stringify(manifest.signals.serverToClient) + ' (manifest-only)')
  console.log('[audio] ' + JSON.stringify(manifest.audio))
  console.log('')
  console.log('[canonical commands] full intended set; present items are NOT-RUN')
  console.log('  clone: ' + commandLine(opts.hostRepo, ['maps:clone', '--from', sourceGil, '--name', manifest.map.name]) + (result.map === 'adopt' ? '  [adopted ' + result.mapId + ']' : '  [planned]'))
  for (const control of result.controls) {
    const command = commandLine(opts.hostRepo, ['assets:ui', 'create', '--type', control.kind, '--on', 'container:' + manifest.root.containerId, '--name', control.name, '--gil', result.gil, '--write', '--yes'])
    console.log('  create ' + control.name + ': ' + command + '  [' + control.status + ']')
  }
  for (const template of result.templates) {
    const command = commandLine(opts.hostRepo, ['assets:ui', 'template', 'from-control', '<' + template.source + 'Id>', '--name', template.name, '--gil', result.gil, '--write', '--yes'])
    console.log('  template ' + template.name + ': ' + command + '  [' + template.status + ']')
  }
  for (const variable of result.variables) {
    const command = commandLine(opts.hostRepo, ['assets:level-variables', 'create', '--gil', result.gil, '--name', variable.name, '--type', variable.type, '--value', String(variable.value), '--write'])
    console.log('  level-var ' + variable.name + ': ' + command + '  [' + variable.status + ']')
  }
  console.log('')
  console.log('[plan] ' + result.steps.length + ' host command(s)')
  for (const step of result.steps) {
    console.log('  - ' + step.title)
    console.log('    $ ' + commandLine(opts.hostRepo, step.argv))
  }
  if (result.warnings.length > 0) {
    console.log('')
    console.log('[warnings]')
    for (const warning of result.warnings) console.log('  - ' + warning)
  }
  if (result.blocked.length > 0) {
    console.log('')
    console.log('[blocked]')
    for (const message of result.blocked) console.log('  - ' + message)
  }
  console.log('')
  console.log(opts.write ? '[write] idsOut=' + result.idsOut : '[dry-run] no game files written; --write executes the steps above.')
  return 0
}

try {
  process.exitCode = main()
} catch (error) {
  console.error('[error] ' + (error && error.message ? error.message : String(error)))
  process.exitCode = 1
}

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { apply } from '../lib/index.js'

const PACK_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

test('registers meta-forge, game-forge and qianxing-forge with the real pack paths', () => {
  const registered = []
  const ctx = {
    inject(deps, callback) {
      assert.deepEqual(deps, ['skills'])
      callback({ skills: { register(skill) { registered.push(skill); return () => {} } } })
    },
  }
  apply(ctx)

  assert.equal(registered.length, 3)
  const byName = new Map(registered.map((skill) => [skill.name, skill]))
  assert.deepEqual([...byName.keys()].sort(), ['game-forge', 'meta-forge', 'qianxing-forge'])
  for (const skill of registered) {
    assert.ok(skill.description.length > 20, skill.name + ' needs a description')
    assert.equal(skill.source, 'dsh-forge-pack')
    assert.equal(skill.resourceBase.kind, 'directory')
    assert.ok(existsSync(skill.path), skill.name + ' path must exist')
    assert.ok(!skill.content.startsWith('---'), skill.name + ' body must not start with frontmatter')
    assert.ok(!skill.content.includes('{{FORGE_PACK_ROOT}}'), skill.name + ' placeholder must be replaced')
    assert.ok(skill.content.includes(PACK_ROOT), skill.name + ' must point at the installed pack')
  }
  assert.ok(byName.get('game-forge').content.includes('kit/game-forge'))
  assert.ok(byName.get('meta-forge').content.includes('kit/meta-forge'))
  assert.ok(byName.get('qianxing-forge').content.includes('kit/game-forge'))
  assert.ok(byName.get('qianxing-forge').content.includes('QIANXING_HOST_ROOT'))
  assert.ok(byName.get('qianxing-forge').content.includes('qianxing'))
})

test('init --kind game creates a Lab OS game project with forge-kit and scripts', () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-forge-pack-init-游戏-'))
  const target = join(base, 'demo-game')
  try {
    const run = spawnSync(process.execPath, [join(PACK_ROOT, 'scripts', 'init.mjs'), '--kind', 'game', '--dir', target, '--name', 'demo-game'], {
      encoding: 'utf8',
      timeout: 120000,
    })
    assert.equal(run.status, 0, run.stderr || run.stdout)

    assert.ok(existsSync(join(target, 'AGENTS.md')))
    assert.ok(existsSync(join(target, 'project', 'state.json')))
    assert.ok(existsSync(join(target, 'metaf', 'bin', 'metaf.mjs')), 'vendored metaf kit')
    assert.ok(existsSync(join(target, 'metaf', 'lib', 'efficiency')), 'metaf kit 0.4.0 has efficiency')
    assert.ok(existsSync(join(target, 'forge-kit', 'engine', 'index.js')), 'bundled game engine')
    assert.ok(existsSync(join(target, 'examples', 'mini', 'index.html')), 'playable mini example')
    const miniHtml = readFileSync(join(target, 'examples', 'mini', 'index.html'), 'utf8')
    assert.ok(miniHtml.includes('../../forge-kit/engine/index.js'))

    const pkg = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'))
    assert.equal(pkg.scripts['forge:status'], 'node forge-kit/bin/forge.mjs status')
    assert.equal(pkg.scripts.serve, 'python3 -m http.server 5173')

    const status = spawnSync(process.execPath, [join(target, 'forge-kit', 'bin', 'forge.mjs'), 'status'], {
      cwd: target,
      encoding: 'utf8',
      timeout: 60000,
    })
    assert.equal(status.status, 0, status.stderr || status.stdout)
    assert.ok(/demo-game|阶段|stage/i.test(status.stdout))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('init --kind qianxing creates a Lab OS qianxing project with the suite kit + host config', () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-forge-pack-qx-游戏-'))
  const target = join(base, 'demo-qx')
  try {
    const run = spawnSync(process.execPath, [join(PACK_ROOT, 'scripts', 'init.mjs'), '--kind', 'qianxing', '--dir', target, '--name', 'demo-qx'], {
      encoding: 'utf8',
      timeout: 180000,
    })
    assert.equal(run.status, 0, run.stderr || run.stdout)

    assert.ok(existsSync(join(target, 'AGENTS.md')))
    assert.ok(existsSync(join(target, 'project', 'state.json')))
    assert.ok(existsSync(join(target, 'metaf', 'bin', 'metaf.mjs')), 'vendored metaf kit')
    assert.ok(existsSync(join(target, 'qianxing.config.json')), 'host config from kind template')
    assert.ok(existsSync(join(target, 'docs', 'QIANXING-KNOWLEDGE.md')), 'knowledge index copy')
    assert.ok(existsSync(join(target, 'project', 'tasks')), 'first task card directory')
    assert.ok(existsSync(join(target, 'forge-kit', 'bin', 'forge.mjs')), 'bundled suite CLI')
    assert.ok(existsSync(join(target, 'forge-kit', 'qianxing', 'cli.mjs')), 'bundled qianxing profile')
    assert.ok(existsSync(join(target, 'forge-kit', 'suite.json')), 'bundled suite contract')

    const pkg = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'))
    assert.equal(pkg.scripts['forge:status'], 'node forge-kit/bin/forge.mjs status')
    assert.equal(pkg.scripts.qianxing, 'node forge-kit/bin/forge.mjs qianxing')
    assert.equal(pkg.scripts['qianxing:build'], 'node forge-kit/bin/forge.mjs qianxing build .')

    const help = spawnSync(process.execPath, [join(target, 'forge-kit', 'bin', 'forge.mjs'), 'qianxing', 'host', 'detect', '--json'], {
      cwd: target,
      encoding: 'utf8',
      timeout: 60000,
      env: { ...process.env, QIANXING_HOST_ROOT: '' },
    })
    // 宿主缺失时必须给出机器可读的诊断（found=false + 明确 warnings），而不是静默成功或崩溃。
    assert.ok(help.status === 0 || help.status === 1 || help.status === 2, 'unexpected exit: ' + help.status)
    const parsed = JSON.parse(help.stdout || '{}')
    assert.equal(parsed.schemaVersion, 1)
    assert.equal(parsed.found, false)
    assert.ok(Array.isArray(parsed.warnings) && parsed.warnings.length > 0, 'host detect must explain why host was not found')
    assert.ok(Array.isArray(parsed.candidatesTried))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('pack kit is synced with MetaForge v0.4 (efficiency + spec/12)', () => {
  assert.ok(existsSync(join(PACK_ROOT, 'kit', 'meta-forge', 'lib', 'efficiency')), 'kit/meta-forge has lib/efficiency')
  assert.ok(existsSync(join(PACK_ROOT, 'kit', 'meta-forge', 'spec', '12-tool-efficiency.md')), 'kit/meta-forge has spec/12')
  const metaPkg = JSON.parse(readFileSync(join(PACK_ROOT, 'kit', 'meta-forge', 'package.json'), 'utf8'))
  assert.equal(metaPkg.version, '0.4.0', 'kit/meta-forge version')
})

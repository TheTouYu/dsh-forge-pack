import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { apply } from '../lib/index.js'

const PACK_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

test('registers meta-forge and game-forge with the real pack paths', () => {
  const registered = []
  const ctx = {
    inject(deps, callback) {
      assert.deepEqual(deps, ['skills'])
      callback({ skills: { register(skill) { registered.push(skill); return () => {} } } })
    },
  }
  apply(ctx)

  assert.equal(registered.length, 2)
  const byName = new Map(registered.map((skill) => [skill.name, skill]))
  assert.deepEqual([...byName.keys()].sort(), ['game-forge', 'meta-forge'])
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
})

test('init --kind game creates a Lab OS game project with forge-kit and scripts', () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-forge-pack-init-'))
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

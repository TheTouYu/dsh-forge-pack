// qianxing/host/stub.mjs — 测试用「假 gsts CLI」（不依赖真实 xgenshin-ts 构建）
//
// 用法：
//   1) 模块模式：xgenshin.mjs 在 env QIANXING_HOST_STUB=<dir> 时 spawn 本文件（模拟真实 CLI 子进程）；
//   2) CLI 模式：node qianxing/host/stub.mjs --project <dir> --action compile|inject [--stub-root <dir>]
//
// 确定性：不写时间戳/随机数；同一输入重复运行字节一致。产物 = manifest.expectedArtifacts 里的
// 假 .gia（后续 validateArtifacts 可识别）+ dist/stub-log.json + 可选 <stub-root>/last-run.json。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_EXPECTED = ['dist/src/index.gia']

export function stubEnabled() {
  return Boolean(process.env.QIANXING_HOST_STUB)
}

export function stubRootDir() {
  const value = process.env.QIANXING_HOST_STUB
  if (!value) return null
  // 布尔式取值（1/true/yes/on）只表示「启用 stub」，不在 cwd 落目录；路径式取值才是自定义 stub 根
  if (/^(1|true|yes|on)$/i.test(value)) return null
  return path.resolve(value)
}

function readText(file) {
  try { return readFileSync(file, 'utf8') } catch { return null }
}
function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}
function readConfig(projectDir) {
  return readText(path.join(projectDir, 'gsts.config.ts')) ?? readText(path.join(projectDir, 'gsts.config.js'))
}
function outDirOf(projectDir) {
  const config = readConfig(projectDir)
  if (config) {
    const match = config.match(/outDir\s*:\s*['"]([^'"]+)['"]/)
    if (match) return path.resolve(projectDir, match[1])
  }
  return path.join(projectDir, 'dist')
}

/** 返回预期的假产物（相对 projectDir，posix 分隔）。 */
export function expectedStubArtifacts(projectDir) {
  const manifest = readJson(path.join(projectDir, 'qianxing-project.json'))
  const list = Array.isArray(manifest?.expectedArtifacts) && manifest.expectedArtifacts.length > 0
    ? manifest.expectedArtifacts
    : DEFAULT_EXPECTED
  return list.map((rel) => String(rel).replace(/\\/g, '/'))
}

function fakeGiaContent({ projectDir, rel, action }) {
  const manifest = readJson(path.join(projectDir, 'qianxing-project.json'))
  const gameId = manifest?.game?.id ?? 'unknown'
  return [
    'STUB-GIA v1',
    'kind=qianxing-stub-gia',
    'action=' + action,
    'game=' + String(gameId),
    'artifact=' + rel,
    'note=QIANXING_HOST_STUB 模式：未调用真实宿主，仅供测试/演示',
    '',
  ].join('\n')
}

/**
 * 进程内执行 stub：写确定性假产物。
 * 返回 {ok,stub:true,action,artifacts(绝对路径),files(相对路径),stdout,warnings}
 */
export function runStub(projectDir, action = 'compile', options = {}) {
  const dir = path.resolve(options.projectDir ?? projectDir ?? process.cwd())
  const outDir = outDirOf(dir)
  const expected = expectedStubArtifacts(dir)
  const files = []
  mkdirSync(outDir, { recursive: true })
  const artifacts = expected.map((rel) => path.resolve(dir, rel))
  for (const rel of expected) {
    const abs = path.resolve(dir, rel)
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, fakeGiaContent({ projectDir: dir, rel, action }))
    files.push(rel)
    // 假 .gs.ts 中间产物（真实宿主 outDir 结构：src/*.gs.ts）
    if (rel.endsWith('.gia')) {
      const gsRel = rel.replace(/\.gia$/, '.gs.ts')
      const gsAbs = path.resolve(dir, gsRel)
      mkdirSync(path.dirname(gsAbs), { recursive: true })
      writeFileSync(gsAbs, '// STUB gsts output for ' + path.basename(rel) + ' (deterministic)\n')
      files.push(gsRel)
    }
  }
  files.sort()
  const log = {
    schemaVersion: 1,
    stub: true,
    action,
    project: path.basename(dir),
    outDir: path.relative(dir, outDir).replace(/\\/g, '/') || '.',
    files,
    note: 'QIANXING_HOST_STUB 模式：未调用真实宿主（确定性假产物）',
  }
  writeFileSync(path.join(outDir, 'stub-log.json'), JSON.stringify(log, null, 2) + '\n')
  const stubRoot = options.stubRoot ?? stubRootDir()
  if (stubRoot) {
    mkdirSync(stubRoot, { recursive: true })
    writeFileSync(
      path.join(stubRoot, 'last-run.json'),
      JSON.stringify({ schemaVersion: 1, stub: true, action, project: path.basename(dir) }, null, 2) + '\n'
    )
  }
  return {
    ok: true,
    stub: true,
    action,
    artifacts,
    files,
    stdout: 'stub ' + action + ' ok: ' + files.length + ' artifact(s)',
    warnings: [],
  }
}

function parseCliArgs(argv) {
  const parsed = { projectDir: null, action: 'compile', stubRoot: null, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    const next = () => {
      const value = argv[i + 1]
      if (value === undefined) throw new Error('[error] ' + token + ' 需要一个值')
      i += 1
      return value
    }
    if (token === '--project' || token === '--project-dir') parsed.projectDir = next()
    else if (token === '--action') parsed.action = next()
    else if (token === '--stub-root') parsed.stubRoot = next()
    else if (token === '--help' || token === '-h') parsed.help = true
    else throw new Error('[error] 未知参数：' + token)
  }
  return parsed
}

export function main(argv = process.argv.slice(2)) {
  const parsed = parseCliArgs(argv)
  if (parsed.help || !parsed.projectDir) {
    process.stderr.write(
      'usage: node qianxing/host/stub.mjs --project <host-project-dir> [--action compile|inject] [--stub-root <dir>]\n'
    )
    return parsed.help ? 0 : 2
  }
  const result = runStub(parsed.projectDir, parsed.action, { stubRoot: parsed.stubRoot })
  process.stdout.write(JSON.stringify(result) + '\n')
  return 0
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (invokedDirectly) process.exitCode = main()

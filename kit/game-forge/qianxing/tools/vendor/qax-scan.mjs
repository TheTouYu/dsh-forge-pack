#!/usr/bin/env node
/**
 * tools/qax-scan.mjs — 存量 .gil 证据扫描（只读，零依赖）
 *
 * 干什么：扫一批 .gil，回答"某个 UI/资源特征历史上出现过吗、在哪、长什么样"。
 * 直接服务 editor-incremental-gia-investigator 的历史证据复用规则：
 *   动手做差分前先扫既有快照，避免重复劳动；扫不到才让用户做最小差分。
 *
 * 用法：
 *   node tools/qax-scan.mjs [目录或 .gil 路径...] [选项]
 *   默认目录: evidence/  .scratch/  .gsts/diff-exp/  以及本机原神存档目录里全部地图 .gil
 *
 * 选项：
 *   --json                 输出 JSON
 *   --keyword <k[,k]>      只报告命中这些关键词的文件/偏移（默认内置 textMap/多语言/界面动效/语言码 等）
 *   --comp <n[,n]>         只报告 root9 记录组件类型含这些码的（默认 98,99 = 界面动效/全屏界面动效）
 *   --max <n>              最多扫多少个 .gil（默认 800）
 *   --no-save              不写 .scratch/qax-wire/scan-report.json
 *   -h, --help
 *
 * 输出：
 *   ① 文件数/失败清单；② 全 root 数字清单 + 超基线 root（新字段线索）；
 *   ③ root9 记录里组件类型命中项（含名称/父/组件尺寸/是否含已配置资源子字段）；
 *   ④ 关键词命中（UTF-8 字节级，含 textMap/多语言/语言码/animId 等）；
 *   ⑤ 非 message 根体清单（root2 地图名 / root43 版本串等，差分不得崩）。
 */

import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { readGil, parseFields, readVarint, asText, root9Of, recordMeta } from './qax-diff.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..')
const SAVE_DIR = 'C:/Users/Administrator/AppData/LocalLow/miHoYo/原神/BeyondLocal/110170759/Beyond_Local_Save_Level'

const DEFAULT_KEYWORDS = ['textMap', 'TextMap', 'TEXTMAP', 'textmap', '多语言', '文本映射', '语言包', 'languagePack', 'LanguagePack', 'zh_CN', 'en_US', 'ja_JP', 'ko_KR', 'zh_TW', '界面动效', '全屏界面动效', '动效资源', 'animationId', 'AnimationId', 'animId', 'UIAnim', 'uiAnim']
const BASE_ROOTS = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 25, 27, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 43, 44, 45, 46, 48, 49, 50, 52, 53])

function parseArgs(argv) {
  const opts = { dirs: [], json: false, keywords: DEFAULT_KEYWORDS.slice(), comps: [98, 99], max: 800, save: true }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0] + '*/'); process.exit(0) }
    else if (a === '--json') opts.json = true
    else if (a === '--no-save') opts.save = false
    else if (a === '--keyword') opts.keywords = String(argv[++i] || '').split(',').filter(Boolean)
    else if (a === '--comp') opts.comps = String(argv[++i] || '').split(',').map(Number).filter(Number.isFinite)
    else if (a === '--max') opts.max = Math.max(1, Number(argv[++i]) || 800)
    else if (a.startsWith('--')) { console.error('unknown option: ' + a); process.exit(2) }
    else opts.dirs.push(a)
  }
  return opts
}

function walk(dir, out, max, depth) {
  if (depth === undefined) depth = 0
  if (out.length >= max || depth > 8) return
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    if (out.length >= max) return
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist.bak-src') continue
      walk(p, out, max, depth + 1)
    } else if (e.isFile() && e.name.toLowerCase().endsWith('.gil')) out.push(p)
  }
}

function kwHits(buf, keywords) {
  const hits = []
  for (const k of keywords) {
    const needle = Buffer.from(k, 'utf8')
    let i = buf.indexOf(needle)
    while (i >= 0 && hits.length < 500) {
      hits.push({ keyword: k, offset: i })
      i = buf.indexOf(needle, i + 1)
    }
  }
  return hits
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const files = []
  const roots = opts.dirs.length ? opts.dirs : [
    path.join(REPO, 'evidence'),
    path.join(REPO, '.scratch'),
    path.join(REPO, '.gsts/diff-exp'),
    SAVE_DIR
  ]
  for (const r of roots) {
    const abs = path.isAbsolute(r) ? r : path.join(REPO, r)
    let st
    try { st = statSync(abs) } catch { continue }
    if (st.isFile()) {
      if (abs.toLowerCase().endsWith('.gil')) files.push(abs)
      continue
    }
    walk(abs, files, opts.max)
  }
  const seen = new Set()
  const uniq = []
  for (const f of files) {
    const real = path.resolve(f).toLowerCase()
    if (seen.has(real)) continue
    seen.add(real)
    uniq.push(f)
  }
  const report = {
    generatedAt: new Date().toISOString(),
    repo: REPO,
    keywords: opts.keywords,
    compTypes: opts.comps,
    filesEnumerated: uniq.length,
    filesScanned: 0,
    filesFailed: [],
    rootInventory: {},
    rootFiles: {},
    unusualRoots: [],
    nonMessageRoots: [],
    keywordFiles: [],
    compHits: []
  }
  for (const file of uniq) {
    let gil
    try { gil = readGil(file) } catch (e) { report.filesFailed.push({ file: rel(file), error: e.message }); continue }
    report.filesScanned++
    for (const f of gil.top) {
      report.rootInventory[f.no] = (report.rootInventory[f.no] || 0) + 1
      if (!report.rootFiles[f.no]) report.rootFiles[f.no] = []
      if (report.rootFiles[f.no].length < 5) report.rootFiles[f.no].push(rel(file))
      if (!BASE_ROOTS.has(f.no)) report.unusualRoots.push({ file: rel(file), root: f.no, wire: f.wire, size: f.wire === 2 ? f.value.length : 1 })
      if (f.wire === 2 && !parseFields(f.value)) report.nonMessageRoots.push({ file: rel(file), root: f.no, size: f.value.length, text: asText(f.value, 80) })
    }
    const hits = kwHits(Buffer.from(gil.bytes), opts.keywords)
    if (hits.length) {
      const byKeyword = {}
      for (const h of hits) byKeyword[h.keyword] = (byKeyword[h.keyword] || 0) + 1
      report.keywordFiles.push({ file: rel(file), size: gil.bytes.length, byKeyword })
    }
    const ui = root9Of(gil)
    if (!ui) continue
    for (const rec of ui.records) {
      if (!rec.comps || !rec.comps.length) continue
      const hit = rec.comps.filter((c) => opts.comps.includes(c))
      if (!hit.length) continue
      // 命中组件的字节尺寸：默认值（如 98=37B）vs 非默认（可能已写资源子字段）
      report.compHits.push({
        file: rel(file),
        id: rec.id,
        name: rec.name,
        parent: rec.parent,
        size: rec.size,
        comps: rec.comps,
        matchedComps: hit,
        rawComps: rec.comps.map(function (c) { return c })
      })
    }
  }
  report.allRootNumbers = Object.keys(report.rootInventory).map(Number).sort(function (a, b) { return a - b })

  if (opts.save) {
    try {
      mkdirSync(path.join(REPO, '.scratch/qax-wire'), { recursive: true })
      writeFileSync(path.join(REPO, '.scratch/qax-wire/scan-report.json'), JSON.stringify(report, null, 2))
    } catch { /* best effort */ }
  }
  if (opts.json) { console.log(JSON.stringify(report, null, 2)); return }

  const L = []
  L.push('== qax-scan ==')
  L.push('files: enumerated=' + report.filesEnumerated + ' scanned=' + report.filesScanned + ' failed=' + report.filesFailed.length)
  if (report.filesFailed.length) L.push('  failed sample: ' + JSON.stringify(report.filesFailed.slice(0, 8)))
  L.push('root numbers: ' + report.allRootNumbers.join(','))
  L.push('unusual roots (超出已知基线): ' + (report.unusualRoots.length ? JSON.stringify(report.unusualRoots.slice(0, 30)) : 'none'))
  L.push('non-message roots: ' + (report.nonMessageRoots.length ? JSON.stringify(report.nonMessageRoots.slice(0, 10)) : 'none'))
  L.push('')
  L.push('== root9 comp hits (' + opts.comps.join(',') + ') ==')
  if (!report.compHits.length) L.push('  none')
  const grouped = new Map()
  for (const h of report.compHits) {
    const key = h.id + '|' + h.comps.join(',') + '|' + h.size
    const g = grouped.get(key) || { ...h, count: 0, files: [] }
    g.count++
    if (g.files.length < 6) g.files.push(h.file)
    grouped.set(key, g)
  }
  for (const g of grouped.values()) {
    L.push('  id=' + g.id + ' name=' + JSON.stringify(g.name || '') + ' parent=' + (g.parent === undefined ? '-' : g.parent) + ' size=' + g.size + 'B comps=[' + g.comps.join(',') + '] matched=[' + g.matchedComps.join(',') + '] x' + g.count + ' files=' + JSON.stringify(g.files))
  }
  L.push('')
  L.push('== keyword hits ==')
  if (!report.keywordFiles.length) L.push('  none')
  for (const h of report.keywordFiles.slice(0, 40)) L.push('  ' + h.file + ' ' + JSON.stringify(h.byKeyword))
  console.log(L.join('\n'))
}

function rel(f) { return path.relative(REPO, f).replace(/\\/g, '/') }

main()

#!/usr/bin/env node
/**
 * tools/qax-diff.mjs — 两份 .gil 的语义差分（零依赖，纯 Node，可直接 node 跑，无需 tsx）
 *
 * 为什么需要它：编辑器的 GIL 是 protobuf-like wire；一次用户操作常同时改
 *   ① 顶层 root 字段（root9 UI 段、root10 节点图、root15/50 登记表、root43 版本串）
 *   ② root9 records（新增/删除/改字段，客户端控件类型码见 ui/src/client-kinds.ts）
 *   ③ 非 message root 体（root2 地图名、root43 版本串）以及 root9.f501 packed 索引
 * 现有 tools/gil-ui-diff.mjs 依赖 npx tsx + gsts CLI 且只比 UI/脚本语义；本工具只读、零依赖、
 * 覆盖 root 级 + 记录级 + 字段叶子级，专为"用户编辑器差分"取证设计。
 *
 * 用法：
 *   node tools/qax-diff.mjs <before.gil> <after.gil> [选项]
 *
 * 选项：
 *   --root <n[,n]>     额外做记录级差分的顶层 root（可重复；如 15,50）。9 已默认处理。
 *   --no-root9         跳过 root9 记录级差分
 *   --depth <n>        新增记录字段树 dump 深度（默认 6）
 *   --max-dump <n>     最多 dump 多少条新增记录（默认 8；0=不 dump）
 *   --max-leaf <n>     每条 changed 记录最多列多少叶子差异（默认 60）
 *   --json             输出 JSON（机器可读）
 *   --fail-on-diff     检测到差异时退出码 1（默认 0）
 *   --quiet            只打摘要
 *   -h, --help
 *
 * 判据约定：记录/字段身份按 wire 字段号+出现序号对齐（容忍同一语义的字节重排），
 * 叶子值以 varint 数值 / float32/64 / 可打印字符串 / 其余按长度+sha 前缀比较。
 * 只读，不修改任何输入文件。
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import process from 'node:process'

const UTF8 = new TextDecoder('utf-8', { fatal: false })
const OCCUR = new Map()

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function readVarint(buf, off) {
  let value = 0
  let shift = 0
  let byte
  do {
    if (off >= buf.length || shift > 63) return null
    byte = buf[off++]
    value += (byte & 0x7f) * 2 ** shift
    shift += 7
  } while (byte & 0x80)
  return { value, next: off }
}

/** 容错 wire 解析：null = 这段字节不是合法 message（非 message 根体走 raw 分支） */
function parseFields(buf) {
  const out = []
  let off = 0
  try {
    while (off < buf.length) {
      const key = readVarint(buf, off)
      if (!key || key.value >> 3 === 0) return null
      off = key.next
      const no = key.value >> 3
      const wire = key.value & 7
      if (wire === 0) {
        const v = readVarint(buf, off)
        if (!v) return null
        out.push({ no, wire, value: v.value })
        off = v.next
      } else if (wire === 2) {
        const l = readVarint(buf, off)
        if (!l || l.next + l.value > buf.length) return null
        out.push({ no, wire, value: buf.subarray(l.next, l.next + l.value) })
        off = l.next + l.value
      } else if (wire === 5) {
        if (off + 4 > buf.length) return null
        out.push({ no, wire, value: buf.subarray(off, off + 4) })
        off += 4
      } else if (wire === 1) {
        if (off + 8 > buf.length) return null
        out.push({ no, wire, value: buf.subarray(off, off + 8) })
        off += 8
      } else {
        return null
      }
    }
  } catch {
    return null
  }
  return out
}

function readU32BE(bytes, off) {
  return ((bytes[off] << 24) >>> 0) + (bytes[off + 1] << 16) + (bytes[off + 2] << 8) + bytes[off + 3]
}

/** 读 .gil：20B 头 + payload + 4B 尾；返回 { bytes, payload, top } 或抛错 */
function readGil(file) {
  const bytes = new Uint8Array(readFileSync(file))
  if (bytes.length < 24) throw new Error('file too small (' + bytes.length + 'B)')
  const head = readU32BE(bytes, 8)
  const tail = readU32BE(bytes, bytes.length - 4)
  if (head !== 0x0326 || tail !== 0x0679) {
    throw new Error('bad GIL header tags: head=0x' + head.toString(16) + ' tail=0x' + tail.toString(16) + ' (expected 0x326 / 0x679)')
  }
  const payload = bytes.subarray(20, bytes.length - 4)
  const top = parseFields(payload)
  if (!top) throw new Error('payload is not a parseable wire message')
  return { file, bytes, payload, top, sha: sha256(bytes) }
}

// ---------------- 值描述 ----------------
function asText(bytes, maxLen) {
  if (maxLen === undefined) maxLen = 200
  try {
    const t = UTF8.decode(bytes)
    if (!t.length || t.length > maxLen) return undefined
    // 允许字母/数字/标点/符号/空白；控制字符或替换字符视为二进制
    if (!/^[\p{L}\p{N}\p{P}\p{S}\p{Zs}\r\n\t]+$/u.test(t)) return undefined
    return t
  } catch {
    return undefined
  }
}

function asFloat(bytes) {
  if (bytes.length === 4) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, 4).getFloat32(0, true)
    return Number.isFinite(v) ? v : undefined
  }
  if (bytes.length === 8) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, 8).getFloat64(0, true)
    return Number.isFinite(v) ? v : undefined
  }
  return undefined
}

function describeField(f) {
  if (f.wire === 0) return 'varint=' + f.value
  const b = f.value
  if (f.wire === 1 || f.wire === 5) {
    const fl = asFloat(b)
    return 'fixed=' + (fl !== undefined ? fl : '0x' + Buffer.from(b).toString('hex'))
  }
  const t = asText(b)
  if (t !== undefined) return 'str=' + JSON.stringify(t)
  const fl = asFloat(b)
  if (fl !== undefined) return 'len=' + b.length + ' f=' + fl
  if (b.length === 0) return 'len=0'
  return 'len=' + b.length + ' hex=' + Buffer.from(b.subarray(0, 16)).toString('hex') + (b.length > 16 ? '..' : '')
}

/** 深度 dump 字段树（用于新增记录）。返回行数组 */
function dumpTree(buf, depth, lines, indent) {
  if (indent === undefined) indent = 0
  const fields = parseFields(buf)
  if (!fields) {
    lines.push('  '.repeat(indent) + '(non-message body) ' + describeRaw(buf))
    return false
  }
  for (const f of fields) {
    lines.push('  '.repeat(indent) + 'f' + f.no + ' ' + describeField(f))
    if (f.wire === 2 && depth > 1) {
      const sub = parseFields(f.value)
      if (sub) dumpTree(f.value, depth - 1, lines, indent + 1)
    }
  }
  return true
}

function describeRaw(bytes) {
  const t = asText(bytes, 80)
  if (t !== undefined) return 'text=' + JSON.stringify(t)
  const fl = asFloat(bytes)
  if (fl !== undefined) return 'f=' + fl
  return 'len=' + bytes.length + ' sha=' + sha256(bytes).slice(0, 12) + ' hex=' + Buffer.from(bytes.subarray(0, 12)).toString('hex')
}

// ---------------- 叶子扁平化（键 = 字段号+出现序号路径） ----------------
/**
 * flatten(buf) -> Map<path, leaf>
 * leaf = { kind: 'varint'|'fixed'|'text'|'blob', raw: Uint8Array|number, display }
 * 可解析为 message 的 wire2 字段递归；不可解析的 wire2 当叶子（text/blob）。
 */
function flatten(buf, basePath, out) {
  if (!out) out = new Map()
  const fields = parseFields(buf)
  if (!fields) {
    out.set(basePath || '(body)', { kind: 'blob', bytes: buf, display: describeRaw(buf) })
    return out
  }
  const seen = new Map()
  for (const f of fields) {
    const k = (seen.get(f.no) || 0) + 1
    seen.set(f.no, k)
    const p = (basePath ? basePath + '.' : '') + 'f' + f.no + '[' + k + ']'
    if (f.wire === 0) {
      out.set(p, { kind: 'varint', num: f.value, bytes: null, display: 'varint=' + f.value })
      continue
    }
    if (f.wire === 1 || f.wire === 5) {
      const fl = asFloat(f.value)
      out.set(p, { kind: 'fixed', num: fl, bytes: f.value, display: fl !== undefined ? 'f=' + fl : 'hex=' + Buffer.from(f.value).toString('hex') })
      continue
    }
    const sub = parseFields(f.value)
    if (sub) {
      flatten(f.value, p, out)
    } else {
      const t = asText(f.value)
      if (t !== undefined) out.set(p, { kind: 'text', str: t, bytes: f.value, display: 'str=' + JSON.stringify(t) })
      else out.set(p, { kind: 'blob', bytes: f.value, display: 'len=' + f.value.length + ' sha=' + sha256(f.value).slice(0, 12) })
    }
  }
  return out
}

function leafEqual(a, b) {
  if (!a || !b) return false
  if (a.kind !== b.kind) return false
  if (a.kind === 'varint') return a.num === b.num
  if (a.kind === 'fixed') {
    if (a.num !== undefined && b.num !== undefined) return a.num === b.num
    return Buffer.from(a.bytes).equals(Buffer.from(b.bytes))
  }
  if (a.kind === 'text') return a.str === b.str
  if (a.kind === 'blob') return Buffer.from(a.bytes).equals(Buffer.from(b.bytes))
  return false
}

/** 叶子级 diff：返回 [{path, before, after, type}] */
function leafDiff(beforeBuf, afterBuf, maxLeaf) {
  const a = flatten(beforeBuf, '')
  const b = flatten(afterBuf, '')
  const out = []
  const keys = new Set([...a.keys(), ...b.keys()])
  const sorted = [...keys].sort(compareLeafPath)
  for (const k of sorted) {
    const x = a.get(k)
    const y = b.get(k)
    if (x && y) {
      if (!leafEqual(x, y)) out.push({ path: k, type: 'changed', before: x.display, after: y.display })
    } else if (x) {
      out.push({ path: k, type: 'removed', before: x.display })
    } else {
      out.push({ path: k, type: 'added', after: y.display })
    }
    if (maxLeaf && out.length >= maxLeaf) break
  }
  return out
}

/** 路径排序：按字段号/序号数值排，避免 f10 排在 f2 前 */
function compareLeafPath(a, b) {
  const ta = pathTokens(a)
  const tb = pathTokens(b)
  const n = Math.min(ta.length, tb.length)
  for (let i = 0; i < n; i++) {
    if (ta[i].no !== tb[i].no) return ta[i].no - tb[i].no
    if (ta[i].occ !== tb[i].occ) return ta[i].occ - tb[i].occ
  }
  return ta.length - tb.length
}
function pathTokens(p) {
  const out = []
  const re = /f(\d+)\[(\d+)\]/g
  let m
  while ((m = re.exec(p))) out.push({ no: Number(m[1]), occ: Number(m[2]) })
  return out
}

// ---------------- .gil 结构访问 ----------------
function topField(gil, no) {
  return gil.top.find((f) => f.no === no)
}
function topFields(gil, no) {
  return gil.top.filter((f) => f.no === no)
}
function textTopField(gil, no) {
  const f = topField(gil, no)
  if (!f || f.wire !== 2) return undefined
  return asText(f.value, 120)
}
function root9Of(gil) {
  const r9 = topField(gil, 9)
  if (!r9 || r9.wire !== 2) return undefined
  const sec = parseFields(r9.value)
  if (!sec) return undefined
  const records = sec.filter((f) => f.no === 502 && f.wire === 2).map((f) => recordMeta(f))
  const packed = []
  const idx = sec.find((f) => f.no === 501 && f.wire === 2)
  if (idx) {
    let off = 0
    while (off < idx.value.length) {
      const v = readVarint(idx.value, off)
      if (!v) break
      packed.push(v.value)
      off = v.next
    }
  }
  return { section: sec, records, packed }
}

function recordMeta(field) {
  const m = parseFields(field.value)
  if (!m) return { id: undefined, key: 'seq:' + field.value.length, name: '(unparsed)', parent: undefined, size: field.value.length, raw: field.value, fields: undefined }
  const id = m.find((x) => x.no === 501 && x.wire === 0)?.value
  const parent = m.find((x) => x.no === 504 && x.wire === 0)?.value
  let name = ''
  for (const f of m) {
    if (f.no !== 505 || f.wire !== 2) continue
    const sub = parseFields(f.value)
    if (!sub) continue
    const type = sub.find((x) => x.no === 502 && x.wire === 0)?.value
    if (type !== 15) continue
    const nc = sub.find((x) => x.no === 12 && x.wire === 2)
    if (nc) {
      const nf = parseFields(nc.value)
      const t = nf?.find((x) => x.no === 501 && x.wire === 2)
      if (t) {
        const s = asText(t.value)
        if (s) name = s
      }
    }
  }
  const comps = []
  for (const f of m) {
    if (f.no !== 505 || f.wire !== 2) continue
    const sub = parseFields(f.value)
    if (!sub) continue
    const type = sub.find((x) => x.no === 502 && x.wire === 0)?.value
    if (typeof type === 'number') comps.push(type)
  }
  return { id, key: id !== undefined ? 'id:' + id : 'seq:' + field.value.length, name, parent, size: field.value.length, raw: field.value, fields: m, comps }
}

// ---------------- root 级概要 ----------------
function rootSummary(gil) {
  const map = new Map()
  for (const f of gil.top) {
    const e = map.get(f.no) || { no: f.no, count: 0, bytes: 0, wire: f.wire, message: true, text: undefined }
    e.count++
    if (f.wire === 2) {
      e.bytes += f.value.length
      if (e.text === undefined) {
        const t = asText(f.value, 60)
        if (t !== undefined) e.text = t
        else if (!parseFields(f.value)) e.message = false
      }
    } else {
      e.bytes += 1
      if (e.wire === 2) e.message = false
    }
    map.set(f.no, e)
  }
  return map
}

function mapMeta(gil) {
  return {
    file: path.resolve(gil.file),
    size: gil.bytes.length,
    sha256: gil.sha,
    mapId: topField(gil, 1)?.wire === 0 ? topField(gil, 1).value : undefined,
    name: textTopField(gil, 2),
    version: textTopField(gil, 43)
  }
}

function diffRoots(before, after) {
  const a = rootSummary(before)
  const b = rootSummary(after)
  const nums = [...new Set([...a.keys(), ...b.keys()])].sort(function (x, y) { return x - y })
  const rows = []
  for (const no of nums) {
    const x = a.get(no)
    const y = b.get(no)
    let status
    if (x && !y) status = 'removed'
    else if (!x && y) status = 'added'
    else if (x.count === y.count && x.bytes === y.bytes && x.message === y.message) status = 'same'
    else status = 'changed'
    rows.push({
      root: no,
      status,
      before: x ? { count: x.count, bytes: x.bytes, wire: x.wire, message: x.message, text: x.text } : undefined,
      after: y ? { count: y.count, bytes: y.bytes, wire: y.wire, message: y.message, text: y.text } : undefined
    })
  }
  return rows
}

// ---------------- 记录集差分 ----------------
function recordKeyOf(field, index) {
  const m = parseFields(field.value)
  if (!m) return 'sha:' + sha256(field.value).slice(0, 12)
  for (const pick of [501, 1, 2, 3, 4]) {
    const hit = m.find((x) => x.no === pick && x.wire === 0)
    if (hit) return 'id:' + hit.value
  }
  return 'sha:' + sha256(field.value).slice(0, 12)
}

/** 把一组记录按 key 建 map（重复 key 追加 #2 #3，保持稳定） */
function indexRecords(fields) {
  const map = new Map()
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i]
    let key = recordKeyOf(f, i)
    let n = 1
    while (map.has(key)) {
      n++
      key = key.replace(/#\d+$/, '') + '#' + n
    }
    map.set(key, { key, field: f, index: i })
  }
  return map
}

/** 记录内可直接读的短文本字段（脚本登记表 f2=name/f3=path 等，帮助人读差异） */
function textHintsOf(meta) {
  const hints = []
  if (!meta.fields) return hints
  for (const f of meta.fields) {
    if (f.wire !== 2 || f.no === 505) continue
    const t = asText(f.value, 80)
    if (t !== undefined) hints.push({ no: f.no, text: t })
    if (hints.length >= 3) break
  }
  return hints
}

function recordInfo(field) {
  const meta = recordMeta(field)
  return {
    id: meta.id,
    name: meta.name,
    parent: meta.parent,
    size: field.value.length,
    comps: meta.comps,
    textHints: textHintsOf(meta),
    raw: field.value
  }
}

/**
 * 记录级差分（root9 与任意 root 通用）
 * opts = { depth, maxDump, maxLeaf }
 */
function diffRecordFields(beforeFields, afterFields, opts) {
  const a = indexRecords(beforeFields)
  const b = indexRecords(afterFields)
  const added = []
  const removed = []
  const changed = []
  const keys = [...new Set([...a.keys(), ...b.keys()])]
  for (const k of keys) {
    const x = a.get(k)
    const y = b.get(k)
    if (x && !y) removed.push(recordInfo(x.field))
    else if (!x && y) added.push(recordInfo(y.field))
    else {
      const changedLeaves = leafDiff(x.field.value, y.field.value, 0)
      const rawEqual = Buffer.from(x.field.value).equals(Buffer.from(y.field.value))
      if (!rawEqual || changedLeaves.length) {
        changed.push({
          key: k,
          before: recordInfo(x.field),
          after: recordInfo(y.field),
          rawEqual,
          leaves: changedLeaves,
          leavesShown: changedLeaves.slice(0, opts.maxLeaf),
          leavesTotal: changedLeaves.length
        })
      }
    }
  }
  return { added, removed, changed }
}

/** 任意 root 的记录级差分：root 体是 message，子字段（wire2）视为记录 */
function diffRootRecords(before, after, rootNo, opts) {
  const bf = topFields(before, rootNo)
  const af = topFields(after, rootNo)
  if (!bf.length && !af.length) return undefined
  const result = { root: rootNo, occurrences: [], raw: [] }
  if (bf.length === 1 && af.length === 1) {
    const bVal = bf[0]
    const aVal = af[0]
    // 非 message root（版本串等）
    if (bVal.wire !== 2 && aVal.wire !== 2) {
      result.kind = 'varint'
      result.beforeValue = bVal.value
      result.afterValue = aVal.value
      return result
    }
    const bMsg = bVal.wire === 2 ? parseFields(bVal.value) : null
    const aMsg = aVal.wire === 2 ? parseFields(aVal.value) : null
    if (!bMsg || !aMsg) {
      result.kind = 'raw'
      result.before = bVal.wire === 2 ? describeRaw(bVal.value) : String(bVal.value)
      result.after = aVal.wire === 2 ? describeRaw(aVal.value) : String(aVal.value)
      return result
    }
    const bRecs = bMsg.filter((x) => x.no !== 501 && x.wire === 2)
    const aRecs = aMsg.filter((x) => x.no !== 501 && x.wire === 2)
    const isRecordList = bRecs.length + aRecs.length > 0
    if (!isRecordList) {
      result.kind = 'message'
      result.leaves = leafDiff(bVal.value, aVal.value, 0)
      return result
    }
    result.kind = 'records'
    const d = diffRecordFields(bRecs, aRecs, opts)
    result.added = d.added
    result.removed = d.removed
    result.changed = d.changed
    result.beforeCount = bRecs.length
    result.afterCount = aRecs.length
    return result
  }
  // 多次出现：逐 occurrence 独立比
  result.kind = 'multi'
  for (let i = 0; i < Math.max(bf.length, af.length); i++) {
    const x = bf[i]
    const y = af[i]
    const entry = { index: i }
    if (x && !y) entry.status = 'removed'
    else if (!x && y) entry.status = 'added'
    else if (x.wire === 2 && y.wire === 2) {
      const same = Buffer.from(x.value).equals(Buffer.from(y.value))
      entry.status = same ? 'same' : 'changed'
      if (!same && x.value.length + y.value.length > 0) entry.leaves = leafDiff(x.value, y.value, opts.maxLeaf)
    } else {
      entry.status = (x.wire === y.wire && x.value === y.value) ? 'same' : 'changed'
    }
    result.occurrences.push(entry)
  }
  return result
}

// ---------------- root9 ----------------
function diffRoot9(before, after, opts) {
  const a = root9Of(before)
  const b = root9Of(after)
  if (!a || !b) return { error: 'one side missing parseable root9', beforeHas: !!a, afterHas: !!b }
  const d = diffRecordFields(a.records.map((r) => ({ no: 502, wire: 2, value: r.raw })), b.records.map((r) => ({ no: 502, wire: 2, value: r.raw })), opts)
  const packedAdded = b.packed.filter((id) => !a.packed.includes(id))
  const packedRemoved = a.packed.filter((id) => !b.packed.includes(id))
  return {
    beforeRecords: a.records.length,
    afterRecords: b.records.length,
    packedBefore: a.packed.length,
    packedAfter: b.packed.length,
    packedAdded,
    packedRemoved,
    added: d.added,
    removed: d.removed,
    changed: d.changed
  }
}

// ---------------- 输出 ----------------
function fmtBytes(n) {
  return n + 'B'
}
function fmtCell(x) {
  if (!x) return '-'
  return fmtBytes(x.bytes) + '/' + x.count + 'x'
}

function linesForRecord(rec, prefix, opts, out) {
  const hints = rec.textHints && rec.textHints.length ? ' texts=[' + rec.textHints.map(function (h) { return 'f' + h.no + '=' + JSON.stringify(h.text) }).join(', ') + ']' : ''
  out.push(prefix + ' id=' + rec.id + ' name=' + JSON.stringify(rec.name || '') + ' parent=' + (rec.parent === undefined ? '-' : rec.parent) + ' size=' + rec.size + 'B' + (rec.comps && rec.comps.length ? ' comps=[' + rec.comps.join(',') + ']' : '') + hints)
  if (opts.dumpAdded && opts.depth > 0) {
    const lines = []
    dumpTree(rec.raw, opts.depth, lines)
    for (const l of lines) out.push('    ' + l)
  }
}

function linesForChangedRecord(ch, out, opts) {
  out.push('  CHANGED key=' + ch.key + ' name=' + JSON.stringify(ch.after.name || ch.before.name || '') + ' size ' + ch.before.size + 'B -> ' + ch.after.size + 'B' + (ch.rawEqual ? ' (raw bytes equal; only field-order/shape diff)' : ''))
  if (!ch.leavesShown || !ch.leavesShown.length) {
    out.push('    (no parseable leaf diff; raw sha ' + sha256(ch.before.raw).slice(0, 12) + ' -> ' + sha256(ch.after.raw).slice(0, 12) + ')')
    return
  }
  for (const l of ch.leavesShown) {
    if (l.type === 'added') out.push('    + ' + l.path + ': ' + l.after)
    else if (l.type === 'removed') out.push('    - ' + l.path + ': ' + l.before)
    else out.push('    ~ ' + l.path + ': ' + l.before + ' -> ' + l.after)
  }
  if (ch.leavesTotal > ch.leavesShown.length) out.push('    ... (' + (ch.leavesTotal - ch.leavesShown.length) + ' more leaf diffs; 用 --max-leaf 调大)')
}

function formatRoot9(r, opts, out) {
  if (!r) return
  out.push('')
  out.push('== ROOT 9 (UI records) ==')
  if (r.error) {
    out.push('  ' + r.error + ' (before=' + r.beforeHas + ' after=' + r.afterHas + ')')
    return
  }
  out.push('  records: ' + r.beforeRecords + ' -> ' + r.afterRecords + '; packedIndex(f501): ' + r.packedBefore + ' -> ' + r.packedAfter)
  if (r.packedAdded.length) out.push('  packedIndex added: ' + r.packedAdded.join(','))
  if (r.packedRemoved.length) out.push('  packedIndex removed: ' + r.packedRemoved.join(','))
  if (!r.added.length && !r.removed.length && !r.changed.length) {
    out.push('  (no record-level changes)')
    return
  }
  out.push('  ADDED ' + r.added.length)
  for (const rec of r.added) linesForRecord(rec, '  +', opts, out)
  out.push('  REMOVED ' + r.removed.length)
  for (const rec of r.removed) out.push('  - id=' + rec.id + ' name=' + JSON.stringify(rec.name || '') + ' size=' + rec.size + 'B')
  out.push('  CHANGED ' + r.changed.length)
  for (const ch of r.changed) linesForChangedRecord(ch, out, opts)
}

function formatExtraRoot(res, opts, out) {
  if (!res) return
  out.push('')
  out.push('== ROOT ' + res.root + ' ==')
  if (res.kind === 'varint') {
    out.push('  varint ' + res.beforeValue + ' -> ' + res.afterValue)
    return
  }
  if (res.kind === 'raw') {
    out.push('  non-message body: ' + (res.before === res.after ? 'same' : res.before + ' -> ' + res.after))
    return
  }
  if (res.kind === 'message') {
    out.push('  message body; ' + res.leaves.length + ' leaf diff(s)')
    for (const l of res.leaves.slice(0, opts.maxLeaf)) {
      if (l.type === 'added') out.push('    + ' + l.path + ': ' + l.after)
      else if (l.type === 'removed') out.push('    - ' + l.path + ': ' + l.before)
      else out.push('    ~ ' + l.path + ': ' + l.before + ' -> ' + l.after)
    }
    return
  }
  if (res.kind === 'multi') {
    for (const o of res.occurrences) {
      if (o.status === 'same') continue
      out.push('  occurrence ' + o.index + ': ' + o.status)
      for (const l of (o.leaves || [])) out.push('    ' + (l.type === 'added' ? '+' : l.type === 'removed' ? '-' : '~') + ' ' + l.path + ': ' + (l.before || '') + (l.after ? ' -> ' + l.after : ''))
    }
    return
  }
  // records
  out.push('  records: ' + res.beforeCount + ' -> ' + res.afterCount)
  if (res.added && res.added.length) {
    out.push('  ADDED ' + res.added.length)
    for (const rec of res.added) linesForRecord(rec, '  +', opts, out)
  }
  if (res.removed && res.removed.length) {
    out.push('  REMOVED ' + res.removed.length)
    for (const rec of res.removed) out.push('  - key=' + rec.key + ' size=' + rec.size + 'B')
  }
  if (res.changed && res.changed.length) {
    out.push('  CHANGED ' + res.changed.length)
    for (const ch of res.changed) linesForChangedRecord(ch, out, opts)
  }
}

function hasAnyDiff(roots, r9, extras) {
  if (roots.some((r) => r.status !== 'same')) return true
  if (r9 && !r9.error && (r9.added.length || r9.removed.length || r9.changed.length || r9.packedAdded.length || r9.packedRemoved.length)) return true
  for (const k of Object.keys(extras)) {
    const r = extras[k]
    if (!r) continue
    if (r.kind === 'records' && (r.added && r.added.length || r.removed && r.removed.length || r.changed && r.changed.length)) return true
    if (r.kind === 'varint' && r.beforeValue !== r.afterValue) return true
    if (r.kind === 'raw' && r.before !== r.after) return true
    if (r.kind === 'message' && r.leaves.length) return true
    if (r.kind === 'multi' && r.occurrences.some((o) => o.status !== 'same')) return true
  }
  return false
}

// ---------------- CLI ----------------
const USAGE = [
  '用法: node tools/qax-diff.mjs <before.gil> <after.gil> [选项]',
  '',
  '选项:',
  '  --root <n[,n]>   额外做记录级差分的顶层 root（可重复；例如 --root 15,50）',
  '  --no-root9       跳过 root9 记录级差分',
  '  --depth <n>      新增记录字段树 dump 深度（默认 6）',
  '  --max-dump <n>   最多 dump 多少条新增记录（默认 8；0=不 dump）',
  '  --max-leaf <n>   每条 changed 记录最多列多少叶子差异（默认 60）',
  '  --json           输出 JSON',
  '  --fail-on-diff   有差异时退出码 1',
  '  --quiet          只输出摘要',
  '  -h, --help'
].join('\n')

function main() {
  const argv = process.argv.slice(2)
  if (!argv.length || argv.includes('-h') || argv.includes('--help')) {
    console.log(USAGE)
    process.exit(argv.length ? 0 : 2)
  }
  const opts = { roots: [], depth: 6, maxDump: 8, maxLeaf: 60, json: false, noRoot9: false, failOnDiff: false, quiet: false, dumpAdded: true }
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--root') {
      const v = argv[++i]
      for (const s of String(v || '').split(',')) {
        const n = Number(s)
        if (Number.isFinite(n)) opts.roots.push(n)
      }
    } else if (a === '--no-root9') opts.noRoot9 = true
    else if (a === '--depth') opts.depth = Math.max(0, Number(argv[++i]) || 0)
    else if (a === '--max-dump') opts.maxDump = Math.max(0, Number(argv[++i]) || 0)
    else if (a === '--max-leaf') opts.maxLeaf = Math.max(1, Number(argv[++i]) || 60)
    else if (a === '--json') opts.json = true
    else if (a === '--fail-on-diff') opts.failOnDiff = true
    else if (a === '--quiet') opts.quiet = true
    else if (a.startsWith('--')) {
      console.error('unknown option: ' + a)
      process.exit(2)
    } else positional.push(a)
  }
  if (positional.length !== 2) {
    console.error(USAGE)
    process.exit(2)
  }
  if (opts.maxDump === 0) opts.dumpAdded = false
  let before
  let after
  try {
    before = readGil(positional[0])
    after = readGil(positional[1])
  } catch (e) {
    console.error('[qax-diff] ' + e.message)
    process.exit(2)
  }
  const metaBefore = mapMeta(before)
  const metaAfter = mapMeta(after)
  const roots = diffRoots(before, after)
  const r9 = opts.noRoot9 ? undefined : diffRoot9(before, after, opts)
  const extras = {}
  for (const n of opts.roots) {
    if (n === 9) continue
    extras[n] = diffRootRecords(before, after, n, opts)
  }
  const diff = hasAnyDiff(roots, r9, extras)
  const summary = {
    rootChanges: roots.filter((r) => r.status !== 'same').length,
    root9: r9 && !r9.error ? { added: r9.added.length, removed: r9.removed.length, changed: r9.changed.length, packedAdded: r9.packedAdded.length, packedRemoved: r9.packedRemoved.length } : undefined,
    extraRoots: {}
  }
  for (const k of Object.keys(extras)) {
    const r = extras[k]
    summary.extraRoots[k] = r === undefined ? 'absent'
      : r.kind === 'records' ? { added: r.added.length, removed: r.removed.length, changed: r.changed.length }
      : r.kind
  }

  if (opts.json) {
    console.log(JSON.stringify({ before: metaBefore, after: metaAfter, roots, root9: r9, extraRoots: extras, summary, diff }, null, 2))
  } else {
    const out = []
    out.push('== qax-diff ==')
    out.push('before: ' + metaBefore.file)
    out.push('  size=' + metaBefore.size + ' sha256=' + metaBefore.sha256 + ' mapId=' + metaBefore.mapId + ' name=' + JSON.stringify(metaBefore.name || '') + ' version=' + JSON.stringify(metaBefore.version || ''))
    out.push('after : ' + metaAfter.file)
    out.push('  size=' + metaAfter.size + ' sha256=' + metaAfter.sha256 + ' mapId=' + metaAfter.mapId + ' name=' + JSON.stringify(metaAfter.name || '') + ' version=' + JSON.stringify(metaAfter.version || ''))
    out.push('  delta size=' + (metaAfter.size - metaBefore.size) + 'B' + (metaBefore.mapId !== metaAfter.mapId ? ' mapId DIFFERS' : ''))
    if (!opts.quiet) {
      out.push('')
      out.push('== TOP ROOTS (bytes/count) ==')
      const changedRoots = roots.filter((r) => r.status !== 'same')
      if (!changedRoots.length) out.push('  all root fields identical (' + roots.length + ' roots)')
      for (const r of changedRoots) {
        let note = ''
        if (r.before && !r.before.message) note += ' before(non-message' + (r.before.text !== undefined ? ' text=' + JSON.stringify(r.before.text) : '') + ')'
        if (r.after && !r.after.message) note += ' after(non-message' + (r.after.text !== undefined ? ' text=' + JSON.stringify(r.after.text) : '') + ')'
        out.push('  root ' + r.root + ': ' + fmtCell(r.before) + ' -> ' + fmtCell(r.after) + ' [' + r.status + ']' + note)
      }
    }
    if (!opts.noRoot9) formatRoot9(r9, opts, out)
    for (const n of opts.roots) {
      if (n === 9) continue
      formatExtraRoot(extras[n], opts, out)
    }
    out.push('')
    out.push('== SUMMARY ==')
    out.push('  diff=' + diff + ' rootChanges=' + summary.rootChanges + (summary.root9 ? ' root9(+/' + summary.root9.added + ' -/' + summary.root9.removed + ' ~/' + summary.root9.changed + ')' : ''))
    console.log(out.join('\n'))
  }
  process.exit(opts.failOnDiff && diff ? 1 : 0)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main()

export {
  readGil,
  readVarint,
  parseFields,
  asText,
  asFloat,
  root9Of,
  recordMeta,
  topField,
  topFields,
  mapMeta,
  describeRaw,
  describeField,
  flatten,
  leafDiff
}

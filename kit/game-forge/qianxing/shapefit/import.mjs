/**
 * qianxing/shapefit · import.mjs
 *
 * 把 shapefit 的容器节点 GIA 直接写成 .gil 记录（模板 + 容器实例），不经过编辑器导入。
 * 用法：
 *   node qianxing/shapefit/import.mjs --gia <file> --gil <file> [--container <id>] [--name <n>] [--out <file> | --write]
 * 语义（2026-12-05 编辑器导入/拖入同图差分定谳）：
 *   - 模板根 parent=null，进 root9 f501 packedIndex；子记录 f504=模板根；
 *   - 模板根 info = guid + index（全图自增序号）+ related []；子记录 guid + index；
 *   - 实例是模板子树深拷贝：根 f504=容器、children 插到容器 f503 首位；info 只留 guid；
 *   - 内容只做 GUID/index/children/parent/nodeRef 重映射，图元 data 字段级不动。
 * --write 写回前会生成 <gil>.autoimport.bak。
 */

import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { HostToolError, resolveHostTool } from '../adapters/host-tools.mjs';

// qax-diff 是零依赖 wire 解析器：优先套件 vendor，其次宿主 tools/（解析顺序见 adapters/host-tools.mjs）。
let qax;
try {
  const resolved = resolveHostTool('qax-diff.mjs', { useCases: ['shapefit GIA → .gil 导入（模板 + 实例写入）'] });
  qax = await import(pathToFileURL(resolved.path).href);
} catch (error) {
  if (error instanceof HostToolError) {
    console.error('[' + error.code + '] ' + error.message);
    console.error('补救：' + error.remedy);
    process.exit(2);
  }
  throw error;
}
const { parseFields, readVarint } = qax;

function wvar(n) {
  const out = [];
  do { let b = n & 0x7f; n = Math.floor(n / 128); if (n > 0) b |= 0x80; out.push(b); } while (n > 0);
  return Buffer.from(out);
}
function tag(no, wire) { return wvar((no << 3) | wire); }
function fVarint(no, v) { return Buffer.concat([tag(no, 0), wvar(v)]); }
function fBytes(no, b) { return Buffer.concat([tag(no, 2), wvar(b.length), b]); }
function emit(fields) {
  const parts = [];
  for (const f of fields) {
    if (f.wire === 0) parts.push(fVarint(f.no, f.value));
    else if (f.wire === 2) parts.push(fBytes(f.no, Buffer.from(f.value)));
    else if (f.wire === 5) parts.push(Buffer.concat([tag(f.no, 5), Buffer.from(f.value)]));
    else if (f.wire === 1) parts.push(Buffer.concat([tag(f.no, 1), Buffer.from(f.value)]));
    else throw new Error('unsupported wire ' + f.wire);
  }
  return Buffer.concat(parts);
}
function packed(ids) { const parts = ids.map(wvar); return Buffer.concat(parts); }
function parsePacked(buf) {
  const out = []; let off = 0;
  while (off < buf.length) { const v = readVarint(buf, off); if (!v) return null; out.push(v.value); off = v.next; }
  return out;
}

// ---- GIA: root + accessory content wrappers ----
function giaContents(file) {
  const bytes = readFileSync(file);
  const payload = bytes.subarray(20, bytes.length - 4);
  const top = parseFields(payload);
  const graphUnits = top.filter(f => f.no === 1 && f.wire === 2);
  const accUnits = top.filter(f => f.no === 2 && f.wire === 2);
  function contentOf(unitBytes) {
    const uf = parseFields(unitBytes);
    const ui = uf.find(f => f.no === 19 && f.wire === 2);
    if (!ui) throw new Error('unit without ui');
    const group = parseFields(ui.value).find(f => f.no === 1 && f.wire === 2);
    if (!group) throw new Error('unit without content');
    return Buffer.from(group.value);
  }
  const root = contentOf(graphUnits[0].value);
  const accessories = accUnits.map(a => contentOf(a.value));
  return { root, accessories };
}

// ---- id remap in a message tree ----
function remapIds(bytes, idMap, depth) {
  if (depth > 12) return bytes;
  const fields = parseFields(bytes);
  if (!fields) {
    // try packed ids
    const ids = parsePacked(bytes);
    if (ids && ids.length && ids.every(v => v > 0)) {
      let touched = false;
      const out = ids.map(v => { if (idMap.has(v)) { touched = true; return idMap.get(v); } return v; });
      if (touched) return packed(out);
    }
    return bytes;
  }
  for (const f of fields) {
    if (f.wire === 0) { if (idMap.has(f.value)) f.value = idMap.get(f.value); }
    else if (f.wire === 2) { f.value = remapIds(f.value, idMap, depth + 1); }
  }
  return emit(fields);
}

function transformInfo(bytes, ctx) {
  const fields = parseFields(bytes);
  const hasGuid = fields.some(f => f.no === 11);
  if (ctx.stripMeta && !hasGuid) return null; // drop the whole index/related info entry
  const out = [];
  for (const f of fields) {
    if (f.no === 11) { // guid wrapper
      const inner = parseFields(f.value);
      for (const x of inner) if (x.no === 501) x.value = ctx.guid;
      out.push({ no: 11, wire: 2, value: emit(inner) });
    } else if (f.no === 12) { // index wrapper
      if (ctx.stripMeta) continue;
      const inner = parseFields(f.value);
      for (const x of inner) if (x.no === 501) x.value = ctx.index;
      out.push({ no: 12, wire: 2, value: emit(inner) });
    } else if (f.no === 14) { // related wrapper
      if (ctx.stripMeta) continue;
      out.push({ no: 14, wire: 2, value: Buffer.alloc(0) });
    } else {
      out.push(f);
    }
  }
  return emit(out);
}

function transformContent(bytes, ctx) {
  const fields = parseFields(bytes);
  const out = [];
  let sawParent = false;
  for (const f of fields) {
    if (f.no === 501) { out.push({ no: 501, wire: 0, value: ctx.guid }); continue; }
    if (f.no === 502) {
      const info = transformInfo(f.value, ctx);
      if (info !== null) out.push({ no: 502, wire: 2, value: info });
      continue;
    }
    if (f.no === 503) {
      if (ctx.children !== undefined) out.push({ no: 503, wire: 2, value: packed(ctx.children) });
      else out.push(f);
      continue;
    }
    if (f.no === 504) { sawParent = true; if (ctx.parent !== null && ctx.parent !== undefined) out.push({ no: 504, wire: 0, value: ctx.parent }); continue; }
    if (f.no === 505) { out.push({ no: 505, wire: 2, value: remapIds(f.value, ctx.idMap, 0) }); continue; }
    out.push(f);
  }
  if (!sawParent && ctx.parent !== null && ctx.parent !== undefined) {
    out.push({ no: 504, wire: 0, value: ctx.parent });
  }
  return emit(out);
}

// 名字读出来：f505 里 12.501 是一个字符串
function nameOf(bytes) {
  for (const b of parseFields(bytes) || []) {
    if (b.no !== 505 || b.wire !== 2) continue;
    const bf = parseFields(b.value);
    const s12 = bf && bf.find((y) => y.no === 12 && y.wire === 2);
    if (!s12) continue;
    const inner = parseFields(s12.value);
    const v = inner && inner.find((y) => y.no === 501 && y.wire === 2);
    if (v) return Buffer.from(v.value).toString('utf8');
  }
  return null;
}

/** root9 里"顶层模板记录"（parent=null 且有名字）按名字查重 */
function findTemplateByName(section, name) {
  if (!name) return null;
  for (const f of section) {
    if (f.no !== 502 || f.wire !== 2) continue;
    const cf = parseFields(f.value);
    const g = cf.find((x) => x.no === 501);
    const par = cf.find((x) => x.no === 504 && x.wire === 0);
    if (!g || par) continue;
    if (nameOf(f.value) === name) return g.value;
  }
  return null;
}

function contentGuid(bytes) { const f = parseFields(bytes).find(x => x.no === 501); return f ? f.value : null; }
function contentChildren(bytes) { const f = parseFields(bytes).find(x => x.no === 503); return f ? (parsePacked(f.value) || []) : []; }

// ---- GIL root9 ----
function readGil(file) {
  const bytes = readFileSync(file);
  const payload = bytes.subarray(20, bytes.length - 4);
  const top = parseFields(payload);
  const r9field = top.find(f => f.no === 9 && f.wire === 2);
  const section = parseFields(r9field.value);
  return { bytes, payload, top, section, r9field };
}
function maxRecordId(section) {
  let max = 0;
  for (const f of section) if (f.no === 502 && f.wire === 2) {
    const g = parseFields(f.value).find(x => x.no === 501);
    if (g && g.value > max) max = g.value;
  }
  return max;
}
function maxIndex(section) {
  let max = 0;
  for (const f of section) if (f.no === 502 && f.wire === 2) {
    for (const info of parseFields(f.value).filter(x => x.no === 502 && x.wire === 2)) {
      for (const x of parseFields(info.value) || []) {
        if (x.no === 12 && x.wire === 2) {
          const inner = parseFields(x.value);
          const v = inner && inner.find(y => y.no === 501);
          if (v && v.value > max) max = v.value;
        }
      }
    }
  }
  return max;
}
function buildGil(top, payloadLen) {
  const newLen = 24 + payloadLen;
  const head = Buffer.alloc(20);
  head.writeUInt32BE(newLen - 4, 0);
  head.writeUInt32BE(1, 4);
  head.writeUInt32BE(0x326, 8);
  head.writeUInt32BE(2, 12);
  head.writeUInt32BE(payloadLen, 16);
  const tail = Buffer.alloc(4); tail.writeUInt32BE(0x679, 0);
  return Buffer.concat([head, emit(top), tail]);
}

// ---- main ----
const args = process.argv.slice(2);
function arg(name, def) { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : def; }
const giaPath = arg('gia'); const gilPath = arg('gil'); const containerId = Number(arg('container', '1073742503'));
const nameOverride = arg('name'); const outPath = arg('out'); const write = args.includes('--write');
const force = args.includes('--force');
if (!giaPath || !gilPath) { console.error('usage: --gia <file> --gil <file> [--container id] [--out file|--write]'); process.exit(2); }

const gia = giaContents(giaPath);
const gil = readGil(gilPath);
const section = gil.section;
const maxId = maxRecordId(section);
const maxIdx = maxIndex(section);
// 幂等闸（2026-12-06）：同名模板已在图里就跳过，除非 --force。
// 为什么按名字：模板 GUID 每次导入都会变，名字是编辑器里唯一稳定的身份（导入后编辑器会用 GIA 的名字）。
{
  const desiredName = nameOverride || nameOf(gia.root);
  if (!force && desiredName) {
    const hit = findTemplateByName(section, desiredName);
    if (hit) {
      console.log(JSON.stringify({
        skipped: true,
        reason: 'template name exists',
        name: desiredName,
        templateRoot: hit,
        hint: '用 --force 强制再导一份，或 --name 换名字',
      }, null, 2));
      process.exit(0);
    }
  }
}
const rootContent = gia.root;
const rootGuid = contentGuid(rootContent);
const byGuid = new Map(gia.accessories.map(c => [contentGuid(c), c]));
const order = contentChildren(rootContent);
const children = order.map(id => byGuid.get(id));
if (children.some(c => !c)) throw new Error('GIA children/accessories mismatch');
const N = children.length;
const tplRoot = maxId + 1;
const tplChildIds = Array.from({ length: N }, (_, i) => tplRoot + 1 + i);
const instRoot = tplRoot + 1 + N;
const instChildIds = Array.from({ length: N }, (_, i) => instRoot + 1 + i);
const idMap = new Map([[rootGuid, tplRoot]]);
order.forEach((oldId, i) => idMap.set(oldId, tplChildIds[i]));
const instIdMap = new Map([[rootGuid, instRoot]]);
order.forEach((oldId, i) => instIdMap.set(oldId, instChildIds[i]));

const tplRootContent = transformContent(rootContent, { guid: tplRoot, index: maxIdx + 1, parent: null, children: tplChildIds, idMap, stripMeta: false });
const tplChildContents = children.map((c, i) => transformContent(c, { guid: tplChildIds[i], index: maxIdx + 2 + i, parent: tplRoot, children: [], idMap, stripMeta: false }));
const instRootContent = transformContent(rootContent, { guid: instRoot, parent: containerId, children: instChildIds, idMap: instIdMap, stripMeta: true });
const instChildContents = children.map((c, i) => transformContent(c, { guid: instChildIds[i], parent: instRoot, children: [], idMap: instIdMap, stripMeta: true }));

// template name override
function setName(bytes, name) {
  if (!name) return bytes;
  const fields = parseFields(bytes);
  for (const f of fields) if (f.no === 505 && f.wire === 2) {
    const sub = parseFields(f.value);
    if (sub && sub.some(x => x.no === 12)) {
      for (const x of sub) if (x.no === 12) {
        const inner = parseFields(x.value);
        const s = inner && inner.find(y => y.no === 501);
        if (s && s.wire === 2) { s.value = Buffer.from(name, 'utf8'); x.value = emit(inner); }
      }
      f.value = emit(sub);
    }
  }
  return emit(fields);
}
const tplRootNamed = setName(tplRootContent, nameOverride);
const instRootNamed = setName(instRootContent, nameOverride);

// container children: prepend instance root
for (const f of section) {
  if (f.no !== 502 || f.wire !== 2) continue;
  const cf = parseFields(f.value);
  const g = cf.find(x => x.no === 501);
  if (!g || g.value !== containerId) continue;
  const ch = cf.find(x => x.no === 503 && x.wire === 2);
  let ids = ch ? (parsePacked(ch.value) || []) : [];
  ids = [instRoot, ...ids];
  if (ch) ch.value = packed(ids); else cf.push({ no: 503, wire: 2, value: packed(ids) });
  f.value = emit(cf);
  break;
}
// template root into packed index
for (const f of section) {
  if (f.no === 501 && f.wire === 2) {
    const ids = parsePacked(f.value) || [];
    if (!ids.includes(tplRoot)) ids.push(tplRoot);
    f.value = packed(ids);
  }
}
// append records
for (const c of [tplRootNamed, ...tplChildContents, instRootNamed, ...instChildContents]) {
  section.push({ no: 502, wire: 2, value: c });
}
// rebuild
const top = gil.top;
const r9field = top.find(f => f.no === 9 && f.wire === 2);
r9field.value = emit(section);
const payload = emit(top);
const outBytes = buildGil(top, payload.length);

const target = outPath || (gilPath + '.autoimport.gil');
writeFileSync(target, outBytes);
console.log(JSON.stringify({ target, templateRoot: tplRoot, children: N, instanceRoot: instRoot, containerId, bytes: outBytes.length }, null, 2));
if (write) { copyFileSync(gilPath, gilPath + '.autoimport.bak'); writeFileSync(gilPath, outBytes); console.log('written', gilPath); }

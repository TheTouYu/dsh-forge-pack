// qianxing/verify/cli.mjs — 真机试玩清单的加载/写出（forge qianxing verify 与独立脚本共用）
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildChecklist, renderChecklistMarkdown } from './checklist.mjs';

export function resolveBlueprintPath(source) {
  const resolved = path.resolve(source || '.');
  let isDir = false;
  try {
    isDir = statSync(resolved).isDirectory();
  } catch {
    throw new Error('路径不存在：' + source);
  }
  if (!isDir) return resolved;
  for (const rel of ['qianxing/out/blueprint.json', 'blueprint.json']) {
    const candidate = path.join(resolved, rel);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('在 ' + source + ' 找不到蓝图（先 forge qianxing build，或直接传 blueprint.json）');
}

export function loadBlueprint(source) {
  const file = resolveBlueprintPath(source);
  try {
    return { file, blueprint: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (error) {
    throw new Error('蓝图不是合法 JSON：' + file + '（' + error.message + '）');
  }
}

export function loadAudioRefs(file) {
  if (!file) return [];
  const data = JSON.parse(readFileSync(path.resolve(file), 'utf8'));
  const refs = data.refs || {};
  const out = [];
  for (const kind of ['bgm', 'sound', 'effect']) {
    for (const [id, entry] of Object.entries(refs[kind] || {})) {
      out.push({ id, kind, title: (entry && (entry.title || entry.name)) || '' });
    }
  }
  if (out.length === 0 && Array.isArray(data.picks)) {
    for (const pick of data.picks) out.push({ id: pick.assetId || pick.id, kind: pick.kind || 'sound', title: pick.title || '' });
  }
  return out;
}

export function writeChecklist(checklist, outDir, sourceDir) {
  const dir = path.resolve(outDir || path.join(sourceDir || '.', 'qianxing', 'out', 'playtest'));
  mkdirSync(dir, { recursive: true });
  const jsonPath = path.join(dir, 'playtest-checklist.json');
  const mdPath = path.join(dir, 'playtest-checklist.md');
  writeFileSync(jsonPath, JSON.stringify(checklist, null, 2) + '\n');
  writeFileSync(mdPath, renderChecklistMarkdown(checklist));
  return { dir, jsonPath, mdPath };
}

export function runVerify(options = {}) {
  const { file, blueprint } = loadBlueprint(options.source);
  const audioRefs = options.audioRefs ? loadAudioRefs(options.audioRefs) : [];
  const checklist = buildChecklist(blueprint, { audioRefs });
  const sourceDir = path.dirname(file);
  const written = writeChecklist(checklist, options.outDir, sourceDir);
  return { file, checklist, written };
}

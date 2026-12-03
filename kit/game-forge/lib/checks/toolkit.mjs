// Forge Lab OS 契约检查 — toolkit 仓库专项（LAB_OS.md §6）。
import { readText, walkFiles, extractImportSpecifiers, findTopLevelGlobals, lineOf, exists, runNodeScript, checkResult, skip, withFix } from './util.mjs';
import { apiSnapshotCheck } from './api.mjs';
import { budgetsCheck } from './budgets.mjs';

function engineFiles(root) {
  return walkFiles(root, 'engine', { extensions: ['.js', '.mjs'] });
}

function tail(text, maxLength) {
  const limit = maxLength || 800;
  const trimmed = String(text || '').trim();
  if (trimmed.length <= limit) return trimmed;
  return '…' + trimmed.slice(trimmed.length - limit);
}

// engine/** 必须零外部 import（浏览器 + Node 双端，零依赖）。
export function engineExternalImportsCheck(env) {
  const id = 'toolkit-engine-imports';
  const files = engineFiles(env.root);
  if (files.length === 0) return skip(id, 'engine/ 下没有源文件');
  const errors = [];
  for (const rel of files) {
    const text = readText(env.root, rel);
    if (text === null) continue;
    for (const found of extractImportSpecifiers(text)) {
      const spec = found.spec;
      if (spec.startsWith('.') || spec.startsWith('/')) continue;
      errors.push(withFix(
        rel + ':' + lineOf(text, found.index) + ' import 了外部模块 "' + spec + '"',
        'engine 必须零外部依赖（浏览器 + Node 双端）；需要宿主能力时用参数注入/可选检测，见 docs/CONTRACT.md'
      ));
    }
  }
  return checkResult(id, { errors, detail: files.length + ' 个 engine 文件' });
}

// engine/** 模块顶层不得直接访问 window/document/localStorage/performance。
export function engineGlobalsCheck(env) {
  const id = 'toolkit-engine-globals';
  const files = engineFiles(env.root);
  if (files.length === 0) return skip(id, 'engine/ 下没有源文件');
  const errors = [];
  for (const rel of files) {
    const text = readText(env.root, rel);
    if (text === null) continue;
    for (const hit of findTopLevelGlobals(text)) {
      errors.push(withFix(
        rel + ':' + lineOf(text, hit.index) + ' 模块顶层访问了 ' + hit.name,
        '把访问移到函数/方法体内，并用 typeof ' + hit.name + ' !== "undefined" 做能力检测（docs/LAB_OS.md §6）'
      ));
    }
  }
  return checkResult(id, { errors, detail: files.length + ' 个 engine 文件' });
}

// 旧仓库自检脚本：缺失则跳过；存在则必须通过。
export function scriptsCheckCheck(env) {
  const id = 'toolkit-scripts-check';
  if (!exists(env.root, 'scripts/check.mjs')) {
    return skip(id, 'scripts/check.mjs 不存在（旧仓库尚未提供自检脚本）');
  }
  const result = runNodeScript(env.root, 'scripts/check.mjs', [], 20000);
  if (result.error) {
    return checkResult(id, {
      errors: [withFix('无法运行 node scripts/check.mjs：' + (result.error.message || String(result.error)), 'node scripts/check.mjs')],
    });
  }
  const status = result.status;
  if (status !== 0) {
    const output = tail(result.stdout) || tail(result.stderr) || '(无输出)';
    return checkResult(id, {
      errors: [withFix('node scripts/check.mjs 失败（exit ' + status + '）：' + output, 'node scripts/check.mjs 修到通过（技能/文档链接等）')],
    });
  }
  return checkResult(id, { detail: 'scripts/check.mjs 通过' });
}

export async function toolkitChecks(env) {
  const results = [engineExternalImportsCheck(env), engineGlobalsCheck(env)];
  results.push(await apiSnapshotCheck(env));
  results.push(budgetsCheck(env));
  results.push(scriptsCheckCheck(env));
  return results;
}

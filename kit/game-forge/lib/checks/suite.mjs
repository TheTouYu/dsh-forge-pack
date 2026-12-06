// Forge Lab OS 契约检查 — 套件分层边界（P2：suite.json + check-boundaries 接入 forge check）
// 规则源：suite.json；实现：lib/suite/boundaries.mjs（core 层，可直接被检查器 import）。
// 只有存在 suite.json 的仓库才判定；L2 项目跳过（它们消费套件，不承担套件分层契约）。
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { checkBoundaries } from '../suite/boundaries.mjs';
import { checkResult, skip } from './util.mjs';

function summarizeViolation(violation) {
  const where = violation.file + (violation.line ? ':' + violation.line : '');
  const kind = violation.kind ? '[' + violation.kind + '] ' : '';
  const edge = violation.fromLayer
    ? violation.fromLayer + (violation.toLayer ? ' → ' + violation.toLayer : '')
    : '';
  const message = violation.message || violation.spec || '';
  return where + ' ' + kind + edge + (message ? ' · ' + message : '') + (violation.fix ? '（修复：' + violation.fix + '）' : '');
}

function summarizeWarning(warning) {
  const where = warning.file + (warning.line ? ':' + warning.line : '');
  if (warning.declared === true) return where + ' 非字面量 import()（已在 suite.json 声明）';
  return where + ' 非字面量 import() 未在 suite.json dynamicImports.declared 声明';
}

export function suiteBoundaryChecks(env) {
  const suitePath = join(env.root, 'suite.json');
  if (!existsSync(suitePath)) {
    return [skip('suite-boundaries', '未找到 suite.json（非套件仓库或 L2 项目，不承担套件分层契约）')];
  }
  let result;
  try {
    result = checkBoundaries({ root: env.root });
  } catch (error) {
    return [checkResult('suite-boundaries', { errors: ['边界检查执行异常：' + (error && error.message ? error.message : error)] })];
  }
  if (Array.isArray(result.configErrors) && result.configErrors.length > 0) {
    return [checkResult('suite-boundaries', {
      errors: result.configErrors.map((message) => 'suite.json 配置错误：' + message + '（修复：按 docs/QIANXING-SUITE.md §2 修正 suite.json）'),
      detail: 'suite.json 配置错误 ' + result.configErrors.length + ' 条',
    })];
  }
  const violations = (result.violations || []).map(summarizeViolation);
  const warnings = (result.warnings && Array.isArray(result.warnings.nonLiteralDynamic) ? result.warnings.nonLiteralDynamic : []).map(summarizeWarning);
  const crossLayerEdges = result.stats && result.stats.crossLayerEdges != null ? result.stats.crossLayerEdges : 0;
  return [checkResult('suite-boundaries', {
    detail: '扫描 ' + result.files + ' 文件 / ' + result.imports + ' import / 跨层边 ' + crossLayerEdges + ' / 违规 ' + violations.length + ' / warning ' + warnings.length + '（' + result.durationMs + 'ms）',
    errors: result.ok ? [] : violations,
    warnings,
  })];
}

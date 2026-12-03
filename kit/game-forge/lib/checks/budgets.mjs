// Forge Lab OS 契约检查 — 预算棘轮（LAB_OS.md §6 toolkit）。
// 基线 contracts/budgets.json 由 forge check --update-budgets 生成；行数/运行时依赖/跨层 import 不得增长。
import { readJson, readText, walkFiles, countLines, extractImportSpecifiers, writeJson, checkResult, withFix } from './util.mjs';

export const BUDGETS_PATH = 'contracts/budgets.json';
export const UPDATE_BUDGETS = 'npm run forge:check -- --update-budgets';

// 默认纳入预算的文件（相对仓库根）。新增模块 / 合理增长需显式 --update-budgets。
export const DEFAULT_GLOBS = [
  'engine/**/*.js',
  'engine/**/*.mjs',
  'assetkit/**/*.js',
  'assetkit/**/*.mjs',
  'studio/**/*.js',
  'studio/**/*.mjs',
];

function escapeRegexChar(char) {
  return char.replace(/[.*+?^$()|[\]{}\\]/g, '\\' + char);
}

// 最小 glob 实现：支持 ** / * / ?（足以覆盖本项目预算 glob）。
export function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === '*') {
      if (glob[i + 1] === '*') {
        i += 1;
        if (glob[i + 1] === '/') {
          i += 1;
          out += '(?:.*/)?';
        } else {
          out += '.*';
        }
      } else {
        out += '[^/]*';
      }
    } else if (char === '?') {
      out += '[^/]';
    } else {
      out += escapeRegexChar(char);
    }
  }
  return new RegExp('^' + out + '$');
}

function dirnameOf(rel) {
  const index = rel.lastIndexOf('/');
  return index === -1 ? '' : rel.slice(0, index);
}

// 归一化相对路径（纯字符串实现，避免平台路径分隔符干扰）。
export function flatten(pathValue) {
  const parts = [];
  for (const part of pathValue.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join('/');
}

// 统计监控范围内文件的跨层相对 import 数（例如 engine/** 引用 assetkit/**）。
export function countCrossLayerImports(root, files) {
  let count = 0;
  for (const rel of files) {
    const text = readText(root, rel);
    if (text === null) continue;
    const fileLayer = rel.split('/')[0];
    for (const found of extractImportSpecifiers(text)) {
      const spec = found.spec;
      if (!spec.startsWith('.')) continue;
      const resolved = flatten(dirnameOf(rel) + '/' + spec);
      if (resolved === null || resolved.startsWith('..')) {
        count += 1;
        continue;
      }
      if (resolved.split('/')[0] !== fileLayer) count += 1;
    }
  }
  return count;
}

function sortObject(value) {
  const out = {};
  for (const key of Object.keys(value).sort()) out[key] = value[key];
  return out;
}

// 收集当前预算数据（无时间戳，可重复）。
export function collectBudgets(root, options) {
  const opts = options || {};
  const config = opts.config || null;
  const configured = config && config.budgets && Array.isArray(config.budgets.globs) ? config.budgets.globs : null;
  const globs = Array.isArray(opts.globs) && opts.globs.length > 0 ? opts.globs : configured || DEFAULT_GLOBS;
  const matchers = globs.map(globToRegExp);
  const allSources = walkFiles(root, '.', { extensions: ['.js', '.mjs'] });
  const files = {};
  let totalLines = 0;
  for (const rel of allSources) {
    if (!matchers.some((matcher) => matcher.test(rel))) continue;
    const text = readText(root, rel);
    const lines = text === null ? 0 : countLines(text);
    files[rel] = lines;
    totalLines += lines;
  }
  const pkg = readJson(root, 'package.json');
  const dependencies = pkg.ok && pkg.value && pkg.value.dependencies && typeof pkg.value.dependencies === 'object'
    ? Object.keys(pkg.value.dependencies).sort()
    : [];
  const monitored = Object.keys(files).sort();
  const crossLayerImports = countCrossLayerImports(root, monitored);
  return {
    schemaVersion: 1,
    description: 'Forge Lab OS 预算棘轮基线：文件行数 / 运行时依赖 / 跨层 import 只能收紧；由 forge check --update-budgets 生成。',
    globs,
    files: sortObject(files),
    totals: { lines: totalLines, files: monitored.length },
    runtimeDeps: dependencies,
    crossLayerImports,
  };
}

export function writeBudgets(root, budgets) {
  writeJson(root, BUDGETS_PATH, budgets);
  return BUDGETS_PATH;
}

export function validateBudgets(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '必须是 JSON 对象';
  if (value.schemaVersion !== 1) return 'schemaVersion 必须为 1';
  if (!Array.isArray(value.globs) || !value.globs.every((item) => typeof item === 'string')) return 'globs 必须是字符串数组';
  if (!value.files || typeof value.files !== 'object' || Array.isArray(value.files)) return 'files 必须是对象';
  for (const [file, lines] of Object.entries(value.files)) {
    if (typeof lines !== 'number' || lines < 0) return 'files.' + file + ' 必须是非负数字';
  }
  if (!value.totals || typeof value.totals !== 'object' || typeof value.totals.lines !== 'number') return 'totals.lines 必须是数字';
  if (!Array.isArray(value.runtimeDeps) || !value.runtimeDeps.every((item) => typeof item === 'string')) return 'runtimeDeps 必须是字符串数组';
  if (typeof value.crossLayerImports !== 'number') return 'crossLayerImports 必须是数字';
  return null;
}

// 对比基线；增长 => errors，删除/新增 => warnings。
export function compareBudgets(baseline, current) {
  const errors = [];
  const warnings = [];
  const baselineFiles = baseline.files || {};
  const currentFiles = current.files || {};
  for (const [rel, baselineLines] of Object.entries(baselineFiles).sort()) {
    if (!Object.prototype.hasOwnProperty.call(currentFiles, rel)) {
      warnings.push('文件已删除：' + rel + '（如确认，运行 ' + UPDATE_BUDGETS + ' 收紧基线）');
      continue;
    }
    const currentLines = currentFiles[rel];
    if (currentLines > baselineLines) {
      const delta = currentLines - baselineLines;
      errors.push('文件行数超出预算：' + rel + '（' + baselineLines + ' -> ' + currentLines + '，+' + delta + ' 行）（修复：拆分/重构；确认增长合理后 ' + UPDATE_BUDGETS + '）');
    }
  }
  for (const rel of Object.keys(currentFiles).sort()) {
    if (!Object.prototype.hasOwnProperty.call(baselineFiles, rel)) {
      warnings.push('新增文件未纳入预算：' + rel + '（' + currentFiles[rel] + ' 行）（确认规模合理后 ' + UPDATE_BUDGETS + '）');
    }
  }
  const baselineTotal = baseline.totals && typeof baseline.totals.lines === 'number' ? baseline.totals.lines : null;
  const currentTotal = current.totals && typeof current.totals.lines === 'number' ? current.totals.lines : 0;
  if (baselineTotal !== null && currentTotal > baselineTotal) {
    errors.push('总行数超出预算：' + baselineTotal + ' -> ' + currentTotal + '（+' + (currentTotal - baselineTotal) + ' 行）（确认增长合理后 ' + UPDATE_BUDGETS + '）');
  }
  const baselineDeps = Array.isArray(baseline.runtimeDeps) ? baseline.runtimeDeps : [];
  const currentDeps = Array.isArray(current.runtimeDeps) ? current.runtimeDeps : [];
  for (const dep of currentDeps) {
    if (baselineDeps.indexOf(dep) === -1) {
      errors.push('新增运行时依赖：' + dep + '（零运行时依赖约束；修复：移到 devDependencies；确需引入需 Lead 评审并 ' + UPDATE_BUDGETS + '）');
    }
  }
  for (const dep of baselineDeps) {
    if (currentDeps.indexOf(dep) === -1) warnings.push('运行时依赖已移除：' + dep + '（可运行 ' + UPDATE_BUDGETS + ' 收紧基线）');
  }
  const baselineCross = typeof baseline.crossLayerImports === 'number' ? baseline.crossLayerImports : 0;
  if (current.crossLayerImports > baselineCross) {
    errors.push('跨层 import 数超出预算：' + baselineCross + ' -> ' + current.crossLayerImports + '（修复：改走公开入口，避免 engine/assetkit 互相穿透；确认后 ' + UPDATE_BUDGETS + '）');
  }
  return { errors, warnings };
}

// runChecks 的 toolkit 预算棘轮检查项。
export function budgetsCheck(env) {
  const id = 'toolkit-budgets';
  try {
    if (env.options && env.options.updateBudgets) {
      const existing = readJson(env.root, BUDGETS_PATH);
      const globs = existing.ok && existing.value && Array.isArray(existing.value.globs) ? existing.value.globs : undefined;
      const budgets = collectBudgets(env.root, { config: env.config, globs });
      writeBudgets(env.root, budgets);
      return checkResult(id, {
        detail: '已更新 ' + BUDGETS_PATH + '（' + Object.keys(budgets.files).length + ' 文件 / ' + budgets.totals.lines + ' 行 / ' + budgets.runtimeDeps.length + ' runtime deps）',
      });
    }
    const read = readJson(env.root, BUDGETS_PATH);
    if (!read.ok) {
      return checkResult(id, {
        errors: [withFix(BUDGETS_PATH + (read.missing ? ' 缺失' : ' 不可用：' + read.error), UPDATE_BUDGETS + ' 生成基线')],
      });
    }
    const schemaError = validateBudgets(read.value);
    if (schemaError) {
      return checkResult(id, { errors: [withFix(BUDGETS_PATH + ' ' + schemaError, UPDATE_BUDGETS + ' 重新生成基线')] });
    }
    const current = collectBudgets(env.root, { config: env.config, globs: read.value.globs });
    const diff = compareBudgets(read.value, current);
    return checkResult(id, {
      errors: diff.errors,
      warnings: diff.warnings,
      detail: Object.keys(current.files).length + ' 文件 / ' + current.totals.lines + ' 行 / ' + current.runtimeDeps.length + ' runtime deps / ' + current.crossLayerImports + ' 跨层 import',
    });
  } catch (error) {
    return checkResult(id, {
      errors: [withFix('预算检查失败：' + (error && error.message ? error.message : String(error)), UPDATE_BUDGETS)],
    });
  }
}

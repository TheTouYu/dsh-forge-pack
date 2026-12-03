import { dirname, join, resolve } from 'node:path';

import { parseArgs } from '../core/args.mjs';
import { usageError } from '../core/errors.mjs';
import { findRepoRoot } from '../core/repo.mjs';
import { validateFeedback, validateHealth, validateRetro } from '../core/schema.mjs';
import {
  countLines,
  ensureDir,
  isObject,
  listDirDirs,
  listDirFiles,
  localIso,
  pathExists,
  readText,
  relPosix,
  writeText
} from '../core/util.mjs';
import { buildReportMarkdown, buildReportModel } from './report.mjs';

export const help = `跨项目经验聚合（experience/records，格式见 contracts/FORMATS.md §13/§15）

用法：
  metaf lab sync [--json]    读取 metaf.config.json（兼容 lab.config.json）登记项目的
                             project/retro/*.json、project/feedback/*.json、project/metrics/health.json，
                             去重复制到 experience/records/<project>/ 并生成 experience/REPORT.md
  metaf lab report [--json]  只重新生成 experience/REPORT.md（不复制记录）

规则：
- 只读被接入项目，绝不写它们的文件；项目不存在/缺数据 → 警告并跳过，不失败。
- 记录原样复制（retro：records/<project>/<id>.json；feedback：records/<project>/feedback/<id>.json），
  同 id 内容一致视为去重，内容变化则更新。
- --json 时 stdout 只输出一个 JSON 对象，警告写 stderr。`;

function experienceDirOf(ctx) {
  const configured =
    (ctx.metafConfig && ctx.metafConfig.experience && ctx.metafConfig.experience.dir) ||
    (ctx.config && ctx.config.lab && ctx.config.lab.experienceDir) ||
    'experience';
  return resolve(ctx.root, configured);
}

export function recordsDirOf(ctx) {
  return join(experienceDirOf(ctx), 'records');
}

function rel(ctx, file) {
  return relPosix(ctx.root, file);
}

function reportPathOf(ctx) {
  return join(experienceDirOf(ctx), 'REPORT.md');
}

function readSourceJson(file, label, warnings) {
  const raw = readText(file, null);
  if (raw == null) {
    warnings.push(label + ' 无法读取，已跳过');
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    warnings.push(label + ' 不是合法 JSON，已跳过');
    return null;
  }
}

function addValidationWarnings(result, label, warnings) {
  for (const issue of (result && result.errors) || []) warnings.push(label + ' ' + issue.path + '：' + issue.message);
}

/** 只读加载一个登记项目的元数据、retro、feedback、health。 */
export function loadSourceProject(ctx, project) {
  const name = String(project.name || '').trim();
  const warnings = [];
  const base = { name, path: project.path, found: false, root: null, config: null, state: null, pkg: null, health: null, retros: [], feedback: [], missing: [] };
  if (!name) {
    warnings.push('metaf.config.json 中有项目缺少 name，已跳过');
    return { ...base, warnings };
  }
  if (/[\\/]/.test(name)) {
    warnings.push(name + '：项目 name 不能包含路径分隔符，已跳过');
    return { ...base, warnings };
  }
  const target = resolve(ctx.root, project.path || '.');
  if (!pathExists(target)) {
    warnings.push(name + '：项目路径不存在（' + (project.path || '.') + '），已跳过');
    return { ...base, warnings };
  }
  const root = findRepoRoot(target);
  if (!root) {
    warnings.push(name + '：不是 Lab OS 项目（缺少 project/config.json），已跳过');
    return { ...base, warnings };
  }
  const projectDir = join(root, 'project');
  const config = readSourceJson(join(projectDir, 'config.json'), name + '：project/config.json', warnings);
  const state = readSourceJson(join(projectDir, 'state.json'), name + '：project/state.json', warnings);
  const pkg = readSourceJson(join(root, 'package.json'), name + '：package.json', warnings);

  let health = null;
  const healthFile = join(projectDir, 'metrics', 'health.json');
  if (pathExists(healthFile)) {
    health = readSourceJson(healthFile, name + '：project/metrics/health.json', warnings);
    if (isObject(health)) {
      const result = validateHealth(health);
      if (!result.ok) {
        addValidationWarnings(result, name + '：health.json', warnings);
        health = null;
      }
    } else health = null;
  } else {
    warnings.push(name + '：缺少 project/metrics/health.json，健康数据按 unknown 处理');
  }

  const retros = [];
  const retroFiles = listDirFiles(join(projectDir, 'retro'), (file) => file.endsWith('.json'));
  for (const file of retroFiles) {
    const retro = readSourceJson(file, name + '：' + relPosix(root, file), warnings);
    if (!isObject(retro)) continue;
    const result = validateRetro(retro, relPosix(root, file));
    if (!result.ok) {
      addValidationWarnings(result, name + '：' + relPosix(root, file), warnings);
      continue;
    }
    retros.push({ retro, file });
  }
  if (retros.length === 0) warnings.push(name + '：无可用 project/retro/*.json，已跳过 retro 聚合');
  retros.sort((a, b) => String(a.retro.id).localeCompare(String(b.retro.id)));

  const feedback = [];
  const feedbackFiles = listDirFiles(join(projectDir, 'feedback'), (file) => file.endsWith('.json'));
  for (const file of feedbackFiles) {
    const item = readSourceJson(file, name + '：' + relPosix(root, file), warnings);
    if (!isObject(item)) continue;
    const result = validateFeedback(item, relPosix(root, file));
    if (!result.ok) {
      addValidationWarnings(result, name + '：' + relPosix(root, file), warnings);
      continue;
    }
    feedback.push({ feedback: item, file });
  }
  if (feedback.length === 0) warnings.push(name + '：无可用 project/feedback/*.json，反馈闭环按空处理');
  feedback.sort((a, b) => String(a.feedback.id).localeCompare(String(b.feedback.id)));

  const missing = [];
  if (retros.length === 0) missing.push('retro');
  if (feedback.length === 0) missing.push('feedback');
  if (!health) missing.push('health');

  return {
    name,
    path: project.path || '.',
    found: true,
    root,
    config,
    state,
    pkg,
    health,
    retros,
    feedback,
    missing,
    warnings
  };
}

export function loadSourceProjects(ctx) {
  const projects = (ctx.metafConfig && ctx.metafConfig.projects) || [];
  const warnings = [];
  const sources = [];
  for (const project of projects) {
    const source = loadSourceProject(ctx, project);
    warnings.push(...source.warnings);
    sources.push(source);
  }
  return { sources, warnings };
}

/** 读取 experience/records/** 中已同步的记录（报告聚合的唯一数据源）。 */
export function loadExperienceRecords(ctx) {
  const warnings = [];
  const base = recordsDirOf(ctx);
  const retros = [];
  const feedback = [];
  const projectNames = new Set();
  if (!pathExists(base)) return { retros, feedback, projectNames, warnings };
  for (const dir of listDirDirs(base)) {
    const projectName = dir.split(/[\\/]/).pop();
    projectNames.add(projectName);
    for (const file of listDirFiles(dir, (name) => name.endsWith('.json'))) {
      const retro = readSourceJson(file, rel(ctx, file), warnings);
      if (!isObject(retro)) continue;
      const result = validateRetro(retro, rel(ctx, file));
      if (!result.ok) {
        addValidationWarnings(result, rel(ctx, file), warnings);
        continue;
      }
      retros.push({ project: projectName, retro, file });
    }
    for (const file of listDirFiles(join(dir, 'feedback'), (name) => name.endsWith('.json'))) {
      const item = readSourceJson(file, rel(ctx, file), warnings);
      if (!isObject(item)) continue;
      const result = validateFeedback(item, rel(ctx, file));
      if (!result.ok) {
        addValidationWarnings(result, rel(ctx, file), warnings);
        continue;
      }
      feedback.push({ project: projectName, feedback: item, file });
    }
  }
  retros.sort((a, b) => String(b.retro.id).localeCompare(String(a.retro.id)) || a.project.localeCompare(b.project));
  feedback.sort((a, b) => String(b.feedback.id).localeCompare(String(a.feedback.id)) || a.project.localeCompare(b.project));
  return { retros, feedback, projectNames: [...projectNames].sort(), warnings };
}

function writeRecord(dest, sourceFile, counters) {
  const text = readText(sourceFile, null);
  if (text == null) return;
  if (pathExists(dest)) {
    const existing = readText(dest, null);
    if (existing === text) {
      counters.skipped += 1;
      return;
    }
    ensureDir(dirname(dest));
    writeText(dest, text);
    counters.updated += 1;
    return;
  }
  ensureDir(dirname(dest));
  writeText(dest, text);
  counters.added += 1;
}

/** 同步记录 + 生成 REPORT.md。 */
export function syncExperience(ctx) {
  const { sources, warnings } = loadSourceProjects(ctx);
  const recordsDir = recordsDirOf(ctx);
  const counters = {
    retro: { added: 0, updated: 0, skipped: 0 },
    feedback: { added: 0, updated: 0, skipped: 0 }
  };
  for (const source of sources) {
    if (!source.found) continue;
    for (const { retro, file } of source.retros) {
      writeRecord(join(recordsDir, source.name, retro.id + '.json'), file, counters.retro);
    }
    for (const { feedback, file } of source.feedback) {
      writeRecord(join(recordsDir, source.name, 'feedback', feedback.id + '.json'), file, counters.feedback);
    }
  }
  const model = generateReport(ctx);
  const reportPath = rel(ctx, reportPathOf(ctx));
  return {
    schemaVersion: 1,
    generatedAt: localIso(new Date()),
    experienceDir: rel(ctx, experienceDirOf(ctx)),
    projects: model.projects,
    records: counters,
    report: { path: reportPath, lines: model.stats.reportLines, retros: model.stats.retros, feedback: model.stats.feedback, rfcCandidates: model.rfcCandidates.length },
    warnings: [...new Set([...warnings, ...model.warnings])]
  };
}

/** 只重生成 REPORT.md（从 experience/records/** 聚合）。 */
export function generateReport(ctx) {
  const { sources, warnings: sourceWarnings } = loadSourceProjects(ctx);
  const loaded = loadExperienceRecords(ctx);
  const model = buildReportModel(ctx, { sources, records: loaded, warnings: [...sourceWarnings, ...loaded.warnings] });
  const markdown = buildReportMarkdown(ctx, model);
  const file = reportPathOf(ctx);
  ensureDir(dirname(file));
  writeText(file, markdown);
  model.stats.reportLines = countLines(markdown);
  model.stats.reportPath = rel(ctx, file);
  return model;
}

function printWarnings(warnings, globals) {
  if (globals && globals.quiet) return;
  for (const message of warnings) process.stderr.write('警告：' + message + '\n');
}

export async function run(ctx, argv, globals) {
  const sub = argv[0];
  const { positional } = parseArgs(argv.slice(1), {});
  if (!sub || sub === 'help') {
    process.stdout.write(help + '\n');
    return 0;
  }
  if (positional.length > 0) {
    throw usageError('lab ' + sub + ' 不接受位置参数：' + positional.join(' '));
  }
  if (!ctx.paths) throw usageError('当前目录不是 MetaForge 项目（缺少 project/config.json）');
  if (sub === 'sync') {
    const result = syncExperience(ctx);
    printWarnings(result.warnings.filter((message) => !/已跳过 retro 聚合|反馈闭环按空处理|健康数据按 unknown 处理/.test(message)), globals);
    const human = [
      '经验同步：登记 ' + result.projects.length + ' 个项目（可用 ' + result.projects.filter((item) => item.found).length + '）',
      '  retro：新增 ' + result.records.retro.added + ' · 更新 ' + result.records.retro.updated + ' · 去重 ' + result.records.retro.skipped,
      '  feedback：新增 ' + result.records.feedback.added + ' · 更新 ' + result.records.feedback.updated + ' · 去重 ' + result.records.feedback.skipped,
      '  报告：' + result.report.path + '（retro ' + result.report.retros + ' · feedback ' + result.report.feedback + ' · RFC 候选 ' + result.report.rfcCandidates + '）',
      '  警告：' + result.warnings.length + ' 条' + (result.warnings.length ? '（stderr 可看，--json 含 warnings）' : '')
    ];
    if (globals && globals.json) {
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    } else if (!globals || !globals.quiet) {
      process.stdout.write(human.join('\n') + '\n');
    }
    return 0;
  }
  if (sub === 'report') {
    const model = generateReport(ctx);
    printWarnings(model.warnings.filter((message) => !/已跳过 retro 聚合|反馈闭环按空处理|健康数据按 unknown 处理/.test(message)), globals);
    const payload = {
      schemaVersion: 1,
      generatedAt: model.generatedAt,
      report: { path: model.stats.reportPath, lines: model.stats.reportLines, retros: model.stats.retros, feedback: model.stats.feedback, rfcCandidates: model.rfcCandidates.length },
      warnings: model.warnings
    };
    if (globals && globals.json) {
      process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
    } else if (!globals || !globals.quiet) {
      process.stdout.write([
        '经验报告已生成：' + model.stats.reportPath + '（' + model.stats.reportLines + ' 行）',
        '  retro ' + model.stats.retros + ' 条 · feedback ' + model.stats.feedback + ' 条 · RFC 候选 ' + model.rfcCandidates.length + ' 个',
        '  警告：' + model.warnings.length + ' 条'
      ].join('\n') + '\n');
    }
    return 0;
  }
  throw usageError('未知 lab 子命令：' + sub + '（可用：sync / report）');
}

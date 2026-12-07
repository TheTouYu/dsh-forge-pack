// metaf check：契约/格式/交接/反馈/健康/适配器/验收/经验检查（FORMATS §12 输出）。
import { dirname, join, relative } from 'node:path';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { parseArgs } from '../core/args.mjs';
import { CliError } from '../core/errors.mjs';
import { countLines, fingerprint, isNonEmptyString, isObject, listDirFiles, pathExists, toPosix, truncate } from '../core/util.mjs';
import {
  ACCEPTANCE_KINDS,
  validateConfig, validateState, validateDebt, validateTask, validateRetro,
  validateFeedback, validateHealth, validateMetafConfig
} from '../core/schema.mjs';
import {
  FEEDBACK_OPEN_STATUSES, isoNow, issue, loadFeedback, loadJsonDir, loadRetros, loadTasks,
  parseJsonFile, readHandoffJson, readHandoffMd, readHealth, readConstraints, shortStamp
} from '../memory/data.mjs';
import { readPlanState, readReportState } from '../efficiency/analyze.mjs';
import { evaluateEfficiency } from '../efficiency/check.mjs';
import { handoffMaxLines, validateHandoffText } from '../memory/handoff.mjs';
import { checkKickoffEvidence } from './kickoff.mjs';
import { materialStatus } from './material.mjs';
import { checkQianxingHost, checkQianxingKit, checkQianxingTask } from './qianxing.mjs';

export const help = `metaf check · 契约/格式/交接/适配器检查

用法：
  metaf check [--json] [--strict] [--update-api] [--update-budgets]

检查 id（FORMATS §12）：schema-*、handoff-structure、handoff-freshness、keyfiles、
agents-block、feedback-refs、feedback-evidence、health-drift、kit-drift、adapter-required、
adapter-hints、acceptance-cmds、validation-evidence、kickoff-evidence、qianxing-host、qianxing-kit、
qianxing-task、experience-records、api-snapshot、budgets、tool-efficiency。

tool-efficiency（v0.4 opt-in）：只在 project/config.json 的 efficiency.enabled=true 时出现，
未启用项目不出现（零影响）。报告缺失/过期/超预算/未闭环 finding/bench 预算回归 → warning，
项目可用 checks 的 tool-efficiency=error 升级为硬门禁（ADR-0010、CLI §3.10）。

项目门禁：project/config.json 可选 checks {"<checkId>": "error" | "off"}——"error" 把该检查的
warning 升为 error；"off" 跳过该检查（契约检查 schema-*/handoff-structure/keyfiles/agents-block/
api-snapshot/budgets 不接受 off，忽略并 warning）。未配置时行为与 v0.2 一致。

输出：human 每行「✓/⚠/✗ id：detail」+ 统计；--json 输出
{ok, errors:[{path,message}], warnings:[{path,message}], checks:[{id,ok,severity,detail}]}。
退出码：0 通过（可含 warning）；1 有 error 或 --strict 下有 warning；3 运行时错误。

--update-api：写入 contracts/api.snapshot.json（toolkit 导出面基线）。
--update-budgets：写入 contracts/budgets.json（文件行数基线/棘轮）。`;

const FIX_HANDOFF = 'node bin/metaf.mjs handoff', FIX_CHECK = 'node bin/metaf.mjs check';

function makeCheck(id, severity) {
  return { id, severity: severity || 'error', errors: [], warnings: [], detail: '' };
}

function addError(check, path, message) {
  check.errors.push({ path, message });
}

function addWarning(check, path, message) {
  check.warnings.push({ path, message });
}

function finish(check, detail) { check.detail = detail || ''; check.ok = check.errors.length === 0; return check; }

function rel(ctx, file) {
  return toPosix(relative(ctx.root, file));
}

function validateFile(ctx, check, file, validator, label) {
  const parsed = parseJsonFile(ctx, file);
  const path = rel(ctx, file);
  if (!parsed.exists) {
    addWarning(check, path, issue('缺少 ' + label, '补齐该文件或运行 metaf adopt'));
    return null;
  }
  if (parsed.error) {
    addError(check, path, issue(parsed.error, '修正 JSON 语法（2 空格缩进、结尾换行）'));
    return null;
  }
  const result = validator(parsed.value, path);
  for (const item of result.errors) addError(check, path, item.path + '：' + item.message);
  for (const item of result.warnings) addWarning(check, path, item.path + '：' + item.message);
  return parsed.value;
}

function recursiveFiles(dir, filter, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const file = join(dir, entry.name);
    if (entry.isDirectory()) recursiveFiles(file, filter, out);
    else if (entry.isFile() && filter(file)) out.push(file);
  }
  return out;
}

function collectApiSurface(root) {
  const files = recursiveFiles(join(root, 'lib'), (file) => file.endsWith('.mjs'));
  const surface = {};
  let total = 0;
  for (const file of files) {
    let text = '';
    try {
      text = String(readFileSync(file, 'utf8'));
    } catch (err) {
      continue;
    }
    const names = new Set();
    for (const match of text.matchAll(/export\s+(?:async\s+)?(?:const|let|var|function\*?|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
    for (const match of text.matchAll(/export\s*\{([^}]*)\}/g)) {
      for (const part of match[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop();
        if (name) names.add(name);
      }
    }
    const list = [...names].sort();
    if (list.length) {
      surface[toPosix(relative(root, file))] = list;
      total += list.length;
    }
  }
  return { files: surface, total };
}

function checkSchema(ctx) {
  const check = makeCheck('schema-config');
  validateFile(ctx, check, ctx.paths.configFile, validateConfig, 'project/config.json');
  return finish(check, 'project/config.json');
}

function checkState(ctx) {
  const check = makeCheck('schema-state');
  const value = validateFile(ctx, check, ctx.paths.stateFile, validateState, 'project/state.json');
  return finish(check, value ? 'phase=' + truncate(value.phase, 40) : 'project/state.json');
}

function checkDebt(ctx) {
  const check = makeCheck('schema-debt');
  validateFile(ctx, check, ctx.paths.debtFile, validateDebt, 'project/debt.json');
  return finish(check, 'project/debt.json');
}

function checkTasks(ctx) {
  const check = makeCheck('schema-tasks');
  const entries = loadJsonDir(ctx, ctx.paths.tasks);
  if (!entries.length) addWarning(check, 'project/tasks', '没有任务卡（修复：metaf task new --title "..."）');
  for (const entry of entries) {
    const path = rel(ctx, entry.file);
    if (entry.error) {
      addError(check, path, issue(entry.error, '修正 JSON 语法'));
      continue;
    }
    if (!entry.value || typeof entry.value !== 'object') {
      addError(check, path, issue('任务卡必须是 JSON 对象', '参考 contracts/FORMATS.md §7'));
      continue;
    }
    const result = validateTask(entry.value, path);
    for (const item of result.errors) addError(check, path, item.path + '：' + item.message);
    for (const item of result.warnings) addWarning(check, path, item.path + '：' + item.message);
    const expected = entry.name.replace(/\.json$/, '');
    if (entry.value.id !== expected) addWarning(check, path, issue('文件名与任务 id 不一致（' + entry.value.id + '）', '重命名文件或修正 id'));
  }
  return finish(check, entries.length + ' 张任务卡');
}

function checkRetros(ctx) {
  const check = makeCheck('schema-retros');
  const entries = loadJsonDir(ctx, ctx.paths.retro);
  for (const entry of entries) {
    const path = rel(ctx, entry.file);
    if (entry.error) {
      addError(check, path, issue(entry.error, '修正 JSON 语法'));
      continue;
    }
    const result = validateRetro(entry.value, path);
    for (const item of result.errors) addError(check, path, item.path + '：' + item.message);
    for (const item of result.warnings) addWarning(check, path, item.path + '：' + item.message);
  }
  return finish(check, entries.length + ' 份复盘');
}

function checkFeedbackSchema(ctx) {
  const check = makeCheck('schema-feedback');
  const entries = loadJsonDir(ctx, ctx.paths.feedback);
  for (const entry of entries) {
    const path = rel(ctx, entry.file);
    if (entry.error) {
      addError(check, path, issue(entry.error, '修正 JSON 语法'));
      continue;
    }
    const result = validateFeedback(entry.value, path);
    for (const item of result.errors) addError(check, path, item.path + '：' + item.message);
    for (const item of result.warnings) addWarning(check, path, item.path + '：' + item.message);
  }
  return finish(check, entries.length + ' 条反馈');
}

function checkHealthSchema(ctx) {
  const check = makeCheck('schema-health');
  validateFile(ctx, check, join(ctx.paths.metrics, 'health.json'), validateHealth, 'project/metrics/health.json');
  return finish(check, 'project/metrics/health.json');
}

function checkMetafConfig(ctx) {
  const check = makeCheck('schema-metaf-config');
  validateFile(ctx, check, ctx.paths.metafConfigFile, validateMetafConfig, 'metaf.config.json');
  return finish(check, 'metaf.config.json（经验聚合登记）');
}

function checkHandoffStructure(ctx) {
  const check = makeCheck('handoff-structure');
  const text = readHandoffMd(ctx);
  if (text == null) {
    addWarning(check, 'HANDOFF.md', issue('HANDOFF.md 不存在', FIX_HANDOFF + ' 生成'));
    return finish(check, '待生成');
  }
  const result = validateHandoffText(ctx, text);
  for (const item of result.errors) addError(check, item.path, item.message);
  for (const item of result.warnings) addWarning(check, item.path, item.message);
  return finish(check, result.lineCount + ' 行 / 上限 ' + handoffMaxLines(ctx));
}

function checkHandoffFreshness(ctx) {
  const check = makeCheck('handoff-freshness', 'warning');
  const data = readHandoffJson(ctx);
  const path = 'HANDOFF.json';
  if (!data) {
    addWarning(check, path, issue('HANDOFF.json 不存在或无法解析', FIX_HANDOFF));
    return finish(check, '待生成');
  }
  const jsonHead = data.git && data.git.head ? String(data.git.head) : null;
  if (!jsonHead) addWarning(check, path, issue('HANDOFF.json 缺少 git.head', FIX_HANDOFF));
  else if (ctx.git.head && jsonHead !== ctx.git.head) {
    addWarning(check, path, issue('交接包 head ' + jsonHead + ' 与当前 ' + ctx.git.head + ' 不一致', FIX_HANDOFF + ' 重新生成'));
  }
  const generatedAt = data.generatedAt ? Date.parse(data.generatedAt) : NaN;
  if (!Number.isNaN(generatedAt)) {
    const ageHours = (Date.now() - generatedAt) / 3600000;
    if (ageHours > 24 * 7) addWarning(check, path, issue('交接包已 ' + Math.round(ageHours / 24) + ' 天未更新', FIX_HANDOFF + ' 重新生成'));
  }
  return finish(check, jsonHead ? 'head ' + jsonHead : '无 head 记录');
}

function checkKeyFiles(ctx) {
  const check = makeCheck('keyfiles');
  const keyFiles = Array.isArray(ctx.config && ctx.config.keyFiles) ? ctx.config.keyFiles : [];
  if (!keyFiles.length) addWarning(check, 'project/config.json', issue('keyFiles 为空（建议登记关键文件）', '在 project/config.json 增加 keyFiles'));
  for (const entry of keyFiles) {
    const entryPath = String(entry.path || '');
    if (!entryPath) {
      addError(check, 'project/config.json', issue('keyFiles 条目缺少 path', '补齐 path 与 role'));
      continue;
    }
    const abs = join(ctx.root, entryPath);
    let stat = null;
    try { stat = statSync(abs); } catch (err) { stat = null; }
    // 文件或目录存在即通过（目录型 keyFiles 常以 '/' 结尾，如 templates/）。
    if (stat && (stat.isFile() || stat.isDirectory())) continue;
    if (entryPath.endsWith('/')) {
      addWarning(check, 'project/config.json', issue('keyFiles 目录暂不存在：' + entryPath, '该目录创建后会自动通过；或从 keyFiles 移除'));
      continue;
    }
    const parentDir = dirname(abs);
    let parentExists = false;
    try { parentExists = statSync(parentDir).isDirectory(); } catch (err) { parentExists = false; }
    if (parentExists) {
      addError(check, 'project/config.json', issue('keyFiles 文件不存在：' + entryPath, '补齐该文件，或从 project/config.json 的 keyFiles 移除'));
    } else {
      addWarning(check, 'project/config.json', issue('keyFiles 所属目录尚未创建：' + entryPath, '该模块创建后会自动通过；并行分支未合并时属预期'));
    }
  }
  if (keyFiles.length > 12) addWarning(check, 'project/config.json', 'keyFiles 有 ' + keyFiles.length + ' 条（建议 ≤12）');
  return finish(check, keyFiles.length + ' 个关键文件');
}

function checkAgentsBlock(ctx) {
  const check = makeCheck('agents-block');
  const block = readConstraints(ctx);
  if (!block.file) {
    addError(check, 'AGENTS.md', issue('AGENTS.md 不存在', '运行 metaf adopt 补记忆层，或手写 AGENTS.md'));
    return finish(check, '缺失');
  }
  if (!block.found) {
    addError(check, 'AGENTS.md', issue(block.message, '加入 <!-- forge:constraints:start --> 与 <!-- forge:constraints:end --> 标记块（FORMATS §17）'));
    return finish(check, '缺少约束块');
  }
  if (block.lines.length === 0) addWarning(check, 'AGENTS.md', '约束块为空（建议 ≥3 条团队约束）');
  if (block.lines.length > 25) addWarning(check, 'AGENTS.md', '约束块有 ' + block.lines.length + ' 行（上限 25，任务 pack 会截断）');
  return finish(check, block.lines.length + ' 行约束');
}

function checkFeedbackRefs(ctx) {
  const check = makeCheck('feedback-refs', 'warning');
  const tasks = loadTasks(ctx);
  const retros = loadRetros(ctx);
  const feedback = loadFeedback(ctx);
  const taskIds = new Set(tasks.map((task) => task.id));
  const retroIds = new Set(retros.map((retro) => retro.id));
  const feedbackIds = new Set(feedback.map((item) => item.id));
  let refs = 0;
  for (const task of tasks) {
    for (const id of Array.isArray(task.relatedFeedback) ? task.relatedFeedback : []) {
      refs += 1;
      if (!feedbackIds.has(id)) addWarning(check, 'project/tasks/' + task.id + '.json', issue('引用的反馈不存在：' + id, 'metaf feedback add 补登，或修正任务卡 relatedFeedback'));
    }
  }
  for (const retro of retros) {
    for (const id of Array.isArray(retro.relatedFeedback) ? retro.relatedFeedback : []) {
      refs += 1;
      if (!feedbackIds.has(id)) addWarning(check, 'project/retro/' + retro.id + '.json', issue('引用的反馈不存在：' + id, 'metaf feedback link 补齐关联'));
    }
  }
  for (const item of feedback) {
    for (const id of Array.isArray(item.relatedTasks) ? item.relatedTasks : []) {
      refs += 1;
      if (!taskIds.has(id)) addWarning(check, 'project/feedback/' + item.id + '.json', issue('引用的任务不存在：' + id, '修正 feedback.relatedTasks 或新建任务卡'));
    }
    for (const id of Array.isArray(item.relatedRetros) ? item.relatedRetros : []) {
      refs += 1;
      if (!retroIds.has(id)) addWarning(check, 'project/feedback/' + item.id + '.json', issue('引用的复盘不存在：' + id, '修正 feedback.relatedRetros 或补写 retro'));
    }
    if (Array.isArray(item.tags) && item.tags.length && typeof item.summary === 'string') {
      const expected = fingerprint(item.summary, item.tags[0]);
      if (item.fingerprint !== expected) addWarning(check, 'project/feedback/' + item.id + '.json', issue('fingerprint 与 summary/tag 不一致', '删除 fingerprint 字段后由 metaf feedback 重新生成'));
    }
  }
  return finish(check, feedback.length + ' 条反馈 · ' + refs + ' 个引用');
}

function checkHealthDrift(ctx) {
  const check = makeCheck('health-drift', 'warning');
  const health = readHealth(ctx);
  const path = 'project/metrics/health.json';
  if (!health) {
    addWarning(check, path, issue('无健康数据', '运行验收命令后更新，或先 ' + FIX_CHECK));
    return finish(check, '无数据');
  }
  if (ctx.git.head && health.gitHead && health.gitHead !== ctx.git.head) {
    addWarning(check, path, issue('健康数据 gitHead ' + health.gitHead + ' 与当前 ' + ctx.git.head + ' 不一致', '重新跑验收并更新 health'));
  }
  const generatedAt = health.generatedAt ? Date.parse(health.generatedAt) : NaN;
  if (!Number.isNaN(generatedAt)) {
    const ageHours = (Date.now() - generatedAt) / 3600000;
    if (ageHours > 24 * 7) addWarning(check, path, issue('健康数据已 ' + Math.round(ageHours / 24) + ' 天未更新', '重新跑验收（npm test / npm run check）'));
  }
  return finish(check, 'ok=' + Boolean(health.ok) + ' · ' + (health.gitHead || '无 gitHead'));
}

function checkKitDrift(ctx) {
  const check = makeCheck('kit-drift', 'warning');
  if (!ctx.kit.vendored) {
    return finish(check, '自举模式（未 vendored kit）· metaf ' + ctx.kit.version);
  }
  const metaConfigFile = ctx.paths.metaConfigFile;
  const parsed = parseJsonFile(ctx, metaConfigFile);
  const path = '.metaf/config.json';
  if (!parsed.exists) {
    addError(check, path, issue('vendored kit 缺少 .metaf/config.json', '重新运行 metaf upgrade 或 init/adopt'));
    return finish(check, '缺失');
  }
  if (parsed.error) {
    addError(check, path, issue(parsed.error, '修正 JSON 语法，或重新运行 metaf upgrade'));
    return finish(check, '损坏');
  }
  const registered = parsed.value && parsed.value.kitVersion;
  if (registered && registered !== ctx.kit.version) {
    addWarning(check, path, issue('登记版本 ' + registered + ' 与运行版本 ' + ctx.kit.version + ' 不一致', '运行 node metaf/bin/metaf.mjs upgrade'));
  }
  const manifest = parseJsonFile(ctx, ctx.paths.metaManifestFile);
  if (!manifest.exists) addWarning(check, '.metaf/manifest.json', issue('缺少文件清单', '运行 node metaf/bin/metaf.mjs upgrade 修复'));
  return finish(check, '登记 ' + (registered || '未知') + ' · 运行 ' + ctx.kit.version);
}

function checkAdapterRequired(ctx) {
  const check = makeCheck('adapter-required');
  const adapter = ctx.adapter || { name: 'generic', label: '通用项目', requiredProjectFiles: [] };
  const required = Array.isArray(adapter.requiredProjectFiles) ? adapter.requiredProjectFiles : [];
  for (const file of required) {
    if (ctx.readText(join(ctx.root, file), null) != null) continue;
    if (file.endsWith('/')) {
      addWarning(check, file, issue('adapter=' + adapter.name + ' 建议的目录不存在', '按 adapters/' + adapter.name + '/ADAPTER.md 补齐'));
    } else {
      addError(check, file, issue('adapter=' + adapter.name + ' 必需文件不存在', '按 adapters/' + adapter.name + '/ADAPTER.md 补齐该文件'));
    }
  }
  return finish(check, 'adapter=' + adapter.name + ' · 必需 ' + required.length + ' 项');
}

function checkAcceptance(ctx) {
  const check = makeCheck('acceptance-cmds');
  const acceptance = ctx.config && Array.isArray(ctx.config.acceptance) ? ctx.config.acceptance : [];
  const path = 'project/config.json';
  if (!acceptance.length) {
    addWarning(check, path, issue('config.acceptance 为空（用户没看到等于没做）', '在 project/config.json 登记验收命令（kind=test|verify|screenshot|data|perf|manual）'));
    return finish(check, '0 条验收');
  }
  for (let index = 0; index < acceptance.length; index += 1) {
    const entry = acceptance[index];
    const label = 'acceptance[' + index + ']';
    if (!entry || typeof entry !== 'object') {
      addError(check, path, issue(label + ' 必须是对象', '参考 contracts/FORMATS.md §4'));
      continue;
    }
    if (!entry.id || !entry.cmd) {
      addError(check, path, issue(label + ' 需要 id 与 cmd', '补齐 id/cmd/kind'));
      continue;
    }
    const cmd = String(entry.cmd);
    if (/\b(TBD|TODO|FIXME)\b/.test(cmd)) {
      addError(check, path, issue(label + ' 的 cmd 是占位符：' + cmd, '换成可执行命令'));
      continue;
    }
    const npmRun = /^npm run ([\w:.-]+)/.exec(cmd);
    if (npmRun) {
      const scripts = ctx.pkg && ctx.pkg.scripts ? ctx.pkg.scripts : null;
      if (!scripts) addWarning(check, path, issue(label + ' 使用 npm script，但 package.json 缺失或不可解析', '补齐 package.json scripts'));
      else if (!scripts[npmRun[1]]) addError(check, path, issue(label + ' 引用的 npm script 不存在：' + npmRun[1], '在 package.json scripts 增加 ' + npmRun[1]));
    }
    const nodeRun = /^node\s+(\S+)/.exec(cmd);
    if (nodeRun && !nodeRun[1].startsWith('-')) {
      const target = join(ctx.root, nodeRun[1]);
      if (ctx.readText(target, null) == null) addError(check, path, issue(label + ' 引用的脚本不存在：' + nodeRun[1], '创建该脚本或修正 config.acceptance.cmd'));
    }
  }
  return finish(check, acceptance.length + ' 条验收命令');
}

function checkExperienceRecords(ctx) {
  const check = makeCheck('experience-records', 'warning');
  const experienceDir = ctx.paths.experience;
  const recordsDir = join(experienceDir, 'records');
  const report = ctx.readText(join(experienceDir, 'REPORT.md'), null);
  const files = recursiveFiles(recordsDir, (file) => file.endsWith('.json'));
  if (report == null && files.length === 0) {
    addWarning(check, 'experience', issue('尚未聚合跨项目经验', 'node bin/metaf.mjs lab sync'));
    return finish(check, '空');
  }
  for (const file of files) {
    const parsed = parseJsonFile(ctx, file);
    const path = rel(ctx, file);
    if (parsed.error) {
      addError(check, path, issue(parsed.error, '删除损坏记录后重新 lab sync'));
      continue;
    }
    if (!parsed.value || typeof parsed.value !== 'object' || !parsed.value.id) {
      addWarning(check, path, issue('经验记录缺少 id（应为 retro/feedback 原样副本）', '重新 lab sync 生成'));
    }
  }
  if (report == null) addWarning(check, 'experience/REPORT.md', issue('经验报告未生成', 'node bin/metaf.mjs lab report'));
  return finish(check, files.length + ' 条 records/ 记录' + (report != null ? ' + REPORT.md' : ''));
}

function checkApiSnapshot(ctx) {
  const check = makeCheck('api-snapshot', 'warning');
  const snapshotFile = join(ctx.paths.contracts, 'api.snapshot.json');
  const path = 'contracts/api.snapshot.json';
  const parsed = parseJsonFile(ctx, snapshotFile);
  if (!parsed.exists) {
    addWarning(check, path, issue('缺少 API 快照', 'node bin/metaf.mjs check --update-api 生成基线后提交'));
    return finish(check, '未建立基线');
  }
  if (parsed.error) {
    addError(check, path, issue(parsed.error, '删除后重新生成 API 快照'));
    return finish(check, '损坏');
  }
  const current = collectApiSurface(ctx.root);
  const baseline = parsed.value && parsed.value.files && typeof parsed.value.files === 'object' ? parsed.value.files : {};
  for (const [file, exports] of Object.entries(baseline)) {
    if (!current.files[file]) {
      addError(check, path, issue('快照中的模块已不存在：' + file + '（破坏性删除）', '恢复该模块，或确认后 --update-api 更新基线'));
      continue;
    }
    for (const name of Array.isArray(exports) ? exports : []) {
      if (!current.files[file].includes(name)) {
        addError(check, path, issue('导出被删除/改名：' + file + ' → ' + name + '（破坏性改动）', '恢复导出，或走 major 版本 + --update-api 更新基线'));
      }
    }
    for (const name of current.files[file]) {
      if (!(Array.isArray(exports) ? exports : []).includes(name)) {
        addWarning(check, path, issue('新增未登记导出：' + file + ' → ' + name, '确认非破坏性后 --update-api 更新基线'));
      }
    }
  }
  for (const file of Object.keys(current.files)) {
    if (!baseline[file]) addWarning(check, path, issue('新增模块未登记快照：' + file, '--update-api 更新基线'));
  }
  return finish(check, Object.keys(baseline).length + ' 文件 / ' + current.total + ' 导出');
}

function checkBudgets(ctx) {
  const check = makeCheck('budgets', 'warning');
  const budgetsFile = join(ctx.paths.contracts, 'budgets.json');
  const path = 'contracts/budgets.json';
  const parsed = parseJsonFile(ctx, budgetsFile);
  if (!parsed.exists) {
    addWarning(check, path, issue('缺少架构预算基线', 'node bin/metaf.mjs check --update-budgets 建立基线后提交'));
    return finish(check, '未建立基线');
  }
  if (parsed.error) {
    addError(check, path, issue(parsed.error, '删除后重新建立预算基线'));
    return finish(check, '损坏');
  }
  const baselineFiles = parsed.value && parsed.value.files && typeof parsed.value.files === 'object' ? parsed.value.files : {};
  let currentTotal = 0;
  for (const [file, budget] of Object.entries(baselineFiles)) {
    const text = ctx.readText(join(ctx.root, file), null);
    if (text == null) {
      addWarning(check, path, issue('预算内的文件已不存在：' + file, '更新预算基线（--update-budgets）'));
      continue;
    }
    const lines = countLines(text);
    currentTotal += lines;
    if (typeof budget === 'number' && lines > budget) {
      addError(check, path, issue(file + ' 行数 ' + lines + ' 超出预算 ' + budget + '（棘轮）', '拆分模块或确认后 --update-budgets 上调基线'));
    }
  }
  const baselineTotal = typeof parsed.value.totalLines === 'number' ? parsed.value.totalLines : null;
  if (baselineTotal != null && currentTotal > baselineTotal) {
    addError(check, path, issue('总行数 ' + currentTotal + ' 超出预算 ' + baselineTotal + '（棘轮）', '拆分模块或确认后 --update-budgets 上调基线'));
  }
  const runtimeDeps = ctx.pkg && ctx.pkg.dependencies ? Object.keys(ctx.pkg.dependencies) : [];
  if (runtimeDeps.length > 0) {
    addError(check, 'package.json', issue('新增运行时依赖：' + runtimeDeps.join(', ') + '（零依赖红线）', '移除依赖，只用 node: 内置模块'));
  }
  return finish(check, Object.keys(baselineFiles).length + ' 文件预算 · ' + currentTotal + ' 行');
}

// tool-efficiency（v0.4 / ADR-0010 / CLI §3.10）：复用 lib/efficiency/check.mjs 的 evaluateEfficiency 做判定，
// 这里是「门禁胶水」：未启用（返回 null）不出现在 checks[]（opt-in，旧项目零影响）；评测给出的 warning 级
// 消息交给 addWarning，项目 config.checks["tool-efficiency"]="error" 由 applyGateOverrides 统一升级（不在本函数里改门禁语义）。
// detail 固定含 status / 报告时间 / 慢调用率 / 开放 finding 数（FORMATS §12 可读性要求）。
const EFFICIENCY_SCOPE = 'project/efficiency';
const EFFICIENCY_FIX = 'metaf eff ingest && metaf eff report；未闭环 finding 用 metaf eff plan --promote 落成 feedback 或登记 exceptions；复跑 metaf eff check';
const UNCLOSED_FINDING_DAYS = 10;

function efficiencyOpenFindings(plan) {
  if (!plan || !Array.isArray(plan.items)) return null;
  return plan.items.filter((item) => isObject(item) && item.status === 'open');
}

function staleOpenFindings(items, now) {
  return items.filter((item) => {
    if (item.feedbackId != null && String(item.feedbackId).trim() !== '') return false;
    const at = item.createdAt ? Date.parse(item.createdAt) : NaN;
    if (Number.isNaN(at)) return false;
    return (now.getTime() - at) / 86400000 > UNCLOSED_FINDING_DAYS;
  });
}

function checkToolEfficiency(ctx) {
  const now = new Date();
  const evaluation = evaluateEfficiency(ctx, { now });
  // null = 未启用 efficiency（opt-in）：不进入 checks[]，旧项目零影响。
  if (!evaluation || !isObject(evaluation)) return null;
  const check = makeCheck('tool-efficiency', 'warning');
  const reportState = readReportState(ctx);
  const planState = readPlanState(ctx);
  const report = reportState && isObject(reportState.report) ? reportState.report : null;
  const plan = planState && isObject(planState.plan) ? planState.plan : null;
  const summary = report && isObject(report.summary) ? report.summary : {};
  const status = typeof evaluation.status === 'string' ? evaluation.status : 'unknown';
  const openItems = efficiencyOpenFindings(plan);
  const parts = ['status=' + status];
  if (report && typeof report.generatedAt === 'string') parts.push('报告 ' + shortStamp(report.generatedAt));
  else parts.push('报告 ' + (reportState && reportState.exists ? '不可解析' : '未生成'));
  parts.push(typeof summary.slowRatio === 'number' ? '慢调用率 ' + Math.round(summary.slowRatio * 1000) / 10 + '%' : '慢调用率 —');
  parts.push('开放 finding ' + (openItems == null ? '—' : openItems.length));
  // Lead 规则：启用但 report 与 calls.v1.jsonl 都缺失（刚 opt-in / 只读副本）→ 降级 info，禁止误报 warning。
  const hasData = Boolean(report) || pathExists(ctx.paths.efficiencyCallsFile);
  const infos = [];
  let warned = 0;
  const messages = Array.isArray(evaluation.messages) ? evaluation.messages : [];
  for (const raw of messages) {
    const item = typeof raw === 'string' ? { severity: 'warning', message: raw } : raw;
    if (!isObject(item)) continue;
    const text = typeof item.message === 'string' ? item.message.trim() : '';
    if (!text) continue;
    const severity = typeof item.severity === 'string' ? item.severity.toLowerCase() : 'warning';
    const path = typeof item.path === 'string' && item.path ? item.path : EFFICIENCY_SCOPE;
    if (severity === 'info' || (!hasData && status === 'unknown')) {
      infos.push(text);
      continue;
    }
    addWarning(check, path, issue(text, EFFICIENCY_FIX));
    warned += 1;
  }
  // 兜底 A：评测判 warn/bad 却没给 warning 消息时，门禁仍需可触发（checks=error 依赖 warning 存在）。
  if (warned === 0 && hasData && (status === 'warn' || status === 'bad')) {
    addWarning(check, EFFICIENCY_SCOPE, issue('工具调用效率报告 status=' + status + '（超预算/需关注）', EFFICIENCY_FIX));
    warned += 1;
  }
  // 兜底 B：plan 中 open、超过 10 天、无 feedbackId 的 finding 必须有归属（ADR-0010 闭环要求）。
  // evaluateEfficiency 已实现该规则（warning path 指向 plan.v1.json）时这里不重复告警，避免同一 finding 两条 warning。
  const unclosed = staleOpenFindings(openItems || [], now);
  const hasPlanWarning = check.warnings.some((item) => /plan\.v1\.json$/.test(String(item.path || '')));
  if (unclosed.length > 0 && !hasPlanWarning) {
    const ids = unclosed.map((item) => String(item.id || item.code || '?')).slice(0, 5);
    addWarning(check, 'project/efficiency/plan.v1.json', issue(
      'plan 中 ' + unclosed.length + ' 条 open finding 超过 ' + UNCLOSED_FINDING_DAYS + ' 天未闭环且无 feedbackId（' + ids.join('、') + (unclosed.length > ids.length ? ' 等' : '') + '）',
      'metaf eff plan --promote 落成 feedback 拿到归属与关闭条件，或登记 project/efficiency/exceptions.json 说明合法长任务'
    ));
  }
  finish(check, parts.join(' · ') + (infos.length ? ' · ' + infos.join('；') : ''));
  return check;
}

const PLAYER_SOURCES = ['player', 'user'];
const VALIDATION_ADAPTERS = ['game', 'app'];

// feedback-evidence：玩家/用户反馈 fixed 必须带可读闭环证据（spec/04 §3；RFC-20261205-01 P6）。
// resolution.summary 说明「修了什么」，resolution.verifiedBy 说明「怎么验证的」；二者缺一不算闭环。
function checkFeedbackEvidence(ctx) {
  const check = makeCheck('feedback-evidence', 'warning');
  const feedback = loadFeedback(ctx);
  let fixed = 0;
  let missing = 0;
  for (const item of feedback) {
    if (!PLAYER_SOURCES.includes(item.source) || item.status !== 'fixed') continue;
    fixed += 1;
    const resolution = isObject(item.resolution) ? item.resolution : {};
    const missingParts = [];
    if (!isNonEmptyString(resolution.summary)) missingParts.push('resolution.summary');
    if (!isNonEmptyString(resolution.verifiedBy)) missingParts.push('resolution.verifiedBy');
    if (missingParts.length === 0) continue;
    missing += 1;
    const path = 'project/feedback/' + item.id + '.json';
    addWarning(check, path, issue(
      '玩家/用户反馈已 fixed 但缺 ' + missingParts.join(' 与 ') + '（未形成可读证据闭环）',
      '回填 ' + path + ' 的 ' + missingParts.join('/') + '（测试/截图/真实数据/玩家复验路径），或把 status 退回 triaged 重开'
    ));
  }
  if (fixed === 0) return finish(check, '不适用（无 player/user fixed 反馈）');
  return finish(check, fixed + ' 条 player/user fixed · 缺证据 ' + missing + ' 条');
}
// validation-evidence：防「工程全绿、玩家 10/100」的验收假阳性（双轨验收）。
// 规则 A：适用项目 acceptance 必须含 kind=validation（warning，不破坏旧项目）。
// 规则 B：玩家 high 反馈未闭环却宣称 health.ok → 告警假阳性风险。
// 规则 C：有玩家可见素材但缺来源清单 → 告警素材来源未登记。
function checkValidationEvidence(ctx, previousChecks) {
  const check = makeCheck('validation-evidence', 'warning');
  const config = ctx.config || {};
  const adapterName = ctx.adapter ? ctx.adapter.name : 'generic';
  const byAdapter = [config.kind, adapterName].some((kind) => VALIDATION_ADAPTERS.includes(kind));
  const feedback = loadFeedback(ctx);
  const playerFeedback = feedback.filter((item) => PLAYER_SOURCES.includes(item.source));
  if (!byAdapter && playerFeedback.length === 0) {
    return finish(check, '不适用（adapter=' + adapterName + ' · 无 player/user 反馈）');
  }
  const parts = [];
  const acceptance = Array.isArray(config.acceptance) ? config.acceptance : [];
  const validation = acceptance.filter((item) => item && item.kind === 'validation');
  parts.push(validation.length ? 'validation 已登记' : 'validation 缺失');
  if (!validation.length) {
    addWarning(check, 'project/config.json', issue(
      '缺少 validation（玩家/用户体验）验收：工程全绿 ≠ 玩家满意',
      '在 acceptance 增加 {"id":"experience","cmd":"node tools/experience-check.mjs","kind":"validation","artifact":"project/experience/ACCEPTANCE.json"}；契约见 contracts/FORMATS.md §4'
    ));
  }
  const highOpen = playerFeedback.filter((item) => item.severity === 'high' && FEEDBACK_OPEN_STATUSES.includes(item.status));
  parts.push(playerFeedback.length + ' 条 player/user 反馈' + (highOpen.length ? '（' + highOpen.length + ' 条 high 未闭环）' : ''));
  const health = readHealth(ctx);
  const claimsOk = Boolean(health && health.ok === true);
  const priorGreen = Array.isArray(previousChecks) && previousChecks.every((item) => !item.errors || item.errors.length === 0);
  if (highOpen.length && (claimsOk || (!health && priorGreen))) {
    addWarning(check, 'project/metrics/health.json', issue(
      '验收假阳性风险：' + highOpen.length + ' 条玩家 high 反馈未闭环（' + highOpen.map((item) => item.id).join('、') + '），不得宣称 ok',
      '先闭环玩家 high 反馈再更新 health.ok（或把 ok 置 false）；双轨验收见 contracts/FORMATS.md §4'
    ));
  }
  if (byAdapter) {
    const material = materialStatus(ctx.root, config);
    if (material.assetDir) {
      if (material.exists) {
        parts.push('素材来源已登记');
      } else {
        addWarning(check, material.declared, issue(
          '素材来源未登记：' + material.assetDir + ' 含玩家可见素材，但缺少来源清单',
          '登记 ' + material.declared + '（sourceType=original-work|ai-generated|commissioned|procedural-placeholder、license、model、prompt、delivered；格式见 contracts/FORMATS.md §4）'
        ));
      }
    }
  }
  return finish(check, parts.join(' · '));
}

const HINT_FIX_CMDS = {
  test: 'npm test',
  verify: 'npm run verify',
  validation: 'node project/experience/check.mjs',
  screenshot: 'node tools/snapshot.mjs --scenario all',
  data: 'node tools/data-report.mjs',
  perf: 'node tools/bench.mjs',
  manual: 'node tools/manual-check.mjs'
};

// adapter-hints（v0.3）：按 adapter.acceptanceHints 中属于 acceptance.kind 枚举的部分检查 kind 覆盖（FORMATS §12）。
// acceptanceRequired（缺省 ['test']）缺失 → warning + 可执行建议（项目可用 config.checks 升为硬门禁）；
// 非必填 hints 缺失 → 只写进 detail（info 展示，不产生 warning，避免模板误伤）。
// material 不是 acceptance.kind：材料证据由 validation-evidence 规则 C 与 doctor 提示负责，这里不重复告警。
function checkAdapterHints(ctx) {
  const check = makeCheck('adapter-hints', 'warning');
  const adapter = ctx.adapter || { name: 'generic', label: '通用项目', acceptanceHints: [], acceptanceRequired: ['test'] };
  const hints = (Array.isArray(adapter.acceptanceHints) ? adapter.acceptanceHints : []).filter((kind) => ACCEPTANCE_KINDS.includes(kind));
  const required = (Array.isArray(adapter.acceptanceRequired) ? adapter.acceptanceRequired : ['test']).filter((kind) => ACCEPTANCE_KINDS.includes(kind));
  const path = 'project/config.json';
  const config = ctx.config || {};
  const acceptance = Array.isArray(config.acceptance) ? config.acceptance : [];
  if (!acceptance.length) {
    // acceptance 为空时 acceptance-cmds 已告警，这里只记 detail，不重复告警。
    return finish(check, 'adapter=' + adapter.name + ' · acceptance 为空（acceptance-cmds 已告警）');
  }
  const present = new Set();
  for (const entry of acceptance) {
    if (isObject(entry) && typeof entry.kind === 'string') present.add(entry.kind);
  }
  const missingRequired = required.filter((kind) => !present.has(kind));
  const missingRecommended = hints.filter((kind) => !present.has(kind) && !required.includes(kind));
  const parts = ['adapter=' + adapter.name];
  if (required.length) parts.push(missingRequired.length ? 'required 缺 ' + missingRequired.join('/') : 'required 覆盖完整');
  for (const kind of missingRequired) {
    const cmd = HINT_FIX_CMDS[kind] || 'npm test';
    addWarning(check, path, issue(
      '缺少 kind=' + kind + ' 的验收（adapter=' + adapter.name + ' 要求的验收覆盖未登记）',
      '在 acceptance 增加 {"id":"' + kind + '","cmd":"' + cmd + '","kind":"' + kind + '"}；若确实不适用，在该条目 note 注明「不适用」+ 依据（spec/07 §2、contracts/FORMATS.md §12）'
    ));
  }
  if (missingRecommended.length) parts.push('建议补 ' + missingRecommended.join('/') + '（info，不产生 warning）');
  if (Array.isArray(adapter.acceptanceHints) && adapter.acceptanceHints.includes('material')) {
    parts.push('material 为领域维度（材料证据由 validation-evidence/doctor 提示，不是 acceptance.kind）');
  }
  return finish(check, parts.join(' · '));
}

const CHECKS = [
  ['schema-config', checkSchema],
  ['schema-state', checkState],
  ['schema-debt', checkDebt],
  ['schema-tasks', checkTasks],
  ['schema-retros', checkRetros],
  ['schema-feedback', checkFeedbackSchema],
  ['schema-health', checkHealthSchema],
  ['schema-metaf-config', checkMetafConfig],
  ['handoff-structure', checkHandoffStructure],
  ['handoff-freshness', checkHandoffFreshness],
  ['keyfiles', checkKeyFiles],
  ['agents-block', checkAgentsBlock],
  ['feedback-refs', checkFeedbackRefs],
  ['feedback-evidence', checkFeedbackEvidence],
  ['health-drift', checkHealthDrift],
  ['kit-drift', checkKitDrift],
  ['adapter-required', checkAdapterRequired],
  ['adapter-hints', checkAdapterHints],
  ['acceptance-cmds', checkAcceptance],
  ['experience-records', checkExperienceRecords],
  ['api-snapshot', checkApiSnapshot],
  ['budgets', checkBudgets],
  ['tool-efficiency', checkToolEfficiency],
  ['validation-evidence', checkValidationEvidence],
  ['kickoff-evidence', checkKickoffEvidence],
  ['qianxing-host', checkQianxingHost],
  ['qianxing-kit', checkQianxingKit],
  ['qianxing-task', checkQianxingTask]
];

// 契约检查不允许 off（FORMATS §4/§12）：schema-*、handoff-structure、keyfiles、agents-block、api-snapshot、budgets。
const CONTRACT_CHECK_IDS = ['handoff-structure', 'keyfiles', 'agents-block', 'api-snapshot', 'budgets'];

function isContractCheck(id) {
  return id.startsWith('schema-') || CONTRACT_CHECK_IDS.includes(id);
}

// 门禁覆盖（v0.3，FORMATS §12）：全部检查执行后生效。
// "error"：该检查 warnings 升级为 errors（detail/path 保留）；"off"：跳过且不出现在 checks[]。
function applyGateOverrides(ctx, checks) {
  const gates = ctx.config && isObject(ctx.config.checks) ? ctx.config.checks : {};
  const kept = [];
  for (const check of checks) {
    const mode = gates[check.id];
    if (mode === 'off' && !isContractCheck(check.id)) continue;
    if (mode === 'off') {
      addWarning(check, 'project/config.json', issue(
        '契约检查不接受 off：' + check.id + '（配置已忽略，检查照常执行）',
        '移除 checks["' + check.id + '"]；schema-*/handoff-structure/keyfiles/agents-block/api-snapshot/budgets 必须有（contracts/FORMATS.md §4）'
      ));
      kept.push(check);
      continue;
    }
    if (mode === 'error' && check.warnings.length) {
      for (const warning of check.warnings) check.errors.push(warning);
      check.warnings = [];
      check.ok = false;
      check.severity = 'error';
    }
    kept.push(check);
  }
  return kept;
}

export function runChecks(ctx) {
  const checks = [];
  for (const [id, fn] of CHECKS) {
    let check;
    try {
      check = fn(ctx, checks);
    } catch (err) {
      check = makeCheck(id);
      addError(check, ctx.root, issue('检查自身异常：' + (err && err.message ? err.message : String(err)), '用 METAF_DEBUG=1 重跑查看堆栈，并反馈给 Lead'));
      check = finish(check, '异常');
    }
    // opt-in 检查（tool-efficiency）未启用时返回 null：不进入 checks[]（FORMATS §12，旧项目零影响）。
    if (!check) continue;
    checks.push({
      id: check.id,
      ok: check.ok,
      severity: check.severity,
      detail: check.detail,
      errors: check.errors,
      warnings: check.warnings
    });
  }
  const finalChecks = applyGateOverrides(ctx, checks);
  const errors = [];
  const warnings = [];
  for (const check of finalChecks) {
    for (const item of check.errors) errors.push({ path: item.path, message: '[' + check.id + '] ' + item.message });
    for (const item of check.warnings) warnings.push({ path: item.path, message: '[' + check.id + '] ' + item.message });
  }
  return { ok: errors.length === 0, errors, warnings, checks: finalChecks };
}

function updateApiSnapshot(ctx) {
  const surface = collectApiSurface(ctx.root);
  const snapshot = {
    schemaVersion: 1,
    generatedAt: isoNow(),
    kitVersion: ctx.kit.version,
    files: surface.files,
    totalExports: surface.total
  };
  ctx.writeText(join(ctx.paths.contracts, 'api.snapshot.json'), JSON.stringify(snapshot, null, 2) + '\n');
  return { path: 'contracts/api.snapshot.json', count: Object.keys(surface.files).length };
}

function updateBudgets(ctx) {
  const files = [
    ...recursiveFiles(join(ctx.root, 'lib'), (file) => file.endsWith('.mjs')),
    ...recursiveFiles(join(ctx.root, 'bin'), (file) => file.endsWith('.mjs'))
  ].map((file) => toPosix(relative(ctx.root, file))).sort();
  const baseline = { files: {}, totalLines: 0 };
  for (const file of files) {
    const lines = countLines(ctx.readText(join(ctx.root, file), '') || '');
    baseline.files[file] = lines;
    baseline.totalLines += lines;
  }
  const runtimeDeps = ctx.pkg && ctx.pkg.dependencies ? Object.keys(ctx.pkg.dependencies) : [];
  const value = {
    schemaVersion: 1,
    generatedAt: isoNow(),
    kitVersion: ctx.kit.version,
    runtimeDeps,
    files: baseline.files,
    totalLines: baseline.totalLines
  };
  ctx.writeText(join(ctx.paths.contracts, 'budgets.json'), JSON.stringify(value, null, 2) + '\n');
  return { path: 'contracts/budgets.json', count: files.length, totalLines: baseline.totalLines };
}

function printHuman(report, notes) {
  for (const note of notes) process.stdout.write('ℹ ' + note + '\n');
  for (const check of report.checks) {
    const symbol = check.errors.length ? '✗' : (check.warnings.length ? '⚠' : '✓');
    process.stdout.write(symbol + ' ' + check.id + '：' + check.detail + '\n');
  }
  const passed = report.checks.filter((check) => !check.errors.length && !check.warnings.length).length;
  const warned = report.checks.filter((check) => !check.errors.length && check.warnings.length).length;
  const failed = report.checks.filter((check) => check.errors.length).length;
  process.stdout.write('检查：' + report.checks.length + ' 项 · ✓ ' + passed + ' · ⚠ ' + warned + ' · ✗ ' + failed + ' · 错误 ' + report.errors.length + ' · 警告 ' + report.warnings.length + '\n');
  if (report.errors.length) {
    process.stdout.write('错误：\n');
    for (const item of report.errors.slice(0, 20)) process.stdout.write('  - ' + item.path + '：' + item.message + '\n');
    if (report.errors.length > 20) process.stdout.write('  …还有 ' + (report.errors.length - 20) + ' 条，用 --json 查看\n');
  }
  if (report.warnings.length) {
    process.stdout.write('警告：\n');
    for (const item of report.warnings.slice(0, 10)) process.stdout.write('  - ' + item.path + '：' + item.message + '\n');
    if (report.warnings.length > 10) process.stdout.write('  …还有 ' + (report.warnings.length - 10) + ' 条，用 --json 查看\n');
  }
  if (report.ok) process.stdout.write('结论：通过' + (report.warnings.length ? '（有警告，可接受；--strict 下警告会失败）' : '') + '\n');
  else process.stdout.write('结论：失败（按上面的修复建议处理后重跑 ' + FIX_CHECK + '）\n');
}

export async function run(ctx, argv, globals) {
  const { options, positional } = parseArgs(argv, { booleans: ['strict', 'update-api', 'update-budgets'] });
  if (positional.length) throw new CliError('check 不接受位置参数：' + positional.join(' '), { exitCode: 2, kind: 'usage' });
  const notes = [];
  if (options['update-api']) {
    const result = updateApiSnapshot(ctx);
    notes.push('已更新 ' + result.path + '（' + result.count + ' 个模块）；审查 diff 后提交');
  }
  if (options['update-budgets']) {
    const result = updateBudgets(ctx);
    notes.push('已更新 ' + result.path + '（' + result.count + ' 个文件 · ' + result.totalLines + ' 行）；审查 diff 后提交');
  }
  const report = runChecks(ctx);
  const strictFail = Boolean(options.strict) && report.warnings.length > 0;
  const ok = report.ok && !strictFail;
  if (globals.json) {
    process.stdout.write(JSON.stringify({
      ok,
      errors: report.errors,
      warnings: report.warnings,
      checks: report.checks.map((check) => ({ id: check.id, ok: check.ok, severity: check.severity, detail: check.detail }))
    }) + '\n');
  } else {
    printHuman(report, notes);
    if (strictFail) process.stdout.write('--strict：存在 ' + report.warnings.length + ' 条 warning，按失败处理。\n');
  }
  return ok ? 0 : 1;
}

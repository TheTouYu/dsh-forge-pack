// Forge Lab OS 契约检查 — project/ 结构化文件（LAB_OS.md §2 / §6）。
import { FRICTION_TAGS } from '../lab/schema.mjs';
import { readJson, walkFiles, countLines, exists, checkResult, skip, withFix, headsMatch } from './util.mjs';

const CONFIG_FIX = '按 docs/LAB_OS.md §2 修正 project/config.json';
const STATE_FIX = '按 docs/LAB_OS.md §2 修正 project/state.json';
const DEBT_FIX = '按 docs/LAB_OS.md §2 修正 project/debt.json';
const HANDOFF_FIX = 'npm run forge:handoff';

const GOAL_STATUS = new Set(['active', 'done', 'paused']);
const TASK_STATUS = new Set(['open', 'claimed', 'done', 'blocked']);
const SEVERITIES = new Set(['P0', 'P1', 'P2', 'P3']);
// 与 lib/lab/schema.mjs 的唯一来源保持一致：schema 接受哪些 tag，check 就必须接受同一集合（否则真实 retro 会被误判）。
const FRICTION_SEVERITY = new Set(['low', 'med', 'high']);

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function duplicateIds(items) {
  const seen = new Set();
  const duplicates = [];
  for (const item of items) {
    if (!item || !isText(item.id)) continue;
    if (seen.has(item.id)) duplicates.push(item.id);
    else seen.add(item.id);
  }
  return duplicates;
}

export function configCheck(env) {
  const id = 'project-config';
  const read = env.configRead;
  if (!read.ok) return checkResult(id, { errors: [withFix(read.error, CONFIG_FIX)] });
  const config = read.value;
  const errors = [];
  const warnings = [];
  if (!isObject(config)) {
    return checkResult(id, { errors: [withFix('project/config.json 必须是 JSON 对象', CONFIG_FIX)] });
  }
  if (config.schemaVersion !== 1) errors.push(withFix('config.schemaVersion 必须为 1', CONFIG_FIX));
  if (!isText(config.name)) errors.push(withFix('config.name 必须是非空字符串', CONFIG_FIX));
  if (!['game', 'toolkit', 'qianxing'].includes(config.kind)) {
    errors.push(withFix('config.kind 必须是 game、toolkit 或 qianxing', CONFIG_FIX));
  }
  if (config.toolkit != null && !isText(config.toolkit)) {
    errors.push(withFix('config.toolkit 必须是字符串（toolkit 仓库名）', CONFIG_FIX));
  }
  if (config.apiEntry != null && !isText(config.apiEntry)) {
    errors.push(withFix('config.apiEntry 必须是字符串（API 快照入口，默认取 package.json exports）', CONFIG_FIX));
  }
  if (!Array.isArray(config.keyFiles) || config.keyFiles.length === 0) {
    errors.push(withFix('config.keyFiles 必须是非空数组', CONFIG_FIX));
  } else {
    config.keyFiles.forEach((entry, index) => {
      if (!isObject(entry) || !isText(entry.path) || !isText(entry.role)) {
        errors.push(withFix('config.keyFiles[' + index + '] 需要 path（相对路径）与 role（角色说明）', CONFIG_FIX));
      }
    });
  }
  if (config.allowedRuntimeDeps != null && !isStringArray(config.allowedRuntimeDeps)) {
    errors.push(withFix('config.allowedRuntimeDeps 必须是字符串数组（运行时依赖白名单）', CONFIG_FIX));
  }
  if (config.handoff != null) {
    if (!isObject(config.handoff)) {
      errors.push(withFix('config.handoff 必须是对象', CONFIG_FIX));
    } else {
      const handoff = config.handoff;
      if (handoff.maxLines != null && !(typeof handoff.maxLines === 'number' && handoff.maxLines > 0)) {
        errors.push(withFix('config.handoff.maxLines 必须是正数', CONFIG_FIX));
      }
      if (handoff.journalTail != null && !(typeof handoff.journalTail === 'number' && handoff.journalTail >= 0)) {
        warnings.push('config.handoff.journalTail 建议为 >= 0 的数字');
      }
    }
  }
  if (config.health != null) {
    if (!isObject(config.health)) {
      errors.push(withFix('config.health 必须是对象（命令名 -> 命令）', CONFIG_FIX));
    } else {
      for (const [name, command] of Object.entries(config.health)) {
        if (!isText(command)) warnings.push('config.health.' + name + ' 建议是非空命令字符串');
      }
    }
  }
  return checkResult(id, { errors, warnings, detail: 'name=' + config.name + ' kind=' + config.kind });
}

export function stateCheck(env) {
  const id = 'project-state';
  const read = env.stateRead;
  if (!read.ok) return checkResult(id, { errors: [withFix(read.error, STATE_FIX)] });
  const state = read.value;
  const errors = [];
  const warnings = [];
  if (!isObject(state)) return checkResult(id, { errors: [withFix('project/state.json 必须是 JSON 对象', STATE_FIX)] });
  if (state.schemaVersion !== 1) errors.push(withFix('state.schemaVersion 必须为 1', STATE_FIX));
  if (!isText(state.updatedAt)) errors.push(withFix('state.updatedAt 必须是 ISO 时间字符串', STATE_FIX));
  if (!isText(state.phase)) errors.push(withFix('state.phase 必须是当前阶段的一句话描述', STATE_FIX));
  if (!Array.isArray(state.goals) || state.goals.length === 0) {
    errors.push(withFix('state.goals 必须是非空数组', STATE_FIX));
  } else {
    state.goals.forEach((goal, index) => {
      if (!isObject(goal)) {
        errors.push(withFix('state.goals[' + index + '] 必须是对象', STATE_FIX));
        return;
      }
      if (!isText(goal.id)) errors.push(withFix('state.goals[' + index + '].id 必须非空', STATE_FIX));
      if (!isText(goal.title)) errors.push(withFix('state.goals[' + index + '].title 必须非空', STATE_FIX));
      if (!GOAL_STATUS.has(goal.status)) {
        errors.push(withFix('state.goals[' + index + '].status 必须是 active|done|paused，当前 ' + JSON.stringify(goal.status), STATE_FIX));
      }
    });
    const duplicated = duplicateIds(state.goals);
    if (duplicated.length > 0) errors.push(withFix('state.goals 的 id 重复：' + duplicated.join(', '), STATE_FIX));
  }
  if (!isStringArray(state.nextActions)) {
    errors.push(withFix('state.nextActions 必须是字符串数组', STATE_FIX));
  } else if (state.nextActions.length > 6) {
    warnings.push('state.nextActions 有 ' + state.nextActions.length + ' 条（建议 <=6，按优先级收敛）');
  }
  if (state.constraints != null && !isStringArray(state.constraints)) {
    errors.push(withFix('state.constraints 必须是字符串数组', STATE_FIX));
  }
  if (state.knownRisks != null && !isStringArray(state.knownRisks)) {
    errors.push(withFix('state.knownRisks 必须是字符串数组', STATE_FIX));
  }
  if (state.owner != null && !isObject(state.owner)) {
    errors.push(withFix('state.owner 必须是对象（lead/teammates）', STATE_FIX));
  }
  if (state.evidence != null) {
    if (!Array.isArray(state.evidence)) {
      errors.push(withFix('state.evidence 必须是数组（每项 {path, note?, readable?}）', STATE_FIX));
    } else {
      if (state.evidence.length > 8) {
        errors.push(withFix('state.evidence 最多 8 条（当前 ' + state.evidence.length + '）', STATE_FIX));
      }
      state.evidence.forEach((item, index) => {
        if (!isObject(item) || !isText(item.path)) {
          errors.push(withFix('state.evidence[' + index + '] 需要非空 path', STATE_FIX));
          return;
        }
        if (item.note != null && !isText(item.note)) warnings.push('state.evidence[' + index + '].note 建议为非空字符串');
        if (item.readable != null && typeof item.readable !== 'boolean') {
          errors.push(withFix('state.evidence[' + index + '].readable 必须是布尔值', STATE_FIX));
        }
      });
    }
  }
  if (state.nextSessionPrompt != null) {
    if (!isText(state.nextSessionPrompt)) {
      errors.push(withFix('state.nextSessionPrompt 必须是非空字符串', STATE_FIX));
    } else {
      const promptLines = state.nextSessionPrompt.replace(/\r\n/g, '\n').trim().split('\n');
      if (promptLines.length > 3) {
        errors.push(withFix('state.nextSessionPrompt 最多 3 行（当前 ' + promptLines.length + ' 行）', STATE_FIX));
      }
    }
  }
  return checkResult(id, { errors, warnings, detail: 'phase=' + (isText(state.phase) ? state.phase : '(缺)') });
}

export function debtCheck(env) {
  const id = 'project-debt';
  const read = readJson(env.root, 'project/debt.json');
  if (!read.ok) {
    return checkResult(id, {
      errors: [withFix(read.missing ? '缺少 project/debt.json（技术债台账）' : read.error, '创建 project/debt.json：{ "schemaVersion": 1, "items": [] }')],
    });
  }
  const debt = read.value;
  const errors = [];
  if (!isObject(debt)) return checkResult(id, { errors: [withFix('project/debt.json 必须是 JSON 对象', DEBT_FIX)] });
  if (debt.schemaVersion !== 1) errors.push(withFix('debt.schemaVersion 必须为 1', DEBT_FIX));
  if (!Array.isArray(debt.items)) {
    errors.push(withFix('debt.items 必须是数组', DEBT_FIX));
  } else {
    debt.items.forEach((item, index) => {
      if (!isObject(item)) {
        errors.push(withFix('debt.items[' + index + '] 必须是对象', DEBT_FIX));
        return;
      }
      if (!isText(item.id)) errors.push(withFix('debt.items[' + index + '].id 必须非空（格式 D-NNN）', DEBT_FIX));
      if (!isText(item.title)) errors.push(withFix('debt.items[' + index + '].title 必须非空', DEBT_FIX));
      if (!SEVERITIES.has(item.severity)) {
        errors.push(withFix('debt.items[' + index + '].severity 必须是 P0|P1|P2|P3，当前 ' + JSON.stringify(item.severity), DEBT_FIX));
      }
    });
    const duplicated = duplicateIds(debt.items);
    if (duplicated.length > 0) errors.push(withFix('debt.items 的 id 重复：' + duplicated.join(', '), DEBT_FIX));
  }
  const open = Array.isArray(debt.items) ? debt.items.filter((item) => item && item.severity === 'P0' || item && item.severity === 'P1').length : 0;
  return checkResult(id, { errors, detail: (debt.items ? debt.items.length : 0) + ' 条债务（P0/P1 ' + open + ' 条）' });
}

export function tasksCheck(env) {
  const id = 'project-tasks';
  if (!exists(env.root, 'project/tasks')) return skip(id, 'project/tasks/ 不存在（尚未创建跨会话任务卡）');
  const files = walkFiles(env.root, 'project/tasks', { extensions: ['.json'] });
  const errors = [];
  const warnings = [];
  for (const rel of files) {
    const read = readJson(env.root, rel);
    if (!read.ok) {
      errors.push(withFix(read.error, '修正该任务卡 JSON（格式见 docs/LAB_OS.md §2）'));
      continue;
    }
    const task = read.value;
    if (!isObject(task)) {
      errors.push(withFix(rel + ' 必须是 JSON 对象', '修正该任务卡 JSON'));
      continue;
    }
    if (task.schemaVersion !== 1) errors.push(withFix(rel + ' schemaVersion 必须为 1', '修正该任务卡'));
    if (!isText(task.id)) errors.push(withFix(rel + ' 缺少 id', '修正该任务卡'));
    else if (!/^T-\d{8}-\d{2,}$/.test(task.id)) warnings.push(rel + ' 的 id "' + task.id + '" 不符合 T-YYYYMMDD-NN 约定');
    if (!isText(task.title)) errors.push(withFix(rel + ' 缺少 title', '修正该任务卡'));
    if (!isText(task.role)) warnings.push(rel + ' 缺少 role（建议填负责角色）');
    if (!isText(task.goal)) warnings.push(rel + ' 缺少 goal（一句话目标）');
    if (!TASK_STATUS.has(task.status)) {
      errors.push(withFix(rel + ' status 必须是 open|claimed|done|blocked，当前 ' + JSON.stringify(task.status), '修正该任务卡'));
    }
    if (task.scope != null && !isStringArray(task.scope)) errors.push(withFix(rel + ' scope 必须是字符串数组', '修正该任务卡'));
    if (task.acceptance != null && !isStringArray(task.acceptance)) errors.push(withFix(rel + ' acceptance 必须是字符串数组', '修正该任务卡'));
    if (task.depends != null && !isStringArray(task.depends)) errors.push(withFix(rel + ' depends 必须是字符串数组', '修正该任务卡'));
    if (task.owner != null && !isText(task.owner)) errors.push(withFix(rel + ' owner 必须是字符串或 null', '修正该任务卡'));
    if (!isText(task.createdAt)) warnings.push(rel + ' 缺少 createdAt');
  }
  return checkResult(id, {
    errors,
    warnings,
    detail: files.length + ' 个任务卡',
  });
}

export function retroCheck(env) {
  const id = 'project-retro';
  if (!exists(env.root, 'project/retro')) return skip(id, 'project/retro/ 不存在（尚未生成复盘）');
  const files = walkFiles(env.root, 'project/retro', { extensions: ['.json'] });
  const errors = [];
  const warnings = [];
  for (const rel of files) {
    const read = readJson(env.root, rel);
    if (!read.ok) {
      errors.push(withFix(read.error, '重新运行 npm run forge:retro 生成复盘'));
      continue;
    }
    const retro = read.value;
    if (!isObject(retro)) {
      errors.push(withFix(rel + ' 必须是 JSON 对象', '重新运行 npm run forge:retro'));
      continue;
    }
    if (retro.schemaVersion !== 1) errors.push(withFix(rel + ' schemaVersion 必须为 1', '重新运行 npm run forge:retro'));
    if (!isText(retro.id)) errors.push(withFix(rel + ' 缺少 id', '重新运行 npm run forge:retro'));
    else if (!/^R-\d{8}-\d{2,}$/.test(retro.id)) warnings.push(rel + ' 的 id "' + retro.id + '" 不符合 R-YYYYMMDD-NN 约定');
    if (!isText(retro.project)) errors.push(withFix(rel + ' 缺少 project', '重新运行 npm run forge:retro'));
    if (!isText(retro.generatedAt)) errors.push(withFix(rel + ' 缺少 generatedAt', '重新运行 npm run forge:retro'));
    if (!isText(retro.summary)) warnings.push(rel + ' 缺少 summary');
    if (!isStringArray(retro.completed || [])) warnings.push(rel + ' completed 建议是字符串数组');
    if (!isStringArray(retro.next || [])) warnings.push(rel + ' next 建议是字符串数组');
    if (retro.frictions != null) {
      if (!Array.isArray(retro.frictions)) {
        errors.push(withFix(rel + ' frictions 必须是数组', '修正复盘 JSON'));
      } else {
        retro.frictions.forEach((friction, index) => {
          if (!isObject(friction)) {
            errors.push(withFix(rel + ' frictions[' + index + '] 必须是对象', '修正复盘 JSON'));
            return;
          }
          if (!FRICTION_TAGS.includes(friction.tag)) {
            errors.push(withFix(rel + ' frictions[' + index + '].tag 必须是 ' + FRICTION_TAGS.join('|'), '修正复盘 JSON'));
          }
          if (!FRICTION_SEVERITY.has(friction.severity)) {
            errors.push(withFix(rel + ' frictions[' + index + '].severity 必须是 low|med|high', '修正复盘 JSON'));
          }
          if (!isText(friction.detail)) errors.push(withFix(rel + ' frictions[' + index + '].detail 必须非空', '修正复盘 JSON'));
        });
      }
    }
  }
  return checkResult(id, { errors, warnings, detail: files.length + ' 份复盘' });
}

export function healthCheck(env) {
  const id = 'project-health';
  const read = readJson(env.root, 'project/metrics/health.json');
  if (!read.ok) {
    return checkResult(id, {
      warnings: [withFix(read.missing ? '缺少 project/metrics/health.json（验证/性能健康数据）' : read.error, '运行 npm test / verify 后写入 project/metrics/health.json（docs/LAB_OS.md §2）')],
      detail: 'health.json 缺失（warning）',
    });
  }
  const health = read.value;
  const errors = [];
  const warnings = [];
  if (!isObject(health)) return checkResult(id, { errors: [withFix('project/metrics/health.json 必须是 JSON 对象', '修正 health.json')] });
  if (health.schemaVersion !== 1) errors.push(withFix('health.schemaVersion 必须为 1', '修正 health.json'));
  if (!isText(health.generatedAt)) errors.push(withFix('health.generatedAt 必须非空', '修正 health.json'));
  if (typeof health.ok !== 'boolean') errors.push(withFix('health.ok 必须是布尔值', '修正 health.json'));
  if (!isObject(health.checks)) {
    errors.push(withFix('health.checks 必须是对象（命令名 -> 结果）', '修正 health.json'));
  } else {
    for (const [name, check] of Object.entries(health.checks)) {
      if (!isObject(check)) {
        errors.push(withFix('health.checks.' + name + ' 必须是对象', '修正 health.json'));
        continue;
      }
      if (check.ok != null && typeof check.ok !== 'boolean') {
        errors.push(withFix('health.checks.' + name + '.ok 必须是布尔值', '修正 health.json'));
      }
      if (check.detail != null && typeof check.detail !== 'string') {
        warnings.push('health.checks.' + name + '.detail 建议为字符串');
      }
    }
  }
  return checkResult(id, { errors, warnings, detail: Object.keys(health.checks || {}).length + ' 项健康数据' });
}

export function keyFilesCheck(env) {
  const id = 'keyfiles';
  const config = env.config;
  if (!config || !Array.isArray(config.keyFiles) || config.keyFiles.length === 0) {
    return skip(id, 'project/config.json 缺少 keyFiles（由 project-config 报告）');
  }
  const errors = [];
  const warnings = [];
  for (const entry of config.keyFiles) {
    if (!entry || !isText(entry.path)) continue;
    if (!exists(env.root, entry.path)) {
      errors.push(withFix('keyFiles 指向的文件不存在：' + entry.path + '（' + (entry.role || '') + '）', '补齐该文件，或从 project/config.json 的 keyFiles 移除（docs/LAB_OS.md §4）'));
    }
  }
  if (config.keyFiles.length > 12) warnings.push('config.keyFiles 有 ' + config.keyFiles.length + ' 条（建议 <=12，见 LAB_OS.md §4 仓库地图）');
  return checkResult(id, { errors, warnings, detail: config.keyFiles.length + ' 个关键文件' });
}

export function healthHeadCheck(env) {
  const id = 'health-git-head';
  const read = readJson(env.root, 'project/metrics/health.json');
  if (!read.ok || !isObject(read.value)) return skip(id, 'project/metrics/health.json 不可用');
  const recorded = read.value.gitHead;
  const current = env.gitHead;
  if (!current) return skip(id, '无法确定当前 git HEAD');
  if (!isText(recorded)) return skip(id, 'health.json 未记录 gitHead');
  if (!headsMatch(recorded, current)) {
    return checkResult(id, {
      warnings: ['health.json 记录的 gitHead ' + recorded + ' 与当前 HEAD ' + current + ' 不一致（修复：重跑验证后更新 project/metrics/health.json）'],
      detail: 'gitHead ' + recorded + ' != ' + current,
    });
  }
  return checkResult(id, { detail: 'gitHead ' + current });
}

export function projectChecks(env) {
  return [
    configCheck(env),
    stateCheck(env),
    debtCheck(env),
    tasksCheck(env),
    retroCheck(env),
    healthCheck(env),
    keyFilesCheck(env),
    healthHeadCheck(env),
  ];
}

// countLines 供外部复用（保持单一实现）。
export { countLines };
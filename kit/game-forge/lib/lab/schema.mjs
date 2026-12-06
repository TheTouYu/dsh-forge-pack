// Lab OS v1 JSON schema 的基础校验（只覆盖 CLI 需要的最小字段；完整检查在 lib/checks）。
import { LabError } from './errors.mjs';

export const TASK_STATUSES = ['open', 'claimed', 'done', 'blocked'];
export const GOAL_STATUSES = ['active', 'done', 'paused'];
export const SEVERITIES = ['P0', 'P1', 'P2', 'P3'];
export const FRICTION_TAGS = ['context', 'api', 'perf', 'docs', 'tooling', 'content', 'team', 'product', 'ux', 'balance', 'data', 'liveops', 'perception', 'growth'];
export const FRICTION_SEVERITIES = ['low', 'med', 'high'];

// D1 反馈一等公民（Phase 2）：project/feedback/<id>.json 的枚举与校验。
export const FEEDBACK_SOURCES = ['player', 'user', 'test', 'telemetry', 'support', 'team'];
export const FEEDBACK_CHANNELS = ['session', 'voice', 'chat', 'export', 'issue', 'review'];
export const FEEDBACK_TAGS = [
  'ux', 'perception', 'balance', 'data', 'liveops', 'perf', 'content',
  'ai', 'team', 'tooling', 'docs', 'api', 'context', 'other',
];
export const FEEDBACK_SEVERITIES = ['low', 'med', 'high'];
export const FEEDBACK_STATUSES = ['open', 'triaged', 'planned', 'fixed', 'wontfix', 'duplicate'];
export const FEEDBACK_OPEN_STATUSES = ['open', 'triaged', 'planned'];
export const FEEDBACK_CLOSED_STATUSES = ['fixed', 'wontfix', 'duplicate'];

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function failure(path, message) {
  return { path, message };
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isStringArray(value) {
  return Array.isArray(value) && value.every(isNonEmptyString);
}

function checkSchemaVersion(value, errors, path = 'schemaVersion') {
  if (value !== 1) errors.push(failure(path, '必须为 1（当前 Lab OS schema v1）'));
}

function checkIso(value, errors, path) {
  if (!isNonEmptyString(value) || !ISO_RE.test(value)) {
    errors.push(failure(path, '必须是带时区的 ISO 时间，如 2026-12-03T04:45:00+08:00'));
  }
}

function checkArrayOfObjects(value, errors, path, keys) {
  if (!Array.isArray(value)) {
    errors.push(failure(path, '必须是数组'));
    return [];
  }
  const items = [];
  value.forEach((item, index) => {
    if (!isObject(item)) {
      errors.push(failure(`${path}[${index}]`, '必须是对象'));
      return;
    }
    items.push(item);
  });
  return items;
}

function checkStringField(item, key, errors, path) {
  if (!isNonEmptyString(item[key])) errors.push(failure(`${path}.${key}`, '必须是非空字符串'));
}

function checkStringArrayField(item, key, errors, path) {
  if (!isStringArray(item[key])) errors.push(failure(`${path}.${key}`, '必须是字符串数组'));
}

export function validateConfig(config) {
  const errors = [];
  if (!isObject(config)) return [failure('project/config.json', '必须是 JSON 对象')];
  checkSchemaVersion(config.schemaVersion, errors);
  if (!isNonEmptyString(config.name)) errors.push(failure('name', '必须是非空字符串'));
  if (!['game', 'toolkit', 'qianxing'].includes(config.kind)) errors.push(failure('kind', '必须为 game、toolkit 或 qianxing'));
  if (!Array.isArray(config.keyFiles)) {
    errors.push(failure('keyFiles', '必须是数组（每项 {path, role}）'));
  } else {
    config.keyFiles.forEach((item, index) => {
      const path = `keyFiles[${index}]`;
      if (!isObject(item)) {
        errors.push(failure(path, '必须是对象'));
        return;
      }
      checkStringField(item, 'path', errors, path);
      checkStringField(item, 'role', errors, path);
    });
  }
  if (config.handoff !== undefined) {
    if (!isObject(config.handoff)) {
      errors.push(failure('handoff', '必须是对象'));
    } else {
      for (const [key, min] of [['maxLines', 20], ['journalTail', 1], ['nextActions', 1]]) {
        const value = config.handoff[key];
        if (value !== undefined && (!Number.isInteger(value) || value < min)) {
          errors.push(failure(`handoff.${key}`, `必须是 >= ${min} 的整数`));
        }
      }
      if (config.handoff.includeRetro !== undefined && typeof config.handoff.includeRetro !== 'boolean') {
        errors.push(failure('handoff.includeRetro', '必须是布尔值'));
      }
    }
  }
  if (config.health !== undefined) {
    if (!isObject(config.health)) {
      errors.push(failure('health', '必须是对象（如 {test: "npm test"}）'));
    } else {
      for (const [key, value] of Object.entries(config.health)) {
        if (!isNonEmptyString(value)) errors.push(failure(`health.${key}`, '必须是非空命令字符串'));
      }
    }
  }
  if (config.lab !== undefined && !isObject(config.lab)) errors.push(failure('lab', '必须是对象'));
  return errors;
}

export function validateState(state) {
  const errors = [];
  if (!isObject(state)) return [failure('project/state.json', '必须是 JSON 对象')];
  checkSchemaVersion(state.schemaVersion, errors);
  checkIso(state.updatedAt, errors, 'updatedAt');
  if (!isNonEmptyString(state.phase)) errors.push(failure('phase', '必须是非空字符串'));
  if (!Array.isArray(state.goals)) {
    errors.push(failure('goals', '必须是数组（每项 {id, title, status, priority}）'));
  } else {
    state.goals.forEach((goal, index) => {
      const path = `goals[${index}]`;
      if (!isObject(goal)) {
        errors.push(failure(path, '必须是对象'));
        return;
      }
      checkStringField(goal, 'id', errors, path);
      checkStringField(goal, 'title', errors, path);
      if (!GOAL_STATUSES.includes(goal.status)) {
        errors.push(failure(`${path}.status`, `必须为 ${GOAL_STATUSES.join('|')}`));
      }
      if (!Number.isInteger(goal.priority)) errors.push(failure(`${path}.priority`, '必须是整数'));
    });
  }
  if (!isStringArray(state.nextActions)) errors.push(failure('nextActions', '必须是字符串数组'));
  if (state.constraints !== undefined && !isStringArray(state.constraints)) {
    errors.push(failure('constraints', '必须是字符串数组'));
  }
  if (state.knownRisks !== undefined && !isStringArray(state.knownRisks)) {
    errors.push(failure('knownRisks', '必须是字符串数组'));
  }
  // D2 交接外部证据：可选字段，旧 state 无字段仍合法。
  if (state.evidence !== undefined) {
    if (!Array.isArray(state.evidence)) {
      errors.push(failure('evidence', '必须是数组（每项 {path, note?, readable?}）'));
    } else {
      if (state.evidence.length > 8) errors.push(failure('evidence', '最多 8 条'));
      state.evidence.forEach((item, index) => {
        const path = `evidence[${index}]`;
        if (!isObject(item)) {
          errors.push(failure(path, '必须是对象'));
          return;
        }
        checkStringField(item, 'path', errors, path);
        if (item.note !== undefined && !isNonEmptyString(item.note)) {
          errors.push(failure(`${path}.note`, '必须是非空字符串'));
        }
        if (item.readable !== undefined && typeof item.readable !== 'boolean') {
          errors.push(failure(`${path}.readable`, '必须是布尔值'));
        }
      });
    }
  }
  if (state.nextSessionPrompt !== undefined) {
    if (!isNonEmptyString(state.nextSessionPrompt)) {
      errors.push(failure('nextSessionPrompt', '必须是非空字符串'));
    } else {
      const promptLines = state.nextSessionPrompt.replace(/\r\n/g, '\n').trim().split('\n');
      if (promptLines.length > 3) errors.push(failure('nextSessionPrompt', '最多 3 行'));
    }
  }
  return errors;
}

export function validateDebt(debt) {
  const errors = [];
  if (!isObject(debt)) return [failure('project/debt.json', '必须是 JSON 对象')];
  checkSchemaVersion(debt.schemaVersion, errors);
  if (!Array.isArray(debt.items)) {
    errors.push(failure('items', '必须是数组'));
    return errors;
  }
  debt.items.forEach((item, index) => {
    const path = `items[${index}]`;
    if (!isObject(item)) {
      errors.push(failure(path, '必须是对象'));
      return;
    }
    checkStringField(item, 'id', errors, path);
    checkStringField(item, 'title', errors, path);
    if (!SEVERITIES.includes(item.severity)) {
      errors.push(failure(`${path}.severity`, `必须为 ${SEVERITIES.join('|')}`));
    }
  });
  return errors;
}

export function validateTask(task) {
  const errors = [];
  if (!isObject(task)) return [failure('task', '必须是 JSON 对象')];
  checkSchemaVersion(task.schemaVersion, errors);
  if (!isNonEmptyString(task.id) || !/^T-\d{8}-\d{2}$/.test(task.id)) {
    errors.push(failure('id', '必须匹配 T-YYYYMMDD-NN'));
  }
  checkStringField(task, 'title', errors, 'task');
  if (!TASK_STATUSES.includes(task.status)) {
    errors.push(failure('status', `必须为 ${TASK_STATUSES.join('|')}`));
  }
  if (task.scope !== undefined && !isStringArray(task.scope)) errors.push(failure('scope', '必须是字符串数组'));
  if (task.acceptance !== undefined && !isStringArray(task.acceptance)) {
    errors.push(failure('acceptance', '必须是字符串数组'));
  }
  if (task.depends !== undefined && !isStringArray(task.depends)) errors.push(failure('depends', '必须是字符串数组'));
  if (task.relatedFeedback !== undefined && !isStringArray(task.relatedFeedback)) {
    errors.push(failure('relatedFeedback', '必须是字符串数组（F-YYYYMMDD-NN）'));
  }
  if (task.createdAt !== undefined) checkIso(task.createdAt, errors, 'createdAt');
  if (task.updatedAt !== undefined) checkIso(task.updatedAt, errors, 'updatedAt');
  return errors;
}

export function validateRetro(retro) {
  const errors = [];
  if (!isObject(retro)) return [failure('retro', '必须是 JSON 对象')];
  checkSchemaVersion(retro.schemaVersion, errors);
  if (!isNonEmptyString(retro.id) || !/^R-\d{8}-\d{2}$/.test(retro.id)) {
    errors.push(failure('id', '必须匹配 R-YYYYMMDD-NN'));
  }
  checkStringField(retro, 'project', errors, 'retro');
  checkIso(retro.generatedAt, errors, 'generatedAt');
  if (!isNonEmptyString(retro.gitHead)) errors.push(failure('gitHead', '必须是非空字符串'));
  if (!isObject(retro.range)) {
    errors.push(failure('range', '必须是 {from, to} 对象'));
  } else {
    checkStringField(retro.range, 'to', errors, 'range');
  }
  if (!Number.isInteger(retro.commits) || retro.commits < 0) errors.push(failure('commits', '必须是 >= 0 的整数'));
  if (!isNonEmptyString(retro.summary)) errors.push(failure('summary', '必须是非空字符串'));
  if (!isStringArray(retro.completed)) errors.push(failure('completed', '必须是字符串数组'));
  if (!Array.isArray(retro.frictions)) {
    errors.push(failure('frictions', '必须是数组'));
  } else {
    retro.frictions.forEach((friction, index) => {
      const path = `frictions[${index}]`;
      if (!isObject(friction)) {
        errors.push(failure(path, '必须是对象'));
        return;
      }
      if (!FRICTION_TAGS.includes(friction.tag)) {
        errors.push(failure(`${path}.tag`, `必须为 ${FRICTION_TAGS.join('|')}`));
      }
      if (!FRICTION_SEVERITIES.includes(friction.severity)) {
        errors.push(failure(`${path}.severity`, `必须为 ${FRICTION_SEVERITIES.join('|')}`));
      }
      if (!isNonEmptyString(friction.detail)) errors.push(failure(`${path}.detail`, '必须是非空字符串'));
    });
  }
  if (!isStringArray(retro.decisions)) errors.push(failure('decisions', '必须是字符串数组'));
  if (!isObject(retro.metrics)) errors.push(failure('metrics', '必须是对象'));
  if (!isStringArray(retro.next)) errors.push(failure('next', '必须是字符串数组'));
  if (retro.relatedFeedback !== undefined && !isStringArray(retro.relatedFeedback)) {
    errors.push(failure('relatedFeedback', '必须是字符串数组（F-YYYYMMDD-NN）'));
  }
  return errors;
}

export function validateHealth(health) {
  const errors = [];
  if (!isObject(health)) return [failure('project/metrics/health.json', '必须是 JSON 对象')];
  checkSchemaVersion(health.schemaVersion, errors);
  checkIso(health.generatedAt, errors, 'generatedAt');
  if (typeof health.gitHead !== 'string') errors.push(failure('gitHead', '必须是字符串（无 git 时可为空字符串）'));
  if (typeof health.ok !== 'boolean') errors.push(failure('ok', '必须是布尔值'));
  if (!isObject(health.checks)) errors.push(failure('checks', '必须是对象'));
  return errors;
}

export function validateLabConfig(lab) {
  const errors = [];
  if (!isObject(lab)) return [failure('lab.config.json', '必须是 JSON 对象')];
  checkSchemaVersion(lab.schemaVersion, errors);
  if (!Array.isArray(lab.games)) {
    errors.push(failure('games', '必须是数组（每项 {name, path}）'));
    return errors;
  }
  lab.games.forEach((game, index) => {
    const path = `games[${index}]`;
    if (!isObject(game)) {
      errors.push(failure(path, '必须是对象'));
      return;
    }
    checkStringField(game, 'name', errors, path);
    checkStringField(game, 'path', errors, path);
  });
  return errors;
}

export function validateFeedback(feedback) {
  const errors = [];
  if (!isObject(feedback)) return [failure('feedback', '必须是 JSON 对象')];
  checkSchemaVersion(feedback.schemaVersion, errors);
  if (!isNonEmptyString(feedback.id) || !/^F-\d{8}-\d{2}$/.test(feedback.id)) {
    errors.push(failure('id', '必须匹配 F-YYYYMMDD-NN'));
  }
  checkStringField(feedback, 'project', errors, 'feedback');
  checkIso(feedback.createdAt, errors, 'createdAt');
  if (!FEEDBACK_SOURCES.includes(feedback.source)) {
    errors.push(failure('source', `必须为 ${FEEDBACK_SOURCES.join('|')}`));
  }
  if (feedback.channel !== undefined && !FEEDBACK_CHANNELS.includes(feedback.channel)) {
    errors.push(failure('channel', `必须为 ${FEEDBACK_CHANNELS.join('|')}`));
  }
  if (feedback.verbatim !== undefined && !isNonEmptyString(feedback.verbatim)) {
    errors.push(failure('verbatim', '必须是非空字符串'));
  }
  checkStringField(feedback, 'summary', errors, 'feedback');
  if (!Array.isArray(feedback.tags) || feedback.tags.length === 0) {
    errors.push(failure('tags', '必须是至少 1 个 tag 的数组'));
  } else {
    feedback.tags.forEach((tag, index) => {
      if (!FEEDBACK_TAGS.includes(tag)) {
        errors.push(failure(`tags[${index}]`, `必须为 ${FEEDBACK_TAGS.join('|')}`));
      }
    });
  }
  if (!FEEDBACK_SEVERITIES.includes(feedback.severity)) {
    errors.push(failure('severity', `必须为 ${FEEDBACK_SEVERITIES.join('|')}`));
  }
  if (!FEEDBACK_STATUSES.includes(feedback.status)) {
    errors.push(failure('status', `必须为 ${FEEDBACK_STATUSES.join('|')}`));
  }
  for (const key of ['relatedTasks', 'relatedRetros']) {
    if (feedback[key] !== undefined && !isStringArray(feedback[key])) {
      errors.push(failure(key, '必须是字符串数组'));
    }
  }
  if (feedback.evidence !== undefined) {
    if (!Array.isArray(feedback.evidence)) {
      errors.push(failure('evidence', '必须是数组（每项 {path, note?}）'));
    } else {
      feedback.evidence.forEach((item, index) => {
        const path = `evidence[${index}]`;
        if (!isObject(item)) {
          errors.push(failure(path, '必须是对象'));
          return;
        }
        checkStringField(item, 'path', errors, path);
        if (item.note !== undefined && !isNonEmptyString(item.note)) {
          errors.push(failure(`${path}.note`, '必须是非空字符串'));
        }
      });
    }
  }
  if (feedback.resolution !== undefined) {
    if (!isObject(feedback.resolution)) {
      errors.push(failure('resolution', '必须是对象 {summary, commit?, verifiedBy?, at?}'));
    } else {
      checkStringField(feedback.resolution, 'summary', errors, 'resolution');
      if (feedback.resolution.at !== undefined) checkIso(feedback.resolution.at, errors, 'resolution.at');
    }
  }
  if (feedback.status === 'fixed' || feedback.status === 'wontfix') {
    if (!isObject(feedback.resolution) || !isNonEmptyString(feedback.resolution.summary)) {
      errors.push(failure('resolution.summary', 'status 为 fixed/wontfix 时必填（一句话结论）'));
    }
  }
  if (feedback.notes !== undefined) {
    if (!Array.isArray(feedback.notes)) errors.push(failure('notes', '必须是数组（每项 {at, text}）'));
    else feedback.notes.forEach((note, index) => {
      if (!isObject(note) || !isNonEmptyString(note.text)) {
        errors.push(failure(`notes[${index}].text`, '必须是非空字符串'));
      }
    });
  }
  if (feedback.fingerprint !== undefined && !isNonEmptyString(feedback.fingerprint)) {
    errors.push(failure('fingerprint', '必须是非空字符串'));
  }
  return errors;
}

export function normalizeConfig(config) {
  return {
    ...config,
    handoff: {
      maxLines: 160,
      journalTail: 2,
      nextActions: 6,
      includeRetro: true,
      ...(config.handoff ?? {}),
    },
  };
}

export function formatErrors(errors) {
  return errors.map((error) => `- ${error.path}：${error.message}`);
}

export function assertValid(label, errors) {
  if (errors.length === 0) return;
  throw new LabError(`${label} 校验失败：\n${formatErrors(errors).join('\n')}`, 1);
}

// Forge Lab OS 契约检查 — D1 反馈一等公民（docs/LAB_OS.md §5.6 / §6）。
// 只读 project/feedback/*.json：schema、id 唯一、引用完整性、重复 fingerprint（warning）。
import { checkResult, exists, readJson, skip, walkFiles, withFix } from './util.mjs';

const FIX = '按 docs/LAB_OS.md §5.6 修正 project/feedback/<id>.json';

const SOURCES = new Set(['player', 'user', 'test', 'telemetry', 'support', 'team']);
const CHANNELS = new Set(['session', 'voice', 'chat', 'export', 'issue', 'review']);
const TAGS = new Set([
  'ux', 'perception', 'balance', 'data', 'liveops', 'perf', 'content',
  'ai', 'team', 'tooling', 'docs', 'api', 'context', 'other',
]);
const SEVERITIES = new Set(['low', 'med', 'high']);
const STATUSES = new Set(['open', 'triaged', 'planned', 'fixed', 'wontfix', 'duplicate']);
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isIso(value) {
  return typeof value === 'string' && ISO_RE.test(value);
}

function loadIdSet(root, dir, pattern) {
  const ids = new Set();
  if (!exists(root, dir)) return ids;
  for (const rel of walkFiles(root, dir, { extensions: ['.json'] })) {
    const read = readJson(root, rel);
    if (read.ok && isObject(read.value) && isText(read.value.id) && pattern.test(read.value.id)) {
      ids.add(read.value.id);
    }
  }
  return ids;
}

export function feedbackCheck(env) {
  const id = 'project-feedback';
  if (!exists(env.root, 'project/feedback')) {
    return skip(id, 'project/feedback/ 不存在（尚未记录反馈）');
  }
  const files = walkFiles(env.root, 'project/feedback', { extensions: ['.json'] });
  const taskIds = loadIdSet(env.root, 'project/tasks', /^T-\d{8}-\d{2,}$/);
  const retroIds = loadIdSet(env.root, 'project/retro', /^R-\d{8}-\d{2,}$/);
  const errors = [];
  const warnings = [];
  const seenIds = new Map();
  const fingerprints = new Map();
  for (const rel of files) {
    const read = readJson(env.root, rel);
    if (!read.ok) {
      errors.push(withFix(read.error, FIX));
      continue;
    }
    const feedback = read.value;
    if (!isObject(feedback)) {
      errors.push(withFix(rel + ' 必须是 JSON 对象', FIX));
      continue;
    }
    if (feedback.schemaVersion !== 1) errors.push(withFix(rel + ' schemaVersion 必须为 1', FIX));
    if (!isText(feedback.id) || !/^F-\d{8}-\d{2}$/.test(feedback.id)) {
      errors.push(withFix(rel + ' id 必须匹配 F-YYYYMMDD-NN', FIX));
    } else {
      const expected = feedback.id + '.json';
      if (rel.split('/').pop() !== expected) {
        errors.push(withFix(rel + ' 文件名与 id 不一致（应为 ' + expected + '）', '重命名文件或修正 id'));
      }
      if (seenIds.has(feedback.id)) {
        errors.push(withFix('反馈 id 重复：' + feedback.id + '（' + seenIds.get(feedback.id) + ' 与 ' + rel + '）', FIX));
      } else {
        seenIds.set(feedback.id, rel);
      }
    }
    if (!isText(feedback.project)) errors.push(withFix(rel + ' project 必须是非空字符串', FIX));
    if (!isIso(feedback.createdAt)) errors.push(withFix(rel + ' createdAt 必须是带时区的 ISO 时间', FIX));
    if (!SOURCES.has(feedback.source)) {
      errors.push(withFix(rel + ' source 必须是 player|user|test|telemetry|support|team，当前 ' + JSON.stringify(feedback.source), FIX));
    }
    if (feedback.channel != null && !CHANNELS.has(feedback.channel)) {
      errors.push(withFix(rel + ' channel 必须是 session|voice|chat|export|issue|review，当前 ' + JSON.stringify(feedback.channel), FIX));
    }
    if (!isText(feedback.summary)) errors.push(withFix(rel + ' summary 必须是非空字符串', FIX));
    if (!Array.isArray(feedback.tags) || feedback.tags.length === 0) {
      errors.push(withFix(rel + ' tags 必须是至少 1 个 tag 的数组', FIX));
    } else {
      feedback.tags.forEach((tag, index) => {
        if (!TAGS.has(tag)) {
          errors.push(withFix(rel + ' tags[' + index + '] 必须是 ux|perception|balance|data|liveops|perf|content|ai|team|tooling|docs|api|context|other，当前 ' + JSON.stringify(tag), FIX));
        }
      });
    }
    if (!SEVERITIES.has(feedback.severity)) {
      errors.push(withFix(rel + ' severity 必须是 low|med|high，当前 ' + JSON.stringify(feedback.severity), FIX));
    }
    if (!STATUSES.has(feedback.status)) {
      errors.push(withFix(rel + ' status 必须是 open|triaged|planned|fixed|wontfix|duplicate，当前 ' + JSON.stringify(feedback.status), FIX));
    }
    for (const key of ['relatedTasks', 'relatedRetros']) {
      if (feedback[key] == null) continue;
      if (!Array.isArray(feedback[key])) {
        errors.push(withFix(rel + ' ' + key + ' 必须是字符串数组', FIX));
        continue;
      }
      feedback[key].forEach((ref) => {
        if (typeof ref !== 'string' || ref.trim() === '') {
          errors.push(withFix(rel + ' ' + key + ' 含空引用', FIX));
          return;
        }
        const known = key === 'relatedTasks' ? taskIds : retroIds;
        if (!known.has(ref)) {
          const hint = key === 'relatedTasks'
            ? '先 forge task new 创建任务，或用 feedback link 修正引用'
            : '先用 forge retro 生成复盘，或用 feedback link 修正引用';
          errors.push(withFix(rel + ' ' + key + ' 引用不存在：' + ref, hint));
        }
      });
    }
    if (feedback.evidence != null) {
      if (!Array.isArray(feedback.evidence)) {
        errors.push(withFix(rel + ' evidence 必须是数组', FIX));
      } else {
        feedback.evidence.forEach((item, index) => {
          if (!isObject(item) || !isText(item.path)) {
            errors.push(withFix(rel + ' evidence[' + index + '] 需要非空 path', FIX));
          } else if (item.note != null && !isText(item.note)) {
            warnings.push(rel + ' evidence[' + index + '].note 建议为非空字符串');
          }
        });
      }
    }
    if ((feedback.status === 'fixed' || feedback.status === 'wontfix')
      && !(isObject(feedback.resolution) && isText(feedback.resolution.summary))) {
      errors.push(withFix(rel + ' status 为 ' + feedback.status + ' 时必须提供 resolution.summary（一句话结论）', '运行 node bin/forge.mjs feedback close <id> --resolution "..." 补齐'));
    }
    if (feedback.resolution != null) {
      if (!isObject(feedback.resolution)) errors.push(withFix(rel + ' resolution 必须是对象', FIX));
      else if (!isText(feedback.resolution.summary)) errors.push(withFix(rel + ' resolution.summary 必须是非空字符串', FIX));
    }
    if (isText(feedback.fingerprint)) {
      if (fingerprints.has(feedback.fingerprint)) {
        warnings.push('重复 fingerprint：' + fingerprints.get(feedback.fingerprint) + ' 与 ' + rel + '（' + feedback.fingerprint + '），确认是否重复记录');
      } else {
        fingerprints.set(feedback.fingerprint, rel);
      }
    }
  }
  return checkResult(id, { errors, warnings, detail: files.length + ' 条反馈' });
}

export function feedbackChecks(env) {
  return [feedbackCheck(env)];
}

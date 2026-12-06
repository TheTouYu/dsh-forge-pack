#!/usr/bin/env node
// scripts/audit-project.mjs — 项目规范自检（长期迭代后的漂移/陈旧/遗留）
//
// 与 forge check 的分工：forge check 管契约；本脚本管「记忆/文档/仓库卫生」。
// 用法：node scripts/audit-project.mjs [--json]
// 退出码：0 无 error（允许 warning）；1 有 error。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel) => { try { return readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return ''; } };
const exists = (rel) => existsSync(path.join(ROOT, rel));
const warnings = [];
const errors = [];
const info = [];
const warn = (msg) => warnings.push(msg);
const fail = (msg) => errors.push(msg);

// 1) ADR 编号
const adrDir = path.join(ROOT, 'project/decisions');
const adrFiles = existsSync(adrDir) ? readdirSync(adrDir).filter((f) => /^ADR-\d{4}-.*\.md$/.test(f)).sort() : [];
const adrIds = adrFiles.map((f) => f.slice(0, 8));
const dupAdr = adrIds.filter((id, index) => adrIds.indexOf(id) !== index);
if (dupAdr.length) fail('ADR 重号：' + dupAdr.join(','));
info.push('ADR ' + adrIds.length + ' 篇（' + (adrIds[0] || '-') + ' … ' + (adrIds[adrIds.length - 1] || '-') + '）');

// 2) 任务卡
const taskDir = path.join(ROOT, 'project/tasks');
const taskFiles = existsSync(taskDir) ? readdirSync(taskDir).filter((f) => /^T-.*\.json$/.test(f)) : [];
const tasks = [];
for (const file of taskFiles) {
  try { tasks.push(JSON.parse(read('project/tasks/' + file))); } catch { fail('任务卡 JSON 损坏：' + file); }
}
const taskIds = tasks.map((t) => t.id);
const dupTask = taskIds.filter((id, index) => taskIds.indexOf(id) !== index);
if (dupTask.length) fail('任务卡重号：' + dupTask.join(','));
const openTasks = tasks.filter((t) => t.status === 'open' || t.status === 'claimed');
const doneNoResult = tasks.filter((t) => t.status === 'done' && !t.result);
if (doneNoResult.length) warn('已完成但缺 result 的任务卡：' + doneNoResult.map((t) => t.id).join(','));
const badGoalType = tasks.filter((t) => t.goal !== undefined && typeof t.goal !== 'string');
if (badGoalType.length) fail('任务卡 goal 字段必须是字符串：' + badGoalType.map((t) => t.id).join(','));
info.push('任务卡 ' + tasks.length + ' 张 / 开放 ' + openTasks.length + ' 张');
if (openTasks.length > 10) warn('开放任务 ' + openTasks.length + ' 张，超过 10 张：先关单/合并再开新卡');

// 3) HANDOFF §0 与 nextSessionPrompt（用户只需说“交接继续”）
const handoff = read('HANDOFF.md');
const blockMatch = /##\s*0\.\s*新会话开场白([\s\S]*?)##\s*1\./.exec(handoff);
if (blockMatch) {
  const lines = blockMatch[1].trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const chars = lines.join('').length;
  if (lines.length > 12) fail('HANDOFF §0 超过 12 行（' + lines.length + ' 行）');
  if (chars > 240) warn('HANDOFF §0 有 ' + chars + ' 字符，过于具体：操作规范应短，细节放 §2/任务卡');
  info.push('HANDOFF §0：' + lines.length + ' 行 / ' + chars + ' 字符');
} else {
  warn('HANDOFF.md 缺少 §0 新会话开场白');
}
let state = {};
try { state = JSON.parse(read('project/state.json')); } catch { fail('project/state.json 不是合法 JSON'); }
if (typeof state.nextSessionPrompt === 'string' && state.nextSessionPrompt.length > 240) {
  warn('state.nextSessionPrompt 有 ' + state.nextSessionPrompt.length + ' 字符，过于具体；操作规范应短');
}

// 4) 代码里的宿主绝对路径（知识/证据 JSON 的 provenance 除外）
const CODE_EXT = /\.(mjs|js|cjs|ts|lua)$/;
const HOST_PATH_PATTERN = new RegExp('E:' + '[/\\\\]h' + '[/\\\\]genshin-ts');
const hardcoded = [];
function walkCode(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'out' || entry.name === 'shots') continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walkCode(abs);
    else if (CODE_EXT.test(entry.name)) {
      if (entry.name === 'audit-project.mjs') continue; // 自检脚本自身包含路径模式，跳过
      const text = readFileSync(abs, 'utf8');
      if (HOST_PATH_PATTERN.test(text)) hardcoded.push(path.relative(ROOT, abs).replace(/\\/g, '/'));
    }
  }
}
for (const dir of ['qianxing', 'scripts', 'lib', 'bin']) walkCode(path.join(ROOT, dir));
if (hardcoded.length) fail('代码内硬编码宿主绝对路径：' + hardcoded.join(', '));
else info.push('代码内宿主绝对路径：0');

// 5) 历史文档必须标注
const historical = [
  ['docs/QIANXING-SUITE-RFC.md', '历史文档'],
  ['docs/QIANXING-ABSORB.md', '执行记录'],
];
for (const [file, marker] of historical) {
  if (!exists(file)) { warn('历史文档缺失：' + file); continue; }
  const head = read(file).slice(0, 800);
  if (!head.includes(marker) && !head.includes('历史')) warn(file + ' 缺少「' + marker + '」标注，容易被当现状');
}

// 6) 当前文档里的旧版本/旧计数（历史文档与 HANDOFF 除外）
const currentDocs = ['README.md', 'AGENTS.md', 'qianxing/README.md', 'docs/QIANXING-SUITE.md'];
for (const file of currentDocs) {
  if (!exists(file)) continue;
  const text = read(file);
  if (/0\.7\.0-rc1/.test(text)) warn(file + ' 仍出现 0.7.0-rc1（当前 0.8.0）');
  if (/\b(241|274)\s*(条|links)/.test(text)) warn(file + ' 仍出现旧链接计数（当前 283）');
}

// 7) 仓库卫生
try {
  const head = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8' }).trim();
  const health = JSON.parse(read('project/metrics/health.json'));
  if (health.gitHead && health.gitHead !== head) warn('health.gitHead=' + health.gitHead + ' != HEAD=' + head + '（交接包自引用属正常，但超过一个提交要刷新）');
} catch { /* 非 git 仓库 */ }
try {
  const worktrees = execFileSync('git', ['worktree', 'list'], { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean);
  if (worktrees.length > 6) warn('worktree ' + worktrees.length + ' 个，超过 6 个：合并后清理');
  info.push('worktree ' + worktrees.length + ' 个');
} catch { /* ignore */ }
try {
  const branches = execFileSync('git', ['branch', '--list'], { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean);
  if (branches.length > 8) warn('本地分支 ' + branches.length + ' 个，超过 8 个：合并后删除');
  info.push('本地分支 ' + branches.length + ' 个');
} catch { /* ignore */ }

const payload = { ok: errors.length === 0, errors, warnings, info };
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(payload, null, 2));
} else {
  for (const line of info) console.log('· ' + line);
  for (const line of warnings) console.log('⚠ ' + line);
  for (const line of errors) console.log('✗ ' + line);
  console.log(errors.length === 0 ? 'audit: ok（warning ' + warnings.length + '）' : 'audit: 失败（error ' + errors.length + ' / warning ' + warnings.length + '）');
}
process.exitCode = payload.ok ? 0 : 1;

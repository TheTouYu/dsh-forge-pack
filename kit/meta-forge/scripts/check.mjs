#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COMMANDS } from '../lib/core/help.mjs';
import { validateConfig, validateDebt, validateFeedback, validateHealth, validateMetafConfig, validateRetro, validateState, validateTask } from '../lib/core/schema.mjs';
import { readJson, readText } from '../lib/core/util.mjs';

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const strict = process.argv.includes('--strict');
const errors = [];
const warnings = [];
const notes = [];

function fail(message) { errors.push(message); }
function warn(message) { warnings.push(message); }

function walk(dir) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.git')) continue;
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

const jsonFiles = walk(rootDir).filter((file) => extname(file) === '.json' && !file.includes('/templates/'));
for (const file of jsonFiles) {
  try {
    JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    fail('JSON 解析失败：' + relative(rootDir, file) + ' — ' + err.message);
  }
}
function expectValid(label, file, validator) {
  if (!existsSync(file)) {
    warn(label + ' 不存在：' + relative(rootDir, file));
    return;
  }
  const value = readJson(file, null);
  if (value == null) {
    fail(label + ' 无法解析：' + relative(rootDir, file));
    return;
  }
  const result = validator(value, relative(rootDir, file));
  for (const item of result.errors) fail(relative(rootDir, file) + ' ' + item.path + '：' + item.message);
  for (const item of result.warnings) warn(relative(rootDir, file) + ' ' + item.path + '：' + item.message);
}
expectValid('config', join(rootDir, 'project', 'config.json'), validateConfig);
expectValid('state', join(rootDir, 'project', 'state.json'), validateState);
expectValid('debt', join(rootDir, 'project', 'debt.json'), validateDebt);
expectValid('metaf.config', join(rootDir, 'metaf.config.json'), validateMetafConfig);
if (existsSync(join(rootDir, 'project', 'metrics', 'health.json'))) expectValid('health', join(rootDir, 'project', 'metrics', 'health.json'), validateHealth);

for (const dir of ['tasks', 'retro', 'feedback']) {
  const target = join(rootDir, 'project', dir);
  if (!existsSync(target)) continue;
  for (const file of walk(target).filter((f) => extname(f) === '.json')) {
    const value = readJson(file, null);
    if (value == null) { fail('JSON 解析失败：' + relative(rootDir, file)); continue; }
    const rel = relative(rootDir, file);
    const validator = dir === 'tasks' ? validateTask : dir === 'retro' ? validateRetro : validateFeedback;
    const result = validator(value, rel);
    for (const item of result.errors) fail(rel + ' ' + item.path + '：' + item.message);
    for (const item of result.warnings) warn(rel + ' ' + item.path + '：' + item.message);
  }
}

const handoffPath = join(rootDir, 'HANDOFF.md');
if (!existsSync(handoffPath)) warn('HANDOFF.md 不存在（运行 node bin/metaf.mjs handoff 生成）');
else {
  const text = readText(handoffPath, '');
  const sections = ['## 0. 新会话开场白', '## 1. 状态一句话', '## 2. 目标与下一步', '## 3. 最近迭代', '## 4. 风险与技术债', '## 5. 关键决策', '## 6. 验证与健康', '## 7. 仓库地图', '## 8. 协作约束摘要', '## 9. 交接元数据'];
  for (const section of sections) if (!text.includes(section)) fail('HANDOFF.md 缺少章节：' + section);
  if (/TBD|TODO|占位/.test(text)) warn('HANDOFF.md 含 TBD/TODO/占位符');
  const lines = text.replace(/\n$/, '').split('\n').length;
  const config = readJson(join(rootDir, 'project', 'config.json'), {});
  const maxLines = (config.handoff && config.handoff.maxLines) || 160;
  if (lines > maxLines) fail('HANDOFF.md 行数 ' + lines + ' 超过 ' + maxLines);
  else notes.push('HANDOFF ' + lines + '/' + maxLines + ' 行');
}

const mdFiles = walk(rootDir).filter((file) => extname(file) === '.md' && !file.includes('/experience/records/') && !file.includes('/node_modules/'));
const linkPattern = /\[[^\]]*\]\(([^)\s]+)\)/g;
let linkCount = 0;
for (const file of mdFiles) {
  const text = readText(file, '');
  let match;
  while ((match = linkPattern.exec(text)) !== null) {
    const target = match[1];
    if (/^(https?:|mailto:|#)/.test(target) || target.startsWith('<')) continue;
    const clean = decodeURIComponent(target.split('#')[0]);
    if (!clean) continue;
    linkCount += 1;
    const resolved = resolve(dirname(file), clean);
    if (!existsSync(resolved)) fail('文档链接失效：' + relative(rootDir, file) + ' → ' + target);
    else if (!resolved.startsWith(rootDir)) warn('文档链接指向仓库外：' + relative(rootDir, file) + ' → ' + target);
  }
}
notes.push(linkCount + ' 条相对链接');

const skillFile = join(rootDir, 'skill', 'meta-forge', 'SKILL.md');
if (!existsSync(skillFile)) warn('skill/meta-forge/SKILL.md 不存在');
else {
  const text = readText(skillFile, '');
  const front = text.match(/^---\n([\s\S]*?)\n---/);
  if (!front) fail('SKILL.md 缺少 frontmatter');
  else {
    if (!/name:\s*meta-forge/.test(front[1])) fail('SKILL.md frontmatter 缺少 name: meta-forge');
    if (!/description:/.test(front[1])) fail('SKILL.md frontmatter 缺少 description');
  }
  const refs = join(rootDir, 'skill', 'meta-forge', 'references');
  if (existsSync(refs)) notes.push(readdirSync(refs).length + ' 篇 skill references');
}

try {
  const { execFileSync } = await import('node:child_process');
  const versionOut = execFileSync('node', [join(rootDir, 'bin', 'metaf.mjs'), '--version'], { encoding: 'utf8' }).trim();
  if (!versionOut.includes('schema v1')) fail('metaf --version 输出异常：' + versionOut);
} catch (err) {
  fail('metaf --version 运行失败：' + err.message);
}
const binDir = join(rootDir, 'bin');
for (const [name, spec] of Object.entries(COMMANDS)) {
  if (spec.inline) continue;
  const target = resolve(binDir, spec.module);
  if (!existsSync(target)) warn('命令 ' + name + ' 的模块未实现：' + relative(rootDir, target));
}
for (const kind of ['generic', 'game', 'app', 'lib', 'research', 'toolkit', 'qianxing']) {
  const dir = join(rootDir, 'templates', kind);
  if (!existsSync(dir)) warn('模板缺失：templates/' + kind);
  else if (!existsSync(join(dir, 'AGENTS.md'))) warn('模板缺少 AGENTS.md：templates/' + kind);
}

for (const line of notes) console.log('  · ' + line);
for (const line of warnings) console.log('  ⚠ ' + line);
for (const line of errors) console.log('  ✗ ' + line);
if (strict && warnings.length > 0) {
  console.log('[check] 失败（--strict 下 warning 视为失败）：' + errors.length + ' errors / ' + warnings.length + ' warnings');
  process.exit(1);
}
if (errors.length > 0) {
  console.log('[check] 失败：' + errors.length + ' errors / ' + warnings.length + ' warnings');
  process.exit(1);
}
console.log('[check] OK — ' + notes.join(' · ') + '；' + warnings.length + ' warnings');

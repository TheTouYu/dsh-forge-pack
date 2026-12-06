#!/usr/bin/env node
// 设计门禁（M0，spec/11）：三份立项文档齐全、关键章节在、且没有 TODO 占位。
// 退出码：0 设计齐全（可以开始写 Lua）；1 未完成（列出还缺什么）。
// 注意：init 后本命令预期红——那不是 bug，是门禁在说「M0 还没填」。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const DOCS = [
  {
    path: 'docs/GAME-BRIEF.md',
    label: '立项书（核心体验/核心动词/垂直切片）',
    headings: ['## 1. 一句话定位', '## 4. 核心动词', '## 12. 三个待拍板问题']
  },
  {
    path: 'docs/QUALITY-BAR.md',
    label: '质量基准（锚点 + 门槛 + 度量）',
    headings: ['## 1. 质量基准', '## 2. 维度表']
  },
  {
    path: 'docs/PRODUCTION-PLAN.md',
    label: '阶段计划（M0-M4 门禁/范围锁定）',
    headings: ['## 1. 当前状态', '## 2. 阶段总览']
  }
];

// 说明行（标题 / 引用块）里的 TODO 是模板说明，不算占位。
function countPlaceholders(text) {
  return text.split('\n').filter((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('#') || trimmed.startsWith('>')) return false;
    return /TODO/.test(line);
  }).length;
}

let failed = 0;
console.log('metaf 设计门禁（kind=qianxing · M0）');
for (const doc of DOCS) {
  const file = join(ROOT, doc.path);
  if (!existsSync(file)) {
    console.log('✗ ' + doc.path + '：缺失（' + doc.label + '）');
    failed += 1;
    continue;
  }
  const text = readFileSync(file, 'utf8');
  const lines = text.replace(/\n$/, "").split("\n").length;
  const missing = doc.headings.filter((heading) => !text.includes(heading));
  const placeholders = countPlaceholders(text);
  if (missing.length) {
    console.log('✗ ' + doc.path + '：缺章节 ' + missing.join('、'));
    failed += 1;
  }
  if (placeholders > 0) {
    console.log('✗ ' + doc.path + '：还有 ' + placeholders + ' 处 TODO 未填（' + lines + ' 行）');
    failed += 1;
  }
  if (!missing.length && placeholders === 0) {
    console.log('✓ ' + doc.path + '：章节齐、无 TODO（' + lines + ' 行）');
  }
}

if (failed > 0) {
  console.log('');
  console.log('结论：M0 未完成（' + failed + ' 项）。填完三份文档并让用户确认后再写 Lua；' + '质量基准确认后冻结（改门槛要 ADR + 用户确认）。');
  process.exit(1);
}
console.log('');
console.log('结论：设计门禁通过（可以进入垂直切片；别忘了把范围锁进 PRODUCTION-PLAN §4）。');

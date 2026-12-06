// scripts/stage-a-gates.mjs — 阶段 A（千星套件正式化）验收门禁一键读数
//
// 用途：把 A6 里可自动化的门禁一次性跑完，产出机器可读的 gates.json + 人可读的 gates.md。
// 不替代人工/真机证据：L0/L1 冒烟与「只装套件」替代验证是独立命令，见 experience/evidence/stage-a-*/README.md。
//
// 用法：node scripts/stage-a-gates.mjs [--out experience/evidence/stage-a-<date>] [--skip-test]
// 退出码：0 全绿；1 任一门禁失败。
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outDir = path.resolve(outIndex >= 0 ? args[outIndex + 1] : path.join('experience', 'evidence', 'stage-a-' + stamp));
const skipTest = args.includes('--skip-test');

const GATES = [
  { id: 'unit-tests', title: 'npm test（全量）', command: 'npm', argv: ['test'], parseTests: true },
  { id: 'repo-check', title: 'node scripts/check.mjs（链接/技能/知识库/门禁）', command: 'node', argv: ['scripts/check.mjs'] },
  { id: 'forge-check', title: 'node bin/forge.mjs check（Lab OS + suite-boundaries）', command: 'node', argv: ['bin/forge.mjs', 'check'] },
  { id: 'knowledge-gate', title: '知识库 8 JSON 门禁（node --test test/qianxing-knowledge.test.js）', command: 'node', argv: ['--test', 'test/qianxing-knowledge.test.js'] },
  { id: 'ledger-gate', title: '能力账本门禁（node --test test/qianxing-ledger.test.js）', command: 'node', argv: ['--test', 'test/qianxing-ledger.test.js'] },
  { id: 'suite-boundaries', title: '套件分层边界（node scripts/check-boundaries.mjs）', command: 'node', argv: ['scripts/check-boundaries.mjs'] },
];

function parseTestTotals(text) {
  const mark = String.fromCharCode(0x2139) + " ";
  const read = (key) => {
    const line = text.split("\n").map((item) => item.trim()).find((item) => item.startsWith(mark + key + " "));
    if (!line) return null;
    const value = line.split(" ").pop();
    return value !== undefined && value !== "" && Number.isFinite(Number(value)) && String(Number(value)) === value ? Number(value) : null;
  };
  const totals = { tests: read("tests"), pass: read("pass"), fail: read("fail"), skip: read("skipped") };
  return Object.values(totals).every((value) => value != null) ? totals : null;
}

function runGate(gate) {
  const startedAt = Date.now();
  const result = spawnSync(gate.command, gate.argv, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 600000,
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32' && gate.command === 'npm',
    env: { ...process.env },
  });
  const stdout = String(result.stdout || '');
  const stderr = String(result.stderr || '');
  const exitCode = result.status == null ? 1 : result.status;
  return {
    id: gate.id,
    title: gate.title,
    command: [gate.command, ...gate.argv].join(' '),
    exitCode,
    ok: exitCode === 0,
    durationMs: Date.now() - startedAt,
    totals: gate.parseTests ? parseTestTotals(stdout + '\n' + stderr) : null,
    tail: (stdout + '\n' + stderr).trim().split('\n').slice(-12).join('\n'),
  };
}

function renderMarkdown(payload) {
  const fence = String.fromCharCode(96).repeat(3);
  const lines = [];
  lines.push('# 阶段 A 验收门禁读数 · ' + payload.generatedAt);
  lines.push('');
  lines.push('仓库：' + payload.repo);
  lines.push('');
  lines.push('| 门禁 | 结果 | 读数 | 耗时 |');
  lines.push('| --- | --- | --- | --- |');
  for (const gate of payload.gates) {
    const reading = gate.totals
      ? gate.totals.tests + ' tests / ' + gate.totals.pass + ' pass / ' + gate.totals.fail + ' fail / ' + gate.totals.skip + ' skip'
      : gate.ok ? 'ok' : 'exit ' + gate.exitCode;
    lines.push('| ' + gate.title + ' | ' + (gate.ok ? 'PASS' : 'FAIL') + ' | ' + reading + ' | ' + (gate.durationMs / 1000).toFixed(1) + 's |');
  }
  lines.push('');
  for (const gate of payload.gates.filter((item) => !item.ok)) {
    lines.push('## 失败：' + gate.id);
    lines.push(fence);
    lines.push(gate.tail);
    lines.push(fence);
    lines.push('');
  }
  return lines.join('\n') + '\n';
}

const selected = skipTest ? GATES.filter((gate) => gate.id !== 'unit-tests') : GATES;
const gates = selected.map(runGate);
const payload = {
  schemaVersion: 1,
  kind: 'forge-stage-a-gates',
  generatedAt: new Date().toISOString(),
  repo: ROOT.replace(/\\/g, '/'),
  node: process.version,
  gates,
  ok: gates.every((gate) => gate.ok),
};
mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, 'gates.json'), JSON.stringify(payload, null, 2) + '\n');
writeFileSync(path.join(outDir, 'gates.md'), renderMarkdown(payload));
for (const gate of gates) {
  const reading = gate.totals ? gate.totals.tests + '/' + gate.totals.pass + '/' + gate.totals.fail + '/' + gate.totals.skip : gate.ok ? 'ok' : 'exit ' + gate.exitCode;
  console.log((gate.ok ? 'PASS' : 'FAIL') + '  ' + gate.id.padEnd(18) + reading + '  (' + (gate.durationMs / 1000).toFixed(1) + 's)');
}
console.log('证据：' + path.relative(ROOT, path.join(outDir, 'gates.json')).replace(/\\/g, '/') + ' · ' + path.relative(ROOT, path.join(outDir, 'gates.md')).replace(/\\/g, '/'));
process.exitCode = payload.ok ? 0 : 1;

#!/usr/bin/env node
// MetaForge 自举体验门禁：验证 L0 双轨验收 + 材料与表征层已落地，且玩家 high 反馈已闭环。
// 用途：project/config.json acceptance 的 kind=validation 命令；输出可读证据，失败退出码 1。
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const must = [
  'spec/09-experience-validation.md',
  'spec/10-material-representation.md',
  'experience/cases/002-qixia-10-100/CASE.md',
  'contracts/FORMATS.md',
  'skill/meta-forge/SKILL.md'
];
const missing = must.filter((p) => !existsSync(root + p));
const checks = [];
checks.push(['files', missing.length === 0, missing.length ? '缺失：' + missing.join(', ') : '双轨验收/材料层/案例文件齐全']);

let openHigh = [];
try {
  const dir = root + 'project/feedback/';
  const { readdirSync } = await import('node:fs');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const fb = JSON.parse(readFileSync(dir + f, 'utf8'));
    if (['player', 'user'].includes(fb.source) && fb.severity === 'high' && ['open', 'triaged', 'planned'].includes(fb.status)) {
      openHigh.push(fb.id);
    }
  }
} catch { /* 反馈目录缺失时跳过，由 metaf check 判定 */ }
checks.push(['feedback', openHigh.length === 0, openHigh.length ? '玩家 high 未闭环：' + openHigh.join(', ') : '无未闭环玩家 high 反馈']);

let scanOk = false;
try {
  const evidence = '/root/workspace/game-forge/experience/evidence/qixia-shooter-scan.json';
  if (existsSync(evidence)) {
    const scan = JSON.parse(readFileSync(evidence, 'utf8'));
    scanOk = (scan.summary?.p0 ?? 0) >= 2;
  }
} catch { scanOk = false; }
checks.push(['l1-evidence', scanOk, scanOk ? 'L1 扫描器命中七侠 p0>=2（证据在 game-forge/experience/evidence/）' : '缺少 L1 扫描证据（先跑 game-forge experience scan）']);

for (const [id, ok, detail] of checks) console.log((ok ? '✓' : '✗') + ' ' + id + ' · ' + detail);
process.exitCode = checks.every((c) => c[1]) ? 0 : 1;

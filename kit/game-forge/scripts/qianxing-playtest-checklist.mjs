#!/usr/bin/env node
// scripts/qianxing-playtest-checklist.mjs — 独立入口（与 forge qianxing verify 共用实现）
// 用法：node scripts/qianxing-playtest-checklist.mjs <game-dir|blueprint.json> [--out <dir>] [--asset-refs <file>] [--json]
import path from 'node:path';
import { runVerify } from '../qianxing/verify/cli.mjs';

function arg(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}
const source = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '.';
try {
  const result = runVerify({ source, outDir: arg('--out'), audioRefs: arg('--asset-refs') });
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result.checklist, null, 2));
  } else {
    const summary = result.checklist.summary;
    console.log('真机试玩清单：' + summary.items + ' 项（面板 ' + summary.panels + ' / 控件 ' + summary.controls + ' / 按钮 ' + summary.buttons + ' / 文本 ' + summary.textboxes + ' / 素材 ' + summary.assets + ' / 音频 ' + summary.audio + '）');
    if (result.checklist.textFitViolations.length > 0) console.log('阻断：文本框高度不足 ' + result.checklist.textFitViolations.length + ' 处（FN-001）');
    console.log('写入：' + path.relative(process.cwd(), result.written.jsonPath).replace(/\\/g, '/') + ' · ' + path.relative(process.cwd(), result.written.mdPath).replace(/\\/g, '/'));
  }
} catch (error) {
  console.error('[qianxing-playtest] ' + (error && error.message ? error.message : error));
  process.exitCode = 1;
}

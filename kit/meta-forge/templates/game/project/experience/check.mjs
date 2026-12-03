#!/usr/bin/env node
// 体验验收（validation）门禁：工程 verification 全绿 ≠ 玩家满意。
// 读取同目录 ACCEPTANCE.json：要求真实玩家样本、评分与证据；不达标 exit 1。
import { readFileSync } from 'node:fs';

const MIN_PLAYERS = 3;
const MIN_SCORE = 60;
const file = new URL('./ACCEPTANCE.json', import.meta.url);

function fail(message) {
  console.error('✗ 体验验收未通过：' + message);
  console.error('  修复：填写 project/experience/ACCEPTANCE.json（玩家评分/人数/证据/验收负责人），重跑 node project/experience/check.mjs');
  process.exit(1);
}

let data;
try {
  data = JSON.parse(readFileSync(file, 'utf8'));
} catch (err) {
  fail('无法读取 ACCEPTANCE.json（' + err.message + '）');
}
const score = Number(data.playerScore);
const players = Number(data.participants);
if (!Number.isFinite(score) || score <= 0) fail('缺少 playerScore（0-100 的真实玩家评分）');
if (!Number.isFinite(players) || players < MIN_PLAYERS) fail('玩家样本 ' + (Number.isFinite(players) ? players : 0) + ' < ' + MIN_PLAYERS + ' 人：样本不足，不能作为验收证据');
if (score < MIN_SCORE) fail('玩家评分 ' + score + ' < ' + MIN_SCORE + '：玩家不满意，交付阻塞（内部全绿不算通过）');
if (!Array.isArray(data.evidence) || data.evidence.length === 0) fail('缺少 evidence（试玩记录/问卷/录屏路径）');
if (!String(data.acceptedBy || '').trim()) fail('缺少 acceptedBy（最终体验验收负责人）');
console.log('✓ 体验验收通过：玩家评分 ' + score + ' / ' + players + ' 人 · evidence ' + data.evidence.length + ' 条');

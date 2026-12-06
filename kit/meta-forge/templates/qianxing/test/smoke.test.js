// smoke：metaf init 产物自检（零依赖，node --test test/*.test.js 会跑它）。
// 只校验结构与 kind，不依赖宿主/套件；真机与 build 验收见 project/config.json 的 acceptance。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));

test('qianxing.config.json：schemaVersion=1、宿主与套件字段齐全', () => {
  const config = readJson('qianxing.config.json');
  assert.equal(config.schemaVersion, 1);
  assert.equal(typeof config.hostRoot, 'string', 'hostRoot 必须是字符串（空字符串=未配置）');
  assert.ok(['unset', 'env', 'config'].includes(config.hostRootSource), 'hostRootSource 只能是 unset|env|config');
  assert.equal(config.suiteKit, 'forge-kit');
  assert.ok(config.knowledgeSnapshot && config.knowledgeSnapshot.hostCommit, '知识快照缺 hostCommit');
  assert.ok(config.knowledgeSnapshot.counts && config.knowledgeSnapshot.counts.capabilities > 0, '知识快照缺 counts.capabilities');
});

test('project/config.json：kind 与 adapter 都是 qianxing，acceptance 与 health 可用', () => {
  const config = readJson('project/config.json');
  assert.equal(config.kind, 'qianxing');
  assert.equal(config.adapter, 'qianxing');
  assert.ok(Array.isArray(config.acceptance) && config.acceptance.length >= 2, 'acceptance 至少 2 条');
  assert.ok(config.acceptance.every((item) => item.id && item.cmd && item.kind), '每条 acceptance 必须有 id/cmd/kind');
  assert.ok(config.health && config.health.test, 'health.test 缺失');
});

test('脚手架齐全：README、知识索引、立项三件套、首张任务卡', () => {
  for (const rel of [
    'README.md',
    'docs/QIANXING-KNOWLEDGE.md',
    'docs/GAME-BRIEF.md',
    'docs/QUALITY-BAR.md',
    'docs/PRODUCTION-PLAN.md'
  ]) {
    assert.ok(existsSync(join(ROOT, rel)), '缺少 ' + rel);
  }
  const tasks = readdirOf('project/tasks');
  assert.ok(tasks.some((name) => /^T-\d{8}-\d{2}\.json$/.test(name)), 'project/tasks 下没有任务卡');
});

test('工具脚本存在：设计门禁与 forge 入口声明', () => {
  assert.ok(existsSync(join(ROOT, 'tools/design-check.mjs')), '缺少 tools/design-check.mjs');
  const pkg = readJson('package.json');
  assert.equal(pkg.type, 'module');
  assert.ok(pkg.scripts && pkg.scripts.test, 'package.json 缺 scripts.test');
  assert.ok(pkg.scripts['forge:qianxing'], 'package.json 缺 forge:qianxing（套件 kit 铺好后可用）');
});

function readdirOf(rel) {
  try {
    return readdirSync(join(ROOT, rel));
  } catch (err) {
    return [];
  }
}

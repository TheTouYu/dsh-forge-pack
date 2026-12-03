import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commands } from '../lib/commands.mjs';

test('hello 命令', () => {
  assert.equal(commands.hello('metaf'), 'hello metaf');
});

test('status 命令返回 json 对象', () => {
  assert.deepEqual(commands.status(), { ok: true, version: '0.1.0' });
});

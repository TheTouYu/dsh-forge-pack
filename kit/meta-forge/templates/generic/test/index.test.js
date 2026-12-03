import { test } from 'node:test';
import assert from 'node:assert/strict';
import { greet, sum } from '../src/index.mjs';

test('greet 默认打招呼', () => {
  assert.equal(greet(), 'hello world');
  assert.equal(greet('metaf'), 'hello metaf');
});

test('sum 求和', () => {
  assert.equal(sum([1, 2, 3]), 6);
  assert.throws(() => sum('bad'), TypeError);
});

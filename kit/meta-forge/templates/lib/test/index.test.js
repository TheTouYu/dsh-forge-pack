import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VERSION, slugify, pick } from '../src/index.mjs';

test('版本号符合 semver 形状', () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
});

test('slugify 归一化', () => {
  assert.equal(slugify(' Hello MetaForge '), 'hello-metaforge');
  assert.equal(slugify('--a  b--'), 'a-b');
});

test('pick 安全取值', () => {
  const data = { a: { b: [{ c: 1 }] } };
  assert.equal(pick(data, 'a.b'), data.a.b);
  assert.equal(pick(data, 'a.b.0.c'), 1);
  assert.equal(pick(data, 'a.b.9.c'), undefined);
  assert.equal(pick(null, 'a'), undefined);
});

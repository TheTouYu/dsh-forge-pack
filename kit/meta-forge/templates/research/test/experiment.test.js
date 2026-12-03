import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rng, runExperiment } from '../src/experiment.mjs';

test('固定 seed 可复现', () => {
  assert.deepEqual(runExperiment({ trials: 500, seed: 7 }), runExperiment({ trials: 500, seed: 7 }));
  assert.notDeepEqual(runExperiment({ trials: 500, seed: 7 }), runExperiment({ trials: 500, seed: 8 }));
});

test('随机数落在 [0,1)', () => {
  const next = rng(1);
  for (let i = 0; i < 100; i += 1) {
    const value = next();
    assert.ok(value >= 0 && value < 1);
  }
});

test('命中率接近 0.5', () => {
  const result = runExperiment({ trials: 1000, seed: 42 });
  assert.ok(Math.abs(result.rate - 0.5) < 0.05, 'rate=' + result.rate);
});

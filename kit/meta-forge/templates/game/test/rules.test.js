import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createState, step, snapshot, MAX_TICKS } from '../src/rules.mjs';

test('初始状态', () => {
  const state = createState();
  assert.equal(state.tick, 0);
  assert.equal(state.score, 0);
  assert.equal(state.over, false);
});

test('每 3 tick 加一分且到上限结束', () => {
  let state = createState();
  for (let i = 0; i < MAX_TICKS; i += 1) state = step(state);
  assert.equal(state.tick, MAX_TICKS);
  assert.equal(state.score, Math.floor(MAX_TICKS / 3));
  assert.equal(state.over, true);
  assert.equal(snapshot(state), 'tick=30 score=10 over');
});

test('结束后 step 幂等', () => {
  let state = createState();
  for (let i = 0; i < MAX_TICKS; i += 1) state = step(state);
  const after = step(state);
  assert.deepEqual(after, state);
});

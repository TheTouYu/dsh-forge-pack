import { createState, step, snapshot } from './rules.mjs';

export function createLoop() {
  let state = createState();
  return {
    update() {
      state = step(state);
      return state;
    },
    text() {
      return snapshot(state);
    }
  };
}

export function boot(canvas) {
  const ctx = canvas.getContext('2d');
  const loop = createLoop();
  function frame() {
    const state = loop.update();
    ctx.fillStyle = '#0f1720';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '20px monospace';
    ctx.fillText(loop.text(), 16, 32);
    if (!state.over) setTimeout(frame, 100);
  }
  frame();
}

if (typeof document !== 'undefined') {
  const canvas = document.getElementById('game');
  if (canvas) boot(canvas);
}

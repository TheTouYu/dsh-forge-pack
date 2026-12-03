export const TICK_MS = 100;
export const MAX_TICKS = 30;

export function createState(seed = 1) {
  return { seed, tick: 0, score: 0, over: false };
}

export function step(state) {
  if (state.over) return state;
  const next = { ...state, tick: state.tick + 1 };
  if (next.tick % 3 === 0) next.score += 1;
  if (next.tick >= MAX_TICKS) next.over = true;
  return next;
}

export function snapshot(state) {
  return 'tick=' + state.tick + ' score=' + state.score + (state.over ? ' over' : '');
}

import { fileURLToPath } from 'node:url';

// 线性同余随机（固定 seed 可复现），不引入依赖。
export function rng(seed = 42) {
  let state = seed >>> 0;
  return function next() {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function runExperiment(options = {}) {
  const trials = Number(options.trials) || 1000;
  const seed = Number(options.seed) || 42;
  const next = rng(seed);
  let hits = 0;
  for (let i = 0; i < trials; i += 1) {
    if (next() < 0.5) hits += 1;
  }
  return { seed, trials, hits, rate: hits / trials };
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const trials = Number(process.argv[2]) || Number(process.env.TRIALS) || 1000;
  console.log(JSON.stringify(runExperiment({ trials }), null, 2));
}

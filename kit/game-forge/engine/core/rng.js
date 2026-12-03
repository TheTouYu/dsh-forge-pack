export function createRng(seed = 1) {
  let state = (seed >>> 0) || 1;

  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const rng = {
    next,
    float(min = 0, max = 1) {
      return min + next() * (max - min);
    },
    int(min = 0, max = 1) {
      return Math.floor(min + next() * Math.max(1, max - min));
    },
    range(min = 0, max = 1) {
      return min + next() * (max - min);
    },
    pick(list) {
      if (!list || list.length === 0) return undefined;
      return list[Math.floor(next() * list.length)];
    },
    chance(probability) {
      return next() < probability;
    },
    sign() {
      return next() < 0.5 ? -1 : 1;
    },
    angle() {
      return next() * Math.PI * 2;
    },
    shuffle(list) {
      const copy = list.slice();
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        const tmp = copy[i];
        copy[i] = copy[j];
        copy[j] = tmp;
      }
      return copy;
    },
  };

  return rng;
}

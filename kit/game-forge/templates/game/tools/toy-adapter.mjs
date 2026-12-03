// tools/toy-adapter.mjs — 内置玩具适配器（取数游戏），仅供 calibrate/aibench 的 --self-test 与模板演示。
//
// 规则：石子堆 15 颗，双方轮流取 1~3 颗，取走最后一颗的人获胜。
// 这是刻意小、无外部依赖、可确定复现的玩具规则，用来证明适配器接口与门禁口径可用；
// 接入真实游戏时不要改本文件，而是替换 tools/ai.adapter.mjs 的实现（接口见 docs/DIFFICULTY.md）。
//
// 适配器接口（calibrate）：
//   levels() / initial() / apply(state, move) / status(state) / engine(level, {timeMs, seed}) / key(state) / params(level)
// 适配器扩展（aibench）：positions() -> [{ id, state }]
//
// 侧别命名：先手 = "red"，后手 = "black"（也接受 first/second 别名）。

const PILE = 15;
const TAKE_MAX = 3;

const LEVELS = [
  { id: 1, label: '随机新手', blunder: 0.9, depth: 2 },
  { id: 2, label: '会挡一手', blunder: 0.6, depth: 4 },
  { id: 3, label: '会算残局', blunder: 0.3, depth: 6 },
  { id: 4, label: '完美解', blunder: 0, depth: 8 },
];

function lcg(seed) {
  let state = (seed >>> 0) || 0x9e3779b9;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function levelOf(level) {
  const id = level && typeof level === 'object' ? level.id : level;
  return LEVELS.find((entry) => String(entry.id) === String(id)) || LEVELS[0];
}

function legalMoves(state) {
  const max = Math.min(TAKE_MAX, state.pile);
  const moves = [];
  for (let take = 1; take <= max; take += 1) moves.push({ take });
  return moves;
}

/** 1..3 取数的必败位是 4 的倍数：非 4 倍数时取走 pile%4 颗可保持必胜。 */
function bestMove(state) {
  const remainder = state.pile % (TAKE_MAX + 1);
  if (remainder > 0 && remainder <= state.pile) return { take: remainder };
  return legalMoves(state)[0];
}

function createToyAdapter(options) {
  const config = options || {};
  const pile = Number.isInteger(config.pile) && config.pile > 0 ? config.pile : PILE;
  const levels = Array.isArray(config.levels) && config.levels.length > 0 ? config.levels : LEVELS;

  function levelConfig(level) {
    const id = level && typeof level === 'object' ? level.id : level;
    return levels.find((entry) => String(entry.id) === String(id)) || levels[0];
  }

  const adapter = {
    levels() {
      return levels.map((entry) => ({ id: entry.id, label: entry.label }));
    },

    initial() {
      return { pile, turn: 0, lastTaker: null, plies: 0 };
    },

    apply(state, move) {
      const take = move && typeof move === 'object' ? Number(move.take) : Number(move);
      if (!Number.isInteger(take) || take < 1 || take > TAKE_MAX || take > state.pile) {
        throw new Error('非法取数：' + JSON.stringify(move));
      }
      return {
        pile: state.pile - take,
        turn: state.turn === 0 ? 1 : 0,
        lastTaker: state.turn,
        plies: state.plies + 1,
      };
    },

    status(state) {
      if (state.pile > 0) return null;
      return state.lastTaker === 0 ? 'red' : 'black';
    },

    key(state) {
      return 'p' + state.pile + ':t' + state.turn;
    },

    params(level) {
      return { timeMs: 0 };
    },

    engine(level, engineOptions) {
      const cfg = levelConfig(level);
      const opts = engineOptions || {};
      const rng = lcg(opts.seed);
      let last = { depth: cfg.depth, nodes: 0, score: 0 };
      return {
        move(state) {
          const moves = legalMoves(state);
          if (moves.length === 0) return null;
          last.nodes += 1;
          const best = bestMove(state);
          if (moves.length > 1 && rng() < cfg.blunder) {
            // 失误：从非最优着法里随机选（这样失误会真实影响胜负，而不是在必赢位随机）
            const worse = moves.filter((move) => move.take !== best.take);
            return worse[Math.floor(rng() * worse.length)];
          }
          return best;
        },
        stats() {
          return { depth: last.depth, nodes: last.nodes, score: last.score };
        },
      };
    },

    positions() {
      return [15, 14, 13, 9, 7, 5, 3, 2].map((count, index) => ({
        id: 'p' + String(index + 1).padStart(2, '0'),
        state: { pile: count, turn: 0, lastTaker: null, plies: 0 },
      }));
    },
  };

  return adapter;
}

export { createToyAdapter, LEVELS as TOY_LEVELS, PILE as TOY_PILE };

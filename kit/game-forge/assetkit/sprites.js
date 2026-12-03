import { C } from './palette.js';
import {
  createPixels,
  fromRows,
  setPixel,
  drawDisc,
  drawRing,
  drawRect,
  drawLine,
  drawDiamond,
  drawStar,
  drawEllipse,
  drawEllipseRing,
  fillPolygon,
  outlinePixels,
  mulberry32,
} from './pixel.js';

const INK = C.ink;
const GLOW = '#5ee7ff55';

function assertRows(name, rows, width) {
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].length !== width) {
      throw new Error('sprite ' + name + ' row ' + i + ' width ' + rows[i].length + ' expected ' + width);
    }
  }
}

function stampRows(data, w, h, rows, legend, y0, x0 = 0) {
  for (let y = 0; y < rows.length; y += 1) {
    const row = rows[y];
    for (let x = 0; x < row.length; x += 1) {
      const ch = row[x];
      if (ch === '.' || ch === ' ') continue;
      const color = legend[ch];
      if (!color) throw new Error('unknown pixel char "' + ch + '"');
      setPixel(data, w, h, x + x0, y0 + y, color);
    }
  }
}

function artRows(name, rows, legend, options = {}) {
  const width = rows[0].length;
  assertRows(name, rows, width);
  const built = fromRows(rows, legend);
  if (options.outline !== false) outlinePixels(built.data, built.w, built.h, options.outlineColor || INK);
  const ox = options.ox == null ? (options.anchor === 'topLeft' ? 0 : Math.floor(built.w / 2)) : options.ox;
  const oy = options.oy == null ? (options.anchor === 'topLeft' ? 0 : built.h) : options.oy;
  return { name, sheet: options.sheet || 'main', w: built.w, h: built.h, data: built.data, ox, oy };
}

function proc(name, w, h, draw, options = {}) {
  const data = createPixels(w, h);
  draw({ data, w, h, outline: () => outlinePixels(data, w, h, options.outlineColor || INK) });
  if (options.outline !== false) outlinePixels(data, w, h, options.outlineColor || INK);
  const ox = options.ox == null ? Math.floor(w / 2) : options.ox;
  const oy = options.oy == null ? Math.floor(h / 2) : options.oy;
  return { name, sheet: options.sheet || 'main', w, h, data, ox, oy };
}

/* ------------------------------------------------------------------ *
 * Hero: 16x16 chibi star-runner, ink outline, cyan-lit visor + boots.
 * ------------------------------------------------------------------ */
const HERO_LEGEND = { w: C.white, v: C.cyan, V: C.cyan2, b: C.blue, d: C.blue2, y: C.yellow };

const HERO_BODY = [
  '.......vv.......',
  '.....wwwwww.....',
  '....wwwwwwww....',
  '...wwwwwwwwww...',
  '...wwvvvvvvww...',
  '...wwvVVVVvww...',
  '...wwvVVVVvww...',
  '....wwwwwwww....',
  '...bbbbbbbbbb...',
  '..dbbbbbbbbbbd..',
  '..dbbbbyybbbbd..',
  '...bbbyyyybbb...',
];

const HERO_LEGS = {
  idle0: { y: 12, rows: ['....dd....dd....', '....dd....dd....', '....dd....dd....', '...vvvv..vvvv...'] },
  idle1: { y: 13, rows: ['....dd....dd....', '....dd....dd....', '...vvvv..vvvv...'] },
  run0: { y: 12, rows: ['....dd....dd....', '...dd......dd...', '..dd........dd..', '..vvvv..........'] },
  run1: { y: 11, rows: ['....dd....dd....', '....dd....dd....', '....dd....dd....', '...dd......dd...', '..vvvv....vvvv..'] },
  run2: { y: 12, rows: ['....dd....dd....', '...dd......dd...', '..vv........dd..', '..........vvvv..'] },
  run3: { y: 11, rows: ['....dd....dd....', '...dd......dd...', '....dd....dd....', '...dd......dd...', '..vvvv....vvvv..'] },
};

function heroFrame(name, legKey, bodyY) {
  const data = createPixels(16, 16);
  stampRows(data, 16, 16, HERO_BODY, HERO_LEGEND, bodyY);
  const legs = HERO_LEGS[legKey];
  stampRows(data, 16, 16, legs.rows, HERO_LEGEND, legs.y);
  outlinePixels(data, 16, 16, INK);
  return { name, sheet: 'main', w: 16, h: 16, data, ox: 8, oy: 16 };
}

/* ------------------------------------------------------------------ *
 * Enemies: distinct silhouettes, all ink-outlined.
 * ------------------------------------------------------------------ */
const SLIME_LEGEND = { g: C.green, l: C.mint, w: C.white, k: C.ink, d: C.green2 };

const SLIME_A = [
  '............',
  '............',
  '...gggggg...',
  '..ggllllgg..',
  '.gggggggggg.',
  '.gwwggggwwg.',
  '.gwkggggkwg.',
  '.gggggggggg.',
  '.gggggggggg.',
  '..gggggggg..',
  '..dddddddd..',
  '............',
];

const SLIME_B = [
  '............',
  '.....gg.....',
  '....gggg....',
  '...gggggg...',
  '..ggllllgg..',
  '..gwwggwwg..',
  '..gwkggkwg..',
  '..gggggggg..',
  '..gggggggg..',
  '.gggggggggg.',
  '.dddddddddd.',
  '............',
];

const MOTH_LEGEND = { p: C.pink, q: C.lilac, w: C.white };

const MOTH_A = [
  '....p....p....',
  '...ppp..ppp...',
  '..pppppppppp..',
  '.pppppppppppp.',
  '.ppqppwwppqpp.',
  'pppppwwwwppppp',
  'ppqppwwwwppqpp',
  '.pppppwwppppp.',
  '..ppp.ww.ppp..',
  '......ww......',
  '.....p..p.....',
  '..............',
];

const MOTH_B = [
  '....p....p....',
  '.....pppp.....',
  '....pppppp....',
  '...ppwwwwpp...',
  '...pwwwwwwp...',
  '..ppwwwwwwpp..',
  '..ppqppppqpp..',
  '.ppp.pppp.ppp.',
  'ppp..pppp..ppp',
  'pp....pp....pp',
  '.p....pp....p.',
  '..............',
];

function shellFrame(name, mood) {
  return proc(name, 16, 14, ({ data, w, h, outline }) => {
    const lift = mood === 'peek' ? 1 : 0;
    for (const x of [1, 6, 10, 14]) {
      drawRect(data, w, h, x, 10 + lift, 1, 3, C.slate3);
    }
    drawEllipse(data, w, h, 8, 12.5, 6, 1.4, C.ink2);
    fillPolygon(data, w, h, [[8, 0], [10, 4.6], [6, 4.6]], C.slate3);
    drawEllipse(data, w, h, 8, 8 - lift, 7, 5.2, C.slate3);
    drawEllipse(data, w, h, 8, 7.2 - lift, 6.2, 4.4, C.gray2);
    drawEllipse(data, w, h, 8, 6.4 - lift, 4.8, 3.2, C.gray);
    drawEllipseRing(data, w, h, 8, 8.6 - lift, 6, 3.4, 0.9, C.slate3);
    drawEllipse(data, w, h, 6.8, 5.4 - lift, 2, 1.4, C.gray2);
    drawEllipse(data, w, h, 6.8, 5.2 - lift, 1, 0.7, C.white);
    drawEllipseRing(data, w, h, 8, 5.4 - lift, 5.8, 3.4, 0.8, C.slate2);
    setPixel(data, w, h, 8, 1, C.cyan);
    setPixel(data, w, h, 5, 4 - lift, C.slate2);
    setPixel(data, w, h, 11, 4 - lift, C.slate2);
    if (mood === 'peek') {
      drawLine(data, w, h, 5, 11, 7, 11, C.yellow);
      drawLine(data, w, h, 9, 11, 11, 11, C.yellow);
      drawDisc(data, w, h, 8, 12, 1, C.slate2);
    } else {
      drawDisc(data, w, h, 5.5, 11, 1.2, C.yellow);
      drawDisc(data, w, h, 10.5, 11, 1.2, C.yellow);
      setPixel(data, w, h, 6, 11, C.ink);
      setPixel(data, w, h, 10, 11, C.ink);
    }
    outline();
  }, { oy: 7 });
}

function wispFrame(name, phase) {
  return proc(name, 12, 12, ({ data, w, h, outline }) => {
    const dx = phase === 0 ? 0 : 0.8;
    const headY = phase === 0 ? 4.6 : 4.0;
    drawDisc(data, w, h, 5.4 + dx, headY + 1.4, 3.4, C.purple2);
    if (phase === 0) {
      fillPolygon(data, w, h, [[3.4, 7], [7.4, 7], [8.2, 10.5], [6.4, 8.8], [5.6, 11.8], [4.6, 9]], C.purple2);
    } else {
      fillPolygon(data, w, h, [[3.8, 7], [7.8, 6.6], [8.8, 9.6], [7.4, 8.6], [8.4, 11.8], [6, 9.6], [4, 10.8]], C.purple2);
    }
    drawDisc(data, w, h, 5.4 + dx, headY, 2.9, C.purple);
    drawDisc(data, w, h, 5.4 + dx, headY - 0.2, 1.7, C.white);
    setPixel(data, w, h, Math.floor(4.4 + dx), Math.floor(headY - 0.4), C.ink);
    setPixel(data, w, h, Math.floor(6.4 + dx), Math.floor(headY - 0.4), C.ink);
    outline();
    const ringR = phase === 0 ? 4.9 : 5.4;
    drawRing(data, w, h, 5.4 + dx, headY, ringR, 0.8, phase === 0 ? GLOW : '#a26bff44');
    setPixel(data, w, h, 1, 11, C.lilac);
    setPixel(data, w, h, 10, 2, C.pink);
  });
}

function bossEyeFrame(name, mood) {
  return proc(name, 24, 24, ({ data, w, h, outline }) => {
    const tentacles = [
      [[5, 6], [1, 1], [5, 3]],
      [[8, 4], [6, 0], [9, 3]],
      [[12, 3], [12, 0], [14, 3]],
      [[16, 4], [19, 1], [18, 4]],
      [[19, 7], [23, 4], [20, 8]],
    ];
    for (const polygon of tentacles) fillPolygon(data, w, h, polygon, C.purple2);
    if (mood === 'blink') {
      drawEllipse(data, w, h, 12, 13.4, 10.4, 7.4, C.purple2);
      drawEllipseRing(data, w, h, 12, 13.4, 9.8, 7, 1.1, C.purple);
    } else {
      drawDisc(data, w, h, 12, 12.5, 10, C.purple2);
      drawRing(data, w, h, 12, 12.5, 9.4, 1.1, C.purple);
    }
    outline();
    drawEllipse(data, w, h, 12, 12.5, 7.6, 7, C.white);
    drawLine(data, w, h, 6, 9, 8, 11, '#ff6b6b55');
    drawLine(data, w, h, 17, 15, 15, 17, '#ff6b6b55');
    drawLine(data, w, h, 16, 8, 18, 10, '#ff6b6b44');
    if (mood === 'blink') {
      drawEllipse(data, w, h, 12, 7.5, 8.6, 3.4, C.purple2);
      drawEllipse(data, w, h, 12, 11, 4.4, 3, C.pink);
      drawEllipse(data, w, h, 12, 11.4, 1.6, 2.6, C.ink);
      setPixel(data, w, h, 10, 10, C.white);
      drawLine(data, w, h, 6, 7.5, 18, 7.5, C.purple);
    } else {
      drawDisc(data, w, h, 12, 12.2, 5.2, C.pink);
      drawDisc(data, w, h, 12, 12.2, 3.4, C.purple2);
      drawEllipse(data, w, h, 12, 12.2, 1.7, 2.6, C.ink);
      drawDisc(data, w, h, 10, 10, 1.5, C.white);
      drawDisc(data, w, h, 13.6, 13.6, 0.8, C.cyan);
    }
  });
}

/* ------------------------------------------------------------------ *
 * Bullets / shockwave: emissive, no ink outline.
 * ------------------------------------------------------------------ */
const boltPolygon = [[3, 0], [5.8, 4.2], [4, 4.2], [5.2, 7.2], [3.2, 6.6], [4, 12], [0.8, 6.8], [2.6, 6.8], [1, 3.6], [2.6, 3.6]];

function shockwaveFrame() {
  return proc('shockwave', 32, 32, ({ data, w, h }) => {
    drawRing(data, w, h, 16, 16, 14, 1.8, '#25b8d866');
    drawRing(data, w, h, 16, 16, 11.6, 1.4, '#5ee7ffaa');
    drawRing(data, w, h, 16, 16, 8.8, 1, '#e8f1ff88');
    for (const [x, y] of [[16, 1], [31, 16], [16, 30], [1, 16]]) setPixel(data, w, h, x, y, C.white);
  }, { outline: false });
}

function boltFrame() {
  return proc('bullet_bolt', 6, 12, ({ data, w, h }) => {
    fillPolygon(data, w, h, boltPolygon, C.cyan2);
    drawLine(data, w, h, 3, 1, 3, 10, C.cyan);
    setPixel(data, w, h, 3, 1, C.white);
    setPixel(data, w, h, 2, 4, C.white);
    setPixel(data, w, h, 3, 7, C.white);
  }, { outline: false });
}

/* ------------------------------------------------------------------ *
 * Pickups: faceted gems, heart, magnet, bomb (ink outlined).
 * ------------------------------------------------------------------ */
function gemFrame(name, size, outer, mid, inner) {
  return proc(name, size, size, ({ data, w, h, outline }) => {
    const c = size / 2;
    drawDiamond(data, w, h, c, c + 0.4, size * 0.44, outer);
    outline();
    drawDiamond(data, w, h, c, c + 0.2, size * 0.3, mid);
    drawDiamond(data, w, h, c - 0.4, c - 0.2, size * 0.13, inner);
    setPixel(data, w, h, Math.floor(c - size * 0.18), Math.floor(c - size * 0.22), C.white);
    setPixel(data, w, h, Math.floor(c + size * 0.16), Math.floor(c + size * 0.2), C.white);
  });
}

/* ------------------------------------------------------------------ *
 * UI icons: 12x12, bright fills + ink outline.
 * ------------------------------------------------------------------ */
function icon(name, draw) {
  return proc(name, 12, 12, ({ data, w, h, outline }) => {
    draw({ data, w, h });
    outline();
  });
}

function boltIcon() {
  return icon('weapon_bolt', ({ data, w, h }) => {
    fillPolygon(data, w, h, [[7, 0.5], [11, 5.5], [8.2, 5.5], [9.8, 8.6], [6.4, 7.8], [8, 11.8], [3, 6.6], [5.6, 6.6], [3.2, 3.4], [5.8, 3.4]], C.yellow);
    drawLine(data, w, h, 7, 1, 4.6, 6, C.orange);
    drawLine(data, w, h, 5, 8, 7, 10, C.orange);
    setPixel(data, w, h, 7, 1, C.white);
    setPixel(data, w, h, 5, 5, C.white);
    setPixel(data, w, h, 6, 8, C.white);
  });
}

/* ------------------------------------------------------------------ *
 * Tiles: 16x16, topLeft anchored, seamless dark forge floor.
 * ------------------------------------------------------------------ */
function tileBase(data, w, h, seed) {
  drawRect(data, w, h, 0, 0, w, h, C.slate);
  drawRect(data, w, h, 1, 1, w - 2, h - 2, '#1d2743');
  const rng = mulberry32(seed);
  for (let i = 0; i < 46; i += 1) {
    const x = 1 + Math.floor(rng() * (w - 2));
    const y = 1 + Math.floor(rng() * (h - 2));
    const roll = rng();
    setPixel(data, w, h, x, y, roll < 0.5 ? '#141b2e' : roll < 0.85 ? C.slate2 : C.slate3);
  }
  for (let i = 0; i < w; i += 1) {
    setPixel(data, w, h, i, 0, C.ink2);
    setPixel(data, w, h, 0, i, C.ink2);
    setPixel(data, w, h, i, h - 1, '#0b1020');
    setPixel(data, w, h, w - 1, i, '#0b1020');
    setPixel(data, w, h, i, 1, '#26314f');
    setPixel(data, w, h, 1, i, '#26314f');
  }
}

function tile(name, seed, paint, options = {}) {
  return proc(name, 16, 16, ({ data, w, h }) => {
    tileBase(data, w, h, seed);
    paint({ data, w, h });
  }, { sheet: 'tiles', ox: 0, oy: 0, outline: false, ...options });
}

function floorVariant(variant) {
  return tile('tile_floor_' + variant, 900 + variant * 61, ({ data, w, h }) => {
    if (variant === 0) {
      drawLine(data, w, h, 3, 12, 6, 12, C.slate2);
      drawLine(data, w, h, 11, 4, 13, 4, C.slate2);
      setPixel(data, w, h, 4, 4, C.slate3);
      setPixel(data, w, h, 8, 9, C.slate2);
    } else if (variant === 1) {
      for (const [x, y] of [[3, 3], [11, 3], [3, 11], [11, 11]]) {
        drawRect(data, w, h, x, y, 2, 2, C.slate);
        setPixel(data, w, h, x, y, C.slate3);
      }
    } else if (variant === 2) {
      drawLine(data, w, h, 2, 4, 7, 9, C.ink2);
      drawLine(data, w, h, 7, 9, 6, 14, C.ink2);
      drawLine(data, w, h, 7, 9, 13, 10, C.ink2);
      drawLine(data, w, h, 3, 5, 7, 10, C.slate);
    } else {
      drawLine(data, w, h, 8, 0, 8, 15, C.ink2);
      drawLine(data, w, h, 0, 8, 15, 8, '#0b1020');
      drawLine(data, w, h, 9, 1, 9, 7, C.slate);
      for (const [x, y] of [[1, 1], [14, 1], [1, 14], [14, 14]]) {
        setPixel(data, w, h, x, y, C.slate3);
        setPixel(data, w, h, x + 1, y, C.slate);
      }
    }
  });
}

/* ------------------------------------------------------------------ *
 * Sprite registry.
 * ------------------------------------------------------------------ */
export const SPRITES = [
  heroFrame('hero_idle_0', 'idle0', 0),
  heroFrame('hero_idle_1', 'idle1', 1),
  heroFrame('hero_run_0', 'run0', 0),
  heroFrame('hero_run_1', 'run1', -1),
  heroFrame('hero_run_2', 'run2', 0),
  heroFrame('hero_run_3', 'run3', -1),

  artRows('slime_0', SLIME_A, SLIME_LEGEND),
  artRows('slime_1', SLIME_B, SLIME_LEGEND),
  artRows('moth_0', MOTH_A, MOTH_LEGEND),
  artRows('moth_1', MOTH_B, MOTH_LEGEND),
  shellFrame('shell_0', 'chomp'),
  shellFrame('shell_1', 'peek'),
  wispFrame('wisp_0', 0),
  wispFrame('wisp_1', 1),
  bossEyeFrame('boss_eye_0', 'open'),
  bossEyeFrame('boss_eye_1', 'blink'),

  proc('bullet_star', 8, 8, ({ data, w, h }) => {
    drawStar(data, w, h, 4, 4, 3.9, 0.55, 5, C.yellow);
    drawStar(data, w, h, 4, 4, 2.7, 0.55, 5, C.orange);
    drawStar(data, w, h, 4, 4, 1.8, 0.6, 5, C.white);
    setPixel(data, w, h, 4, 4, C.cyan);
  }, { outline: false, oy: 4 }),
  proc('bullet_orb', 10, 10, ({ data, w, h }) => {
    drawDisc(data, w, h, 5, 5, 4.6, '#25b8d855');
    drawDisc(data, w, h, 5, 5, 3.6, C.cyan2);
    drawRing(data, w, h, 5, 5, 3.2, 0.8, C.cyan);
    drawDisc(data, w, h, 5, 5, 1.6, C.white);
    setPixel(data, w, h, 8, 2, C.white);
    setPixel(data, w, h, 1, 7, C.cyan);
  }, { outline: false, oy: 5 }),
  boltFrame(),
  shockwaveFrame(),

  gemFrame('gem_s', 8, C.cyan2, C.cyan, C.white),
  gemFrame('gem_m', 10, C.purple, C.cyan2, C.white),
  gemFrame('gem_l', 12, C.pink, C.purple, C.white),

  proc('heart', 10, 10, ({ data, w, h, outline }) => {
    drawDisc(data, w, h, 3.2, 3.4, 2.6, C.red2);
    drawDisc(data, w, h, 6.8, 3.4, 2.6, C.red2);
    fillPolygon(data, w, h, [[0.8, 4], [9.2, 4], [5, 9.6]], C.red2);
    outline();
    drawDisc(data, w, h, 3.2, 3.4, 1.8, C.red);
    drawDisc(data, w, h, 6.8, 3.4, 1.8, C.red);
    fillPolygon(data, w, h, [[1.8, 4], [8.2, 4], [5, 8.4]], C.red);
    drawDisc(data, w, h, 2.8, 2.6, 1, C.white);
  }),
  proc('magnet', 10, 10, ({ data, w, h, outline }) => {
    drawRect(data, w, h, 1, 2, 3, 6, C.red2);
    drawRect(data, w, h, 6, 2, 3, 6, C.red2);
    drawRect(data, w, h, 2, 1, 6, 3, C.red2);
    outline();
    drawRect(data, w, h, 2, 2, 1, 5, C.red);
    drawRect(data, w, h, 7, 2, 1, 5, C.red);
    drawRect(data, w, h, 3, 2, 4, 1, C.red);
    drawRect(data, w, h, 1, 7, 3, 2, C.gray);
    drawRect(data, w, h, 6, 7, 3, 2, C.gray);
    drawRect(data, w, h, 1, 7, 3, 1, C.white);
    drawRect(data, w, h, 6, 7, 3, 1, C.white);
  }),
  proc('bomb', 10, 10, ({ data, w, h }) => {
    drawDisc(data, w, h, 5, 6, 4.5, C.slate3);
    drawDisc(data, w, h, 5, 6, 3.9, C.slate2);
    drawRing(data, w, h, 5, 6, 4.1, 0.9, C.gray2);
    drawDisc(data, w, h, 3.6, 4.7, 1.2, C.slate3);
    drawRect(data, w, h, 5, 0, 1, 3, C.gray2);
    drawLine(data, w, h, 6, 1, 8, 0, C.yellow);
    drawDisc(data, w, h, 8.5, 0.5, 1.4, C.orange);
    drawDisc(data, w, h, 8.5, 0.5, 0.7, C.white);
    setPixel(data, w, h, 2, 7, C.ink2);
  }),

  proc('spark_0', 5, 5, ({ data, w, h }) => {
    drawLine(data, w, h, 2, 0, 2, 4, C.white);
    drawLine(data, w, h, 0, 2, 4, 2, C.cyan);
    setPixel(data, w, h, 2, 2, C.white);
  }, { outline: false }),
  proc('spark_1', 6, 6, ({ data, w, h }) => {
    drawStar(data, w, h, 3, 3, 2.8, 0.35, 4, C.yellow);
    drawDisc(data, w, h, 3, 3, 1.1, C.white);
    setPixel(data, w, h, 0, 0, C.orange);
    setPixel(data, w, h, 5, 5, C.orange);
  }, { outline: false }),
  proc('ring', 16, 16, ({ data, w, h }) => {
    drawRing(data, w, h, 8, 8, 6.6, 1.6, '#5ee7ffdd');
    drawRing(data, w, h, 8, 8, 5.2, 0.8, '#e8f1ff99');
  }, { outline: false }),
  proc('star', 8, 8, ({ data, w, h }) => {
    drawStar(data, w, h, 4, 4, 3.6, 0.32, 4, C.white);
    setPixel(data, w, h, 4, 4, C.yellow);
    setPixel(data, w, h, 2, 2, C.cyan);
    setPixel(data, w, h, 6, 6, C.cyan);
  }, { outline: false }),
  proc('smoke_0', 8, 8, ({ data, w, h }) => {
    drawDisc(data, w, h, 4, 4.4, 2.9, '#5a6b8fcc');
    drawDisc(data, w, h, 3.6, 3.8, 1.7, '#8fa3c8bb');
  }, { outline: false }),
  proc('smoke_1', 10, 10, ({ data, w, h }) => {
    drawDisc(data, w, h, 5, 5.4, 4, '#5a6b8faa');
    drawDisc(data, w, h, 3.6, 4.4, 2.3, '#8fa3c8bb');
    drawDisc(data, w, h, 6.4, 5.6, 1.7, '#c7d5f0aa');
  }, { outline: false }),
  proc('smoke_2', 12, 12, ({ data, w, h }) => {
    drawDisc(data, w, h, 6, 6.4, 5, '#3b476899');
    drawDisc(data, w, h, 4.4, 5.2, 2.9, '#5a6b8fbb');
    drawDisc(data, w, h, 7.6, 6.8, 2.3, '#8fa3c899');
    drawDisc(data, w, h, 6, 5.6, 1.5, '#c7d5f0aa');
  }, { outline: false }),

  icon('icon_time', ({ data, w, h }) => {
    drawDisc(data, w, h, 6, 6, 4.6, C.gray);
    drawDisc(data, w, h, 6, 6, 3.4, C.ink2);
    drawLine(data, w, h, 6, 6, 6, 3, C.white);
    drawLine(data, w, h, 6, 6, 8, 7, C.white);
    setPixel(data, w, h, 6, 6, C.cyan);
  }),
  icon('icon_kill', ({ data, w, h }) => {
    drawDisc(data, w, h, 6, 5, 3.8, C.white);
    drawRect(data, w, h, 4, 7, 4, 2, C.white);
    drawDisc(data, w, h, 4.3, 4.8, 1.2, C.ink);
    drawDisc(data, w, h, 7.7, 4.8, 1.2, C.ink);
    setPixel(data, w, h, 6, 6.6, C.ink);
    setPixel(data, w, h, 3, 3, C.gray);
  }),
  icon('icon_level', ({ data, w, h }) => {
    drawStar(data, w, h, 6, 6.2, 5, 0.45, 5, C.yellow);
    drawStar(data, w, h, 6, 6.2, 2.2, 0.5, 5, C.white);
  }),
  icon('icon_pause', ({ data, w, h }) => {
    drawRect(data, w, h, 3, 2, 2, 8, C.white);
    drawRect(data, w, h, 7, 2, 2, 8, C.white);
    drawRect(data, w, h, 3, 2, 1, 1, C.cyan);
    drawRect(data, w, h, 7, 2, 1, 1, C.cyan);
  }),
  icon('weapon_star', ({ data, w, h }) => {
    drawStar(data, w, h, 6, 6, 5, 0.45, 5, C.yellow);
    drawStar(data, w, h, 6, 6, 2.2, 0.5, 5, C.white);
    setPixel(data, w, h, 6, 6, C.cyan);
  }),
  icon('weapon_orb', ({ data, w, h }) => {
    drawDisc(data, w, h, 6, 6, 4.6, C.cyan2);
    drawDisc(data, w, h, 6, 6, 3.1, C.cyan);
    drawRing(data, w, h, 6, 6, 4.2, 0.8, C.white);
    drawDisc(data, w, h, 6, 6, 1.2, C.white);
    setPixel(data, w, h, 10, 10, C.cyan);
  }),
  boltIcon(),
  icon('weapon_frost', ({ data, w, h }) => {
    for (const [x, y] of [[6, 1], [6, 11], [1, 6], [11, 6]]) drawLine(data, w, h, 6, 6, x, y, C.cyan);
    drawLine(data, w, h, 2, 2, 10, 10, C.cyan2);
    drawLine(data, w, h, 10, 2, 2, 10, C.cyan2);
    drawDisc(data, w, h, 6, 6, 1.6, C.white);
    setPixel(data, w, h, 6, 1, C.white);
    setPixel(data, w, h, 1, 6, C.white);
  }),

  proc('prop_crystal_0', 12, 16, ({ data, w, h, outline }) => {
    drawEllipse(data, w, h, 6, 14.2, 4.6, 1.6, C.slate2);
    fillPolygon(data, w, h, [[3, 8], [4.8, 12], [4.4, 13.6], [1.8, 13], [1.4, 9.6]], C.purple2);
    fillPolygon(data, w, h, [[6, 1], [8.6, 5], [8.2, 12], [4, 12], [3.6, 6]], C.purple2);
    outline();
    fillPolygon(data, w, h, [[6, 2.6], [7.6, 5.6], [7.2, 11], [5.2, 11], [4.8, 6]], C.purple);
    drawLine(data, w, h, 5.4, 6, 5.6, 10, C.lilac);
    drawLine(data, w, h, 2.6, 9.6, 3.6, 12.4, C.purple);
    setPixel(data, w, h, 6, 1, C.white);
    setPixel(data, w, h, 6, 2, C.lilac);
    setPixel(data, w, h, 1, 13, C.lilac);
  }, { oy: 16 }),
  proc('prop_crystal_1', 10, 14, ({ data, w, h, outline }) => {
    drawEllipse(data, w, h, 5, 12.4, 3.8, 1.4, C.slate2);
    fillPolygon(data, w, h, [[5, 1], [7.6, 5], [7, 11], [3, 11], [2.6, 5.4]], C.cyan2);
    fillPolygon(data, w, h, [[2.4, 7], [4, 10], [3.8, 12.4], [1, 11.6]], C.cyan2);
    outline();
    fillPolygon(data, w, h, [[5, 2.8], [6.6, 5.4], [6.2, 10], [3.8, 10], [3.6, 6]], C.cyan);
    drawLine(data, w, h, 4.6, 5.6, 4.8, 9, C.white);
    setPixel(data, w, h, 5, 1, C.white);
    setPixel(data, w, h, 1, 11, C.white);
  }, { oy: 14 }),
  proc('prop_crystal_2', 12, 16, ({ data, w, h, outline }) => {
    drawEllipse(data, w, h, 6, 14.2, 4.6, 1.6, C.slate2);
    fillPolygon(data, w, h, [[2.6, 9], [4.4, 12.6], [4, 14], [1.4, 13.2]], C.red2);
    fillPolygon(data, w, h, [[6, 1.4], [8.8, 5.4], [8.2, 12.4], [4, 12.4], [3.4, 6]], C.red2);
    outline();
    fillPolygon(data, w, h, [[6, 3], [7.8, 6], [7.2, 11.4], [5.2, 11.4], [4.6, 6.4]], C.red);
    drawLine(data, w, h, 6, 4, 5.8, 10, C.yellow);
    setPixel(data, w, h, 6, 1, C.white);
    setPixel(data, w, h, 7, 3, C.orange);
    setPixel(data, w, h, 5, 9, C.orange);
  }, { oy: 16 }),

  floorVariant(0),
  floorVariant(1),
  floorVariant(2),
  floorVariant(3),
  tile('tile_rock', 4010, ({ data, w, h }) => {
    drawEllipse(data, w, h, 8, 12.6, 6.4, 1.8, '#0b1020aa');
    fillPolygon(data, w, h, [[1.5, 10], [3, 5], [6.5, 3], [10, 4], [13, 7], [14, 11], [11, 13.4], [5, 13.6], [2.4, 12.4]], C.slate3);
    fillPolygon(data, w, h, [[3.4, 9], [4.6, 6], [7.4, 4.6], [10.4, 5.6], [12, 8], [11, 10.4], [7.6, 11.2], [4.6, 10.8]], C.gray2);
    fillPolygon(data, w, h, [[4.6, 7.4], [6, 5.8], [8.4, 5.4], [9.6, 6.6], [7.6, 7.8], [5.4, 8.2]], C.gray);
    drawEllipse(data, w, h, 8.4, 9, 1.6, 1.1, C.slate);
    drawEllipse(data, w, h, 5.2, 10.4, 1, 0.7, C.slate);
    setPixel(data, w, h, 11.4, 6.6, C.gray);
  }),
  tile('tile_flower_0', 4020, ({ data, w, h }) => {
    drawLine(data, w, h, 8, 15, 8, 9, C.green2);
    drawLine(data, w, h, 8, 12, 5, 10, C.green2);
    drawLine(data, w, h, 8, 13, 11, 11, C.green2);
    drawDisc(data, w, h, 8, 7, 3.1, '#ff5ea844');
    drawDisc(data, w, h, 8, 7, 2.4, C.pink);
    drawDisc(data, w, h, 8, 7, 1, C.yellow);
    setPixel(data, w, h, 6, 5, C.white);
  }),
  tile('tile_flower_1', 4030, ({ data, w, h }) => {
    drawLine(data, w, h, 5, 15, 5, 10, C.green2);
    drawLine(data, w, h, 11, 15, 11, 8, C.green2);
    drawDisc(data, w, h, 5, 9, 2.2, '#5ee7ff44');
    drawDisc(data, w, h, 5, 9, 1.5, C.cyan);
    drawDisc(data, w, h, 11, 7, 2.6, '#5ee7ff44');
    drawDisc(data, w, h, 11, 7, 1.8, C.cyan);
    drawDisc(data, w, h, 11, 7, 0.7, C.white);
  }),
];

export function listRequiredFrames() {
  return SPRITES.map((sprite) => sprite.name);
}

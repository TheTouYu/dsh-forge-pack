#!/usr/bin/env node
// 无头截图：不开浏览器，直接把 examples/mini 的场景渲染成 PNG。
// 这是「Agent 自己看见画面」的验证入口：改完代码跑一遍，用 read_image 看结果。
//
//   node examples/mini/snapshot.mjs                 # 默认抓 1.5s
//   node examples/mini/snapshot.mjs --at 1,3,5      # 抓多个时间点（逗号分隔秒）
//   node examples/mini/snapshot.mjs --out examples/tmp --seed 7 --json
//
// 依赖根目录的 devDependency @napi-rs/canvas；输出目录默认 examples/tmp/（已 gitignore）。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';

import { Game, Assets } from '../../engine/index.js';
import { MiniScene, VIEW, SEED } from './scene.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ASSETS = join(ROOT, 'assets', 'dist') + '/';
const FPS = 60;
// 无头环境没有浏览器字体栈，显式给一个带中文回退的字体列表。
const HEADLESS_FONT = '"Noto Sans CJK SC", "Noto Sans SC", "WenQuanYi Zen Hei", "Droid Sans Fallback", sans-serif';

const nodeLoaders = {
  fetchJson: async (url) => JSON.parse(readFileSync(url, 'utf8')),
  loadImage: async (url) => loadImage(url),
};

function parseArgs(argv) {
  const args = { at: '1.5', out: 'examples/tmp', seed: String(SEED), json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') args.json = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg === '--at') args.at = argv[++i];
    else if (arg === '--out') args.out = argv[++i];
    else if (arg === '--seed') args.seed = argv[++i];
    else {
      console.error('未知参数: ' + arg);
      args.help = true;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log('用法: node examples/mini/snapshot.mjs [--at 1.5] [--out examples/tmp] [--seed 7] [--json]');
  process.exit(0);
}

const times = String(args.at)
  .split(',')
  .map((value) => Number(value.trim()))
  .filter((value) => Number.isFinite(value) && value > 0);
if (times.length === 0) {
  console.error('--at 需要至少一个正数秒，例如 --at 1,3');
  process.exit(1);
}

const assets = await Assets.load(ASSETS, nodeLoaders);
const canvas = createCanvas(VIEW.width, VIEW.height);
const game = new Game({
  canvas,
  width: VIEW.width,
  height: VIEW.height,
  assets,
  seed: Number(args.seed) || SEED,
  dpr: 1,
  audio: false,
  font: HEADLESS_FONT,
  background: '#05070f',
});

const scene = new MiniScene(game);
// 固定推一个方向，让截图里主角在跑、粒子在动，而不是站着不动。
scene.touch = { active: true, vector: { x: 0.72, y: 0.34 } };
game.addScene('mini', () => scene);
game.setScene('mini');

const outDir = resolve(ROOT, args.out);
mkdirSync(outDir, { recursive: true });

const files = [];
let steps = 0;
for (const seconds of times) {
  const target = Math.round(seconds * FPS);
  while (steps < target) {
    game.step(1 / FPS);
    steps += 1;
  }
  game.render();
  const file = join(outDir, 'mini-' + seconds.toFixed(2).replace('.', '_') + 's.png');
  const png = canvas.toBuffer('image/png');
  writeFileSync(file, png);
  files.push(file);
  const summary = 'score=' + scene.score + ' hearts=' + scene.hearts + ' t=' + scene.time.toFixed(2) + 's';
  console.log('[snapshot] ' + file + '  (' + png.length + ' bytes, ' + summary + ')');
}

const summary = {
  ok: files.length === times.length,
  seed: Number(args.seed) || SEED,
  files,
  scene: { score: scene.score, hearts: scene.hearts, time: Number(scene.time.toFixed(3)), finished: scene.finished },
};
if (args.json) console.log(JSON.stringify(summary));
else console.log('[snapshot] 完成：' + files.length + ' 张。用 read_image 查看，或浏览器/图片查看器打开。');

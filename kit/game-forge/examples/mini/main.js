// GameForge 迷你示例的浏览器入口。
// 只做三件事：加载资产、创建 Game、把 Canvas 交给 RAF 主循环。
// 场景逻辑在 scene.js，Node 无头截图（snapshot.mjs）复用同一份代码。
import { Game, Assets, TouchStick } from 'gameforge';
import { MiniScene, VIEW, SEED } from './scene.js';

const canvas = document.getElementById('game');
const errorBox = document.getElementById('error');

function fail(error) {
  console.error(error);
  errorBox.style.display = 'block';
  errorBox.textContent = '加载失败：' + (error && error.message ? error.message : error) +
    '\n请用 `npm run serve` 起服务后访问 http://127.0.0.1:5174/examples/mini/' +
    '\n（file:// 打不开 ES Module，也加载不到 assets）';
}

async function boot() {
  // 资产基准目录：/assets/dist/，浏览器里 Assets 默认用 fetch + Image 加载。
  const base = new URL('../../assets/dist/', import.meta.url);
  const assets = await Assets.load(String(base));

  const game = new Game({
    canvas,
    width: VIEW.width,
    height: VIEW.height,
    assets,
    seed: SEED,
    background: '#05070f',
  });

  // 一根虚拟摇杆覆盖整个画布：按下处生成，拖动控制方向，抬起归零。
  const stick = new TouchStick(canvas, VIEW.width, VIEW.height, { radius: 72, deadzone: 6 });
  game.addScene('mini', (g) => {
    const scene = new MiniScene(g);
    scene.touch = stick;
    return scene;
  });
  game.setScene('mini');

  // 手机浏览器要求首次手势后才能出声。
  game.audio.attachUnlock(canvas);
  game.startLoop();

  // 只缩放 CSS 尺寸，逻辑分辨率恒为 360x640：截图、坐标、平衡都不受设备影响。
  const fit = () => {
    const scale = Math.min((window.innerWidth - 24) / VIEW.width, (window.innerHeight - 44) / VIEW.height, 1.6);
    canvas.style.width = Math.round(VIEW.width * scale) + 'px';
    canvas.style.height = Math.round(VIEW.height * scale) + 'px';
  };
  window.addEventListener('resize', fit);
  fit();

  // 调试句柄：控制台里可以直接看 game.scene、改数值。
  window.game = game;
}

boot().catch(fail);

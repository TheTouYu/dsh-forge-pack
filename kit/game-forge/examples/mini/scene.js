// GameForge 迷你示例 · 完整一关的场景逻辑（约 300 行）。
// - 只 import 相对路径的引擎，浏览器和 Node 无头截图共用同一份代码；
// - 移动同时读键盘（WASD/方向键）和虚拟摇杆；
// - 粒子、飘字、震屏、音效、存档、HUD 都走公开 API（docs/CONTRACT.md）。
import {
  Scene,
  Particles,
  FloatText,
  UI,
  createRng,
  math,
  circleOverlap,
} from '../../engine/index.js';

export const VIEW = { width: 360, height: 640 };
export const WORLD = { width: 720, height: 960 };
export const SEED = 7;

const HERO_SPEED = 175;
const HERO_RADIUS = 10;
const GEM_RADIUS = 22;
const SLIME_RADIUS = 17;
const MAX_SLIMES = 9;
const MAX_GEMS = 16;
const LEVEL_TIME = 45;
const INVULN_TIME = 1.1;

const GEM_TYPES = [
  { key: 'gem_s', value: 10, color: '#5ee7ff', scale: 1 },
  { key: 'gem_m', value: 25, color: '#7df9a8', scale: 1 },
  { key: 'gem_l', value: 60, color: '#ffd166', scale: 1.2 },
];

export class MiniScene extends Scene {
  constructor(game) {
    super(game);
    this.rng = createRng((game.seed * 2654435761) >>> 0);
    this.fx = new Particles({ max: 480, rng: this.rng });
    this.float = new FloatText({ max: 32 });
    this.touch = null; // 浏览器入口注入 TouchStick；Node 里为 null
    this.decor = this._makeDecor();
    this.reset();
  }

  _makeDecor() {
    const stars = [];
    for (let i = 0; i < 110; i += 1) {
      stars.push({
        x: this.rng.range(0, WORLD.width),
        y: this.rng.range(0, WORLD.height),
        r: this.rng.range(0.5, 1.8),
        alpha: this.rng.range(0.12, 0.55),
        phase: this.rng.angle(),
      });
    }
    const props = [];
    for (let i = 0; i < 8; i += 1) {
      props.push({
        x: this.rng.range(40, WORLD.width - 40),
        y: this.rng.range(40, WORLD.height - 40),
        frame: 'prop_crystal_' + this.rng.int(0, 3),
        phase: this.rng.angle(),
      });
    }
    return { stars, props };
  }

  reset() {
    this.hero = { x: WORLD.width / 2, y: WORLD.height / 2, vx: 0, vy: 0, facing: 1, anim: 0, moving: false };
    this.gems = [];
    this.slimes = [];
    this.time = 0;
    this.score = 0;
    this.hearts = 3;
    this.invuln = 0;
    this.gemTimer = 0;
    this.slimeTimer = 1.4;
    this.finished = false;
    this.won = false;
    this.best = Math.max(0, Number(this.game.save.get('mini_best', 0)) || 0);

    this.fx.clear();
    this.float.items.forEach((item) => { item.active = false; });

    const camera = this.game.camera;
    camera.snap(this.hero.x, this.hero.y);
    camera.follow(this.hero, { lerp: 6 });

    for (let i = 0; i < 10; i += 1) {
      const angle = this.rng.angle();
      const radius = this.rng.range(60, 260);
      this._dropGem(
        math.clamp(this.hero.x + Math.cos(angle) * radius, 50, WORLD.width - 50),
        math.clamp(this.hero.y + Math.sin(angle) * radius * 0.8, 50, WORLD.height - 50),
        this._pickGemType()
      );
    }
    for (let i = 0; i < 3; i += 1) this._spawnSlime();
  }

  enter() {
    // 切回本场景时也可以在这里重置；v0.1 由构造/重开负责。
  }

  _pickGemType() {
    const roll = this.rng.next();
    if (roll < 0.62) return 0;
    if (roll < 0.9) return 1;
    return 2;
  }

  _dropGem(x, y, typeIndex) {
    this.gems.push({ x, y, type: typeIndex, phase: this.rng.angle(), bob: 0 });
  }

  _spawnSlime() {
    let x = 0;
    let y = 0;
    for (let attempt = 0; attempt < 16; attempt += 1) {
      x = this.rng.range(40, WORLD.width - 40);
      y = this.rng.range(40, WORLD.height - 40);
      if (Math.hypot(x - this.hero.x, y - this.hero.y) > 210) break;
    }
    this.slimes.push({
      x,
      y,
      phase: this.rng.angle(),
      speed: this.rng.range(26, 40) + this.time * 0.25,
      anim: this.rng.range(0, 2),
    });
  }

  _gainScore(value) {
    this.score += value;
    if (this.score > this.best) {
      this.best = this.score;
      this.game.save.set('mini_best', this.best);
    }
  }

  _hurt() {
    if (this.invuln > 0) return;
    this.hearts -= 1;
    this.invuln = INVULN_TIME;
    this.game.camera.shake(0.55);
    this.game.audio.play('hurt', { volume: 0.8 });
    this.fx.burst(this.hero.x, this.hero.y - 12, {
      count: 18, colors: ['#ff6b6b', '#ffd166', '#ff5ea8'], speed: [40, 150],
      life: [0.2, 0.5], size: [1.5, 3], gravity: 160, shape: 'spark',
    });
    this.float.add('-1', this.hero.x, this.hero.y - 26, { color: '#ff6b6b', size: 14 });
    if (this.hearts <= 0) this._finish(false);
  }

  _finish(won) {
    if (this.finished) return;
    this.finished = true;
    this.won = won;
    this.game.camera.follow(null);
    this.game.save.set('mini_best', this.best);
    this.game.audio.play(won ? 'levelup' : 'boss_roar', { volume: 0.5 });
    if (won) this.game.camera.shake(0.3);
  }

  _restart() {
    this.game.audio.play('ui_click');
    this.reset();
  }

  update(dt) {
    this.fx.update(dt);
    this.float.update(dt);

    const input = this.game.input;
    if (this.finished) {
      if (input.wasPressed('Space') || input.wasPressed('Enter') || input.pointer.justDown) this._restart();
      return;
    }

    this.time += dt;
    this.invuln = Math.max(0, this.invuln - dt);

    // 键盘和虚拟摇杆合并，长度归一到 1，斜向不会更快。
    const key = input.axis();
    const stick = this.touch && this.touch.active ? this.touch.vector : { x: 0, y: 0 };
    const dir = math.normalize(key.x + stick.x, key.y + stick.y);
    const moving = dir.len > 0.08;
    this.hero.moving = moving;
    this.hero.vx = dir.x * HERO_SPEED;
    this.hero.vy = dir.y * HERO_SPEED;
    if (dir.x !== 0) this.hero.facing = dir.x < 0 ? -1 : 1;
    this.hero.anim += dt * (moving ? 9 : 4.5);

    const maxX = WORLD.width - 20;
    const maxY = WORLD.height - 20;
    this.hero.x = math.clamp(this.hero.x + this.hero.vx * dt, 20, maxX);
    this.hero.y = math.clamp(this.hero.y + this.hero.vy * dt, 20, maxY);

    // 跑动时脚下扬尘：纯视觉，用场景 rng 保证录制可复现。
    if (moving && this.rng.chance(dt * 7)) {
      this.fx.burst(this.hero.x, this.hero.y - 1, {
        count: 1, colors: ['#3b4768', '#27304a'], speed: [6, 22], life: [0.2, 0.4],
        size: [1, 2], gravity: -10, shape: 'square', glow: false,
      });
    }

    // 拾取：从后往前删，避免 forEach 中改动数组。
    for (let i = this.gems.length - 1; i >= 0; i -= 1) {
      const gem = this.gems[i];
      if (!circleOverlap(this.hero.x, this.hero.y - 8, GEM_RADIUS, gem.x, gem.y, 8)) continue;
      const type = GEM_TYPES[gem.type];
      this._gainScore(type.value);
      this.game.audio.play('pickup', { volume: 0.7, rate: 1 + gem.type * 0.08 });
      this.game.camera.shake(0.06);
      this.fx.burst(gem.x, gem.y, {
        count: 10 + gem.type * 4, colors: [type.color, '#ffffff', '#9fb3d1'],
        speed: [50, 170], life: [0.18, 0.45], size: [1, 2.6], glow: true, shape: 'spark',
      });
      this.float.add('+' + type.value, gem.x, gem.y - 10, { color: type.color, size: 13 });
      this.gems.splice(i, 1);
    }

    for (const slime of this.slimes) {
      const angle = Math.atan2(this.hero.y - slime.y, this.hero.x - slime.x);
      const wobble = Math.sin(this.time * 3 + slime.phase) * 0.5;
      slime.x += Math.cos(angle + wobble * 0.3) * slime.speed * dt;
      slime.y += Math.sin(angle + wobble * 0.3) * slime.speed * dt;
      slime.anim += dt * 5;
      slime.x = math.clamp(slime.x, 28, WORLD.width - 28);
      slime.y = math.clamp(slime.y, 28, WORLD.height - 28);
      if (circleOverlap(this.hero.x, this.hero.y - 8, HERO_RADIUS, slime.x, slime.y - 6, SLIME_RADIUS)) {
        this._hurt();
      }
    }

    this.gemTimer -= dt;
    if (this.gemTimer <= 0 && this.gems.length < MAX_GEMS) {
      this.gemTimer = this.rng.range(1.6, 3.2);
      this._dropGem(
        this.hero.x + this.rng.range(-260, 260),
        this.hero.y + this.rng.range(-320, 320),
        this._pickGemType()
      );
    }

    this.slimeTimer -= dt;
    if (this.slimeTimer <= 0 && this.slimes.length < MAX_SLIMES) {
      this.slimeTimer = Math.max(1.2, 3.6 - this.time * 0.04);
      this._spawnSlime();
    }

    if (this.time >= LEVEL_TIME && !this.finished) this._finish(true);
  }

  draw(r) {
    this._drawBackground(r);
    r.camera(this.game.camera, (rr) => {
      this._drawWorld(rr);
      this.fx.draw(rr);
      this.float.draw(rr);
    });
    this._drawHud(r);
    if (this.finished) this._drawOverlay(r);
  }

  _drawBackground(r) {
    const bg = this.game.assets && this.game.assets.images ? this.game.assets.images.bg : null;
    if (!bg) {
      r.rect(0, 0, VIEW.width, VIEW.height, '#070b16');
      return;
    }
    // bg_nebula 尺寸恰好是 360x640：直接铺满视口（平铺会在接缝处露出随机星点）。
    // 深度感由 world 里的星点层提供，背景本身不做视差。
    r.ctx.drawImage(bg, 0, 0, VIEW.width, VIEW.height);
    r.rect(0, 0, VIEW.width, VIEW.height, '#05070f', 0.18);
  }

  _drawWorld(r) {
    // 世界边界外压成纯色，避免背景图让玩家误以为还能走出去。
    r.rect(-2000, -2000, WORLD.width + 4000, 2000, '#05070f');
    r.rect(-2000, WORLD.height, WORLD.width + 4000, 2000, '#05070f');
    r.rect(-2000, 0, 2000, WORLD.height, '#05070f');
    r.rect(WORLD.width, 0, 2000, WORLD.height, '#05070f');

    // 世界边界线，提示玩家走到头了。
    r.line(0, 0, WORLD.width, 0, '#2b3a55', 2);
    r.line(0, WORLD.height, WORLD.width, WORLD.height, '#2b3a55', 2);
    r.line(0, 0, 0, WORLD.height, '#2b3a55', 2);
    r.line(WORLD.width, 0, WORLD.width, WORLD.height, '#2b3a55', 2);

    for (const star of this.decor.stars) {
      const alpha = star.alpha * (0.6 + 0.4 * Math.sin(this.time * 2 + star.phase));
      r.circle(star.x, star.y, star.r, '#cfe3ff', alpha);
    }
    for (const prop of this.decor.props) {
      r.sprite(prop.frame, prop.x, prop.y, { alpha: 0.75, anchor: 'center' });
    }

    for (const gem of this.gems) {
      const bob = Math.sin(this.time * 3 + gem.phase) * 2;
      const type = GEM_TYPES[gem.type];
      r.circle(gem.x, gem.y + bob, 9, type.color, 0.16);
      r.circle(gem.x, gem.y + bob, 4.5, type.color, 0.22);
      r.sprite(type.key, gem.x, gem.y + bob, { scale: type.scale, anchor: 'center' });
    }

    for (const slime of this.slimes) {
      const frame = 'slime_' + (Math.floor(slime.anim) % 2);
      r.sprite(frame, slime.x, slime.y + 2, { flip: this.hero.x < slime.x });
    }

    const blink = this.invuln > 0 && Math.floor(this.invuln * 14) % 2 === 0 ? 0.35 : 1;
    const runFrame = 'hero_run_' + (Math.floor(this.hero.anim) % 4);
    const idleFrame = 'hero_idle_' + (Math.floor(this.hero.anim) % 2);
    r.sprite(this.hero.moving ? runFrame : idleFrame, this.hero.x, this.hero.y, {
      flip: this.hero.facing < 0,
      alpha: blink,
    });
  }

  _drawHud(r) {
    UI.panel(r, 8, 8, 140, 52, { fill: 'rgba(16, 26, 46, 0.9)', stroke: '#2b3a55', radius: 10 });
    UI.icon(r, 'icon_kill', 22, 24, 13);
    r.text(String(this.score), 36, 29, { size: 14, weight: '700', color: '#e8f0ff' });
    UI.icon(r, 'icon_time', 22, 44, 13);
    r.text(math.formatTime(this.time) + ' / ' + math.formatTime(LEVEL_TIME), 36, 49, { size: 12, color: '#9fb3d1' });
    UI.bar(r, 8, 64, 140, 4, Math.min(1, this.time / LEVEL_TIME), { fill: '#5ee7ff', bg: '#1a2338', radius: 2 });

    for (let i = 0; i < 3; i += 1) {
      r.sprite('heart', VIEW.width - 20 - i * 22, 24, {
        scale: 0.8,
        anchor: 'center',
        alpha: i < this.hearts ? 1 : 0.2,
      });
    }

    if (this.time < 6) {
      const alpha = Math.min(1, (6 - this.time) / 2) * 0.9;
      UI.panel(r, 50, VIEW.height - 76, VIEW.width - 100, 30, {
        fill: 'rgba(16, 26, 46, 0.82)', stroke: '#2b3a55', radius: 15, alpha,
      });
      r.text('拖动屏幕移动', VIEW.width / 2, VIEW.height - 57, {
        size: 12, align: 'center', color: '#cfe3ff', alpha,
      });
    }
  }

  _drawOverlay(r) {
    r.rect(0, 0, VIEW.width, VIEW.height, '#05070f', 0.62);
    const x = 42;
    const y = VIEW.height / 2 - 110;
    const w = VIEW.width - 84;
    const h = 220;
    UI.panel(r, x, y, w, h, { fill: 'rgba(16, 26, 46, 0.97)', stroke: this.won ? '#7df9a8' : '#ff6b6b', lineWidth: 2, radius: 16 });
    r.text(this.won ? '过关！' : '本轮结束', VIEW.width / 2, y + 46, {
      size: 24, weight: '700', align: 'center', color: this.won ? '#7df9a8' : '#ff9f9f', shadow: true,
    });
    r.text('得分  ' + this.score, VIEW.width / 2, y + 92, { size: 16, align: 'center', color: '#e8f0ff' });
    r.text('最高  ' + this.best, VIEW.width / 2, y + 118, { size: 13, align: 'center', color: '#9fb3d1' });
    const pulse = 0.6 + 0.4 * Math.sin(this.time * 4);
    r.text('空格 / 点击  再来一局', VIEW.width / 2, y + 172, {
      size: 13, align: 'center', color: '#5ee7ff', alpha: pulse,
    });
  }
}

export function createScene(game) {
  return new MiniScene(game);
}

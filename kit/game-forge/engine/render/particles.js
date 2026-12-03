const TAU = Math.PI * 2;

function parseColor(color) {
  if (typeof color !== 'string') return [255, 255, 255];
  const value = color.trim();
  if (value.charAt(0) === '#') {
    if (value.length === 4) {
      return [
        parseInt(value.charAt(1) + value.charAt(1), 16),
        parseInt(value.charAt(2) + value.charAt(2), 16),
        parseInt(value.charAt(3) + value.charAt(3), 16),
      ];
    }
    if (value.length === 7) {
      return [
        parseInt(value.slice(1, 3), 16),
        parseInt(value.slice(3, 5), 16),
        parseInt(value.slice(5, 7), 16),
      ];
    }
  }
  const match = value.match(/rgba?\(([^)]+)\)/);
  if (match) {
    const parts = match[1].split(',').map((part) => parseFloat(part));
    if (parts.length >= 3 && parts.every((part) => Number.isFinite(part))) {
      return [Math.max(0, Math.min(255, parts[0])), Math.max(0, Math.min(255, parts[1])), Math.max(0, Math.min(255, parts[2]))];
    }
  }
  return [255, 255, 255];
}

function formatColor(rgb) {
  return 'rgb(' + Math.round(rgb[0]) + ',' + Math.round(rgb[1]) + ',' + Math.round(rgb[2]) + ')';
}

function sampleColor(stops, t) {
  if (!stops || stops.length === 0) return [255, 255, 255];
  if (stops.length === 1) return parseColor(stops[0]);
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.floor(scaled));
  const fraction = scaled - index;
  const a = parseColor(stops[index]);
  const b = parseColor(stops[index + 1]);
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction, a[2] + (b[2] - a[2]) * fraction];
}

function num(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Particles — 对象池粒子系统。
 *
 * v0.1 API 完全保留：burst / update / draw / clear / items / max / rng。
 * v0.2 新增（全部可选）：
 *  - ring(x, y, opts)      环形爆发（粒子沿圆周向外）
 *  - trail(x, y, opts)     拖尾小爆发（默认短命、小尺寸、强阻尼）
 *  - addEmitter(opts) / removeEmitter(e) / clearEmitters()
 *                          持续发射器，rate 个/秒，duration 秒后自动停止；
 *                          e.follow(target) 跟随对象、e.x/e.y 可手动移动
 *  - burst/ring/trail/emitter 均支持：
 *      attractor: {x,y,strength=260,radius=220,swirl=0}  吸引力（对象可被修改，实时生效）
 *      colors + colorOverLife: true                      颜色随生命周期渐变（首->尾）
 *      sizeEnd: number                                   尺寸随生命周期从 size 变化到 sizeEnd
 *  - count getter 返回当前活跃粒子数
 */
export class Particles {
  constructor({ max = 600, rng = null } = {}) {
    this.max = Math.max(1, Math.floor(max));
    this.rng = rng;
    this.items = [];
    this.emitters = [];
    this.cursor = 0;
    for (let i = 0; i < this.max; i += 1) {
      this.items.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 1,
        size: 2,
        sizeEnd: null,
        color: '#ffffff',
        colorStops: null,
        attractor: null,
        gravity: 0,
        drag: 0,
        shape: 'circle',
        alpha: 1,
        glow: true,
      });
    }
  }

  get count() {
    let total = 0;
    for (const particle of this.items) if (particle.active) total += 1;
    return total;
  }

  _random() {
    return this.rng ? this.rng.next() : Math.random();
  }

  _alloc() {
    for (let i = 0; i < this.max; i += 1) {
      const index = (this.cursor + i) % this.max;
      if (!this.items[index].active) {
        this.cursor = (index + 1) % this.max;
        return this.items[index];
      }
    }
    const item = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    return item;
  }

  _config(opts = {}) {
    return {
      colors: opts.colors && opts.colors.length ? opts.colors : [opts.color || '#ffffff'],
      speed: opts.speed || [30, 120],
      life: opts.life || [0.25, 0.6],
      size: opts.size || [1, 3],
      sizeEnd: opts.sizeEnd == null ? null : num(opts.sizeEnd, null),
      gravity: num(opts.gravity, 0),
      drag: num(opts.drag, 2),
      shape: opts.shape || 'circle',
      alpha: num(opts.alpha, 1),
      glow: opts.glow !== false,
      colorOverLife: !!(opts.colorOverLife || opts.colorMode === 'life'),
      attractor: opts.attractor || opts.attract || null,
      vx: num(opts.vx, 0),
      vy: num(opts.vy, 0),
    };
  }

  _spawnFrom(x, y, cfg, angle, velocity) {
    const particle = this._alloc();
    particle.active = true;
    particle.x = x;
    particle.y = y;
    particle.vx = Math.cos(angle) * velocity + cfg.vx;
    particle.vy = Math.sin(angle) * velocity + cfg.vy;
    particle.maxLife = cfg.life[0] + this._random() * (cfg.life[1] - cfg.life[0]);
    particle.life = particle.maxLife;
    particle.size = cfg.size[0] + this._random() * (cfg.size[1] - cfg.size[0]);
    particle.sizeEnd = cfg.sizeEnd;
    particle.colorStops = cfg.colorOverLife ? cfg.colors : null;
    if (particle.colorStops) {
      particle.color = formatColor(sampleColor(particle.colorStops, 0));
    } else {
      particle.color = cfg.colors[Math.floor(this._random() * cfg.colors.length)];
    }
    particle.attractor = cfg.attractor;
    particle.gravity = cfg.gravity;
    particle.drag = cfg.drag;
    particle.shape = cfg.shape;
    particle.alpha = cfg.alpha;
    particle.glow = cfg.glow;
  }

  burst(x, y, opts = {}) {
    const cfg = this._config(opts);
    const count = Math.max(0, Math.floor(num(opts.count, 8)));
    const spread = num(opts.spread, TAU);
    const baseAngle = num(opts.angle, 0);
    for (let i = 0; i < count; i += 1) {
      const angle = baseAngle - spread / 2 + this._random() * spread;
      const velocity = cfg.speed[0] + this._random() * (cfg.speed[1] - cfg.speed[0]);
      this._spawnFrom(x, y, cfg, angle, velocity);
    }
    return this;
  }

  /** 环形爆发：粒子均匀分布在圆周（radius 半径）沿半径向外发散。v0.2 新增。 */
  ring(x, y, opts = {}) {
    const cfg = this._config(Object.assign({ speed: [60, 60], life: [0.35, 0.55] }, opts));
    const count = Math.max(0, Math.floor(num(opts.count, 16)));
    const spread = num(opts.spread, TAU);
    const baseAngle = num(opts.angle, 0);
    const radius = Math.max(0, num(opts.radius, 0));
    for (let i = 0; i < count; i += 1) {
      const t = count <= 1 ? 0 : i / count;
      const angle = baseAngle + t * spread;
      const velocity = cfg.speed[0] + this._random() * (cfg.speed[1] - cfg.speed[0]);
      this._spawnFrom(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius, cfg, angle, velocity);
    }
    return this;
  }

  /** 拖尾：默认短命、小尺寸、强阻尼的少量粒子。v0.2 新增。 */
  trail(x, y, opts = {}) {
    const cfg = this._config(
      Object.assign({ speed: [4, 18], life: [0.15, 0.35], size: [1, 2.5], drag: 3, glow: true }, opts)
    );
    const count = Math.max(0, Math.floor(num(opts.count, 2)));
    for (let i = 0; i < count; i += 1) {
      const angle = this._random() * TAU;
      const velocity = cfg.speed[0] + this._random() * (cfg.speed[1] - cfg.speed[0]);
      this._spawnFrom(x, y, cfg, angle, velocity);
    }
    return this;
  }

  /** emit 是 burst 的别名（游戏侧语义更直观）。v0.2 新增。 */
  emit(x, y, opts = {}) {
    return this.burst(x, y, opts);
  }

  /**
   * 持续发射器。opts 与 burst 相同，另加：
   *   rate: 个/秒（默认 20），duration: 发射持续秒数（默认 Infinity），
   *   radius: 在半径内随机生成位置（默认 0）
   * 返回 emitter：{x,y,active,elapsed,cfg,stop(),follow(target)}。
   */
  addEmitter(opts = {}) {
    const emitter = {
      x: num(opts.x, 0),
      y: num(opts.y, 0),
      rate: Math.max(0, num(opts.rate, 20)),
      duration: opts.duration == null ? Infinity : Math.max(0, num(opts.duration, Infinity)),
      radius: Math.max(0, num(opts.radius, 0)),
      cfg: this._config(opts),
      elapsed: 0,
      acc: 0,
      active: true,
      target: null,
    };
    emitter.stop = () => {
      emitter.active = false;
      return emitter;
    };
    emitter.follow = (target) => {
      emitter.target = target || null;
      return emitter;
    };
    this.emitters.push(emitter);
    return emitter;
  }

  removeEmitter(emitter) {
    const index = this.emitters.indexOf(emitter);
    if (index >= 0) this.emitters.splice(index, 1);
    if (emitter) emitter.active = false;
    return this;
  }

  clearEmitters() {
    for (const emitter of this.emitters) emitter.active = false;
    this.emitters.length = 0;
    return this;
  }

  _updateEmitters(delta) {
    for (let i = this.emitters.length - 1; i >= 0; i -= 1) {
      const emitter = this.emitters[i];
      if (!emitter.active) {
        this.emitters.splice(i, 1);
        continue;
      }
      if (emitter.target && Number.isFinite(emitter.target.x) && Number.isFinite(emitter.target.y)) {
        emitter.x = emitter.target.x;
        emitter.y = emitter.target.y;
      }
      emitter.elapsed += delta;
      if (emitter.elapsed > emitter.duration) {
        emitter.active = false;
        this.emitters.splice(i, 1);
        continue;
      }
      emitter.acc += emitter.rate * delta;
      let spawnCount = Math.floor(emitter.acc);
      if (spawnCount > this.max) spawnCount = this.max;
      emitter.acc -= spawnCount;
      const cfg = emitter.cfg;
      for (let n = 0; n < spawnCount; n += 1) {
        const positionAngle = this._random() * TAU;
        const distance = emitter.radius > 0 ? emitter.radius * Math.sqrt(this._random()) : 0;
        const angle = this._random() * TAU;
        const velocity = cfg.speed[0] + this._random() * (cfg.speed[1] - cfg.speed[0]);
        this._spawnFrom(emitter.x + Math.cos(positionAngle) * distance, emitter.y + Math.sin(positionAngle) * distance, cfg, angle, velocity);
      }
    }
  }

  update(dt) {
    const delta = Math.max(0, num(dt, 0));
    if (delta === 0) return;
    this._updateEmitters(delta);
    for (const particle of this.items) {
      if (!particle.active) continue;
      particle.life -= delta;
      if (particle.life <= 0) {
        particle.active = false;
        continue;
      }
      const attractor = particle.attractor;
      if (attractor) {
        const ax = num(attractor.x, 0);
        const ay = num(attractor.y, 0);
        const dx = ax - particle.x;
        const dy = ay - particle.y;
        const distanceSq = dx * dx + dy * dy;
        const radius = Math.max(1, num(attractor.radius, 220));
        if (distanceSq > 0.0001 && distanceSq < radius * radius) {
          const distance = Math.sqrt(distanceSq);
          const strength = num(attractor.strength, 260);
          const pull = strength * (1 - Math.min(1, distance / radius));
          const nx = dx / distance;
          const ny = dy / distance;
          particle.vx += nx * pull * delta;
          particle.vy += ny * pull * delta;
          const swirl = num(attractor.swirl, 0);
          if (swirl) {
            particle.vx += -ny * swirl * delta;
            particle.vy += nx * swirl * delta;
          }
        }
      }
      const drag = Math.exp(-particle.drag * delta);
      particle.vx *= drag;
      particle.vy = particle.vy * drag + particle.gravity * delta;
      particle.x += particle.vx * delta;
      particle.y += particle.vy * delta;
      if (particle.colorStops) {
        const progress = 1 - particle.life / particle.maxLife;
        particle.color = formatColor(sampleColor(particle.colorStops, progress));
      }
    }
  }

  draw(r) {
    const ctx = r && r.ctx;
    if (!ctx) return;
    ctx.save();
    for (const particle of this.items) {
      if (!particle.active) continue;
      const t = Math.max(0, Math.min(1, particle.life / particle.maxLife));
      const alpha = Math.max(0, Math.min(1, t * particle.alpha));
      if (particle.glow) ctx.globalCompositeOperation = 'lighter';
      else ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = alpha;
      ctx.fillStyle = particle.color;
      const size =
        particle.sizeEnd == null
          ? particle.size * (0.5 + t * 0.5)
          : particle.sizeEnd + (particle.size - particle.sizeEnd) * t;
      if (particle.shape === 'square') {
        ctx.fillRect(Math.round(particle.x - size / 2), Math.round(particle.y - size / 2), Math.max(1, Math.round(size)), Math.max(1, Math.round(size)));
      } else if (particle.shape === 'spark') {
        ctx.beginPath();
        ctx.moveTo(particle.x, particle.y - size * 1.6);
        ctx.lineTo(particle.x + size * 0.6, particle.y);
        ctx.lineTo(particle.x, particle.y + size * 1.6);
        ctx.lineTo(particle.x - size * 0.6, particle.y);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(particle.x, particle.y, Math.max(0.4, size), 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  clear() {
    for (const particle of this.items) particle.active = false;
    this.clearEmitters();
  }
}

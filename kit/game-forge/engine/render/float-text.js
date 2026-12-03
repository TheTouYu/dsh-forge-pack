export class FloatText {
  constructor({ max = 64 } = {}) {
    this.max = Math.max(1, max);
    this.items = [];
    for (let i = 0; i < this.max; i += 1) {
      this.items.push({ active: false, text: '', x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, color: '#fff', size: 12, shadow: true });
    }
    this.cursor = 0;
  }

  add(text, x, y, opts = {}) {
    const item = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    item.active = true;
    item.text = String(text);
    item.x = x;
    item.y = y;
    item.vx = opts.vx == null ? 0 : opts.vx;
    item.vy = opts.vy == null ? -40 : opts.vy;
    item.maxLife = opts.life == null ? 0.8 : opts.life;
    item.life = item.maxLife;
    item.color = opts.color || '#fff';
    item.size = opts.size == null ? 12 : opts.size;
    item.shadow = opts.shadow !== false;
  }

  update(dt) {
    for (const item of this.items) {
      if (!item.active) continue;
      item.life -= dt;
      if (item.life <= 0) {
        item.active = false;
        continue;
      }
      item.x += item.vx * dt;
      item.y += item.vy * dt;
      item.vy *= Math.exp(-2 * dt);
    }
  }

  draw(r) {
    for (const item of this.items) {
      if (!item.active) continue;
      const t = item.life / item.maxLife;
      const alpha = Math.max(0, Math.min(1, t * 1.4));
      r.text(item.text, Math.round(item.x), Math.round(item.y), {
        size: item.size,
        color: item.color,
        align: 'center',
        alpha,
        shadow: item.shadow ? 'rgba(0,0,0,0.8)' : null,
      });
    }
  }
}

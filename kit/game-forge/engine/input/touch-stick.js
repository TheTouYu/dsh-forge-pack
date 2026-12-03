function num(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function rectOf(rect) {
  if (!rect) return null;
  const w = rect.w == null ? rect.width : rect.w;
  const h = rect.h == null ? rect.height : rect.h;
  if (!Number.isFinite(rect.x) || !Number.isFinite(rect.y) || !Number.isFinite(w) || !Number.isFinite(h)) return null;
  return { x: rect.x, y: rect.y, w, h };
}

/**
 * TouchStick — 触摸摇杆。
 *
 * v0.1 API 保留：vector/magnitude/active/origin/current/setVector/attach/detach，
 * 构造参数 (canvas, width, height, {radius, deadzone})。
 *
 * v0.2 新增可选构造项：
 *   zone: {x,y,w,h}   只有在此逻辑矩形内按下才激活摇杆（如屏幕下半区）；
 *   zones: [...]      额外禁区（HUD 按钮区），落在其中不激活摇杆；
 *   input: Input 实例 自动使用 input.uiZones 作为禁区，避免 UI 点击双激活。
 * 新增方法：setZone(zone) / setZones(zones) / setDeadzone(px) / reset()；
 * 新增读取：stick.zone / stick.zones。
 */
export class TouchStick {
  constructor(canvas = null, width = 360, height = 640, opts = {}) {
    this.width = width;
    this.height = height;
    this.radius = opts.radius == null ? 64 : opts.radius;
    this.deadzone = opts.deadzone == null ? 6 : opts.deadzone;
    this.vector = { x: 0, y: 0 };
    this.magnitude = 0;
    this.active = false;
    this.origin = { x: width / 2, y: height * 0.8 };
    this.current = { x: this.origin.x, y: this.origin.y };
    /** 仅允许在 zone 内按下；null = 整个 canvas。 */
    this.zone = rectOf(opts.zone);
    /** 禁区列表（HUD 按钮等），落在其中不激活。 */
    this.zones = [];
    if (Array.isArray(opts.zones)) {
      for (const zone of opts.zones) {
        const rect = rectOf(zone);
        if (rect) this.zones.push(rect);
      }
    }
    /** 传入 Input 后自动读取 input.uiZones 作为禁区。 */
    this.input = opts.input || null;
    this._bound = null;
    this._pointerId = null;
    if (canvas) this.attach(canvas);
  }

  setZone(zone) {
    this.zone = rectOf(zone);
    return this;
  }

  setZones(zones) {
    this.zones = [];
    if (Array.isArray(zones)) {
      for (const zone of zones) {
        const rect = rectOf(zone);
        if (rect) this.zones.push(rect);
      }
    }
    return this;
  }

  setDeadzone(pixels = 6) {
    this.deadzone = Math.max(0, num(pixels, 6));
    return this;
  }

  reset() {
    this.active = false;
    this._pointerId = null;
    this.vector.x = 0;
    this.vector.y = 0;
    this.magnitude = 0;
    return this;
  }

  /** 该点是否被 HUD/zone 挡住（不应激活摇杆）。 */
  _blocked(point) {
    if (this.zone && !(point.x >= this.zone.x && point.x <= this.zone.x + this.zone.w && point.y >= this.zone.y && point.y <= this.zone.y + this.zone.h)) {
      return true;
    }
    for (const zone of this.zones) {
      if (point.x >= zone.x && point.x <= zone.x + zone.w && point.y >= zone.y && point.y <= zone.y + zone.h) return true;
    }
    if (this.input && typeof this.input.isInUIZone === 'function' && this.input.isInUIZone(point.x, point.y)) return true;
    return false;
  }

  attach(canvas) {
    if (!canvas || typeof canvas.addEventListener !== 'function') return this;
    if (this._bound) this.detach();
    const toLogical = (event) => {
      const rect = canvas.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return null;
      return {
        x: ((event.clientX - rect.left) * this.width) / rect.width,
        y: ((event.clientY - rect.top) * this.height) / rect.height,
      };
    };
    const start = (event) => {
      if (this.active) return;
      const point = toLogical(event);
      if (!point) return;
      if (this._blocked(point)) return;
      this.active = true;
      this._pointerId = event.pointerId;
      this.origin.x = point.x;
      this.origin.y = point.y;
      this.current.x = point.x;
      this.current.y = point.y;
      this._updateVector();
      try {
        if (typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(event.pointerId);
      } catch (err) {}
      if (event.cancelable) event.preventDefault();
    };
    const move = (event) => {
      if (!this.active) return;
      if (this._pointerId != null && event.pointerId !== this._pointerId) return;
      const point = toLogical(event);
      if (!point) return;
      this.current.x = point.x;
      this.current.y = point.y;
      this._updateVector();
    };
    const end = (event) => {
      if (!this.active) return;
      if (this._pointerId != null && event.pointerId !== this._pointerId) return;
      this.reset();
    };
    canvas.addEventListener('pointerdown', start, { passive: false });
    canvas.addEventListener('pointermove', move, { passive: true });
    canvas.addEventListener('pointerup', end, { passive: false });
    canvas.addEventListener('pointercancel', end, { passive: false });
    this._bound = { canvas, start, move, end };
    return this;
  }

  detach() {
    if (!this._bound) return this;
    const bound = this._bound;
    bound.canvas.removeEventListener('pointerdown', bound.start);
    bound.canvas.removeEventListener('pointermove', bound.move);
    bound.canvas.removeEventListener('pointerup', bound.end);
    bound.canvas.removeEventListener('pointercancel', bound.end);
    this._bound = null;
    this.reset();
    return this;
  }

  _updateVector() {
    const dx = this.current.x - this.origin.x;
    const dy = this.current.y - this.origin.y;
    const distance = Math.hypot(dx, dy);
    if (distance < this.deadzone) {
      this.vector.x = 0;
      this.vector.y = 0;
      this.magnitude = 0;
      return;
    }
    const scale = Math.min(1, distance / this.radius) / distance;
    this.vector.x = dx * scale;
    this.vector.y = dy * scale;
    this.magnitude = Math.min(1, distance / this.radius);
  }

  setVector(x, y, active = true) {
    if (!active) {
      this.reset();
      return this;
    }
    let vx = num(x, 0);
    let vy = num(y, 0);
    const length = Math.hypot(vx, vy);
    if (length > 1) {
      vx /= length;
      vy /= length;
    }
    this.active = true;
    this.vector.x = vx;
    this.vector.y = vy;
    this.magnitude = Math.min(1, length);
    this.origin.x = this.width / 2;
    this.origin.y = this.height * 0.8;
    this.current.x = this.origin.x + vx * this.radius;
    this.current.y = this.origin.y + vy * this.radius;
    return this;
  }
}

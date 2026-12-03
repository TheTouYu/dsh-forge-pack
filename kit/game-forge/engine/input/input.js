const LEFT = ['KeyA', 'ArrowLeft'];
const RIGHT = ['KeyD', 'ArrowRight'];
const UP = ['KeyW', 'ArrowUp'];
const DOWN = ['KeyS', 'ArrowDown'];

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
 * Input — 键盘/指针输入聚合，浏览器自动 attach，Node 无副作用。
 *
 * v0.1 属性/方法全部保留（isDown/wasPressed/wasReleased/axis/virtualAxis/
 * pointer/press/release/setPointer/endFrame）。
 *
 * v0.2 新增：
 *  - input.consumeTap(rect?)  取走本帧一次点击（可限定矩形），无则 null；
 *  - input.peekTap(rect?)     查询但不消费；
 *  - input.clearTaps()        清空待处理点击；
 *  - input.consumePress(code) 消费式 wasPressed；
 *  - input.addUIZone({x,y,w,h,name?}) / removeUIZone(zone) / clearUIZones()
 *    / input.isInUIZone(x,y)：注册 HUD 交互区。TouchStick 传入 input 后
 *    会自动忽略 UI 区上的按下，避免“点按钮同时拖摇杆”的双激活。
 *  - input.taps 为本帧新增点击列表 [{x,y}]（endFrame 清理）。
 */
export class Input {
  constructor(canvas = null, width = 360, height = 640) {
    this.canvas = canvas;
    this.width = width;
    this.height = height;
    this.keys = new Set();
    this.pressed = new Set();
    this.released = new Set();
    this.virtualAxis = { x: 0, y: 0 };
    this.pointer = { x: 0, y: 0, down: false, justDown: false, justUp: false };
    /** 本帧内的点击位置（逻辑坐标），endFrame 清空。 */
    this.taps = [];
    /** HUD 交互区列表，用于避免摇杆与按钮双激活。 */
    this.uiZones = [];
    this._bound = null;
    if (canvas) this.attach(canvas);
  }

  attach(canvas) {
    this.canvas = canvas || this.canvas;
    if (!this.canvas || typeof window === 'undefined' || this._bound) return this;
    const canvasEl = this.canvas;
    const onKeyDown = (event) => {
      if (event.repeat) return;
      this.keys.add(event.code);
      this.pressed.add(event.code);
    };
    const onKeyUp = (event) => {
      this.keys.delete(event.code);
      this.released.add(event.code);
    };
    const toLogical = (event) => {
      const rect = canvasEl.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return { x: this.pointer.x, y: this.pointer.y };
      return {
        x: ((event.clientX - rect.left) * this.width) / rect.width,
        y: ((event.clientY - rect.top) * this.height) / rect.height,
      };
    };
    const onPointerDown = (event) => {
      const point = toLogical(event);
      this.pointer.x = point.x;
      this.pointer.y = point.y;
      this.pointer.down = true;
      this.pointer.justDown = true;
      this.taps.push({ x: point.x, y: point.y });
      try {
        if (typeof canvasEl.setPointerCapture === 'function') canvasEl.setPointerCapture(event.pointerId);
      } catch (err) {}
      if (event.cancelable) event.preventDefault();
    };
    const onPointerMove = (event) => {
      const point = toLogical(event);
      this.pointer.x = point.x;
      this.pointer.y = point.y;
    };
    const onPointerUp = (event) => {
      const point = toLogical(event);
      this.pointer.x = point.x;
      this.pointer.y = point.y;
      this.pointer.down = false;
      this.pointer.justUp = true;
      if (event.cancelable) event.preventDefault();
    };
    const onBlur = () => {
      this.keys.clear();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    canvasEl.addEventListener('pointerdown', onPointerDown, { passive: false });
    canvasEl.addEventListener('pointermove', onPointerMove, { passive: true });
    canvasEl.addEventListener('pointerup', onPointerUp, { passive: false });
    canvasEl.addEventListener('pointercancel', onPointerUp, { passive: false });
    this._bound = { canvasEl, onKeyDown, onKeyUp, onBlur, onPointerDown, onPointerMove, onPointerUp };
    return this;
  }

  detach() {
    if (!this._bound) return this;
    const bound = this._bound;
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', bound.onKeyDown);
      window.removeEventListener('keyup', bound.onKeyUp);
      window.removeEventListener('blur', bound.onBlur);
    }
    if (bound.canvasEl) {
      bound.canvasEl.removeEventListener('pointerdown', bound.onPointerDown);
      bound.canvasEl.removeEventListener('pointermove', bound.onPointerMove);
      bound.canvasEl.removeEventListener('pointerup', bound.onPointerUp);
      bound.canvasEl.removeEventListener('pointercancel', bound.onPointerUp);
    }
    this._bound = null;
    return this;
  }

  isDown(code) {
    return this.keys.has(code);
  }

  wasPressed(code) {
    return this.pressed.has(code);
  }

  wasReleased(code) {
    return this.released.has(code);
  }

  /** 消费式 wasPressed：读到一次后本帧不再重复触发。v0.2 新增。 */
  consumePress(code) {
    if (!this.pressed.has(code)) return false;
    this.pressed.delete(code);
    return true;
  }

  axis() {
    let x = 0;
    let y = 0;
    for (const code of LEFT) if (this.keys.has(code)) x -= 1;
    for (const code of RIGHT) if (this.keys.has(code)) x += 1;
    for (const code of UP) if (this.keys.has(code)) y -= 1;
    for (const code of DOWN) if (this.keys.has(code)) y += 1;
    x += this.virtualAxis.x;
    y += this.virtualAxis.y;
    const length = Math.hypot(x, y);
    if (length > 1) {
      x /= length;
      y /= length;
    }
    return { x, y };
  }

  setPointer(x, y, down) {
    const wasDown = this.pointer.down;
    this.pointer.x = x;
    this.pointer.y = y;
    this.pointer.down = !!down;
    if (this.pointer.down && !wasDown) {
      this.pointer.justDown = true;
      this.taps.push({ x, y });
    }
    if (!this.pointer.down && wasDown) this.pointer.justUp = true;
  }

  press(code) {
    this.keys.add(code);
    this.pressed.add(code);
  }

  release(code) {
    this.keys.delete(code);
    this.released.add(code);
  }

  /** 注册一个 HUD 交互矩形（逻辑坐标）。返回 zone 本身。v0.2 新增。 */
  addUIZone(zone) {
    const rect = rectOf(zone);
    if (!rect) return null;
    const entry = { x: rect.x, y: rect.y, w: rect.w, h: rect.h, name: zone.name || null };
    this.uiZones.push(entry);
    return entry;
  }

  removeUIZone(zone) {
    const index = this.uiZones.indexOf(zone);
    if (index >= 0) this.uiZones.splice(index, 1);
    return this;
  }

  clearUIZones() {
    this.uiZones.length = 0;
    return this;
  }

  isInUIZone(x, y) {
    const px = num(x, NaN);
    const py = num(y, NaN);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return false;
    for (const zone of this.uiZones) {
      if (px >= zone.x && px <= zone.x + zone.w && py >= zone.y && py <= zone.y + zone.h) return true;
    }
    return false;
  }

  /**
   * 取走本帧一次点击。传 rect（{x,y,w,h} 或 {x,y,width,height}）时只匹配
   * 落在矩形内的点击；返回 {x,y} 或 null。取走后不会再次触发。
   */
  consumeTap(rect = null) {
    if (this.taps.length === 0) return null;
    if (!rect) return this.taps.shift();
    const area = rectOf(rect);
    if (!area) return null;
    for (let i = 0; i < this.taps.length; i += 1) {
      const tap = this.taps[i];
      if (tap.x >= area.x && tap.x <= area.x + area.w && tap.y >= area.y && tap.y <= area.y + area.h) {
        this.taps.splice(i, 1);
        return tap;
      }
    }
    return null;
  }

  /** 查询本帧点击但不消费。参数同 consumeTap。v0.2 新增。 */
  peekTap(rect = null) {
    if (this.taps.length === 0) return null;
    if (!rect) return this.taps[0];
    const area = rectOf(rect);
    if (!area) return null;
    for (const tap of this.taps) {
      if (tap.x >= area.x && tap.x <= area.x + area.w && tap.y >= area.y && tap.y <= area.y + area.h) return tap;
    }
    return null;
  }

  clearTaps() {
    this.taps.length = 0;
    return this;
  }

  endFrame() {
    this.pressed.clear();
    this.released.clear();
    this.taps.length = 0;
    this.pointer.justDown = false;
    this.pointer.justUp = false;
  }
}

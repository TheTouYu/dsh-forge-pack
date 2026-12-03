import { roundRectPath } from './shapes.js';

const DEFAULT_FONT = "'CJK', 'Noto Sans CJK SC', 'PingFang SC', 'Microsoft YaHei', system-ui, -apple-system, sans-serif";

export class Renderer {
  constructor(canvas, width = 360, height = 640, dpr = 1) {
    this.canvas = canvas;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    this.assets = null;
    this.fontFamily = DEFAULT_FONT;
    this._applySize();
  }

  _applySize() {
    const ctx = this.ctx;
    if (!ctx || !this.canvas) return;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
  }

  resize(width, height, dpr = this.dpr) {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this._applySize();
  }

  begin(clearColor) {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (clearColor) {
      ctx.fillStyle = clearColor;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
  }

  end() {}

  camera(camera, fn) {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.save();
    camera.apply(ctx);
    fn(this);
    ctx.restore();
  }

  save() {
    if (this.ctx) this.ctx.save();
  }

  restore() {
    if (this.ctx) this.ctx.restore();
  }

  translate(x, y) {
    if (this.ctx) this.ctx.translate(x, y);
  }

  rotate(angle) {
    if (this.ctx) this.ctx.rotate(angle);
  }

  scale(sx, sy) {
    if (this.ctx) this.ctx.scale(sx, sy);
  }

  rect(x, y, w, h, color, alpha = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  roundRect(x, y, w, h, radius, color, alpha = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    roundRectPath(ctx, x, y, w, h, radius);
    ctx.fill();
    ctx.restore();
  }

  circle(x, y, radius, color, alpha = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0, radius), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  line(x1, y1, x2, y2, color, width = 1, alpha = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  text(str, x, y, opts = {}) {
    const ctx = this.ctx;
    if (!ctx) return 0;
    const size = opts.size == null ? 14 : opts.size;
    const weight = opts.weight ? opts.weight + ' ' : '';
    const font = opts.font || this.fontFamily;
    ctx.save();
    ctx.globalAlpha = opts.alpha == null ? 1 : opts.alpha;
    ctx.font = weight + size + 'px ' + font;
    ctx.fillStyle = opts.color || '#e8f0ff';
    ctx.textAlign = opts.align || 'left';
    ctx.textBaseline = opts.baseline || 'alphabetic';
    if (opts.shadow) {
      ctx.shadowColor = opts.shadow === true ? 'rgba(0,0,0,0.65)' : opts.shadow;
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 1;
    }
    ctx.fillText(String(str), x, y, opts.maxWidth || undefined);
    const width = ctx.measureText(String(str)).width;
    ctx.restore();
    return width;
  }

  measure(str, size = 14, weight = '') {
    const ctx = this.ctx;
    if (!ctx) return 0;
    ctx.save();
    ctx.font = (weight ? weight + ' ' : '') + size + 'px ' + this.fontFamily;
    const width = ctx.measureText(String(str)).width;
    ctx.restore();
    return width;
  }

  sprite(frameOrName, x, y, opts = {}) {
    const ctx = this.ctx;
    if (!ctx) return false;
    let frame = frameOrName;
    if (typeof frameOrName === 'string') {
      frame = this.assets ? this.assets.frame(frameOrName) : null;
    }
    if (!frame || !frame.img) return false;
    const scale = opts.scale == null ? 1 : opts.scale;
    const w = frame.w * scale;
    const h = frame.h * scale;
    let ox = frame.ox == null ? frame.w / 2 : frame.ox;
    let oy = frame.oy == null ? frame.h / 2 : frame.oy;
    if (opts.anchor === 'center') {
      ox = frame.w / 2;
      oy = frame.h / 2;
    } else if (opts.anchor === 'topLeft') {
      ox = 0;
      oy = 0;
    }
    ctx.save();
    ctx.globalAlpha = opts.alpha == null ? 1 : opts.alpha;
    ctx.translate(Math.round(x), Math.round(y));
    if (opts.angle) ctx.rotate(opts.angle);
    if (opts.flip) ctx.scale(-1, 1);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(frame.img, frame.x, frame.y, frame.w, frame.h, -ox * scale, -oy * scale, w, h);
    ctx.restore();
    return true;
  }

  spriteCentered(name, x, y, opts = {}) {
    return this.sprite(name, x, y, Object.assign({}, opts, { anchor: 'center' }));
  }

  /**
   * 直接画图片 / 图集帧。v0.2 新增。
   * x,y 默认是左上角，anchor='center' 居中、anchor='frame' 用帧锚点。
   * opts: {w,h,scale,alpha,angle,flip,smoothing,anchor}
   * 传图集帧名（字符串）时自动从 assets 解析；返回 true/false。
   */
  image(imgOrName, x, y, opts = {}) {
    const ctx = this.ctx;
    if (!ctx) return false;
    let img = imgOrName;
    let frame = null;
    if (typeof imgOrName === 'string') {
      if (!this.assets) return false;
      frame = this.assets.frame(imgOrName);
      if (frame) img = frame.img;
      else if (this.assets.images) img = this.assets.images[imgOrName];
    } else if (imgOrName && imgOrName.img && imgOrName.w != null && imgOrName.h != null) {
      frame = imgOrName;
      img = imgOrName.img;
    }
    if (!img || typeof ctx.drawImage !== 'function') return false;
    const naturalW = frame ? frame.w : img.width;
    const naturalH = frame ? frame.h : img.height;
    if (!(naturalW > 0) || !(naturalH > 0)) return false;
    const scale = opts.scale == null ? 1 : opts.scale;
    const dw = (opts.w == null ? naturalW : opts.w) * scale;
    const dh = (opts.h == null ? naturalH : opts.h) * scale;
    let ox = 0;
    let oy = 0;
    const anchor = opts.anchor || 'topLeft';
    if (anchor === 'center') {
      ox = dw / 2;
      oy = dh / 2;
    } else if (anchor === 'frame' && frame) {
      ox = (frame.ox == null ? naturalW / 2 : frame.ox) * scale;
      oy = (frame.oy == null ? naturalH / 2 : frame.oy) * scale;
    }
    const sx = frame ? frame.x : 0;
    const sy = frame ? frame.y : 0;
    ctx.save();
    ctx.globalAlpha = opts.alpha == null ? 1 : opts.alpha;
    ctx.translate(Math.round(x), Math.round(y));
    if (opts.angle) ctx.rotate(opts.angle);
    if (opts.flip) ctx.scale(-1, 1);
    ctx.imageSmoothingEnabled = !!opts.smoothing;
    ctx.drawImage(img, sx, sy, naturalW, naturalH, -ox, -oy, dw, dh);
    ctx.restore();
    return true;
  }

  /** 实心椭圆（rotation 为弧度）。v0.2 新增。 */
  ellipse(x, y, rx, ry = rx, color = '#fff', alpha = 1, rotation = 0) {
    const ctx = this.ctx;
    if (!ctx || typeof ctx.ellipse !== 'function') return false;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), rotation, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return true;
  }

  /**
   * 多边形。points 元素为 [x,y] 或 {x,y}。v0.2 新增。
   * opts: {closed=true, fill=true, stroke=null, lineWidth=1, join='round'}
   */
  polygon(points, color = '#fff', alpha = 1, opts = {}) {
    const ctx = this.ctx;
    if (!ctx || !points || points.length < 2) return false;
    const closed = opts.closed !== false;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    for (let i = 0; i < points.length; i += 1) {
      const point = points[i];
      const px = Array.isArray(point) ? point[0] : point && point.x;
      const py = Array.isArray(point) ? point[1] : point && point.y;
      if (!Number.isFinite(px) || !Number.isFinite(py)) {
        ctx.restore();
        return false;
      }
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    if (closed) ctx.closePath();
    if (opts.fill !== false && color && color !== 'none') {
      ctx.fillStyle = color;
      ctx.fill();
    }
    if (opts.stroke) {
      ctx.strokeStyle = opts.stroke;
      ctx.lineWidth = opts.lineWidth == null ? 1 : opts.lineWidth;
      ctx.lineJoin = opts.join || 'round';
      ctx.stroke();
    }
    ctx.restore();
    return true;
  }

  /** 描边 + 填充文字（带描边轮廓），参数同 text() 外加 stroke/lineWidth/fill。v0.2 新增。 */
  textStroke(str, x, y, opts = {}) {
    const ctx = this.ctx;
    if (!ctx) return 0;
    const size = opts.size == null ? 14 : opts.size;
    const weight = opts.weight ? opts.weight + ' ' : '';
    const font = opts.font || this.fontFamily;
    ctx.save();
    ctx.globalAlpha = opts.alpha == null ? 1 : opts.alpha;
    ctx.font = weight + size + 'px ' + font;
    ctx.textAlign = opts.align || 'left';
    ctx.textBaseline = opts.baseline || 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    if (opts.shadow) {
      ctx.shadowColor = opts.shadow === true ? 'rgba(0,0,0,0.65)' : opts.shadow;
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 1;
    }
    const text = String(str);
    if (opts.stroke !== 'none') {
      ctx.strokeStyle = opts.stroke || '#000000';
      ctx.lineWidth = opts.lineWidth == null ? Math.max(2, size / 7) : opts.lineWidth;
      ctx.strokeText(text, x, y, opts.maxWidth || undefined);
    }
    if (opts.fill !== false) {
      ctx.fillStyle = opts.color || '#e8f0ff';
      ctx.fillText(text, x, y, opts.maxWidth || undefined);
    }
    const width = ctx.measureText(text).width;
    ctx.restore();
    return width;
  }

  /**
   * 线性渐变对象（可直接当 color 传给 rect/roundRect 等）。v0.2 新增。
   * stops 支持 [[0,'#000'],[1,'#fff']] 或 {0:'#000',1:'#fff'}；无 ctx 返回 null。
   */
  linearGradient(x0, y0, x1, y1, stops) {
    const ctx = this.ctx;
    if (!ctx || typeof ctx.createLinearGradient !== 'function') return null;
    try {
      const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
      applyGradientStops(gradient, stops);
      return gradient;
    } catch (err) {
      return null;
    }
  }

  /** 径向渐变对象。v0.2 新增。 */
  radialGradient(x, y, r0, r1, stops) {
    const ctx = this.ctx;
    if (!ctx || typeof ctx.createRadialGradient !== 'function') return null;
    try {
      const gradient = ctx.createRadialGradient(x, y, Math.max(0, r0), x, y, Math.max(0, r1));
      applyGradientStops(gradient, stops);
      return gradient;
    } catch (err) {
      return null;
    }
  }

  /** 渐变矩形便捷方法；direction: 'vertical'(默认) | 'horizontal' | 'diagonal'。v0.2 新增。 */
  gradientRect(x, y, w, h, stops, opts = {}) {
    const direction = opts.direction || 'vertical';
    const gradient =
      direction === 'horizontal'
        ? this.linearGradient(x, y, x + w, y, stops)
        : direction === 'diagonal'
          ? this.linearGradient(x, y, x + w, y + h, stops)
          : this.linearGradient(x, y, x, y + h, stops);
    return this.rect(x, y, w, h, gradient || opts.fallback || '#000000', opts.alpha == null ? 1 : opts.alpha);
  }
}

function applyGradientStops(gradient, stops) {
  if (!gradient || !stops) return gradient;
  try {
    if (Array.isArray(stops)) {
      for (const stop of stops) {
        if (Array.isArray(stop)) {
          gradient.addColorStop(Math.max(0, Math.min(1, Number(stop[0]) || 0)), stop[1]);
        } else if (stop && typeof stop === 'object') {
          gradient.addColorStop(Math.max(0, Math.min(1, Number(stop.offset) || 0)), stop.color || '#ffffff');
        }
      }
    } else if (typeof stops === 'object') {
      for (const [offset, color] of Object.entries(stops)) {
        const value = Number(offset);
        if (Number.isFinite(value)) gradient.addColorStop(Math.max(0, Math.min(1, value)), color);
      }
    }
  } catch (err) {
    return gradient;
  }
  return gradient;
}

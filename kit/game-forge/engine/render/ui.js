import { roundRectPath } from './shapes.js';

function ctxOf(r) {
  return r && r.ctx ? r.ctx : null;
}

function num(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

export const UI = {
  panel(r, x, y, w, h, opts = {}) {
    const ctx = ctxOf(r);
    if (!ctx) return;
    const fill = opts.fill || '#101a2e';
    const stroke = opts.stroke || '#2b3a55';
    const radius = opts.radius == null ? 8 : opts.radius;
    ctx.save();
    ctx.globalAlpha = opts.alpha == null ? 1 : opts.alpha;
    if (fill !== 'none') {
      ctx.fillStyle = fill;
      roundRectPath(ctx, x, y, w, h, radius);
      ctx.fill();
    }
    if (opts.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
    }
    if (stroke && stroke !== 'none') {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = opts.lineWidth == null ? 1 : opts.lineWidth;
      roundRectPath(ctx, x, y, w, h, radius);
      ctx.stroke();
    }
    ctx.restore();
  },

  text(r, str, x, y, opts = {}) {
    return r.text(str, x, y, opts);
  },

  bar(r, x, y, w, h, value, opts = {}) {
    const ctx = ctxOf(r);
    if (!ctx) return;
    const clamped = Math.max(0, Math.min(1, value));
    const radius = opts.radius == null ? 3 : opts.radius;
    ctx.save();
    ctx.globalAlpha = opts.alpha == null ? 1 : opts.alpha;
    ctx.fillStyle = opts.bg || '#1a2338';
    roundRectPath(ctx, x, y, w, h, radius);
    ctx.fill();
    if (clamped > 0) {
      ctx.fillStyle = opts.fill || '#5ee7ff';
      roundRectPath(ctx, x, y, Math.max(h, w * clamped), h, radius);
      ctx.fill();
    }
    if (opts.stroke) {
      ctx.strokeStyle = opts.stroke;
      ctx.lineWidth = 1;
      roundRectPath(ctx, x, y, w, h, radius);
      ctx.stroke();
    }
    ctx.restore();
  },

  button(r, x, y, w, h, label, opts = {}) {
    UI.panel(r, x, y, w, h, {
      fill: opts.fill || '#1d3b6e',
      stroke: opts.disabled ? '#33415c' : opts.stroke || '#5ee7ff',
      lineWidth: 1,
      radius: opts.radius == null ? 10 : opts.radius,
      alpha: opts.alpha,
      shadow: true,
    });
    UI.text(r, label, x + w / 2, y + h / 2, {
      size: opts.size == null ? 16 : opts.size,
      color: opts.disabled ? '#7d8aa3' : opts.textColor || '#e8f0ff',
      align: 'center',
      baseline: 'middle',
      weight: opts.weight || '600',
      alpha: opts.alpha,
    });
  },

  icon(r, key, x, y, size, opts = {}) {
    const frame = r.assets ? r.assets.frame(key) : null;
    if (!frame) return false;
    const scale = size / Math.max(frame.w, frame.h);
    r.sprite(frame, x, y, Object.assign({}, opts, { scale, anchor: 'center' }));
    return true;
  },

  /**
   * 小胶囊标签（chip）。v0.2 新增。
   * opts: {size=11, color='#e8f0ff', fill='#1d3b6e', stroke='#5ee7ff',
   *        lineWidth=1, alpha=1, padX=7, padY=3, h, w, dot=null, dotSize=3,
   *        weight='600', radius=null(默认半高), icon=false}
   * 返回 {x,y,w,h} 便于点击热区。
   */
  chip(r, x, y, label, opts = {}) {
    const ctx = ctxOf(r);
    if (!ctx) return { x, y, w: 0, h: 0 };
    const size = opts.size == null ? 11 : opts.size;
    const padX = opts.padX == null ? 7 : opts.padX;
    const padY = opts.padY == null ? 3 : opts.padY;
    const weight = opts.weight == null ? '600' : opts.weight;
    const text = String(label);
    const textW = r.measure(text, size, weight);
    const w = opts.w == null ? textW + padX * 2 : opts.w;
    const h = opts.h == null ? size + padY * 2 : opts.h;
    const radius = opts.radius == null ? h / 2 : opts.radius;
    UI.panel(r, x, y, w, h, {
      fill: opts.fill || '#1d3b6e',
      stroke: opts.stroke || '#5ee7ff',
      lineWidth: opts.lineWidth == null ? 1 : opts.lineWidth,
      radius,
      alpha: opts.alpha == null ? 1 : opts.alpha,
      shadow: false,
    });
    let textX = x + w / 2;
    if (opts.dot) {
      const dotSize = opts.dotSize == null ? 3 : opts.dotSize;
      if (typeof r.circle === 'function') r.circle(x + padX + dotSize, y + h / 2, dotSize, opts.dot, opts.alpha == null ? 1 : opts.alpha);
      textX = x + (w + dotSize) / 2;
    }
    UI.text(r, text, textX, y + h / 2, {
      size,
      color: opts.color || '#e8f0ff',
      align: 'center',
      baseline: 'middle',
      weight,
      alpha: opts.alpha == null ? 1 : opts.alpha,
      maxWidth: w - padX * 2,
    });
    return { x, y, w, h };
  },

  /**
   * 扩散脉冲环（用于拾取/受击/引导点击）。v0.2 新增。
   * progress 0..1：环从 from*radius 扩到 radius，透明度 1 -> 0。
   * opts: {progress=0, color='#5ee7ff', lineWidth=2, alpha=1, fill=false, from=0.4}
   * 返回当前环半径。
   */
  pulse(r, x, y, radius, opts = {}) {
    const ctx = ctxOf(r);
    if (!ctx) return 0;
    const progress = Math.max(0, Math.min(1, num(opts.progress, 0)));
    const from = Math.max(0, Math.min(1, num(opts.from, 0.4)));
    const current = radius * (from + (1 - from) * progress);
    const alpha = (opts.alpha == null ? 1 : opts.alpha) * (1 - progress);
    if (alpha <= 0.001 || current <= 0) return current;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (opts.fill) {
      ctx.fillStyle = opts.color || '#5ee7ff';
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0, current), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = opts.color || '#5ee7ff';
      ctx.lineWidth = opts.lineWidth == null ? 2 : opts.lineWidth;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0, current), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    return current;
  },
};

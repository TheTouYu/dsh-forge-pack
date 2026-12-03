/**
 * Camera — 世界坐标 -> 屏幕坐标的变换：跟随、死区、震屏、缩放、旋转抖动。
 *
 * 兼容 v0.1：new Camera(width, height) 的行为不变；新增能力全部通过可选
 * 构造选项 / 方法开启，默认值不改变旧行为。
 *
 *   const camera = new Camera(360, 640, {
 *     deadzoneX: 24, deadzoneY: 16,   // 目标在死区内时相机不移动
 *     zoom: 1,                        // 视口缩放，1 = 原始
 *     rotationJitter: false,          // trauma 震屏时附带旋转抖动
 *     maxShake: 12, maxRot: 0.04,
 *     traumaDecay: 1.6,
 *   });
 *
 * 坐标系约定（与 CONTRACT 一致）：世界坐标以相机中心对准视口中心；
 * apply(ctx) 产生的变换与 worldToScreen/screenToWorld 严格互逆（像素取整
 * 只在 zoom===1 且无旋转时启用，保证像素风清晰）。
 */
import { clamp } from '../math/index.js';

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 20;

function num(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

export class Camera {
  constructor(width = 360, height = 640, opts = {}) {
    this.viewW = width;
    this.viewH = height;
    this.x = 0;
    this.y = 0;
    this.trauma = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.rot = 0;
    this.time = 0;
    this.target = null;
    this.followLerp = 8;
    this.offsetX = 0;
    this.offsetY = 0;
    this.maxShake = num(opts.maxShake, 12);
    this.maxRot = num(opts.maxRot, 0.04);
    this.rotationJitter = !!opts.rotationJitter;
    this.traumaDecay = num(opts.traumaDecay, 1.6);

    const deadzone = num(opts.deadzone, 0);
    this.deadzone = {
      x: Math.max(0, num(opts.deadzoneX, deadzone)),
      y: Math.max(0, num(opts.deadzoneY, deadzone)),
    };

    this.zoom = clamp(num(opts.zoom, 1), MIN_ZOOM, MAX_ZOOM);
    this.zoomTarget = this.zoom;
    this.zoomLerp = Math.max(0, num(opts.zoomLerp, 0));
    /** 可选世界边界 {minX,minY,maxX,maxY}，用于限制相机中心。 */
    this.bounds = null;

    this._seed = num(opts.seed, 1.7);
  }

  /** 设置死区（世界像素）。可只传一个值表示 x/y 相同。 */
  setDeadzone(x = 0, y = x) {
    this.deadzone.x = Math.max(0, num(x, 0));
    this.deadzone.y = Math.max(0, num(y, this.deadzone.x));
    return this;
  }

  /** 设置缩放目标；lerp > 0 时平滑过渡（update 中完成）。 */
  setZoom(zoom, { lerp = 0 } = {}) {
    this.zoomTarget = clamp(num(zoom, this.zoomTarget), MIN_ZOOM, MAX_ZOOM);
    this.zoomLerp = Math.max(0, num(lerp, 0));
    if (this.zoomLerp === 0) this.zoom = this.zoomTarget;
    return this;
  }

  /** 设置相机中心可移动的世界边界；null 取消。 */
  setBounds(bounds) {
    this.bounds = bounds || null;
    return this;
  }

  snap(x, y) {
    this.x = num(x, this.x);
    this.y = num(y, this.y);
    return this;
  }

  follow(target, { lerp = 8, offsetX = 0, offsetY = 0, deadzoneX = null, deadzoneY = null } = {}) {
    if (deadzoneX != null || deadzoneY != null) {
      this.setDeadzone(deadzoneX == null ? this.deadzone.x : deadzoneX, deadzoneY == null ? this.deadzone.y : deadzoneY);
    }
    this.target = target;
    this.followLerp = num(lerp, 8);
    this.offsetX = num(offsetX, 0);
    this.offsetY = num(offsetY, 0);
    return this;
  }

  shake(amount = 0.3) {
    const value = num(amount, 0);
    this.trauma = clamp(this.trauma + Math.max(0, value), 0, 1);
    return this;
  }

  update(dt) {
    let delta = num(dt, 0);
    if (delta < 0) delta = 0;
    this.time += delta;

    if (this.zoomLerp > 0) {
      this.zoom += (this.zoomTarget - this.zoom) * (1 - Math.exp(-this.zoomLerp * delta));
    } else {
      this.zoom = this.zoomTarget;
    }

    if (this.target) {
      const pull = 1 - Math.exp(-this.followLerp * delta);
      const dzX = this.deadzone.x;
      const dzY = this.deadzone.y;
      const dx = this.target.x + this.offsetX - this.x;
      const dy = this.target.y + this.offsetY - this.y;
      const wantX = Math.abs(dx) <= dzX ? 0 : dx - Math.sign(dx) * dzX;
      const wantY = Math.abs(dy) <= dzY ? 0 : dy - Math.sign(dy) * dzY;
      this.x += wantX * pull;
      this.y += wantY * pull;
    }

    if (this.bounds) {
      const b = this.bounds;
      this.x = clamp(this.x, num(b.minX, -Infinity), num(b.maxX, Infinity));
      this.y = clamp(this.y, num(b.minY, -Infinity), num(b.maxY, Infinity));
    }

    this.trauma = clamp(this.trauma - delta * this.traumaDecay, 0, 1);
    const power = this.trauma * this.trauma;
    // 多频叠加的平滑噪声，避免纯 sin 的机械感；trauma 为 0 时严格归零。
    if (power > 0) {
      const t = this.time;
      const nx = (Math.sin(t * 89.7 + this._seed) * 0.68 + Math.sin(t * 37.1 + this._seed * 2.3) * 0.32);
      const ny = (Math.cos(t * 77.3 + this._seed) * 0.68 + Math.cos(t * 41.9 + this._seed * 1.7) * 0.32);
      this.shakeX = nx * power * this.maxShake;
      this.shakeY = ny * power * this.maxShake;
      this.rot = this.rotationJitter ? Math.sin(t * 53.3 + this._seed * 3.1) * 0.7 * power * this.maxRot : 0;
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
      this.rot = 0;
    }
  }

  /** 把相机变换应用到 ctx（Game/Renderer 内部调用）。 */
  apply(ctx) {
    const cx = this.viewW / 2 + this.shakeX;
    const cy = this.viewH / 2 + this.shakeY;
    const pixelAligned = this.zoom === 1 && this.rot === 0;
    ctx.translate(pixelAligned ? Math.round(cx) : cx, pixelAligned ? Math.round(cy) : cy);
    if (this.rot !== 0) ctx.rotate(this.rot);
    if (this.zoom !== 1) ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.x, -this.y);
  }

  worldToScreen(x, y) {
    const z = this.zoom;
    const cos = Math.cos(this.rot);
    const sin = Math.sin(this.rot);
    const dx = (num(x, 0) - this.x) * z;
    const dy = (num(y, 0) - this.y) * z;
    return {
      x: dx * cos - dy * sin + this.viewW / 2 + this.shakeX,
      y: dx * sin + dy * cos + this.viewH / 2 + this.shakeY,
    };
  }

  screenToWorld(x, y) {
    const z = this.zoom || 1;
    const cos = Math.cos(this.rot);
    const sin = Math.sin(this.rot);
    const sx = num(x, 0) - this.viewW / 2 - this.shakeX;
    const sy = num(y, 0) - this.viewH / 2 - this.shakeY;
    const rx = sx * cos + sy * sin;
    const ry = -sx * sin + sy * cos;
    return { x: rx / z + this.x, y: ry / z + this.y };
  }

  /** 当前可见世界矩形（用于裁剪/生成范围判断）。 */
  worldView() {
    const halfW = this.viewW / (2 * (this.zoom || 1));
    const halfH = this.viewH / (2 * (this.zoom || 1));
    return { x: this.x - halfW, y: this.y - halfH, w: halfW * 2, h: halfH * 2 };
  }
}

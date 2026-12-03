import { Renderer } from '../render/renderer.js';
import { Camera } from '../render/camera.js';
import { Input } from '../input/input.js';
import { AudioBus } from '../audio/audio.js';
import { SaveStore } from './save.js';
import { EventBus } from './event-bus.js';
import { createRng } from './rng.js';
import { clamp } from '../math/index.js';

function hasBrowser() {
  return typeof window !== 'undefined';
}

function finite(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Game — 场景/循环/相机/输入/音频/存档的总装。
 *
 * v0.2 新增（全部向后兼容，旧代码不用改）：
 *  - 打击顿帧：game.hitstop(0.08) 冻结模拟但继续渲染/输入清帧；
 *  - 时间缩放：game.timeScale（0.25 = 慢动作，0 = 冻结，1 = 正常）；
 *  - 暂停：game.pause() / game.resume() / game.paused；
 *  - 场景淡入淡出转场：game.fadeTo('battle', {duration: 0.2, inDuration: 0.25, color: '#000'})；
 *    game.transitioning / game.fadeAlpha 可查询，setScene 仍可随时直接切场景；
 *  - resize 对非法尺寸/DPR 容错；startLoop 对多帧间隔/异常 dt 容错。
 */
export class Game {
  constructor(options = {}) {
    const {
      canvas = null,
      width = 360,
      height = 640,
      background = '#070b16',
      seed = 1,
      dpr = null,
      assets = null,
      audio = true,
      font = null,
      saveNamespace = 'gameforge',
    } = options;

    this.width = width;
    this.height = height;
    this.canvas = canvas;
    this.background = background;
    this.seed = seed;
    this.rng = createRng(seed);
    this.time = 0;
    this.elapsed = 0;
    this.frames = 0;
    this.scene = null;
    this.sceneName = null;

    /** 模拟时间倍率；0 = 冻结，1 = 正常。 */
    this.timeScale = 1;
    /** 剩余顿帧秒数；> 0 时 step 不推进模拟。 */
    this.hitstopRemaining = 0;
    /** 暂停开关；暂停时只清输入按帧状态，渲染继续。 */
    this.paused = false;

    const browser = hasBrowser() && !!canvas;
    this.dpr = dpr == null ? (browser ? Math.min(window.devicePixelRatio || 1, 2) : 1) : dpr;

    this.renderer = new Renderer(canvas, width, height, this.dpr);
    if (font) this.renderer.fontFamily = font;
    this.assets = assets;
    this.renderer.assets = assets;

    this.camera = new Camera(width, height);
    this.input = new Input(canvas, width, height);
    this.audio = new AudioBus({ enabled: audio });
    if (assets) this.audio.setAssets(assets);
    this.save = new SaveStore({ namespace: saveNamespace });
    this.bus = new EventBus();

    this._sceneFactories = new Map();
    this._running = false;
    this._raf = null;
    this._lastFrame = 0;
    this._transition = null;
  }

  addScene(name, factory) {
    this._sceneFactories.set(name, factory);
    return this;
  }

  start(name) {
    if (name) this.setScene(name);
    return this;
  }

  stop() {
    this.stopLoop();
    return this;
  }

  setScene(name) {
    const factory = this._sceneFactories.get(name);
    if (!factory) throw new Error('Game: unknown scene "' + name + '"');
    if (this.scene && typeof this.scene.exit === 'function') this.scene.exit();
    this.sceneName = name;
    this.scene = factory(this);
    if (this.scene && typeof this.scene.enter === 'function') this.scene.enter();
    this.bus.emit('scene', name, this.scene);
    return this;
  }

  /**
   * 淡出 -> 切场景 -> 淡入。返回 this，可链式调用。
   * 若引擎未渲染（ctx 为空），alpha 仍然推进，不影响逻辑。
   */
  fadeTo(name, options = {}) {
    const {
      duration = 0.22,
      inDuration = null,
      color = '#000000',
      onComplete = null,
    } = options;
    if (!this._sceneFactories.has(name)) throw new Error('Game: unknown scene "' + name + '"');
    const fadeIn = inDuration == null ? duration : inDuration;
    this._transition = {
      to: name,
      duration: Math.max(0, finite(duration, 0.22)),
      inDuration: Math.max(0, finite(fadeIn, 0.22)),
      color,
      phase: 'out',
      t: 0,
      alpha: 0,
      onComplete: typeof onComplete === 'function' ? onComplete : null,
    };
    this.bus.emit('transition-start', name);
    return this;
  }

  /** 立即结束淡出/淡入转场并停在目标场景（无转场时 no-op）。 */
  finishTransition() {
    const tr = this._transition;
    if (!tr) return this;
    if (tr.phase === 'out') this.setScene(tr.to);
    this._transition = null;
    if (tr.onComplete) tr.onComplete();
    return this;
  }

  get transitioning() {
    return !!this._transition;
  }

  get fadeAlpha() {
    return this._transition ? this._transition.alpha : 0;
  }

  get hitstopped() {
    return this.hitstopRemaining > 0;
  }

  /** 打击顿帧：冻结模拟 seconds 秒（取与当前剩余值的较大者）。 */
  hitstop(seconds = 0.05) {
    const value = Math.max(0, finite(seconds, 0));
    this.hitstopRemaining = Math.max(this.hitstopRemaining, value);
    this.bus.emit('hitstop', value);
    return this;
  }

  /** 设置时间倍率（0..4），返回 this。 */
  setTimeScale(value) {
    this.timeScale = clamp(finite(value, 1), 0, 4);
    return this;
  }

  pause() {
    this.paused = true;
    return this;
  }

  resume() {
    this.paused = false;
    return this;
  }

  _updateTransition(dt) {
    const tr = this._transition;
    if (!tr) return;
    tr.t += dt;
    if (tr.phase === 'out') {
      const duration = tr.duration;
      tr.alpha = duration <= 0 ? 1 : clamp(tr.t / duration, 0, 1);
      if (tr.t >= duration) {
        tr.phase = 'in';
        tr.t = 0;
        if (this._transition !== tr) return;
        this.setScene(tr.to);
        this.bus.emit('transition-scene', tr.to);
      }
    } else {
      const duration = tr.inDuration;
      tr.alpha = duration <= 0 ? 0 : clamp(1 - tr.t / duration, 0, 1);
      if (tr.t >= duration) {
        tr.alpha = 0;
        if (this._transition === tr) this._transition = null;
        if (tr.onComplete) tr.onComplete();
        this.bus.emit('transition-end', tr.to);
      }
    }
  }

  step(dt = 1 / 60) {
    const raw = clamp(finite(dt, 1 / 60), 0, 0.05);
    this.frames += 1;

    if (this.paused) {
      this.input.endFrame();
      return this;
    }

    // 转场使用真实时间推进，不受慢动作/顿帧影响。
    this._updateTransition(raw);

    if (this.hitstopRemaining > 0) {
      this.hitstopRemaining = Math.max(0, this.hitstopRemaining - raw);
      this.input.endFrame();
      return this;
    }

    const delta = raw * this.timeScale;
    if (delta > 0) {
      this.time += delta;
      this.elapsed += delta;
      if (this.scene && typeof this.scene.update === 'function') this.scene.update(delta);
      this.camera.update(delta);
    }
    this.input.endFrame();
    return this;
  }

  render() {
    const renderer = this.renderer;
    if (!renderer.ctx) return this;
    renderer.begin(this.background);
    if (this.scene && typeof this.scene.draw === 'function') this.scene.draw(renderer);
    const tr = this._transition;
    if (tr && tr.alpha > 0) {
      renderer.rect(0, 0, this.width, this.height, tr.color, tr.alpha);
    }
    renderer.end();
    return this;
  }

  startLoop() {
    if (this._running || !hasBrowser() || typeof requestAnimationFrame !== 'function') return this;
    this._running = true;
    this._lastFrame = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const loop = (now) => {
      if (!this._running) return;
      const current = Number.isFinite(now) ? now : Date.now();
      let raw = (current - this._lastFrame) / 1000;
      if (!Number.isFinite(raw) || raw < 0) raw = 1 / 60;
      this._lastFrame = current;
      this.step(Math.min(raw, 0.05));
      this.render();
      if (this._running) this._raf = requestAnimationFrame(loop);
    };
    this._raf = requestAnimationFrame(loop);
    this.bus.emit('loopstart');
    return this;
  }

  stopLoop() {
    if (this._running) this.bus.emit('loopstop');
    this._running = false;
    if (this._raf != null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._raf);
    }
    this._raf = null;
    return this;
  }

  resize(width, height, dpr = this.dpr) {
    const w = finite(width, this.width);
    const h = finite(height, this.height);
    if (w <= 0 || h <= 0) {
      this.bus.emit('resize-error', width, height);
      return this;
    }
    const ratio = dpr == null ? this.dpr : dpr;
    this.width = w;
    this.height = h;
    this.dpr = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
    this.renderer.resize(w, h, this.dpr);
    this.camera.viewW = w;
    this.camera.viewH = h;
    this.input.width = w;
    this.input.height = h;
    if (this.scene && typeof this.scene.resize === 'function') this.scene.resize(w, h);
    this.bus.emit('resize', w, h);
    return this;
  }
}

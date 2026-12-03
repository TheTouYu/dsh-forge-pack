// engine/media/video.js — 视频过场播放封装（零引擎依赖，无 DOM 环境安全 no-op）。
// Node/无 DOM：不创建元素、不抛错，ended 恒为 true，便于无头测试与“过场直接跳过”。
// 浏览器：包装 HTMLVideoElement，由场景 update(dt) + draw(r,x,y,w,h) 驱动。
function noop() {}

class NullVideoPlayer {
  constructor(options = {}) {
    this.src = typeof options.src === 'string' ? options.src : '';
    this.muted = options.muted !== false;
    this.loop = !!options.loop;
    this.node = null;
    this.playing = false;
    this.destroyed = false;
    this._ended = true;
    this.onEnded = typeof options.onEnded === 'function' ? options.onEnded : null;
  }

  get ended() {
    return true;
  }

  get duration() {
    return 0;
  }

  get currentTime() {
    return 0;
  }

  get hasVideo() {
    return false;
  }

  play() {
    return Promise.resolve(false);
  }

  stop() {
    this.playing = false;
    return this;
  }

  update() {
    return true;
  }

  draw() {
    return false;
  }

  skip() {
    return true;
  }

  destroy() {
    this.destroyed = true;
  }
}

class DomVideoPlayer {
  constructor(options = {}) {
    this.src = typeof options.src === 'string' ? options.src : '';
    this.muted = options.muted !== false;
    this.loop = !!options.loop;
    this.node = null;
    this.playing = false;
    this.destroyed = false;
    this._ended = false;
    this._notified = false;
    this.onEnded = typeof options.onEnded === 'function' ? options.onEnded : null;
    this.onError = typeof options.onError === 'function' ? options.onError : null;
    const doc = options.document || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.createElement !== 'function' || !this.src) return;
    try {
      const node = doc.createElement('video');
      node.src = this.src;
      node.muted = this.muted;
      node.loop = this.loop;
      node.playsInline = true;
      node.preload = 'auto';
      node.crossOrigin = 'anonymous';
      if (typeof node.setAttribute === 'function') node.setAttribute('playsinline', '');
      this._handleEnded = () => this._finish();
      this._handleError = () => {
        this.playing = false;
        if (this.onError) {
          try { this.onError(this); } catch (error) {}
        }
      };
      if (typeof node.addEventListener === 'function') {
        node.addEventListener('ended', this._handleEnded);
        node.addEventListener('error', this._handleError);
      }
      this.node = node;
    } catch (error) {
      this.node = null;
      this._ended = true;
    }
    if (options.autoPlay) this.play();
  }

  get ended() {
    if (!this.node) return true;
    return this._ended || this.node.ended === true;
  }

  get duration() {
    if (!this.node) return 0;
    return Number.isFinite(this.node.duration) ? this.node.duration : 0;
  }

  get currentTime() {
    if (!this.node) return 0;
    return Number.isFinite(this.node.currentTime) ? this.node.currentTime : 0;
  }

  get hasVideo() {
    return !!this.node;
  }

  play() {
    if (this.destroyed || !this.node) return Promise.resolve(false);
    this._ended = false;
    this._notified = false;
    this.playing = true;
    try {
      const result = this.node.play();
      if (result && typeof result.then === 'function') {
        return Promise.resolve(result).then(
          () => true,
          () => {
            this.playing = false;
            return false;
          }
        );
      }
      return Promise.resolve(true);
    } catch (error) {
      this.playing = false;
      return Promise.resolve(false);
    }
  }

  stop() {
    this.playing = false;
    if (!this.node) return this;
    try {
      if (typeof this.node.pause === 'function') this.node.pause();
      this.node.currentTime = 0;
    } catch (error) {}
    return this;
  }

  _finish() {
    this._ended = true;
    this.playing = false;
    if (this._notified) return;
    this._notified = true;
    if (this.onEnded) {
      try { this.onEnded(this); } catch (error) {}
    }
  }

  skip() {
    if (!this.node) return true;
    this._finish();
    try {
      if (typeof this.node.pause === 'function') this.node.pause();
    } catch (error) {}
    return true;
  }

  update() {
    if (!this.node) return true;
    if (this.node.ended === true) this._finish();
    return this.ended;
  }

  draw(r, x = 0, y = 0, w, h) {
    if (!this.node || this.destroyed || !r) return false;
    const ready = this.node.readyState == null ? 4 : this.node.readyState;
    if (ready < 2) return false;
    const width = w == null ? this.node.videoWidth || 0 : w;
    const height = h == null ? this.node.videoHeight || 0 : h;
    if (!width || !height) return false;
    try {
      if (typeof r.image === 'function') {
        r.image(this.node, x, y, { w: width, h: height });
        return true;
      }
      if (r.ctx && typeof r.ctx.drawImage === 'function') {
        r.ctx.drawImage(this.node, x, y, width, height);
        return true;
      }
    } catch (error) {}
    return false;
  }

  destroy() {
    this.destroyed = true;
    this.stop();
    if (this.node && typeof this.node.removeEventListener === 'function') {
      try {
        this.node.removeEventListener('ended', this._handleEnded);
        this.node.removeEventListener('error', this._handleError);
      } catch (error) {}
    }
    if (this.node) {
      try { this.node.removeAttribute && this.node.removeAttribute('src'); } catch (error) {}
    }
    this.node = null;
  }
}

/**
 * 创建视频播放器。永远不抛错：
 * - 有 DOM 且 src 合法 → DomVideoPlayer（懒加载，不自动播放，除非 autoPlay）；
 * - Node/无 DOM/src 缺失 → NullVideoPlayer（ended=true，draw=false，play 解析为 false）。
 * @param {{src:string, muted?:boolean, loop?:boolean, autoPlay?:boolean, document?:object,
 *   onEnded?:Function, onError?:Function}} options
 */
export function createVideoPlayer(options = {}) {
  const hasDom = Boolean(options.document) || typeof document !== 'undefined';
  if (!hasDom) return new NullVideoPlayer(options);
  return new DomVideoPlayer(options);
}

export const VIDEO_PLAYER_VERSION = '0.1.0';
export { noop };

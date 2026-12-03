function joinUrl(base, file) {
  if (!base) return file;
  if (base.endsWith('/')) return base + file;
  return base + '/' + file;
}

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  return Ctor || null;
}

function num(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * AudioBus — 音效/音乐播放总线。Node 或无 AudioContext 环境完全 no-op、不抛错。
 *
 * v0.1 API 保留：unlock/attachUnlock/play/music/stopMusic/setMuted/toggleMute/muted。
 * v0.2 新增：
 *  - master 音量：audio.setVolume(0..1) / audio.volume / audio.getVolume()；
 *  - music() 在未 unlock 时记住请求，unlock() 后自动续播（修复首次手势前调 music 无效）；
 *  - 重复 music(name) 不重启同一首；解码失败的资源会从缓存清掉，之后可重试；
 *  - audio.isMusicPlaying / audio.unlocked 只读属性；audio.stopMusic() 同时清除待播。
 */
export class AudioBus {
  constructor({ enabled = true } = {}) {
    this.enabled = enabled;
    this.muted = false;
    this.volume = 0.7;
    this.ctx = null;
    this.master = null;
    this.assets = null;
    this.buffers = new Map();
    this.musicSource = null;
    this.musicGain = null;
    this.musicName = null;
    this._pendingMusic = null;
    this._musicToken = 0;
    this._unlocked = false;
  }

  get unlocked() {
    return this._unlocked && !!this.ctx;
  }

  get isMusicPlaying() {
    return !!this.musicSource;
  }

  setAssets(assets) {
    this.assets = assets;
    if (this.ctx) this._preload();
    if (this._pendingMusic && this.ctx) {
      const pending = this._pendingMusic;
      this._pendingMusic = null;
      this.music(pending.name, pending.opts);
    }
    return this;
  }

  setEnabled(enabled) {
    this.enabled = !!enabled;
    this._applyVolume();
    return this;
  }

  /** master 音量 0..1（默认 0.7）。 */
  setVolume(volume) {
    this.volume = Math.max(0, Math.min(1, num(volume, this.volume)));
    this._applyVolume();
    return this;
  }

  /** 兼容命名：setMasterVolume = setVolume。 */
  setMasterVolume(volume) {
    return this.setVolume(volume);
  }

  getVolume() {
    return this.volume;
  }

  _applyVolume() {
    if (!this.master) return;
    this.master.gain.value = this.muted || !this.enabled ? 0 : this.volume;
  }

  attachUnlock(element) {
    if (!element || typeof element.addEventListener !== 'function') return this;
    const unlock = () => {
      this.unlock();
      element.removeEventListener('pointerdown', unlock);
      element.removeEventListener('touchstart', unlock);
    };
    element.addEventListener('pointerdown', unlock);
    element.addEventListener('touchstart', unlock);
    return this;
  }

  unlock() {
    if (!this.enabled || typeof window === 'undefined') return this;
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        try {
          const resumed = this.ctx.resume();
          if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
        } catch (err) {}
      }
      this._flushPendingMusic();
      return this;
    }
    const Ctor = getAudioContext();
    if (!Ctor) return this;
    try {
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this._applyVolume();
      this.master.connect(this.ctx.destination);
      this._unlocked = true;
      this._preload();
      this._flushPendingMusic();
    } catch (err) {
      this.ctx = null;
      this.master = null;
      this._unlocked = false;
    }
    return this;
  }

  _flushPendingMusic() {
    if (!this.ctx || !this._pendingMusic) return;
    const pending = this._pendingMusic;
    this._pendingMusic = null;
    this.music(pending.name, pending.opts);
  }

  _preload() {
    if (!this.assets || !this.assets.manifest) return;
    const audioTable = this.assets.manifest.audio || {};
    for (const [name, def] of Object.entries(audioTable)) {
      this._load(name, def);
    }
  }

  _load(name, def) {
    if (!this.ctx || !def || !def.file) return Promise.resolve(null);
    const cached = this.buffers.get(name);
    if (cached) return Promise.resolve(cached);
    const url = joinUrl(this.assets ? this.assets.base : '', def.file);
    const promise = fetch(url, { cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error('audio: HTTP ' + response.status);
        return response.arrayBuffer();
      })
      .then((buffer) => this.ctx.decodeAudioData(buffer))
      .catch(() => {
        this.buffers.delete(name);
        return null;
      });
    this.buffers.set(name, promise);
    return promise;
  }

  play(name, opts = {}) {
    if (!this.enabled || this.muted || !this.ctx || !this.assets) return this;
    const def = this.assets.audio(name);
    if (!def) return this;
    const volume = (def.volume == null ? 1 : def.volume) * (opts.volume == null ? 1 : opts.volume);
    const rate = opts.rate == null ? 1 : opts.rate;
    Promise.resolve(this.buffers.get(name) || this._load(name, def)).then((buffer) => {
      if (!buffer || this.muted || !this.ctx || !this.enabled) return;
      try {
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = rate;
        const gain = this.ctx.createGain();
        gain.gain.value = volume;
        source.connect(gain);
        gain.connect(this.master || this.ctx.destination);
        source.start();
      } catch (err) {}
    });
    return this;
  }

  music(name, opts = {}) {
    if (!this.enabled || !this.assets) {
      this._pendingMusic = { name, opts };
      return this;
    }
    if (!this.ctx) {
      this._pendingMusic = { name, opts };
      return this;
    }
    if (this.musicName === name && this.musicSource) return this;
    this._pendingMusic = null;
    this.stopMusic();
    const def = this.assets.audio(name);
    if (!def) return this;
    const volume = (def.volume == null ? 0.5 : def.volume) * (opts.volume == null ? 1 : opts.volume);
    this._musicToken += 1;
    const token = this._musicToken;
    this.musicName = name;
    Promise.resolve(this.buffers.get(name) || this._load(name, def)).then((buffer) => {
      if (!buffer || !this.ctx || !this.enabled || token !== this._musicToken) return;
      try {
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = opts.loop !== false;
        const gain = this.ctx.createGain();
        gain.gain.value = volume;
        source.connect(gain);
        gain.connect(this.master || this.ctx.destination);
        source.start();
        this.musicSource = source;
        this.musicGain = gain;
      } catch (err) {}
    });
    return this;
  }

  stopMusic() {
    this._musicToken += 1;
    this._pendingMusic = null;
    this.musicName = null;
    if (this.musicSource) {
      try {
        this.musicSource.stop();
      } catch (err) {}
      this.musicSource = null;
      this.musicGain = null;
    }
    return this;
  }

  setMuted(muted) {
    this.muted = !!muted;
    this._applyVolume();
    return this;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }
}

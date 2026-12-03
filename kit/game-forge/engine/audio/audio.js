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
    this.musicVolume = 1;
    this._musicBaseVolume = 0;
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

  _now() {
    return this.ctx && Number.isFinite(this.ctx.currentTime) ? this.ctx.currentTime : 0;
  }

  /** 读取 AudioParam 当前值；fake ctx / 异常时回退 0。 */
  _gainValue(gain) {
    if (!gain || !gain.gain) return 0;
    const value = Number(gain.gain.value);
    return Number.isFinite(value) ? value : 0;
  }

  /** 在 ms 毫秒内把 gain 从 from 线性过渡到 to；无 AudioParam 调度能力时直接赋值。 */
  _rampGain(gain, from, to, ms) {
    if (!gain || !gain.gain) return;
    const param = gain.gain;
    const now = this._now();
    const duration = Math.max(0, num(ms, 0));
    try {
      if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
      if (typeof param.setValueAtTime === 'function') param.setValueAtTime(from, now);
      else param.value = from;
      if (duration > 0 && typeof param.linearRampToValueAtTime === 'function') {
        param.linearRampToValueAtTime(to, now + duration / 1000);
      } else if (typeof param.setValueAtTime === 'function') {
        param.setValueAtTime(to, now);
      } else {
        param.value = to;
      }
    } catch (err) {
      try {
        param.value = to;
      } catch (ignored) {}
    }
  }

  _musicTargetVolume(def, opts) {
    const base = def && def.volume != null ? def.volume : 0.5;
    const opt = opts && opts.volume != null ? opts.volume : 1;
    return base * opt;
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

  /**
   * 播放循环音乐。v0.3 起 opts 支持 fadeMs（淡入毫秒）；旧调用 music(name,{volume,loop}) 行为不变。
   * 无 AudioContext（Node/未 unlock）时只记 pending，不抛错。
   */
  music(name, opts = {}) {
    const fadeMs = Math.max(0, num(opts.fadeMs, 0));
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
    const baseVolume = this._musicTargetVolume(def, opts);
    const targetVolume = baseVolume * this.musicVolume;
    this._musicBaseVolume = baseVolume;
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
        gain.gain.value = fadeMs > 0 ? 0 : targetVolume;
        source.connect(gain);
        gain.connect(this.master || this.ctx.destination);
        source.start();
        if (fadeMs > 0) this._rampGain(gain, 0, targetVolume, fadeMs);
        this.musicSource = source;
        this.musicGain = gain;
      } catch (err) {}
    });
    return this;
  }

  /**
   * 停止音乐。stopMusic() 保持旧语义：立即停止并清除待播；
   * stopMusic({fadeMs}) 先把音乐增益线性淡到 0，再在 fadeMs 后停掉 source。
   */
  stopMusic(options = {}) {
    const fadeMs = Math.max(0, num(options && options.fadeMs, 0));
    this._musicToken += 1;
    this._pendingMusic = null;
    this.musicName = null;
    if (this.musicSource) {
      const source = this.musicSource;
      const gain = this.musicGain;
      if (fadeMs > 0 && gain) {
        this._rampGain(gain, this._gainValue(gain), 0, fadeMs);
        try {
          if (typeof source.stop === 'function') source.stop(this._now() + fadeMs / 1000);
        } catch (err) {}
      } else {
        try {
          source.stop();
        } catch (err) {}
      }
      this.musicSource = null;
      this.musicGain = null;
    }
    return this;
  }

  /** 把音乐增益在 ms 毫秒内淡到 volume（0..1，作为音乐总线倍率）；无音乐时只记倍率。 */
  fadeMusic(volume, ms = 0) {
    const target = Math.max(0, Math.min(1, num(volume, this.musicVolume)));
    this.musicVolume = target;
    if (!this.musicGain) return this;
    const duration = Math.max(0, num(ms, 0));
    this._rampGain(this.musicGain, this._gainValue(this.musicGain), this._musicBaseVolume * target, duration);
    return this;
  }

  /** 直接设置音乐总线倍率（0..1，无淡入淡出）；当前曲目立即生效。 */
  setMusicVolume(volume) {
    const target = Math.max(0, Math.min(1, num(volume, this.musicVolume)));
    this.musicVolume = target;
    if (!this.musicGain) return this;
    this._rampGain(this.musicGain, this._gainValue(this.musicGain), this._musicBaseVolume * target, 0);
    return this;
  }

  /** 当前（或排队中的）背景音乐名；无音乐返回 null。 */
  getMusicName() {
    if (this.musicName) return this.musicName;
    return this._pendingMusic ? this._pendingMusic.name : null;
  }

  /**
   * 交叉淡入淡出到新曲目：旧曲 fadeMs 内淡出并停掉，新曲同时淡入。
   * 无 AudioContext 时只把新曲排队（旧曲本来没发声），不抛错。
   */
  crossfadeTo(name, opts = {}) {
    if (!this.enabled || !this.assets) return this;
    const fadeMs = Math.max(0, num(opts.fadeMs, 500));
    if (!this.ctx) {
      this._pendingMusic = { name, opts: { ...opts, fadeMs } };
      return this;
    }
    const previous = this.musicSource;
    const previousGain = this.musicGain;
    this._musicToken += 1;
    const token = this._musicToken;
    this._pendingMusic = null;
    this.musicName = name;
    const def = this.assets.audio(name);
    if (!def) {
      this.stopMusic({ fadeMs });
      return this;
    }
    const baseVolume = this._musicTargetVolume(def, opts);
    const targetVolume = baseVolume * this.musicVolume;
    this._musicBaseVolume = baseVolume;
    if (previousGain) this._rampGain(previousGain, this._gainValue(previousGain), 0, fadeMs);
    if (previous) {
      try {
        if (typeof previous.stop === 'function') previous.stop(this._now() + fadeMs / 1000);
      } catch (err) {}
    }
    this.musicSource = null;
    this.musicGain = null;
    Promise.resolve(this.buffers.get(name) || this._load(name, def)).then((buffer) => {
      if (!buffer || !this.ctx || !this.enabled || token !== this._musicToken) return;
      try {
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = opts.loop !== false;
        const gain = this.ctx.createGain();
        gain.gain.value = fadeMs > 0 ? 0 : targetVolume;
        source.connect(gain);
        gain.connect(this.master || this.ctx.destination);
        source.start();
        if (fadeMs > 0) this._rampGain(gain, 0, targetVolume, fadeMs);
        this.musicSource = source;
        this.musicGain = gain;
      } catch (err) {}
    });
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

/**
 * engine/story/player.js — CutscenePlayer：确定性剧情/演出播放器。
 *
 * 播放器只解释剧本数据，不依赖 DOM / 真实时间：
 *   const player = new CutscenePlayer({ game, script, sceneId, onEnd, handlers });
 *   player.update(dt);      // 推进节拍/打字机/淡入淡出（确定性）
 *   player.advance();       // 对话：先跳过打字机，再进入下一句
 *   player.skip();          // 跳过整段 -> 触发 onEnd({skipped:true})
 *   player.draw(r);         // 画对话框 + fade 黑幕
 *
 * 事件（player.on('beat'|'line'|'choice'|'end'|...)）：事件按发生顺序记录在 player.log，
 * 可用于确定性回归测试。handlers 是与引擎解耦的适配层：
 *   handlers.dialogue(beat, player)   对话/立绘/letterbox/choice 节拍通知（内置状态已更新）
 *   handlers.camera(beat, progress)   镜头节拍；progress 0..1，默认适配 game.camera
 *   handlers.audio(beat)              music/sfx 节拍；默认适配 game.audio
 *   handlers.fade(beat, player)       fade 节拍通知；内置 fadeAlpha 已推进
 *   handlers.video(beat, player)      video 节拍；默认无操作，需场景层调用 endVideo()
 * 传入的 handlers 覆盖默认适配器，便于无头测试和替换引擎实现。
 *
 * 场景切换规则：每个场景独立播放；jump / choice.next 切到目标场景；场景播完或 end 即结束。
 * 不做输入轮询：场景层把点击映射为 advance()/choose(i)/endVideo()/skip()。
 */
import { EASE } from '../math/ease.js';
import { DialogueBox } from '../render/dialogue.js';
import { validateStoryScript } from './script.js';

const DEFAULT_HANDLERS = ['dialogue', 'camera', 'audio', 'fade', 'video'];

function makeEngineHandlers(game) {
  const shakeApplied = new WeakSet();
  return {
    camera: (beat, progress) => {
      const camera = game && game.camera;
      if (!camera) return;
      const t = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 1;
      const ease = typeof beat.ease === 'string' && EASE[beat.ease] ? EASE[beat.ease] : null;
      const k = ease ? ease(t) : t;
      if (!camera.__storyFrom || t === 0) {
        camera.__storyFrom = { x: camera.x, y: camera.y, zoom: camera.zoom };
      }
      const from = camera.__storyFrom;
      if (t >= 1) {
        delete camera.__storyFrom;
      }
      if (Number.isFinite(beat.x) || Number.isFinite(beat.y)) {
        const targetX = Number.isFinite(beat.x) ? beat.x : from.x;
        const targetY = Number.isFinite(beat.y) ? beat.y : from.y;
        camera.snap(from.x + (targetX - from.x) * k, from.y + (targetY - from.y) * k);
      }
      if (Number.isFinite(beat.zoom) && typeof camera.setZoom === 'function') {
        const zoom = from.zoom + (beat.zoom - from.zoom) * k;
        camera.setZoom(zoom);
      }
      // 震屏只在节拍开始时触发一次（trauma 由 camera.update 衰减）
      if (Number.isFinite(beat.shake) && beat.shake > 0 && !shakeApplied.has(beat)) {
        shakeApplied.add(beat);
        if (typeof camera.shake === 'function') camera.shake(beat.shake);
      }
    },
    audio: (beat) => {
      const audio = game && game.audio;
      if (!audio) return;
      if (beat.type === 'music' && typeof audio.music === 'function') {
        audio.music(beat.name, { volume: beat.volume == null ? undefined : beat.volume, loop: true });
      } else if (beat.type === 'sfx' && typeof audio.play === 'function') {
        audio.play(beat.name, { volume: beat.volume == null ? undefined : beat.volume });
      }
    },
    fade: () => {},
    video: () => {},
    dialogue: () => {},
  };
}

export class CutscenePlayer {
  constructor(options = {}) {
    const script = options.script;
    const report = options.validate === false ? { ok: true, errors: [], warnings: [] } : validateStoryScript(script);
    if (!report.ok) {
      const detail = report.errors.map((error) => error.path + '：' + error.message).join('；');
      throw new Error('CutscenePlayer: 剧本校验失败：' + detail);
    }
    this.script = script;
    this.game = options.game || null;
    this.warnings = report.warnings || [];
    this.onEnd = typeof options.onEnd === 'function' ? options.onEnd : null;
    this._listeners = new Map();
    this.log = [];
    this.time = 0;
    this.state = 'playing';
    this.sceneId = null;
    this.scene = null;
    this.beat = null;
    this.beatIndex = -1;
    this.waiting = 'auto';
    this.timer = 0;
    this.activeCamera = null;
    this._epoch = 0;
    this._finished = false;
    this.stats = { beats: 0, lines: 0, choices: 0 };

    const width = (this.game && this.game.width) || options.width || 360;
    const height = (this.game && this.game.height) || options.height || 640;
    this.dialogue = new DialogueBox(Object.assign({ width, height }, options.dialogue || {}));

    const engineHandlers = makeEngineHandlers(this.game);
    this.handlers = {};
    for (const name of DEFAULT_HANDLERS) this.handlers[name] = engineHandlers[name];
    if (options.handlers) {
      for (const [name, handler] of Object.entries(options.handlers)) {
        if (typeof handler === 'function') this.handlers[name] = handler;
      }
    }

    this.fade = { from: 0, target: 0, alpha: 0, t: 0, duration: 0, active: false };
    this._enterScene(options.sceneId || (script.scenes[0] && script.scenes[0].id));
  }

  get ended() {
    return this.state === 'ended';
  }

  get progress() {
    const total = this.scene ? this.scene.beats.length : 0;
    return {
      sceneId: this.sceneId,
      beatIndex: this.beatIndex,
      totalBeats: total,
      ratio: total > 0 ? Math.min(1, (this.beatIndex + 1) / total) : 0,
    };
  }

  get line() {
    if (!this.dialogue.visible) return null;
    return {
      who: this.dialogue.who,
      text: this.dialogue.text,
      visibleText: this.dialogue.visibleText,
      complete: this.dialogue.isComplete,
    };
  }

  get fadeAlpha() {
    return this.fade.alpha;
  }

  on(event, handler) {
    if (typeof handler !== 'function') return this;
    let list = this._listeners.get(event);
    if (!list) {
      list = [];
      this._listeners.set(event, list);
    }
    list.push(handler);
    return this;
  }

  off(event, handler) {
    const list = this._listeners.get(event);
    if (!list) return this;
    const index = list.indexOf(handler);
    if (index >= 0) list.splice(index, 1);
    return this;
  }

  once(event, handler) {
    const wrapped = (payload) => {
      this.off(event, wrapped);
      handler(payload);
    };
    return this.on(event, wrapped);
  }

  _emit(event, payload) {
    const entry = { event, seq: this.log.length + 1, t: this.time, payload };
    this.log.push(entry);
    const list = this._listeners.get(event);
    if (list) for (const handler of list.slice()) handler(payload);
    if (this.game && this.game.bus && typeof this.game.bus.emit === 'function') {
      this.game.bus.emit('story:' + event, payload);
    }
  }

  _enterScene(sceneId) {
    const scene = (this.script.scenes || []).find((item) => item && item.id === sceneId);
    if (!scene) throw new Error('CutscenePlayer: 未知场景 "' + sceneId + '"');
    this.scene = scene;
    this.sceneId = scene.id;
    this.beatIndex = -1;
    this.waiting = 'auto';
    this.timer = 0;
    this.activeCamera = null;
    this._epoch += 1;
    this._emit('scene', { sceneId: scene.id, scene });
    this._process();
  }

  _process() {
    while (this.state === 'playing' && this.waiting === 'auto') {
      const epoch = this._epoch;
      this.beatIndex += 1;
      const beats = this.scene ? this.scene.beats : [];
      if (this.beatIndex >= beats.length) {
        this._finish({ skipped: false, reason: 'scene-end' });
        return;
      }
      const beat = beats[this.beatIndex];
      this.beat = beat;
      this.stats.beats += 1;
      this._emit('beat', { beat, index: this.beatIndex, sceneId: this.sceneId });
      this._execute(beat);
      if (this._epoch !== epoch) return;
    }
  }

  _execute(beat) {
    switch (beat.type) {
      case 'dialogue':
        this.dialogue.applyBeat(beat);
        this.stats.lines += 1;
        this.waiting = 'dialogue';
        this.handlers.dialogue(beat, this);
        this._emit('line', {
          who: beat.who,
          text: beat.text,
          portrait: beat.portrait == null ? null : beat.portrait,
          expression: beat.expression == null ? null : beat.expression,
          voice: beat.voice == null ? null : beat.voice,
          sceneId: this.sceneId,
          index: this.beatIndex,
        });
        return;
      case 'portrait':
      case 'letterbox':
        this.dialogue.applyBeat(beat);
        this.handlers.dialogue(beat, this);
        this.waiting = 'auto';
        return;
      case 'choice':
        this.dialogue.applyBeat(beat);
        this.stats.choices += 1;
        this.waiting = 'choice';
        this.handlers.dialogue(beat, this);
        this._emit('choice', { options: beat.options || [], sceneId: this.sceneId, index: this.beatIndex });
        return;
      case 'music':
      case 'sfx':
        this.handlers.audio(beat, this);
        this._emit('audio', { type: beat.type, name: beat.name, sceneId: this.sceneId });
        this.waiting = 'auto';
        return;
      case 'wait': {
        const seconds = Math.max(0, (Number.isFinite(beat.ms) ? beat.ms : 0) / 1000);
        this._emit('wait', { ms: beat.ms, seconds });
        this._beginTimer(seconds);
        return;
      }
      case 'camera': {
        const duration = Number.isFinite(beat.duration) ? Math.max(0, beat.duration) : 0;
        this.activeCamera = { beat, duration, elapsed: 0 };
        this.handlers.camera(beat, 0, this);
        if (duration <= 0) {
          this.activeCamera = null;
          this.handlers.camera(beat, 1, this);
          this.waiting = 'auto';
          return;
        }
        this._emit('camera', { beat, duration });
        this._beginTimer(duration);
        return;
      }
      case 'fade': {
        const duration = Number.isFinite(beat.duration) ? Math.max(0, beat.duration) : 0;
        this._startFade(beat, duration);
        this.handlers.fade(beat, this);
        this._emit('fade', { to: beat.to == null ? null : beat.to, duration });
        if (duration <= 0) {
          this.fade.alpha = this.fade.target;
          this.fade.active = false;
          this.waiting = 'auto';
          return;
        }
        this._beginTimer(duration);
        return;
      }
      case 'video':
        this.handlers.video(beat, this);
        this.waiting = 'video';
        this._emit('video', { src: beat.src, skippable: beat.skippable !== false });
        return;
      case 'qte': {
        const seconds = Math.max(0, (Number.isFinite(beat.windowMs) ? beat.windowMs : 2000) / 1000);
        this._emit('qte', { beat, windowMs: seconds * 1000 });
        if (seconds > 0) {
          this.waiting = 'qte';
          this.timer = seconds;
        } else {
          this.waiting = 'auto';
          this.timer = 0;
        }
        return;
      }
      case 'jump':
        this._emit('jump', { from: this.sceneId, to: beat.scene });
        this._enterScene(beat.scene);
        return;
      case 'end':
        this._finish({ skipped: false, reason: 'end-beat' });
        return;
      default:
        this.waiting = 'auto';
    }
  }

  _beginTimer(seconds) {
    if (!(seconds > 0)) {
      this.waiting = 'auto';
      this.timer = 0;
      return;
    }
    this.waiting = 'duration';
    this.timer = seconds;
  }

  _startFade(beat, duration) {
    this.fade = {
      from: this.fade.alpha,
      target: beat.to === 'black' ? 1 : 0,
      alpha: this.fade.alpha,
      t: 0,
      duration,
      active: duration > 0,
    };
  }

  _updateFade(dt) {
    const fade = this.fade;
    if (!fade.active) return;
    fade.t = Math.min(fade.duration, fade.t + dt);
    const progress = fade.duration > 0 ? fade.t / fade.duration : 1;
    fade.alpha = fade.from + (fade.target - fade.from) * progress;
    if (fade.t >= fade.duration) {
      fade.alpha = fade.target;
      fade.active = false;
    }
  }

  /** 场景层回调：推进整个演出。dt 为秒，内部不做真实时间采样。 */
  update(dt = 0) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    this.time += step;
    this.dialogue.update(step);
    this._updateFade(step);
    if (this.state !== 'playing') return this;

    if (this.activeCamera && this.activeCamera.duration > 0) {
      const active = this.activeCamera;
      active.elapsed = Math.min(active.duration, active.elapsed + step);
      this.handlers.camera(active.beat, active.elapsed / active.duration, this);
      if (active.elapsed >= active.duration) this.activeCamera = null;
    }

    if (this.waiting === 'duration' || this.waiting === 'qte') {
      this.timer -= step;
      if (this.timer > 0) return this;
      if (this.waiting === 'qte') this._emit('qte-timeout', { beat: this.beat });
      this.waiting = 'auto';
      this.timer = 0;
    }
    if (this.waiting === 'auto') this._process();
    return this;
  }

  /**
   * 对话推进：打字机未完成时先跳过打字机；已完成则进入下一节拍。
   * 返回 true 表示本次调用消耗了输入。
   */
  advance() {
    if (this.state !== 'playing' || this.waiting !== 'dialogue') return false;
    if (!this.dialogue.isComplete) {
      this.dialogue.skipTypewriter();
      return true;
    }
    this.dialogue.hide();
    this.waiting = 'auto';
    this._process();
    return true;
  }

  /** 选择选项：index 越界返回 null；next 指向的场景不存在时抛错（校验期应已拦截）。 */
  choose(index) {
    if (this.state !== 'playing' || this.waiting !== 'choice' || !this.dialogue.choice) return null;
    const option = this.dialogue.choice.options[index];
    if (!option) return null;
    const choiceBeat = this.beat;
    this.dialogue.hide();
    this._emit('choice-select', {
      index,
      option,
      options: choiceBeat ? choiceBeat.options : [],
      sceneId: this.sceneId,
    });
    this.waiting = 'auto';
    if (option.next) this._enterScene(option.next);
    else this._process();
    return option;
  }

  /** 视频节拍播完后由场景层调用。 */
  endVideo() {
    if (this.state !== 'playing' || this.waiting !== 'video') return false;
    this.waiting = 'auto';
    this._process();
    return true;
  }

  /** qte 响应：resolveQte(true/false) 提前结束时间窗；超时由 update 自动继续。 */
  resolveQte(success) {
    if (this.state !== 'playing' || this.waiting !== 'qte') return false;
    this._emit('qte-result', { success: !!success, beat: this.beat });
    this.waiting = 'auto';
    this.timer = 0;
    this._process();
    return true;
  }

  /** 跳过整段演出：立即结束并触发 onEnd({skipped:true})。 */
  skip() {
    if (this.state !== 'playing') return false;
    this._finish({ skipped: true, reason: 'skip' });
    return true;
  }

  _finish(info = {}) {
    if (this._finished) return;
    this._finished = true;
    this.state = 'ended';
    this.waiting = 'auto';
    this.activeCamera = null;
    this.timer = 0;
    this.dialogue.hide();
    const payload = {
      sceneId: this.sceneId,
      skipped: !!(info && info.skipped),
      reason: (info && info.reason) || 'end',
      time: this.time,
      stats: Object.assign({}, this.stats),
    };
    this._emit('end', payload);
    if (this.onEnd) this.onEnd(payload);
  }

  /** 画对话框 + fade 黑幕。letterbox 由 DialogueBox.draw 负责。 */
  draw(r) {
    if (!r) return this;
    this.dialogue.draw(r);
    if (this.fade.alpha > 0.001) {
      const width = r.width || this.dialogue.width;
      const height = r.height || this.dialogue.height;
      if (typeof r.rect === 'function') r.rect(0, 0, width, height, '#000000', this.fade.alpha);
    }
    return this;
  }

  /** 便捷：把点击位置转给对话框热区（需先 draw 或 layout 过）。 */
  hitTest(x, y) {
    return this.dialogue.hitTest(x, y);
  }
}

export default CutscenePlayer;

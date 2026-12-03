/**
 * engine/render/dialogue.js — 对话框（DialogueBox）：纯状态 + 绘制，不读输入。
 *
 * 设计约束：
 *  - 只暴露状态与绘制：show/update/skipTypewriter/showChoice/layout/draw/hitTest；
 *    输入由场景层处理（Input 在 scene.update 里读，点击位置交给 hitTest）。
 *  - typewriter 由 update(dt) 确定性推进（cps），不依赖真实时间；instant 直接全显。
 *  - 支持 CJK 自动换行（wrapText）、名字条、立绘帧名或 null、letterbox 上下黑边、
 *    继续指示（闪烁由内部 time 驱动）、选项按钮 + 热区。
 *  - 无 DOM 依赖：Node 下用 @napi-rs/canvas 的 Renderer 也能画（见 test/dialogue.test.js）。
 */

/**
 * 按宽度折行。中英文混排：ASCII 单词尽量不拆，CJK 逐字可断，
 强制换行。
 * measure(str, size?) => 像素宽度；缺省用估算函数（测试/无渲染环境）。
 */
export function wrapText(text, maxWidth, measure, options = {}) {
  const raw = text == null ? '' : String(text);
  const width = Math.max(1, Number(maxWidth) || 1);
  const fontSize = options.fontSize || 14;
  const measureFn = typeof measure === 'function' ? measure : (line) => line.length * fontSize * 0.55;
  const lines = [];
  const paragraphs = raw.split(/\r?\n/);
  const tokensOf = (paragraph) => paragraph.match(/[A-Za-z0-9][A-Za-z0-9'’_\-.]*|\s+|([\s\S])/g) || [];
  for (const paragraph of paragraphs) {
    if (paragraph === '') {
      lines.push('');
      continue;
    }
    let line = '';
    for (const token of tokensOf(paragraph)) {
      if (/^\s+$/.test(token)) {
        if (line && !line.endsWith(' ')) line += ' ';
        continue;
      }
      if (!line && measureFn(token) <= width) {
        line = token;
        continue;
      }
      if (line && measureFn(line + token) <= width) {
        line += token;
        continue;
      }
      if (measureFn(token) > width && token.length > 1) {
        if (line) lines.push(line.replace(/\s+$/, ''));
        line = '';
        for (const char of token) {
          if (line && measureFn(line + char) > width) {
            lines.push(line);
            line = char;
          } else {
            line += char;
          }
        }
        continue;
      }
      lines.push(line.replace(/\s+$/, ''));
      line = token;
    }
    lines.push(line.replace(/\s+$/, ''));
  }
  return lines;
}

const DEFAULT_COLORS = {
  panel: 'rgba(11, 18, 34, 0.88)',
  border: 'rgba(94, 231, 255, 0.55)',
  name: '#ffd166',
  nameBg: 'rgba(16, 26, 46, 0.95)',
  nameBorder: 'rgba(255, 209, 102, 0.7)',
  text: '#e8f0ff',
  dim: 'rgba(232, 240, 255, 0.6)',
  option: 'rgba(29, 59, 110, 0.95)',
  optionActive: 'rgba(94, 231, 255, 0.28)',
  optionBorder: '#5ee7ff',
  letterbox: '#000000',
};

export class DialogueBox {
  constructor(options = {}) {
    this.width = options.width || 360;
    this.height = options.height || 640;
    this.fontSize = options.fontSize || 14;
    this.nameSize = options.nameSize || 12;
    this.choiceSize = options.choiceSize || 14;
    this.lineHeight = options.lineHeight || 20;
    this.padding = options.padding || 12;
    this.bottomGap = options.bottomGap == null ? 10 : options.bottomGap;
    this.cps = options.cps || 28;
    this.letterboxRatio = options.letterboxRatio == null ? 0.1 : options.letterboxRatio;
    this.portraitScale = options.portraitScale || 2;
    this.optionHeight = options.optionHeight || 28;
    this.colors = Object.assign({}, DEFAULT_COLORS, options.colors || {});

    this.visible = false;
    this.who = null;
    this.text = '';
    this.revealedFloat = 0;
    this.instant = false;
    this.speed = this.cps;
    this.voice = null;
    this.portrait = null;
    this.character = { who: null, expression: null, side: 'left' };
    this.letterboxOn = false;
    this.letterboxAmount = 0;
    this.choice = null;
    this.time = 0;
    this._layout = null;
  }

  get isComplete() {
    return this.revealedFloat >= this.text.length;
  }

  get revealedCount() {
    return Math.min(this.text.length, Math.floor(this.revealedFloat));
  }

  get visibleText() {
    return this.text.slice(0, this.revealedCount);
  }

  /** 显示一句台词；重置打字机。speed 为 cps，0 / 'instant' / instant:true 直接全显。 */
  show(beat = {}) {
    this.visible = true;
    this.who = beat.who == null ? null : String(beat.who);
    this.text = beat.text == null ? '' : String(beat.text);
    const speed = beat.speed;
    this.instant = beat.instant === true || speed === 0 || speed === 'instant';
    this.speed = Number.isFinite(speed) && speed > 0 ? speed : this.cps;
    this.revealedFloat = this.instant ? this.text.length : 0;
    this.voice = beat.voice == null ? null : String(beat.voice);
    if (Object.prototype.hasOwnProperty.call(beat, 'portrait')) {
      this.portrait = beat.portrait == null ? null : String(beat.portrait);
    }
    if (beat.who != null) this.character.who = String(beat.who);
    if (beat.expression != null) this.character.expression = String(beat.expression);
    this.choice = null;
    return this;
  }

  hide() {
    this.visible = false;
    this.choice = null;
    return this;
  }

  /** 立即显示整句（advance 跳过打字机时用）。 */
  skipTypewriter() {
    this.revealedFloat = this.text.length;
    this.instant = true;
    return this;
  }

  update(dt = 0) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    this.time += step;
    if (this.visible && !this.instant && !this.isComplete) {
      this.revealedFloat = Math.min(this.text.length, this.revealedFloat + this.speed * step);
    }
    const target = this.letterboxOn ? 1 : 0;
    if (this.letterboxAmount !== target) {
      const delta = target - this.letterboxAmount;
      const move = Math.min(Math.abs(delta), step * 6);
      this.letterboxAmount += Math.sign(delta) * move;
      if (Math.abs(target - this.letterboxAmount) < 0.001) this.letterboxAmount = target;
    }
    return this;
  }

  setLetterbox(on) {
    this.letterboxOn = !!on;
    return this;
  }

  setPortrait(frame, extras = {}) {
    if (frame !== undefined) this.portrait = frame == null ? null : String(frame);
    if (extras.who != null) this.character.who = String(extras.who);
    if (extras.expression != null) this.character.expression = String(extras.expression);
    if (extras.side != null) this.character.side = extras.side;
    return this;
  }

  setCharacter(who, expression, side) {
    if (who != null) this.character.who = String(who);
    if (expression != null) this.character.expression = String(expression);
    if (side != null) this.character.side = side;
    if (this.character.side !== 'right') this.character.side = this.character.side === 'center' ? 'center' : 'left';
    return this;
  }

  /** 选项：options [{text, next?}]。热区在 layout 后由 hitTest 暴露给场景层。 */
  showChoice(options, meta = {}) {
    this.choice = {
      title: meta.title == null ? null : String(meta.title),
      options: (Array.isArray(options) ? options : []).map((option) => ({
        text: option && option.text != null ? String(option.text) : '',
        next: option && option.next != null ? option.next : null,
      })),
      hover: -1,
      visible: true,
    };
    return this;
  }

  hideChoice() {
    this.choice = null;
    return this;
  }

  get hasChoice() {
    return !!(this.choice && this.choice.visible && this.choice.options.length > 0);
  }

  /** 把 story beat 映射到对话框状态（player 调用；纯数据，不读输入）。 */
  applyBeat(beat) {
    if (!beat || typeof beat !== 'object') return this;
    switch (beat.type) {
      case 'dialogue':
        this.show(beat);
        break;
      case 'portrait':
        this.setCharacter(beat.who, beat.expression, beat.side);
        break;
      case 'letterbox':
        this.setLetterbox(beat.on !== false);
        break;
      case 'choice':
        this.showChoice(beat.options, { title: beat.title });
        break;
      default:
        break;
    }
    return this;
  }

  /** 计算布局（用 r.measure 量文字）；draw 会调用，测试也可单独调用。 */
  layout(r) {
    const width = (r && r.width) || this.width;
    const height = (r && r.height) || this.height;
    this.width = width;
    this.height = height;
    const measure = (text, size) =>
      r && typeof r.measure === 'function' ? r.measure(text, size) : String(text).length * size * 0.55;

    const panelX = this.padding;
    const panelW = Math.max(40, width - this.padding * 2);
    const textMax = panelW - this.padding * 2;
    const lines = wrapText(this.text, textMax, (line) => measure(line, this.fontSize), { fontSize: this.fontSize });
    const barH = Math.round(height * this.letterboxRatio * this.letterboxAmount);
    const panelH = Math.max(60, lines.length * this.lineHeight + this.padding * 2 + 4);
    let panelY = height - barH - panelH - this.bottomGap;
    panelY = Math.max(this.padding, panelY);
    const panel = { x: panelX, y: panelY, w: panelW, h: panelH };

    const optionRects = [];
    if (this.hasChoice) {
      const gap = 6;
      const optionW = Math.round(width * 0.72);
      const optionX = Math.round((width - optionW) / 2);
      const total = this.choice.options.length * (this.optionHeight + gap) - gap;
      let optionY = Math.max(this.padding, panel.y - 12 - total);
      for (let i = 0; i < this.choice.options.length; i += 1) {
        optionRects.push({ x: optionX, y: optionY, w: optionW, h: this.optionHeight });
        optionY += this.optionHeight + gap;
      }
    }

    this._layout = { width, height, panel, lines, optionRects, barH, textMax };
    return this._layout;
  }

  /** 点/触位置 -> {type:'option',index,...} | {type:'advance'} | null。 */
  hitTest(x, y) {
    const layout = this._layout;
    if (!layout || !this.visible) return null;
    if (this.hasChoice) {
      for (let i = 0; i < layout.optionRects.length; i += 1) {
        const rect = layout.optionRects[i];
        if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
          return { type: 'option', index: i, option: this.choice.options[i], rect };
        }
      }
      return null;
    }
    const panel = layout.panel;
    if (x >= panel.x && x <= panel.x + panel.w && y >= panel.y && y <= panel.y + panel.h) {
      return { type: 'advance' };
    }
    return null;
  }

  /** 场景层每帧/指针移动时更新 hover，供选中态绘制。 */
  setHover(x, y) {
    if (!this.hasChoice) return this;
    this.choice.hover = -1;
    const layout = this._layout;
    if (layout) {
      for (let i = 0; i < layout.optionRects.length; i += 1) {
        const rect = layout.optionRects[i];
        if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) {
          this.choice.hover = i;
          break;
        }
      }
    }
    return this;
  }

  draw(r) {
    if (!r || !this.visible) return this;
    const layout = this.layout(r);
    const panel = layout.panel;
    const colors = this.colors;

    this._drawPortrait(r, panel);

    // 对话框底
    if (typeof r.roundRect === 'function') {
      r.roundRect(panel.x, panel.y, panel.w, panel.h, 8, colors.panel);
      r.rect(panel.x + 8, panel.y, panel.w - 16, 1, colors.border, 0.8);
    }

    // 名字条
    if (this.who) {
      const nameW = r.measure(this.who, this.nameSize, '600') + 20;
      const nameRect = { x: panel.x + 8, y: panel.y - 11, w: nameW, h: 22 };
      if (typeof r.roundRect === 'function') r.roundRect(nameRect.x, nameRect.y, nameRect.w, nameRect.h, 5, colors.nameBg);
      r.text(this.who, nameRect.x + nameRect.w / 2, nameRect.y + nameRect.h / 2, {
        size: this.nameSize,
        color: colors.name,
        align: 'center',
        baseline: 'middle',
        weight: '600',
      });
    }

    // 台词（按已显示字符切片）
    let remaining = this.revealedCount;
    let textY = panel.y + this.padding + this.fontSize;
    for (const line of layout.lines) {
      if (remaining <= 0) break;
      const visible = line.length <= remaining ? line : line.slice(0, remaining);
      remaining -= line.length;
      if (visible) {
        r.text(visible, panel.x + this.padding, textY, {
          size: this.fontSize,
          color: colors.text,
          baseline: 'alphabetic',
        });
      }
      textY += this.lineHeight;
    }

    // 继续指示（闪烁只由内部 time 决定，确定性）
    if (this.isComplete && !this.hasChoice) {
      const alpha = 0.55 + 0.45 * Math.abs(Math.sin(this.time * 3));
      const cx = panel.x + panel.w - this.padding - 5;
      const cy = panel.y + panel.h - 11;
      if (typeof r.polygon === 'function') {
        r.polygon([[cx - 5, cy - 4], [cx + 5, cy - 4], [cx, cy + 3]], colors.text, alpha);
      } else {
        r.text('▾', cx, cy, { size: 10, color: colors.text, align: 'center', baseline: 'middle', alpha });
      }
    }

    // 选项
    if (this.hasChoice) {
      if (this.choice.title) {
        r.text(this.choice.title, layout.width / 2, layout.optionRects[0].y - 10, {
          size: this.nameSize,
          color: colors.dim,
          align: 'center',
          baseline: 'middle',
        });
      }
      for (let i = 0; i < this.choice.options.length; i += 1) {
        const rect = layout.optionRects[i];
        const hovered = this.choice.hover === i;
        if (typeof r.roundRect === 'function') {
          r.roundRect(rect.x, rect.y, rect.w, rect.h, 8, hovered ? colors.optionActive : colors.option);
          r.rect(rect.x + 6, rect.y, 2, rect.h, colors.optionBorder, hovered ? 1 : 0.5);
        }
        r.text(this.choice.options[i].text, rect.x + rect.w / 2, rect.y + rect.h / 2, {
          size: this.choiceSize,
          color: colors.text,
          align: 'center',
          baseline: 'middle',
        });
      }
    }

    // letterbox 上下黑边最后画，压住画面边缘
    if (layout.barH > 0) {
      r.rect(0, 0, layout.width, layout.barH, colors.letterbox);
      r.rect(0, layout.height - layout.barH, layout.width, layout.barH, colors.letterbox);
    }
    return this;
  }

  _drawPortrait(r, panel) {
    if (!this.portrait || typeof r.sprite !== 'function') return;
    const side = this.character.side || 'left';
    const scale = this.portraitScale;
    const frame = r.assets && typeof r.assets.frame === 'function' ? r.assets.frame(this.portrait) : null;
    const frameW = frame ? frame.w * scale : 0;
    const frameH = frame ? frame.h * scale : 0;
    const x = side === 'right' ? this.width - this.padding - frameW / 2 : this.padding + frameW / 2;
    const y = panel.y - frameH / 2;
    r.sprite(this.portrait, x, y, { anchor: 'center', scale, alpha: 0.96 });
  }
}

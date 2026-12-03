export function joinUrl(base, file) {
  if (!base) return file;
  if (base.endsWith('/')) return base + file;
  return base + '/' + file;
}

function browserLoaders() {
  if (typeof window === 'undefined') return null;
  if (typeof fetch !== 'function') return null;
  return {
    fetchJson: async (url) => {
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw new Error('assets: HTTP ' + response.status + ' for ' + url);
      return response.json();
    },
    loadImage: (url) =>
      new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('assets: image failed ' + url));
        img.src = url;
      }),
  };
}

export class Assets {
  constructor(manifest, images, base) {
    this.manifest = manifest;
    this.images = images;
    this.base = base;
    this._frames = manifest.frames || {};
    this._audio = manifest.audio || {};
  }

  static async load(base, loaders = {}) {
    const defaults = browserLoaders();
    const fetchJson = loaders.fetchJson || (defaults && defaults.fetchJson);
    const loadImage = loaders.loadImage || (defaults && defaults.loadImage);
    if (!fetchJson || !loadImage) {
      throw new Error('Assets.load: pass fetchJson + loadImage loaders outside the browser');
    }
    const manifest = await fetchJson(joinUrl(base, 'atlas.json'));
    const images = {};
    await Promise.all(
      Object.entries(manifest.images || {}).map(async ([name, file]) => {
        images[name] = await loadImage(joinUrl(base, file));
      })
    );
    return new Assets(manifest, images, base);
  }

  frame(name) {
    const frame = this._frames[name];
    if (!frame) return null;
    const img = this.images[frame.image];
    if (!img) return null;
    return {
      img,
      x: frame.x,
      y: frame.y,
      w: frame.w,
      h: frame.h,
      ox: frame.ox == null ? frame.w / 2 : frame.ox,
      oy: frame.oy == null ? frame.h / 2 : frame.oy,
    };
  }

  hasFrame(name) {
    return Object.prototype.hasOwnProperty.call(this._frames, name);
  }

  audio(name) {
    return this._audio[name] || null;
  }

  get frameNames() {
    return Object.keys(this._frames);
  }
}

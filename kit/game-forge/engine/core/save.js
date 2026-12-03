function detectStorage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
  } catch (err) {
    return null;
  }
  return null;
}

// 版本化存档外壳判定：只有「对象 + 非负整数 __v + 自己的 data 字段」才算新格式，
// 其余（含旧存档里恰好有 __v 字段的裸对象）一律按旧格式处理，避免误判旧 JSON。
function isVersionedEnvelope(value) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && Number.isInteger(value.__v)
    && value.__v >= 0
    && Object.prototype.hasOwnProperty.call(value, 'data');
}

function resolveVersion(value, label) {
  const version = value === undefined ? 1 : value;
  if (!Number.isInteger(version) || version < 0) {
    throw new TypeError(label + ' 的 version 必须是 >= 0 的整数');
  }
  return version;
}

export class SaveStore {
  constructor({ namespace = 'gameforge', storage } = {}) {
    this.namespace = namespace;
    this._memory = new Map();
    // storage 显式传入时优先：传 null 可强制内存模式（Node/无 localStorage 环境测试用）；
    // 不传则保持原有能力检测行为。
    this._storage = storage === undefined ? detectStorage() : storage;
  }

  _key(key) {
    return this.namespace + ':' + key;
  }

  get(key, fallback = null) {
    const full = this._key(key);
    try {
      const raw = this._storage ? this._storage.getItem(full) : this._memory.get(full);
      if (raw == null) return fallback;
      return JSON.parse(raw);
    } catch (err) {
      return fallback;
    }
  }

  set(key, value) {
    const full = this._key(key);
    try {
      const raw = JSON.stringify(value);
      if (this._storage) this._storage.setItem(full, raw);
      else this._memory.set(full, raw);
      return true;
    } catch (err) {
      return false;
    }
  }

  delete(key) {
    const full = this._key(key);
    try {
      if (this._storage) this._storage.removeItem(full);
      else this._memory.delete(full);
      return true;
    } catch (err) {
      return false;
    }
  }

  clear() {
    try {
      if (this._storage) {
        const keys = [];
        for (let i = 0; i < this._storage.length; i += 1) {
          const key = this._storage.key(i);
          if (key && key.indexOf(this.namespace + ':') === 0) keys.push(key);
        }
        for (const key of keys) this._storage.removeItem(key);
      } else {
        this._memory.clear();
      }
      return true;
    } catch (err) {
      return false;
    }
  }

  // 写版本化存档（纯增量 API）：同一个 key 下存 { __v: version, data }。
  // - version 默认 1；非法 version 抛 TypeError（编程错误，不是存储错误）。
  // - value 无法进入 JSON（undefined / 循环引用 / BigInt 等）或存储抛错时返回 false，不抛。
  writeVersioned(key, value, options = {}) {
    const version = resolveVersion(options.version, 'writeVersioned');
    const valueType = typeof value;
    // 顶层 undefined/function/symbol 会被 JSON.stringify 丢掉 data 字段，直接判失败，
    // 保证写入的永远是完整信封（__v + data 都在），readVersioned 不会误判成旧存档。
    if (valueType === 'undefined' || valueType === 'function' || valueType === 'symbol') return false;
    const full = this._key(key);
    try {
      const raw = JSON.stringify({ __v: version, data: value });
      if (raw === undefined) return false;
      if (this._storage) this._storage.setItem(full, raw);
      else this._memory.set(full, raw);
      return true;
    } catch (err) {
      return false;
    }
  }

  // 读版本化存档（纯增量 API），永不因数据问题抛错：
  //   { __v: version, data }   -> data
  //   { __v: 旧版本, data }     -> migrate(data, 旧版本, version)
  //   旧存档裸值                -> migrate(裸值, 0, version)；没有 migrate/migrations 时原样返回
  //   缺失 / 损坏 JSON / 存储异常 / 比当前新的版本 -> defaultValue
  // - migrate(data, fromVersion, toVersion) 抛错或返回 undefined 时回退 defaultValue。
  // - 可选 migrations 对象按「来源版本」逐级迁移，如 { 1: (data) => v2数据, 2: (data) => v3数据 }；
  //   同时给出 migrate 时 migrate 优先。缺某一级迁移视为该级无变化。
  // - 读取不回写存储：迁移结果要落盘由调用方自己 writeVersioned。
  readVersioned(key, options = {}) {
    const version = resolveVersion(options.version, 'readVersioned');
    const defaultValue = options.defaultValue === undefined ? null : options.defaultValue;
    const migrate = options.migrate === undefined ? null : options.migrate;
    const migrations = options.migrations === undefined ? null : options.migrations;
    if (migrate !== null && typeof migrate !== 'function') {
      throw new TypeError('readVersioned 的 migrate 必须是函数');
    }
    if (migrations !== null && (typeof migrations !== 'object' || Array.isArray(migrations))) {
      throw new TypeError('readVersioned 的 migrations 必须是 { 来源版本: 迁移函数 } 对象');
    }
    const full = this._key(key);
    let parsed;
    try {
      const raw = this._storage ? this._storage.getItem(full) : this._memory.get(full);
      if (raw == null) return defaultValue;
      parsed = JSON.parse(raw);
    } catch (err) {
      return defaultValue;
    }
    try {
      if (isVersionedEnvelope(parsed)) {
        if (parsed.__v === version) return parsed.data;
        // 比当前代码新的存档不降级读取，避免丢字段：直接回退默认值，由调用方决定升级代码。
        if (parsed.__v > version) return defaultValue;
        return this._migrateValue(parsed.data, parsed.__v, version, migrate, migrations, defaultValue);
      }
      if (migrate === null && migrations === null) return parsed;
      return this._migrateValue(parsed, 0, version, migrate, migrations, defaultValue);
    } catch (err) {
      return defaultValue;
    }
  }

  _migrateValue(data, fromVersion, toVersion, migrate, migrations, defaultValue) {
    if (typeof migrate === 'function') {
      const migrated = migrate(data, fromVersion, toVersion);
      return migrated === undefined ? defaultValue : migrated;
    }
    if (migrations) {
      let current = data;
      for (let step = fromVersion; step < toVersion; step += 1) {
        const fn = migrations[step];
        if (typeof fn !== 'function') continue;
        const next = fn(current, step, step + 1);
        if (next === undefined) return defaultValue;
        current = next;
      }
      return current;
    }
    return defaultValue;
  }
}

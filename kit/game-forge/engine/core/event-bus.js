export class EventBus {
  constructor() {
    this._listeners = new Map();
  }

  on(event, fn) {
    let list = this._listeners.get(event);
    if (!list) {
      list = [];
      this._listeners.set(event, list);
    }
    list.push(fn);
    return () => this.off(event, fn);
  }

  once(event, fn) {
    const off = this.on(event, (...args) => {
      off();
      fn(...args);
    });
    return off;
  }

  off(event, fn) {
    const list = this._listeners.get(event);
    if (!list) return;
    const index = list.indexOf(fn);
    if (index >= 0) list.splice(index, 1);
    if (list.length === 0) this._listeners.delete(event);
  }

  emit(event, ...args) {
    const list = this._listeners.get(event);
    if (!list || list.length === 0) return;
    for (const fn of list.slice()) fn(...args);
  }

  clear() {
    this._listeners.clear();
  }
}

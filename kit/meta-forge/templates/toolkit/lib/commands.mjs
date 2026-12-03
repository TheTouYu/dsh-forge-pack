export const commands = {
  hello(name = 'world') {
    return 'hello ' + name;
  },
  status() {
    return { ok: true, version: '0.1.0' };
  }
};

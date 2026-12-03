export function greet(name = 'world') {
  return 'hello ' + name;
}

export function sum(values) {
  if (!Array.isArray(values)) throw new TypeError('sum(values) 需要数组');
  return values.reduce((total, value) => total + value, 0);
}

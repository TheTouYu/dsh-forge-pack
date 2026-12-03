// 粗略 token 估算（用于 HANDOFF/task pack 的上下文预算提示）：
// 中日韩字符 ≈ 1 token/字，ASCII 及其他字符 ≈ 0.25 token/字符，向上取整。
const CJK_RANGES = [
  [0x2e80, 0x9fff],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe4f],
  [0xff00, 0xffef],
  [0x3000, 0x303f],
  [0x1f000, 0x1faff],
];

export function isWideCodePoint(codePoint) {
  for (const [start, end] of CJK_RANGES) {
    if (codePoint >= start && codePoint <= end) return true;
  }
  return false;
}

export function estimateTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  let score = 0;
  for (const char of text) {
    score += isWideCodePoint(char.codePointAt(0)) ? 1 : 0.25;
  }
  return Math.ceil(score);
}

export function countLines(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

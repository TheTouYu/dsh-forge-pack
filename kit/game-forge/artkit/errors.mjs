// artkit 统一错误类型：所有失败都抛 ArtkitError，CLI 据此给中文提示并以非零退出码结束。
export class ArtkitError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ArtkitError';
    this.code = 'ARTKIT_ERROR';
  }
}

export function fail(message) {
  throw new ArtkitError(message);
}

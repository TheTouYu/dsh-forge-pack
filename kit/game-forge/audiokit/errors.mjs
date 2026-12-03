// audiokit 统一错误类型：所有失败都抛 AudiokitError，CLI 据此给中文提示并以非零退出码结束。
export class AudiokitError extends Error {
  constructor(message, code = 'AUDIOKIT_ERROR') {
    super(message);
    this.name = 'AudiokitError';
    this.code = code;
  }
}

export function fail(message, code) {
  throw new AudiokitError(message, code);
}

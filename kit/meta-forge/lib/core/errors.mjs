export class CliError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'CliError';
    this.exitCode = options.exitCode ?? 1;
    this.kind = options.kind ?? 'error';
  }
}

export function usageError(message) {
  return new CliError(message, { exitCode: 2, kind: 'usage' });
}

export function validationError(message) {
  return new CliError(message, { exitCode: 1, kind: 'validation' });
}

export function runtimeError(message) {
  return new CliError(message, { exitCode: 3, kind: 'runtime' });
}

export function isCliError(err) {
  return Boolean(err && err.name === 'CliError');
}

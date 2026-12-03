export class LabError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.name = 'LabError';
    this.exitCode = exitCode;
  }
}

export function usageError(message) {
  return new LabError(message, 2);
}

export function validationError(message) {
  return new LabError(message, 1);
}

export type AppErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_TRANSITION'
  | 'FILE_READ_FAILED'
  | 'FILE_WRITE_FAILED'
  | 'FILE_NOT_FOUND'
  | 'PARSE_FAILED'
  | 'CONVERSION_FAILED'
  | 'UNSUPPORTED_FORMAT'
  | 'IPC_UNAVAILABLE'
  | 'UNKNOWN_ERROR';

export interface AppError {
  readonly code: AppErrorCode;
  readonly message: string;
  readonly cause?: unknown;
}

export type Result<T, E = AppError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

export function createAppError(
  code: AppErrorCode,
  message: string,
  cause?: unknown,
): AppError {
  if (cause !== undefined) {
    return { code, message, cause };
  }
  return { code, message };
}

export function toAppError(
  error: unknown,
  fallbackCode: AppErrorCode = 'UNKNOWN_ERROR',
  fallbackMessage: string = 'An unexpected error occurred.',
): AppError {
  if (error instanceof Error) {
    return {
      code: fallbackCode,
      message: error.message || fallbackMessage,
      cause: error,
    };
  }
  return {
    code: fallbackCode,
    message: typeof error === 'string' && error.length > 0 ? error : fallbackMessage,
    cause: error,
  };
}

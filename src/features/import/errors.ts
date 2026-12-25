export class ImportError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ImportError';
  }
}

export function describeError(error: unknown, fallback: string): string {
  if (error instanceof ImportError) return error.message;
  if (error instanceof DOMException) {
    if (error.name === 'QuotaExceededError') {
      return 'Não há espaço suficiente no armazenamento deste dispositivo para concluir a operação.';
    }
    if (error.name === 'NotFoundError') {
      return 'O arquivo não foi encontrado no armazenamento local.';
    }
  }
  if (error instanceof Error && error.name === 'QuotaExceededError') {
    return 'Não há espaço suficiente no armazenamento deste dispositivo para concluir a operação.';
  }
  return fallback;
}

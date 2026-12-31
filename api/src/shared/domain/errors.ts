export type ErrorKind =
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'invalid'
  | 'too_many'
  | 'unavailable';

/** Recusa esperada de uma regra. `message` aparece para a pessoa: não pode ter detalhe interno. */
export class AppError extends Error {
  readonly kind: ErrorKind;
  readonly code: string;

  constructor(kind: ErrorKind, code: string, message: string) {
    super(message);
    this.name = 'AppError';
    this.kind = kind;
    this.code = code;
  }
}

/** Vale também para o que existe fora do alcance da pessoa: a resposta não diz a diferença. */
export function notFound(): AppError {
  return new AppError('not_found', 'NAO_ENCONTRADO', 'Não encontrado');
}

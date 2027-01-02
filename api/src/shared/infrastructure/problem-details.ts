import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AppError, type ErrorKind } from '../domain/errors.js';
import { isClosedPeriod, isDatabaseUnavailable } from './database-errors.js';

const STATUS: Record<ErrorKind, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  invalid: 422,
  too_many: 429,
  unavailable: 503,
};

export interface FieldError {
  field: string;
  code: string;
  message: string;
}

/** Entrada recusada pelo esquema da rota. */
export class InvalidInput extends Error {
  readonly fields: FieldError[];

  constructor(fields: FieldError[]) {
    super('Dados inválidos');
    this.fields = fields;
  }
}

/** Erro no formato RFC 9457 (07 api, seção 2). Nunca leva mensagem de biblioteca, SQL ou pilha. */
export function sendProblem(
  request: FastifyRequest,
  reply: FastifyReply,
  status: number,
  code: string,
  title: string,
  errors?: FieldError[],
): FastifyReply {
  return reply
    .code(status)
    .type('application/problem+json')
    .send({
      type: `https://dxca.dev/erros/${code.toLowerCase().replaceAll('_', '-')}`,
      title,
      status,
      code,
      instance: request.url.split('?')[0],
      trace_id: request.id,
      ...(errors && { errors }),
    });
}

export function registerProblemDetails(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) =>
    sendProblem(request, reply, 404, 'NAO_ENCONTRADO', 'Não encontrado'),
  );

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error instanceof AppError) {
      return sendProblem(request, reply, STATUS[error.kind], error.code, error.message);
    }
    if (error instanceof InvalidInput) {
      return sendProblem(request, reply, 422, 'DADOS_INVALIDOS', 'Dados inválidos', error.fields);
    }
    if (isDatabaseUnavailable(error)) {
      request.log.error({ code: error.code }, 'banco indisponível');
      return sendProblem(request, reply, 503, 'SISTEMA_INDISPONIVEL', 'O sistema não está pronto');
    }
    if (isClosedPeriod(error)) {
      return sendProblem(request, reply, 409, 'PERIODO_FECHADO', 'O mês deste lançamento já foi fechado');
    }
    const status = error.statusCode ?? 500;
    if (status === 429) {
      return sendProblem(
        request,
        reply,
        429,
        'LIMITE_EXCEDIDO',
        'Muitas tentativas em pouco tempo. Aguarde um minuto e tente de novo.',
      );
    }
    if (status >= 400 && status < 500) {
      return sendProblem(request, reply, status, 'REQUISICAO_INVALIDA', 'Requisição inválida');
    }
    request.log.error({ err: error }, 'erro inesperado');
    return sendProblem(request, reply, 500, 'ERRO_INTERNO', 'Erro interno');
  });
}

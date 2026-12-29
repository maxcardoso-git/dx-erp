import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/** Erro no formato RFC 9457 (07 api, seção 2). Nunca leva mensagem de biblioteca, SQL ou pilha. */
export function sendProblem(
  request: FastifyRequest,
  reply: FastifyReply,
  status: number,
  code: string,
  title: string,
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
    });
}

export function registerProblemDetails(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) =>
    sendProblem(request, reply, 404, 'NAO_ENCONTRADO', 'Não encontrado'),
  );

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error.validation) {
      return sendProblem(request, reply, 422, 'DADOS_INVALIDOS', 'Dados inválidos');
    }
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      return sendProblem(request, reply, status, 'REQUISICAO_INVALIDA', 'Requisição inválida');
    }
    request.log.error({ err: error }, 'erro inesperado');
    return sendProblem(request, reply, 500, 'ERRO_INTERNO', 'Erro interno');
  });
}

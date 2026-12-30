import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { Principal } from '../../../../shared/domain/access.js';
import { AppError } from '../../../../shared/domain/errors.js';
import {
  bearerToken,
  originOf,
  principalOf,
  type Authenticate,
  type RouteSchema,
} from '../../../../shared/infrastructure/http.js';
import type { Authentication, IssuedSession } from '../../application/authentication.js';
import { grantsOf } from '../../domain/user.js';
import * as schemas from './schemas.js';

/** `__Secure-`, e não `__Host-` como em 07 api: 03 segurança limita o cookie a /api/auth e vale mais. */
export const REFRESH_COOKIE = '__Secure-rt';
const COOKIE = { path: '/api/auth', httpOnly: true, secure: true, sameSite: 'strict' } as const;

const LOGIN_LIMIT = { max: 10, timeWindow: '1 minute' };
const tags = ['Acesso'];

function sessionBody(session: IssuedSession): z.infer<typeof schemas.session> {
  return { access_token: session.accessToken, expira_em: session.expiraEm.toISOString() };
}

function setCookie(reply: FastifyReply, session: IssuedSession): void {
  void reply.setCookie(REFRESH_COOKIE, session.refreshToken, { ...COOKIE, expires: session.expiraEm });
}

/** Outro site não consegue mandar este cabeçalho sem autorização do navegador. */
function requireCsrfHeader(request: FastifyRequest): void {
  if (!request.headers['x-csrf']) {
    throw new AppError('forbidden', 'ORIGEM_INVALIDA', 'Pedido recusado. Recarregue a página');
  }
}

export function registerAuthRoutes(
  app: FastifyInstance,
  authentication: Authentication,
  authenticate: Authenticate,
): void {
  /** A configuração do segundo fator aceita o token dado na entrada ou uma sessão já aberta. */
  const setupCredential = async (
    request: FastifyRequest,
    setupToken: string | undefined,
  ): Promise<{ setupToken: string } | { principal: Principal }> =>
    setupToken
      ? { setupToken }
      : { principal: await authenticate(bearerToken(request) ?? '', originOf(request)) };

  app.post<{ Body: z.infer<typeof schemas.loginBody> }>('/login', {
    config: { access: 'public', rateLimit: LOGIN_LIMIT },
    schema: {
      summary: 'Entrar',
      tags,
      body: schemas.loginBody,
      response: { 200: schemas.loginResponse },
    } satisfies RouteSchema,
    handler: async (request, reply): Promise<z.infer<typeof schemas.loginResponse>> => {
      const result = await authentication.login(request.body, originOf(request));
      if (result.status !== 'autenticado') {
        return { status: result.status, token_configuracao: result.setupToken };
      }
      setCookie(reply, result.sessao);
      return { status: result.status, ...sessionBody(result.sessao) };
    },
  });

  app.post('/refresh', {
    config: { access: 'public' },
    schema: {
      summary: 'Renovar a sessão. Exige o cabeçalho X-CSRF',
      tags,
      response: { 200: schemas.session },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      requireCsrfHeader(request);
      const current = request.cookies[REFRESH_COOKIE] ?? '';
      const session = await authentication.refresh(current, originOf(request));
      setCookie(reply, session);
      return sessionBody(session);
    },
  });

  app.post('/logout', {
    config: { access: 'public' },
    schema: {
      summary: 'Sair. Exige o cabeçalho X-CSRF',
      tags,
      response: { 204: schemas.empty },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      requireCsrfHeader(request);
      await authentication.logout(request.cookies[REFRESH_COOKIE] ?? '', originOf(request));
      return reply.clearCookie(REFRESH_COOKIE, COOKIE).code(204).send();
    },
  });

  // No corpo, e não no endereço como em 07 api: endereços ficam em registros, e 03 segurança proíbe.
  app.post<{ Body: z.infer<typeof schemas.acceptInviteBody> }>('/convites/aceitar', {
    config: { access: 'public', rateLimit: LOGIN_LIMIT },
    schema: {
      summary: 'Aceitar o convite e criar a senha',
      tags,
      body: schemas.acceptInviteBody,
      response: { 200: schemas.userResponse.pick({ email: true }) },
    } satisfies RouteSchema,
    handler: async ({ body, ...request }) =>
      authentication.acceptInvite(
        body.convite,
        { nome: body.nome, senha: body.senha },
        originOf(request as FastifyRequest),
      ),
  });

  app.post<{ Body: z.infer<typeof schemas.setupBody> }>('/2fa/setup', {
    config: { access: 'public', rateLimit: LOGIN_LIMIT },
    schema: {
      summary: 'Começar a configurar o segundo fator',
      tags,
      body: schemas.setupBody,
      response: { 200: schemas.setupResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      authentication.startTotp(
        await setupCredential(request, request.body.token_configuracao),
        originOf(request),
      ),
  });

  app.post<{ Body: z.infer<typeof schemas.confirmSetupBody> }>('/2fa/confirm', {
    config: { access: 'public', rateLimit: LOGIN_LIMIT },
    schema: {
      summary: 'Ativar o segundo fator e entrar',
      tags,
      body: schemas.confirmSetupBody,
      response: { 200: schemas.recoveryResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const { codigosRecuperacao, sessao } = await authentication.confirmTotp(
        await setupCredential(request, request.body.token_configuracao),
        request.body.codigo,
        originOf(request),
      );
      setCookie(reply, sessao);
      return { codigos_recuperacao: codigosRecuperacao, ...sessionBody(sessao) };
    },
  });

  app.get('/me', {
    config: { access: 'authenticated' },
    schema: {
      summary: 'Pessoa, empresa e permissões da sessão',
      tags,
      response: { 200: schemas.meResponse },
    } satisfies RouteSchema,
    handler: async (request): Promise<z.infer<typeof schemas.meResponse>> => {
      const { user, empresa } = await authentication.me(principalOf(request));
      return {
        usuario: schemas.toUserResponse(user),
        empresa: { id: user.empresaId, razao_social: empresa },
        permissoes: grantsOf(user).map((grant) => ({
          permissao: grant.permissao,
          escopo_tipo: grant.escopoTipo,
          escopo_ids: grant.escopoIds,
        })),
      };
    },
  });

  app.get('/sessoes', {
    config: { access: 'authenticated' },
    schema: {
      summary: 'Sessões abertas da própria pessoa',
      tags,
      response: { 200: schemas.sessionList },
    } satisfies RouteSchema,
    handler: async (request) => {
      const principal = principalOf(request);
      const sessions = await authentication.listOwnSessions(principal);
      return schemas.toSessionList(sessions, principal.sessaoId);
    },
  });

  app.delete<{ Params: z.infer<typeof schemas.idParams> }>('/sessoes/:id', {
    config: { access: 'authenticated' },
    schema: {
      summary: 'Encerrar uma sessão da própria pessoa',
      tags,
      params: schemas.idParams,
      response: { 204: schemas.empty },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      await authentication.revokeOwnSession(principalOf(request), request.params.id, originOf(request));
      return reply.code(204).send();
    },
  });
}

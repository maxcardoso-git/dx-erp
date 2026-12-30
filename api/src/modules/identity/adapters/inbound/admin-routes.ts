import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { PERMISSIONS } from '../../../../shared/domain/access.js';
import { originOf, principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import type { ProfileInput, UserAdministration } from '../../application/user-administration.js';
import * as schemas from './schemas.js';

type IdParams = z.infer<typeof schemas.idParams>;

const users = ['Usuários'];
const profiles = ['Perfis'];

function toProfileInput(body: z.infer<typeof schemas.profileBody>): ProfileInput {
  return { nome: body.nome, exigeTotp: body.exige_segundo_fator, permissoes: body.permissoes };
}

/** Rotas de 07 api, seção 4: usuários, perfis e permissões. */
export function registerIdentityAdminRoutes(app: FastifyInstance, administration: UserAdministration): void {
  app.get<{ Querystring: z.infer<typeof schemas.pageQuery> }>('/usuarios', {
    config: { access: 'identity:usuario:read' },
    schema: {
      summary: 'Listar as pessoas da empresa',
      tags: users,
      querystring: schemas.pageQuery,
      response: { 200: schemas.userPage },
    } satisfies RouteSchema,
    handler: async (request): Promise<z.infer<typeof schemas.userPage>> => {
      const { limit, cursor } = request.query;
      const found = await administration.list(principalOf(request), { limit, cursor });
      return {
        items: found.map(schemas.toUserResponse),
        next_cursor: found.length === limit ? (found.at(-1)?.id ?? null) : null,
      };
    },
  });

  app.post<{ Body: z.infer<typeof schemas.inviteBody> }>('/usuarios', {
    config: { access: 'identity:usuario:create' },
    schema: {
      summary: 'Convidar uma pessoa',
      tags: users,
      body: schemas.inviteBody,
      response: { 201: schemas.userResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const { nome, email, perfis } = request.body;
      const user = await administration.invite(
        principalOf(request),
        { nome, email, perfis: schemas.toScopedProfiles(perfis) },
        originOf(request),
      );
      return reply.code(201).send(schemas.toUserResponse(user));
    },
  });

  app.get<{ Params: IdParams }>('/usuarios/:id', {
    config: { access: 'identity:usuario:read' },
    schema: {
      summary: 'Ver uma pessoa',
      tags: users,
      params: schemas.idParams,
      response: { 200: schemas.userResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      schemas.toUserResponse(await administration.get(principalOf(request), request.params.id)),
  });

  app.patch<{ Params: IdParams; Body: z.infer<typeof schemas.changeProfilesBody> }>('/usuarios/:id', {
    config: { access: 'identity:usuario:update' },
    schema: {
      summary: 'Trocar os perfis de uma pessoa',
      tags: users,
      params: schemas.idParams,
      body: schemas.changeProfilesBody,
      response: { 200: schemas.userResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const user = await administration.changeProfiles(
        principalOf(request),
        request.params.id,
        schemas.toScopedProfiles(request.body.perfis),
        originOf(request),
      );
      return schemas.toUserResponse(user);
    },
  });

  const actions = [
    ['reenviar-convite', 'Enviar outro convite', 'identity:usuario:create', 'resendInvite'],
    ['bloquear', 'Bloquear uma pessoa', 'identity:usuario:update', 'block'],
    ['desbloquear', 'Desbloquear uma pessoa', 'identity:usuario:update', 'unblock'],
    ['redefinir-2fa', 'Apagar o segundo fator de uma pessoa', 'identity:usuario:update', 'resetTotp'],
  ] as const;
  for (const [path, summary, access, action] of actions) {
    app.post<{ Params: IdParams }>(`/usuarios/:id/${path}`, {
      config: { access },
      schema: {
        summary,
        tags: users,
        params: schemas.idParams,
        response: { 204: schemas.empty },
      } satisfies RouteSchema,
      handler: async (request, reply) => {
        await administration[action](principalOf(request), request.params.id, originOf(request));
        return reply.code(204).send();
      },
    });
  }

  app.get<{ Params: IdParams }>('/usuarios/:id/sessoes', {
    config: { access: 'identity:usuario:read' },
    schema: {
      summary: 'Sessões abertas de uma pessoa',
      tags: users,
      params: schemas.idParams,
      response: { 200: schemas.sessionList },
    } satisfies RouteSchema,
    handler: async (request) => {
      const principal = principalOf(request);
      const sessions = await administration.listSessions(principal, request.params.id);
      return schemas.toSessionList(sessions, principal.sessaoId);
    },
  });

  app.delete<{ Params: IdParams }>('/usuarios/:id/sessoes', {
    config: { access: 'identity:sessao:admin' },
    schema: {
      summary: 'Encerrar todas as sessões de uma pessoa',
      tags: users,
      params: schemas.idParams,
      response: { 204: schemas.empty },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      await administration.revokeSessions(principalOf(request), request.params.id, originOf(request));
      return reply.code(204).send();
    },
  });

  app.get('/perfis', {
    config: { access: 'identity:perfil:read' },
    schema: {
      summary: 'Listar os perfis',
      tags: profiles,
      response: { 200: schemas.profileList },
    } satisfies RouteSchema,
    handler: async (request) => {
      const found = await administration.listProfiles(principalOf(request));
      return { items: found.map(schemas.toProfileResponse) };
    },
  });

  app.post<{ Body: z.infer<typeof schemas.profileBody> }>('/perfis', {
    config: { access: 'identity:perfil:admin' },
    schema: {
      summary: 'Criar um perfil',
      tags: profiles,
      body: schemas.profileBody,
      response: { 201: schemas.profileResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const profile = await administration.createProfile(
        principalOf(request),
        toProfileInput(request.body),
        originOf(request),
      );
      return reply.code(201).send(schemas.toProfileResponse(profile));
    },
  });

  app.put<{ Params: IdParams; Body: z.infer<typeof schemas.profileBody> }>('/perfis/:id', {
    config: { access: 'identity:perfil:admin' },
    schema: {
      summary: 'Alterar um perfil',
      tags: profiles,
      params: schemas.idParams,
      body: schemas.profileBody,
      response: { 200: schemas.profileResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const profile = await administration.updateProfile(
        principalOf(request),
        request.params.id,
        toProfileInput(request.body),
        originOf(request),
      );
      return schemas.toProfileResponse(profile);
    },
  });

  app.get('/permissoes', {
    config: { access: 'identity:perfil:read' },
    schema: {
      summary: 'Permissões que um perfil pode ter',
      tags: profiles,
      response: { 200: schemas.permissionList },
    } satisfies RouteSchema,
    handler: async () => ({ items: PERMISSIONS }),
  });
}

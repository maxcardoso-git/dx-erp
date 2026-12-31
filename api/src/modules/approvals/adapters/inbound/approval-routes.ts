import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { idParams, nextCursor, pageQuery } from '../../../../shared/infrastructure/http-schemas.js';
import { originOf, principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import type { ApprovalRequests } from '../../application/approval-requests.js';
import type { ApprovalRules } from '../../application/approval-rules.js';
import * as schemas from './schemas.js';

type IdParams = z.infer<typeof idParams>;
type PageQuery = z.infer<typeof pageQuery>;

/** Alçadas (07 api, seção 4). */
export function registerApprovalRuleRoutes(app: FastifyInstance, rules: ApprovalRules): void {
  const tags = ['Alçadas'];

  app.get('/alcadas', {
    config: { access: 'approvals:alcada:read' },
    schema: {
      summary: 'Listar as alçadas, por documento e valor',
      tags,
      response: { 200: schemas.ruleList },
    } satisfies RouteSchema,
    handler: async (request) => ({
      items: (await rules.list(principalOf(request))).map(schemas.toRuleResponse),
    }),
  });

  app.get<{ Params: IdParams }>('/alcadas/:id', {
    config: { access: 'approvals:alcada:read' },
    schema: {
      summary: 'Ver uma alçada',
      tags,
      params: idParams,
      response: { 200: schemas.ruleResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      schemas.toRuleResponse(await rules.get(principalOf(request), request.params.id)),
  });

  app.post<{ Body: z.infer<typeof schemas.ruleBody> }>('/alcadas', {
    config: { access: 'approvals:alcada:admin' },
    schema: {
      summary: 'Criar uma alçada',
      tags,
      body: schemas.ruleBody,
      response: { 201: schemas.ruleResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const input = schemas.toRuleInput(request.body);
      const rule = await rules.create(principalOf(request), input, originOf(request));
      return reply.code(201).send(schemas.toRuleResponse(rule));
    },
  });

  app.put<{ Params: IdParams; Body: z.infer<typeof schemas.ruleBody> }>('/alcadas/:id', {
    config: { access: 'approvals:alcada:admin' },
    schema: {
      summary: 'Alterar uma alçada. Pedidos já abertos seguem a anterior',
      tags,
      params: idParams,
      body: schemas.ruleBody,
      response: { 200: schemas.ruleResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const input = schemas.toRuleInput(request.body);
      const { id } = request.params;
      return schemas.toRuleResponse(await rules.replace(principalOf(request), id, input, originOf(request)));
    },
  });
}

/** Pendências e decisões (07 api, seção 5). */
export function registerApprovalRequestRoutes(app: FastifyInstance, requests: ApprovalRequests): void {
  const tags = ['Aprovações'];

  app.get<{ Querystring: PageQuery }>('/aprovacoes/pendentes', {
    config: { access: 'approvals:solicitacao:read' },
    schema: {
      summary: 'Listar os pedidos que a pessoa pode decidir agora, do mais antigo ao mais novo',
      tags,
      querystring: pageQuery,
      response: { 200: schemas.requestPage },
    } satisfies RouteSchema,
    handler: async (request) => {
      const found = await requests.listMine(principalOf(request), request.query);
      return {
        items: found.map(schemas.toRequestResponse),
        next_cursor: nextCursor(found, request.query.limit),
      };
    },
  });

  app.post<{ Params: IdParams; Body: z.infer<typeof schemas.decisionBody> }>('/aprovacoes/:id/decidir', {
    config: { access: 'approvals:solicitacao:decide' },
    schema: {
      summary: 'Aprovar, recusar ou devolver um pedido',
      tags,
      params: idParams,
      body: schemas.decisionBody,
      response: { 200: schemas.requestResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const { decisao, motivo = null, version } = request.body;
      const { id } = request.params;
      const command = { decisao, motivo, version };
      return schemas.toRequestResponse(
        await requests.decide(principalOf(request), id, command, originOf(request)),
      );
    },
  });
}

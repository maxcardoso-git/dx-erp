import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { idParams, nextCursor } from '../../../../shared/infrastructure/http-schemas.js';
import { originOf, principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import type { ContractRegistry } from '../../application/contract-registry.js';
import * as schemas from './schemas.js';

type IdParams = z.infer<typeof idParams>;

const PATH = '/contratos';
const tags = ['Contratos'];
const STATUS_CHANGES = {
  suspender: 'Suspender um contrato',
  reativar: 'Reativar um contrato suspenso',
  encerrar: 'Encerrar um contrato',
  cancelar: 'Cancelar um contrato',
} as const;

/** Rotas de 07 api para contratos, aditivos e receita prevista. */
export function registerContractRoutes(app: FastifyInstance, contracts: ContractRegistry): void {
  registerDraftRoutes(app, contracts);
  registerStatusRoutes(app, contracts);
  registerVersionRoutes(app, contracts);
}

function registerDraftRoutes(app: FastifyInstance, contracts: ContractRegistry): void {
  app.get<{ Querystring: z.infer<typeof schemas.contractQuery> }>(PATH, {
    config: { access: 'contracts:contrato:read' },
    schema: {
      summary: 'Listar os contratos que a pessoa alcança',
      tags,
      querystring: schemas.contractQuery,
      response: { 200: schemas.contractPage },
    } satisfies RouteSchema,
    handler: async (request) => {
      const found = await contracts.list(principalOf(request), request.query);
      return {
        items: found.map(schemas.toContractResponse),
        next_cursor: nextCursor(found, request.query.limit),
      };
    },
  });

  app.post<{ Body: z.infer<typeof schemas.contractBody> }>(PATH, {
    config: { access: 'contracts:contrato:create' },
    schema: {
      summary: 'Criar um contrato em rascunho, com a receita prevista',
      tags,
      body: schemas.contractBody,
      response: { 201: schemas.contractDetailResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const created = await contracts.create(
        principalOf(request),
        schemas.toNewContract(request.body),
        originOf(request),
      );
      return reply.code(201).send(schemas.toDetailResponse(created));
    },
  });

  app.get<{ Params: IdParams }>(`${PATH}/:id`, {
    config: { access: 'contracts:contrato:read' },
    schema: {
      summary: 'Ver um contrato',
      tags,
      params: idParams,
      response: { 200: schemas.contractDetailResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      schemas.toDetailResponse(await contracts.get(principalOf(request), request.params.id)),
  });

  app.patch<{ Params: IdParams; Body: z.infer<typeof schemas.changeBody> }>(`${PATH}/:id`, {
    config: { access: 'contracts:contrato:update' },
    schema: {
      summary: 'Alterar o rascunho de um contrato',
      tags,
      params: idParams,
      body: schemas.changeBody,
      response: { 200: schemas.contractDetailResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const changed = await contracts.update(
        principalOf(request),
        request.params.id,
        schemas.toContractChange(request.body),
        originOf(request),
      );
      return schemas.toDetailResponse(changed);
    },
  });
}

function registerStatusRoutes(app: FastifyInstance, contracts: ContractRegistry): void {
  app.post<{ Params: IdParams; Body: z.infer<typeof schemas.submitBody> }>(`${PATH}/:id/submeter`, {
    config: { access: 'contracts:contrato:update' },
    schema: {
      summary: 'Enviar um contrato para aprovação',
      tags,
      params: idParams,
      body: schemas.submitBody,
      response: { 200: schemas.contractDetailResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const { id } = request.params;
      const sent = await contracts.submit(principalOf(request), id, request.body.version, originOf(request));
      return schemas.toDetailResponse(sent);
    },
  });

  for (const transition of Object.keys(STATUS_CHANGES) as Array<keyof typeof STATUS_CHANGES>) {
    app.post<{ Params: IdParams; Body: z.infer<typeof schemas.statusBody> }>(`${PATH}/:id/${transition}`, {
      config: { access: 'contracts:contrato:admin' },
      schema: {
        summary: STATUS_CHANGES[transition],
        tags,
        params: idParams,
        body: schemas.statusBody,
        response: { 200: schemas.contractDetailResponse },
      } satisfies RouteSchema,
      handler: async (request) => {
        const changed = await contracts.changeStatus(
          principalOf(request),
          request.params.id,
          transition,
          request.body,
          originOf(request),
        );
        return schemas.toDetailResponse(changed);
      },
    });
  }
}

function registerVersionRoutes(app: FastifyInstance, contracts: ContractRegistry): void {
  app.get<{ Params: IdParams }>(`${PATH}/:id/aditivos`, {
    config: { access: 'contracts:contrato:read' },
    schema: {
      summary: 'Listar os aditivos de um contrato',
      tags,
      params: idParams,
      response: { 200: schemas.amendmentList },
    } satisfies RouteSchema,
    handler: async (request) => {
      const found = await contracts.amendments(principalOf(request), request.params.id);
      return { items: found.map(schemas.toAmendmentResponse) };
    },
  });

  app.post<{ Params: IdParams; Body: z.infer<typeof schemas.amendmentBody> }>(`${PATH}/:id/aditivos`, {
    config: { access: 'contracts:aditivo:create' },
    schema: {
      summary: 'Criar um aditivo e enviá-lo para aprovação',
      tags,
      params: idParams,
      body: schemas.amendmentBody,
      response: { 201: schemas.amendmentResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const created = await contracts.amend(
        principalOf(request),
        request.params.id,
        schemas.toNewAmendment(request.body),
        originOf(request),
      );
      return reply.code(201).send(schemas.toAmendmentResponse(created));
    },
  });

  app.get<{ Params: IdParams }>(`${PATH}/:id/cronogramas`, {
    config: { access: 'contracts:contrato:read' },
    schema: {
      summary: 'Ver todas as versões da receita prevista, da original à atual',
      tags,
      params: idParams,
      response: { 200: schemas.scheduleList },
    } satisfies RouteSchema,
    handler: async (request) => {
      const found = await contracts.schedules(principalOf(request), request.params.id);
      return { items: found.map(schemas.toScheduleResponse) };
    },
  });
}

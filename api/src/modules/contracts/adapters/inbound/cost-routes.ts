import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { idParams } from '../../../../shared/infrastructure/http-schemas.js';
import { originOf, principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import type { CostRegistry } from '../../application/cost-registry.js';
import { costsBody, costsResponse, marginResponse, toCostsResponse, toMarginResponse } from './cost-schemas.js';
import { toCosts } from './schemas.js';

type IdParams = z.infer<typeof idParams>;

const PATH = '/contratos/:id';
const tags = ['Contratos'];

/** Rotas do plano de custos e da margem de um contrato. */
export function registerCostRoutes(app: FastifyInstance, costs: CostRegistry): void {
  app.get<{ Params: IdParams }>(`${PATH}/custos`, {
    config: { access: 'contracts:margem:read' },
    schema: {
      summary: 'Ver todas as versões do plano de custos, da original à atual',
      tags,
      params: idParams,
      response: { 200: costsResponse },
    } satisfies RouteSchema,
    handler: async (request) => toCostsResponse(await costs.plans(principalOf(request), request.params.id)),
  });

  app.put<{ Params: IdParams; Body: z.infer<typeof costsBody> }>(`${PATH}/custos`, {
    config: { access: 'contracts:custo:update' },
    schema: {
      summary: 'Trocar o plano de custos do rascunho de um contrato',
      tags,
      params: idParams,
      body: costsBody,
      response: { 200: costsResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const change = { version: request.body.version, itens: toCosts(request.body.itens) };
      const { id } = request.params;
      return toCostsResponse(await costs.replace(principalOf(request), id, change, originOf(request)));
    },
  });

  app.get<{ Params: IdParams }>(`${PATH}/margem`, {
    config: { access: 'contracts:margem:read' },
    schema: {
      summary: 'Comparar a margem original, a atual e a realizada, por mês e acumulada',
      tags,
      params: idParams,
      response: { 200: marginResponse },
    } satisfies RouteSchema,
    handler: async (request) => toMarginResponse(await costs.margin(principalOf(request), request.params.id)),
  });

  app.post<{ Params: IdParams }>(`${PATH}/margem/recalcular`, {
    config: { access: 'contracts:margem:recalcular' },
    schema: {
      summary: 'Refazer a margem guardada de um contrato',
      tags,
      params: idParams,
      response: { 200: marginResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      toMarginResponse(await costs.recalculate(principalOf(request), request.params.id, originOf(request))),
  });
}

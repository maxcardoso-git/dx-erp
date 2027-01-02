import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { idParams } from '../../../../shared/infrastructure/http-schemas.js';
import { originOf, principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import type { ForecastRegistry } from '../../application/forecast-registry.js';
import {
  forecastBody,
  forecastResponse,
  overviewResponse,
  toForecastResponse,
  toOverviewResponse,
  toRevision,
} from './forecast-schemas.js';

type IdParams = z.infer<typeof idParams>;

const PATH = '/contratos/:id/previsoes';
const tags = ['Contratos'];

/** Rotas da revisão mensal da previsão de um contrato. */
export function registerForecastRoutes(app: FastifyInstance, forecasts: ForecastRegistry): void {
  app.get<{ Params: IdParams }>(PATH, {
    config: { access: 'contracts:margem:read' },
    schema: {
      summary: 'Ver a previsão que vale hoje, mês a mês, e as revisões já feitas',
      tags,
      params: idParams,
      response: { 200: overviewResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      toOverviewResponse(await forecasts.overview(principalOf(request), request.params.id)),
  });

  app.post<{ Params: IdParams; Body: z.infer<typeof forecastBody> }>(PATH, {
    config: { access: 'contracts:previsao:update' },
    schema: {
      summary: 'Revisar a previsão e enviá-la para aprovação',
      tags,
      params: idParams,
      body: forecastBody,
      response: { 201: forecastResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const revision = toRevision(request.body);
      const created = await forecasts.revise(principalOf(request), request.params.id, revision, originOf(request));
      return reply.code(201).send(toForecastResponse(created));
    },
  });
}

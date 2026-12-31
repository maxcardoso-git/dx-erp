import swagger from '@fastify/swagger';
import type { FastifyInstance, FastifySchema } from 'fastify';
import { z } from 'zod';
import type { RouteSchema } from './http.js';

function toJson(schema: z.ZodType, io: 'input' | 'output'): Record<string, unknown> {
  const { $schema: _dialect, ...json } = z.toJSONSchema(schema, {
    io,
    override: ({ jsonSchema }) => {
      // O formato já diz o mesmo que a expressão, que é longa e muda com a versão do Zod.
      if (jsonSchema.format) delete jsonSchema.pattern;
    },
  });
  return json;
}

function describeRoute({ summary, tags, body, params, querystring, response }: RouteSchema): FastifySchema {
  return {
    summary,
    tags,
    ...(body && { body: toJson(body, 'input') }),
    ...(params && { params: toJson(params, 'input') }),
    ...(querystring && { querystring: toJson(querystring, 'input') }),
    response: Object.fromEntries(
      Object.entries(response).map(([status, item]) => [status, toJson(item, 'output')]),
    ),
  };
}

/** Descreve em OpenAPI as rotas de /api. O documento sai de `app.swagger()`. */
export function registerOpenApi(app: FastifyInstance): void {
  void app.register(swagger, {
    openapi: { openapi: '3.1.0', info: { title: 'Supply', version: '1' } },
    // Toda rota de /api é declarada com RouteSchema.
    transform: ({ schema, url }) => ({ schema: describeRoute(schema as unknown as RouteSchema), url }),
  });
}

import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { idParams, nextCursor, pageQuery } from '../../../../shared/infrastructure/http-schemas.js';
import { originOf, principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import type { PartnerRegistry } from '../../application/partner-registry.js';
import * as schemas from './schemas.js';

type IdParams = z.infer<typeof idParams>;

const GROUPS = [
  { group: 'cliente', path: '/clientes', tag: 'Clientes', um: 'um cliente', todos: 'os clientes' },
  {
    group: 'fornecedor',
    path: '/fornecedores',
    tag: 'Fornecedores e PJs',
    um: 'um fornecedor ou PJ',
    todos: 'os fornecedores e PJs',
  },
] as const;

/** Rotas de 07 api, seção 4: clientes, fornecedores e consulta de CNPJ. */
export function registerPartnerRoutes(app: FastifyInstance, partners: PartnerRegistry): void {
  for (const { group, path, tag, um, todos } of GROUPS) {
    app.get<{ Querystring: z.infer<typeof pageQuery> }>(path, {
      config: { access: `parties:${group}:read` },
      schema: {
        summary: `Listar ${todos}`,
        tags: [tag],
        querystring: pageQuery,
        response: { 200: schemas.partnerPage },
      } satisfies RouteSchema,
      handler: async (request) => {
        const found = await partners.list(principalOf(request), group, request.query);
        return {
          items: found.map(schemas.toPartnerResponse),
          next_cursor: nextCursor(found, request.query.limit),
        };
      },
    });

    app.get<{ Params: IdParams }>(`${path}/:id`, {
      config: { access: `parties:${group}:read` },
      schema: {
        summary: `Ver ${um}`,
        tags: [tag],
        params: idParams,
        response: { 200: schemas.partnerResponse },
      } satisfies RouteSchema,
      handler: async (request) =>
        schemas.toPartnerResponse(await partners.get(principalOf(request), group, request.params.id)),
    });

    app.patch<{ Params: IdParams; Body: z.infer<typeof schemas.changeBody> }>(`${path}/:id`, {
      config: { access: `parties:${group}:update` },
      schema: {
        summary: `Alterar ${um}`,
        tags: [tag],
        params: idParams,
        body: schemas.changeBody,
        response: { 200: schemas.partnerResponse },
      } satisfies RouteSchema,
      handler: async (request) => {
        const partner = await partners.update(
          principalOf(request),
          group,
          request.params.id,
          schemas.toPartnerChange(request.body),
          originOf(request),
        );
        return schemas.toPartnerResponse(partner);
      },
    });
  }

  app.post<{ Body: z.infer<typeof schemas.customerBody> }>('/clientes', {
    config: { access: 'parties:cliente:create' },
    schema: {
      summary: 'Cadastrar um cliente',
      tags: ['Clientes'],
      body: schemas.customerBody,
      response: { 201: schemas.partnerResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const partner = await partners.create(
        principalOf(request),
        'cliente',
        schemas.toNewPartner(request.body, 'CLIENTE'),
        originOf(request),
      );
      return reply.code(201).send(schemas.toPartnerResponse(partner));
    },
  });

  app.post<{ Body: z.infer<typeof schemas.supplierBody> }>('/fornecedores', {
    config: { access: 'parties:fornecedor:create' },
    schema: {
      summary: 'Cadastrar um fornecedor ou PJ',
      tags: ['Fornecedores e PJs'],
      body: schemas.supplierBody,
      response: { 201: schemas.partnerResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const partner = await partners.create(
        principalOf(request),
        'fornecedor',
        schemas.toNewPartner(request.body, request.body.papel),
        originOf(request),
      );
      return reply.code(201).send(schemas.toPartnerResponse(partner));
    },
  });

  app.get<{ Params: z.infer<typeof schemas.cnpjParams> }>('/cnpj/:cnpj', {
    config: { access: 'parties:parceiro:create' },
    schema: {
      summary: 'Consultar um CNPJ para preencher o cadastro',
      tags: ['Clientes', 'Fornecedores e PJs'],
      params: schemas.cnpjParams,
      response: { 200: schemas.cnpjResponse },
    } satisfies RouteSchema,
    handler: async (request): Promise<z.infer<typeof schemas.cnpjResponse>> => {
      const found = await partners.lookupCnpj(principalOf(request), request.params.cnpj);
      return { cnpj: found.cnpj, razao_social: found.razaoSocial, situacao: found.situacao };
    },
  });
}

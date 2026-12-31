import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { empty, idParams, nextCursor, pageQuery } from '../../../../shared/infrastructure/http-schemas.js';
import { originOf, principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import type { FinancialCatalog } from '../../application/financial-catalog.js';
import * as schemas from './schemas.js';

type IdParams = z.infer<typeof idParams>;
type PageQuery = z.infer<typeof pageQuery>;

/** Plano de contas, centros de custo e alíquotas (06 casos de uso, catalog). */
export function registerCatalogRoutes(app: FastifyInstance, catalog: FinancialCatalog): void {
  registerAccounts(app, catalog);
  registerCostCenters(app, catalog);
  registerTaxRates(app, catalog);
}

function registerAccounts(app: FastifyInstance, catalog: FinancialCatalog): void {
  const tags = ['Plano de contas'];

  app.get<{ Querystring: PageQuery }>('/plano-contas', {
    config: { access: 'catalog:plano:read' },
    schema: {
      summary: 'Listar as contas, na ordem do código',
      tags,
      querystring: pageQuery,
      response: { 200: schemas.accountPage },
    } satisfies RouteSchema,
    handler: async (request) => {
      const found = await catalog.listAccounts(principalOf(request), request.query);
      return {
        items: found.map(schemas.toAccountResponse),
        next_cursor: nextCursor(found, request.query.limit),
      };
    },
  });

  app.post<{ Body: z.infer<typeof schemas.accountBody> }>('/plano-contas', {
    config: { access: 'catalog:plano:admin' },
    schema: {
      summary: 'Criar uma conta',
      tags,
      body: schemas.accountBody,
      response: { 201: schemas.accountResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const input = schemas.toNewAccount(request.body);
      const account = await catalog.createAccount(principalOf(request), input, originOf(request));
      return reply.code(201).send(schemas.toAccountResponse(account));
    },
  });

  app.patch<{ Params: IdParams; Body: z.infer<typeof schemas.accountChangeBody> }>('/plano-contas/:id', {
    config: { access: 'catalog:plano:admin' },
    schema: {
      summary: 'Alterar ou inativar uma conta',
      tags,
      params: idParams,
      body: schemas.accountChangeBody,
      response: { 200: schemas.accountResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const change = schemas.toAccountChange(request.body);
      const { id } = request.params;
      return schemas.toAccountResponse(
        await catalog.updateAccount(principalOf(request), id, change, originOf(request)),
      );
    },
  });

  app.delete<{ Params: IdParams }>('/plano-contas/:id', {
    config: { access: 'catalog:plano:admin' },
    schema: {
      summary: 'Excluir uma conta que nunca foi usada',
      tags,
      params: idParams,
      response: { 204: empty },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      await catalog.deleteAccount(principalOf(request), request.params.id, originOf(request));
      return reply.code(204).send();
    },
  });
}

function registerCostCenters(app: FastifyInstance, catalog: FinancialCatalog): void {
  const tags = ['Centros de custo'];

  app.get<{ Querystring: PageQuery }>('/centros-custo', {
    config: { access: 'catalog:taxonomia:read' },
    schema: {
      summary: 'Listar os centros de custo, na ordem do código',
      tags,
      querystring: pageQuery,
      response: { 200: schemas.costCenterPage },
    } satisfies RouteSchema,
    handler: async (request) => {
      const items = await catalog.listCostCenters(principalOf(request), request.query);
      return { items, next_cursor: nextCursor(items, request.query.limit) };
    },
  });

  app.post<{ Body: z.infer<typeof schemas.costCenterBody> }>('/centros-custo', {
    config: { access: 'catalog:taxonomia:admin' },
    schema: {
      summary: 'Criar um centro de custo',
      tags,
      body: schemas.costCenterBody,
      response: { 201: schemas.costCenterResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const created = await catalog.createCostCenter(
        principalOf(request),
        request.body,
        originOf(request),
      );
      return reply.code(201).send(created);
    },
  });

  app.patch<{ Params: IdParams; Body: z.infer<typeof schemas.costCenterChangeBody> }>('/centros-custo/:id', {
    config: { access: 'catalog:taxonomia:admin' },
    schema: {
      summary: 'Alterar ou inativar um centro de custo',
      tags,
      params: idParams,
      body: schemas.costCenterChangeBody,
      response: { 200: schemas.costCenterResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      catalog.updateCostCenter(
        principalOf(request),
        request.params.id,
        schemas.toCostCenterChange(request.body),
        originOf(request),
      ),
  });
}

function registerTaxRates(app: FastifyInstance, catalog: FinancialCatalog): void {
  const tags = ['Alíquotas'];

  app.get<{ Querystring: PageQuery }>('/parametros-fiscais', {
    config: { access: 'catalog:fiscal:read' },
    schema: {
      summary: 'Listar as alíquotas, da mais nova para a mais antiga em cada imposto',
      tags,
      querystring: pageQuery,
      response: { 200: schemas.taxRatePage },
    } satisfies RouteSchema,
    handler: async (request) => {
      const found = await catalog.listTaxRates(principalOf(request), request.query);
      return {
        items: found.map(schemas.toTaxRateResponse),
        next_cursor: nextCursor(found, request.query.limit),
      };
    },
  });

  app.get<{ Params: IdParams }>('/parametros-fiscais/:id', {
    config: { access: 'catalog:fiscal:read' },
    schema: {
      summary: 'Ver uma alíquota',
      tags,
      params: idParams,
      response: { 200: schemas.taxRateResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      schemas.toTaxRateResponse(await catalog.getTaxRate(principalOf(request), request.params.id)),
  });

  app.post<{ Body: z.infer<typeof schemas.taxRateBody> }>('/parametros-fiscais', {
    config: { access: 'catalog:fiscal:admin' },
    schema: {
      summary: 'Criar uma alíquota',
      tags,
      body: schemas.taxRateBody,
      response: { 201: schemas.taxRateResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const input = schemas.toTaxRateInput(request.body);
      const rate = await catalog.createTaxRate(principalOf(request), input, originOf(request));
      return reply.code(201).send(schemas.toTaxRateResponse(rate));
    },
  });

  app.put<{ Params: IdParams; Body: z.infer<typeof schemas.taxRateBody> }>('/parametros-fiscais/:id', {
    config: { access: 'catalog:fiscal:admin' },
    schema: {
      summary: 'Corrigir ou encerrar uma alíquota',
      tags,
      params: idParams,
      body: schemas.taxRateBody,
      response: { 200: schemas.taxRateResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const input = schemas.toTaxRateInput(request.body);
      const { id } = request.params;
      return schemas.toTaxRateResponse(
        await catalog.replaceTaxRate(principalOf(request), id, input, originOf(request)),
      );
    },
  });
}

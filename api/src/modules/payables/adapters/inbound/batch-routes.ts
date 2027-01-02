import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { idParams, nextCursor, pageOf, pageQuery } from '../../../../shared/infrastructure/http-schemas.js';
import { idempotencyKey, originOf, principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import type { PaymentBatches } from '../../application/payment-batches.js';
import { BATCH_STATUSES, ITEM_STATUSES, refKey, type Batch } from '../../domain/batch.js';

type IdParams = z.infer<typeof idParams>;

const batchQuery = z.strictObject({ ...pageQuery.shape, status: z.enum(BATCH_STATUSES).optional() });

const batchBody = z.strictObject({
  conta_id: z.uuid().describe('A conta da empresa de onde sai o dinheiro'),
  data_pagamento: z.iso.date(),
  itens: z
    .array(z.strictObject({ titulo_id: z.uuid(), parcela: z.number().int().min(1) }))
    .min(1)
    .max(200)
    .refine(
      (items) =>
        new Set(items.map((item) => refKey({ tituloId: item.titulo_id, parcela: item.parcela }))).size ===
        items.length,
      'A mesma parcela aparece mais de uma vez',
    ),
});

const batchResponse = z.object({
  id: z.uuid(),
  conta_id: z.uuid(),
  data_pagamento: z.string(),
  total: z.string(),
  status: z.enum(BATCH_STATUSES),
  remessa: z.number().int().nullable(),
  criado_por: z.uuid(),
  version: z.number().int(),
  itens: z.array(
    z.object({
      titulo_id: z.uuid(),
      parcela: z.number().int(),
      parceiro_id: z.uuid(),
      valor: z.string(),
      status: z.enum(ITEM_STATUSES),
      motivo: z.string().nullable(),
    }),
  ),
});

const toResponse = (batch: Batch): z.infer<typeof batchResponse> => ({
  id: batch.id,
  conta_id: batch.contaId,
  data_pagamento: batch.dataPagamento,
  total: batch.total,
  status: batch.status,
  remessa: batch.remessa,
  criado_por: batch.criadoPor,
  version: batch.version,
  itens: batch.itens.map(({ tituloId, parcela, parceiroId, valor, status, motivo }) => ({
    titulo_id: tituloId,
    parcela,
    parceiro_id: parceiroId,
    valor,
    status,
    motivo,
  })),
});

/** Lotes de pagamento, da montagem ao envio. */
export function registerBatchRoutes(app: FastifyInstance, batches: PaymentBatches): void {
  const tags = ['Lotes de pagamento'];

  app.get<{ Querystring: z.infer<typeof batchQuery> }>('/lotes-pagamento', {
    config: { access: 'payables:lote:read' },
    schema: {
      summary: 'Listar os lotes de pagamento',
      tags,
      querystring: batchQuery,
      response: { 200: pageOf(batchResponse) },
    } satisfies RouteSchema,
    handler: async (request) => {
      const found = await batches.list(principalOf(request), request.query);
      return { items: found.map(toResponse), next_cursor: nextCursor(found, request.query.limit) };
    },
  });

  app.get<{ Params: IdParams }>('/lotes-pagamento/:id', {
    config: { access: 'payables:lote:read' },
    schema: {
      summary: 'Ver um lote e a situação de cada parcela',
      tags,
      params: idParams,
      response: { 200: batchResponse },
    } satisfies RouteSchema,
    handler: async (request) => toResponse(await batches.get(principalOf(request), request.params.id)),
  });

  app.post<{ Body: z.infer<typeof batchBody> }>('/lotes-pagamento', {
    config: { access: 'payables:lote:create' },
    schema: {
      summary: 'Montar um lote com parcelas a pagar. Exige o cabeçalho Idempotency-Key',
      tags,
      body: batchBody,
      response: { 201: batchResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const { conta_id: contaId, data_pagamento: dataPagamento, itens } = request.body;
      const input = {
        contaId,
        dataPagamento,
        itens: itens.map(({ titulo_id: tituloId, parcela }) => ({ tituloId, parcela })),
      };
      const batch = await batches.assemble(
        principalOf(request),
        input,
        idempotencyKey(request),
        originOf(request),
      );
      return reply.code(201).send(toResponse(batch));
    },
  });

  app.post<{ Params: IdParams }>('/lotes-pagamento/:id/submeter', {
    config: { access: 'payables:lote:create' },
    schema: {
      summary: 'Enviar o lote para aprovação',
      tags,
      params: idParams,
      response: { 200: batchResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      toResponse(await batches.submit(principalOf(request), request.params.id, originOf(request))),
  });

  app.post<{ Params: IdParams }>('/lotes-pagamento/:id/enviar', {
    config: { access: 'payables:lote:send' },
    schema: {
      summary: 'Enviar ao banco um lote aprovado. Exige o cabeçalho Idempotency-Key',
      tags,
      params: idParams,
      response: { 200: batchResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const key = idempotencyKey(request);
      return toResponse(await batches.send(principalOf(request), request.params.id, key, originOf(request)));
    },
  });

  app.post<{ Params: IdParams }>('/lotes-pagamento/:id/cancelar', {
    config: { access: 'payables:lote:create' },
    schema: {
      summary: 'Cancelar um lote que ainda não foi ao banco',
      tags,
      params: idParams,
      response: { 200: batchResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      toResponse(await batches.cancel(principalOf(request), request.params.id, originOf(request))),
  });
}

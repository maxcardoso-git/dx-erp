import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { empty, idParams, nextCursor } from '../../../../shared/infrastructure/http-schemas.js';
import { idempotencyKey, originOf, principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import type { InvoiceDesk } from '../../application/invoice-desk.js';
import type { TitleLedger } from '../../application/titles.js';
import {
  confirmBody,
  discardQuery,
  dueDatesBody,
  invoiceBody,
  invoicePage,
  invoiceQuery,
  invoiceResponse,
  titlePage,
  titleQuery,
  titleResponse,
  toConfirmation,
  toInvoiceResponse,
  toTitleResponse,
} from './schemas.js';

type IdParams = z.infer<typeof idParams>;

/** Notas emitidas e recebidas: entrada, conferência e confirmação. */
export function registerInvoiceRoutes(app: FastifyInstance, invoices: InvoiceDesk): void {
  const tags = ['Notas'];

  app.get<{ Querystring: z.infer<typeof invoiceQuery> }>('/notas', {
    config: { access: 'billing:nota:read' },
    schema: {
      summary: 'Listar as notas',
      tags,
      querystring: invoiceQuery,
      response: { 200: invoicePage },
    } satisfies RouteSchema,
    handler: async (request) => {
      const found = await invoices.list(principalOf(request), request.query);
      return { items: found.map(toInvoiceResponse), next_cursor: nextCursor(found, request.query.limit) };
    },
  });

  app.get<{ Params: IdParams }>('/notas/:id', {
    config: { access: 'billing:nota:read' },
    schema: {
      summary: 'Ver uma nota e a conferência dela',
      tags,
      params: idParams,
      response: { 200: invoiceResponse },
    } satisfies RouteSchema,
    handler: async (request) => toInvoiceResponse(await invoices.get(principalOf(request), request.params.id)),
  });

  app.post<{ Body: z.infer<typeof invoiceBody> }>('/notas', {
    config: { access: 'billing:nota:upload' },
    schema: {
      summary: 'Ler a nota de um XML já enviado e conferi-la com o previsto',
      tags,
      body: invoiceBody,
      response: { 201: invoiceResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      const { arquivo_id: arquivoId, direcao, contrato_id } = request.body;
      const input = { arquivoId, direcao, contratoId: contrato_id ?? null };
      const invoice = await invoices.submit(principalOf(request), input, originOf(request));
      return reply.code(201).send(toInvoiceResponse(invoice));
    },
  });

  app.post<{ Params: IdParams; Body: z.infer<typeof confirmBody> }>('/notas/:id/confirmar', {
    config: { access: 'billing:nota:confirm' },
    schema: {
      summary: 'Confirmar a nota e gerar o título. Exige o cabeçalho Idempotency-Key',
      tags,
      params: idParams,
      body: confirmBody,
      response: { 200: titleResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const confirmation = { ...toConfirmation(request.body), key: idempotencyKey(request) };
      const { id } = request.params;
      return toTitleResponse(await invoices.confirm(principalOf(request), id, confirmation, originOf(request)));
    },
  });

  app.delete<{ Params: IdParams; Querystring: z.infer<typeof discardQuery> }>('/notas/:id', {
    config: { access: 'billing:nota:upload' },
    schema: {
      summary: 'Tirar uma nota enviada por engano e ainda não confirmada',
      tags,
      params: idParams,
      querystring: discardQuery,
      response: { 204: empty },
    } satisfies RouteSchema,
    handler: async (request, reply) => {
      await invoices.discard(principalOf(request), request.params.id, request.query.version, originOf(request));
      return reply.code(204).send(null);
    },
  });
}

/** Contas a receber e a pagar. */
export function registerTitleRoutes(app: FastifyInstance, titles: TitleLedger): void {
  const tags = ['Títulos'];

  app.get<{ Querystring: z.infer<typeof titleQuery> }>('/titulos', {
    config: { access: 'billing:titulo:read' },
    schema: {
      summary: 'Listar os títulos a receber e a pagar',
      tags,
      querystring: titleQuery,
      response: { 200: titlePage },
    } satisfies RouteSchema,
    handler: async (request) => {
      const found = await titles.list(principalOf(request), request.query);
      return { items: found.map(toTitleResponse), next_cursor: nextCursor(found, request.query.limit) };
    },
  });

  app.get<{ Params: IdParams }>('/titulos/:id', {
    config: { access: 'billing:titulo:read' },
    schema: {
      summary: 'Ver um título, com as parcelas e o rateio',
      tags,
      params: idParams,
      response: { 200: titleResponse },
    } satisfies RouteSchema,
    handler: async (request) => toTitleResponse(await titles.get(principalOf(request), request.params.id)),
  });

  app.patch<{ Params: IdParams; Body: z.infer<typeof dueDatesBody> }>('/titulos/:id', {
    config: { access: 'billing:titulo:update' },
    schema: {
      summary: 'Mudar o vencimento de parcelas a pagar. Anula a aprovação do lote em que o título está',
      tags,
      params: idParams,
      body: dueDatesBody,
      response: { 200: titleResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      toTitleResponse(
        await titles.reschedule(principalOf(request), request.params.id, request.body, originOf(request)),
      ),
  });

  app.post<{ Params: IdParams }>('/titulos/:id/reenviar', {
    config: { access: 'billing:nota:confirm' },
    schema: {
      summary: 'Enviar outra vez para aprovação um título recusado',
      tags,
      params: idParams,
      response: { 200: titleResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      toTitleResponse(await titles.resubmit(principalOf(request), request.params.id, originOf(request))),
  });
}

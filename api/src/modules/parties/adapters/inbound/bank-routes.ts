import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { idParams } from '../../../../shared/infrastructure/http-schemas.js';
import { originOf, principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import type { BankRegistry } from '../../application/bank-registry.js';
import { ACCOUNT_TYPES, PIX_KEY_TYPES, type Payee } from '../../domain/bank-details.js';

type IdParams = z.infer<typeof idParams>;

const account = z.strictObject({
  banco: z.string().regex(/^\d{3}$/).describe('Código do banco, com três algarismos'),
  agencia: z.string().regex(/^\d{1,5}(-[\dXx])?$/),
  numero: z.string().regex(/^\d{1,12}-?[\dXx]$/).describe('Com o dígito verificador'),
  tipo: z.enum(ACCOUNT_TYPES),
});

const pixKey = z.strictObject({ tipo: z.enum(PIX_KEY_TYPES), chave: z.string().trim().min(1).max(77) });

const version = z.number().int().min(1).describe('A versão do cadastro que a pessoa estava vendo');

const changeBody = z.strictObject({
  version,
  conta: account.nullable().optional(),
  chave_pix: pixKey.nullable().optional(),
  codigo: z.string().min(1).max(40).optional().describe('Código do aplicativo autenticador, pedido na hora'),
});

const confirmBody = z.strictObject({ version });

const bankResponse = z.object({
  situacao: z
    .enum(['SEM_DADOS', 'AGUARDANDO_CONFIRMACAO', 'CONFIRMADO'])
    .describe('Só CONFIRMADO permite pagar'),
  conta: account.nullable(),
  chave_pix: pixKey.nullable(),
  alterado_por: z.uuid().nullable(),
  alterado_em: z.iso.datetime().nullable(),
  confirmado_por: z.uuid().nullable(),
  confirmado_em: z.iso.datetime().nullable(),
  version: z.number().int(),
});

function situationOf(banco: Payee['banco']): z.infer<typeof bankResponse>['situacao'] {
  if (!banco) return 'SEM_DADOS';
  return banco.confirmadoPor ? 'CONFIRMADO' : 'AGUARDANDO_CONFIRMACAO';
}

function toResponse({ banco, version: current }: Payee): z.infer<typeof bankResponse> {
  return {
    situacao: situationOf(banco),
    conta: banco?.dados.conta ?? null,
    chave_pix: banco?.dados.chavePix ?? null,
    alterado_por: banco?.alteradoPor ?? null,
    alterado_em: banco?.alteradoEm.toISOString() ?? null,
    confirmado_por: banco?.confirmadoPor ?? null,
    confirmado_em: banco?.confirmadoEm?.toISOString() ?? null,
    version: current,
  };
}

/** Rotas de 07 api, seção 4: dados bancários de fornecedores e PJs. */
export function registerBankRoutes(app: FastifyInstance, bank: BankRegistry): void {
  const path = '/fornecedores/:id/dados-bancarios';
  const tags = ['Fornecedores e PJs'];

  app.get<{ Params: IdParams }>(path, {
    config: { access: 'parties:banco:read' },
    schema: {
      summary: 'Ver os dados bancários de um fornecedor ou PJ',
      tags,
      params: idParams,
      response: { 200: bankResponse },
    } satisfies RouteSchema,
    handler: async (request) => toResponse(await bank.get(principalOf(request), request.params.id)),
  });

  app.put<{ Params: IdParams; Body: z.infer<typeof changeBody> }>(path, {
    config: { access: 'parties:banco:update' },
    schema: {
      summary: 'Trocar os dados bancários e bloquear os pagamentos até outra pessoa confirmar',
      tags,
      params: idParams,
      body: changeBody,
      response: { 200: bankResponse },
    } satisfies RouteSchema,
    handler: async (request) => {
      const { conta = null, chave_pix = null, codigo, version: seen } = request.body;
      const payee = await bank.change(
        principalOf(request),
        request.params.id,
        { dados: { conta, chavePix: chave_pix }, version: seen, codigo },
        originOf(request),
      );
      return toResponse(payee);
    },
  });

  app.post<{ Params: IdParams; Body: z.infer<typeof confirmBody> }>(`${path}/confirmar`, {
    config: { access: 'parties:banco:approve' },
    schema: {
      summary: 'Confirmar os dados bancários que outra pessoa alterou',
      tags,
      params: idParams,
      body: confirmBody,
      response: { 200: bankResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      toResponse(
        await bank.confirm(principalOf(request), request.params.id, request.body.version, originOf(request)),
      ),
  });
}

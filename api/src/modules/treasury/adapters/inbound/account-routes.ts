import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { idParams } from '../../../../shared/infrastructure/http-schemas.js';
import { originOf, principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import type { AccountRegistry } from '../../application/account-registry.js';
import type { CompanyAccount } from '../../application/ports/treasury.js';

const accountBody = z.strictObject({
  nome: z.string().trim().min(1).max(60),
  banco: z.string().regex(/^\d{3}$/, 'Informe os três algarismos do banco'),
  agencia: z.string().regex(/^\d{1,5}(-[\dXx])?$/, 'Agência inválida'),
  numero: z.string().regex(/^\d{1,12}(-[\dXx])?$/, 'Número de conta inválido'),
});
const activeBody = z.strictObject({ ativa: z.boolean(), version: z.number().int().min(1) });

const accountResponse = z.object({
  id: z.uuid(),
  nome: z.string(),
  banco: z.string(),
  agencia: z.string(),
  numero_final: z.string(),
  ativa: z.boolean(),
  version: z.number().int(),
});

const toResponse = ({ numeroFinal, ...account }: CompanyAccount): z.infer<typeof accountResponse> => ({
  ...account,
  numero_final: numeroFinal,
});

/** Contas bancárias da própria empresa. O número completo entra e não volta. */
export function registerAccountRoutes(app: FastifyInstance, accounts: AccountRegistry): void {
  const tags = ['Contas da empresa'];

  app.get('/contas-bancarias', {
    config: { access: 'treasury:conta:read' },
    schema: {
      summary: 'Listar as contas bancárias da empresa',
      tags,
      response: { 200: z.object({ items: z.array(accountResponse) }) },
    } satisfies RouteSchema,
    handler: async (request) => ({ items: (await accounts.list(principalOf(request))).map(toResponse) }),
  });

  app.post<{ Body: z.infer<typeof accountBody> }>('/contas-bancarias', {
    config: { access: 'treasury:conta:admin' },
    schema: {
      summary: 'Cadastrar uma conta bancária da empresa',
      tags,
      body: accountBody,
      response: { 201: accountResponse },
    } satisfies RouteSchema,
    handler: async (request, reply) =>
      reply
        .code(201)
        .send(toResponse(await accounts.create(principalOf(request), request.body, originOf(request)))),
  });

  app.patch<{ Params: z.infer<typeof idParams>; Body: z.infer<typeof activeBody> }>('/contas-bancarias/:id', {
    config: { access: 'treasury:conta:admin' },
    schema: {
      summary: 'Ativar ou inativar uma conta bancária da empresa',
      tags,
      params: idParams,
      body: activeBody,
      response: { 200: accountResponse },
    } satisfies RouteSchema,
    handler: async (request) =>
      toResponse(
        await accounts.setActive(principalOf(request), request.params.id, request.body, originOf(request)),
      ),
  });
}

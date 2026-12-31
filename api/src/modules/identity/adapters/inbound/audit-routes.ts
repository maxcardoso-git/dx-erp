import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { nextCursor, pageOf, pageQuery } from '../../../../shared/infrastructure/http-schemas.js';
import { principalOf, type RouteSchema } from '../../../../shared/infrastructure/http.js';
import type { AuditTrail } from '../../application/audit-trail.js';
import type { AuditRecord } from '../../application/ports/audit.js';

const tags = ['Auditoria'];

const auditQuery = z.strictObject({
  ...pageQuery.shape,
  entidade: z.string().min(1).max(60).optional(),
  entidade_id: z.uuid().optional(),
  usuario_id: z.uuid().optional(),
  acao: z.string().min(1).max(60).optional(),
  de: z.iso.datetime({ offset: true }).optional(),
  ate: z.iso.datetime({ offset: true }).optional().describe('Não inclui este instante'),
});

const content = z.record(z.string(), z.unknown()).nullable();

const auditRecord = z.object({
  id: z.uuid(),
  ocorrido_em: z.iso.datetime(),
  usuario: z
    .object({ id: z.uuid(), nome: z.string().nullable() })
    .nullable()
    .describe('Vazio quando a ação foi do próprio sistema'),
  ip: z.string().nullable(),
  acao: z.string(),
  entidade: z.string(),
  entidade_id: z.uuid().nullable(),
  antes: content,
  depois: content,
});

const auditPage = pageOf(auditRecord);

const chainQuery = z.strictObject({
  ate_registro: z.coerce
    .number()
    .int()
    .min(1)
    .optional()
    .describe('Confere só até esta posição, para comparar com um hash publicado antes'),
});

const chainReport = z.object({
  integra: z.boolean(),
  registros_conferidos: z.int(),
  quebrada_em: z.int().nullable().describe('Posição do primeiro registro que não confere'),
  ultimo_hash: z.string().describe('Hash do último registro certo, para comparar com o guardado fora do banco'),
});

function toResponse(record: AuditRecord): z.infer<typeof auditRecord> {
  return {
    id: record.id,
    ocorrido_em: record.ocorridoEm.toISOString(),
    usuario: record.usuario,
    ip: record.ip,
    acao: record.acao,
    entidade: record.entidade,
    entidade_id: record.entidadeId,
    antes: record.antes,
    depois: record.depois,
  };
}

const toDate = (value: string | undefined): Date | undefined => (value ? new Date(value) : undefined);

/** Rotas de 07 api, seção 4: auditoria. */
export function registerAuditRoutes(app: FastifyInstance, audit: AuditTrail): void {
  app.get<{ Querystring: z.infer<typeof auditQuery> }>('/auditoria', {
    config: { access: 'identity:auditoria:read' },
    schema: {
      summary: 'Consultar a auditoria, da ação mais nova para a mais antiga',
      tags,
      querystring: auditQuery,
      response: { 200: auditPage },
    } satisfies RouteSchema,
    handler: async (request): Promise<z.infer<typeof auditPage>> => {
      const { limit, cursor, entidade, entidade_id, usuario_id, acao, de, ate } = request.query;
      const found = await audit.list(
        principalOf(request),
        {
          entidade,
          entidadeId: entidade_id,
          usuarioId: usuario_id,
          acao,
          de: toDate(de),
          ate: toDate(ate),
        },
        { limit, cursor },
      );
      return { items: found.map(toResponse), next_cursor: nextCursor(found, limit) };
    },
  });

  app.get<{ Querystring: z.infer<typeof chainQuery> }>('/auditoria/verificar-cadeia', {
    config: { access: 'identity:auditoria:read' },
    schema: {
      summary: 'Conferir se algum registro da auditoria foi alterado',
      tags,
      querystring: chainQuery,
      response: { 200: chainReport },
    } satisfies RouteSchema,
    handler: async (request): Promise<z.infer<typeof chainReport>> => {
      const { ate_registro } = request.query;
      const { checked, brokenAt, lastHash } = await audit.verify(
        principalOf(request),
        ate_registro === undefined ? undefined : BigInt(ate_registro),
      );
      return {
        integra: brokenAt === null,
        registros_conferidos: checked,
        quebrada_em: brokenAt === null ? null : Number(brokenAt),
        ultimo_hash: lastHash,
      };
    },
  });
}

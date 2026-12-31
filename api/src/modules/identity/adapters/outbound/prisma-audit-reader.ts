import type { PrismaClient } from '../../../../generated/prisma/client.js';
import { withTenant } from '../../../../shared/infrastructure/database.js';
import type { AuditReader, ChainLink } from '../../application/ports/audit.js';

export function createAuditReader(prisma: PrismaClient): AuditReader {
  return {
    list: (empresaId, filter, { limit, cursor }) =>
      withTenant(prisma, { empresaId }, async (tx) => {
        const rows = await tx.auditLog.findMany({
          where: {
            entity: filter.entidade,
            entityId: filter.entidadeId,
            userId: filter.usuarioId,
            action: filter.acao,
            occurredAt: { gte: filter.de, lt: filter.ate },
          },
          orderBy: { seq: 'desc' },
          take: limit,
          ...(cursor && { cursor: { id: cursor }, skip: 1 }),
        });
        const userIds = [...new Set(rows.flatMap(({ userId }) => userId ?? []))];
        const users = await tx.usuario.findMany({
          where: { id: { in: userIds } },
          select: { id: true, nome: true },
        });
        const names = new Map(users.map(({ id, nome }) => [id, nome]));
        return rows.map((row) => ({
          id: row.id,
          ocorridoEm: row.occurredAt,
          usuario: row.userId === null ? null : { id: row.userId, nome: names.get(row.userId) ?? null },
          ip: row.ip,
          acao: row.action,
          entidade: row.entity,
          entidadeId: row.entityId,
          antes: row.before as Record<string, unknown> | null,
          depois: row.after as Record<string, unknown> | null,
        }));
      }),

    links: (empresaId, afterSeq, limit) =>
      withTenant(
        prisma,
        { empresaId },
        (tx) => tx.$queryRaw<ChainLink[]>`
          SELECT a.seq, a.hash, a.prev_hash AS "prevHash", audit_log_hash(a) AS expected
            FROM audit_log a
           WHERE a.empresa_id = ${empresaId}::uuid AND a.seq > ${afterSeq}::bigint
           ORDER BY a.seq LIMIT ${limit}::int`,
      ),
  };
}

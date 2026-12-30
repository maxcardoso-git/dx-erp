import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../../generated/prisma/client.js';
import type { AuditEntry, TenantContext } from '../application/request-context.js';
import { newId } from '../domain/ids.js';

export type Transaction = Prisma.TransactionClient;

export function createPrismaClient(connectionString: string, maxConnections = 20): PrismaClient {
  const adapter = new PrismaPg({
    connectionString,
    max: maxConnections,
    connectionTimeoutMillis: 2_000,
    lock_timeout: 2_000,
    statement_timeout: 5_000,
  });
  return new PrismaClient({ adapter });
}

/**
 * Único caminho para dados de uma empresa. Os valores valem só nesta transação,
 * então uma conexão reutilizada não leva a empresa anterior.
 */
export function withTenant<T>(
  prisma: PrismaClient,
  context: TenantContext,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.empresa_id', ${context.empresaId}, true),
               set_config('app.user_id', ${context.userId ?? ''}, true)`;
      return work(tx);
    },
    { maxWait: 2_000, timeout: 10_000 },
  );
}

/** Grava a auditoria na mesma transação da mudança. */
export async function recordAudit(
  tx: Transaction,
  context: TenantContext,
  entry: AuditEntry,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      id: newId(),
      empresaId: context.empresaId,
      userId: context.userId ?? null,
      ip: context.ip ?? null,
      userAgent: context.userAgent ?? null,
      requestId: context.requestId ?? null,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      ...(entry.before && { before: entry.before as Prisma.InputJsonObject }),
      ...(entry.after && { after: entry.after as Prisma.InputJsonObject }),
    },
  });
}

const UNAVAILABLE = new Set([
  ...['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE'],
  // Prisma: banco inacessível, tempo esgotado, conexão fechada, sem conexão livre, transação expirada.
  ...['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2028'],
  ...['DatabaseNotReachable', 'ConnectionClosed', 'SocketTimeout', 'TooManyConnections'],
  // PostgreSQL: consulta cancelada, trava não obtida, desligando, desligado, iniciando, cheio.
  ...['57014', '55P03', '57P01', '57P02', '57P03', '53300'],
]);

/**
 * Banco parado, conexão perdida ou limite de tempo do contrato "Acesso aos dados".
 * O erro chega embrulhado de formas diferentes, por isso a busca nas causas.
 */
export function isDatabaseUnavailable(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 6 && typeof current === 'object' && current !== null; depth += 1) {
    const { code, kind, originalCode, message, cause, meta } = current as Record<string, unknown>;
    if ([code, kind, originalCode].some((value) => typeof value === 'string' && UNAVAILABLE.has(value))) {
      return true;
    }
    // O driver "pg" não dá código a estes dois.
    if (
      typeof message === 'string' &&
      /timeout exceeded when trying to connect|Connection terminated/.test(message)
    ) {
      return true;
    }
    current = cause ?? (meta as Record<string, unknown> | undefined)?.['driverAdapterError'];
  }
  return false;
}

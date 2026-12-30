import { createHash } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../domain/errors.js';
import type { Transaction } from './database.js';

const VALID_FOR_MS = 24 * 60 * 60 * 1000;

export interface IdempotentRequest {
  empresaId: string;
  userId: string;
  key: string;
  /** Rota e corpo: o que precisa ser igual para valer como repetição. */
  route: string;
  body: unknown;
}

export interface StoredResponse {
  status: number;
  body: Prisma.InputJsonValue;
}

/** A ordem dos campos do JSON não muda o pedido. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, item]) => [name, canonical(item)]),
  );
}

/**
 * Executa `work` uma só vez por chave em 24 h, na mesma transação da mudança.
 * Se `work` falha, nada fica gravado e a chave pode ser usada de novo.
 */
export async function runIdempotent(
  tx: Transaction,
  request: IdempotentRequest,
  work: () => Promise<StoredResponse>,
): Promise<StoredResponse> {
  const { empresaId, userId, key } = request;
  const requestHash = createHash('sha256')
    .update(JSON.stringify([userId, request.route, canonical(request.body)]))
    .digest('hex');

  // Dois envios simultâneos com a mesma chave: o segundo espera o primeiro terminar.
  const lock = `idempotency:${empresaId}:${key}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;

  const where = { empresaId_key: { empresaId, key } };
  const previous = await tx.idempotencyRecord.findUnique({ where });
  if (previous && Date.now() - previous.createdAt.getTime() < VALID_FOR_MS) {
    if (previous.requestHash !== requestHash) {
      throw new AppError(
        'invalid',
        'IDEMPOTENCY_MISMATCH',
        'Esta chave já foi usada com outros dados. Refaça a operação.',
      );
    }
    return { status: previous.responseCode, body: previous.responseBody as Prisma.InputJsonValue };
  }
  if (previous) await tx.idempotencyRecord.delete({ where });

  const response = await work();
  await tx.idempotencyRecord.create({
    data: {
      empresaId,
      key,
      userId,
      requestHash,
      responseCode: response.status,
      responseBody: response.body,
    },
  });
  return response;
}

export async function purgeIdempotency(tx: Transaction): Promise<void> {
  await tx.idempotencyRecord.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - VALID_FOR_MS) } },
  });
}

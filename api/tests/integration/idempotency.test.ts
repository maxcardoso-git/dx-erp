import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createPrismaClient, withTenant } from '../../src/shared/infrastructure/database.js';
import { runIdempotent, type StoredResponse } from '../../src/shared/infrastructure/idempotency.js';

const EMPRESA = randomUUID();
const USUARIO = randomUUID();

let admin: pg.Client;
let prisma: PrismaClient;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: inject('adminUrl') });
  await admin.connect();
  await admin.query(
    `INSERT INTO empresa (id, razao_social, cnpj, regime_tributario)
     VALUES ($1::uuid, 'Empresa Fictícia', left(md5($1::uuid::text), 14), 'LUCRO_PRESUMIDO')`,
    [EMPRESA],
  );
  prisma = createPrismaClient(inject('appUrl'), 5);
});

afterAll(async () => {
  await prisma?.$disconnect();
  await admin?.end();
});

function send(key: string, body: unknown, work: () => Promise<StoredResponse>): Promise<StoredResponse> {
  return withTenant(prisma, { empresaId: EMPRESA }, (tx) =>
    runIdempotent(tx, { empresaId: EMPRESA, userId: USUARIO, key, route: 'POST /teste', body }, work),
  );
}

describe('repetição segura', () => {
  it('envios simultâneos com a mesma chave fazem a operação uma só vez', async () => {
    const key = randomUUID();
    let times = 0;
    const work = async (): Promise<StoredResponse> => {
      times += 1;
      return { status: 201, body: { id: randomUUID() } };
    };
    const [first, ...others] = await Promise.all([1, 2, 3].map(() => send(key, { valor: '10.00' }, work)));
    expect(times).toBe(1);
    expect(others).toEqual([first, first]);
  });

  it('a ordem dos campos não muda o pedido, mas outro valor é recusado', async () => {
    const key = randomUUID();
    const work = async (): Promise<StoredResponse> => ({ status: 200, body: { ok: true } });
    await send(key, { a: 1, b: 2 }, work);
    await expect(send(key, { b: 2, a: 1 }, work)).resolves.toMatchObject({ status: 200 });
    await expect(send(key, { a: 1, b: 3 }, work)).rejects.toMatchObject({
      kind: 'invalid',
      code: 'IDEMPOTENCY_MISMATCH',
    });
  });

  it('a operação que falhou pode ser repetida com a mesma chave', async () => {
    const key = randomUUID();
    await expect(send(key, {}, () => Promise.reject(new Error('queda')))).rejects.toThrow('queda');
    await expect(send(key, {}, async () => ({ status: 201, body: {} }))).resolves.toMatchObject({ status: 201 });
  });

  it('depois de 24 horas a chave vale de novo', async () => {
    const key = randomUUID();
    await send(key, {}, async () => ({ status: 200, body: { vez: 1 } }));
    await admin.query(
      `UPDATE idempotency_record SET created_at = now() - interval '25 hours' WHERE empresa_id = $1 AND key = $2`,
      [EMPRESA, key],
    );
    await expect(send(key, {}, async () => ({ status: 200, body: { vez: 2 } }))).resolves.toEqual({
      status: 200,
      body: { vez: 2 },
    });
  });
});

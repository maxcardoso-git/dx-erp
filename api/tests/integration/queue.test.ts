import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createPrismaClient, withTenant } from '../../src/shared/infrastructure/database.js';
import { enqueue, Worker, type JobHandler } from '../../src/shared/infrastructure/queue.js';

const EMPRESA = randomUUID();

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

/** Um tipo por teste: a fila é a mesma para todos. */
function newWorker(type: string, handler: JobHandler): Worker {
  return new Worker({ prisma, jobs: { [type]: handler }, onError: () => undefined });
}

const add = (type: string): Promise<string> =>
  withTenant(prisma, { empresaId: EMPRESA }, (tx) => enqueue(tx, { empresaId: EMPRESA, type, payload: {} }));

async function read(id: string): Promise<{ status: string; attempts: number; last_error: string | null }> {
  const { rows } = await admin.query('SELECT status, attempts, last_error FROM job WHERE id = $1', [id]);
  return rows[0];
}

describe('fila de tarefas', () => {
  it('a tarefa só existe se a mudança for gravada', async () => {
    let id = '';
    await expect(
      withTenant(prisma, { empresaId: EMPRESA }, async (tx) => {
        id = await enqueue(tx, { empresaId: EMPRESA, type: 'desfeita', payload: {} });
        throw new Error('queda');
      }),
    ).rejects.toThrow('queda');
    expect(await read(id)).toBeUndefined();
  });

  it('volta à fila depois de uma queda, e o executor antigo não muda o resultado', async () => {
    const id = await add('queda');
    let release = (): void => undefined;
    let started = (): void => undefined;
    const running = new Promise<void>((resolve) => (started = resolve));
    const stuck = newWorker('queda', () => {
      started();
      return new Promise<void>((_resolve, reject) => (release = () => reject(new Error('tarde demais'))));
    });
    const lost = stuck.runOnce();
    await running;
    expect(await read(id)).toMatchObject({ status: 'EXECUTANDO', attempts: 1 });

    // O prazo da tarefa passa sem que ela termine.
    await admin.query(`UPDATE job SET locked_until = now() - interval '1 second' WHERE id = $1`, [id]);
    const done: string[] = [];
    await newWorker('queda', async (job) => void done.push(job.id)).runOnce();
    expect(done).toEqual([id]);

    release();
    await lost;
    expect(await read(id)).toMatchObject({ status: 'CONCLUIDO', attempts: 2 });
  });

  it('desiste depois de três tentativas e guarda só o tipo do erro', async () => {
    const id = await add('falha');
    const worker = newWorker('falha', () => Promise.reject(new Error('dado pessoal na mensagem')));
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await worker.runOnce();
      expect(await read(id)).toMatchObject({ attempts: attempt, last_error: 'Error' });
      await admin.query('UPDATE job SET run_at = now() WHERE id = $1', [id]);
    }
    await worker.runOnce();
    expect(await read(id)).toMatchObject({ status: 'FALHOU', attempts: 3 });
  });

  it('dois executores simultâneos não repetem tarefa', async () => {
    const ids = await Promise.all(Array.from({ length: 10 }, () => add('paralela')));
    const done: string[] = [];
    const handler: JobHandler = async (job) => void done.push(job.id);
    await Promise.all([newWorker('paralela', handler).runOnce(), newWorker('paralela', handler).runOnce()]);
    expect(done.sort()).toEqual(ids.sort());
  });

  it('o evento entregue de novo é tratado uma só vez por consumidor', async () => {
    const eventId = randomUUID();
    await withTenant(prisma, { empresaId: EMPRESA }, (tx) =>
      tx.outboxEvent.create({
        data: {
          id: eventId,
          empresaId: EMPRESA,
          type: 'EventoDeTeste',
          aggregateId: eventId,
          payload: {},
          occurredAt: new Date(),
        },
      }),
    );
    const handled: string[] = [];
    const worker = new Worker({
      prisma,
      consumers: { EventoDeTeste: { contador: async (_tx, event) => void handled.push(event.id) } },
      onError: () => undefined,
    });
    await worker.runOnce();
    await withTenant(prisma, { empresaId: EMPRESA }, (tx) =>
      enqueue(tx, { empresaId: EMPRESA, type: 'evento', payload: { eventId, consumer: 'contador' } }),
    );
    await worker.runOnce();
    expect(handled).toEqual([eventId]);
  });
});

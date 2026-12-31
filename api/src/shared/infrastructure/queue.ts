import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { newId } from '../domain/ids.js';
import { withTenant, type Transaction } from './database.js';
import { purgeIdempotency } from './idempotency.js';

const MAX_ATTEMPTS = 3;
/** Passado este prazo sem fim, a tarefa é dada como perdida numa queda e volta à fila. */
const LEASE_SECONDS = 60;
const RETRY_BASE_MS = 30_000;
const EVENTS_PER_TURN = 50;
const PURGE_EVERY_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_FINISHED_MS = 7 * 24 * 60 * 60 * 1000;

export interface QueuedJob {
  id: string;
  empresaId: string;
  type: string;
  payload: Prisma.JsonValue;
}

export interface DomainEvent {
  id: string;
  empresaId: string;
  type: string;
  aggregateId: string;
  payload: Prisma.JsonValue;
}

/** Pode rodar mais de uma vez: uma queda depois do efeito repete a tarefa. Limite: menos de 60 s. */
export type JobHandler = (job: QueuedJob) => Promise<void>;

/** Roda uma só vez por evento: a marca de tratado é gravada na mesma transação. */
export type EventConsumer = (tx: Transaction, event: DomainEvent) => Promise<void>;

export interface WorkerOptions {
  prisma: PrismaClient;
  jobs?: Record<string, JobHandler>;
  /** Tipo do evento → nome do consumidor → o que fazer. */
  consumers?: Record<string, Record<string, EventConsumer>>;
  /** Conferências de cada empresa, ao iniciar e a cada 24 h. A falha vai para `onError`. */
  daily?: Record<string, (empresaId: string) => Promise<void>>;
  onError: (info: { jobId?: string; empresaId?: string; type?: string; reason: string }) => void;
  pollMs?: number;
}

/**
 * Põe a tarefa na fila dentro da transação: ela só existe se a mudança for gravada.
 * Com `runAt`, ela espera até essa hora.
 */
export async function enqueue(
  tx: Transaction,
  job: { empresaId: string; type: string; payload: Prisma.InputJsonValue; runAt?: Date },
): Promise<string> {
  const id = newId();
  await tx.job.create({ data: { id, ...job } });
  return id;
}

/** Só o código ou o tipo do erro: a mensagem pode ter dado pessoal. */
function reasonOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string') return code;
  return error instanceof Error ? error.name : 'desconhecido';
}

export class Worker {
  readonly #options: WorkerOptions;
  #timer: NodeJS.Timeout | undefined;
  #turn: Promise<void> = Promise.resolve();
  #stopping = false;
  #purgedAt = 0;
  #dailyAt = 0;

  constructor(options: WorkerOptions) {
    this.#options = options;
  }

  start(): void {
    const next = (): void => {
      if (this.#stopping) return;
      this.#turn = this.runOnce()
        .catch((error: unknown) => this.#options.onError({ reason: reasonOf(error) }))
        .then(() => {
          this.#timer = setTimeout(next, this.#options.pollMs ?? 1_000);
        });
    };
    next();
  }

  /** Espera a tarefa em andamento antes de parar. */
  async stop(): Promise<void> {
    this.#stopping = true;
    await this.#turn;
    clearTimeout(this.#timer);
  }

  /** Uma volta em todas as empresas. A falha de uma não impede as outras. */
  async runOnce(): Promise<void> {
    const { prisma, onError } = this.#options;
    const tenants = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM listar_empresas() AS id`;
    const purge = Date.now() - this.#purgedAt > PURGE_EVERY_MS;
    const daily = Date.now() - this.#dailyAt > DAY_MS;
    for (const { id: empresaId } of tenants) {
      try {
        if (purge) await this.#purge(empresaId);
        await this.#publishEvents(empresaId);
        for (let job = await this.#claim(empresaId); job; job = await this.#claim(empresaId)) {
          await this.#run(job);
          if (this.#stopping) return;
        }
      } catch (error) {
        onError({ reason: reasonOf(error) });
      }
      if (daily) await this.#runDaily(empresaId);
    }
    if (purge) this.#purgedAt = Date.now();
    if (daily) this.#dailyAt = Date.now();
  }

  async #runDaily(empresaId: string): Promise<void> {
    for (const [type, check] of Object.entries(this.#options.daily ?? {})) {
      try {
        await check(empresaId);
      } catch (error) {
        this.#options.onError({ empresaId, type, reason: reasonOf(error) });
      }
    }
  }

  async #purge(empresaId: string): Promise<void> {
    await withTenant(this.#options.prisma, { empresaId }, async (tx) => {
      await purgeIdempotency(tx);
      await tx.job.deleteMany({
        where: { status: 'CONCLUIDO', createdAt: { lt: new Date(Date.now() - KEEP_FINISHED_MS) } },
      });
    });
  }

  /** Cada evento vira uma tarefa por consumidor. A partir daí, repetição e falha são as da fila. */
  async #publishEvents(empresaId: string): Promise<void> {
    await withTenant(this.#options.prisma, { empresaId }, async (tx) => {
      const events = await tx.$queryRaw<{ id: string; type: string }[]>`
        SELECT id, type FROM outbox_event WHERE published_at IS NULL
         ORDER BY occurred_at LIMIT ${EVENTS_PER_TURN} FOR UPDATE SKIP LOCKED`;
      for (const event of events) {
        for (const consumer of Object.keys(this.#options.consumers?.[event.type] ?? {})) {
          await enqueue(tx, { empresaId, type: 'evento', payload: { eventId: event.id, consumer } });
        }
        await tx.outboxEvent.update({ where: { id: event.id }, data: { publishedAt: new Date() } });
      }
    });
  }

  async #claim(empresaId: string): Promise<(QueuedJob & { attempts: number }) | undefined> {
    return withTenant(this.#options.prisma, { empresaId }, async (tx) => {
      const lost = await tx.$queryRaw<{ id: string; type: string }[]>`
        UPDATE job SET status = 'FALHOU', last_error = 'INTERROMPIDA'
         WHERE status = 'EXECUTANDO' AND locked_until < now() AND attempts >= ${MAX_ATTEMPTS}
        RETURNING id, type`;
      for (const job of lost) {
        this.#options.onError({ jobId: job.id, type: job.type, reason: 'INTERROMPIDA' });
      }
      const [job] = await tx.$queryRaw<
        { id: string; type: string; payload: Prisma.JsonValue; attempts: number }[]
      >`
        UPDATE job SET status = 'EXECUTANDO', attempts = attempts + 1,
               locked_until = now() + make_interval(secs => ${LEASE_SECONDS}::int)
         WHERE id = (SELECT id FROM job
                      WHERE (status = 'PENDENTE' AND run_at <= now())
                         OR (status = 'EXECUTANDO' AND locked_until < now())
                      ORDER BY run_at, id LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING id, type, payload, attempts`;
      return job && { ...job, empresaId };
    });
  }

  async #run(job: QueuedJob & { attempts: number }): Promise<void> {
    let data: Prisma.JobUpdateManyMutationInput = { status: 'CONCLUIDO', lockedUntil: null };
    try {
      if (job.type === 'evento') {
        await this.#consume(job);
      } else {
        const handler = this.#options.jobs?.[job.type];
        if (!handler) throw Object.assign(new Error(), { code: 'TIPO_DESCONHECIDO' });
        await handler(job);
      }
    } catch (error) {
      const reason = reasonOf(error);
      this.#options.onError({ jobId: job.id, type: job.type, reason });
      const delay = RETRY_BASE_MS * 2 ** (job.attempts - 1);
      data = {
        status: job.attempts >= MAX_ATTEMPTS ? 'FALHOU' : 'PENDENTE',
        runAt: new Date(Date.now() + delay),
        lockedUntil: null,
        lastError: reason,
      };
    }
    // Se o prazo venceu e outro executor pegou a tarefa, o resultado que vale é o dele.
    await withTenant(this.#options.prisma, { empresaId: job.empresaId }, (tx) =>
      tx.job.updateMany({
        where: { id: job.id, status: 'EXECUTANDO', attempts: job.attempts },
        data,
      }),
    );
  }

  async #consume({ empresaId, payload }: QueuedJob): Promise<void> {
    const { eventId, consumer } = payload as { eventId: string; consumer: string };
    await withTenant(this.#options.prisma, { empresaId }, async (tx) => {
      const event = await tx.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
      const handler = this.#options.consumers?.[event.type]?.[consumer];
      if (!handler) throw Object.assign(new Error(), { code: 'CONSUMIDOR_DESCONHECIDO' });
      const { count } = await tx.processedEvent.createMany({
        data: { eventId, consumer, empresaId },
        skipDuplicates: true,
      });
      if (count === 1) await handler(tx, event);
    });
  }
}

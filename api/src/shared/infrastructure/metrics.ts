import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { withTenant } from './database.js';

/** O que a verificação diária da auditoria descobriu em uma empresa. */
export interface AuditDigest {
  checked: number;
  brokenAt: bigint | null;
  lastHash: string;
}

interface QueueState {
  late_event: number;
  late_job: number;
  failed: number;
}

/**
 * Medidas para o monitor, no formato do Prometheus. Nenhuma leva dado pessoal:
 * as rotas aparecem pelo modelo do endereço, e as empresas, pelo identificador.
 */
export class Metrics {
  readonly #prisma: PrismaClient;
  readonly #registry = new Registry();
  readonly #requests: Histogram;
  readonly #failures: Counter;
  readonly #database: Gauge;
  readonly #queueLate: Gauge;
  readonly #queueFailed: Gauge;
  readonly #walAge: Gauge;
  readonly #auditIntact: Gauge;
  readonly #auditHash: Gauge;
  readonly #lastHashes = new Map<string, string>();

  constructor(prisma: PrismaClient) {
    this.#prisma = prisma;
    const registers = [this.#registry];
    collectDefaultMetrics({ register: this.#registry });
    this.#requests = new Histogram({
      name: 'supply_http_duracao_segundos',
      help: 'Tempo de resposta por rota; a contagem por status dá os erros',
      labelNames: ['metodo', 'rota', 'status'],
      buckets: [0.05, 0.1, 0.3, 0.8, 2, 5, 15],
      registers,
    });
    this.#failures = new Counter({
      name: 'supply_falhas_total',
      help: 'Falhas da fila e das verificações diárias',
      labelNames: ['tipo', 'motivo'],
      registers,
    });
    this.#database = new Gauge({
      name: 'supply_banco_disponivel',
      help: '1 quando as medidas do banco puderam ser lidas',
      registers,
    });
    this.#queueLate = new Gauge({
      name: 'supply_fila_atraso_segundos',
      help: 'Há quanto tempo espera o item vencido mais antigo da fila',
      labelNames: ['tipo'],
      registers,
    });
    this.#queueFailed = new Gauge({
      name: 'supply_fila_tarefas_falhas',
      help: 'Tarefas que falharam em todas as tentativas',
      registers,
    });
    this.#walAge = new Gauge({
      name: 'supply_wal_idade_segundos',
      help: 'Tempo desde o último WAL copiado. Sem valor enquanto nenhum foi copiado',
      labelNames: ['origem'],
      registers,
    });
    this.#auditIntact = new Gauge({
      name: 'supply_auditoria_integra',
      help: '0 quando a verificação diária achou um registro que não confere',
      labelNames: ['empresa_id'],
      registers,
    });
    this.#auditHash = new Gauge({
      name: 'supply_auditoria_registros',
      help: 'Registros conferidos na verificação diária, com o hash do último',
      labelNames: ['empresa_id', 'hash'],
      registers,
    });
  }

  get contentType(): string {
    return this.#registry.contentType;
  }

  /** `route` é o modelo, como /clientes/:id: o endereço chamado pode ter dado de alguém. */
  request(method: string, route: string, status: number, milliseconds: number): void {
    this.#requests.observe({ metodo: method, rota: route, status }, milliseconds / 1000);
  }

  failure(type: string, reason: string): void {
    this.#failures.inc({ tipo: type, motivo: reason });
  }

  audit(empresaId: string, { checked, brokenAt, lastHash }: AuditDigest): void {
    this.#auditIntact.set({ empresa_id: empresaId }, brokenAt === null ? 1 : 0);
    const previous = this.#lastHashes.get(empresaId);
    if (previous) this.#auditHash.remove({ empresa_id: empresaId, hash: previous });
    this.#lastHashes.set(empresaId, lastHash);
    this.#auditHash.set({ empresa_id: empresaId, hash: lastHash }, checked);
  }

  async render(): Promise<string> {
    try {
      await this.#readDatabase();
      this.#database.set(1);
    } catch {
      // Com o banco parado, as medidas do processo continuam valendo.
      this.#database.set(0);
      this.#queueLate.reset();
      this.#queueFailed.reset();
      this.#walAge.reset();
    }
    return this.#registry.metrics();
  }

  async #readDatabase(): Promise<void> {
    const total: QueueState = { late_event: 0, late_job: 0, failed: 0 };
    const tenants = await this.#prisma.$queryRaw<{ id: string }[]>`SELECT id FROM listar_empresas() AS id`;
    for (const { id: empresaId } of tenants) {
      const [state] = await withTenant(
        this.#prisma,
        { empresaId },
        (tx) => tx.$queryRaw<QueueState[]>`
          SELECT coalesce(extract(epoch FROM now() - least(
                   (SELECT min(occurred_at) FROM outbox_event WHERE published_at IS NULL),
                   min(run_at) FILTER (WHERE status = 'PENDENTE' AND type = 'evento'))), 0)::float8 AS late_event,
                 coalesce(extract(epoch FROM now() -
                   min(run_at) FILTER (WHERE status = 'PENDENTE' AND type <> 'evento')), 0)::float8 AS late_job,
                 (count(*) FILTER (WHERE status = 'FALHOU'))::int AS failed
            FROM job WHERE status = 'FALHOU' OR (status = 'PENDENTE' AND run_at <= now())`,
      );
      if (!state) continue;
      total.late_event = Math.max(total.late_event, state.late_event);
      total.late_job = Math.max(total.late_job, state.late_job);
      total.failed += state.failed;
    }
    this.#queueLate.set({ tipo: 'evento' }, total.late_event);
    this.#queueLate.set({ tipo: 'tarefa' }, total.late_job);
    this.#queueFailed.set(total.failed);

    const [wal] = await this.#prisma.$queryRaw<{ age: number | null }[]>`
      SELECT extract(epoch FROM now() - last_archived_time)::float8 AS age FROM pg_stat_archiver`;
    this.#walAge.reset();
    if (typeof wal?.age === 'number') this.#walAge.set({ origem: 'arquivador' }, wal.age);
  }
}

import type { Prisma, PrismaClient } from '../../../../generated/prisma/client.js';
import type { TenantContext } from '../../../../shared/application/request-context.js';
import { AppError } from '../../../../shared/domain/errors.js';
import { recordAudit, withTenant, type Transaction } from '../../../../shared/infrastructure/database.js';
import { runIdempotent } from '../../../../shared/infrastructure/idempotency.js';
import { enqueue } from '../../../../shared/infrastructure/queue.js';
import type { Secrets } from '../../../../shared/infrastructure/secrets.js';
import type { ApprovalGate } from '../../../approvals/application/ports/approvals.js';
import type { PayableTitles, TitleHold } from '../../../billing/application/ports/billing.js';
import type { PayeeGuard } from '../../../parties/application/ports/bank.js';
import type { CompanyAccounts } from '../../../treasury/application/ports/treasury.js';
import { reopenBatch } from '../../application/payment-batches.js';
import type { BatchRepository, BatchStore } from '../../application/ports/payables.js';
import type { Batch, Remittance } from '../../domain/batch.js';

export const SEND_REMITTANCE_JOB = 'payables.enviar_remessa';

export interface BatchStoreOptions {
  approvals: ApprovalGate<Transaction>;
  payees: PayeeGuard<Transaction>;
  titles: PayableTitles<Transaction>;
  accounts: CompanyAccounts<Transaction>;
  secrets: Pick<Secrets, 'encrypt' | 'decrypt'>;
}

const WITH_ITEMS = {
  itens: { orderBy: [{ tituloId: 'asc' }, { parcela: 'asc' }] },
} as const satisfies Prisma.LotePagamentoInclude;

function toBatch(row: Prisma.LotePagamentoGetPayload<{ include: typeof WITH_ITEMS }>): Batch {
  const { id, contaId, status, remessa, criadoPor, version } = row;
  return {
    id,
    contaId,
    dataPagamento: row.dataPagamento.toISOString().slice(0, 10),
    total: row.total.toFixed(2),
    status,
    remessa,
    criadoPor,
    version,
    itens: row.itens.map(({ tituloId, parcela, parceiroId, valor, status: itemStatus, motivo }) => ({
      tituloId,
      parcela,
      parceiroId,
      valor: valor.toFixed(2),
      status: itemStatus,
      motivo,
    })),
  };
}

export function createBatchRepository(
  tx: Transaction,
  context: TenantContext,
  { approvals, payees, titles, accounts, secrets }: BatchStoreOptions,
): BatchRepository {
  const { empresaId } = context;
  const requireUser = (): string => {
    if (!context.userId) throw new Error('Operação de lote sem usuário');
    return context.userId;
  };
  const document = (documentoId: string) => ({ tipoDocumento: 'LOTE_PAGAMENTO' as const, documentoId });

  return {
    async create({ itens, ...batch }, criadoEm) {
      await tx.lotePagamento.create({
        data: { ...batch, dataPagamento: new Date(`${batch.dataPagamento}T00:00:00Z`), criadoEm, empresaId },
      });
      const { count } = await tx.loteItem.createMany({
        data: itens.map((item) => ({ ...item, empresaId, loteId: batch.id })),
        skipDuplicates: true,
      });
      if (count !== itens.length) {
        throw new AppError('conflict', 'TITULO_EM_OUTRO_LOTE', 'Uma das parcelas já está em outro lote');
      }
    },
    async list({ limit, cursor, status }) {
      const rows = await tx.lotePagamento.findMany({
        where: { ...(cursor && { id: { lt: cursor } }), ...(status && { status }) },
        orderBy: { id: 'desc' },
        take: limit,
        include: WITH_ITEMS,
      });
      return rows.map(toBatch);
    },
    async find(id, options) {
      if (options?.lock) await tx.$queryRaw`SELECT 1 FROM lote_pagamento WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.lotePagamento.findUnique({ where: { id }, include: WITH_ITEMS });
      return row && toBatch(row);
    },
    async updateStatus(id, status) {
      await tx.lotePagamento.update({ where: { id }, data: { status, version: { increment: 1 } } });
    },
    async releaseItems(loteId) {
      await tx.loteItem.updateMany({ where: { loteId, status: 'INCLUIDO' }, data: { status: 'RETIRADO' } });
    },
    async markSent(id, { remittance, enviadoPor, enviadoEm }) {
      await tx.lotePagamento.update({
        where: { id },
        data: {
          status: 'ENVIADO',
          remessa: remittance.numero,
          remessaCifrada: secrets.encrypt(JSON.stringify(remittance), id),
          enviadoPor,
          enviadoEm,
          version: { increment: 1 },
        },
      });
    },
    async findRemittance(id) {
      const row = await tx.lotePagamento.findUnique({ where: { id }, select: { remessaCifrada: true } });
      return row?.remessaCifrada ? (JSON.parse(secrets.decrypt(row.remessaCifrada, id)) as Remittance) : null;
    },
    async nextRemittanceNumber() {
      const serie = 'REMESSA';
      const { ultimo } = await tx.numerador.upsert({
        where: { empresaId_serie: { empresaId, serie } },
        create: { empresaId, serie, ultimo: 1 },
        update: { ultimo: { increment: 1 } },
      });
      return ultimo;
    },
    async scheduleSending(loteId) {
      await enqueue(tx, { empresaId, type: SEND_REMITTANCE_JOB, payload: { loteId } });
    },
    async recordResult(loteId, { tituloId, parcela, pago, motivo }) {
      await tx.loteItem.update({
        where: { loteId_tituloId_parcela: { loteId, tituloId, parcela } },
        data: { status: pago ? 'PAGO' : 'RECUSADO', motivo },
      });
    },

    lockOpenInstallments: (refs) => titles.lockOpen(tx, refs),
    settle: (loteId, paid) =>
      titles.settle(
        tx,
        empresaId,
        paid.map(({ tituloId, parcela, valor, data }) => ({ tituloId, parcela, valor, data, loteId })),
      ),
    async paymentTarget(parceiroId) {
      const { documento, banco } = await payees.assertPayable(tx, parceiroId);
      return { documento, destino: banco.dados };
    },
    originAccount: (id) => accounts.find(tx, id),

    async submitApproval(batch, autorId, conteudoHash) {
      await approvals.submit(
        tx,
        { ...context, userId: requireUser() },
        {
          ...document(batch.id),
          valor: batch.total,
          conteudoHash,
          contratoId: null,
          autorId,
          coautorIds: [batch.criadoPor],
        },
      );
    },
    annulApproval: (id) => approvals.annul(tx, context, document(id)),
    isApproved: (id, conteudoHash) => approvals.isApproved(tx, context, document(id), conteudoHash),

    async once<T extends object>(
      request: { key: string; route: string; body: unknown },
      work: () => Promise<T>,
    ): Promise<T> {
      const { body } = await runIdempotent(tx, { ...request, empresaId, userId: requireUser() }, async () => ({
        status: 200,
        body: (await work()) as unknown as Prisma.InputJsonObject,
      }));
      return body as unknown as T;
    },
    audit: (entry) => recordAudit(tx, context, entry),
  };
}

export function createBatchStore(prisma: PrismaClient, options: BatchStoreOptions): BatchStore {
  return {
    run: (context, work) =>
      withTenant(prisma, context, (tx) => work(createBatchRepository(tx, context, options))),
  };
}

/** Mudar um título tira a aprovação do lote dele. Com o lote no banco, o título não muda. */
export function createTitleHold(options: BatchStoreOptions): TitleHold<Transaction> {
  return {
    async beforeChange(tx, context, tituloId) {
      const repo = createBatchRepository(tx, context, options);
      const rows = await tx.loteItem.findMany({
        where: { tituloId, status: 'INCLUIDO' },
        select: { loteId: true },
        distinct: ['loteId'],
        orderBy: { loteId: 'asc' },
      });
      for (const { loteId } of rows) {
        const batch = await repo.find(loteId, { lock: true });
        if (batch?.status === 'ENVIADO') {
          throw new AppError('conflict', 'TITULO_EM_PAGAMENTO', 'Este título está em um lote já enviado ao banco');
        }
        await reopenBatch(repo, loteId, 'TITULO_ALTERADO');
      }
    },
  };
}

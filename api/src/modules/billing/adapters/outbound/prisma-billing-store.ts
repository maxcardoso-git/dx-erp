import type { Prisma, PrismaClient } from '../../../../generated/prisma/client.js';
import type { TenantContext } from '../../../../shared/application/request-context.js';
import { newId } from '../../../../shared/domain/ids.js';
import { recordAudit, withTenant, type Transaction } from '../../../../shared/infrastructure/database.js';
import { runIdempotent } from '../../../../shared/infrastructure/idempotency.js';
import type { ApprovalGate } from '../../../approvals/application/ports/approvals.js';
import type {
  BillingReferences,
  BillingRepository,
  BillingStore,
  Invoice,
  Page,
  Title,
  TitleHold,
} from '../../application/ports/billing.js';

export interface BillingStoreOptions {
  references: BillingReferences<Transaction>;
  approvals: ApprovalGate<Transaction>;
  hold: TitleHold<Transaction>;
}

const WITH_PARTS = {
  parcelas: { orderBy: { numero: 'asc' } },
  rateios: { orderBy: { centroCustoId: 'asc' } },
} as const satisfies Prisma.TituloInclude;

const dateOf = (day: string): Date => new Date(`${day}T00:00:00Z`);
const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

/** O id segue a ordem de criação: o mais novo vem primeiro. */
const paging = ({ limit, cursor }: Page) => ({
  where: cursor ? { id: { lt: cursor } } : {},
  orderBy: { id: 'desc' as const },
  take: limit,
});

function toInvoice(row: Prisma.NotaFiscalGetPayload<object>): Invoice {
  const { empresaId: _empresaId, createdAt: _createdAt, ...data } = row;
  return {
    ...data,
    emissao: dayOf(row.emissao),
    valorBruto: row.valorBruto.toFixed(2),
    iss: row.iss.toFixed(2),
    retencoes: row.retencoes.toFixed(2),
    valorLiquido: row.valorLiquido.toFixed(2),
    esperado: row.esperado?.toFixed(2) ?? null,
    diferenca: row.diferenca?.toFixed(2) ?? null,
  };
}

function toTitle(row: Prisma.TituloGetPayload<{ include: typeof WITH_PARTS }>): Title {
  const { empresaId: _empresaId, createdAt: _createdAt, parcelas, rateios, ...data } = row;
  return {
    ...data,
    valorBruto: row.valorBruto.toFixed(2),
    retencoes: row.retencoes.toFixed(2),
    valorLiquido: row.valorLiquido.toFixed(2),
    parcelas: parcelas.map(({ numero, vencimento, valor }) => ({
      numero,
      vencimento: dayOf(vencimento),
      valor: valor.toFixed(2),
    })),
    rateios: rateios.map(({ centroCustoId, percentual }) => ({
      centroCustoId,
      percentual: percentual.toString(),
    })),
  };
}

export function createBillingRepository(
  tx: Transaction,
  context: TenantContext,
  { references, approvals, hold }: BillingStoreOptions,
): BillingRepository {
  const { empresaId } = context;
  const requireUser = (): string => {
    if (!context.userId) throw new Error('Operação de notas sem usuário');
    return context.userId;
  };

  return {
    async createInvoice(invoice) {
      const { count } = await tx.notaFiscal.createMany({
        data: [{ ...invoice, emissao: dateOf(invoice.emissao), empresaId }],
        skipDuplicates: true,
      });
      return count === 1;
    },
    async listInvoices({ direcao, status, contrato_id, ...page }) {
      const { where, ...order } = paging(page);
      const rows = await tx.notaFiscal.findMany({
        ...order,
        where: {
          ...where,
          ...(direcao && { direcao }),
          ...(status && { status }),
          ...(contrato_id && { contratoId: contrato_id }),
        },
      });
      return rows.map(toInvoice);
    },
    async findInvoice(id, options) {
      if (options?.lock) await tx.$queryRaw`SELECT 1 FROM nota_fiscal WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.notaFiscal.findUnique({ where: { id } });
      return row && toInvoice(row);
    },
    async updateInvoice({ id, motivo, status, confirmadoPor, version }) {
      await tx.notaFiscal.update({ where: { id }, data: { motivo, status, confirmadoPor, version } });
    },
    async deleteInvoice(id) {
      await tx.notaFiscal.delete({ where: { id } });
    },
    async confirmedAmounts(contratoId, competencia) {
      const rows = await tx.notaFiscal.findMany({
        where: { contratoId, competencia, direcao: 'EMITIDA', status: 'CONFIRMADA' },
        select: { valorBruto: true },
      });
      return rows.map(({ valorBruto }) => valorBruto.toFixed(2));
    },

    async createTitle({ parcelas, rateios, ...title }) {
      const { id: tituloId } = title;
      await tx.titulo.create({ data: { ...title, empresaId } });
      await tx.parcela.createMany({
        data: parcelas.map((part) => ({ ...part, vencimento: dateOf(part.vencimento), empresaId, tituloId })),
      });
      await tx.rateio.createMany({ data: rateios.map((part) => ({ ...part, empresaId, tituloId })) });
    },
    async listTitles({ natureza, status, contrato_id, ...page }) {
      const { where, ...order } = paging(page);
      const rows = await tx.titulo.findMany({
        ...order,
        where: {
          ...where,
          ...(natureza && { natureza }),
          ...(status && { status }),
          ...(contrato_id && { contratoId: contrato_id }),
        },
        include: WITH_PARTS,
      });
      return rows.map(toTitle);
    },
    async findTitle(id, options) {
      if (options?.lock) await tx.$queryRaw`SELECT 1 FROM titulo WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.titulo.findUnique({ where: { id }, include: WITH_PARTS });
      return row && toTitle(row);
    },
    async updateTitleStatus(id, status) {
      await tx.titulo.update({ where: { id }, data: { status, version: { increment: 1 } } });
    },
    async settledInstallments(tituloId) {
      const rows = await tx.baixa.findMany({ where: { tituloId }, select: { parcela: true } });
      return rows.map(({ parcela }) => parcela);
    },
    beforeTitleChange: (id) => hold.beforeChange(tx, context, id),
    async changeDueDates(tituloId, dueDates) {
      for (const { numero, vencimento } of dueDates) {
        await tx.parcela.update({
          where: { tituloId_numero: { tituloId, numero } },
          data: { vencimento: dateOf(vencimento) },
        });
      }
      await tx.titulo.update({ where: { id: tituloId }, data: { version: { increment: 1 } } });
    },
    async publishRealized(contratoId) {
      await tx.outboxEvent.create({
        data: {
          id: newId(),
          empresaId,
          type: 'RealizadoAlterado',
          aggregateId: contratoId,
          payload: { contratoId },
          occurredAt: new Date(),
        },
      });
    },
    async submitApproval({ titulo, autorId, conteudoHash }) {
      await approvals.submit(
        tx,
        { ...context, userId: requireUser() },
        {
          tipoDocumento: 'TITULO',
          documentoId: titulo.id,
          valor: titulo.valorBruto,
          conteudoHash,
          contratoId: titulo.contratoId,
          autorId,
          coautorIds: [titulo.criadoPor],
        },
      );
    },
    isApproved: (documentoId, conteudoHash) =>
      approvals.isApproved(tx, context, { tipoDocumento: 'TITULO', documentoId }, conteudoHash),

    companyDocument: () => references.companyDocument(tx, empresaId),
    findSupplier: (documento) => references.findSupplier(tx, documento),
    lockContract: (id) => references.lockContract(tx, id),
    expectedRevenue: (contratoId, competencia) => references.expectedRevenue(tx, contratoId, competencia),
    isCostItemOf: (contratoId, itemCustoId) => references.isCostItemOf(tx, contratoId, itemCustoId),
    isUsableAccount: (id, use) => references.isUsableAccount(tx, id, use),
    areActiveCostCenters: (ids) => references.areActiveCostCenters(tx, ids),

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

export function createBillingStore(prisma: PrismaClient, options: BillingStoreOptions): BillingStore {
  return {
    run: (context, work) =>
      withTenant(prisma, context, (tx) => work(createBillingRepository(tx, context, options))),
  };
}

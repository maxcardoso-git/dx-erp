import type { ApprovalGate } from '../modules/approvals/application/ports/approvals.js';
import { createBillingStore } from '../modules/billing/adapters/outbound/prisma-billing-store.js';
import { createTitleDecisionConsumer } from '../modules/billing/adapters/outbound/title-decision-consumer.js';
import { parseNfse } from '../modules/billing/adapters/outbound/xml-nfse-parser.js';
import { InvoiceDesk } from '../modules/billing/application/invoice-desk.js';
import type {
  AccountUse,
  BillingReferences,
  InvoiceReader,
  TitleHold,
} from '../modules/billing/application/ports/billing.js';
import { TitleLedger } from '../modules/billing/application/titles.js';
import type { Account } from '../modules/catalog/domain/catalog.js';
import type { FileStorage } from '../modules/documents/application/file-storage.js';
import type { createPrismaClient, Transaction } from '../shared/infrastructure/database.js';
import type { EventConsumer } from '../shared/infrastructure/queue.js';
import { readXml } from '../shared/infrastructure/xml-reader.js';
import type { BillingServices } from './app.js';

export interface BillingOptions {
  prisma: ReturnType<typeof createPrismaClient>;
  approvals: ApprovalGate<Transaction>;
  files: Pick<FileStorage, 'read'>;
  /** Vem do módulo de pagamentos, que é avisado antes de um título mudar. */
  hold: TitleHold<Transaction>;
}

/** Recebimento é receita. A despesa é custo direto de um contrato ou, sem ele, uma despesa geral. */
function accountServes(
  { linhaDre, exigeContrato }: Pick<Account, 'linhaDre' | 'exigeContrato'>,
  { natureza, contratoId }: AccountUse,
): boolean {
  if (natureza === 'RECEBER') return linhaDre === 'RECEITA_BRUTA';
  if (contratoId) return linhaDre === 'CUSTO_DIRETO';
  return !exigeContrato && !['RECEITA_BRUTA', 'DEDUCOES', 'CUSTO_DIRETO'].includes(linhaDre);
}

const references: BillingReferences<Transaction> = {
  companyDocument: async (tx, empresaId) =>
    (await tx.empresa.findUniqueOrThrow({ where: { id: empresaId }, select: { cnpj: true } })).cnpj,
  findSupplier: async (tx, documento) => {
    const found = await tx.parceiro.findFirst({
      where: { documento, status: 'ATIVO', papeis: { hasSome: ['FORNECEDOR', 'PJ'] } },
      select: { id: true },
    });
    return found?.id ?? null;
  },
  lockContract: async (tx, id) => {
    await tx.$queryRaw`SELECT 1 FROM contrato WHERE id = ${id}::uuid FOR UPDATE`;
    const contract = await tx.contrato.findUnique({ where: { id } });
    if (!contract) return null;
    const { clienteId, centroCustoId, condicaoPgtoDias, status } = contract;
    const { documento } = await tx.parceiro.findUniqueOrThrow({
      where: { id: clienteId },
      select: { documento: true },
    });
    return { clienteId, clienteDocumento: documento, centroCustoId, condicaoPgtoDias, ativo: status === 'ATIVO' };
  },
  // A última versão aprovada, a mesma da margem atual.
  expectedRevenue: async (tx, contratoId, competencia) => {
    const schedule = await tx.cronogramaReceita.findFirst({
      where: { contratoId, status: 'APROVADO' },
      orderBy: { versao: 'desc' },
      select: { id: true },
    });
    if (!schedule) return '0.00';
    const { _sum } = await tx.linhaReceita.aggregate({
      where: { cronogramaId: schedule.id, competencia },
      _sum: { valor: true },
    });
    return _sum.valor?.toFixed(2) ?? '0.00';
  },
  isCostItemOf: async (tx, contratoId, id) => (await tx.itemCusto.count({ where: { id, contratoId } })) > 0,
  isUsableAccount: async (tx, id, use) => {
    const account = await tx.planoConta.findFirst({
      where: { id, ativa: true, tipo: 'ANALITICA' },
      select: { linhaDre: true, exigeContrato: true },
    });
    return account !== null && accountServes(account, use);
  },
  areActiveCostCenters: async (tx, ids) => {
    const unique = [...new Set(ids)];
    return (await tx.centroCusto.count({ where: { id: { in: unique }, ativo: true } })) === unique.length;
  },
};

export function composeBilling({ prisma, approvals, files, hold }: BillingOptions): {
  services: BillingServices;
  consumers: Record<string, Record<string, EventConsumer>>;
} {
  const options = { references, approvals, hold };
  const store = createBillingStore(prisma, options);
  const read: InvoiceReader = async (principal, arquivoId) =>
    parseNfse(await readXml((await files.read(principal, arquivoId)).content));
  return {
    services: { invoices: new InvoiceDesk(store, read), titles: new TitleLedger(store) },
    consumers: {
      DocumentoAprovado: { billing: createTitleDecisionConsumer(options, true) },
      DocumentoRecusado: { billing: createTitleDecisionConsumer(options, false) },
    },
  };
}

/** Um evento pode interessar a mais de um módulo: nenhum toma o lugar do outro. */
export function mergeConsumers(
  ...modules: Array<Record<string, Record<string, EventConsumer>>>
): Record<string, Record<string, EventConsumer>> {
  const merged: Record<string, Record<string, EventConsumer>> = {};
  for (const consumers of modules) {
    for (const [event, byModule] of Object.entries(consumers)) merged[event] = { ...merged[event], ...byModule };
  }
  return merged;
}

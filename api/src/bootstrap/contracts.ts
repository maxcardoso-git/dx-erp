import type { ApprovalGate } from '../modules/approvals/application/ports/approvals.js';
import { createDecisionConsumer } from '../modules/contracts/adapters/outbound/decision-consumer.js';
import { createMarginJobs, queueMarginRefresh } from '../modules/contracts/adapters/outbound/margin-jobs.js';
import { createContractStore } from '../modules/contracts/adapters/outbound/prisma-contract-store.js';
import { ContractRegistry } from '../modules/contracts/application/contract-registry.js';
import { CostRegistry } from '../modules/contracts/application/cost-registry.js';
import { MarginProjection } from '../modules/contracts/application/margin-projection.js';
import type { ContractReferences } from '../modules/contracts/application/ports/contracts.js';
import { REVENUE_TAXES } from '../modules/contracts/domain/margin.js';
import type { createPrismaClient, Transaction } from '../shared/infrastructure/database.js';
import type { EventConsumer, JobHandler } from '../shared/infrastructure/queue.js';
import type { ContractServices } from './app.js';

export interface ContractOptions {
  prisma: ReturnType<typeof createPrismaClient>;
  approvals: ApprovalGate<Transaction>;
  now?: () => Date;
}

const toDay = (date: Date): string => date.toISOString().slice(0, 10);

const references: ContractReferences<Transaction> = {
  isActiveCustomer: async (tx, id) =>
    (await tx.parceiro.count({ where: { id, status: 'ATIVO', papeis: { has: 'CLIENTE' } } })) > 0,
  isActiveCostCenter: async (tx, id) => (await tx.centroCusto.count({ where: { id, ativo: true } })) > 0,
  isActivePerson: async (tx, id) => (await tx.usuario.count({ where: { id, status: 'ATIVO' } })) > 0,
  // Só as gerais: o contrato ainda não diz a cidade nem o serviço.
  listRevenueTaxes: async (tx) => {
    const rows = await tx.parametroFiscal.findMany({
      where: { tributo: { in: [...REVENUE_TAXES] }, municipioIbge: null, servicoCodigo: null },
    });
    return rows.map((row) => ({
      aliquota: row.aliquota.toString(),
      vigenciaInicio: toDay(row.vigenciaInicio),
      vigenciaFim: row.vigenciaFim && toDay(row.vigenciaFim),
    }));
  },
};

export function composeContracts({ prisma, approvals, now = () => new Date() }: ContractOptions): {
  services: ContractServices;
  jobs: Record<string, JobHandler>;
  consumers: Record<string, Record<string, EventConsumer>>;
  /** Conferência diária da margem guardada de uma empresa. */
  margins: MarginProjection;
} {
  const options = { references, approvals };
  const store = createContractStore(prisma, options);
  const margins = new MarginProjection(store);
  return {
    services: { contracts: new ContractRegistry(store, now), costs: new CostRegistry(store) },
    jobs: createMarginJobs(margins),
    margins,
    consumers: {
      DocumentoAprovado: { contracts: createDecisionConsumer(options, true, now) },
      DocumentoRecusado: { contracts: createDecisionConsumer(options, false, now) },
      AliquotaAlterada: { contracts: queueMarginRefresh },
    },
  };
}

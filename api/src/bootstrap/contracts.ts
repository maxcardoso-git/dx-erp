import type { ApprovalGate } from '../modules/approvals/application/ports/approvals.js';
import { createDecisionConsumer } from '../modules/contracts/adapters/outbound/decision-consumer.js';
import { createContractStore } from '../modules/contracts/adapters/outbound/prisma-contract-store.js';
import { ContractRegistry } from '../modules/contracts/application/contract-registry.js';
import type { ContractReferences } from '../modules/contracts/application/ports/contracts.js';
import type { createPrismaClient, Transaction } from '../shared/infrastructure/database.js';
import type { EventConsumer } from '../shared/infrastructure/queue.js';
import type { ContractServices } from './app.js';

export interface ContractOptions {
  prisma: ReturnType<typeof createPrismaClient>;
  approvals: ApprovalGate<Transaction>;
  now?: () => Date;
}

const references: ContractReferences<Transaction> = {
  isActiveCustomer: async (tx, id) =>
    (await tx.parceiro.count({ where: { id, status: 'ATIVO', papeis: { has: 'CLIENTE' } } })) > 0,
  isActiveCostCenter: async (tx, id) => (await tx.centroCusto.count({ where: { id, ativo: true } })) > 0,
  isActivePerson: async (tx, id) => (await tx.usuario.count({ where: { id, status: 'ATIVO' } })) > 0,
};

export function composeContracts({ prisma, approvals, now = () => new Date() }: ContractOptions): {
  services: ContractServices;
  consumers: Record<string, Record<string, EventConsumer>>;
} {
  const options = { references, approvals };
  return {
    services: { contracts: new ContractRegistry(createContractStore(prisma, options), now) },
    consumers: {
      DocumentoAprovado: { contracts: createDecisionConsumer(options, true, now) },
      DocumentoRecusado: { contracts: createDecisionConsumer(options, false, now) },
    },
  };
}

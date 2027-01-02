import type { EventConsumer } from '../../../../shared/infrastructure/queue.js';
import { applyDecision } from '../../application/approval-outcome.js';
import { createContractRepository, type ContractStoreOptions } from './prisma-contract-store.js';

const DOCUMENTS = ['CONTRATO', 'ADITIVO', 'PREVISAO'] as const;

/** Leva a decisão de `approvals` ao contrato, ao aditivo ou à previsão. Os outros documentos não são daqui. */
export function createDecisionConsumer(
  options: ContractStoreOptions,
  approved: boolean,
  now: () => Date,
): EventConsumer {
  return async (tx, { empresaId, payload }) => {
    const { tipoDocumento: given, documentoId } = payload as { tipoDocumento: string; documentoId: string };
    const tipoDocumento = DOCUMENTS.find((document) => document === given);
    if (!tipoDocumento) return;
    const repo = createContractRepository(tx, { empresaId }, options);
    await applyDecision(repo, { tipoDocumento, documentoId }, approved, now());
  };
}

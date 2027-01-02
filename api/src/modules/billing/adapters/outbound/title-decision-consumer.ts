import type { EventConsumer } from '../../../../shared/infrastructure/queue.js';
import { applyTitleDecision } from '../../application/titles.js';
import { createBillingRepository, type BillingStoreOptions } from './prisma-billing-store.js';

/** Leva a decisão de `approvals` ao título. Os outros documentos não são daqui. */
export function createTitleDecisionConsumer(options: BillingStoreOptions, approved: boolean): EventConsumer {
  return async (tx, { empresaId, payload }) => {
    const { tipoDocumento, documentoId } = payload as { tipoDocumento: string; documentoId: string };
    if (tipoDocumento !== 'TITULO') return;
    await applyTitleDecision(createBillingRepository(tx, { empresaId }, options), documentoId, approved);
  };
}

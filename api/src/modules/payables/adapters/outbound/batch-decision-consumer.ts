import type { EventConsumer } from '../../../../shared/infrastructure/queue.js';
import { applyBatchDecision } from '../../application/payment-batches.js';
import { createBatchRepository, type BatchStoreOptions } from './prisma-batch-store.js';

/** Leva a decisão de `approvals` ao lote. Os outros documentos não são daqui. */
export function createBatchDecisionConsumer(options: BatchStoreOptions, approved: boolean): EventConsumer {
  return async (tx, { empresaId, payload }) => {
    const { tipoDocumento, documentoId } = payload as { tipoDocumento: string; documentoId: string };
    if (tipoDocumento !== 'LOTE_PAGAMENTO') return;
    await applyBatchDecision(createBatchRepository(tx, { empresaId }, options), documentoId, approved);
  };
}

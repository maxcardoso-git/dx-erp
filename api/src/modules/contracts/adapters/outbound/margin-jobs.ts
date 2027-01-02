import { enqueue, type EventConsumer, type JobHandler } from '../../../../shared/infrastructure/queue.js';
import { refreshRealized, type MarginProjection } from '../../application/margin-projection.js';
import { createContractRepository, type ContractStoreOptions } from './prisma-contract-store.js';

const REFRESH_JOB = 'contracts.refazer_margem';

/** Alíquota nova muda a margem de todos. Uma tarefa por contrato: a falha de um não para os outros. */
export const queueMarginRefresh: EventConsumer = async (tx, { empresaId }) => {
  const contracts = await tx.contrato.findMany({ select: { id: true } });
  for (const { id } of contracts) {
    await enqueue(tx, { empresaId, type: REFRESH_JOB, payload: { contratoId: id } });
  }
};

/** Um título passou a contar. O contrato fica travado: dois títulos não refazem a soma ao mesmo tempo. */
export function createRealizedConsumer(options: ContractStoreOptions): EventConsumer {
  return async (tx, { empresaId, aggregateId }) => {
    const repo = createContractRepository(tx, { empresaId }, options);
    const contract = await repo.find(aggregateId, null, { lock: true });
    if (contract) await refreshRealized(repo, contract.id);
  };
}

export function createMarginJobs(projection: MarginProjection): Record<string, JobHandler> {
  return {
    [REFRESH_JOB]: ({ empresaId, payload }) =>
      projection.refresh(empresaId, (payload as { contratoId: string }).contratoId),
  };
}

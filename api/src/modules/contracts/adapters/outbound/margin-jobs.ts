import { enqueue, type EventConsumer, type JobHandler } from '../../../../shared/infrastructure/queue.js';
import type { MarginProjection } from '../../application/margin-projection.js';

const REFRESH_JOB = 'contracts.refazer_margem';

/** Alíquota nova muda a margem de todos. Uma tarefa por contrato: a falha de um não para os outros. */
export const queueMarginRefresh: EventConsumer = async (tx, { empresaId }) => {
  const contracts = await tx.contrato.findMany({ select: { id: true } });
  for (const { id } of contracts) {
    await enqueue(tx, { empresaId, type: REFRESH_JOB, payload: { contratoId: id } });
  }
};

export function createMarginJobs(projection: MarginProjection): Record<string, JobHandler> {
  return {
    [REFRESH_JOB]: ({ empresaId, payload }) =>
      projection.refresh(empresaId, (payload as { contratoId: string }).contratoId),
  };
}

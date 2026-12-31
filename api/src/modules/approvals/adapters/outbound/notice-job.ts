import type { PrismaClient } from '../../../../generated/prisma/client.js';
import { withTenant, type Transaction } from '../../../../shared/infrastructure/database.js';
import type { Mailer } from '../../../../shared/infrastructure/mailer.js';
import type { JobHandler } from '../../../../shared/infrastructure/queue.js';
import type { ApproverDirectory } from '../../application/ports/approvals.js';
import type { NoticePayload } from './prisma-approval-store.js';

/** Avisa que o prazo venceu. A mensagem não leva valor nem nome: os dados ficam no sistema. */
export function createNoticeJob(deps: {
  prisma: PrismaClient;
  mailer: Mailer;
  directory: ApproverDirectory<Transaction>;
  appUrl: string;
}): JobHandler {
  return async ({ empresaId, payload }) => {
    const { solicitacaoId, usuarioId } = payload as unknown as NoticePayload;
    const email = await withTenant(deps.prisma, { empresaId }, async (tx) => {
      const request = await tx.solicitacaoAprovacao.findUnique({ where: { id: solicitacaoId } });
      // Decidido ou anulado enquanto o aviso esperava na fila.
      return request?.status === 'PENDENTE' ? deps.directory.emailOf(tx, usuarioId) : null;
    });
    if (!email) return;

    await deps.mailer.send({
      to: email,
      subject: 'Aprovação com prazo vencido no Supply',
      text: [
        'O prazo de um pedido de aprovação venceu, e ele continua sem decisão.',
        `Para ver as aprovações pendentes, abra: ${deps.appUrl}`,
      ].join('\n\n'),
    });
  };
}

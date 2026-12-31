import type { PrismaClient } from '../../../../generated/prisma/client.js';
import { withTenant } from '../../../../shared/infrastructure/database.js';
import type { Mailer } from '../../../../shared/infrastructure/mailer.js';
import { enqueue, type JobHandler } from '../../../../shared/infrastructure/queue.js';
import { approverDirectory } from './approver-directory.js';

export const AUDIT_ALERT_JOB = 'identity.avisar_auditoria';

/** Menos que um dia: a verificação diária avisa de novo, mas um Backend que reinicia não repete o aviso. */
const QUIET_MS = 20 * 60 * 60 * 1000;

/** Um aviso por pessoa na fila: a falha de um endereço não impede os outros. */
export function createAuditWarning(prisma: PrismaClient): (empresaId: string) => Promise<void> {
  return (empresaId) =>
    withTenant(prisma, { empresaId }, async (tx) => {
      const recent = await tx.job.findFirst({
        where: { type: AUDIT_ALERT_JOB, createdAt: { gt: new Date(Date.now() - QUIET_MS) } },
      });
      if (recent) return;
      for (const usuarioId of await approverDirectory.membersOf(tx, ['ADMINISTRADOR', 'AUDITOR'], null)) {
        await enqueue(tx, { empresaId, type: AUDIT_ALERT_JOB, payload: { usuarioId } });
      }
    });
}

export function createAuditAlertJob(deps: {
  prisma: PrismaClient;
  mailer: Mailer;
  appUrl: string;
}): JobHandler {
  return async ({ empresaId, payload }) => {
    const { usuarioId } = payload as { usuarioId: string };
    const email = await withTenant(deps.prisma, { empresaId }, (tx) =>
      approverDirectory.emailOf(tx, usuarioId),
    );
    if (!email) return;

    await deps.mailer.send({
      to: email,
      subject: 'Alerta: a auditoria do Supply foi alterada',
      text: [
        'A verificação diária encontrou um registro de auditoria que não confere. Alguém pode ter alterado ou apagado registros direto no banco de dados.',
        'Avise quem cuida do servidor e não apague nada: os registros e as cópias de segurança são a prova.',
        `O sistema fica em: ${deps.appUrl}`,
      ].join('\n\n'),
    });
  };
}

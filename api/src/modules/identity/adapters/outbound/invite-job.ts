import type { PrismaClient } from '../../../../generated/prisma/client.js';
import { withTenant } from '../../../../shared/infrastructure/database.js';
import type { Mailer } from '../../../../shared/infrastructure/mailer.js';
import type { JobHandler } from '../../../../shared/infrastructure/queue.js';
import type { SecretBox } from '../../application/ports/identity.js';

/**
 * O link é montado só na hora do envio: o banco e a fila não guardam nada que sirva para entrar.
 * Fica depois do "#", que o navegador não envia ao servidor nem aparece em registros.
 */
export function inviteLink(appUrl: string, secrets: SecretBox, conviteId: string): string {
  return `${appUrl}/convite#${conviteId}.${secrets.sign(conviteId)}`;
}

export function createInviteJob(deps: {
  prisma: PrismaClient;
  mailer: Mailer;
  secrets: SecretBox;
  appUrl: string;
}): JobHandler {
  return async ({ empresaId, payload }) => {
    const { conviteId } = payload as { conviteId: string };
    const invite = await withTenant(deps.prisma, { empresaId }, async (tx) => {
      const found = await tx.convite.findUnique({
        where: { id: conviteId },
        include: { usuario: { select: { nome: true, email: true } } },
      });
      const empresa = await tx.empresa.findUniqueOrThrow({ where: { id: empresaId } });
      return found && { ...found, empresa: empresa.razaoSocial };
    });
    // Usado, trocado por outro ou vencido enquanto esperava na fila.
    if (!invite || invite.usadoEm || invite.expiraEm <= new Date()) return;

    await deps.mailer.send({
      to: invite.usuario.email,
      subject: 'Seu convite para o Supply',
      text: [
        `Olá, ${invite.usuario.nome}.`,
        `Você foi convidado a usar o Supply, em nome de ${invite.empresa}.`,
        `Para criar a sua senha, abra: ${inviteLink(deps.appUrl, deps.secrets, conviteId)}`,
        'O link vale por 72 horas e só pode ser usado uma vez.',
        'Se você não esperava este convite, ignore esta mensagem.',
      ].join('\n\n'),
    });
  };
}

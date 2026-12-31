import type { ApproverDirectory } from '../../../approvals/application/ports/approvals.js';
import { SYSTEM_PROFILES, type SystemProfile } from '../../../../shared/domain/access.js';
import type { Transaction } from '../../../../shared/infrastructure/database.js';

/** Responde a `approvals` quem são as pessoas de cada perfil. */
export const approverDirectory: ApproverDirectory<Transaction> = {
  async rolesOf(tx, usuarioId) {
    const rows = await tx.usuarioPerfil.findMany({
      where: { usuarioId },
      include: { perfil: { select: { chave: true } } },
    });
    return rows.flatMap(({ perfil: { chave }, escopoTipo, escopoIds }) =>
      chave !== null && Object.hasOwn(SYSTEM_PROFILES, chave)
        ? [{ perfil: chave as SystemProfile, escopoTipo, escopoIds }]
        : [],
    );
  },

  async membersOf(tx, perfis, contratoId) {
    const rows = await tx.usuario.findMany({
      where: {
        status: 'ATIVO',
        perfis: {
          some: {
            perfil: { chave: { in: perfis } },
            OR: [
              { escopoTipo: 'EMPRESA' },
              ...(contratoId ? [{ escopoTipo: 'CONTRATO' as const, escopoIds: { has: contratoId } }] : []),
            ],
          },
        },
      },
      select: { id: true },
    });
    return rows.map(({ id }) => id);
  },

  async emailOf(tx, usuarioId) {
    const user = await tx.usuario.findUnique({ where: { id: usuarioId }, select: { email: true, status: true } });
    return user?.status === 'ATIVO' ? user.email : null;
  },
};

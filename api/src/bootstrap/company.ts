import { createRepository } from '../modules/identity/adapters/outbound/prisma-identity-store.js';
import { INVITE_MS, normalizeEmail } from '../modules/identity/domain/user.js';
import { SYSTEM_PROFILES, type SystemProfile } from '../shared/domain/access.js';
import { newId } from '../shared/domain/ids.js';
import { withTenant, type createPrismaClient } from '../shared/infrastructure/database.js';

export const TAX_REGIMES = [
  'SIMPLES_NACIONAL',
  'LUCRO_PRESUMIDO',
  'LUCRO_REAL',
  'MEI',
  'NAO_SE_APLICA',
] as const;

export interface NewCompany {
  razaoSocial: string;
  cnpj: string;
  regimeTributario: (typeof TAX_REGIMES)[number];
  admin: { nome: string; email: string };
}

/**
 * Cria a empresa, os perfis do sistema e o convite do primeiro administrador, sem senha padrão.
 * Usa o acesso de quem migra o banco: o papel da aplicação não cria empresas.
 */
export function createCompany(
  prisma: ReturnType<typeof createPrismaClient>,
  { admin, ...company }: NewCompany,
): Promise<string> {
  const empresaId = newId();
  return withTenant(prisma, { empresaId }, async (tx) => {
    await tx.empresa.create({ data: { id: empresaId, ...company } });
    const repo = createRepository(tx, { empresaId });

    const perfilId = newId();
    for (const chave of Object.keys(SYSTEM_PROFILES) as SystemProfile[]) {
      const id = chave === 'ADMINISTRADOR' ? perfilId : newId();
      await repo.createProfile({ id, chave, ...SYSTEM_PROFILES[chave], permissoes: [] });
    }

    const usuarioId = newId();
    await repo.createUser({ id: usuarioId, nome: admin.nome, email: normalizeEmail(admin.email) });
    await repo.replaceUserProfiles(usuarioId, [{ perfilId, escopoTipo: 'EMPRESA', escopoIds: [] }]);
    const conviteId = newId();
    await repo.createInvite({ id: conviteId, usuarioId, expiraEm: new Date(Date.now() + INVITE_MS) });
    await repo.enqueueInvite(conviteId);
    await repo.audit({ action: 'EMPRESA_CRIADA', entity: 'empresa', entityId: empresaId });
    return empresaId;
  });
}

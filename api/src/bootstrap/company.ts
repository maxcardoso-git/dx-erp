import { insertRules } from '../modules/approvals/adapters/outbound/prisma-approval-store.js';
import { DOCUMENT_TYPES, type ApprovalRule, type Level } from '../modules/approvals/domain/approval.js';
import { createRepository } from '../modules/identity/adapters/outbound/prisma-identity-store.js';
import { INVITE_MS, normalizeEmail } from '../modules/identity/domain/user.js';
import { SYSTEM_PROFILES, type SystemProfile } from '../shared/domain/access.js';
import { newId } from '../shared/domain/ids.js';
import { withTenant, type createPrismaClient, type Transaction } from '../shared/infrastructure/database.js';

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
  /** Cadastra a regra provisória de aprovação da homologação. O Administrador pode mudá-la depois. */
  alcadaProvisoria?: boolean;
}

const FINANCE_LEVEL: Level = { aprovadores: ['FINANCEIRO'] };
const ADMIN_LEVEL: Level = { aprovadores: ['ADMINISTRADOR'] };

/** Até R$ 5.000,00 aprova o Financeiro. Acima, o Financeiro e depois o Administrador. */
const PROVISIONAL_RULES: Array<Pick<ApprovalRule, 'faixaMin' | 'faixaMax' | 'niveis' | 'prazoHoras'>> = [
  { faixaMin: '0.00', faixaMax: '5000.00', niveis: [FINANCE_LEVEL], prazoHoras: 48 },
  { faixaMin: '5000.01', faixaMax: null, niveis: [FINANCE_LEVEL, ADMIN_LEVEL], prazoHoras: 48 },
];

/** A faixa da previsão é em pontos de margem: até 2, um nível; acima, dois (R14). */
const FORECAST_RULES: typeof PROVISIONAL_RULES = [
  { faixaMin: '0.00', faixaMax: '2.00', niveis: [FINANCE_LEVEL], prazoHoras: 48 },
  { faixaMin: '2.01', faixaMax: null, niveis: [FINANCE_LEVEL, ADMIN_LEVEL], prazoHoras: 48 },
];

async function createProvisionalRules(tx: Transaction, empresaId: string): Promise<void> {
  const rules = DOCUMENT_TYPES.flatMap((tipoDocumento) =>
    (tipoDocumento === 'PREVISAO' ? FORECAST_RULES : PROVISIONAL_RULES).map((rule) => ({ ...rule, tipoDocumento, id: newId() })),
  );
  await insertRules(tx, empresaId, rules);
}

/**
 * Cria a empresa, os perfis do sistema e o convite do primeiro administrador, sem senha padrão.
 * Usa o acesso de quem migra o banco: o papel da aplicação não cria empresas.
 */
export function createCompany(
  prisma: ReturnType<typeof createPrismaClient>,
  { admin, alcadaProvisoria = false, ...company }: NewCompany,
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
    if (alcadaProvisoria) await createProvisionalRules(tx, empresaId);
    await repo.audit({
      action: 'EMPRESA_CRIADA',
      entity: 'empresa',
      entityId: empresaId,
      after: { alcadaProvisoria },
    });
    return empresaId;
  });
}

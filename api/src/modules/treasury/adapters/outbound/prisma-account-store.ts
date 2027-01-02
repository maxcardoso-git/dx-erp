import type { PrismaClient } from '../../../../generated/prisma/client.js';
import { recordAudit, withTenant, type Transaction } from '../../../../shared/infrastructure/database.js';
import type { Secrets } from '../../../../shared/infrastructure/secrets.js';
import type { AccountStore, CompanyAccounts } from '../../application/ports/treasury.js';

type Box = Pick<Secrets, 'encrypt' | 'decrypt'>;

const PUBLIC_FIELDS = {
  id: true,
  nome: true,
  banco: true,
  agencia: true,
  numeroFinal: true,
  ativa: true,
  version: true,
} as const;

export function createAccountStore(prisma: PrismaClient, secrets: Box): AccountStore {
  return {
    run: (context, work) =>
      withTenant(prisma, context, (tx) =>
        work({
          async create(account, numero) {
            const numeroCifrado = secrets.encrypt(numero, account.id);
            await tx.contaBancaria.create({ data: { ...account, numeroCifrado, empresaId: context.empresaId } });
          },
          list: () => tx.contaBancaria.findMany({ select: PUBLIC_FIELDS, orderBy: { nome: 'asc' } }),
          async find(id, options) {
            if (options?.lock) await tx.$queryRaw`SELECT 1 FROM conta_bancaria WHERE id = ${id}::uuid FOR UPDATE`;
            return tx.contaBancaria.findUnique({ where: { id }, select: PUBLIC_FIELDS });
          },
          async setActive(id, ativa) {
            await tx.contaBancaria.update({ where: { id }, data: { ativa, version: { increment: 1 } } });
          },
          audit: (entry) => recordAudit(tx, context, entry),
        }),
      ),
  };
}

export function createCompanyAccounts(secrets: Box): CompanyAccounts<Transaction> {
  return {
    async find(tx, id) {
      const row = await tx.contaBancaria.findUnique({ where: { id } });
      if (!row) return null;
      const { banco, agencia, ativa, numeroCifrado } = row;
      return { banco, agencia, ativa, numero: secrets.decrypt(numeroCifrado, id) };
    },
  };
}

import type { PrismaClient } from '../../../../generated/prisma/client.js';
import type { TenantContext } from '../../../../shared/application/request-context.js';
import { AppError } from '../../../../shared/domain/errors.js';
import { recordAudit, withTenant, type Transaction } from '../../../../shared/infrastructure/database.js';
import { isUniqueViolation } from '../../../../shared/infrastructure/database-errors.js';
import type { PartnerRepository, PartnerStore } from '../../application/ports/parties.js';

/** Sem os campos de controle do banco nem os dados bancários, que têm rota e permissão próprias. */
const HIDDEN = {
  empresaId: true,
  createdAt: true,
  updatedAt: true,
  bancoDadosEnc: true,
  bancoAlteradoEm: true,
  bancoAlteradoPor: true,
  bancoConfirmadoEm: true,
  bancoConfirmadoPor: true,
} as const;

function createRepository(tx: Transaction, context: TenantContext): PartnerRepository {
  return {
    list: (roles, { limit, cursor }) =>
      tx.parceiro.findMany({
        where: { papeis: { hasSome: [...roles] }, ...(cursor && { id: { gt: cursor } }) },
        orderBy: { id: 'asc' },
        take: limit,
        omit: HIDDEN,
      }),
    async find(id, options) {
      if (options?.lock) await tx.$queryRaw`SELECT 1 FROM parceiro WHERE id = ${id}::uuid FOR UPDATE`;
      return tx.parceiro.findUnique({ where: { id }, omit: HIDDEN });
    },
    async create(partner) {
      try {
        await tx.parceiro.create({ data: { ...partner, empresaId: context.empresaId } });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw new AppError('conflict', 'DOCUMENTO_DUPLICADO', 'Já existe um cadastro com este CNPJ');
      }
    },
    async update({ id, ...data }) {
      await tx.parceiro.update({ where: { id }, data });
    },
    audit: (entry) => recordAudit(tx, context, entry),
  };
}

export function createPartnerStore(prisma: PrismaClient): PartnerStore {
  return {
    run: (context, work) => withTenant(prisma, context, (tx) => work(createRepository(tx, context))),
  };
}

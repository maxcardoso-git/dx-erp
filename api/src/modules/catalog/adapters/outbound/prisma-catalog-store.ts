import type { Prisma, PrismaClient } from '../../../../generated/prisma/client.js';
import type { TenantContext } from '../../../../shared/application/request-context.js';
import { AppError } from '../../../../shared/domain/errors.js';
import { newId } from '../../../../shared/domain/ids.js';
import { recordAudit, withTenant, type Transaction } from '../../../../shared/infrastructure/database.js';
import {
  isForeignKeyViolation,
  isUniqueViolation,
} from '../../../../shared/infrastructure/database-errors.js';
import type { CatalogRepository, CatalogStore, Page } from '../../application/ports/catalog.js';
import type { TaxRate } from '../../domain/catalog.js';

const HIDDEN = { empresaId: true } as const;

const toDate = (day: string): Date => new Date(`${day}T00:00:00Z`);
const toDay = (date: Date): string => date.toISOString().slice(0, 10);

function toTaxRate({
  aliquota,
  vigenciaInicio,
  vigenciaFim,
  empresaId: _empresaId,
  ...rate
}: Prisma.ParametroFiscalGetPayload<object>): TaxRate {
  return {
    ...rate,
    aliquota: aliquota.toString(),
    vigenciaInicio: toDay(vigenciaInicio),
    vigenciaFim: vigenciaFim && toDay(vigenciaFim),
  };
}

const toColumns = ({ vigenciaInicio, vigenciaFim, ...rate }: TaxRate) => ({
  ...rate,
  vigenciaInicio: toDate(vigenciaInicio),
  vigenciaFim: vigenciaFim === null ? null : toDate(vigenciaFim),
});

const paging = ({ limit, cursor }: Page) => ({
  take: limit,
  ...(cursor && { cursor: { id: cursor }, skip: 1 }),
});

function duplicatedCode(error: unknown): unknown {
  return isUniqueViolation(error)
    ? new AppError('conflict', 'CODIGO_DUPLICADO', 'Este código já está em uso')
    : error;
}

function createRepository(tx: Transaction, context: TenantContext): CatalogRepository {
  const { empresaId } = context;
  return {
    listAccounts: (page) =>
      tx.planoConta.findMany({ ...paging(page), orderBy: { codigo: 'asc' }, omit: HIDDEN }),
    async findAccount(id, options) {
      if (options?.lock) await tx.$queryRaw`SELECT 1 FROM plano_conta WHERE id = ${id}::uuid FOR UPDATE`;
      return tx.planoConta.findUnique({ where: { id }, omit: HIDDEN });
    },
    async createAccount(account) {
      try {
        await tx.planoConta.create({ data: { ...account, empresaId } });
      } catch (error) {
        throw duplicatedCode(error);
      }
    },
    async updateAccount({ id, nome, exigeContrato, ativa }) {
      await tx.planoConta.update({ where: { id }, data: { nome, exigeContrato, ativa } });
    },
    async deleteAccount(id) {
      try {
        await tx.planoConta.delete({ where: { id } });
      } catch (error) {
        // Quem recusa é a chave estrangeira: vale também para um lançamento gravado neste instante.
        if (!isForeignKeyViolation(error)) throw error;
        throw new AppError(
          'conflict',
          'CONTA_EM_USO',
          'Esta conta está em uso e não pode ser excluída. Você pode inativá-la',
        );
      }
    },

    listCostCenters: (page) =>
      tx.centroCusto.findMany({ ...paging(page), orderBy: { codigo: 'asc' }, omit: HIDDEN }),
    async findCostCenter(id, options) {
      if (options?.lock) await tx.$queryRaw`SELECT 1 FROM centro_custo WHERE id = ${id}::uuid FOR UPDATE`;
      return tx.centroCusto.findUnique({ where: { id }, omit: HIDDEN });
    },
    async createCostCenter(costCenter) {
      try {
        await tx.centroCusto.create({ data: { ...costCenter, empresaId } });
      } catch (error) {
        throw duplicatedCode(error);
      }
    },
    async updateCostCenter({ id, nome, ativo }) {
      await tx.centroCusto.update({ where: { id }, data: { nome, ativo } });
    },

    async listTaxRates(page) {
      const rows = await tx.parametroFiscal.findMany({
        ...paging(page),
        orderBy: [{ tributo: 'asc' }, { vigenciaInicio: 'desc' }, { id: 'asc' }],
      });
      return rows.map(toTaxRate);
    },
    async findTaxRate(id) {
      const row = await tx.parametroFiscal.findUnique({ where: { id } });
      return row && toTaxRate(row);
    },
    async lockTaxRates() {
      const lock = `parametro_fiscal:${empresaId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
    },
    async hasOverlap({ id, tributo, municipioIbge, servicoCodigo, vigenciaInicio, vigenciaFim }) {
      const found = await tx.parametroFiscal.findFirst({
        where: {
          id: { not: id },
          tributo,
          municipioIbge,
          servicoCodigo,
          ...(vigenciaFim !== null && { vigenciaInicio: { lte: toDate(vigenciaFim) } }),
          OR: [{ vigenciaFim: null }, { vigenciaFim: { gte: toDate(vigenciaInicio) } }],
        },
      });
      return found !== null;
    },
    async createTaxRate(rate) {
      await tx.parametroFiscal.create({ data: { ...toColumns(rate), empresaId } });
    },
    async updateTaxRate(rate) {
      const { id, ...data } = toColumns(rate);
      await tx.parametroFiscal.update({ where: { id }, data });
    },

    async publishTaxRateChange(id) {
      await tx.outboxEvent.create({
        data: {
          id: newId(),
          empresaId,
          type: 'AliquotaAlterada',
          aggregateId: id,
          payload: { parametroFiscalId: id },
          occurredAt: new Date(),
        },
      });
    },

    audit: (entry) => recordAudit(tx, context, entry),
  };
}

export function createCatalogStore(prisma: PrismaClient): CatalogStore {
  return {
    run: (context, work) => withTenant(prisma, context, (tx) => work(createRepository(tx, context))),
  };
}

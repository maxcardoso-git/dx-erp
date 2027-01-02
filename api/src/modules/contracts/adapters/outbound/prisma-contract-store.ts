import type { Prisma, PrismaClient } from '../../../../generated/prisma/client.js';
import type { TenantContext } from '../../../../shared/application/request-context.js';
import { newId } from '../../../../shared/domain/ids.js';
import { recordAudit, withTenant, type Transaction } from '../../../../shared/infrastructure/database.js';
import type { ApprovalGate } from '../../../approvals/application/ports/approvals.js';
import type {
  Amendment,
  Contract,
  ContractReferences,
  ContractRepository,
  ContractStore,
  CostPlan,
  Forecast,
  Reach,
  Schedule,
} from '../../application/ports/contracts.js';
import type { CostItem } from '../../domain/cost-plan.js';

export interface ContractStoreOptions {
  references: ContractReferences<Transaction>;
  approvals: ApprovalGate<Transaction>;
}

/** Sem os campos de controle do banco. */
const HIDDEN = { empresaId: true, createdAt: true, updatedAt: true } as const;
const WITH_PARTS = {
  condicoes: { orderBy: { ordem: 'asc' } },
  linhas: { orderBy: [{ competencia: 'asc' }, { condicao: 'asc' }] },
} as const satisfies Prisma.CronogramaReceitaInclude;
const WITH_COSTS = {
  linhas: { orderBy: [{ ordem: 'asc' }, { competencia: 'asc' }], include: { item: true } },
} as const satisfies Prisma.PlanoCustoInclude;

const dateOf = (day: string): Date => new Date(`${day}T00:00:00Z`);
const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

type ContractRow = Omit<Prisma.ContratoGetPayload<object>, keyof typeof HIDDEN>;
type ScheduleRow = Prisma.CronogramaReceitaGetPayload<{ include: typeof WITH_PARTS }>;

function toContract(row: ContractRow): Contract {
  return {
    ...row,
    assinatura: dayOf(row.assinatura),
    inicioVigencia: dayOf(row.inicioVigencia),
    inicioFaturamento: dayOf(row.inicioFaturamento),
    fimVigencia: dayOf(row.fimVigencia),
    valorTotal: row.valorTotal.toFixed(2),
    margemMinima: row.margemMinima?.toString() ?? null,
  };
}

const toContractData = ({ assinatura, inicioVigencia, inicioFaturamento, fimVigencia, ...data }: Contract) => ({
  ...data,
  assinatura: dateOf(assinatura),
  inicioVigencia: dateOf(inicioVigencia),
  inicioFaturamento: dateOf(inicioFaturamento),
  fimVigencia: dateOf(fimVigencia),
});

function toSchedule({ empresaId: _empresaId, condicoes, linhas, ...row }: ScheduleRow): Schedule {
  return {
    ...row,
    valorTotal: row.valorTotal.toFixed(2),
    fimVigencia: dayOf(row.fimVigencia),
    condicoes: condicoes.map((item) => ({
      tipo: item.tipo,
      valor: item.valor?.toFixed(2) ?? null,
      percentual: item.percentual?.toString() ?? null,
      competenciaInicio: item.competenciaInicio,
      competenciaFim: item.competenciaFim,
      observacao: item.observacao,
    })),
    linhas: linhas.map(({ competencia, valor, condicao }) => ({
      competencia,
      valor: valor.toFixed(2),
      condicao,
    })),
  };
}

function toCostPlan({
  empresaId: _empresaId,
  linhas,
  ...row
}: Prisma.PlanoCustoGetPayload<{ include: typeof WITH_COSTS }>): CostPlan {
  const itens = new Map<string, CostItem>();
  for (const { item, competencia, valor } of linhas) {
    const { id, tipo, descricao } = item;
    const cost = itens.get(id) ?? { id, tipo, descricao, meses: [] };
    cost.meses.push({ competencia, valor: valor.toFixed(2) });
    itens.set(id, cost);
  }
  return { ...row, itens: [...itens.values()] };
}

function toAmendment(row: Prisma.AditivoGetPayload<object>): Amendment {
  const { empresaId: _empresaId, vigenteDesde, ...data } = row;
  return { ...data, vigenteDesde: dayOf(vigenteDesde) };
}

const toJson = (value: Forecast['ajustes'] | Forecast['realizado']): Prisma.InputJsonValue =>
  value as unknown as Prisma.InputJsonValue;

function toForecast({ empresaId: _empresaId, ...row }: Prisma.PrevisaoGetPayload<object>): Forecast {
  return {
    ...row,
    ajustes: row.ajustes as unknown as Forecast['ajustes'],
    realizado: row.realizado as unknown as Forecast['realizado'],
    margemAnterior: row.margemAnterior?.toFixed(4) ?? null,
    margemNova: row.margemNova?.toFixed(4) ?? null,
    variacaoPontos: row.variacaoPontos.toFixed(2),
  };
}

function reachFilter(reach: Reach): Prisma.ContratoWhereInput {
  if (!reach) return {};
  return {
    OR: [
      { gestorId: reach.gestorId },
      { id: { in: reach.contratoIds } },
      { centroCustoId: { in: reach.centroCustoIds } },
    ],
  };
}

export function createContractRepository(
  tx: Transaction,
  context: TenantContext,
  { references, approvals }: ContractStoreOptions,
): ContractRepository {
  const { empresaId } = context;

  const createParts = async ({ id: cronogramaId, condicoes, linhas }: Schedule): Promise<void> => {
    await tx.condicaoComercial.createMany({
      data: condicoes.map((item, ordem) => ({ ...item, id: newId(), empresaId, cronogramaId, ordem })),
    });
    await tx.linhaReceita.createMany({
      data: linhas.map((line) => ({ ...line, id: newId(), empresaId, cronogramaId })),
    });
  };

  return {
    async list(reach, { limit, cursor, status, cliente_id }) {
      const rows = await tx.contrato.findMany({
        where: {
          ...reachFilter(reach),
          ...(status && { status }),
          ...(cliente_id && { clienteId: cliente_id }),
          ...(cursor && { AND: { id: { gt: cursor } } }),
        },
        orderBy: { id: 'asc' },
        take: limit,
        omit: HIDDEN,
      });
      return rows.map(toContract);
    },
    async find(id, reach, options) {
      if (options?.lock) await tx.$queryRaw`SELECT 1 FROM contrato WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.contrato.findFirst({ where: { AND: [{ id }, reachFilter(reach)] }, omit: HIDDEN });
      return row && toContract(row);
    },
    async create(contract) {
      await tx.contrato.create({ data: { ...toContractData(contract), empresaId } });
    },
    async update(contract) {
      const { id, ...data } = toContractData(contract);
      await tx.contrato.update({ where: { id }, data });
    },
    async nextNumber(serie) {
      const { ultimo } = await tx.numerador.upsert({
        where: { empresaId_serie: { empresaId, serie } },
        create: { empresaId, serie, ultimo: 1 },
        update: { ultimo: { increment: 1 } },
      });
      return ultimo;
    },

    async listSchedules(contratoId) {
      const rows = await tx.cronogramaReceita.findMany({
        where: { contratoId },
        include: WITH_PARTS,
        orderBy: { versao: 'asc' },
      });
      return rows.map(toSchedule);
    },
    async createSchedule(schedule) {
      const { condicoes: _condicoes, linhas: _linhas, fimVigencia, ...data } = schedule;
      await tx.cronogramaReceita.create({ data: { ...data, empresaId, fimVigencia: dateOf(fimVigencia) } });
      await createParts(schedule);
    },
    async replaceSchedule(schedule) {
      const { id, valorTotal, fimVigencia, competenciaReferencia } = schedule;
      await tx.linhaReceita.deleteMany({ where: { cronogramaId: id } });
      await tx.condicaoComercial.deleteMany({ where: { cronogramaId: id } });
      await tx.cronogramaReceita.update({
        where: { id },
        data: { valorTotal, fimVigencia: dateOf(fimVigencia), competenciaReferencia },
      });
      await createParts(schedule);
    },
    async decideSchedule(id, status, aprovadoEm) {
      await tx.cronogramaReceita.update({ where: { id }, data: { status, aprovadoEm } });
    },

    async listCostPlans(contratoId) {
      const rows = await tx.planoCusto.findMany({
        where: { contratoId },
        include: WITH_COSTS,
        orderBy: { versao: 'asc' },
      });
      return rows.map(toCostPlan);
    },
    async createCostPlan({ itens, ...plan }) {
      const { id: planoId, contratoId } = plan;
      await tx.planoCusto.create({ data: { ...plan, empresaId } });
      await tx.itemCusto.createMany({
        data: itens.map(({ id, tipo, descricao }) => ({ id, empresaId, contratoId, tipo, descricao })),
        skipDuplicates: true,
      });
      await tx.linhaCusto.createMany({
        data: itens.flatMap(({ id: itemId, meses }, ordem) =>
          meses.map((month) => ({ ...month, empresaId, contratoId, planoId, itemId, ordem })),
        ),
      });
    },
    async deleteCostPlan({ id, itens }) {
      await tx.linhaCusto.deleteMany({ where: { planoId: id } });
      await tx.planoCusto.delete({ where: { id } });
      await tx.itemCusto.deleteMany({ where: { id: { in: itens.map((item) => item.id) } } });
    },
    async decideCostPlan(id, status, aprovadoEm) {
      await tx.planoCusto.update({ where: { id }, data: { status, aprovadoEm } });
    },

    async listIds() {
      const rows = await tx.contrato.findMany({ select: { id: true }, orderBy: { id: 'asc' } });
      return rows.map(({ id }) => id);
    },
    listRevenueTaxes: () => references.listRevenueTaxes(tx),
    async listMargin(contratoId) {
      const rows = await tx.margemContrato.findMany({
        where: { contratoId },
        omit: { empresaId: true, contratoId: true },
        orderBy: [{ cenario: 'asc' }, { competencia: 'asc' }],
      });
      return rows.map((row) => ({
        ...row,
        receitaBruta: row.receitaBruta.toFixed(2),
        impostos: row.impostos.toFixed(2),
        custos: row.custos.toFixed(2),
      }));
    },
    async replaceMargin(contratoId, rows) {
      await tx.margemContrato.deleteMany({ where: { contratoId, cenario: { not: 'REALIZADO' } } });
      await tx.margemContrato.createMany({ data: rows.map((row) => ({ ...row, empresaId, contratoId })) });
    },

    listRealized: (contratoId) => references.listRealized(tx, contratoId),
    async replaceRealized(contratoId, months) {
      await tx.margemContrato.deleteMany({ where: { contratoId, cenario: 'REALIZADO' } });
      await tx.margemContrato.createMany({
        data: months.map((month) => ({ ...month, cenario: 'REALIZADO' as const, empresaId, contratoId })),
      });
    },

    listClosedMonths: (lock) => references.listClosedMonths(tx, empresaId, lock),
    async listForecasts(contratoId) {
      // O id segue a ordem de criação.
      const rows = await tx.previsao.findMany({ where: { contratoId }, orderBy: { id: 'asc' } });
      return rows.map(toForecast);
    },
    async findForecast(id) {
      const row = await tx.previsao.findUnique({ where: { id } });
      return row && toForecast(row);
    },
    async createForecast({ ajustes, realizado, ...data }) {
      await tx.previsao.create({
        data: { ...data, empresaId, ajustes: toJson(ajustes), realizado: toJson(realizado) },
      });
    },
    async decideForecast(id, status, aprovadoEm) {
      await tx.previsao.update({ where: { id }, data: { status, aprovadoEm } });
    },

    async listAmendments(contratoId) {
      const rows = await tx.aditivo.findMany({ where: { contratoId }, orderBy: { numero: 'asc' } });
      return rows.map(toAmendment);
    },
    async findAmendment(id) {
      const row = await tx.aditivo.findUnique({ where: { id } });
      return row && toAmendment(row);
    },
    async createAmendment({ vigenteDesde, ...data }) {
      await tx.aditivo.create({ data: { ...data, empresaId, vigenteDesde: dateOf(vigenteDesde) } });
    },
    async updateAmendmentStatus(id, status) {
      await tx.aditivo.update({ where: { id }, data: { status } });
    },

    isActiveCustomer: (id) => references.isActiveCustomer(tx, id),
    isActiveCostCenter: (id) => references.isActiveCostCenter(tx, id),
    isActivePerson: (id) => references.isActivePerson(tx, id),

    async submitApproval(submission) {
      if (!context.userId) throw new Error('Envio para aprovação sem usuário');
      await approvals.submit(tx, { ...context, userId: context.userId }, submission);
    },
    annulApproval: (document) => approvals.annul(tx, context, document),
    isApproved: (document, hash) => approvals.isApproved(tx, context, document, hash),
    audit: (entry) => recordAudit(tx, context, entry),
  };
}

export function createContractStore(prisma: PrismaClient, options: ContractStoreOptions): ContractStore {
  return {
    run: (context, work) =>
      withTenant(prisma, context, (tx) => work(createContractRepository(tx, context, options))),
  };
}

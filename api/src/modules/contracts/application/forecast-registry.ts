import type { RequestOrigin } from '../../../shared/application/request-context.js';
import type { Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import { assertCanForecast } from '../domain/contract.js';
import {
  adjustCosts,
  adjustRevenue,
  checkAdjustments,
  closedMonths,
  marginVariation,
  withRealized,
  type NewAdjustment,
} from '../domain/forecast.js';
import { figuresOf, type MarginMonth } from '../domain/margin.js';
import { changeContract, currentPlan, currentSchedule, readContract } from './contract-access.js';
import { forecastHash } from './forecast-outcome.js';
import { plannedMargin } from './margin-projection.js';
import type {
  Contract,
  ContractRepository,
  ContractStore,
  CostPlan,
  Forecast,
  MarginRow,
  Schedule,
} from './ports/contracts.js';

export interface ForecastRevision {
  ajustes: NewAdjustment[];
  version: number;
}

export interface ForecastMonth extends MarginMonth {
  /** Mês fechado mostra o realizado e não aceita ajuste. */
  fechado: boolean;
}

export interface ForecastOverview {
  contract: Contract;
  meses: ForecastMonth[];
  forecasts: Forecast[];
}

const monthsOf = (rows: MarginRow[], scenario: MarginRow['cenario']): MarginMonth[] =>
  rows.filter(({ cenario }) => cenario === scenario).map(({ cenario: _cenario, ...month }) => month);

const nextVersion = (items: Array<{ versao: number }>): number => Math.max(0, ...items.map(({ versao }) => versao)) + 1;

/** O mês corrente no Brasil: na última noite do mês, o servidor já está no mês seguinte. */
const monthIn = (now: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now).slice(0, 7);

/** Uma mudança por vez: duas em aprovação partiriam da mesma versão, e uma apagaria a outra. */
async function assertNothingPending(repo: ContractRepository, contratoId: string): Promise<void> {
  const waits = ({ status }: { status: string }): boolean => status === 'EM_APROVACAO';
  if ((await repo.listForecasts(contratoId)).some(waits)) {
    throw new AppError('conflict', 'PREVISAO_PENDENTE', 'Este contrato já tem uma previsão em aprovação');
  }
  if ((await repo.listAmendments(contratoId)).some(waits)) {
    throw new AppError('conflict', 'ADITIVO_PENDENTE', 'Este contrato já tem um aditivo em aprovação');
  }
}

/** Revisão mensal da previsão de um contrato. */
export class ForecastRegistry {
  readonly #store: ContractStore;
  readonly #now: () => Date;

  constructor(store: ContractStore, now: () => Date) {
    this.#store = store;
    this.#now = now;
  }

  /** O que vale hoje, mês a mês, e as revisões já feitas. */
  async overview(principal: Principal, id: string): Promise<ForecastOverview> {
    const target = { principal, permission: 'contracts:margem:read', id } as const;
    return readContract(this.#store, target, async (repo, contract) => {
      const fechados = await repo.listClosedMonths();
      const rows = await repo.listMargin(id);
      const realizado = closedMonths({ ...contract, fechados }, monthsOf(rows, 'REALIZADO'));
      return {
        contract,
        meses: withRealized(monthsOf(rows, 'ATUAL'), realizado).map((month) => ({
          ...month,
          fechado: fechados.includes(month.competencia),
        })),
        forecasts: await repo.listForecasts(id),
      };
    });
  }

  /** Cria a revisão e já a envia para aprovação. Até a decisão, a previsão anterior segue valendo. */
  async revise(
    principal: Principal,
    id: string,
    { ajustes, version }: ForecastRevision,
    origin: RequestOrigin,
  ): Promise<Forecast> {
    const target = { principal, permission: 'contracts:previsao:update', id, version, origin } as const;
    return changeContract(this.#store, target, async (repo, contract) => {
      assertCanForecast(contract.status);
      await assertNothingPending(repo, id);
      const forecast = await this.#create(repo, contract, ajustes, principal.usuarioId);
      // Relida do banco, como quem trata a aprovação vai ler: o resumo precisa ser o mesmo.
      const saved = await repo.findForecast(forecast.id);
      if (!saved) throw notFound();
      await repo.submitApproval({
        tipoDocumento: 'PREVISAO',
        documentoId: saved.id,
        contratoId: id,
        valor: saved.variacaoPontos,
        conteudoHash: await forecastHash(repo, saved),
        autorId: saved.criadoPor,
      });
      const { id: _id, realizado: _realizado, ...summary } = saved;
      await repo.audit({ action: 'PREVISAO_ENVIADA', entity: 'previsao', entityId: saved.id, after: summary });
      return saved;
    });
  }

  async #create(
    repo: ContractRepository,
    contract: Contract,
    given: NewAdjustment[],
    criadoPor: string,
  ): Promise<Forecast> {
    const schedules = await repo.listSchedules(contract.id);
    const plans = await repo.listCostPlans(contract.id);
    const costs = currentPlan(plans);
    const fechados = await repo.listClosedMonths(given.map(({ competencia }) => competencia));
    const ajustes = checkAdjustments(given, { ...contract, itens: costs?.itens ?? [], fechados });

    const criadoEm = this.#now();
    const revision = {
      contratoId: contract.id,
      competenciaReferencia: monthIn(criadoEm),
      status: 'EM_APROVACAO',
      aprovadoEm: null,
    } as const;
    const current = currentSchedule(schedules);
    const linhas = adjustRevenue(current.linhas, ajustes);
    const schedule: Schedule = {
      ...revision,
      id: newId(),
      aditivoId: null,
      versao: nextVersion(schedules),
      tipo: 'FORECAST',
      valorTotal: figuresOf(linhas.map(({ valor }) => ({ receitaBruta: valor, impostos: '0', custos: '0' })))
        .receitaBruta,
      fimVigencia: current.fimVigencia,
      condicoes: current.condicoes,
      linhas,
    };
    const plan: CostPlan | undefined = costs && {
      ...revision,
      id: newId(),
      aditivoId: null,
      versao: nextVersion(plans),
      tipo: 'FORECAST',
      itens: adjustCosts(costs.itens, ajustes),
    };
    await repo.createSchedule(schedule);
    if (plan) await repo.createCostPlan(plan);

    const rows = await repo.listMargin(contract.id);
    const realizado = closedMonths({ ...contract, fechados }, monthsOf(rows, 'REALIZADO'));
    const before = monthsOf(rows, 'ATUAL');
    const after = withRealized(plannedMargin(contract, schedule, plan, await repo.listRevenueTaxes()), realizado);
    const forecast: Forecast = {
      ...revision,
      id: newId(),
      cronogramaId: schedule.id,
      planoId: plan?.id ?? null,
      ajustes,
      realizado,
      margemAnterior: figuresOf(before).margemPercentual,
      margemNova: figuresOf(after).margemPercentual,
      variacaoPontos: marginVariation(before, after),
      criadoPor,
      criadoEm,
    };
    await repo.createForecast(forecast);
    return forecast;
  }
}

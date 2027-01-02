import { AppError } from '../../../shared/domain/errors.js';
import { withRealized } from '../domain/forecast.js';
import { calculateMargin, realizedMargin, type MarginMonth, type RevenueTax } from '../domain/margin.js';
import { competenceOf } from '../domain/revenue-schedule.js';
import { currentPlan, currentSchedule, originalPlan } from './contract-access.js';
import type {
  Contract,
  ContractRepository,
  ContractStore,
  CostPlan,
  MarginRow,
  Schedule,
} from './ports/contracts.js';

/** A margem prevista de uma versão da receita e dos custos. */
export function plannedMargin(
  contract: Contract,
  schedule: Schedule,
  plan: CostPlan | undefined,
  taxes: RevenueTax[],
): MarginMonth[] {
  return calculateMargin({
    from: competenceOf(contract.inicioVigencia),
    to: competenceOf(schedule.fimVigencia),
    linhas: schedule.linhas,
    itens: plan?.itens ?? [],
    taxes,
  });
}

/** A margem prevista: a de quando o contrato nasceu e a que vale hoje. */
async function computeMargin(repo: ContractRepository, contract: Contract): Promise<MarginRow[]> {
  const schedules = await repo.listSchedules(contract.id);
  const plans = await repo.listCostPlans(contract.id);
  const taxes = await repo.listRevenueTaxes();
  const current = currentSchedule(schedules);
  // O mês que fechou segue com o realizado da última revisão, mesmo depois de um aditivo.
  const revised = (await repo.listForecasts(contract.id)).findLast(({ status }) => status === 'APROVADO');
  const original = plannedMargin(contract, schedules[0] ?? current, originalPlan(plans), taxes);
  const planned = plannedMargin(contract, current, currentPlan(plans), taxes);
  return [
    ...original.map((month) => ({ cenario: 'ORIGINAL' as const, ...month })),
    ...withRealized(planned, revised?.realizado ?? []).map((month) => ({ cenario: 'ATUAL' as const, ...month })),
  ];
}

/** Refaz a margem guardada. Chame com o contrato travado, na transação da mudança. */
export async function refreshMargin(repo: ContractRepository, contract: Contract): Promise<void> {
  await repo.replaceMargin(contract.id, await computeMargin(repo, contract));
}

/** Soma de novo os títulos do contrato. Repetir dá o mesmo valor. Chame com o contrato travado. */
export async function refreshRealized(repo: ContractRepository, contratoId: string): Promise<void> {
  const amounts = await repo.listRealized(contratoId);
  const linesOf = (kind: 'RECEITA' | 'CUSTO') => amounts.filter(({ tipo }) => tipo === kind);
  const months = realizedMargin(linesOf('RECEITA'), linesOf('CUSTO'), await repo.listRevenueTaxes());
  await repo.replaceRealized(contratoId, months);
}

const fingerprint = (rows: MarginRow[]): string =>
  rows
    .map((row) => [row.cenario, row.competencia, row.receitaBruta, row.impostos, row.custos].join(' '))
    .sort()
    .join();

/** O que mantém a margem certa fora dos pedidos: a mudança de alíquota e a conferência diária. */
export class MarginProjection {
  readonly #store: ContractStore;

  constructor(store: ContractStore) {
    this.#store = store;
  }

  async refresh(empresaId: string, contratoId: string): Promise<void> {
    await this.#store.run({ empresaId }, async (repo) => {
      const contract = await repo.find(contratoId, null, { lock: true });
      if (!contract) return;
      await refreshMargin(repo, contract);
      await refreshRealized(repo, contract.id);
    });
  }

  /**
   * Recalcula cada contrato e compara com o que está guardado. A diferença vira alerta e não é
   * corrigida sozinha: alguém precisa saber que houve. Contrato ainda sem margem guardada a recebe.
   */
  async assertConsistent(empresaId: string): Promise<void> {
    let different = 0;
    for (const id of await this.#store.run({ empresaId }, (repo) => repo.listIds())) {
      const matches = await this.#store.run({ empresaId }, (repo) => this.#matches(repo, id));
      if (!matches) different += 1;
    }
    if (different > 0) {
      throw new AppError('conflict', 'MARGEM_DIVERGENTE', `Margem guardada diferente em ${different} contrato(s)`);
    }
  }

  async #matches(repo: ContractRepository, id: string): Promise<boolean> {
    const contract = await repo.find(id, null, { lock: true });
    if (!contract) return true;
    const saved = (await repo.listMargin(id)).filter(({ cenario }) => cenario !== 'REALIZADO');
    const expected = await computeMargin(repo, contract);
    if (saved.length === 0) {
      await repo.replaceMargin(id, expected);
      return true;
    }
    return fingerprint(saved) === fingerprint(expected);
  }
}

import { AppError } from '../../../shared/domain/errors.js';
import { calculateMargin } from '../domain/margin.js';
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

/** O realizado entra quando houver títulos: até lá, não tem linhas. */
async function computeMargin(repo: ContractRepository, contract: Contract): Promise<MarginRow[]> {
  const schedules = await repo.listSchedules(contract.id);
  const plans = await repo.listCostPlans(contract.id);
  const taxes = await repo.listRevenueTaxes();
  const current = currentSchedule(schedules);
  const rowsOf = (cenario: MarginRow['cenario'], schedule: Schedule, plan?: CostPlan): MarginRow[] =>
    calculateMargin({
      from: competenceOf(contract.inicioVigencia),
      to: competenceOf(schedule.fimVigencia),
      linhas: schedule.linhas,
      itens: plan?.itens ?? [],
      taxes,
    }).map((month) => ({ cenario, ...month }));
  return [
    ...rowsOf('ORIGINAL', schedules[0] ?? current, originalPlan(plans)),
    ...rowsOf('ATUAL', current, currentPlan(plans)),
  ];
}

/** Refaz a margem guardada. Chame com o contrato travado, na transação da mudança. */
export async function refreshMargin(repo: ContractRepository, contract: Contract): Promise<void> {
  await repo.replaceMargin(contract.id, await computeMargin(repo, contract));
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
      if (contract) await refreshMargin(repo, contract);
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
    const saved = await repo.listMargin(id);
    const expected = await computeMargin(repo, contract);
    if (saved.length === 0) {
      await repo.replaceMargin(id, expected);
      return true;
    }
    return fingerprint(saved) === fingerprint(expected);
  }
}

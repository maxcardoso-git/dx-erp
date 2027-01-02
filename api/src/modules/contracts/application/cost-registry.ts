import type { RequestOrigin } from '../../../shared/application/request-context.js';
import type { Principal } from '../../../shared/domain/access.js';
import { notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import { assertDraft } from '../domain/contract.js';
import { assertCosts, assertOwnItems, type CostItem } from '../domain/cost-plan.js';
import { competenceOf } from '../domain/revenue-schedule.js';
import { changeContract, originalPlan, reachOf, readContract } from './contract-access.js';
import { refreshMargin, refreshRealized } from './margin-projection.js';
import type { Contract, ContractStore, CostPlan, MarginRow } from './ports/contracts.js';

/** Sem `id`, o item é novo. */
export type NewCostItem = Omit<CostItem, 'id'> & { id?: string | undefined };

export interface CostChange {
  itens: NewCostItem[];
  version: number;
}

export interface ContractMargin {
  contract: Contract;
  rows: MarginRow[];
}

/** Confere que os itens citados são deste contrato e dá identidade aos novos. */
export function toCostItems(itens: NewCostItem[], own: CostItem[]): CostItem[] {
  assertOwnItems(
    itens.flatMap(({ id }) => id ?? []),
    own,
  );
  return itens.map((item) => ({ ...item, id: item.id ?? newId() }));
}

/** Plano de custos e margem de um contrato. */
export class CostRegistry {
  readonly #store: ContractStore;

  constructor(store: ContractStore) {
    this.#store = store;
  }

  async plans(principal: Principal, id: string): Promise<{ contract: Contract; plans: CostPlan[] }> {
    const target = { principal, permission: 'contracts:margem:read', id } as const;
    return readContract(this.#store, target, async (repo, contract) => ({
      contract,
      plans: await repo.listCostPlans(id),
    }));
  }

  /** Troca por inteiro o plano do rascunho. Depois de aprovado, o plano só muda por aditivo. */
  async replace(
    principal: Principal,
    id: string,
    { itens, version }: CostChange,
    origin: RequestOrigin,
  ): Promise<{ contract: Contract; plans: CostPlan[] }> {
    const target = { principal, permission: 'contracts:custo:update', id, version, origin } as const;
    return changeContract(this.#store, target, async (repo, before) => {
      assertDraft(before.status);
      const previous = originalPlan(await repo.listCostPlans(id));
      const items = toCostItems(itens, previous?.itens ?? []);
      assertCosts(items, before);
      if (previous) await repo.deleteCostPlan(previous);
      await repo.createCostPlan({
        id: newId(),
        contratoId: id,
        aditivoId: null,
        versao: 1,
        tipo: 'BASELINE',
        competenciaReferencia: competenceOf(before.inicioVigencia),
        status: 'RASCUNHO',
        aprovadoEm: null,
        itens: items,
      });
      // Quem mexe no custo muda o que será aprovado: também não pode aprovar.
      const alteradoPor = [...new Set([...before.alteradoPor, principal.usuarioId])];
      const contract = { ...before, alteradoPor, version: version + 1 };
      await repo.update(contract);
      await refreshMargin(repo, contract);
      await repo.audit({
        action: 'PLANO_CUSTO_ALTERADO',
        entity: 'contrato',
        entityId: id,
        before: { itens: previous?.itens ?? [] },
        after: { itens: items },
      });
      return { contract, plans: await repo.listCostPlans(id) };
    });
  }

  async margin(principal: Principal, id: string): Promise<ContractMargin> {
    const target = { principal, permission: 'contracts:margem:read', id } as const;
    return readContract(this.#store, target, async (repo, contract) => ({
      contract,
      rows: await repo.listMargin(id),
    }));
  }

  /** Refaz a margem a partir dos planos, dos títulos e das alíquotas. Repetir dá o mesmo valor. */
  async recalculate(principal: Principal, id: string, origin: RequestOrigin): Promise<ContractMargin> {
    const reach = reachOf(principal, 'contracts:margem:recalcular');
    const { empresaId, usuarioId } = principal;
    return this.#store.run({ ...origin, empresaId, userId: usuarioId }, async (repo) => {
      const contract = await repo.find(id, reach, { lock: true });
      if (!contract) throw notFound();
      await refreshMargin(repo, contract);
      await refreshRealized(repo, id);
      await repo.audit({ action: 'MARGEM_RECALCULADA', entity: 'contrato', entityId: id });
      return { contract, rows: await repo.listMargin(id) };
    });
  }
}

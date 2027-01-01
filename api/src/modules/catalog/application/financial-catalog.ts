import type { RequestOrigin, TenantContext } from '../../../shared/application/request-context.js';
import { authorizeCompanyWide, type Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import type { Account, CostCenter, TaxRate } from '../domain/catalog.js';
import type { CatalogRepository, CatalogStore, Page } from './ports/catalog.js';

export type NewAccount = Omit<Account, 'id' | 'ativa'>;
export type AccountChange = Partial<Pick<Account, 'nome' | 'exigeContrato' | 'ativa'>>;
export type CostCenterChange = Partial<Pick<CostCenter, 'nome' | 'ativo'>>;
export type TaxRateInput = Omit<TaxRate, 'id'>;

const contextOf = (principal: Principal, origin: RequestOrigin): TenantContext => ({
  ...origin,
  empresaId: principal.empresaId,
  userId: principal.usuarioId,
});

async function assertValidPeriod(repo: CatalogRepository, rate: TaxRate): Promise<void> {
  if (rate.vigenciaFim !== null && rate.vigenciaFim < rate.vigenciaInicio) {
    throw new AppError('invalid', 'VIGENCIA_INVALIDA', 'O fim da vigência não pode ser antes do início');
  }
  if (await repo.hasOverlap(rate)) {
    throw new AppError(
      'conflict',
      'VIGENCIA_SOBREPOSTA',
      'Já existe uma alíquota deste imposto, para o mesmo município e serviço, em parte destas datas',
    );
  }
}

/** Plano de contas, centros de custo e alíquotas. */
export class FinancialCatalog {
  readonly #store: CatalogStore;

  constructor(store: CatalogStore) {
    this.#store = store;
  }

  async listAccounts(principal: Principal, page: Page): Promise<Account[]> {
    authorizeCompanyWide(principal, 'catalog:plano:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.listAccounts(page));
  }

  async createAccount(principal: Principal, input: NewAccount, origin: RequestOrigin): Promise<Account> {
    authorizeCompanyWide(principal, 'catalog:plano:admin');
    const account: Account = { ...input, id: newId(), ativa: true };
    await this.#store.run(contextOf(principal, origin), async (repo) => {
      if (account.paiId !== null) {
        const parent = await repo.findAccount(account.paiId, { lock: true });
        if (parent?.tipo !== 'SINTETICA') {
          throw new AppError('invalid', 'CONTA_PAI_INVALIDA', 'A conta acima precisa existir e ser sintética');
        }
      }
      await repo.createAccount(account);
      await repo.audit({
        action: 'CONTA_CRIADA',
        entity: 'plano_conta',
        entityId: account.id,
        after: { ...account },
      });
    });
    return account;
  }

  async updateAccount(
    principal: Principal,
    id: string,
    change: AccountChange,
    origin: RequestOrigin,
  ): Promise<Account> {
    authorizeCompanyWide(principal, 'catalog:plano:admin');
    return this.#store.run(contextOf(principal, origin), async (repo) => {
      const before = await repo.findAccount(id, { lock: true });
      if (!before) throw notFound();
      const after: Account = { ...before, ...change };
      await repo.updateAccount(after);
      await repo.audit({
        action: 'CONTA_ALTERADA',
        entity: 'plano_conta',
        entityId: id,
        before: { ...before },
        after: { ...after },
      });
      return after;
    });
  }

  async deleteAccount(principal: Principal, id: string, origin: RequestOrigin): Promise<void> {
    authorizeCompanyWide(principal, 'catalog:plano:admin');
    await this.#store.run(contextOf(principal, origin), async (repo) => {
      const before = await repo.findAccount(id, { lock: true });
      if (!before) throw notFound();
      await repo.deleteAccount(id);
      await repo.audit({
        action: 'CONTA_EXCLUIDA',
        entity: 'plano_conta',
        entityId: id,
        before: { ...before },
      });
    });
  }

  async listCostCenters(principal: Principal, page: Page): Promise<CostCenter[]> {
    authorizeCompanyWide(principal, 'catalog:taxonomia:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.listCostCenters(page));
  }

  async createCostCenter(
    principal: Principal,
    input: Pick<CostCenter, 'codigo' | 'nome'>,
    origin: RequestOrigin,
  ): Promise<CostCenter> {
    authorizeCompanyWide(principal, 'catalog:taxonomia:admin');
    const costCenter: CostCenter = { ...input, id: newId(), ativo: true };
    await this.#store.run(contextOf(principal, origin), async (repo) => {
      await repo.createCostCenter(costCenter);
      await repo.audit({
        action: 'CENTRO_CUSTO_CRIADO',
        entity: 'centro_custo',
        entityId: costCenter.id,
        after: { ...costCenter },
      });
    });
    return costCenter;
  }

  async updateCostCenter(
    principal: Principal,
    id: string,
    change: CostCenterChange,
    origin: RequestOrigin,
  ): Promise<CostCenter> {
    authorizeCompanyWide(principal, 'catalog:taxonomia:admin');
    return this.#store.run(contextOf(principal, origin), async (repo) => {
      const before = await repo.findCostCenter(id, { lock: true });
      if (!before) throw notFound();
      const after: CostCenter = { ...before, ...change };
      await repo.updateCostCenter(after);
      await repo.audit({
        action: 'CENTRO_CUSTO_ALTERADO',
        entity: 'centro_custo',
        entityId: id,
        before: { ...before },
        after: { ...after },
      });
      return after;
    });
  }

  async listTaxRates(principal: Principal, page: Page): Promise<TaxRate[]> {
    authorizeCompanyWide(principal, 'catalog:fiscal:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.listTaxRates(page));
  }

  async getTaxRate(principal: Principal, id: string): Promise<TaxRate> {
    authorizeCompanyWide(principal, 'catalog:fiscal:read');
    const rate = await this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.findTaxRate(id));
    if (!rate) throw notFound();
    return rate;
  }

  async createTaxRate(principal: Principal, input: TaxRateInput, origin: RequestOrigin): Promise<TaxRate> {
    authorizeCompanyWide(principal, 'catalog:fiscal:admin');
    const rate: TaxRate = { ...input, id: newId() };
    await this.#store.run(contextOf(principal, origin), async (repo) => {
      await repo.lockTaxRates();
      await assertValidPeriod(repo, rate);
      await repo.createTaxRate(rate);
      await repo.publishTaxRateChange(rate.id);
      await repo.audit({
        action: 'ALIQUOTA_CRIADA',
        entity: 'parametro_fiscal',
        entityId: rate.id,
        after: { ...rate },
      });
    });
    return rate;
  }

  async replaceTaxRate(
    principal: Principal,
    id: string,
    input: TaxRateInput,
    origin: RequestOrigin,
  ): Promise<TaxRate> {
    authorizeCompanyWide(principal, 'catalog:fiscal:admin');
    const after: TaxRate = { ...input, id };
    await this.#store.run(contextOf(principal, origin), async (repo) => {
      await repo.lockTaxRates();
      const before = await repo.findTaxRate(id);
      if (!before) throw notFound();
      await assertValidPeriod(repo, after);
      await repo.updateTaxRate(after);
      await repo.publishTaxRateChange(id);
      await repo.audit({
        action: 'ALIQUOTA_ALTERADA',
        entity: 'parametro_fiscal',
        entityId: id,
        before: { ...before },
        after: { ...after },
      });
    });
    return after;
  }
}

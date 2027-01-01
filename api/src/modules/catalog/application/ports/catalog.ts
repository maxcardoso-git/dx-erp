import type { AuditEntry, TenantContext } from '../../../../shared/application/request-context.js';
import type { Account, CostCenter, TaxRate } from '../../domain/catalog.js';

export interface Page {
  limit: number;
  /** Id do último item da página anterior. */
  cursor?: string | undefined;
}

/** Tudo dentro de uma transação, só com os dados da empresa do contexto. */
export interface CatalogRepository {
  listAccounts(page: Page): Promise<Account[]>;
  findAccount(id: string, options?: { lock: boolean }): Promise<Account | null>;
  /** Recusa com CODIGO_DUPLICADO quando a empresa já tem o código. */
  createAccount(account: Account): Promise<void>;
  updateAccount(account: Account): Promise<void>;
  /** Recusa com CONTA_EM_USO quando algo aponta para a conta. */
  deleteAccount(id: string): Promise<void>;

  listCostCenters(page: Page): Promise<CostCenter[]>;
  findCostCenter(id: string, options?: { lock: boolean }): Promise<CostCenter | null>;
  /** Recusa com CODIGO_DUPLICADO quando a empresa já tem o código. */
  createCostCenter(costCenter: CostCenter): Promise<void>;
  updateCostCenter(costCenter: CostCenter): Promise<void>;

  listTaxRates(page: Page): Promise<TaxRate[]>;
  findTaxRate(id: string): Promise<TaxRate | null>;
  /** Faz esperar quem também muda alíquotas da empresa, até o fim da transação. */
  lockTaxRates(): Promise<void>;
  /** Outra alíquota do mesmo tributo, município e serviço vale em algum dia do mesmo período. */
  hasOverlap(rate: TaxRate): Promise<boolean>;
  createTaxRate(rate: TaxRate): Promise<void>;
  updateTaxRate(rate: TaxRate): Promise<void>;
  /** Avisa quem calcula com alíquotas, na mesma transação da mudança. */
  publishTaxRateChange(id: string): Promise<void>;

  audit(entry: AuditEntry): Promise<void>;
}

export interface CatalogStore {
  run<T>(context: TenantContext, work: (repo: CatalogRepository) => Promise<T>): Promise<T>;
}

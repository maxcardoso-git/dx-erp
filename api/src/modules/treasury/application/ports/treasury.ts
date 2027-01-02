import type { AuditEntry, TenantContext } from '../../../../shared/application/request-context.js';

/** Conta da própria empresa. O número completo só sai daqui para o módulo de pagamentos. */
export interface CompanyAccount {
  id: string;
  nome: string;
  /** Código de três algarismos do banco. */
  banco: string;
  agencia: string;
  numeroFinal: string;
  ativa: boolean;
  version: number;
}

export interface NewAccount {
  nome: string;
  banco: string;
  agencia: string;
  numero: string;
}

/** Tudo dentro de uma transação, só com os dados da empresa do contexto. */
export interface AccountRepository {
  create(account: CompanyAccount, numero: string): Promise<void>;
  list(): Promise<CompanyAccount[]>;
  find(id: string, options?: { lock: boolean }): Promise<CompanyAccount | null>;
  /** Grava e soma um à versão. */
  setActive(id: string, ativa: boolean): Promise<void>;
  audit(entry: AuditEntry): Promise<void>;
}

export interface AccountStore {
  run<T>(context: TenantContext, work: (repo: AccountRepository) => Promise<T>): Promise<T>;
}

/** Para `payables`: a conta de onde sai o dinheiro, na transação do pagamento. */
export interface CompanyAccounts<Tx> {
  find(tx: Tx, id: string): Promise<{ banco: string; agencia: string; numero: string; ativa: boolean } | null>;
}

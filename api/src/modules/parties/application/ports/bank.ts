import type { AuditEntry, RequestOrigin, TenantContext } from '../../../../shared/application/request-context.js';
import type { Principal } from '../../../../shared/domain/access.js';
import type { BankRecord, Payee } from '../../domain/bank-details.js';

/** Tudo dentro de uma transação, só com os dados da empresa do contexto. */
export interface BankRepository {
  find(id: string, options?: { lock: boolean }): Promise<Payee | null>;
  save(id: string, version: number, record: BankRecord): Promise<void>;
  /** O aviso só sai se a mudança for gravada. */
  warnAdministrators(): Promise<void>;
  audit(entry: AuditEntry): Promise<void>;
}

export interface BankStore {
  run<T>(context: TenantContext, work: (repo: BankRepository) => Promise<T>): Promise<T>;
}

/** Pede o código do aplicativo autenticador na hora da ação. Falha quando ele não serve. */
export interface SecondFactor {
  confirm(principal: Principal, code: string | undefined, origin: RequestOrigin): Promise<void>;
}

/** Quem são os Administradores, na transação de quem pergunta. */
export interface AdministratorDirectory<Tx> {
  administrators(tx: Tx): Promise<string[]>;
  emailOf(tx: Tx, usuarioId: string): Promise<string | null>;
}

/** Para `payables`: consultado na transação que monta, aprova ou envia o pagamento. */
export interface PayeeGuard<Tx> {
  /** Recusa com o motivo quando o favorecido não pode receber. Os dados não mudam até o fim da transação. */
  assertPayable(tx: Tx, parceiroId: string): Promise<Payee & { banco: BankRecord }>;
}

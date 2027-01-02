import type { AuditEntry, TenantContext } from '../../../../shared/application/request-context.js';
import type {
  Batch,
  BatchStatus,
  Destination,
  InstallmentRef,
  PaymentResult,
  Remittance,
} from '../../domain/batch.js';

export interface BatchQuery {
  limit: number;
  cursor?: string | undefined;
  status?: BatchStatus | undefined;
}

export interface OpenInstallment extends InstallmentRef {
  parceiroId: string;
  valor: string;
  vencimento: string;
}

export interface PaymentTarget {
  documento: string;
  destino: Destination;
}

export interface OriginAccount {
  banco: string;
  agencia: string;
  numero: string;
  ativa: boolean;
}

/**
 * Tudo dentro de uma transação, só com os dados da empresa do contexto.
 * Ordem das travas, para duas operações não se esperarem: títulos, lote, favorecidos.
 */
export interface BatchRepository {
  create(batch: Batch, criadoEm: Date): Promise<void>;
  list(query: BatchQuery): Promise<Batch[]>;
  find(id: string, options?: { lock: boolean }): Promise<Batch | null>;
  /** Grava e soma um à versão. */
  updateStatus(id: string, status: BatchStatus): Promise<void>;
  /** Libera as parcelas: elas podem entrar em outro lote. */
  releaseItems(id: string): Promise<void>;
  markSent(id: string, sent: { remittance: Remittance; enviadoPor: string; enviadoEm: Date }): Promise<void>;
  /** A remessa como foi enviada. */
  findRemittance(id: string): Promise<Remittance | null>;
  nextRemittanceNumber(): Promise<number>;
  /** O envio ao banco só existe se a mudança for gravada. */
  scheduleSending(id: string): Promise<void>;
  recordResult(id: string, result: PaymentResult): Promise<void>;

  /** Trava os títulos e devolve só as parcelas a pagar aprovadas e em aberto. */
  lockOpenInstallments(refs: InstallmentRef[]): Promise<OpenInstallment[]>;
  settle(id: string, paid: PaymentResult[]): Promise<void>;
  /** Recusa com o motivo quando o favorecido não pode receber. */
  paymentTarget(parceiroId: string): Promise<PaymentTarget>;
  originAccount(id: string): Promise<OriginAccount | null>;

  submitApproval(batch: Batch, autorId: string, conteudoHash: string): Promise<void>;
  annulApproval(id: string): Promise<void>;
  isApproved(id: string, conteudoHash: string): Promise<boolean>;

  once<T extends object>(
    request: { key: string; route: string; body: unknown },
    work: () => Promise<T>,
  ): Promise<T>;
  audit(entry: AuditEntry): Promise<void>;
}

export interface BatchStore {
  run<T>(context: TenantContext, work: (repo: BatchRepository) => Promise<T>): Promise<T>;
}

/**
 * O banco. Repetir o mesmo número tem de devolver o mesmo resultado, sem pagar de novo:
 * a fila repete a tarefa depois de uma queda.
 */
export interface PaymentBank {
  /** Falso quando não há banco ligado: o envio é recusado antes de mudar o lote. */
  disponivel: boolean;
  pay(remittance: Remittance): Promise<PaymentResult[]>;
}

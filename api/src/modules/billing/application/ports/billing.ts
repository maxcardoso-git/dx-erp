import type { AuditEntry, TenantContext } from '../../../../shared/application/request-context.js';
import type { Principal } from '../../../../shared/domain/access.js';
import type { Apportionment, DivergenceReason, InvoiceData } from '../../domain/invoice.js';

export type InvoiceDirection = 'EMITIDA' | 'RECEBIDA';
/** SEM_PREVISTO: a nota recebida ainda não tem pedido nem prévia com que se comparar. */
export type InvoiceStatus = 'CONFERIDA' | 'DIVERGENTE' | 'SEM_PREVISTO' | 'CONFIRMADA';

export interface Invoice extends Omit<InvoiceData, 'tomador'> {
  id: string;
  direcao: InvoiceDirection;
  arquivoId: string;
  parceiroId: string;
  contratoId: string | null;
  esperado: string | null;
  diferenca: string | null;
  motivo: DivergenceReason | null;
  status: InvoiceStatus;
  enviadoPor: string;
  confirmadoPor: string | null;
  version: number;
}

export type TitleKind = 'RECEBER' | 'PAGAR';
export type TitleStatus = 'EM_APROVACAO' | 'RECUSADO' | 'ABERTO' | 'PARCIAL' | 'PAGO';

export interface Installment {
  numero: number;
  /** Dia, como 2026-03-31. */
  vencimento: string;
  valor: string;
}

/** Só texto, número e nulo: a resposta guardada para a repetição do pedido é o próprio título. */
export interface Title {
  id: string;
  natureza: TitleKind;
  notaId: string;
  parceiroId: string;
  contratoId: string | null;
  itemCustoId: string | null;
  planoContaId: string;
  competencia: string;
  valorBruto: string;
  retencoes: string;
  valorLiquido: string;
  status: TitleStatus;
  criadoPor: string;
  version: number;
  parcelas: Installment[];
  rateios: Apportionment[];
}

export type AccountUse = Pick<Title, 'natureza' | 'contratoId'>;

/** O que a nota precisa saber do contrato. */
export interface BilledContract {
  clienteId: string;
  clienteDocumento: string;
  centroCustoId: string;
  condicaoPgtoDias: number;
  ativo: boolean;
}

export interface Page {
  limit: number;
  cursor?: string | undefined;
}

export interface InvoiceQuery extends Page {
  direcao?: InvoiceDirection | undefined;
  status?: InvoiceStatus | undefined;
  contrato_id?: string | undefined;
}

export interface TitleQuery extends Page {
  natureza?: TitleKind | undefined;
  status?: TitleStatus | undefined;
  contrato_id?: string | undefined;
}

/** O pedido que, repetido com a mesma chave, devolve a mesma resposta. */
export interface OnceRequest {
  key: string;
  route: string;
  body: unknown;
}

export interface TitleSubmission {
  titulo: Title;
  /** Quem enviou a nota. Não decide, assim como quem a confirmou, que criou o título. */
  autorId: string;
  conteudoHash: string;
}

/** Tudo dentro de uma transação, só com os dados da empresa do contexto. */
export interface BillingRepository {
  /** Falso quando a mesma nota, do mesmo emitente e número, já está na empresa. */
  createInvoice(invoice: Invoice): Promise<boolean>;
  listInvoices(query: InvoiceQuery): Promise<Invoice[]>;
  /** Com `lock`, trava até o fim da transação. */
  findInvoice(id: string, options?: { lock: boolean }): Promise<Invoice | null>;
  updateInvoice(invoice: Invoice): Promise<void>;
  deleteInvoice(id: string): Promise<void>;
  /** Valor bruto das notas já confirmadas do contrato no mês. */
  confirmedAmounts(contratoId: string, competencia: string): Promise<string[]>;

  createTitle(title: Title): Promise<void>;
  listTitles(query: TitleQuery): Promise<Title[]>;
  findTitle(id: string, options?: { lock: boolean }): Promise<Title | null>;
  updateTitleStatus(id: string, status: TitleStatus): Promise<void>;
  /** Números das parcelas que já têm baixa. */
  settledInstallments(id: string): Promise<number[]>;
  /** Avisa quem paga. Recusa a mudança se o título já foi ao banco. */
  beforeTitleChange(id: string): Promise<void>;
  /** Grava e soma um à versão do título. */
  changeDueDates(id: string, dueDates: Array<Pick<Installment, 'numero' | 'vencimento'>>): Promise<void>;
  /** O título passou a contar no realizado do contrato. */
  publishRealized(contratoId: string): Promise<void>;
  submitApproval(submission: TitleSubmission): Promise<void>;
  isApproved(tituloId: string, conteudoHash: string): Promise<boolean>;

  /** CNPJ da empresa, só com letras e números. */
  companyDocument(): Promise<string>;
  /** O fornecedor ou prestador ativo com este documento. */
  findSupplier(documento: string): Promise<string | null>;
  /** Trava o contrato: duas notas dele não são conferidas ao mesmo tempo. */
  lockContract(id: string): Promise<BilledContract | null>;
  expectedRevenue(contratoId: string, competencia: string): Promise<string>;
  isCostItemOf(contratoId: string, itemCustoId: string): Promise<boolean>;
  /** Conta ativa, que aceita lançamento e serve para este tipo de título, com ou sem contrato. */
  isUsableAccount(id: string, use: AccountUse): Promise<boolean>;
  areActiveCostCenters(ids: string[]): Promise<boolean>;

  once<T extends object>(request: OnceRequest, work: () => Promise<T>): Promise<T>;
  audit(entry: AuditEntry): Promise<void>;
}

/** O que `billing` precisa saber dos outros módulos, sempre na transação dele. */
export interface BillingReferences<Tx> {
  companyDocument(tx: Tx, empresaId: string): Promise<string>;
  findSupplier(tx: Tx, documento: string): Promise<string | null>;
  lockContract(tx: Tx, id: string): Promise<BilledContract | null>;
  expectedRevenue(tx: Tx, contratoId: string, competencia: string): Promise<string>;
  isCostItemOf(tx: Tx, contratoId: string, itemCustoId: string): Promise<boolean>;
  isUsableAccount(tx: Tx, id: string, use: AccountUse): Promise<boolean>;
  areActiveCostCenters(tx: Tx, ids: string[]): Promise<boolean>;
}

/** Para `payables`: as parcelas a pagar, na transação do pagamento. */
export interface PayableTitles<Tx> {
  /** Trava os títulos, em ordem, e devolve só as parcelas a pagar aprovadas e sem baixa. */
  lockOpen(
    tx: Tx,
    refs: Array<{ tituloId: string; parcela: number }>,
  ): Promise<Array<{ tituloId: string; parcela: number; parceiroId: string; valor: string; vencimento: string }>>;
  /** Dá baixa nas parcelas. O banco de dados recusa a segunda baixa da mesma parcela. */
  settle(
    tx: Tx,
    empresaId: string,
    payments: Array<{ tituloId: string; parcela: number; valor: string; data: string; loteId: string }>,
  ): Promise<void>;
}

/** Quem paga o título responde se ele pode mudar, e desfaz o que dependia dele. */
export interface TitleHold<Tx> {
  beforeChange(tx: Tx, context: TenantContext, tituloId: string): Promise<void>;
}

export interface BillingStore {
  run<T>(context: TenantContext, work: (repo: BillingRepository) => Promise<T>): Promise<T>;
}

/** Lê a nota de um arquivo que a pessoa alcança e que o antivírus liberou. */
export type InvoiceReader = (principal: Principal, arquivoId: string) => Promise<InvoiceData>;

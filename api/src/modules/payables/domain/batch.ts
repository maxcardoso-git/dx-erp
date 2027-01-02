import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { AppError } from '../../../shared/domain/errors.js';

export const BATCH_STATUSES = [
  'RASCUNHO',
  'EM_APROVACAO',
  'APROVADO',
  'ENVIADO',
  'PROCESSADO',
  'COM_ERRO',
  'CANCELADO',
] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

export const ITEM_STATUSES = ['INCLUIDO', 'PAGO', 'RECUSADO', 'RETIRADO'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** Um lote paga parcelas: as de um mesmo título podem vencer em meses diferentes. */
export interface InstallmentRef {
  tituloId: string;
  parcela: number;
}

export interface BatchItem extends InstallmentRef {
  parceiroId: string;
  /** Dinheiro em texto decimal. */
  valor: string;
  status: ItemStatus;
  motivo: string | null;
}

/** Só texto, número e nulo: a resposta guardada para a repetição do pedido é o próprio lote. */
export interface Batch {
  id: string;
  contaId: string;
  /** Dia, como 2026-03-31. */
  dataPagamento: string;
  total: string;
  status: BatchStatus;
  remessa: number | null;
  criadoPor: string;
  version: number;
  itens: BatchItem[];
}

/** Para onde o dinheiro vai, como estava na hora da conferência. */
export interface Destination {
  conta: { banco: string; agencia: string; numero: string; tipo: string } | null;
  chavePix: { tipo: string; chave: string } | null;
}

/** A parcela conferida na transação atual, com o favorecido liberado. */
export interface CheckedItem extends InstallmentRef {
  parceiroId: string;
  valor: string;
  vencimento: string;
  documento: string;
  destino: Destination;
}

/** O que vai ao banco. O número não se repete na empresa. */
export interface Remittance {
  numero: number;
  empresaId: string;
  dataPagamento: string;
  origem: { banco: string; agencia: string; numero: string };
  itens: CheckedItem[];
}

export interface PaymentResult extends InstallmentRef {
  /** Valor pago, ou o que foi recusado. */
  valor: string;
  pago: boolean;
  /** Dia em que o dinheiro saiu. */
  data: string;
  motivo: string | null;
}

export const refKey = ({ tituloId, parcela }: InstallmentRef): string => `${tituloId}:${parcela}`;

export const totalOf = (items: Array<{ valor: string }>): string =>
  items.reduce((sum, { valor }) => sum.plus(valor), new Decimal(0)).toFixed(2);

const BUSINESS_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' });

/** O dia do banco é o de Brasília, não o do servidor. */
export const businessDay = (now: Date): string => BUSINESS_DAY.format(now);

export function assertPayableDay(dataPagamento: string, now: Date): void {
  if (dataPagamento < businessDay(now)) {
    throw new AppError('invalid', 'DATA_PAGAMENTO_PASSADA', 'A data do pagamento já passou');
  }
}

/** Resumo de tudo o que o aprovador aprova, com a conta de cada favorecido. Mudar algo invalida a aprovação. */
export function batchHash({ id, contaId, dataPagamento }: Batch, items: CheckedItem[]): string {
  const lines = items
    .map(({ tituloId, parcela, parceiroId, valor, vencimento, documento, destino: { conta, chavePix } }) => [
      [tituloId, parcela, parceiroId, valor, vencimento, documento],
      conta && [conta.banco, conta.agencia, conta.numero, conta.tipo],
      chavePix && [chavePix.tipo, chavePix.chave],
    ])
    .map((line) => JSON.stringify(line))
    .sort();
  return createHash('sha256').update(JSON.stringify([id, contaId, dataPagamento, lines])).digest('hex');
}

/** Casa cada parcela com a resposta do banco. Resposta incompleta ou com outro valor não baixa nada. */
export function matchResults(batch: Batch, results: PaymentResult[]): PaymentResult[] {
  const byRef = new Map(results.map((result) => [refKey(result), result]));
  const matched = batch.itens.map((item) => {
    const result = byRef.get(refKey(item));
    return result && new Decimal(result.valor).equals(item.valor) ? result : null;
  });
  const complete = matched.filter((result) => result !== null);
  if (results.length !== batch.itens.length || complete.length !== batch.itens.length) {
    throw new AppError('conflict', 'RETORNO_DIVERGENTE', 'O retorno do banco não confere com o lote enviado');
  }
  return complete;
}

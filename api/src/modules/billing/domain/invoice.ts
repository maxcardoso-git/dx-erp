import { Decimal } from 'decimal.js';
import { AppError } from '../../../shared/domain/errors.js';

/** O que se lê de uma nota de serviço. Dinheiro em texto decimal, com 2 casas. */
export interface InvoiceData {
  /** Sem zeros à esquerda: "007" e "7" são a mesma nota. */
  numero: string;
  /** Dia, como 2026-03-31. */
  emissao: string;
  /** Mês, como 2026-03. */
  competencia: string;
  emitente: string;
  tomador: string;
  /** Já sem o desconto incondicionado. */
  valorBruto: string;
  iss: string;
  retencoes: string;
  valorLiquido: string;
}

export const DIVERGENCE_REASONS = ['GLOSA', 'DESCONTO', 'ERRO_EMISSAO'] as const;
export type DivergenceReason = (typeof DIVERGENCE_REASONS)[number];

export interface Conference {
  status: 'CONFERIDA' | 'DIVERGENTE';
  esperado: string;
  /** Nota menos previsto: negativa quando a nota veio menor. */
  diferenca: string;
}

/** Uma parte da despesa. `percentual` é fração: 25% é 0.25. */
export interface Apportionment {
  centroCustoId: string;
  percentual: string;
}

/** 04 domínio, billing I2. */
const TOLERANCE = '0.01';

function refuse(code: string, message: string): never {
  throw new AppError('invalid', code, message);
}

/** A nota emitida é da própria empresa e para o cliente do contrato. */
export function assertIssuedBetween(
  { emitente, tomador }: Pick<InvoiceData, 'emitente' | 'tomador'>,
  { empresa, cliente }: { empresa: string; cliente: string },
): void {
  if (emitente !== empresa) refuse('NOTA_DE_OUTRO_EMITENTE', 'A nota não foi emitida por esta empresa');
  if (tomador !== cliente) refuse('NOTA_DE_OUTRO_CLIENTE', 'A nota não é para o cliente deste contrato');
}

/** A nota recebida é para esta empresa. */
export function assertReceivedBy({ tomador }: Pick<InvoiceData, 'tomador'>, empresa: string): void {
  if (tomador !== empresa) refuse('NOTA_DE_OUTRO_TOMADOR', 'A nota não foi emitida para esta empresa');
}

/**
 * Compara a nota com o que falta faturar no mês do contrato.
 * `faturado` traz as outras notas já confirmadas do mesmo contrato e mês.
 */
export function checkAgainstForecast(valorBruto: string, previsto: string, faturado: string[]): Conference {
  const esperado = faturado.reduce((rest, valor) => rest.minus(valor), new Decimal(previsto));
  const diferenca = new Decimal(valorBruto).minus(esperado);
  return {
    status: diferenca.abs().lte(TOLERANCE) ? 'CONFERIDA' : 'DIVERGENTE',
    esperado: esperado.toFixed(2),
    diferenca: diferenca.toFixed(2),
  };
}

/** A nota divergente só segue com o motivo. */
export function assertConfirmable({ status, diferenca }: Conference, motivo: DivergenceReason | null): void {
  if (status === 'DIVERGENTE' && motivo === null) {
    refuse('DIVERGENCIA_SEM_MOTIVO', `A nota difere do previsto em R$ ${diferenca}: informe o motivo`);
  }
}

/** O rateio soma exatamente 100%, com cada centro de custo uma só vez. */
export function assertApportionment(rateios: Apportionment[]): void {
  const centers = rateios.map(({ centroCustoId }) => centroCustoId);
  if (new Set(centers).size !== centers.length) {
    refuse('RATEIO_REPETIDO', 'O mesmo centro de custo aparece mais de uma vez no rateio');
  }
  const parts = rateios.map(({ percentual }) => new Decimal(percentual));
  if (parts.some((part) => part.lte(0))) {
    refuse('RATEIO_INVALIDO', 'Cada parte do rateio precisa ser maior que zero');
  }
  const total = parts.reduce((sum, part) => sum.plus(part), new Decimal(0));
  if (!total.equals(1)) {
    refuse('RATEIO_INCOMPLETO', `O rateio soma ${total.times(100).toFixed()}%: ele precisa somar 100%`);
  }
}

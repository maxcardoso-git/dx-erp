import { Decimal } from 'decimal.js';
import type { CostItem } from './cost-plan.js';
import { competences, monthlyTotals, type RevenueLine } from './revenue-schedule.js';

export type MarginScenario = 'ORIGINAL' | 'ATUAL' | 'REALIZADO';

/** O que sai da nota antes da margem. Não é Simples Nacional: não há guia única. */
export const REVENUE_TAXES = ['ISS', 'PIS', 'COFINS', 'CBS', 'IBS'] as const;

/** Alíquota sobre a nota. `aliquota` é fração: 5% é 0.05. Datas com os dois dias incluídos. */
export interface RevenueTax {
  aliquota: string;
  vigenciaInicio: string;
  vigenciaFim: string | null;
}

interface Amounts {
  receitaBruta: string;
  impostos: string;
  custos: string;
}

/** O que se guarda de cada mês. O resto sai destes três valores. */
export interface MarginMonth extends Amounts {
  competencia: string;
}

export interface MarginFigures extends Amounts {
  receitaLiquida: string;
  margem: string;
  /** Fração da receita líquida. Sem receita, não há percentual. */
  margemPercentual: string | null;
}

export interface MarginInput {
  /** Primeiro e último mês da vigência. */
  from: string;
  to: string;
  linhas: Array<Pick<RevenueLine, 'competencia' | 'valor'>>;
  itens: CostItem[];
  taxes: RevenueTax[];
}

/** Cada imposto é arredondado sozinho, como na nota. Vale a alíquota do primeiro dia do mês. */
function taxesOf(receita: string, competencia: string, taxes: RevenueTax[]): Decimal {
  const day = `${competencia}-01`;
  return taxes
    .filter(({ vigenciaInicio, vigenciaFim }) => vigenciaInicio <= day && (vigenciaFim ?? day) >= day)
    .map(({ aliquota }) => new Decimal(receita).times(aliquota).toDecimalPlaces(2, Decimal.ROUND_HALF_UP))
    .reduce((sum, tax) => sum.plus(tax), new Decimal(0));
}

const byMonth = (lines: MarginInput['linhas']): Map<string, string> =>
  new Map(monthlyTotals(lines).map(({ competencia, valor }) => [competencia, valor]));

/** Receita, impostos e custos de cada mês da vigência (04 domínio, CalculadoraMargem). */
export function calculateMargin({ from, to, linhas, itens, taxes }: MarginInput): MarginMonth[] {
  const revenue = byMonth(linhas);
  const costs = byMonth(itens.flatMap(({ meses }) => meses));
  const months = new Set([...competences(from, to), ...revenue.keys(), ...costs.keys()]);
  return [...months].sort().map((competencia) => {
    const receitaBruta = revenue.get(competencia) ?? '0.00';
    return {
      competencia,
      receitaBruta,
      impostos: taxesOf(receitaBruta, competencia, taxes).toFixed(2),
      custos: costs.get(competencia) ?? '0.00',
    };
  });
}

/** A margem do que já aconteceu. Só tem os meses em que houve receita ou custo. */
export function realizedMargin(
  receitas: MarginInput['linhas'],
  custos: MarginInput['linhas'],
  taxes: RevenueTax[],
): MarginMonth[] {
  const revenue = byMonth(receitas);
  const costs = byMonth(custos);
  return [...new Set([...revenue.keys(), ...costs.keys()])].sort().map((competencia) => {
    const receitaBruta = revenue.get(competencia) ?? '0.00';
    return {
      competencia,
      receitaBruta,
      impostos: taxesOf(receitaBruta, competencia, taxes).toFixed(2),
      custos: costs.get(competencia) ?? '0.00',
    };
  });
}

export function figuresOf(months: Amounts[]): MarginFigures {
  const sum = (field: keyof Amounts): Decimal =>
    months.reduce((total, month) => total.plus(month[field]), new Decimal(0));
  const receitaLiquida = sum('receitaBruta').minus(sum('impostos'));
  const margem = receitaLiquida.minus(sum('custos'));
  return {
    receitaBruta: sum('receitaBruta').toFixed(2),
    impostos: sum('impostos').toFixed(2),
    receitaLiquida: receitaLiquida.toFixed(2),
    custos: sum('custos').toFixed(2),
    margem: margem.toFixed(2),
    margemPercentual: receitaLiquida.isZero()
      ? null
      : margem.div(receitaLiquida).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4),
  };
}

export interface AccumulatedMonth {
  competencia: string;
  mes: MarginFigures;
  acumulado: MarginFigures;
}

/** O valor de cada mês e o acumulado até ele. */
export function withAccumulated(months: MarginMonth[]): AccumulatedMonth[] {
  let acumulado = figuresOf([]);
  return months.map((month) => {
    acumulado = figuresOf([acumulado, month]);
    return { competencia: month.competencia, mes: figuresOf([month]), acumulado };
  });
}

/** Sem mínimo informado, o alerta é só da margem negativa. Compara sem arredondar o percentual. */
export function isBelowMinimum({ margem, receitaLiquida }: MarginFigures, minimo: string | null): boolean {
  return new Decimal(margem).lt(new Decimal(receitaLiquida).times(minimo ?? 0));
}

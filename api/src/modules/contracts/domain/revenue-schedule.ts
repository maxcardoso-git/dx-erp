import { Decimal } from 'decimal.js';
import { AppError } from '../../../shared/domain/errors.js';

export const CONDITION_TYPES = [
  'ENTRADA',
  'MENSALIDADE',
  'ESCALONAMENTO',
  'MARCO',
  'ACEITE_FINAL',
  'USO',
  'MEDICAO_HORAS',
  'DESCONTO',
  'CARENCIA',
  'REAJUSTE',
] as const;
export type ConditionType = (typeof CONDITION_TYPES)[number];

/**
 * Condição comercial. `valor` é o valor de cada mês; `percentual` é a parte do valor total,
 * dividida pelos meses da condição. No REAJUSTE, `percentual` é o índice sobre as mensalidades.
 */
export interface Condition {
  tipo: ConditionType;
  valor: string | null;
  percentual: string | null;
  competenciaInicio: string;
  competenciaFim: string;
  observacao: string | null;
}

export interface Terms {
  valorTotal: string;
  inicioFaturamento: string;
  fimVigencia: string;
  condicoes: Condition[];
}

/** `condicao` é a posição da condição de origem na lista. */
export interface RevenueLine {
  competencia: string;
  valor: string;
  condicao: number;
}

const SINGLE_MONTH: readonly ConditionType[] = ['ENTRADA', 'MARCO', 'ACEITE_FINAL'];
const RECURRING: readonly ConditionType[] = ['MENSALIDADE', 'ESCALONAMENTO'];
const ESTIMATED: readonly ConditionType[] = ['USO', 'MEDICAO_HORAS'];
const TOLERANCE = '0.01';

function refuse(code: string, message: string): never {
  throw new AppError('invalid', code, message);
}

export function competenceOf(date: string): string {
  return date.slice(0, 7);
}

/** Meses de `from` a `to`, incluindo os dois. */
export function competences(from: string, to: string): string[] {
  const list: string[] = [];
  let [year = 0, month = 0] = from.split('-').map(Number);
  for (;;) {
    const current = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    if (current > to) return list;
    list.push(current);
    month += 1;
    if (month > 12) [year, month] = [year + 1, 1];
  }
}

function overlaps(a: Condition, b: Condition): boolean {
  return a.competenciaInicio <= b.competenciaFim && b.competenciaInicio <= a.competenciaFim;
}

function assertAmount(condition: Condition): void {
  const { tipo, valor, percentual } = condition;
  if (tipo === 'CARENCIA') {
    if (valor !== null || percentual !== null) refuse('CONDICAO_INVALIDA', 'Carência não tem valor');
    return;
  }
  if (tipo === 'REAJUSTE') {
    if (valor !== null || percentual === null) {
      refuse('CONDICAO_INVALIDA', 'Reajuste pede só o percentual');
    }
    return;
  }
  if ((valor === null) === (percentual === null)) {
    refuse('CONDICAO_INVALIDA', 'Informe o valor ou o percentual da condição, e só um deles');
  }
}

function assertPeriod(condition: Condition, terms: Terms): void {
  const { tipo, competenciaInicio, competenciaFim } = condition;
  if (competenciaInicio > competenciaFim) {
    refuse('CONDICAO_INVALIDA', 'O fim da condição vem antes do início');
  }
  if (
    competenciaInicio < competenceOf(terms.inicioFaturamento) ||
    competenciaFim > competenceOf(terms.fimVigencia)
  ) {
    refuse('CONDICAO_FORA_DA_VIGENCIA', 'A condição precisa ficar entre o faturamento e o fim da vigência');
  }
  if (SINGLE_MONTH.includes(tipo) && competenciaInicio !== competenciaFim) {
    refuse('CONDICAO_INVALIDA', 'Entrada, marco e aceite ficam em um só mês');
  }
}

function assertConditions(terms: Terms): void {
  for (const condition of terms.condicoes) {
    assertAmount(condition);
    assertPeriod(condition, terms);
  }
  const steps = terms.condicoes.filter(({ tipo }) => tipo === 'ESCALONAMENTO');
  if (steps.some((step, index) => steps.slice(index + 1).some((other) => overlaps(step, other)))) {
    refuse('ESCALONAMENTO_SOBREPOSTO', 'Dois escalonamentos valem no mesmo mês');
  }
  const upfront = terms.condicoes
    .filter(({ tipo }) => SINGLE_MONTH.includes(tipo))
    .reduce((sum, { percentual }) => sum.plus(percentual ?? 0), new Decimal(0));
  if (upfront.gt(1)) {
    refuse('PERCENTUAL_ACIMA_DE_100', 'Entrada, marcos e aceite somam mais de 100% do valor total');
  }
}

function monthsOf(conditions: Condition[], type: ConditionType): Set<string> {
  return new Set(
    conditions
      .filter(({ tipo }) => tipo === type)
      .flatMap((item) => competences(item.competenciaInicio, item.competenciaFim)),
  );
}

/** Divide um valor pelos meses; os centavos que sobram ficam no último. */
function split(total: Decimal, months: string[]): Array<[string, Decimal]> {
  const each = total.div(months.length || 1).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  return months.map((month, index) => [
    month,
    index === months.length - 1 ? total.minus(each.times(months.length - 1)) : each,
  ]);
}

function amounts(condition: Condition, months: string[], total: string): Array<[string, Decimal]> {
  if (condition.percentual === null) {
    return months.map((month) => [month, new Decimal(condition.valor ?? 0)]);
  }
  return split(new Decimal(total).times(condition.percentual).toDecimalPlaces(2), months);
}

/**
 * Receita de cada mês (04 domínio, 2.3). O escalonamento toma o lugar da mensalidade no mês,
 * a carência zera mensalidade, escalonamento e desconto, e o reajuste incide sobre o que resta deles.
 */
export function generateSchedule(terms: Terms): RevenueLine[] {
  assertConditions(terms);
  const { condicoes } = terms;
  const stepped = monthsOf(condicoes, 'ESCALONAMENTO');
  const grace = monthsOf(condicoes, 'CARENCIA');
  const lines: Array<{ competencia: string; valor: Decimal; condicao: number }> = [];
  const adjustable = new Map<string, Decimal>();

  const add = (condicao: number, [competencia, valor]: [string, Decimal]): void => {
    if (!valor.isZero()) lines.push({ competencia, valor, condicao });
  };

  condicoes.forEach((condition, index) => {
    const { tipo } = condition;
    if (tipo === 'CARENCIA' || tipo === 'REAJUSTE') return;
    let months = competences(condition.competenciaInicio, condition.competenciaFim);
    if (tipo === 'MENSALIDADE') months = months.filter((month) => !stepped.has(month));
    const monthly = RECURRING.includes(tipo) || tipo === 'DESCONTO';
    for (const [month, amount] of amounts(condition, months, terms.valorTotal)) {
      if (monthly && grace.has(month)) continue;
      const signed = tipo === 'DESCONTO' ? amount.negated() : amount;
      add(index, [month, signed]);
      if (monthly || ESTIMATED.includes(tipo)) {
        adjustable.set(month, signed.plus(adjustable.get(month) ?? 0));
      }
    }
  });

  condicoes.forEach((condition, index) => {
    if (condition.tipo !== 'REAJUSTE') return;
    for (const month of competences(condition.competenciaInicio, condition.competenciaFim)) {
      const base = adjustable.get(month) ?? new Decimal(0);
      const increase = base.times(condition.percentual ?? 0).toDecimalPlaces(2);
      adjustable.set(month, base.plus(increase));
      add(index, [month, increase]);
    }
  });

  const ordered = lines
    .map((line) => ({ ...line, valor: line.valor.toFixed(2) }))
    .sort((a, b) => a.competencia.localeCompare(b.competencia) || a.condicao - b.condicao);
  if (monthlyTotals(ordered).some(({ valor }) => new Decimal(valor).isNegative())) {
    refuse('RECEITA_NEGATIVA', 'O desconto é maior que a receita de um dos meses');
  }
  return ordered;
}

export interface MonthTotal {
  competencia: string;
  valor: string;
}

export function monthlyTotals(lines: Array<Pick<RevenueLine, 'competencia' | 'valor'>>): MonthTotal[] {
  const totals = new Map<string, Decimal>();
  for (const { competencia, valor } of lines) {
    totals.set(competencia, new Decimal(valor).plus(totals.get(competencia) ?? 0));
  }
  return [...totals]
    .map(([competencia, valor]) => ({ competencia, valor: valor.toFixed(2) }))
    .sort((a, b) => a.competencia.localeCompare(b.competencia));
}

export function assertAddsUp(lines: Array<Pick<RevenueLine, 'competencia' | 'valor'>>, valorTotal: string): void {
  const sum = lines.reduce((total, { valor }) => total.plus(valor), new Decimal(0));
  if (sum.minus(valorTotal).abs().gt(TOLERANCE)) {
    refuse(
      'CRONOGRAMA_DIFERENTE_DO_TOTAL',
      `A receita dos meses soma R$ ${sum.toFixed(2)}, e o valor total é R$ ${new Decimal(valorTotal).toFixed(2)}`,
    );
  }
}

/** O aditivo não muda o passado: antes de `from`, os meses ficam como estavam. */
export function assertKeepsPast(
  before: Array<Pick<RevenueLine, 'competencia' | 'valor'>>,
  after: Array<Pick<RevenueLine, 'competencia' | 'valor'>>,
  from: string,
): void {
  const past = (lines: Array<Pick<RevenueLine, 'competencia' | 'valor'>>): string =>
    JSON.stringify(
      monthlyTotals(lines).filter(
        ({ competencia, valor }) => competencia < competenceOf(from) && !new Decimal(valor).isZero(),
      ),
    );
  if (past(before) !== past(after)) {
    refuse('ADITIVO_MUDA_O_PASSADO', 'O aditivo muda a receita de meses anteriores à sua vigência');
  }
}

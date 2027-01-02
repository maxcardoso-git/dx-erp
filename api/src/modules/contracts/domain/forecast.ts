import { Decimal } from 'decimal.js';
import { AppError } from '../../../shared/domain/errors.js';
import type { CostItem } from './cost-plan.js';
import { figuresOf, type MarginFigures, type MarginMonth } from './margin.js';
import { competenceOf, type RevenueLine } from './revenue-schedule.js';

/** O novo valor de um mês. Sem `itemId`, é a receita; com ele, o custo daquele item. */
export interface Adjustment {
  itemId: string | null;
  competencia: string;
  valor: string;
  motivo: string;
}

export type NewAdjustment = Omit<Adjustment, 'motivo'> & { motivo: string | null };

export interface ForecastTerms {
  inicioVigencia: string;
  inicioFaturamento: string;
  fimVigencia: string;
  /** Os itens do plano que vale hoje. */
  itens: CostItem[];
  /** Meses que já fecharam. */
  fechados: string[];
}

/** No lugar da condição de origem, diz que o valor do mês veio de uma revisão. */
const REVISED_LINE = -1;

/** Sem receita de um dos lados não há percentual a comparar: a mudança pede a alçada mais alta. */
const NOT_COMPARABLE = '100.00';

function refuse(code: string, message: string): never {
  throw new AppError('invalid', code, message);
}

function assertMonth({ itemId, competencia }: NewAdjustment, terms: ForecastTerms): void {
  if (terms.fechados.includes(competencia)) {
    refuse('PERIODO_FECHADO', `O mês ${competencia} está fechado: ele mostra o realizado e não aceita ajuste`);
  }
  const first = competenceOf(itemId === null ? terms.inicioFaturamento : terms.inicioVigencia);
  if (competencia < first || competencia > competenceOf(terms.fimVigencia)) {
    refuse('AJUSTE_FORA_DA_VIGENCIA', `O mês ${competencia} está fora do período do contrato`);
  }
}

/** Confere os ajustes (04 domínio, I2, I7 e I8) e os devolve com o motivo garantido. */
export function checkAdjustments(ajustes: NewAdjustment[], terms: ForecastTerms): Adjustment[] {
  const targets = ajustes.map(({ itemId, competencia }) => `${itemId ?? 'receita'} ${competencia}`);
  if (new Set(targets).size !== ajustes.length) {
    refuse('AJUSTE_REPETIDO', 'O mesmo mês foi ajustado mais de uma vez');
  }
  const own = new Set(terms.itens.map(({ id }) => id));
  return ajustes.map((ajuste) => {
    const motivo = ajuste.motivo?.trim();
    if (!motivo) refuse('MOTIVO_OBRIGATORIO', `Informe o motivo do ajuste de ${ajuste.competencia}`);
    assertMonth(ajuste, terms);
    if (ajuste.itemId !== null && !own.has(ajuste.itemId)) {
      refuse('ITEM_DE_OUTRO_CONTRATO', 'O item de custo não pertence ao plano deste contrato');
    }
    return { ...ajuste, motivo };
  });
}

/** Troca o valor dos meses ajustados e mantém os outros. */
function revise<T extends { competencia: string }>(lines: T[], revised: T[]): T[] {
  const months = new Set(revised.map(({ competencia }) => competencia));
  return [...lines.filter(({ competencia }) => !months.has(competencia)), ...revised].sort((a, b) =>
    a.competencia.localeCompare(b.competencia),
  );
}

/** O mês ajustado passa a ter uma só linha, com o novo valor. */
export function adjustRevenue(linhas: RevenueLine[], ajustes: Adjustment[]): RevenueLine[] {
  return revise(
    linhas,
    ajustes
      .filter(({ itemId }) => itemId === null)
      .map(({ competencia, valor }) => ({ competencia, valor, condicao: REVISED_LINE })),
  );
}

export function adjustCosts(itens: CostItem[], ajustes: Adjustment[]): CostItem[] {
  return itens.map((item) => ({
    ...item,
    meses: revise(
      item.meses,
      ajustes.filter(({ itemId }) => itemId === item.id).map(({ competencia, valor }) => ({ competencia, valor })),
    ),
  }));
}

/** O realizado de cada mês fechado da vigência. Sem nada lançado, o mês realizou zero. */
export function closedMonths(
  { inicioVigencia, fimVigencia, fechados }: Pick<ForecastTerms, 'inicioVigencia' | 'fimVigencia' | 'fechados'>,
  realizado: MarginMonth[],
): MarginMonth[] {
  return fechados
    .filter((month) => month >= competenceOf(inicioVigencia) && month <= competenceOf(fimVigencia))
    .sort()
    .map(
      (competencia) =>
        realizado.find((month) => month.competencia === competencia) ?? {
          competencia,
          receitaBruta: '0.00',
          impostos: '0.00',
          custos: '0.00',
        },
    );
}

/** Nos meses que fecharam, o realizado toma o lugar do previsto. */
export function withRealized<T extends MarginMonth>(months: T[], realizado: MarginMonth[]): T[] {
  return months.map((month) => ({
    ...month,
    ...realizado.find(({ competencia }) => competencia === month.competencia),
  }));
}

const exactPercentage = ({ margem, receitaLiquida }: MarginFigures): Decimal | null =>
  new Decimal(receitaLiquida).isZero() ? null : new Decimal(margem).div(receitaLiquida).times(100);

/**
 * Quanto a margem final muda, em pontos percentuais, para mais ou para menos. Arredonda para cima:
 * o que passa do limite por menos de um centésimo também passa.
 */
export function marginVariation(before: MarginMonth[], after: MarginMonth[]): string {
  const [from, to] = [figuresOf(before), figuresOf(after)];
  const [old, next] = [exactPercentage(from), exactPercentage(to)];
  if (!old || !next) return from.margem === to.margem && old === next ? '0.00' : NOT_COMPARABLE;
  // As 10 casas tiram a sobra da divisão, que sozinha empurraria 2 pontos exatos para 2,01.
  return next.minus(old).abs().toDecimalPlaces(10).toDecimalPlaces(2, Decimal.ROUND_UP).toFixed(2);
}

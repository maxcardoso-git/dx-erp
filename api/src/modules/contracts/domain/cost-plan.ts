import { Decimal } from 'decimal.js';
import { AppError } from '../../../shared/domain/errors.js';
import { competenceOf, type MonthTotal } from './revenue-schedule.js';

export const COST_TYPES = ['MAO_DE_OBRA', 'LICENCA_SW', 'EQUIPAMENTO', 'OUTRO'] as const;

/** Um custo direto do contrato, com o valor previsto de cada mês. */
export interface CostItem {
  id: string;
  tipo: (typeof COST_TYPES)[number];
  descricao: string;
  meses: MonthTotal[];
}

function refuse(code: string, message: string): never {
  throw new AppError('invalid', code, message);
}

/** Cada mês aparece uma vez por item e fica dentro da vigência. */
export function assertCosts(
  itens: CostItem[],
  { inicioVigencia, fimVigencia }: { inicioVigencia: string; fimVigencia: string },
): void {
  const first = competenceOf(inicioVigencia);
  const last = competenceOf(fimVigencia);
  for (const { descricao, meses } of itens) {
    const months = meses.map(({ competencia }) => competencia);
    if (new Set(months).size !== months.length) {
      refuse('CUSTO_REPETIDO', `O item "${descricao}" tem o mesmo mês mais de uma vez`);
    }
    if (months.some((month) => month < first || month > last)) {
      refuse('CUSTO_FORA_DA_VIGENCIA', `O item "${descricao}" tem custo fora da vigência do contrato`);
    }
  }
}

/** O item que já existe só pode ser citado pelo contrato a que pertence. */
export function assertOwnItems(given: string[], own: CostItem[]): void {
  const known = new Set(own.map(({ id }) => id));
  if (given.some((id) => !known.has(id))) {
    refuse('ITEM_DE_OUTRO_CONTRATO', 'O item de custo não pertence a este contrato');
  }
  if (new Set(given).size !== given.length) {
    refuse('ITEM_REPETIDO', 'O mesmo item de custo aparece mais de uma vez');
  }
}

/** Item de plano aprovado não muda de nome nem de tipo: o que é novo vira outro item. */
export function assertSameItems(before: CostItem[], after: CostItem[]): void {
  const changed = after.find((item) => {
    const saved = before.find(({ id }) => id === item.id);
    return saved && (saved.tipo !== item.tipo || saved.descricao !== item.descricao);
  });
  if (changed) {
    refuse('ITEM_APROVADO_NAO_MUDA', `"${changed.descricao}" já foi aprovado de outra forma: crie um item novo`);
  }
}

/** O aditivo não muda o passado: antes de `from`, o custo de cada item fica como estava. */
export function assertKeepsPastCosts(before: CostItem[], after: CostItem[], from: string): void {
  const limit = competenceOf(from);
  const past = (itens: CostItem[]): string =>
    itens
      .flatMap(({ id, meses }) => meses.map((month) => ({ id, ...month })))
      .filter(({ competencia, valor }) => competencia < limit && !new Decimal(valor).isZero())
      .map(({ id, competencia, valor }) => `${id} ${competencia} ${new Decimal(valor).toFixed(2)}`)
      .sort()
      .join();
  if (past(before) !== past(after)) {
    refuse('ADITIVO_MUDA_O_PASSADO', 'O aditivo muda o custo de meses anteriores à sua vigência');
  }
}

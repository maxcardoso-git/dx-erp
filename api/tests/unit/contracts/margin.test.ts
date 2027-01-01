import { describe, expect, it } from 'vitest';
import {
  assertCosts,
  assertKeepsPastCosts,
  assertOwnItems,
  assertSameItems,
  type CostItem,
} from '../../../src/modules/contracts/domain/cost-plan.js';
import {
  calculateMargin,
  figuresOf,
  isBelowMinimum,
  withAccumulated,
  type RevenueTax,
} from '../../../src/modules/contracts/domain/margin.js';

const tax = (aliquota: string, vigenciaInicio = '2026-01-01', vigenciaFim: string | null = null): RevenueTax => ({
  aliquota,
  vigenciaInicio,
  vigenciaFim,
});

const item = (meses: Record<string, string>, changes: Partial<CostItem> = {}): CostItem => ({
  id: 'equipe',
  tipo: 'MAO_DE_OBRA',
  descricao: 'Equipe',
  meses: Object.entries(meses).map(([competencia, valor]) => ({ competencia, valor })),
  ...changes,
});

const revenue = (meses: Record<string, string>) =>
  Object.entries(meses).map(([competencia, valor]) => ({ competencia, valor }));

describe('margem por mês e acumulada', () => {
  it('bate com o exemplo feito à mão, com o ISS mudando no terceiro mês', () => {
    const months = calculateMargin({
      from: '2026-01',
      to: '2026-03',
      linhas: revenue({ '2026-01': '10000', '2026-02': '10000', '2026-03': '10000' }),
      itens: [
        item({ '2026-01': '6000', '2026-02': '6000.33', '2026-03': '9000' }),
        item({ '2026-02': '500' }, { id: 'licenca' }),
      ],
      taxes: [tax('0.05', '2026-01-01', '2026-02-28'), tax('0.02', '2026-03-01'), tax('0.0065'), tax('0.03')],
    });
    const rows = withAccumulated(months).map(({ competencia, mes, acumulado }) => [
      competencia,
      mes.receitaLiquida,
      mes.margem,
      mes.margemPercentual,
      acumulado.margem,
      acumulado.margemPercentual,
    ]);
    expect(rows).toEqual([
      ['2026-01', '9135.00', '3135.00', '0.3432', '3135.00', '0.3432'],
      ['2026-02', '9135.00', '2634.67', '0.2884', '5769.67', '0.3158'],
      ['2026-03', '9435.00', '435.00', '0.0461', '6204.67', '0.2240'],
    ]);
  });

  it('arredonda cada imposto sozinho, como na nota', () => {
    const [month] = calculateMargin({
      from: '2026-01',
      to: '2026-01',
      linhas: revenue({ '2026-01': '333.33' }),
      itens: [],
      taxes: [tax('0.05'), tax('0.0065'), tax('0.03')],
    });
    // 16,67 + 2,17 + 10,00. De uma vez só, 8,65% dariam 28,83.
    expect(month?.impostos).toBe('28.84');
  });

  it('mês sem receita aparece com o custo e sem percentual', () => {
    const [month] = calculateMargin({
      from: '2026-01',
      to: '2026-01',
      linhas: [],
      itens: [item({ '2026-01': '100' })],
      taxes: [tax('0.05')],
    });
    expect(figuresOf(month ? [month] : [])).toMatchObject({ margem: '-100.00', margemPercentual: null });
  });
});

describe('alerta de margem baixa (R7.3)', () => {
  const figures = (custos: string) => figuresOf([{ receitaBruta: '1000', impostos: '0', custos }]);

  it('com mínimo no contrato, alerta só abaixo dele, sem arredondar', () => {
    expect(isBelowMinimum(figures('800.00'), '0.2')).toBe(false);
    expect(isBelowMinimum(figures('800.01'), '0.2')).toBe(true);
  });

  it('sem mínimo, alerta só quando a margem é negativa', () => {
    expect(isBelowMinimum(figures('1000.00'), null)).toBe(false);
    expect(isBelowMinimum(figures('1000.01'), null)).toBe(true);
  });
});

describe('plano de custos', () => {
  const dates = { inicioVigencia: '2026-01-15', fimVigencia: '2026-12-31' };

  it('recusa mês repetido e mês fora da vigência', () => {
    const repeated = item({}, { meses: [...revenue({ '2026-01': '1' }), ...revenue({ '2026-01': '2' })] });
    expect(() => assertCosts([repeated], dates)).toThrow('mais de uma vez');
    expect(() => assertCosts([item({ '2025-12': '1' })], dates)).toThrow('fora da vigência');
    expect(() => assertCosts([item({ '2027-01': '1' })], dates)).toThrow('fora da vigência');
    expect(() => assertCosts([item({ '2026-01': '1', '2026-12': '1' })], dates)).not.toThrow();
  });

  it('recusa item que não é do contrato e item citado duas vezes', () => {
    expect(() => assertOwnItems(['outro'], [item({})])).toThrow('não pertence');
    expect(() => assertOwnItems(['equipe', 'equipe'], [item({})])).toThrow('mais de uma vez');
  });

  it('o aditivo não muda o passado nem o nome do que já foi aprovado', () => {
    const before = [item({ '2026-01': '100', '2026-07': '100' })];
    const keeps = (meses: Record<string, string>) => () =>
      assertKeepsPastCosts(before, [item(meses)], '2026-07-01');
    expect(keeps({ '2026-01': '100.00', '2026-07': '900' })).not.toThrow();
    expect(keeps({ '2026-01': '99', '2026-07': '100' })).toThrow('meses anteriores');
    expect(() => assertSameItems(before, [item({}, { descricao: 'Outra' })])).toThrow('já foi aprovado');
  });
});

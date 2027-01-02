import { describe, expect, it } from 'vitest';
import type { CostItem } from '../../../src/modules/contracts/domain/cost-plan.js';
import {
  adjustCosts,
  adjustRevenue,
  checkAdjustments,
  closedMonths,
  marginVariation,
  withRealized,
  type NewAdjustment,
} from '../../../src/modules/contracts/domain/forecast.js';

const item: CostItem = {
  id: 'item-1',
  tipo: 'MAO_DE_OBRA',
  descricao: 'Equipe',
  meses: [
    { competencia: '2026-01', valor: '10.00' },
    { competencia: '2026-03', valor: '30.00' },
  ],
};
const terms = {
  inicioVigencia: '2026-01-10',
  inicioFaturamento: '2026-02-01',
  fimVigencia: '2026-04-15',
  itens: [item],
  fechados: ['2026-01'],
};
const adjustment = (changes: Partial<NewAdjustment> = {}): NewAdjustment => ({
  itemId: null,
  competencia: '2026-03',
  valor: '50.00',
  motivo: 'Escopo menor',
  ...changes,
});
const month = (competencia: string, receitaBruta: string, custos: string) => ({
  competencia,
  receitaBruta,
  impostos: '0.00',
  custos,
});

describe('ajustes da previsão', () => {
  it.each([
    ['mês fechado', { competencia: '2026-01', itemId: 'item-1' }, 'PERIODO_FECHADO'],
    ['receita antes do faturamento', { competencia: '2026-01' }, 'AJUSTE_FORA_DA_VIGENCIA'],
    ['mês depois do fim', { competencia: '2026-05' }, 'AJUSTE_FORA_DA_VIGENCIA'],
    ['sem motivo', { motivo: null }, 'MOTIVO_OBRIGATORIO'],
    ['motivo em branco', { motivo: '  ' }, 'MOTIVO_OBRIGATORIO'],
    ['item de outro contrato', { itemId: 'item-2' }, 'ITEM_DE_OUTRO_CONTRATO'],
  ])('recusa %s', (_case, changes, code) => {
    const open = code === 'PERIODO_FECHADO' ? terms : { ...terms, fechados: [] };
    expect(() => checkAdjustments([adjustment(changes)], open)).toThrow(expect.objectContaining({ code }));
  });

  it('recusa o mesmo mês duas vezes, mas aceita receita e custo no mesmo mês', () => {
    expect(() => checkAdjustments([adjustment(), adjustment()], terms)).toThrow(
      expect.objectContaining({ code: 'AJUSTE_REPETIDO' }),
    );
    expect(checkAdjustments([adjustment(), adjustment({ itemId: 'item-1' })], terms)).toHaveLength(2);
  });

  it('troca a receita do mês inteiro por uma só linha', () => {
    const linhas = [
      { competencia: '2026-02', valor: '1.00', condicao: 0 },
      { competencia: '2026-03', valor: '2.00', condicao: 0 },
      { competencia: '2026-03', valor: '3.00', condicao: 1 },
    ];
    expect(adjustRevenue(linhas, [{ ...adjustment(), motivo: 'x' }])).toEqual([
      { competencia: '2026-02', valor: '1.00', condicao: 0 },
      { competencia: '2026-03', valor: '50.00', condicao: -1 },
    ]);
  });

  it('muda só o custo do item ajustado e cria o mês que faltava', () => {
    const other = { ...item, id: 'item-2' };
    const ajustes = [{ ...adjustment({ itemId: 'item-1', competencia: '2026-02' }), motivo: 'x' }];
    const [changed, same] = adjustCosts([item, other], ajustes);
    expect(changed?.meses.map(({ competencia, valor }) => [competencia, valor])).toEqual([
      ['2026-01', '10.00'],
      ['2026-02', '50.00'],
      ['2026-03', '30.00'],
    ]);
    expect(same).toEqual(other);
  });
});

describe('meses fechados', () => {
  it('mostram o realizado, ou zero quando nada foi lançado, só dentro da vigência', () => {
    const fechados = ['2026-02', '2025-12', '2026-01'];
    const realized = closedMonths({ ...terms, fechados }, [month('2026-01', '90.00', '40.00')]);
    expect(realized).toEqual([month('2026-01', '90.00', '40.00'), month('2026-02', '0.00', '0.00')]);
    expect(withRealized([month('2026-01', '100.00', '50.00'), month('2026-03', '100.00', '50.00')], realized)).toEqual([
      month('2026-01', '90.00', '40.00'),
      month('2026-03', '100.00', '50.00'),
    ]);
  });
});

describe('variação da margem', () => {
  it.each([
    ['queda de 2 pontos exatos', '600.00', '620.00', '2.00'],
    ['alta de 2 pontos exatos', '600.00', '580.00', '2.00'],
    ['um centavo acima de 2 pontos', '600.00', '620.01', '2.01'],
    ['nada mudou', '600.00', '600.00', '0.00'],
  ])('%s', (_case, before, after, points) => {
    expect(marginVariation([month('2026-01', '1000.00', before)], [month('2026-01', '1000.00', after)])).toBe(points);
  });

  it('uma dízima não empurra 2 pontos exatos para cima', () => {
    expect(marginVariation([month('2026-01', '300.00', '100.00')], [month('2026-01', '300.00', '106.00')])).toBe('2.00');
  });

  it('sem receita para comparar, pede a alçada mais alta', () => {
    expect(marginVariation([month('2026-01', '100.00', '50.00')], [month('2026-01', '0.00', '50.00')])).toBe('100.00');
  });
});

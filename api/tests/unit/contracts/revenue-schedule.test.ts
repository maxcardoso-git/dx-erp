import { describe, expect, it } from 'vitest';
import { assertDates } from '../../../src/modules/contracts/domain/contract.js';
import {
  assertAddsUp,
  assertKeepsPast,
  competences,
  generateSchedule,
  monthlyTotals,
  type Condition,
  type Terms,
} from '../../../src/modules/contracts/domain/revenue-schedule.js';

const condition = (
  tipo: Condition['tipo'],
  competenciaInicio: string,
  competenciaFim: string,
  amount: { valor?: string; percentual?: string } = {},
): Condition => ({ tipo, competenciaInicio, competenciaFim, valor: null, percentual: null, observacao: null, ...amount });

const terms = (condicoes: Condition[], changes: Partial<Terms> = {}): Terms => ({
  valorTotal: '12000.00',
  inicioFaturamento: '2026-01-01',
  fimVigencia: '2026-12-31',
  condicoes,
  ...changes,
});

const cents = (value: string): number => Math.round(Number(value) * 100);
const money = (value: number): string => (value / 100).toFixed(2);
const sumOf = (lines: Array<{ valor: string }>): number => lines.reduce((sum, { valor }) => sum + cents(valor), 0);

/** Sorteio com semente fixa: os casos variam, mas são os mesmos a cada rodada. */
function generator(seed: number): (min: number, max: number) => number {
  let state = seed;
  return (min, max) => {
    state = (state * 48_271) % 2_147_483_647;
    return min + (state % (max - min + 1));
  };
}

const monthAt = (start: number, offset: number): string => {
  const index = start + offset;
  return `${2024 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
};

/** Entrada e mensalidades, com um degrau no fim. Valores em centavos, somados à parte. */
function variedContract(seed: number): Terms {
  const draw = generator(seed + 1);
  const start = draw(0, 30);
  const months = draw(2, 60);
  const steps = draw(1, months - 1);
  const [upfront, monthly, stepped] = [draw(1, 5_000_000), draw(1, 900_000), draw(1, 900_000)] as const;
  const last = monthAt(start, months - 1);
  return {
    valorTotal: money(upfront + monthly * (months - steps) + stepped * steps),
    inicioFaturamento: `${monthAt(start, 0)}-${String(draw(1, 28)).padStart(2, '0')}`,
    fimVigencia: `${last}-${String(draw(1, 28)).padStart(2, '0')}`,
    condicoes: [
      condition('ENTRADA', monthAt(start, 0), monthAt(start, 0), { valor: money(upfront) }),
      condition('MENSALIDADE', monthAt(start, 0), last, { valor: money(monthly) }),
      condition('ESCALONAMENTO', monthAt(start, months - steps), last, { valor: money(stepped) }),
    ],
  };
}

const CASES = Array.from({ length: 200 }, (_, seed) => variedContract(seed));

describe('soma da receita (R6.1)', () => {
  it('200 contratos com entrada, mensalidades e escalonamento somam o valor total', () => {
    for (const item of CASES) {
      const lines = generateSchedule(item);
      expect(Math.abs(sumOf(lines) - cents(item.valorTotal))).toBeLessThanOrEqual(1);
      expect(() => assertAddsUp(lines, item.valorTotal)).not.toThrow();
    }
  });

  it('percentuais que não dividem certo deixam os centavos no último mês', () => {
    for (let total = 10_000; total < 10_060; total += 1) {
      const valorTotal = money(total);
      const lines = generateSchedule(
        terms(
          [
            condition('ENTRADA', '2026-01', '2026-01', { percentual: '0.1' }),
            condition('MENSALIDADE', '2026-01', '2026-07', { percentual: '0.9' }),
          ],
          { valorTotal },
        ),
      );
      expect(Math.abs(sumOf(lines) - total)).toBeLessThanOrEqual(1);
    }
  });

  it('o degrau toma o lugar da mensalidade, mês a mês', () => {
    const lines = generateSchedule(
      terms([
        condition('ENTRADA', '2026-01', '2026-01', { valor: '500' }),
        condition('MENSALIDADE', '2026-01', '2026-04', { valor: '100' }),
        condition('ESCALONAMENTO', '2026-03', '2026-04', { valor: '150' }),
      ]),
    );
    expect(monthlyTotals(lines)).toEqual([
      { competencia: '2026-01', valor: '600.00' },
      { competencia: '2026-02', valor: '100.00' },
      { competencia: '2026-03', valor: '150.00' },
      { competencia: '2026-04', valor: '150.00' },
    ]);
  });

  it('carência zera o mês, e o reajuste incide sobre a mensalidade e não sobre a entrada', () => {
    const lines = generateSchedule(
      terms([
        condition('ENTRADA', '2026-03', '2026-03', { valor: '1000' }),
        condition('MENSALIDADE', '2026-01', '2026-03', { valor: '200' }),
        condition('CARENCIA', '2026-01', '2026-01'),
        condition('REAJUSTE', '2026-03', '2026-03', { percentual: '0.05' }),
      ]),
    );
    expect(monthlyTotals(lines)).toEqual([
      { competencia: '2026-02', valor: '200.00' },
      { competencia: '2026-03', valor: '1210.00' },
    ]);
  });

  it('diferença de um centavo passa e de dois é recusada', () => {
    const lines = [{ competencia: '2026-01', valor: '100.00' }];
    expect(() => assertAddsUp(lines, '100.01')).not.toThrow();
    expect(() => assertAddsUp(lines, '100.02')).toThrow('soma R$ 100.00');
  });
});

describe('receita dentro do prazo (R6.2)', () => {
  it('em 200 contratos, nenhum mês fica antes do faturamento nem depois da vigência', () => {
    for (const item of CASES) {
      for (const { competencia } of generateSchedule(item)) {
        expect(competencia >= item.inicioFaturamento.slice(0, 7)).toBe(true);
        expect(competencia <= item.fimVigencia.slice(0, 7)).toBe(true);
      }
    }
  });

  it.each([
    ['antes do faturamento', '2025-12', '2026-02'],
    ['depois da vigência', '2026-02', '2027-01'],
  ])('condição %s é recusada', (_name, from, to) => {
    expect(() => generateSchedule(terms([condition('MENSALIDADE', from, to, { valor: '1' })]))).toThrow(
      'entre o faturamento e o fim da vigência',
    );
  });

  it('os meses atravessam a virada do ano', () => {
    expect(competences('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });
});

describe('o que é recusado', () => {
  it.each([
    ['desconto maior que a receita', [condition('DESCONTO', '2026-01', '2026-01', { valor: '1' })], 'desconto é maior'],
    [
      'dois degraus no mesmo mês',
      [
        condition('ESCALONAMENTO', '2026-01', '2026-03', { valor: '1' }),
        condition('ESCALONAMENTO', '2026-03', '2026-04', { valor: '2' }),
      ],
      'Dois escalonamentos',
    ],
    ['condição sem valor', [condition('MENSALIDADE', '2026-01', '2026-01')], 'valor ou o percentual'],
    ['entrada em dois meses', [condition('ENTRADA', '2026-01', '2026-02', { valor: '1' })], 'em um só mês'],
  ])('%s', (_name, condicoes, message) => {
    expect(() => generateSchedule(terms(condicoes))).toThrow(message);
  });

  it('o aditivo que muda um mês anterior a ele', () => {
    const before = [{ competencia: '2026-01', valor: '100.00' }];
    const after = [{ competencia: '2026-01', valor: '90.00' }];
    expect(() => assertKeepsPast(before, after, '2026-02-01')).toThrow('meses anteriores');
    expect(() => assertKeepsPast(before, after, '2026-01-15')).not.toThrow();
  });
});

describe('datas do contrato', () => {
  const dates = {
    assinatura: '2026-01-01',
    inicioVigencia: '2026-01-10',
    inicioFaturamento: '2026-02-01',
    fimVigencia: '2026-12-31',
  };

  it('a vigência vai até 20 anos', () => {
    expect(() => assertDates({ ...dates, fimVigencia: '2046-12-31' })).not.toThrow();
    expect(() => assertDates({ ...dates, fimVigencia: '2047-01-01' })).toThrow('até 20 anos');
  });

  it('datas fora de ordem são recusadas', () => {
    expect(() => assertDates(dates)).not.toThrow();
    expect(() => assertDates({ ...dates, inicioFaturamento: '2026-01-05' })).toThrow('As datas seguem a ordem');
  });
});

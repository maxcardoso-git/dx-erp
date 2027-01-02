import { describe, expect, it } from 'vitest';
import {
  formatMoney,
  fractionToPercent,
  parseMoney,
  percentToFraction,
} from '../../src/shared/format';

describe('dinheiro', () => {
  it.each([
    ['12.500,5', '12500.5'],
    ['12500,50', '12500.50'],
    ['0,01', '0.01'],
    ['9.999.999.999.999,99', '9999999999999.99'],
  ])('lê %s', (text, value) => expect(parseMoney(text)).toBe(value));

  it.each(['', '12.50', '1,234', '-5', '12,5 mil'])('recusa "%s"', (text) =>
    expect(parseMoney(text)).toBeNull(),
  );

  it('mostra um valor grande sem perder centavos', () => {
    expect(formatMoney('9999999999999.99').replace(/\s/, ' ')).toBe('R$ 9.999.999.999.999,99');
  });
});

describe('percentual', () => {
  it.each([
    ['0,65', '0.0065'],
    ['5', '0.05'],
    ['100', '1.00'],
    ['7,6', '0.076'],
  ])('%s vira a fração %s e volta igual', (text, fraction) => {
    expect(percentToFraction(text)).toBe(fraction);
    expect(fractionToPercent(fraction)).toBe(text);
  });

  it.each(['', '100,01', '101', '0.65', '0,12345', '-1'])('recusa "%s"', (text) =>
    expect(percentToFraction(text)).toBeNull(),
  );
});

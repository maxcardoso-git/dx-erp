import { describe, expect, it } from 'vitest';
import { isValidCnpj, normalizeCnpj } from '../../../src/modules/parties/domain/cnpj.js';

describe('CNPJ', () => {
  it.each([
    ['só com números', '11.222.333/0001-81', '11222333000181'],
    ['com letras', '12.ABC.345/01DE-35', '12ABC34501DE35'],
    ['com letras minúsculas e espaços', ' 12abc34501de35 ', '12ABC34501DE35'],
  ])('aceita o %s', (_name, text, expected) => {
    expect(normalizeCnpj(text)).toBe(expected);
    expect(isValidCnpj(expected)).toBe(true);
  });

  it.each([
    ['dígito verificador errado', '11222333000182'],
    ['letra trocada', '12ABD34501DE35'],
    ['letra no dígito verificador', '12ABC34501DE3A'],
    ['algarismos todos iguais', '00000000000000'],
    ['tamanho errado', '1122233300018'],
  ])('recusa %s', (_name, cnpj) => {
    expect(isValidCnpj(cnpj)).toBe(false);
  });
});

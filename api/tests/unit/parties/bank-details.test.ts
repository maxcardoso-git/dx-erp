import { describe, expect, it } from 'vitest';
import { checkBankDetails, whyCannotPay, type PixKey } from '../../../src/modules/parties/domain/bank-details.js';

const CNPJ = '11222333000181';
const check = (chavePix: PixKey | null, papel: 'FORNECEDOR' | 'PJ' = 'FORNECEDOR') =>
  checkBankDetails({ conta: null, chavePix }, { documento: CNPJ, papeis: [papel] });

describe('dados bancários', () => {
  it.each<[PixKey, string]>([
    [{ tipo: 'CNPJ', chave: '11.222.333/0001-81' }, CNPJ],
    [{ tipo: 'CPF', chave: '529.982.247-25' }, '52998224725'],
    [{ tipo: 'EMAIL', chave: ' Pagamentos@Fornecedor.test ' }, 'pagamentos@fornecedor.test'],
    [{ tipo: 'TELEFONE', chave: '+55 (11) 90000-0000' }, '+5511900000000'],
    [{ tipo: 'ALEATORIA', chave: '123E4567-E89B-12D3-A456-426614174000' }, '123e4567-e89b-12d3-a456-426614174000'],
  ])('aceita a chave %o', (key, expected) => {
    expect(check(key).chavePix?.chave).toBe(expected);
  });

  it.each<[PixKey, 'FORNECEDOR' | 'PJ', string]>([
    [{ tipo: 'CPF', chave: '529.982.247-24' }, 'FORNECEDOR', 'CHAVE_PIX_INVALIDA'],
    [{ tipo: 'CPF', chave: '11111111111' }, 'FORNECEDOR', 'CHAVE_PIX_INVALIDA'],
    [{ tipo: 'EMAIL', chave: 'sem-arroba' }, 'FORNECEDOR', 'CHAVE_PIX_INVALIDA'],
    [{ tipo: 'TELEFONE', chave: '11900000000' }, 'FORNECEDOR', 'CHAVE_PIX_INVALIDA'],
    [{ tipo: 'CNPJ', chave: '99888777000161' }, 'FORNECEDOR', 'TITULARIDADE_DIVERGENTE'],
    [{ tipo: 'CPF', chave: '52998224725' }, 'PJ', 'TITULARIDADE_DIVERGENTE'],
  ])('recusa a chave %o de %s com %s', (key, papel, code) => {
    expect(() => check(key, papel)).toThrow(expect.objectContaining({ code }));
  });

  it('recusa quando não há conta nem chave', () => {
    expect(() => check(null)).toThrow(expect.objectContaining({ code: 'DADOS_BANCARIOS_VAZIOS' }));
  });
});

describe('quem pode receber', () => {
  const banco = {
    dados: { conta: null, chavePix: null },
    alteradoEm: new Date(),
    alteradoPor: 'a',
    confirmadoEm: new Date(),
    confirmadoPor: 'b',
  };

  it('só com dados confirmados e cadastro sem bloqueio', () => {
    expect(whyCannotPay({ status: 'ATIVO', banco })).toBeNull();
    expect(whyCannotPay({ status: 'ATIVO', banco: null })?.code).toBe('SEM_DADOS_BANCARIOS');
    expect(whyCannotPay({ status: 'ATIVO', banco: { ...banco, confirmadoPor: null } })?.code).toBe(
      'DADOS_BANCARIOS_NAO_CONFIRMADOS',
    );
    expect(whyCannotPay({ status: 'BLOQUEADO', banco })?.code).toBe('FAVORECIDO_BLOQUEADO');
  });
});

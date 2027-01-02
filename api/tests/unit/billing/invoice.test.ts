import { describe, expect, it } from 'vitest';
import {
  assertApportionment,
  assertConfirmable,
  assertIssuedBetween,
  assertReceivedBy,
  checkAgainstForecast,
} from '../../../src/modules/billing/domain/invoice.js';

const EMPRESA = '11222333000181';
const CLIENTE = '11444777000161';
const refusal = (code: string) => expect.objectContaining({ code });
const split = (...parts: string[]) =>
  parts.map((percentual, index) => ({ centroCustoId: `centro-${index}`, percentual }));

describe('conferência da nota emitida com o contrato', () => {
  it.each(['10000.00', '9999.99', '10000.01'])('R9.1: %s fica conferida contra 10000.00', (valor) => {
    expect(checkAgainstForecast(valor, '10000.00', []).status).toBe('CONFERIDA');
  });

  it.each([
    ['9999.98', '-0.02'],
    ['10000.02', '0.02'],
  ])('R9.2: %s fica divergente e mostra a diferença', (valor, diferenca) => {
    expect(checkAgainstForecast(valor, '10000.00', [])).toEqual({
      status: 'DIVERGENTE',
      esperado: '10000.00',
      diferenca,
    });
  });

  it('desconta do previsto as notas já confirmadas do mês', () => {
    expect(checkAgainstForecast('4000.00', '10000.00', ['6000.00']).status).toBe('CONFERIDA');
    expect(checkAgainstForecast('10000.00', '10000.00', ['10000.00'])).toEqual({
      status: 'DIVERGENTE',
      esperado: '0.00',
      diferenca: '10000.00',
    });
  });

  it('R9.2: a divergente só segue com motivo', () => {
    const different = checkAgainstForecast('9000.00', '10000.00', []);
    expect(() => assertConfirmable(different, null)).toThrow(refusal('DIVERGENCIA_SEM_MOTIVO'));
    expect(() => assertConfirmable(different, 'GLOSA')).not.toThrow();
    expect(() => assertConfirmable(checkAgainstForecast('1.00', '1.00', []), null)).not.toThrow();
  });
});

describe('de quem e para quem é a nota', () => {
  it('a emitida é da empresa para o cliente do contrato', () => {
    const between = { empresa: EMPRESA, cliente: CLIENTE };
    expect(() => assertIssuedBetween({ emitente: EMPRESA, tomador: CLIENTE }, between)).not.toThrow();
    expect(() => assertIssuedBetween({ emitente: CLIENTE, tomador: CLIENTE }, between)).toThrow(
      refusal('NOTA_DE_OUTRO_EMITENTE'),
    );
    expect(() => assertIssuedBetween({ emitente: EMPRESA, tomador: EMPRESA }, between)).toThrow(
      refusal('NOTA_DE_OUTRO_CLIENTE'),
    );
  });

  it('a recebida é para a empresa', () => {
    expect(() => assertReceivedBy({ tomador: EMPRESA }, EMPRESA)).not.toThrow();
    expect(() => assertReceivedBy({ tomador: CLIENTE }, EMPRESA)).toThrow(refusal('NOTA_DE_OUTRO_TOMADOR'));
  });
});

describe('rateio', () => {
  it.each([[['1']], [['0.5', '0.5']], [['0.333333', '0.333333', '0.333334']]])(
    'R10.3: %j soma 100%% e passa',
    (parts) => {
      expect(() => assertApportionment(split(...parts))).not.toThrow();
    },
  );

  it.each([[['0.5', '0.49']], [['0.5', '0.51']], [[]]])('R10.3: %j não soma 100%% e é recusado', (parts) => {
    expect(() => assertApportionment(split(...parts))).toThrow(refusal('RATEIO_INCOMPLETO'));
  });

  it('recusa parte negativa, mesmo somando 100%', () => {
    expect(() => assertApportionment(split('1.5', '-0.5'))).toThrow(refusal('RATEIO_INVALIDO'));
  });

  it('recusa o mesmo centro de custo duas vezes', () => {
    const half = { centroCustoId: 'centro', percentual: '0.5' };
    expect(() => assertApportionment([half, half])).toThrow(refusal('RATEIO_REPETIDO'));
  });
});

import { describe, expect, it } from 'vitest';
import {
  simulatedPaymentBank,
  unavailablePaymentBank,
} from '../../../src/modules/payables/adapters/outbound/payment-bank.js';
import {
  assertPayableDay,
  batchHash,
  matchResults,
  totalOf,
  type Batch,
  type CheckedItem,
  type PaymentResult,
} from '../../../src/modules/payables/domain/batch.js';

const refusal = (code: string) => expect.objectContaining({ code });

const item = (tituloId: string, changes: Partial<CheckedItem> = {}): CheckedItem => ({
  tituloId,
  parcela: 1,
  parceiroId: 'fornecedor',
  valor: '0.10',
  vencimento: '2026-02-10',
  documento: 'documento-ficticio',
  destino: { conta: { banco: '001', agencia: '1', numero: '2', tipo: 'CORRENTE' }, chavePix: null },
  ...changes,
});
const items = [item('a'), item('b', { valor: '0.20' })];

const batch: Batch = {
  id: 'lote',
  contaId: 'conta',
  dataPagamento: '2026-02-10',
  total: '0.30',
  status: 'ENVIADO',
  remessa: 1,
  criadoPor: 'pessoa',
  version: 1,
  itens: items.map(({ tituloId, parcela, parceiroId, valor }) => ({
    tituloId,
    parcela,
    parceiroId,
    valor,
    status: 'INCLUIDO',
    motivo: null,
  })),
};

const paid = (tituloId: string, valor: string): PaymentResult => ({
  tituloId,
  parcela: 1,
  valor,
  pago: true,
  data: '2026-02-10',
  motivo: null,
});

describe('resumo do que se aprova', () => {
  it('não depende da ordem das parcelas', () => {
    expect(batchHash(batch, items.toReversed())).toBe(batchHash(batch, items));
  });

  it.each<[string, Partial<CheckedItem>]>([
    ['valor', { valor: '0.11' }],
    ['vencimento', { vencimento: '2026-02-11' }],
    ['favorecido', { parceiroId: 'outro' }],
    ['conta', { destino: { conta: { banco: '001', agencia: '1', numero: '3', tipo: 'CORRENTE' }, chavePix: null } }],
    ['chave PIX', { destino: { conta: null, chavePix: { tipo: 'EMAIL', chave: 'a@fornecedor.test' } } }],
  ])('R11.3: muda quando muda: %s', (_name, changes) => {
    expect(batchHash(batch, [item('a', changes), item('b', { valor: '0.20' })])).not.toBe(batchHash(batch, items));
  });

  it('muda com a conta de origem e com o dia', () => {
    expect(batchHash({ ...batch, contaId: 'outra' }, items)).not.toBe(batchHash(batch, items));
    expect(batchHash({ ...batch, dataPagamento: '2026-02-11' }, items)).not.toBe(batchHash(batch, items));
  });
});

describe('retorno do banco', () => {
  it('completo e com os mesmos valores é aceito, em qualquer ordem', () => {
    const results = [paid('b', '0.20'), paid('a', '0.10')];
    expect(matchResults(batch, results)).toEqual([results[1], results[0]]);
  });

  it.each([
    ['falta uma parcela', [paid('a', '0.10')]],
    ['sobra uma parcela', [paid('a', '0.10'), paid('b', '0.20'), paid('c', '1.00')]],
    ['vem outra parcela', [paid('a', '0.10'), paid('c', '0.20')]],
    ['o valor é outro', [paid('a', '0.10'), paid('b', '0.21')]],
    ['uma parcela se repete', [paid('a', '0.10'), paid('a', '0.10')]],
  ])('é recusado inteiro quando %s', (_name, results) => {
    expect(() => matchResults(batch, results)).toThrow(refusal('RETORNO_DIVERGENTE'));
  });
});

describe('soma e dia do pagamento', () => {
  it('soma centavos sem erro', () => {
    expect(totalOf(items)).toBe('0.30');
  });

  it('o dia que vale é o de Brasília', () => {
    const night = new Date('2026-02-11T01:00:00Z');
    expect(() => assertPayableDay('2026-02-10', night)).not.toThrow();
    expect(() => assertPayableDay('2026-02-09', night)).toThrow(refusal('DATA_PAGAMENTO_PASSADA'));
  });
});

describe('banco simulado (R2.2)', () => {
  const remittance = {
    numero: 1,
    empresaId: 'empresa',
    dataPagamento: '2026-02-10',
    origem: { banco: '001', agencia: '1', numero: '1' },
    itens: [
      ...items,
      item('c', {
        destino: { conta: { banco: '001', agencia: '9999', numero: '1', tipo: 'CORRENTE' }, chavePix: null },
      }),
    ],
  };

  it('paga tudo, menos a agência de recusa, e repetir devolve o mesmo', async () => {
    const results = await simulatedPaymentBank.pay(remittance);
    expect(results.map(({ pago }) => pago)).toEqual([true, true, false]);
    expect(results[2]?.motivo).toBeTruthy();
    expect(await simulatedPaymentBank.pay(remittance)).toEqual(results);
  });

  it('em produção não há banco ligado', async () => {
    expect(unavailablePaymentBank.disponivel).toBe(false);
    await expect(unavailablePaymentBank.pay(remittance)).rejects.toThrow();
  });
});

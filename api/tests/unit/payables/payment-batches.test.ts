import { beforeEach, describe, expect, it } from 'vitest';
import { simulatedPaymentBank } from '../../../src/modules/payables/adapters/outbound/payment-bank.js';
import {
  applyBatchDecision,
  PaymentBatches,
  reopenBatch,
} from '../../../src/modules/payables/application/payment-batches.js';
import type { BatchRepository, PaymentBank } from '../../../src/modules/payables/application/ports/payables.js';
import type { Batch, PaymentResult, Remittance } from '../../../src/modules/payables/domain/batch.js';
import type { Principal } from '../../../src/shared/domain/access.js';
import { AppError } from '../../../src/shared/domain/errors.js';

const refusal = (code: string) => expect.objectContaining({ code });
const NOW = new Date('2026-02-01T12:00:00Z');
const PERMISSIONS = ['payables:lote:read', 'payables:lote:create', 'payables:lote:send'] as const;
const finance: Principal = {
  usuarioId: 'financeiro',
  empresaId: 'empresa',
  sessaoId: 'sessao',
  grants: PERMISSIONS.map((permissao) => ({ permissao, escopoTipo: 'EMPRESA', escopoIds: [] })),
};
const input = {
  contaId: 'conta',
  dataPagamento: '2026-02-10',
  itens: [
    { tituloId: 'a', parcela: 1 },
    { tituloId: 'b', parcela: 1 },
  ],
};

/** O banco de dados, sem transação: as travas e as chaves únicas são provadas nos testes de integração. */
class Memory {
  batch: Batch | undefined;
  remittance: Remittance | null = null;
  approvedHash: string | null = null;
  requestedHash: string | null = null;
  sendings = 0;
  paid: PaymentResult[] = [];
  actions: string[] = [];
  blocked = false;
  account = '123';
  open = ['a', 'b'];

  get current(): Batch {
    if (!this.batch) throw new Error('sem lote');
    return this.batch;
  }

  #update(changes: Partial<Batch>): void {
    this.batch = { ...this.current, ...changes, version: this.current.version + 1 };
  }

  readonly repo: BatchRepository = {
    create: async (batch) => {
      this.batch = batch;
    },
    list: async () => [this.current],
    find: async (id) => (this.batch?.id === id ? this.batch : null),
    updateStatus: async (_id, status) => this.#update({ status }),
    releaseItems: async () =>
      this.#update({ itens: this.current.itens.map((item) => ({ ...item, status: 'RETIRADO' })) }),
    markSent: async (_id, { remittance }) => {
      this.remittance = remittance;
      this.#update({ status: 'ENVIADO', remessa: remittance.numero });
    },
    findRemittance: async () => this.remittance,
    nextRemittanceNumber: async () => 1,
    scheduleSending: async () => {
      this.sendings += 1;
    },
    recordResult: async (_id, { tituloId, pago, motivo }) =>
      this.#update({
        itens: this.current.itens.map((item) =>
          item.tituloId === tituloId ? { ...item, status: pago ? 'PAGO' : 'RECUSADO', motivo } : item,
        ),
      }),
    lockOpenInstallments: async (refs) =>
      refs
        .filter(({ tituloId }) => this.open.includes(tituloId))
        .map((ref) => ({ ...ref, parceiroId: 'fornecedor', valor: '10.00', vencimento: '2026-02-10' })),
    settle: async (_id, paid) => {
      this.paid.push(...paid);
    },
    paymentTarget: async () => {
      if (this.blocked) throw new AppError('conflict', 'DADOS_BANCARIOS_NAO_CONFIRMADOS', 'Falta confirmar');
      const conta = { banco: '001', agencia: '1', numero: this.account, tipo: 'CORRENTE' };
      return { documento: 'documento-ficticio', destino: { conta, chavePix: null } };
    },
    originAccount: async () => ({ banco: '001', agencia: '1', numero: '1', ativa: true }),
    submitApproval: async (_batch, _author, hash) => {
      this.requestedHash = hash;
    },
    annulApproval: async () => {
      this.approvedHash = null;
    },
    isApproved: async (_id, hash) => this.approvedHash === hash,
    once: (_request, work) => work(),
    audit: async ({ action }) => {
      this.actions.push(action);
    },
  };
}

let memory: Memory;
let pay: PaymentBank['pay'];
let batches: PaymentBatches;

beforeEach(() => {
  memory = new Memory();
  pay = simulatedPaymentBank.pay;
  const bank: PaymentBank = { disponivel: true, pay: (remittance) => pay(remittance) };
  batches = new PaymentBatches({ run: (_context, work) => work(memory.repo) }, bank, () => NOW);
});

const assemble = (): Promise<Batch> => batches.assemble(finance, input, 'chave', {});
const send = (id: string): Promise<Batch> => batches.send(finance, id, 'chave', {});

async function approved(): Promise<string> {
  const { id } = await assemble();
  await batches.submit(finance, id, {});
  memory.approvedHash = memory.requestedHash;
  await applyBatchDecision(memory.repo, id, true);
  expect(memory.current.status).toBe('APROVADO');
  return id;
}

describe('montar e aprovar', () => {
  it('soma as parcelas e só aceita títulos em aberto (R11.1)', async () => {
    expect(await assemble()).toMatchObject({ total: '20.00', status: 'RASCUNHO' });
    memory.open = ['a'];
    await expect(assemble()).rejects.toThrow(refusal('TITULO_NAO_PAGAVEL'));
  });

  it('favorecido não confirmado barra ao montar, ao pedir aprovação e ao enviar (R12.2)', async () => {
    const blocked = refusal('DADOS_BANCARIOS_NAO_CONFIRMADOS');
    memory.blocked = true;
    await expect(assemble()).rejects.toThrow(blocked);
    memory.blocked = false;
    const { id } = await assemble();
    memory.blocked = true;
    await expect(batches.submit(finance, id, {})).rejects.toThrow(blocked);
    memory.blocked = false;
    const other = await approved();
    memory.blocked = true;
    await expect(send(other)).rejects.toThrow(blocked);
    expect(memory.sendings).toBe(0);
  });

  it('se o favorecido foi bloqueado durante a aprovação, o lote volta a rascunho (R12.2)', async () => {
    const { id } = await assemble();
    await batches.submit(finance, id, {});
    memory.approvedHash = memory.requestedHash;
    memory.blocked = true;
    await applyBatchDecision(memory.repo, id, true);
    expect(memory.current.status).toBe('RASCUNHO');
    expect(memory.approvedHash).toBeNull();
  });

  it('recusado, volta a rascunho', async () => {
    const { id } = await assemble();
    await batches.submit(finance, id, {});
    await applyBatchDecision(memory.repo, id, false);
    expect(memory.current.status).toBe('RASCUNHO');
  });
});

describe('enviar', () => {
  it('sem aprovação é recusado', async () => {
    const { id } = await assemble();
    await expect(send(id)).rejects.toThrow(refusal('LOTE_NAO_APROVADO'));
  });

  it('a conta mudou depois de aprovada: não envia e a aprovação cai (R11.3, R12.2)', async () => {
    const id = await approved();
    memory.account = '999';
    await expect(send(id)).rejects.toThrow(refusal('APROVACAO_INVALIDA'));
    expect(memory.current.status).toBe('RASCUNHO');
    expect(memory.sendings).toBe(0);
  });

  it('a segunda vez é recusada e só há uma remessa (R11.2)', async () => {
    const id = await approved();
    expect(await send(id)).toMatchObject({ status: 'ENVIADO', remessa: 1 });
    await expect(send(id)).rejects.toThrow(refusal('LOTE_NAO_APROVADO'));
    expect(memory.sendings).toBe(1);
  });

  it('sem banco ligado é recusado antes de mudar o lote', async () => {
    const id = await approved();
    const offline = new PaymentBatches(
      { run: (_context, work) => work(memory.repo) },
      { disponivel: false, pay },
      () => NOW,
    );
    await expect(offline.send(finance, id, 'chave', {})).rejects.toThrow(refusal('BANCO_INDISPONIVEL'));
    expect(memory.current.status).toBe('APROVADO');
  });

  it('depois de enviado, não é cancelado nem reaberto', async () => {
    const id = await approved();
    await send(id);
    await expect(batches.cancel(finance, id, {})).rejects.toThrow(refusal('LOTE_NAO_CANCELAVEL'));
    await reopenBatch(memory.repo, id, 'TITULO_ALTERADO');
    expect(memory.current.status).toBe('ENVIADO');
  });
});

describe('retorno do banco', () => {
  it('baixa os pagos, marca os recusados e não baixa de novo quando se repete (R11.1, R11.2)', async () => {
    const id = await approved();
    await send(id);
    pay = async (remittance) =>
      (await simulatedPaymentBank.pay(remittance)).map((result) =>
        result.tituloId === 'b' ? { ...result, pago: false, motivo: 'Conta encerrada' } : result,
      );
    await batches.deliver('empresa', id);
    expect(memory.current.status).toBe('COM_ERRO');
    expect(memory.current.itens).toMatchObject([{ status: 'PAGO' }, { status: 'RECUSADO', motivo: 'Conta encerrada' }]);
    expect(memory.paid.map(({ tituloId }) => tituloId)).toEqual(['a']);

    await batches.deliver('empresa', id);
    expect(memory.paid).toHaveLength(1);
    expect(memory.actions.at(-1)).toBe('LOTE_RETORNO_REPETIDO');
  });

  it('com valor diferente não baixa nada', async () => {
    const id = await approved();
    await send(id);
    pay = async (remittance) =>
      (await simulatedPaymentBank.pay(remittance)).map((result) => ({ ...result, valor: '9.99' }));
    await expect(batches.deliver('empresa', id)).rejects.toThrow(refusal('RETORNO_DIVERGENTE'));
    expect(memory.paid).toEqual([]);
    expect(memory.current.status).toBe('ENVIADO');
  });
});

import type { RequestOrigin } from '../../../shared/application/request-context.js';
import { authorizeCompanyWide, type Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import {
  assertPayableDay,
  batchHash,
  matchResults,
  refKey,
  totalOf,
  type Batch,
  type CheckedItem,
  type InstallmentRef,
  type PaymentResult,
} from '../domain/batch.js';
import type { BatchQuery, BatchRepository, BatchStore, OriginAccount, PaymentBank } from './ports/payables.js';

const APPROVAL_LOST = 'APROVACAO_INVALIDA';

export interface NewBatch {
  contaId: string;
  dataPagamento: string;
  itens: InstallmentRef[];
}

/** Confere, na transação atual, o que o lote paga e a quem. Chamar antes de travar o lote. */
async function checkItems(repo: BatchRepository, refs: InstallmentRef[]): Promise<CheckedItem[]> {
  const open = await repo.lockOpenInstallments(refs);
  const found = new Set(open.map(refKey));
  if (!refs.every((ref) => found.has(refKey(ref)))) {
    throw new AppError('conflict', 'TITULO_NAO_PAGAVEL', 'O lote só aceita títulos a pagar aprovados e em aberto');
  }
  const targets = new Map<string, Awaited<ReturnType<BatchRepository['paymentTarget']>>>();
  // Em ordem, para dois lotes com os mesmos favorecidos não se esperarem.
  for (const parceiroId of [...new Set(open.map((item) => item.parceiroId))].sort()) {
    targets.set(parceiroId, await repo.paymentTarget(parceiroId));
  }
  return open.map((item) => {
    const target = targets.get(item.parceiroId);
    if (!target) throw notFound();
    return { ...item, ...target };
  });
}

async function requireAccount(repo: BatchRepository, id: string): Promise<OriginAccount> {
  const account = await repo.originAccount(id);
  if (!account?.ativa) {
    throw new AppError('invalid', 'CONTA_ORIGEM_INVALIDA', 'Escolha uma conta bancária ativa da empresa');
  }
  return account;
}

async function lockBatch(repo: BatchRepository, id: string): Promise<Batch> {
  const batch = await repo.find(id, { lock: true });
  if (!batch) throw notFound();
  return batch;
}

/** A aprovação deixa de valer e o lote volta a rascunho. Não mexe no que já foi ao banco. */
export async function reopenBatch(repo: BatchRepository, id: string, motivo: string): Promise<void> {
  const batch = await repo.find(id, { lock: true });
  if (!batch || !['EM_APROVACAO', 'APROVADO'].includes(batch.status)) return;
  await repo.annulApproval(id);
  await repo.updateStatus(id, 'RASCUNHO');
  await repo.audit({ action: 'LOTE_APROVACAO_ANULADA', entity: 'lote_pagamento', entityId: id, after: { motivo } });
}

/** Leva a decisão ao lote. Repetir não muda nada: só o que está em aprovação recebe a decisão. */
export async function applyBatchDecision(repo: BatchRepository, id: string, approved: boolean): Promise<void> {
  const current = await repo.find(id);
  if (current?.status !== 'EM_APROVACAO') return;
  if (!approved) {
    if ((await lockBatch(repo, id)).status === 'EM_APROVACAO') await repo.updateStatus(id, 'RASCUNHO');
    return;
  }
  let items: CheckedItem[];
  try {
    items = await checkItems(repo, current.itens);
  } catch (error) {
    // A conta mudou ou o título saiu de aberto enquanto se aprovava: a aprovação não pode valer.
    if (!(error instanceof AppError)) throw error;
    await reopenBatch(repo, id, error.code);
    return;
  }
  if ((await lockBatch(repo, id)).status !== 'EM_APROVACAO') return;
  // A decisão é de outro envio ou de outro conteúdo: a deste ainda vai chegar.
  if (!(await repo.isApproved(id, batchHash(current, items)))) return;
  await repo.updateStatus(id, 'APROVADO');
}

/** Baixa o que o banco pagou e libera o que ele recusou. Retorno repetido não baixa de novo. */
export async function applyReturn(repo: BatchRepository, id: string, results: PaymentResult[]): Promise<void> {
  const sent = await repo.find(id);
  if (!sent) throw notFound();
  await repo.lockOpenInstallments(sent.itens);
  const batch = await lockBatch(repo, id);
  if (batch.status !== 'ENVIADO') {
    await repo.audit({ action: 'LOTE_RETORNO_REPETIDO', entity: 'lote_pagamento', entityId: id });
    return;
  }
  const matched = matchResults(batch, results);
  for (const result of matched) await repo.recordResult(id, result);
  const paid = matched.filter(({ pago }) => pago);
  await repo.settle(id, paid);
  const status = paid.length === matched.length ? 'PROCESSADO' : 'COM_ERRO';
  await repo.updateStatus(id, status);
  await repo.audit({
    action: 'LOTE_PROCESSADO',
    entity: 'lote_pagamento',
    entityId: id,
    before: { status: 'ENVIADO' },
    after: { status, pagos: paid.length, recusados: matched.length - paid.length, valorPago: totalOf(paid) },
  });
}

/** Lotes de pagamento: montar, aprovar, enviar e cancelar. */
export class PaymentBatches {
  readonly #store: BatchStore;
  readonly #bank: PaymentBank;
  readonly #now: () => Date;

  constructor(store: BatchStore, bank: PaymentBank, now: () => Date) {
    this.#store = store;
    this.#bank = bank;
    this.#now = now;
  }

  async list(principal: Principal, query: BatchQuery): Promise<Batch[]> {
    authorizeCompanyWide(principal, 'payables:lote:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.list(query));
  }

  async get(principal: Principal, id: string): Promise<Batch> {
    authorizeCompanyWide(principal, 'payables:lote:read');
    return this.#store.run({ empresaId: principal.empresaId }, async (repo) => {
      const batch = await repo.find(id);
      if (!batch) throw notFound();
      return batch;
    });
  }

  async assemble(principal: Principal, input: NewBatch, key: string, origin: RequestOrigin): Promise<Batch> {
    authorizeCompanyWide(principal, 'payables:lote:create');
    assertPayableDay(input.dataPagamento, this.#now());
    return this.#run(principal, origin, (repo) =>
      repo.once({ key, route: 'POST /lotes-pagamento', body: input }, async () => {
        await requireAccount(repo, input.contaId);
        const items = await checkItems(repo, input.itens);
        const batch: Batch = {
          id: newId(),
          contaId: input.contaId,
          dataPagamento: input.dataPagamento,
          total: totalOf(items),
          status: 'RASCUNHO',
          remessa: null,
          criadoPor: principal.usuarioId,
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
        await repo.create(batch, this.#now());
        await repo.audit({
          action: 'LOTE_MONTADO',
          entity: 'lote_pagamento',
          entityId: batch.id,
          after: { total: batch.total, parcelas: items.length, dataPagamento: batch.dataPagamento },
        });
        return batch;
      }),
    );
  }

  async submit(principal: Principal, id: string, origin: RequestOrigin): Promise<Batch> {
    authorizeCompanyWide(principal, 'payables:lote:create');
    return this.#run(principal, origin, async (repo) => {
      const { batch, items } = await this.#prepare(repo, id, 'RASCUNHO');
      await repo.updateStatus(id, 'EM_APROVACAO');
      await repo.submitApproval(batch, principal.usuarioId, batchHash(batch, items));
      await repo.audit({
        action: 'LOTE_ENVIADO_APROVACAO',
        entity: 'lote_pagamento',
        entityId: id,
        before: { status: 'RASCUNHO' },
        after: { status: 'EM_APROVACAO', total: batch.total },
      });
      return { ...batch, status: 'EM_APROVACAO', version: batch.version + 1 };
    });
  }

  /** Dá o número da remessa e agenda o envio. Dois pedidos ao mesmo tempo geram uma só remessa. */
  async send(principal: Principal, id: string, key: string, origin: RequestOrigin): Promise<Batch> {
    authorizeCompanyWide(principal, 'payables:lote:send');
    if (!this.#bank.disponivel) {
      throw new AppError('unavailable', 'BANCO_INDISPONIVEL', 'O envio ao banco ainda não está ligado');
    }
    try {
      return await this.#run(principal, origin, (repo) =>
        repo.once({ key, route: `POST /lotes-pagamento/${id}/enviar`, body: null }, () =>
          this.#send(repo, principal, id),
        ),
      );
    } catch (error) {
      // Em outra transação: a recusa desfez a primeira, e a aprovação tem de cair mesmo assim.
      if (error instanceof AppError && error.code === APPROVAL_LOST) {
        await this.#run(principal, origin, (repo) => reopenBatch(repo, id, APPROVAL_LOST));
      }
      throw error;
    }
  }

  async cancel(principal: Principal, id: string, origin: RequestOrigin): Promise<Batch> {
    authorizeCompanyWide(principal, 'payables:lote:create');
    return this.#run(principal, origin, async (repo) => {
      const batch = await lockBatch(repo, id);
      if (!['RASCUNHO', 'EM_APROVACAO', 'APROVADO'].includes(batch.status)) {
        throw new AppError('conflict', 'LOTE_NAO_CANCELAVEL', 'Um lote já enviado ao banco não pode ser cancelado');
      }
      if (batch.status !== 'RASCUNHO') await repo.annulApproval(id);
      await repo.releaseItems(id);
      await repo.updateStatus(id, 'CANCELADO');
      await repo.audit({
        action: 'LOTE_CANCELADO',
        entity: 'lote_pagamento',
        entityId: id,
        before: { status: batch.status },
        after: { status: 'CANCELADO' },
      });
      const itens = batch.itens.map((item) => ({ ...item, status: 'RETIRADO' as const }));
      return { ...batch, itens, status: 'CANCELADO', version: batch.version + 1 };
    });
  }

  /** Tarefa da fila: entrega a remessa guardada ao banco e aplica a resposta. */
  async deliver(empresaId: string, id: string): Promise<void> {
    const remittance = await this.#store.run({ empresaId }, (repo) => repo.findRemittance(id));
    if (!remittance) throw notFound();
    const results = await this.#bank.pay(remittance);
    await this.#store.run({ empresaId }, (repo) => applyReturn(repo, id, results));
  }

  async #send(repo: BatchRepository, principal: Principal, id: string): Promise<Batch> {
    const { batch, items, account } = await this.#prepare(repo, id, 'APROVADO');
    if (!(await repo.isApproved(id, batchHash(batch, items)))) {
      throw new AppError(
        'conflict',
        APPROVAL_LOST,
        'O lote mudou depois de aprovado. Envie-o outra vez para aprovação',
      );
    }
    const { dataPagamento } = batch;
    const numero = await repo.nextRemittanceNumber();
    const origem = { banco: account.banco, agencia: account.agencia, numero: account.numero };
    await repo.markSent(id, {
      remittance: { numero, empresaId: principal.empresaId, dataPagamento, origem, itens: items },
      enviadoPor: principal.usuarioId,
      enviadoEm: this.#now(),
    });
    await repo.scheduleSending(id);
    await repo.audit({
      action: 'LOTE_ENVIADO',
      entity: 'lote_pagamento',
      entityId: id,
      before: { status: 'APROVADO' },
      after: { status: 'ENVIADO', remessa: numero, total: batch.total },
    });
    return { ...batch, status: 'ENVIADO', remessa: numero, version: batch.version + 1 };
  }

  /** As mesmas conferências ao pedir aprovação e ao enviar. */
  async #prepare(
    repo: BatchRepository,
    id: string,
    expected: 'RASCUNHO' | 'APROVADO',
  ): Promise<{ batch: Batch; items: CheckedItem[]; account: OriginAccount }> {
    const found = await repo.find(id);
    if (!found) throw notFound();
    const assertStatus = ({ status }: Batch): void => {
      if (status === expected) return;
      throw expected === 'APROVADO'
        ? new AppError('conflict', 'LOTE_NAO_APROVADO', 'Só um lote aprovado e ainda não enviado vai ao banco')
        : new AppError('conflict', 'LOTE_NAO_RASCUNHO', 'Só um lote em rascunho vai para aprovação');
    };
    // Antes dos títulos, para dizer o motivo certo; depois da trava, porque pode ter mudado.
    assertStatus(found);
    assertPayableDay(found.dataPagamento, this.#now());
    const items = await checkItems(repo, found.itens);
    const batch = await lockBatch(repo, id);
    assertStatus(batch);
    return { batch, items, account: await requireAccount(repo, batch.contaId) };
  }

  #run<T>(principal: Principal, origin: RequestOrigin, work: (repo: BatchRepository) => Promise<T>): Promise<T> {
    return this.#store.run({ ...origin, empresaId: principal.empresaId, userId: principal.usuarioId }, work);
  }
}

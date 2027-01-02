import { createHash } from 'node:crypto';
import type { RequestOrigin } from '../../../shared/application/request-context.js';
import { authorizeCompanyWide, type Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import type { BillingRepository, BillingStore, Title, TitleQuery } from './ports/billing.js';

/** Resumo de tudo o que o aprovador aprova. Mudar qualquer um destes dados invalida a aprovação. */
export function contentHash(title: Title): string {
  const { id, natureza, notaId, parceiroId, contratoId, itemCustoId, planoContaId, competencia } = title;
  const { valorBruto, retencoes, valorLiquido, parcelas, rateios } = title;
  const content = [
    [id, natureza, notaId, parceiroId, contratoId, itemCustoId, planoContaId, competencia],
    [valorBruto, retencoes, valorLiquido],
    parcelas.map(({ numero, vencimento, valor }) => [numero, vencimento, valor]),
    rateios.map(({ centroCustoId, percentual }) => `${centroCustoId} ${percentual}`).sort(),
  ];
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

/** Leva a decisão ao título. Repetir não muda nada: só o que está em aprovação recebe a decisão. */
export async function applyTitleDecision(repo: BillingRepository, id: string, approved: boolean): Promise<void> {
  const title = await repo.findTitle(id, { lock: true });
  if (!title || title.status !== 'EM_APROVACAO') return;
  if (!approved) {
    await repo.updateTitleStatus(id, 'RECUSADO');
    return;
  }
  // A decisão é de outro envio ou de outro conteúdo: a deste ainda vai chegar.
  if (!(await repo.isApproved(id, contentHash(title)))) return;
  await repo.updateTitleStatus(id, 'ABERTO');
  if (title.contratoId) await repo.publishRealized(title.contratoId);
}

/** Contas a receber e a pagar que nasceram das notas. */
export class TitleLedger {
  readonly #store: BillingStore;

  constructor(store: BillingStore) {
    this.#store = store;
  }

  async list(principal: Principal, query: TitleQuery): Promise<Title[]> {
    authorizeCompanyWide(principal, 'billing:titulo:read');
    return this.#store.run({ empresaId: principal.empresaId }, (repo) => repo.listTitles(query));
  }

  async get(principal: Principal, id: string): Promise<Title> {
    authorizeCompanyWide(principal, 'billing:titulo:read');
    return this.#store.run({ empresaId: principal.empresaId }, async (repo) => {
      const title = await repo.findTitle(id);
      if (!title) throw notFound();
      return title;
    });
  }

  /** Envia outra vez para aprovação o título que foi recusado ou devolvido. */
  async resubmit(principal: Principal, id: string, origin: RequestOrigin): Promise<Title> {
    authorizeCompanyWide(principal, 'billing:nota:confirm');
    const { empresaId, usuarioId } = principal;
    return this.#store.run({ ...origin, empresaId, userId: usuarioId }, async (repo) => {
      const title = await repo.findTitle(id, { lock: true });
      if (!title) throw notFound();
      if (title.status !== 'RECUSADO') {
        throw new AppError('conflict', 'TITULO_NAO_RECUSADO', 'Só um título recusado volta para aprovação');
      }
      const invoice = await repo.findInvoice(title.notaId);
      if (!invoice) throw notFound();
      await repo.updateTitleStatus(id, 'EM_APROVACAO');
      await repo.submitApproval({ titulo: title, autorId: invoice.enviadoPor, conteudoHash: contentHash(title) });
      await repo.audit({ action: 'TITULO_REENVIADO', entity: 'titulo', entityId: id });
      return { ...title, status: 'EM_APROVACAO', version: title.version + 1 };
    });
  }
}

import type { RequestOrigin } from '../../../shared/application/request-context.js';
import { authorize, type Principal } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';
import { newId } from '../../../shared/domain/ids.js';
import {
  authorsOf,
  currentApprovers,
  deadline,
  decide,
  escalate,
  resolveRule,
  whyCannotDecide,
  type ApprovalRequest,
  type DecisionType,
  type DocumentRef,
} from '../domain/approval.js';
import type { ApprovalRepository, ApprovalStore, Submission } from './ports/approvals.js';

export interface PendingPage {
  limit: number;
  /** Id do último item da página anterior. */
  cursor?: string | undefined;
}

export interface DecisionCommand {
  decisao: DecisionType;
  motivo: string | null;
  version: number;
}

/** O que a auditoria guarda de cada mudança do pedido. */
const summary = (request: ApprovalRequest): Record<string, unknown> => ({
  tipoDocumento: request.tipoDocumento,
  documentoId: request.documentoId,
  valor: request.valor,
  nivelAtual: request.nivelAtual,
  status: request.status,
  decisoes: request.decisoes,
});

async function save(
  repo: ApprovalRepository,
  action: string,
  before: ApprovalRequest,
  after: ApprovalRequest,
): Promise<void> {
  await repo.updateRequest(after);
  await repo.audit({
    action,
    entity: 'solicitacao_aprovacao',
    entityId: after.id,
    before: summary(before),
    after: summary(after),
  });
}

export async function annulCurrent(repo: ApprovalRepository, document: DocumentRef): Promise<void> {
  const current = await repo.lockCurrent(document);
  if (current) await save(repo, 'APROVACAO_ANULADA', current, { ...current, status: 'ANULADA' });
}

export async function openRequest(
  repo: ApprovalRepository,
  submission: Submission,
  solicitanteId: string,
  now: Date,
): Promise<void> {
  const rule = resolveRule(await repo.listRules(), submission.tipoDocumento, submission.valor);
  await annulCurrent(repo, submission);
  const request: ApprovalRequest = {
    ...submission,
    coautorIds: submission.coautorIds ?? [],
    id: newId(),
    solicitanteId,
    niveis: rule.niveis,
    prazoHoras: rule.prazoHoras,
    nivelAtual: 1,
    status: 'PENDENTE',
    expiraEm: deadline(rule.prazoHoras, now),
    decisoes: [],
    version: 1,
  };
  await repo.createRequest(request);
  await repo.scheduleDeadline(request);
  await repo.audit({
    action: 'APROVACAO_SOLICITADA',
    entity: 'solicitacao_aprovacao',
    entityId: request.id,
    after: summary(request),
  });
}

export async function isDocumentApproved(
  repo: ApprovalRepository,
  document: DocumentRef,
  conteudoHash: string,
): Promise<boolean> {
  const current = await repo.lockCurrent(document);
  return current?.status === 'APROVADA' && current.conteudoHash === conteudoHash;
}

/** Quem é avisado do prazo vencido. Sem ninguém no nível, o Administrador fica sabendo. */
async function recipients(repo: ApprovalRepository, request: ApprovalRequest): Promise<string[]> {
  const involved = [...authorsOf(request), ...request.decisoes.map(({ usuarioId }) => usuarioId)];
  const members = await repo.membersOf(currentApprovers(request), request.contratoId);
  const able = members.filter((id) => !involved.includes(id));
  return able.length > 0 ? able : repo.membersOf(['ADMINISTRADOR'], null);
}

export class ApprovalRequests {
  readonly #store: ApprovalStore;
  readonly #now: () => Date;

  constructor(store: ApprovalStore, now: () => Date) {
    this.#store = store;
    this.#now = now;
  }

  /** As pendências da pessoa, de todos os módulos. */
  async listMine(principal: Principal, { limit, cursor }: PendingPage): Promise<ApprovalRequest[]> {
    authorize(principal, 'approvals:solicitacao:read');
    const { empresaId, usuarioId } = principal;
    return this.#store.run({ empresaId }, async (repo) => {
      const roles = await repo.rolesOf(usuarioId);
      const pending = await repo.listPending(cursor);
      return pending.filter((request) => !whyCannotDecide(request, usuarioId, roles)).slice(0, limit);
    });
  }

  async decide(
    principal: Principal,
    id: string,
    command: DecisionCommand,
    origin: RequestOrigin,
  ): Promise<ApprovalRequest> {
    authorize(principal, 'approvals:solicitacao:decide');
    const { empresaId, usuarioId } = principal;
    return this.#store.run({ ...origin, empresaId, userId: usuarioId }, async (repo) => {
      const before = await repo.lockRequest(id);
      if (!before) throw notFound();
      const after = decide(before, {
        usuarioId,
        roles: await repo.rolesOf(usuarioId),
        decisao: command.decisao,
        motivo: command.motivo,
        now: this.#now(),
      });
      // Depois da regra: quem não pode decidir não fica sabendo que o pedido mudou.
      if (before.version !== command.version) {
        throw new AppError('conflict', 'CONFLITO_VERSAO', 'O pedido mudou. Atualize a tela e confira de novo');
      }
      await save(repo, 'APROVACAO_DECIDIDA', before, after);
      if (after.status === 'PENDENTE') await repo.scheduleDeadline(after);
      else if (after.status === 'APROVADA') await repo.publish('DocumentoAprovado', after);
      else await repo.publish('DocumentoRecusado', after);
      return { ...after, version: before.version + 1 };
    });
  }

  /** Conferência agendada do prazo. Pode rodar mais de uma vez: só o prazo que ainda vale conta. */
  async checkDeadline(empresaId: string, id: string, expiraEm: string): Promise<void> {
    await this.#store.run({ empresaId }, async (repo) => {
      const before = await repo.lockRequest(id);
      if (before?.status !== 'PENDENTE' || before.expiraEm.toISOString() !== expiraEm) return;
      const after = escalate(before, this.#now());
      const action = after.nivelAtual > before.nivelAtual ? 'APROVACAO_SUBIU_NIVEL' : 'APROVACAO_PRAZO_VENCIDO';
      await save(repo, action, before, after);
      await repo.scheduleDeadline(after);
      for (const usuarioId of await recipients(repo, after)) await repo.notify(after, usuarioId);
    });
  }
}

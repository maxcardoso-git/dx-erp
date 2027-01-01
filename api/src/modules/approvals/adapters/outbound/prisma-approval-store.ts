import type { Prisma, PrismaClient } from '../../../../generated/prisma/client.js';
import type { TenantContext } from '../../../../shared/application/request-context.js';
import { AppError } from '../../../../shared/domain/errors.js';
import { newId } from '../../../../shared/domain/ids.js';
import { isUniqueViolation } from '../../../../shared/infrastructure/database-errors.js';
import { recordAudit, withTenant, type Transaction } from '../../../../shared/infrastructure/database.js';
import { enqueue } from '../../../../shared/infrastructure/queue.js';
import { annulCurrent, isDocumentApproved, openRequest } from '../../application/approval-requests.js';
import type {
  ApprovalGate,
  ApprovalRepository,
  ApprovalStore,
  ApproverDirectory,
} from '../../application/ports/approvals.js';
import type { ApprovalRequest, ApprovalRule, Decision, Level } from '../../domain/approval.js';

export const DEADLINE_JOB = 'approvals.conferir_prazo';
export const NOTICE_JOB = 'approvals.avisar_aprovador';

export interface DeadlinePayload {
  solicitacaoId: string;
  expiraEm: string;
}

export interface NoticePayload {
  solicitacaoId: string;
  usuarioId: string;
}

const toJson = (value: Level[] | Decision[]): Prisma.InputJsonValue =>
  value as unknown as Prisma.InputJsonValue;

const toRule = (row: Prisma.RegraAlcadaGetPayload<object>): ApprovalRule => ({
  id: row.id,
  tipoDocumento: row.tipoDocumento,
  faixaMin: row.faixaMin.toFixed(2),
  faixaMax: row.faixaMax?.toFixed(2) ?? null,
  niveis: row.niveis as unknown as Level[],
  prazoHoras: row.prazoHoras,
});

const toRequest = (row: Prisma.SolicitacaoAprovacaoGetPayload<object>): ApprovalRequest => ({
  id: row.id,
  tipoDocumento: row.tipoDocumento,
  documentoId: row.documentoId,
  contratoId: row.contratoId,
  valor: row.valor.toFixed(2),
  conteudoHash: row.conteudoHash,
  autorId: row.autorId,
  coautorIds: row.coautorIds,
  solicitanteId: row.solicitanteId,
  niveis: row.niveis as unknown as Level[],
  prazoHoras: row.prazoHoras,
  nivelAtual: row.nivelAtual,
  status: row.status,
  expiraEm: row.expiraEm,
  decisoes: row.decisoes as unknown as Decision[],
  version: row.version,
});

export async function insertRules(tx: Transaction, empresaId: string, rules: ApprovalRule[]): Promise<void> {
  await tx.regraAlcada.createMany({
    data: rules.map(({ niveis, ...rule }) => ({ ...rule, niveis: toJson(niveis), empresaId })),
  });
}

function createRepository(
  tx: Transaction,
  context: TenantContext,
  directory: ApproverDirectory<Transaction>,
): ApprovalRepository {
  const { empresaId } = context;
  return {
    async listRules() {
      const rows = await tx.regraAlcada.findMany({ orderBy: [{ tipoDocumento: 'asc' }, { faixaMin: 'asc' }] });
      return rows.map(toRule);
    },
    async findRule(id) {
      const row = await tx.regraAlcada.findUnique({ where: { id } });
      return row && toRule(row);
    },
    async lockRules() {
      const lock = `regra_alcada:${empresaId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
    },
    createRule: (rule) => insertRules(tx, empresaId, [rule]),
    async updateRule({ id, niveis, ...rule }) {
      await tx.regraAlcada.update({ where: { id }, data: { ...rule, niveis: toJson(niveis) } });
    },

    async listPending(after) {
      // O id segue a ordem de criação. A página continua mesmo se o último item já foi decidido.
      const rows = await tx.solicitacaoAprovacao.findMany({
        where: { status: 'PENDENTE', ...(after && { id: { gt: after } }) },
        orderBy: { id: 'asc' },
      });
      return rows.map(toRequest);
    },
    async lockRequest(id) {
      await tx.$queryRaw`SELECT 1 FROM solicitacao_aprovacao WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.solicitacaoAprovacao.findUnique({ where: { id } });
      return row && toRequest(row);
    },
    async lockCurrent({ tipoDocumento, documentoId }) {
      const [current] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM solicitacao_aprovacao
         WHERE tipo_documento = ${tipoDocumento}::"TipoDocumento" AND documento_id = ${documentoId}::uuid
           AND status IN ('PENDENTE', 'APROVADA')
           FOR UPDATE`;
      if (!current) return null;
      return toRequest(await tx.solicitacaoAprovacao.findUniqueOrThrow({ where: { id: current.id } }));
    },
    async createRequest({ niveis, decisoes, ...request }) {
      try {
        await tx.solicitacaoAprovacao.create({
          data: { ...request, niveis: toJson(niveis), decisoes: toJson(decisoes), empresaId },
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw new AppError('conflict', 'APROVACAO_EM_ANDAMENTO', 'Este documento acabou de ser enviado para aprovação');
      }
    },
    async updateRequest({ id, nivelAtual, status, expiraEm, decisoes }) {
      await tx.solicitacaoAprovacao.update({
        where: { id },
        data: { nivelAtual, status, expiraEm, decisoes: toJson(decisoes), version: { increment: 1 } },
      });
    },

    rolesOf: (usuarioId) => directory.rolesOf(tx, usuarioId),
    membersOf: (perfis, contratoId) => directory.membersOf(tx, perfis, contratoId),

    async scheduleDeadline({ id, expiraEm }) {
      const payload = { solicitacaoId: id, expiraEm: expiraEm.toISOString() } satisfies DeadlinePayload;
      await enqueue(tx, { empresaId, type: DEADLINE_JOB, payload, runAt: expiraEm });
    },
    async notify({ id }, usuarioId) {
      const payload = { solicitacaoId: id, usuarioId } satisfies NoticePayload;
      await enqueue(tx, { empresaId, type: NOTICE_JOB, payload });
    },
    async publish(type, { id, tipoDocumento, documentoId, status, conteudoHash }) {
      await tx.outboxEvent.create({
        data: {
          id: newId(),
          empresaId,
          type,
          aggregateId: documentoId,
          payload: { solicitacaoId: id, tipoDocumento, documentoId, status, conteudoHash },
          occurredAt: new Date(),
        },
      });
    },
    audit: (entry) => recordAudit(tx, context, entry),
  };
}

export function createApprovalStore(
  prisma: PrismaClient,
  directory: ApproverDirectory<Transaction>,
): ApprovalStore {
  return {
    run: (context, work) =>
      withTenant(prisma, context, (tx) => work(createRepository(tx, context, directory))),
  };
}

export function createApprovalGate(
  directory: ApproverDirectory<Transaction>,
  now: () => Date,
): ApprovalGate<Transaction> {
  return {
    submit: (tx, context, submission) =>
      openRequest(createRepository(tx, context, directory), submission, context.userId, now()),
    annul: (tx, context, document) => annulCurrent(createRepository(tx, context, directory), document),
    isApproved: (tx, context, document, conteudoHash) =>
      isDocumentApproved(createRepository(tx, context, directory), document, conteudoHash),
  };
}

import type { AuditEntry, TenantContext } from '../../../../shared/application/request-context.js';
import type { SystemProfile } from '../../../../shared/domain/access.js';
import type { ApprovalRequest, ApprovalRule, DocumentRef, Role } from '../../domain/approval.js';

/** Tudo dentro de uma transação, só com os dados da empresa do contexto. */
export interface ApprovalRepository {
  listRules(): Promise<ApprovalRule[]>;
  findRule(id: string): Promise<ApprovalRule | null>;
  /** Faz esperar quem também muda alçadas da empresa, até o fim da transação. */
  lockRules(): Promise<void>;
  createRule(rule: ApprovalRule): Promise<void>;
  updateRule(rule: ApprovalRule): Promise<void>;

  /** Os pedidos pendentes da empresa, do mais antigo ao mais novo. */
  listPending(after?: string): Promise<ApprovalRequest[]>;
  /** Trava o pedido até o fim da transação. */
  lockRequest(id: string): Promise<ApprovalRequest | null>;
  /** O pedido pendente ou aprovado do documento, travado até o fim da transação. */
  lockCurrent(document: DocumentRef): Promise<ApprovalRequest | null>;
  createRequest(request: ApprovalRequest): Promise<void>;
  /** Grava e soma um à versão. */
  updateRequest(request: ApprovalRequest): Promise<void>;

  rolesOf(usuarioId: string): Promise<Role[]>;
  /** Pessoas ativas com um dos perfis, na empresa toda ou no contrato. */
  membersOf(perfis: SystemProfile[], contratoId: string | null): Promise<string[]>;

  /** Agenda a conferência do prazo atual do pedido. */
  scheduleDeadline(request: ApprovalRequest): Promise<void>;
  /** Põe na fila um e-mail para a pessoa. */
  notify(request: ApprovalRequest, usuarioId: string): Promise<void>;
  publish(type: 'DocumentoAprovado' | 'DocumentoRecusado', request: ApprovalRequest): Promise<void>;
  audit(entry: AuditEntry): Promise<void>;
}

export interface ApprovalStore {
  run<T>(context: TenantContext, work: (repo: ApprovalRepository) => Promise<T>): Promise<T>;
}

/** O que `approvals` precisa saber das pessoas. Quem responde é o módulo de identidade. */
export interface ApproverDirectory<Tx> {
  rolesOf(tx: Tx, usuarioId: string): Promise<Role[]>;
  membersOf(tx: Tx, perfis: SystemProfile[], contratoId: string | null): Promise<string[]>;
  /** `null` quando a pessoa não existe ou não está ativa. */
  emailOf(tx: Tx, usuarioId: string): Promise<string | null>;
}

export interface Submission extends DocumentRef {
  /** Dinheiro em texto decimal. Define a alçada. */
  valor: string;
  /** Resumo SHA-256, em hexadecimal, de tudo o que o aprovador está aprovando. */
  conteudoHash: string;
  contratoId: string | null;
  autorId: string;
  /** Quem mais alterou o documento. */
  coautorIds?: string[];
}

/**
 * Para os módulos donos dos documentos, sempre na transação que muda o documento.
 * Quem usa o documento aprovado confere `isApproved` com o resumo do conteúdo do momento.
 */
export interface ApprovalGate<Tx> {
  /** Abre o pedido e anula o anterior do mesmo documento. `userId` do contexto é quem envia. */
  submit(tx: Tx, context: TenantContext & { userId: string }, submission: Submission): Promise<void>;
  /** O conteúdo mudou: o pedido pendente ou aprovado deixa de valer. */
  annul(tx: Tx, context: TenantContext, document: DocumentRef): Promise<void>;
  isApproved(tx: Tx, context: TenantContext, document: DocumentRef, conteudoHash: string): Promise<boolean>;
}

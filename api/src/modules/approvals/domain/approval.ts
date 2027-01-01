import { Decimal } from 'decimal.js';
import { systemProfilePermissions, type ScopeType, type SystemProfile } from '../../../shared/domain/access.js';
import { AppError, notFound } from '../../../shared/domain/errors.js';

export const DOCUMENT_TYPES = ['CONTRATO', 'ADITIVO', 'PREVISAO', 'TITULO', 'LOTE_PAGAMENTO', 'COMPRA'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DECISIONS = ['APROVAR', 'RECUSAR', 'DEVOLVER'] as const;
export type DecisionType = (typeof DECISIONS)[number];

export type RequestStatus = 'PENDENTE' | 'APROVADA' | 'RECUSADA' | 'DEVOLVIDA' | 'ANULADA';

/** Basta uma pessoa de um destes perfis. Para exigir duas, a regra usa dois níveis. */
export interface Level {
  aprovadores: SystemProfile[];
}

/** Os dois valores da faixa estão incluídos. Sem máximo, vale para qualquer valor acima. */
export interface ApprovalRule {
  id: string;
  tipoDocumento: DocumentType;
  faixaMin: string;
  faixaMax: string | null;
  niveis: Level[];
  prazoHoras: number;
}

export interface Decision {
  usuarioId: string;
  nivel: number;
  decisao: DecisionType;
  motivo: string | null;
  em: string;
}

export interface DocumentRef {
  tipoDocumento: DocumentType;
  documentoId: string;
}

/** Guarda os níveis e o prazo da regra: mudar a regra não afrouxa um pedido já aberto. */
export interface ApprovalRequest extends DocumentRef {
  id: string;
  contratoId: string | null;
  valor: string;
  /** Resumo do que foi enviado para aprovação. */
  conteudoHash: string;
  /** Quem criou o documento. Pode não ser quem o enviou, e nenhum dos dois decide. */
  autorId: string;
  /** Quem mais alterou o documento antes do envio. Também não decide. */
  coautorIds: string[];
  solicitanteId: string;
  niveis: Level[];
  prazoHoras: number;
  nivelAtual: number;
  status: RequestStatus;
  expiraEm: Date;
  decisoes: Decision[];
  version: number;
}

/** Um perfil da pessoa e onde ele vale. */
export interface Role {
  perfil: SystemProfile;
  escopoTipo: ScopeType;
  escopoIds: string[];
}

const HOUR_MS = 60 * 60 * 1000;

export function deadline(prazoHoras: number, now: Date): Date {
  return new Date(now.getTime() + prazoHoras * HOUR_MS);
}

function overlaps(a: ApprovalRule, b: ApprovalRule): boolean {
  const startsBeforeEnd = (x: ApprovalRule, y: ApprovalRule): boolean =>
    y.faixaMax === null || new Decimal(x.faixaMin).lte(y.faixaMax);
  return a.tipoDocumento === b.tipoDocumento && startsBeforeEnd(a, b) && startsBeforeEnd(b, a);
}

export function assertValidRule(rule: ApprovalRule, existing: ApprovalRule[]): void {
  if (rule.faixaMax !== null && new Decimal(rule.faixaMax).lt(rule.faixaMin)) {
    throw new AppError('invalid', 'FAIXA_INVALIDA', 'O valor máximo não pode ser menor que o mínimo');
  }
  const cannotDecide = rule.niveis
    .flatMap((level) => level.aprovadores)
    .some((profile) => !systemProfilePermissions(profile).includes('approvals:solicitacao:decide'));
  if (cannotDecide) {
    throw new AppError('invalid', 'APROVADOR_INVALIDO', 'Um dos perfis escolhidos não pode decidir aprovações');
  }
  if (existing.some((other) => other.id !== rule.id && overlaps(rule, other))) {
    throw new AppError(
      'conflict',
      'FAIXA_SOBREPOSTA',
      'Já existe uma alçada deste documento para parte destes valores',
    );
  }
}

/** Sem regra para o valor o pedido é recusado: nada fica aprovado por falta de configuração. */
export function resolveRule(rules: ApprovalRule[], tipoDocumento: DocumentType, valor: string): ApprovalRule {
  const amount = new Decimal(valor);
  const found = rules.find(
    (rule) =>
      rule.tipoDocumento === tipoDocumento &&
      amount.gte(rule.faixaMin) &&
      (rule.faixaMax === null || amount.lte(rule.faixaMax)),
  );
  if (!found) {
    throw new AppError(
      'invalid',
      'ALCADA_NAO_CONFIGURADA',
      'Não há alçada para este documento e valor. Peça ao Administrador para cadastrá-la',
    );
  }
  return found;
}

export function currentApprovers(request: ApprovalRequest): SystemProfile[] {
  return request.niveis[request.nivelAtual - 1]?.aprovadores ?? [];
}

export function roleCovers(role: Role, contratoId: string | null): boolean {
  if (role.escopoTipo === 'EMPRESA') return true;
  return role.escopoTipo === 'CONTRATO' && contratoId !== null && role.escopoIds.includes(contratoId);
}

export function authorsOf({ autorId, coautorIds, solicitanteId }: ApprovalRequest): string[] {
  return [autorId, ...coautorIds, solicitanteId];
}

/** A única regra de quem pode decidir: vale para a decisão e para a lista de pendências. */
export function whyCannotDecide(request: ApprovalRequest, usuarioId: string, roles: Role[]): AppError | null {
  if (authorsOf(request).includes(usuarioId)) {
    return new AppError(
      'forbidden',
      'AUTOR_NAO_APROVA',
      'Quem criou, alterou ou enviou o documento não pode decidir sobre ele',
    );
  }
  const approvers = currentApprovers(request);
  if (!roles.some((role) => approvers.includes(role.perfil) && roleCovers(role, request.contratoId))) {
    return notFound();
  }
  if (request.status !== 'PENDENTE') {
    return new AppError('conflict', 'APROVACAO_ENCERRADA', 'Este pedido já foi decidido ou anulado');
  }
  if (request.decisoes.some((decision) => decision.usuarioId === usuarioId)) {
    return new AppError('forbidden', 'JA_DECIDIU', 'Você já aprovou outro nível deste pedido. Falta outra pessoa');
  }
  return null;
}

export interface DecisionInput {
  usuarioId: string;
  roles: Role[];
  decisao: DecisionType;
  motivo: string | null;
  now: Date;
}

export function decide(request: ApprovalRequest, input: DecisionInput): ApprovalRequest {
  const { usuarioId, roles, decisao, motivo, now } = input;
  const refusal = whyCannotDecide(request, usuarioId, roles);
  if (refusal) throw refusal;
  if (decisao !== 'APROVAR' && !motivo) {
    throw new AppError('invalid', 'MOTIVO_OBRIGATORIO', 'Informe o motivo para recusar ou devolver');
  }
  const decided: ApprovalRequest = {
    ...request,
    decisoes: [...request.decisoes, { usuarioId, nivel: request.nivelAtual, decisao, motivo, em: now.toISOString() }],
  };
  if (decisao === 'RECUSAR') return { ...decided, status: 'RECUSADA' };
  if (decisao === 'DEVOLVER') return { ...decided, status: 'DEVOLVIDA' };
  if (request.nivelAtual >= request.niveis.length) return { ...decided, status: 'APROVADA' };
  return { ...decided, nivelAtual: request.nivelAtual + 1, expiraEm: deadline(request.prazoHoras, now) };
}

/** Prazo vencido: sobe de nível. No último, fica nele com um novo prazo, e quem aprova é avisado. */
export function escalate(request: ApprovalRequest, now: Date): ApprovalRequest {
  return {
    ...request,
    nivelAtual: Math.min(request.nivelAtual + 1, request.niveis.length),
    expiraEm: deadline(request.prazoHoras, now),
  };
}

import { AppError } from '../../../shared/domain/errors.js';

export const CONTRACT_TYPES = ['PROJETO', 'ALOCACAO', 'SAAS'] as const;
export const CONTRACT_STATUSES = [
  'RASCUNHO',
  'EM_APROVACAO',
  'ATIVO',
  'SUSPENSO',
  'ENCERRADO',
  'CANCELADO',
] as const;
export const APPROVABLE_STATUSES = ['RASCUNHO', 'EM_APROVACAO', 'APROVADO', 'RECUSADO'] as const;

export type ContractStatus = (typeof CONTRACT_STATUSES)[number];
export type ApprovableStatus = (typeof APPROVABLE_STATUSES)[number];

export interface ContractDates {
  assinatura: string;
  inicioVigencia: string;
  inicioFaturamento: string;
  fimVigencia: string;
}

/** O que a pessoa pede. O estado muda sozinho só por aprovação. */
export const TRANSITIONS = {
  submeter: { from: ['RASCUNHO'], to: 'EM_APROVACAO' },
  suspender: { from: ['ATIVO'], to: 'SUSPENSO' },
  reativar: { from: ['SUSPENSO'], to: 'ATIVO' },
  encerrar: { from: ['ATIVO'], to: 'ENCERRADO' },
  cancelar: { from: ['ATIVO', 'SUSPENSO'], to: 'CANCELADO' },
} as const satisfies Record<string, { from: ContractStatus[]; to: ContractStatus }>;
export type Transition = keyof typeof TRANSITIONS;

/** Limite técnico: cada mês vira linhas no banco. */
export const MAX_YEARS = 20;

const yearOf = (day: string): number => new Date(day).getUTCFullYear();

export function assertDates(dates: ContractDates): void {
  const { assinatura, inicioVigencia, inicioFaturamento, fimVigencia } = dates;
  if (yearOf(fimVigencia) - yearOf(inicioVigencia) > MAX_YEARS) {
    throw new AppError('invalid', 'VIGENCIA_LONGA', `A vigência vai até ${MAX_YEARS} anos. Confira as datas`);
  }
  if (
    assinatura > inicioVigencia ||
    inicioVigencia > inicioFaturamento ||
    inicioFaturamento > fimVigencia
  ) {
    throw new AppError(
      'invalid',
      'DATAS_FORA_DE_ORDEM',
      'As datas seguem a ordem: assinatura, início da vigência, início do faturamento e fim da vigência',
    );
  }
}

export function assertDraft(status: ContractStatus): void {
  if (status === 'RASCUNHO') return;
  throw new AppError(
    'conflict',
    'CONTRATO_NAO_EDITAVEL',
    status === 'EM_APROVACAO'
      ? 'O contrato está em aprovação e não pode ser alterado'
      : 'O contrato já foi aprovado: mude-o por um aditivo',
  );
}

export function nextStatus(current: ContractStatus, transition: Transition): ContractStatus {
  const { from, to } = TRANSITIONS[transition];
  if (!(from as readonly ContractStatus[]).includes(current)) {
    throw new AppError('conflict', 'ESTADO_INVALIDO', `Não é possível ${transition} um contrato neste estado`);
  }
  return to;
}

export function assertCanForecast(status: ContractStatus): void {
  if (status === 'ATIVO') return;
  throw new AppError('conflict', 'ESTADO_INVALIDO', 'Só contrato ativo tem a previsão revisada');
}

export function assertCanAmend(status: ContractStatus): void {
  if (status === 'ATIVO' || status === 'SUSPENSO') return;
  throw new AppError('conflict', 'ESTADO_INVALIDO', 'Só contrato ativo ou suspenso recebe aditivo');
}

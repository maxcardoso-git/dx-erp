import { AppError } from '../../../shared/domain/errors.js';
import { normalizeCnpj } from './cnpj.js';
import { isValidCpf } from './cpf.js';
import type { Partner } from './partner.js';

export const ACCOUNT_TYPES = ['CORRENTE', 'POUPANCA', 'PAGAMENTO'] as const;
export const PIX_KEY_TYPES = ['CNPJ', 'CPF', 'EMAIL', 'TELEFONE', 'ALEATORIA'] as const;

export interface BankAccount {
  /** Código de três algarismos do banco. */
  banco: string;
  agencia: string;
  numero: string;
  tipo: (typeof ACCOUNT_TYPES)[number];
}

export interface PixKey {
  tipo: (typeof PIX_KEY_TYPES)[number];
  chave: string;
}

export interface BankDetails {
  conta: BankAccount | null;
  chavePix: PixKey | null;
}

/** Os dados e quem respondeu por eles. Enquanto ninguém confirma, não se paga. */
export interface BankRecord {
  dados: BankDetails;
  alteradoEm: Date;
  alteradoPor: string;
  confirmadoEm: Date | null;
  confirmadoPor: string | null;
}

export interface Payee extends Pick<Partner, 'id' | 'papeis' | 'documento' | 'razaoSocial' | 'status' | 'version'> {
  banco: BankRecord | null;
}

const PIX_FORMATS: Record<PixKey['tipo'], (key: string) => boolean> = {
  CNPJ: () => true,
  CPF: isValidCpf,
  EMAIL: (key) => key.length <= 77 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key),
  TELEFONE: (key) => /^\+55\d{10,11}$/.test(key),
  ALEATORIA: (key) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key),
};

function normalizePixKey({ tipo, chave }: PixKey): PixKey {
  if (tipo === 'CNPJ') return { tipo, chave: normalizeCnpj(chave) };
  if (tipo === 'CPF') return { tipo, chave: chave.replaceAll(/[\s.-]/g, '') };
  if (tipo === 'TELEFONE') return { tipo, chave: chave.replaceAll(/[\s()-]/g, '') };
  return { tipo, chave: chave.trim().toLowerCase() };
}

/** A titularidade é conferida até onde a chave deixa: a de CNPJ tem de ser a do próprio favorecido. */
export function checkBankDetails(
  { conta, chavePix }: BankDetails,
  { documento, papeis }: Pick<Partner, 'documento' | 'papeis'>,
): BankDetails {
  if (!conta && !chavePix) {
    throw new AppError('invalid', 'DADOS_BANCARIOS_VAZIOS', 'Informe a conta bancária ou a chave PIX');
  }
  if (!chavePix) return { conta, chavePix };

  const key = normalizePixKey(chavePix);
  if (!PIX_FORMATS[key.tipo](key.chave)) {
    throw new AppError('invalid', 'CHAVE_PIX_INVALIDA', 'Chave PIX inválida para o tipo escolhido');
  }
  const ofSomeoneElse =
    (key.tipo === 'CNPJ' && key.chave !== documento) || (key.tipo === 'CPF' && papeis.includes('PJ'));
  if (ofSomeoneElse) {
    throw new AppError(
      'invalid',
      'TITULARIDADE_DIVERGENTE',
      'A chave PIX tem de ser do mesmo CNPJ do cadastro',
    );
  }
  return { conta, chavePix: key };
}

/** O que vai para a auditoria: diz o que mudou sem guardar o número. */
export function maskBankDetails({ conta, chavePix }: BankDetails): Record<string, unknown> {
  return {
    conta: conta && { banco: conta.banco, agencia: conta.agencia, final: conta.numero.slice(-2) },
    chavePix: chavePix && { tipo: chavePix.tipo },
  };
}

export function whyCannotPay({ status, banco }: Pick<Payee, 'status' | 'banco'>): AppError | null {
  if (status === 'BLOQUEADO') {
    return new AppError('conflict', 'FAVORECIDO_BLOQUEADO', 'O cadastro deste favorecido está bloqueado');
  }
  if (!banco) {
    return new AppError('conflict', 'SEM_DADOS_BANCARIOS', 'Este favorecido não tem dados bancários');
  }
  if (!banco.confirmadoPor) {
    return new AppError(
      'conflict',
      'DADOS_BANCARIOS_NAO_CONFIRMADOS',
      'Os dados bancários deste favorecido mudaram. Outra pessoa precisa confirmá-los antes do pagamento',
    );
  }
  return null;
}

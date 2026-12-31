import { AppError } from '../../../shared/domain/errors.js';

export type PartnerRole = 'CLIENTE' | 'FORNECEDOR' | 'PJ';

export const TAX_REGIMES = [
  'SIMPLES_NACIONAL',
  'LUCRO_PRESUMIDO',
  'LUCRO_REAL',
  'MEI',
  'NAO_SE_APLICA',
] as const;
export const PAYMENT_METHODS = ['BOLETO', 'PIX', 'TRANSFERENCIA', 'CARTAO'] as const;
export const PARTNER_STATUSES = ['ATIVO', 'INATIVO', 'BLOQUEADO'] as const;

/** O que a pessoa preenche e pode mudar depois. */
export interface PartnerData {
  razaoSocial: string;
  nomeFantasia: string | null;
  inscricaoMunicipal: string | null;
  regimeTributario: (typeof TAX_REGIMES)[number] | null;
  emailCobranca: string | null;
  condicaoPgtoDias: number | null;
  formaPagamento: (typeof PAYMENT_METHODS)[number] | null;
}

export interface Partner extends PartnerData {
  id: string;
  papeis: PartnerRole[];
  documento: string;
  status: (typeof PARTNER_STATUSES)[number];
  version: number;
}

/** 04 dominio, seção 2.1: o que cada papel exige. Vale ao criar e ao mudar. */
export function assertComplete({ papeis, ...data }: Partner): void {
  if (
    papeis.includes('CLIENTE') &&
    (data.emailCobranca === null || data.condicaoPgtoDias === null || data.formaPagamento === null)
  ) {
    throw new AppError(
      'invalid',
      'CLIENTE_INCOMPLETO',
      'Informe o e-mail de cobrança, o prazo e a forma de pagamento do cliente',
    );
  }
  if (papeis.includes('PJ') && data.regimeTributario === null) {
    throw new AppError('invalid', 'PJ_INCOMPLETO', 'Informe o regime tributário do prestador PJ');
  }
}

import type { Account, TaxRate } from '../../api/catalog';
import type { BankDetails, Partner } from '../../api/partners';

// Texto que a pessoa lê no lugar de cada código da API.

export const PARTNER_STATUS: Record<Partner['status'], string> = {
  ATIVO: 'Ativo',
  INATIVO: 'Inativo',
  BLOQUEADO: 'Bloqueado',
};

export const PARTNER_ROLES: Record<Partner['papeis'][number], string> = {
  CLIENTE: 'Cliente',
  FORNECEDOR: 'Fornecedor',
  PJ: 'Prestador PJ',
};

export const TAX_REGIMES: Record<NonNullable<Partner['regime_tributario']>, string> = {
  SIMPLES_NACIONAL: 'Simples Nacional',
  LUCRO_PRESUMIDO: 'Lucro presumido',
  LUCRO_REAL: 'Lucro real',
  MEI: 'MEI',
  NAO_SE_APLICA: 'Não se aplica',
};

export const PAYMENT_METHODS: Record<NonNullable<Partner['forma_pagamento']>, string> = {
  BOLETO: 'Boleto',
  PIX: 'PIX',
  TRANSFERENCIA: 'Transferência',
  CARTAO: 'Cartão',
};

export const BANK_ACCOUNT_TYPES: Record<NonNullable<BankDetails['conta']>['tipo'], string> = {
  CORRENTE: 'Conta corrente',
  POUPANCA: 'Poupança',
  PAGAMENTO: 'Conta de pagamento',
};

export const PIX_KEY_TYPES: Record<NonNullable<BankDetails['chave_pix']>['tipo'], string> = {
  CNPJ: 'CNPJ',
  EMAIL: 'E-mail',
  TELEFONE: 'Telefone',
  ALEATORIA: 'Chave aleatória',
};

export const ACCOUNT_TYPES: Record<Account['tipo'], string> = {
  ANALITICA: 'Analítica: recebe lançamentos',
  SINTETICA: 'Sintética: agrupa outras contas',
};

export const RESULT_LINES: Record<Account['linha_dre'], string> = {
  RECEITA_BRUTA: 'Receita bruta',
  DEDUCOES: 'Deduções',
  CUSTO_DIRETO: 'Custo direto',
  DESPESA_GA: 'Despesas gerais e administrativas',
  DESPESA_COMERCIAL: 'Despesas comerciais',
  PESSOAL_NAO_ALOCADO: 'Pessoal não alocado',
  DEPRECIACAO: 'Depreciação',
  RESULTADO_FINANCEIRO: 'Resultado financeiro',
  IRPJ_CSLL: 'IRPJ e CSLL',
  NAO_DRE: 'Fora do resultado',
};

export const TAXES: Record<TaxRate['tributo'], string> = {
  ISS: 'ISS',
  PIS: 'PIS',
  COFINS: 'COFINS',
  CSLL: 'CSLL',
  IRPJ: 'IRPJ',
  CBS: 'CBS',
  IBS: 'IBS',
  IRRF_RETIDO: 'IRRF retido',
  PCC_RETIDO: 'PIS, COFINS e CSLL retidos',
  INSS_RETIDO: 'INSS retido',
  DAS: 'DAS',
};

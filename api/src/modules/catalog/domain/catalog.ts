export const ACCOUNT_TYPES = ['SINTETICA', 'ANALITICA'] as const;

export const RESULT_LINES = [
  'RECEITA_BRUTA',
  'DEDUCOES',
  'CUSTO_DIRETO',
  'DESPESA_GA',
  'DESPESA_COMERCIAL',
  'PESSOAL_NAO_ALOCADO',
  'DEPRECIACAO',
  'RESULTADO_FINANCEIRO',
  'IRPJ_CSLL',
  'NAO_DRE',
] as const;

export const TAXES = [
  'ISS',
  'PIS',
  'COFINS',
  'CSLL',
  'IRPJ',
  'CBS',
  'IBS',
  'IRRF_RETIDO',
  'PCC_RETIDO',
  'INSS_RETIDO',
  'DAS',
] as const;

/** Conta do plano de contas. Só a analítica recebe lançamento, e só a sintética tem contas abaixo. */
export interface Account {
  id: string;
  codigo: string;
  nome: string;
  paiId: string | null;
  tipo: (typeof ACCOUNT_TYPES)[number];
  linhaDre: (typeof RESULT_LINES)[number];
  exigeContrato: boolean;
  ativa: boolean;
}

export interface CostCenter {
  id: string;
  codigo: string;
  nome: string;
  ativo: boolean;
}

/** Datas como AAAA-MM-DD, com os dois dias incluídos. Sem fim, vale até alguém encerrar. */
export interface TaxRate {
  id: string;
  tributo: (typeof TAXES)[number];
  /** Fração em texto decimal: 5% é 0.05. */
  aliquota: string;
  vigenciaInicio: string;
  vigenciaFim: string | null;
  municipioIbge: string | null;
  servicoCodigo: string | null;
}

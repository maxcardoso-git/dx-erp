/** Tipos de registro que a auditoria guarda, e que servem de filtro. */
export const ENTITIES: Record<string, string> = {
  aditivo: 'Aditivo de contrato',
  arquivo: 'Arquivo',
  centro_custo: 'Centro de custo',
  contrato: 'Contrato',
  empresa: 'Empresa',
  parametro_fiscal: 'Alíquota',
  parceiro: 'Cliente, fornecedor ou PJ',
  perfil: 'Perfil de acesso',
  plano_conta: 'Plano de contas',
  previsao: 'Previsão do contrato',
  regra_alcada: 'Regra de aprovação',
  solicitacao_aprovacao: 'Aprovação',
  usuario: 'Usuário',
};

const WORDS: Record<string, string> = {
  ALCADA: 'regra de aprovação',
  ALIQUOTA: 'alíquota',
  APROVACAO: 'aprovação',
  BANCARIOS: 'bancários',
  CODIGO: 'código',
  CUSTO: 'de custo',
  NIVEL: 'de nível',
  PREVISAO: 'previsão',
  RECUPERACAO: 'de recuperação',
  SESSAO: 'sessão',
  SESSOES: 'sessões',
  USUARIO: 'usuário',
};

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** "DADOS_BANCARIOS_ALTERADOS" vira "Dados bancários alterados". */
export const actionLabel = (action: string): string =>
  capitalize(
    action
      .split('_')
      .map((word) => WORDS[word] ?? word.toLowerCase())
      .join(' '),
  );

const FIELDS: Record<string, string> = {
  aliquota: 'alíquota',
  chavePix: 'chave PIX',
  codigo: 'código',
  condicaoPgtoDias: 'prazo de pagamento, em dias',
  decisoes: 'decisões',
  documentoId: 'identificador do documento',
  emailCobranca: 'e-mail de cobrança',
  inscricaoMunicipal: 'inscrição municipal',
  niveis: 'níveis',
  nivelAtual: 'nível atual',
  prazoHoras: 'prazo, em horas',
  razaoSocial: 'razão social',
  regimeTributario: 'regime tributário',
  status: 'situação',
  version: 'versão',
  vigenciaFim: 'vale até',
  vigenciaInicio: 'vale desde',
};

/** Campo sem nome próprio na lista aparece com as palavras separadas: "gestorId" vira "Gestor id". */
export const fieldLabel = (field: string): string =>
  capitalize(FIELDS[field] ?? field.replaceAll(/([A-Z])/g, ' $1').toLowerCase());

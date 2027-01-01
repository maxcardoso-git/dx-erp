import type { ApprovalRequest, ApprovalRule } from '../../api/approvals';

export const DOCUMENT_TYPES: Record<ApprovalRequest['tipo_documento'], string> = {
  CONTRATO: 'Contrato',
  ADITIVO: 'Aditivo de contrato',
  PREVISAO: 'Previsão do contrato',
  TITULO: 'Título a pagar',
  LOTE_PAGAMENTO: 'Lote de pagamento',
  COMPRA: 'Compra',
};

export const PROFILES: Record<ApprovalRule['niveis'][number]['aprovadores'][number], string> = {
  ADMINISTRADOR: 'Administrador',
  FINANCEIRO: 'Financeiro',
  AUDITOR: 'Auditor',
  GESTOR_CONTRATO: 'Gestor de contrato',
  COMERCIAL: 'Comercial',
  COMPRAS: 'Compras',
  PRESTADOR_PJ: 'Prestador PJ',
};

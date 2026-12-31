import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { SYSTEM_PROFILES, type SystemProfile } from '../../../../shared/domain/access.js';
import { pageOf } from '../../../../shared/infrastructure/http-schemas.js';
import type { ApprovalRuleInput } from '../../application/approval-rules.js';
import {
  DECISIONS,
  DOCUMENT_TYPES,
  type ApprovalRequest,
  type ApprovalRule,
} from '../../domain/approval.js';

/** Valor padrão do modelo de dados (05 modelo de dados, RegraAlcada). */
const DEFAULT_HOURS = 48;

const dinheiro = z
  .string()
  .regex(/^\d{1,13}(?:\.\d{1,2})?$/, 'Informe um valor com até 2 casas, como 12500.00');

const nivel = z.object({
  aprovadores: z
    .array(z.enum(Object.keys(SYSTEM_PROFILES) as SystemProfile[]))
    .min(1)
    .describe('Perfis que podem decidir neste nível. Basta uma pessoa'),
});

export const ruleBody = z.strictObject({
  tipo_documento: z.enum(DOCUMENT_TYPES),
  faixa_min: dinheiro,
  faixa_max: dinheiro.nullable().optional().describe('Último valor da faixa. Sem ele, não há limite'),
  niveis: z.array(nivel).min(1).max(5),
  prazo_horas: z.number().int().min(1).max(720).optional().describe('Prazo de cada nível. Padrão: 48'),
});

const toCents = (value: string): string => new Decimal(value).toFixed(2);

export function toRuleInput(body: z.infer<typeof ruleBody>): ApprovalRuleInput {
  return {
    tipoDocumento: body.tipo_documento,
    faixaMin: toCents(body.faixa_min),
    faixaMax: body.faixa_max ? toCents(body.faixa_max) : null,
    niveis: body.niveis,
    prazoHoras: body.prazo_horas ?? DEFAULT_HOURS,
  };
}

export const ruleResponse = z.object({
  id: z.uuid(),
  tipo_documento: z.enum(DOCUMENT_TYPES),
  faixa_min: z.string(),
  faixa_max: z.string().nullable(),
  niveis: z.array(nivel),
  prazo_horas: z.number().int(),
});

export const ruleList = z.object({ items: z.array(ruleResponse) });

export function toRuleResponse(rule: ApprovalRule): z.infer<typeof ruleResponse> {
  return {
    id: rule.id,
    tipo_documento: rule.tipoDocumento,
    faixa_min: rule.faixaMin,
    faixa_max: rule.faixaMax,
    niveis: rule.niveis,
    prazo_horas: rule.prazoHoras,
  };
}

export const decisionBody = z.strictObject({
  decisao: z.enum(DECISIONS),
  motivo: z.string().trim().min(3).max(500).nullable().optional().describe('Obrigatório para recusar ou devolver'),
  version: z.number().int().min(1).describe('A versão do pedido que a pessoa conferiu'),
});

export const requestResponse = z.object({
  id: z.uuid(),
  tipo_documento: z.enum(DOCUMENT_TYPES),
  documento_id: z.uuid(),
  contrato_id: z.uuid().nullable(),
  valor: z.string(),
  autor_id: z.uuid(),
  solicitante_id: z.uuid(),
  nivel_atual: z.number().int(),
  total_niveis: z.number().int(),
  status: z.enum(['PENDENTE', 'APROVADA', 'RECUSADA', 'DEVOLVIDA', 'ANULADA']),
  expira_em: z.iso.datetime(),
  version: z.number().int(),
});

export const requestPage = pageOf(requestResponse);

export function toRequestResponse(request: ApprovalRequest): z.infer<typeof requestResponse> {
  return {
    id: request.id,
    tipo_documento: request.tipoDocumento,
    documento_id: request.documentoId,
    contrato_id: request.contratoId,
    valor: request.valor,
    autor_id: request.autorId,
    solicitante_id: request.solicitanteId,
    nivel_atual: request.nivelAtual,
    total_niveis: request.niveis.length,
    status: request.status,
    expira_em: request.expiraEm.toISOString(),
    version: request.version,
  };
}

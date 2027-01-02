import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { onlyDefined, pageOf, pageQuery } from '../../../../shared/infrastructure/http-schemas.js';
import type {
  ContractChange,
  ContractDetail,
  NewAmendment,
  NewContract,
} from '../../application/contract-registry.js';
import type { NewCostItem } from '../../application/cost-registry.js';
import type { Amendment, Contract, ContractData, Schedule } from '../../application/ports/contracts.js';
import { APPROVABLE_STATUSES, CONTRACT_STATUSES, CONTRACT_TYPES } from '../../domain/contract.js';
import { COST_TYPES } from '../../domain/cost-plan.js';
import { CONDITION_TYPES, monthlyTotals, type Condition } from '../../domain/revenue-schedule.js';

const PAYMENT_METHODS = ['BOLETO', 'PIX', 'TRANSFERENCIA', 'CARTAO'] as const;

const texto = z.string().trim().min(1).max(200);
const dia = z.iso.date().refine((day) => day >= '1900-01-01', 'Data anterior a 1900');
export const competencia = z
  .string()
  .regex(/^(?:19|[2-9]\d)\d{2}-(?:0[1-9]|1[0-2])$/, 'Informe o ano e o mês, como 2026-01');
const dinheiro = z
  .string()
  .regex(/^(?=.*[1-9])\d{1,13}(?:\.\d{1,2})?$/, 'Informe um valor maior que zero, com até 2 casas, como 12500.00');
const fracao = z
  .string()
  .regex(/^(?=.*[1-9])(?:0(?:\.\d{1,6})?|1(?:\.0{1,6})?)$/, 'Informe uma fração de 0 a 1, como 0.05 para 5%');
export const valorOuZero = z
  .string()
  .regex(/^\d{1,13}(?:\.\d{1,2})?$/, 'Informe um valor com até 2 casas, como 12500.00');
export const version = z.number().int().min(1).describe('A versão que a pessoa estava vendo');

const condicaoBody = z.strictObject({
  tipo: z.enum(CONDITION_TYPES),
  valor: dinheiro.nullable().optional().describe('Valor de cada mês'),
  percentual: fracao
    .nullable()
    .optional()
    .describe('Parte do valor total, dividida pelos meses. No reajuste, o índice sobre as mensalidades'),
  competencia_inicio: competencia,
  competencia_fim: competencia,
  observacao: z.string().trim().min(1).max(500).nullable().optional(),
});
const condicoes = z.array(condicaoBody).min(1).max(50);

export const custos = z
  .array(
    z.strictObject({
      id: z.uuid().optional().describe('O item que já existe no contrato. Sem ele, o item é novo'),
      tipo: z.enum(COST_TYPES),
      descricao: texto,
      meses: z.array(z.strictObject({ competencia, valor: valorOuZero })).min(1).max(600),
    }),
  )
  .min(1)
  .max(100);

export const contractQuery = z.strictObject({
  ...pageQuery.shape,
  status: z.enum(CONTRACT_STATUSES).optional(),
  cliente_id: z.uuid().optional(),
});

export const contractBody = z.strictObject({
  cliente_id: z.uuid(),
  nome: texto,
  tipo: z.enum(CONTRACT_TYPES),
  centro_custo_id: z.uuid(),
  gestor_id: z.uuid(),
  assinatura: dia,
  inicio_vigencia: dia,
  inicio_faturamento: dia,
  fim_vigencia: dia,
  valor_total: dinheiro,
  condicao_pgto_dias: z.number().int().min(0).max(365),
  forma_pagamento: z.enum(PAYMENT_METHODS),
  margem_minima: fracao
    .nullable()
    .optional()
    .describe('Parte da receita líquida. Abaixo dela, a margem gera alerta. Sem ela, só a margem negativa'),
  condicoes,
});
export const changeBody = z.strictObject({ ...contractBody.partial().shape, version });
export const submitBody = z.strictObject({ version });
export const statusBody = z.strictObject({ version, motivo: z.string().trim().min(1).max(500) });
export const amendmentBody = z.strictObject({
  version,
  descricao: z.string().trim().min(1).max(500),
  vigente_desde: dia,
  valor_total: dinheiro.describe('O novo valor total do contrato, e não a diferença'),
  fim_vigencia: dia,
  condicoes: condicoes.describe('Todas as condições do contrato com o aditivo, incluindo as que não mudam'),
  custos: custos
    .optional()
    .describe('Todos os custos do contrato com o aditivo. Sem eles, os custos seguem como estão'),
});

export const toCents = (value: string): string => new Decimal(value).toFixed(2);

const toMinimum = (value: string | null): string | null => value && new Decimal(value).toString();

export const toCosts = (items: z.infer<typeof custos>): NewCostItem[] =>
  items.map((item) => ({
    ...item,
    meses: item.meses.map((month) => ({ ...month, valor: toCents(month.valor) })),
  }));

const toConditions = (items: z.infer<typeof condicoes>): Condition[] =>
  items.map((item) => ({
    tipo: item.tipo,
    valor: item.valor ? toCents(item.valor) : null,
    percentual: item.percentual ? new Decimal(item.percentual).toString() : null,
    competenciaInicio: item.competencia_inicio,
    competenciaFim: item.competencia_fim,
    observacao: item.observacao ?? null,
  }));

export function toNewContract(body: z.infer<typeof contractBody>): NewContract {
  return {
    data: {
      clienteId: body.cliente_id,
      nome: body.nome,
      tipo: body.tipo,
      centroCustoId: body.centro_custo_id,
      gestorId: body.gestor_id,
      assinatura: body.assinatura,
      inicioVigencia: body.inicio_vigencia,
      inicioFaturamento: body.inicio_faturamento,
      fimVigencia: body.fim_vigencia,
      valorTotal: toCents(body.valor_total),
      condicaoPgtoDias: body.condicao_pgto_dias,
      formaPagamento: body.forma_pagamento,
      margemMinima: toMinimum(body.margem_minima ?? null),
    },
    condicoes: toConditions(body.condicoes),
  };
}

export function toContractChange(body: z.infer<typeof changeBody>): ContractChange {
  return {
    version: body.version,
    condicoes: body.condicoes && toConditions(body.condicoes),
    data: onlyDefined({
      clienteId: body.cliente_id,
      nome: body.nome,
      tipo: body.tipo,
      centroCustoId: body.centro_custo_id,
      gestorId: body.gestor_id,
      assinatura: body.assinatura,
      inicioVigencia: body.inicio_vigencia,
      inicioFaturamento: body.inicio_faturamento,
      fimVigencia: body.fim_vigencia,
      valorTotal: body.valor_total && toCents(body.valor_total),
      condicaoPgtoDias: body.condicao_pgto_dias,
      formaPagamento: body.forma_pagamento,
      margemMinima: body.margem_minima === undefined ? undefined : toMinimum(body.margem_minima),
    } satisfies { [K in keyof ContractData]: unknown }) as Partial<ContractData>,
  };
}

export function toNewAmendment(body: z.infer<typeof amendmentBody>): NewAmendment {
  return {
    version: body.version,
    descricao: body.descricao,
    vigenteDesde: body.vigente_desde,
    valorTotal: toCents(body.valor_total),
    fimVigencia: body.fim_vigencia,
    condicoes: toConditions(body.condicoes),
    custos: body.custos && toCosts(body.custos),
  };
}

const condicaoResponse = z.object({
  tipo: z.enum(CONDITION_TYPES),
  valor: z.string().nullable(),
  percentual: z.string().nullable(),
  competencia_inicio: z.string(),
  competencia_fim: z.string(),
  observacao: z.string().nullable(),
});

export const contractResponse = z.object({
  id: z.uuid(),
  numero: z.string(),
  cliente_id: z.uuid(),
  nome: z.string(),
  tipo: z.enum(CONTRACT_TYPES),
  centro_custo_id: z.uuid(),
  gestor_id: z.uuid(),
  assinatura: z.string(),
  inicio_vigencia: z.string(),
  inicio_faturamento: z.string(),
  fim_vigencia: z.string(),
  valor_total: z.string(),
  condicao_pgto_dias: z.number().int(),
  forma_pagamento: z.enum(PAYMENT_METHODS),
  margem_minima: z.string().nullable(),
  status: z.enum(CONTRACT_STATUSES),
  version: z.number().int(),
});
export const contractPage = pageOf(contractResponse);
export const contractDetailResponse = contractResponse.extend({ condicoes: z.array(condicaoResponse) });

export const amendmentResponse = z.object({
  id: z.uuid(),
  numero: z.number().int(),
  descricao: z.string(),
  vigente_desde: z.string(),
  status: z.enum(APPROVABLE_STATUSES),
});
export const amendmentList = z.object({ items: z.array(amendmentResponse) });

const scheduleResponse = z.object({
  id: z.uuid(),
  versao: z.number().int(),
  tipo: z.enum(['BASELINE', 'FORECAST']),
  aditivo_id: z.uuid().nullable(),
  competencia_referencia: z.string(),
  valor_total: z.string(),
  fim_vigencia: z.string(),
  status: z.enum(APPROVABLE_STATUSES),
  aprovado_em: z.iso.datetime().nullable(),
  condicoes: z.array(condicaoResponse),
  meses: z.array(z.object({ competencia: z.string(), valor: z.string() })).describe('Receita prevista de cada mês'),
});
export const scheduleList = z.object({ items: z.array(scheduleResponse) });

const toConditionResponse = (condition: Condition): z.infer<typeof condicaoResponse> => ({
  tipo: condition.tipo,
  valor: condition.valor,
  percentual: condition.percentual,
  competencia_inicio: condition.competenciaInicio,
  competencia_fim: condition.competenciaFim,
  observacao: condition.observacao,
});

export function toContractResponse(contract: Contract): z.infer<typeof contractResponse> {
  return {
    id: contract.id,
    numero: contract.numero,
    cliente_id: contract.clienteId,
    nome: contract.nome,
    tipo: contract.tipo,
    centro_custo_id: contract.centroCustoId,
    gestor_id: contract.gestorId,
    assinatura: contract.assinatura,
    inicio_vigencia: contract.inicioVigencia,
    inicio_faturamento: contract.inicioFaturamento,
    fim_vigencia: contract.fimVigencia,
    valor_total: contract.valorTotal,
    condicao_pgto_dias: contract.condicaoPgtoDias,
    forma_pagamento: contract.formaPagamento,
    margem_minima: contract.margemMinima,
    status: contract.status,
    version: contract.version,
  };
}

export const toDetailResponse = (detail: ContractDetail): z.infer<typeof contractDetailResponse> => ({
  ...toContractResponse(detail.contract),
  condicoes: detail.condicoes.map(toConditionResponse),
});

export const toAmendmentResponse = (amendment: Amendment): z.infer<typeof amendmentResponse> => ({
  id: amendment.id,
  numero: amendment.numero,
  descricao: amendment.descricao,
  vigente_desde: amendment.vigenteDesde,
  status: amendment.status,
});

export const toScheduleResponse = (schedule: Schedule): z.infer<typeof scheduleResponse> => ({
  id: schedule.id,
  versao: schedule.versao,
  tipo: schedule.tipo,
  aditivo_id: schedule.aditivoId,
  competencia_referencia: schedule.competenciaReferencia,
  valor_total: schedule.valorTotal,
  fim_vigencia: schedule.fimVigencia,
  status: schedule.status,
  aprovado_em: schedule.aprovadoEm?.toISOString() ?? null,
  condicoes: schedule.condicoes.map(toConditionResponse),
  meses: monthlyTotals(schedule.linhas),
});

import { z } from 'zod';
import type { ContractMargin } from '../../application/cost-registry.js';
import type { Contract, CostPlan, MarginRow } from '../../application/ports/contracts.js';
import { APPROVABLE_STATUSES } from '../../domain/contract.js';
import { COST_TYPES } from '../../domain/cost-plan.js';
import {
  figuresOf,
  isBelowMinimum,
  withAccumulated,
  type MarginFigures,
  type MarginScenario,
} from '../../domain/margin.js';
import { custos, version } from './schemas.js';

export const costsBody = z.strictObject({
  version,
  itens: custos.describe('O plano inteiro: o item que não vier sai do rascunho'),
});

const planResponse = z.object({
  id: z.uuid(),
  versao: z.number().int(),
  tipo: z.enum(['BASELINE', 'FORECAST']),
  aditivo_id: z.uuid().nullable(),
  competencia_referencia: z.string(),
  status: z.enum(APPROVABLE_STATUSES),
  aprovado_em: z.iso.datetime().nullable(),
  itens: z.array(
    z.object({
      id: z.uuid(),
      tipo: z.enum(COST_TYPES),
      descricao: z.string(),
      meses: z.array(z.object({ competencia: z.string(), valor: z.string() })),
    }),
  ),
});
export const costsResponse = z.object({
  version: z.number().int().describe('A versão do contrato, para a próxima mudança'),
  items: z.array(planResponse).describe('As versões do plano, da original à mais nova'),
});

export const figures = z.object({
  receita_bruta: z.string(),
  impostos: z.string(),
  receita_liquida: z.string(),
  custos: z.string(),
  margem: z.string(),
  margem_percentual: z.string().nullable().describe('Parte da receita líquida. Sem receita, não há'),
});
const scenario = z.object({
  total: figures,
  meses: z.array(z.object({ competencia: z.string(), mes: figures, acumulado: figures })),
});
export const marginResponse = z.object({
  contrato_id: z.uuid(),
  margem_minima: z.string().nullable(),
  abaixo_do_minimo: z
    .boolean()
    .describe('A margem total atual está abaixo do mínimo do contrato ou, sem mínimo, é negativa'),
  original: scenario,
  atual: scenario,
  realizado: scenario.describe('Sem meses enquanto não houver títulos'),
});

export const toCostsResponse = (found: {
  contract: Contract;
  plans: CostPlan[];
}): z.infer<typeof costsResponse> => ({
  version: found.contract.version,
  items: found.plans.map((plan) => ({
    id: plan.id,
    versao: plan.versao,
    tipo: plan.tipo,
    aditivo_id: plan.aditivoId,
    competencia_referencia: plan.competenciaReferencia,
    status: plan.status,
    aprovado_em: plan.aprovadoEm?.toISOString() ?? null,
    itens: plan.itens,
  })),
});

export const toFigures = (value: MarginFigures): z.infer<typeof figures> => ({
  receita_bruta: value.receitaBruta,
  impostos: value.impostos,
  receita_liquida: value.receitaLiquida,
  custos: value.custos,
  margem: value.margem,
  margem_percentual: value.margemPercentual,
});

function toScenario(rows: MarginRow[], wanted: MarginScenario): z.infer<typeof scenario> {
  const months = rows.filter(({ cenario }) => cenario === wanted);
  return {
    total: toFigures(figuresOf(months)),
    meses: withAccumulated(months).map(({ competencia, mes, acumulado }) => ({
      competencia,
      mes: toFigures(mes),
      acumulado: toFigures(acumulado),
    })),
  };
}

export function toMarginResponse({ contract, rows }: ContractMargin): z.infer<typeof marginResponse> {
  const current = figuresOf(rows.filter(({ cenario }) => cenario === 'ATUAL'));
  return {
    contrato_id: contract.id,
    margem_minima: contract.margemMinima,
    abaixo_do_minimo: isBelowMinimum(current, contract.margemMinima),
    original: toScenario(rows, 'ORIGINAL'),
    atual: toScenario(rows, 'ATUAL'),
    realizado: toScenario(rows, 'REALIZADO'),
  };
}

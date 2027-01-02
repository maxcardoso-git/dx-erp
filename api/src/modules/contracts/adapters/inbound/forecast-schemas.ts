import { z } from 'zod';
import type { ForecastOverview, ForecastRevision } from '../../application/forecast-registry.js';
import type { Forecast } from '../../application/ports/contracts.js';
import { APPROVABLE_STATUSES } from '../../domain/contract.js';
import { figuresOf } from '../../domain/margin.js';
import { figures, toFigures } from './cost-schemas.js';
import { competencia, toCents, valorOuZero, version } from './schemas.js';

export const forecastBody = z.strictObject({
  version,
  ajustes: z
    .array(
      z.strictObject({
        item_id: z.uuid().nullable().optional().describe('O item de custo ajustado. Sem ele, o ajuste é na receita'),
        competencia,
        valor: valorOuZero.describe('O novo valor do mês, e não a diferença'),
        // Pode faltar aqui para a recusa dizer de qual mês é o motivo que falta.
        motivo: z.string().trim().max(500).nullable().optional(),
      }),
    )
    .max(1000)
    .describe('Só os meses que mudam. Vazio confirma a previsão atual'),
});

const forecast = z.object({
  id: z.uuid(),
  competencia_referencia: z.string(),
  status: z.enum(APPROVABLE_STATUSES),
  margem_anterior: z.string().nullable().describe('Parte da receita líquida. Sem receita, não há'),
  margem_nova: z.string().nullable(),
  variacao_pontos: z.string().describe('Quanto a margem final muda, em pontos percentuais. Define a alçada'),
  ajustes: z.array(
    z.object({
      item_id: z.uuid().nullable(),
      competencia: z.string(),
      valor: z.string(),
      motivo: z.string(),
    }),
  ),
  criado_por: z.uuid(),
  criado_em: z.iso.datetime(),
  aprovado_em: z.iso.datetime().nullable(),
});
export const forecastResponse = forecast;
export const overviewResponse = z.object({
  version: z.number().int().describe('A versão do contrato, para a próxima revisão'),
  meses: z
    .array(
      z.object({
        competencia: z.string(),
        fechado: z.boolean().describe('Mês fechado mostra o realizado e não aceita ajuste'),
        valores: figures,
      }),
    )
    .describe('A previsão que vale hoje'),
  revisoes: z.array(forecast).describe('Da mais antiga à mais nova'),
});

export const toRevision = ({ version, ajustes }: z.infer<typeof forecastBody>): ForecastRevision => ({
  version,
  ajustes: ajustes.map(({ item_id, competencia, valor, motivo }) => ({
    itemId: item_id ?? null,
    competencia,
    valor: toCents(valor),
    motivo: motivo ?? null,
  })),
});

export const toForecastResponse = (found: Forecast): z.infer<typeof forecastResponse> => ({
  id: found.id,
  competencia_referencia: found.competenciaReferencia,
  status: found.status,
  margem_anterior: found.margemAnterior,
  margem_nova: found.margemNova,
  variacao_pontos: found.variacaoPontos,
  ajustes: found.ajustes.map(({ itemId, competencia, valor, motivo }) => ({
    item_id: itemId,
    competencia,
    valor,
    motivo,
  })),
  criado_por: found.criadoPor,
  criado_em: found.criadoEm.toISOString(),
  aprovado_em: found.aprovadoEm?.toISOString() ?? null,
});

export const toOverviewResponse = (found: ForecastOverview): z.infer<typeof overviewResponse> => ({
  version: found.contract.version,
  meses: found.meses.map((month) => ({
    competencia: month.competencia,
    fechado: month.fechado,
    valores: toFigures(figuresOf([month])),
  })),
  revisoes: found.forecasts.map(toForecastResponse),
});
